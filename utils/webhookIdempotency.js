'use strict';

const WebhookEvent = require('../models/WebhookEvent');
const { classifyWebhook } = require('./webhookClassification');

/**
 * Exactly-once effect application for provider webhooks (P1-9).
 *
 * Identity is (provider, reference). The unique index on that key is the real
 * de-duplicator: even if the `processed` mark is lost, a second delivery of the
 * same reference cannot create a second row, so effects apply once. The
 * `eventId` (eventType:reference) is stored for traceability.
 *
 * Lifecycle: a delivery claims the row, applies effects, then marks processed.
 * A crash after claim leaves `processing`; once older than STALE_MS a retry
 * re-claims it. A fresh concurrent claim returns `in_progress` and is skipped.
 *
 * Every row also carries a classified `kind` (utils/webhookClassification.js),
 * so a delivery is readable without provider-specific strings and an event we
 * do not handle is recorded as `unknown` rather than vanishing.
 */

const STALE_MS = parseInt(process.env.WEBHOOK_STALE_MS, 10) > 0
  ? parseInt(process.env.WEBHOOK_STALE_MS, 10)
  : 5 * 60 * 1000;
const TTL_MS = 90 * 24 * 60 * 60 * 1000;

function referenceKey(provider, reference) {
  return { provider, reference: String(reference) };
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
      status: 'processing',
      attempts: 1,
      receivedAt: at,
      claimedAt: at,
      expiresAt: new Date(now + TTL_MS),
    });
  } catch (err) {
    if (err && err.code !== 11000) throw err;

    const existing = await WebhookEvent.findOne(key);
    if (existing && existing.status === 'processed') {
      return { applied: false, reason: 'duplicate', kind: existing.kind || classifiedKind };
    }

    const staleBefore = new Date(now - STALE_MS);
    record = await WebhookEvent.findOneAndUpdate(
      {
        ...key,
        status: { $in: ['received', 'processing', 'failed'] },
        $or: [{ claimedAt: null }, { claimedAt: { $lte: staleBefore } }],
      },
      {
        $set: { status: 'processing', claimedAt: at, lastAttemptAt: at, eventId, eventType, kind: classifiedKind },
        $inc: { attempts: 1 },
      },
      { new: true }
    );

    if (!record) {
      return { applied: false, reason: 'in_progress', kind: classifiedKind };
    }
  }

  try {
    await apply();
    await WebhookEvent.updateOne(key, {
      $set: { status: 'processed', processedAt: new Date(), lastError: '' },
    });
    return { applied: true, attempts: record.attempts, kind: classifiedKind };
  } catch (err) {
    await WebhookEvent.updateOne(key, {
      $set: { status: 'received', lastError: String(err && err.message ? err.message : err).slice(0, 500) },
    });
    throw err;
  }
}

module.exports = { processWebhookOnce, STALE_MS };
