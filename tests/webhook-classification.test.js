'use strict';

const { KINDS, classifyWebhook, isKnownKind } = require('../utils/webhookClassification');

describe('webhook classification', () => {
  test.each([
    ['paystack', 'charge.success', KINDS.PAYMENT_SUCCEEDED],
    ['paystack', 'charge.failed', KINDS.PAYMENT_FAILED],
    ['paystack', 'subscription.create', KINDS.SUBSCRIPTION_ACTIVATED],
    ['paystack', 'subscription.disable', KINDS.SUBSCRIPTION_CANCELLED],
    ['paystack', 'transfer.success', KINDS.TRANSFER_PAID],
    ['paystack', 'refund.processed', KINDS.REFUND_PROCESSED],
    ['flutterwave', 'charge.completed', KINDS.PAYMENT_SUCCEEDED],
    ['flutterwave', 'transfer.failed', KINDS.TRANSFER_FAILED],
    ['stripe', 'checkout.session.completed', KINDS.PAYMENT_SUCCEEDED],
    ['stripe', 'invoice.payment_failed', KINDS.PAYMENT_FAILED],
    ['stripe', 'customer.subscription.created', KINDS.SUBSCRIPTION_ACTIVATED],
    ['stripe', 'customer.subscription.updated', KINDS.SUBSCRIPTION_UPDATED],
    ['stripe', 'customer.subscription.deleted', KINDS.SUBSCRIPTION_CANCELLED],
    ['stripe', 'charge.dispute.created', KINDS.CHARGEBACK_OPENED],
  ])('%s %s -> %s', (provider, eventType, expected) => {
    expect(classifyWebhook(provider, eventType)).toBe(expected);
  });

  test('is case- and whitespace-insensitive, like the rest of the webhook path', () => {
    expect(classifyWebhook(' PayStack ', ' CHARGE.SUCCESS ')).toBe(KINDS.PAYMENT_SUCCEEDED);
  });

  test('the same business event classifies the same way across providers', () => {
    const successful = ['paystack', 'flutterwave', 'stripe'];
    // Each provider's "checkout completed" name must land on one kind.
    expect(classifyWebhook('paystack', 'charge.success')).toBe(KINDS.PAYMENT_SUCCEEDED);
    expect(classifyWebhook('flutterwave', 'charge.completed')).toBe(KINDS.PAYMENT_SUCCEEDED);
    expect(classifyWebhook('stripe', 'checkout.session.completed')).toBe(KINDS.PAYMENT_SUCCEEDED);
    expect(successful.length).toBe(3);
  });

  test('unknown event types and providers classify as unknown, never a guess', () => {
    expect(classifyWebhook('paystack', 'customer.identification.failed')).toBe(KINDS.UNKNOWN);
    expect(classifyWebhook('stripe', '')).toBe(KINDS.UNKNOWN);
    expect(classifyWebhook('mollie', 'charge.success')).toBe(KINDS.UNKNOWN);
    expect(classifyWebhook(null, 'charge.success')).toBe(KINDS.UNKNOWN);
    expect(classifyWebhook('paystack', undefined)).toBe(KINDS.UNKNOWN);
  });

  test('isKnownKind separates classified events from unknown ones', () => {
    expect(isKnownKind(KINDS.PAYMENT_SUCCEEDED)).toBe(true);
    expect(isKnownKind(KINDS.UNKNOWN)).toBe(false);
    expect(isKnownKind(undefined)).toBe(false);
  });
});
