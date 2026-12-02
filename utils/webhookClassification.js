'use strict';

/**
 * Provider webhook classification.
 *
 * Providers name the same business event differently (`charge.success`,
 * `charge.completed`, `checkout.session.completed`). The idempotency ledger
 * stores a stable `kind` so a delivery can be reasoned about without parsing
 * provider strings, and so a delivery we do not handle is recorded as
 * `unknown` instead of disappearing silently.
 *
 * Classification is descriptive only: it never enables an effect. The route
 * still decides what to apply.
 */

const KINDS = Object.freeze({
  PAYMENT_SUCCEEDED: 'payment.succeeded',
  PAYMENT_FAILED: 'payment.failed',
  SUBSCRIPTION_ACTIVATED: 'subscription.activated',
  SUBSCRIPTION_UPDATED: 'subscription.updated',
  SUBSCRIPTION_CANCELLED: 'subscription.cancelled',
  TRANSFER_PAID: 'transfer.paid',
  TRANSFER_FAILED: 'transfer.failed',
  REFUND_PROCESSED: 'refund.processed',
  CHARGEBACK_OPENED: 'chargeback.opened',
  UNKNOWN: 'unknown',
});

const {
  PAYMENT_SUCCEEDED,
  PAYMENT_FAILED,
  SUBSCRIPTION_ACTIVATED,
  SUBSCRIPTION_UPDATED,
  SUBSCRIPTION_CANCELLED,
  TRANSFER_PAID,
  TRANSFER_FAILED,
  REFUND_PROCESSED,
  CHARGEBACK_OPENED,
} = KINDS;

const PROVIDER_EVENTS = Object.freeze({
  paystack: Object.freeze({
    'charge.success': PAYMENT_SUCCEEDED,
    'charge.failed': PAYMENT_FAILED,
    'subscription.create': SUBSCRIPTION_ACTIVATED,
    'subscription.enable': SUBSCRIPTION_ACTIVATED,
    'subscription.not_renew': SUBSCRIPTION_CANCELLED,
    'subscription.disable': SUBSCRIPTION_CANCELLED,
    'transfer.success': TRANSFER_PAID,
    'transfer.failed': TRANSFER_FAILED,
    'transfer.reversed': TRANSFER_FAILED,
    'refund.processed': REFUND_PROCESSED,
    'charge.dispute.create': CHARGEBACK_OPENED,
  }),
  flutterwave: Object.freeze({
    'charge.completed': PAYMENT_SUCCEEDED,
    'charge.failed': PAYMENT_FAILED,
    'subscription.cancel': SUBSCRIPTION_CANCELLED,
    'subscription.cancelled': SUBSCRIPTION_CANCELLED,
    'transfer.completed': TRANSFER_PAID,
    'transfer.failed': TRANSFER_FAILED,
    'refund.completed': REFUND_PROCESSED,
  }),
  stripe: Object.freeze({
    'checkout.session.completed': PAYMENT_SUCCEEDED,
    'payment_intent.succeeded': PAYMENT_SUCCEEDED,
    'invoice.paid': PAYMENT_SUCCEEDED,
    'invoice.payment_failed': PAYMENT_FAILED,
    'payment_intent.payment_failed': PAYMENT_FAILED,
    'customer.subscription.created': SUBSCRIPTION_ACTIVATED,
    'customer.subscription.updated': SUBSCRIPTION_UPDATED,
    'customer.subscription.deleted': SUBSCRIPTION_CANCELLED,
    'charge.refunded': REFUND_PROCESSED,
    'charge.dispute.created': CHARGEBACK_OPENED,
  }),
});

function normalize(value) {
  return String(value || '').trim().toLowerCase();
}

/**
 * Map a provider event type to a stable kind. Unknown providers and unknown
 * event types both return `unknown` — never a guess.
 */
function classifyWebhook(provider, eventType) {
  const events = PROVIDER_EVENTS[normalize(provider)];
  if (!events) return KINDS.UNKNOWN;
  return events[normalize(eventType)] || KINDS.UNKNOWN;
}

function isKnownKind(kind) {
  return Boolean(kind) && kind !== KINDS.UNKNOWN;
}

module.exports = {
  KINDS,
  PROVIDER_EVENTS,
  classifyWebhook,
  isKnownKind,
};
