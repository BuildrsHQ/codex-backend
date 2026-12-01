'use strict';

const WebhookEvent = require('../models/WebhookEvent');

/**
 * Exactly-once effect application for provider webhooks (P1-9).
 *
 * Lifecycle: a delivery claims the (provider, eventId) row atomically, applies
 * the effects, then marks it processed. A duplicate delivery of a processed
 * event is a no-op. If the process crashes after claiming but before marking
 * processed, the row stays `processing`; once it is older than STALE_MS a later
 * delivery re-claims it and applies the effects once. A concurrent delivery
 * while a claim is fresh returns `in_progress` and does not apply.
 */

const STALE_MS = parseInt(process.env.WEBHOOK_STALE_MS, 10) > 0
  ? parseInt(process.env.WEBHOOK_STALE_MS, 10)
  : 5 * 60 * 1000;
const TTL_MS = 90 * 24 * 60 * 60 * 1000;

function keyOf(provider, eventId) {
  return { provider, eventId: String(eventId) };
}

async function processWebhookOnce({ provider, eventId, apply, now = Date.now() }) {
  if (!provider) throw new Error('provider is required');
  if (!eventId) throw new Error('eventId is required for webhook idempotency');
  if (typeof apply !== 'function') throw new Error('apply must be a function');

  const key = keyOf(provider, eventId);
  const at = new Date(now);

  let record;
  try {
    record = await WebhookEvent.create({
      ...key,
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
      return { applied: false, reason: 'duplicate' };
    }

    const staleBefore = new Date(now - STALE_MS);
    record = await WebhookEvent.findOneAndUpdate(
      {
        ...key,
        status: { $in: ['received', 'processing', 'failed'] },
        $or: [{ claimedAt: null }, { claimedAt: { $lte: staleBefore } }],
      },
      {
        $set: { status: 'processing', claimedAt: at, lastAttemptAt: at },
        $inc: { attempts: 1 },
      },
      { new: true }
    );

    if (!record) {
      return { applied: false, reason: 'in_progress' };
    }
  }

  try {
    await apply();
    await WebhookEvent.updateOne(key, {
      $set: { status: 'processed', processedAt: new Date(), lastError: '' },
    });
    return { applied: true, attempts: record.attempts };
  } catch (err) {
    await WebhookEvent.updateOne(key, {
      $set: { status: 'received', lastError: String(err && err.message ? err.message : err).slice(0, 500) },
    });
    throw err;
  }
}

module.exports = { processWebhookOnce, STALE_MS };
