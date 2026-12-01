'use strict';

const mongoose = require('mongoose');

/**
 * Idempotency ledger for provider webhooks (P1-9).
 *
 * One row per (provider, eventId). The unique index makes a duplicate delivery
 * a no-op; the status field tracks the claim/apply lifecycle so an event that
 * was inserted but not applied (crash) can be retried exactly once. Rows expire
 * after 90 days.
 */

const TTL_DAYS = 90;
const TTL_MS = TTL_DAYS * 24 * 60 * 60 * 1000;

const webhookEventSchema = new mongoose.Schema(
  {
    provider: {
      type: String,
      required: true,
      enum: ['stripe', 'paystack', 'flutterwave'],
      index: true,
    },
    eventId: { type: String, required: true },
    status: {
      type: String,
      enum: ['received', 'processing', 'processed', 'failed'],
      default: 'received',
    },
    attempts: { type: Number, default: 0 },
    lastError: { type: String, default: '' },
    receivedAt: { type: Date, default: Date.now },
    claimedAt: { type: Date, default: null },
    processedAt: { type: Date, default: null },
    expiresAt: {
      type: Date,
      default: () => new Date(Date.now() + TTL_MS),
    },
  },
  { timestamps: true }
);

webhookEventSchema.index({ provider: 1, eventId: 1 }, { unique: true });
webhookEventSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('WebhookEvent', webhookEventSchema);
module.exports.TTL_DAYS = TTL_DAYS;
