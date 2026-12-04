'use strict';

const mongoose = require('mongoose');

/**
 * Idempotency ledger for provider webhooks (P1-9).
 *
 * One row per (provider, reference). `reference` is the provider transaction
 * id (Paystack `reference`, Flutterwave `id`/`tx_ref`): the unique index on it
 * makes a duplicate delivery — or a second event type for the same transaction —
 * a no-op. `eventId` records `eventType:reference` for traceability. Rows expire
 * after 90 days (after which a replay is treated as new, by design).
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
    eventType: { type: String, default: '' },
    // Stable classification (utils/webhookClassification.js). `unknown` means
    // the provider sent an event type we do not handle — recorded, not dropped.
    kind: { type: String, default: 'unknown', index: true },
    reference: { type: String, required: true },
    status: {
      type: String,
      enum: ['received', 'processing', 'processed', 'failed'],
      default: 'received',
    },
    // Counters. Only ever changed by a single `$inc` alongside a state change
    // (utils/webhookIdempotency.js), so concurrent deliveries cannot clobber
    // them. `attempts` counts claims including the first; `failureCount` counts
    // apply failures; `duplicateCount` counts later deliveries of a row that
    // already processed (the provider retrying something we are done with).
    attempts: { type: Number, default: 0 },
    failureCount: { type: Number, default: 0 },
    duplicateCount: { type: Number, default: 0 },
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
webhookEventSchema.index({ provider: 1, reference: 1 }, { unique: true });
webhookEventSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('WebhookEvent', webhookEventSchema);
module.exports.TTL_DAYS = TTL_DAYS;
