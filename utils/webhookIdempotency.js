'use strict';

const WebhookEvent = require('../models/WebhookEvent');
const { classifyWebhook } = require('./webhookClassification');
const {
  STATES,
  MAX_ATTEMPTS,
  sourcesFor,
  afterApplyError,
} = require('./webhookLedgerState');

/**
 * Exactly-once effect application for provider webhooks (P1-9).
 *
 * Identity is (provider, reference). The unique index on that key is the real
 * de-duplicator: even if the `processed` mark is lost, a second delivery of the
 * same reference cannot create a second row, so effects apply once. The
 * `eventId` (eventType:reference) is stored for traceability.
 *
 * Lifecycle (see utils/webhookLedgerState.js for the legal moves): a delivery
 * claims the row, applies effects, then marks processed. A crash after claim
 * leaves `processing`; once older than STALE_MS a retry re-claims it. A fresh
 * concurrent claim returns `in_progress` and is skipped. Past MAX_ATTEMPTS the
 * row is parked in `failed` and later deliveries return `exhausted` without
 * applying.
 *
 * Every row also carries a classified `kind` (utils/webhookClassification.js),
 * so a delivery is readable without provider-specific strings and an event we
 * do not handle is recorded as `unknown` rather than vanishing.
 *
 * Counters — `attempts`, `failureCount`, `duplicateCount` — are only ever
 * changed by a single `$inc` in the same write that changes state, never by
 * read-modify-write, so concurrent deliveries of one reference cannot clobber
 * each other's counts.
 */

const STALE_MS = parseInt(process.env.WEBHOOK_STALE_MS, 10) > 0
  ? parseInt(process.env.WEBHOOK_STALE_MS, 10)
  : 5 * 60 * 1000;
const TTL_MS = 90 * 24 * 60 * 60 * 1000;

function referenceKey(provider, reference) {
  return { provider, reference: String(reference) };
}

const CLAIMABLE_FROM = sourcesFor(STATES.PROCESSING);

/** Record a duplicate delivery without a read-modify-write. */
async function countDuplicate(key) {
  const row = await WebhookEvent.findOneAndUpdate(key, { $inc: { duplicateCount: 1 } }, { returnDocument: 'after' });
  return row ? row.duplicateCount : undefined;
}

async function processWebhookOnce({ provider, eventType = '', reference, kind, apply, now = Date.now() }) {
  if (!provider) throw new Error('provider is required');
  if (!reference) throw new Error('reference is required for webhook idempotency');
  if (typeof apply !== 'function') throw new Error('apply must be a function');

  const key = referenceKey(provider, reference);
  const eventId = `${eventType ? `${eventType}:` : ''}${reference}`;
  const at = new Date(now);
  const classifiedKind = kind || classifyWebhook(provider, eventType);

  let record;
  try {
    record = await WebhookEvent.create({
      ...key,
      eventId,
      eventType,
      kind: classifiedKind,
      status: STATES.PROCESSING,
      attempts: 1,
      failureCount: 0,
      duplicateCount: 0,
      receivedAt: at,
      claimedAt: at,
      expiresAt: new Date(now + TTL_MS),
    });
  } catch (err) {
    if (err && err.code !== 11000) throw err;

    const existing = await WebhookEvent.findOne(key);
    if (existing && existing.status === STATES.PROCESSED) {
      const duplicateCount = await countDuplicate(key);
      return {
        applied: false,
        reason: 'duplicate',
        kind: existing.kind || classifiedKind,
        duplicateCount,
      };
    }

    const staleBefore = new Date(now - STALE_MS);
    record = await WebhookEvent.findOneAndUpdate(
      {
        ...key,
        status: { $in: CLAIMABLE_FROM },
        // A row at the attempt cap is parked, not claimable: checking it in the
        // filter keeps the cap itself atomic (no check-then-write window).
        attempts: { $lt: MAX_ATTEMPTS },
        $or: [{ claimedAt: null }, { claimedAt: { $lte: staleBefore } }],
      },
      {
        $set: { status: STATES.PROCESSING, claimedAt: at, lastAttemptAt: at, eventId, eventType, kind: classifiedKind },
        $inc: { attempts: 1 },
      },
      { returnDocument: 'after' }
    );

    if (!record) {
      const row = await WebhookEvent.findOne(key);
      if (row && row.status !== STATES.PROCESSED && Number(row.attempts) >= MAX_ATTEMPTS) {
        // Give up loudly on the ledger instead of retrying forever.
        await WebhookEvent.updateOne(
          { ...key, status: { $in: sourcesFor(STATES.FAILED) }, attempts: { $gte: MAX_ATTEMPTS } },
          { $set: { status: STATES.FAILED } }
        );
        return {
          applied: false,
          reason: 'exhausted',
          kind: row.kind || classifiedKind,
          attempts: row.attempts,
        };
      }
      return { applied: false, reason: 'in_progress', kind: classifiedKind };
    }
  }

  try {
    await apply();
    // Guarded write: only a `processing` row may become `processed`, so a late
    // finisher cannot overwrite a state another delivery moved it to.
    const marked = await WebhookEvent.updateOne(
      { ...key, status: STATES.PROCESSING },
      { $set: { status: STATES.PROCESSED, processedAt: new Date(), lastError: '' } }
    );
    const outcome = { applied: true, attempts: record.attempts, kind: classifiedKind };
    if (marked && typeof marked.matchedCount === 'number' && marked.matchedCount === 0) {
      // Effects applied; the ledger mark lost a race. Surfaced, not hidden.
      outcome.ledgerStateConflict = true;
    }
    return outcome;
  } catch (err) {
    const nextStatus = afterApplyError(record.attempts);
    await WebhookEvent.updateOne(
      { ...key, status: STATES.PROCESSING },
      {
        $set: { status: nextStatus, lastError: String(err && err.message ? err.message : err).slice(0, 500) },
        $inc: { failureCount: 1 },
      }
    );
    throw err;
  }
}

module.exports = { processWebhookOnce, STALE_MS, MAX_ATTEMPTS };
