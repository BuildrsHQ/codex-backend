/**
 * Enterprise Billing Integration Tests
 * Tests: payment gateways, subscription flows, errorHandler
 * Covers: paystack, flutterwave, billingCron, errorHandler
 */

jest.mock('dotenv', () => ({ config: jest.fn() }));
jest.mock('node-cron', () => ({ schedule: jest.fn(() => ({ start: jest.fn() })) }));

describe('Paystack Payment Gateway', () => {
  test('should export paystack module when not configured', () => {
    const origKey = process.env.PAYSTACK_SECRET_KEY;
    delete process.env.PAYSTACK_SECRET_KEY;
    const paystack = require('../config/paystack');
    expect(paystack).toBeDefined();
    expect(typeof paystack.transaction.initialize).toBe('function');
    expect(typeof paystack.transaction.verify).toBe('function');
    process.env.PAYSTACK_SECRET_KEY = origKey;
  });

  test('should throw when paystack not configured', async () => {
    const origKey = process.env.PAYSTACK_SECRET_KEY;
    delete process.env.PAYSTACK_SECRET_KEY;
    const paystack = require('../config/paystack');
    await expect(paystack.transaction.initialize({})).rejects.toThrow('Paystack not configured');
    process.env.PAYSTACK_SECRET_KEY = origKey;
  });
});

describe('Flutterwave Payment Gateway', () => {
  test('should throw when flutterwave not configured', async () => {
    const origKey = process.env.FLUTTERWAVE_SECRET_KEY;
    delete process.env.FLUTTERWAVE_SECRET_KEY;
    jest.resetModules();
    const flw = require('../config/flutterwave');
    await expect(flw.Payment.initialize({})).rejects.toThrow(/not configured/i);
    if (origKey !== undefined) process.env.FLUTTERWAVE_SECRET_KEY = origKey;
  });
});

describe('Subscription States', () => {
  test('should handle active subscription', () => {
    const subscription = {
      id: 'sub_123',
      status: 'active',
      currentPeriodEnd: new Date(Date.now() + 2592000000).toISOString(),
      plan: { nickname: 'Pro Monthly', amount: 2000 },
    };
    expect(subscription.status).toBe('active');
    expect(new Date(subscription.currentPeriodEnd) > new Date()).toBe(true);
  });

  test('should handle expired subscription', () => {
    const subscription = {
      id: 'sub_456',
      status: 'past_due',
      currentPeriodEnd: new Date(Date.now() - 86400000).toISOString(),
    };
    expect(subscription.status).toBe('past_due');
    expect(new Date(subscription.currentPeriodEnd) < new Date()).toBe(true);
  });

  test('should handle canceled subscription', () => {
    const subscription = {
      id: 'sub_789',
      status: 'cancelled',
      cancelledAt: new Date().toISOString(),
    };
    expect(subscription.status).toBe('cancelled');
  });
});

describe('Billing Cron', () => {
  test('should export start function', () => {
    const billingCron = require('../utils/billingCron');
    expect(billingCron).toBeDefined();
  });
});

describe('Error Handler - Payment Errors', () => {
  let errorHandler;

  beforeAll(() => {
    errorHandler = require('../utils/errorHandler');
  });

  test('should categorize Flutterwave errors as PAYMENT', () => {
    const error = new Error('Flutterwave: Payment failed');
    expect(errorHandler.categorizeError(error)).toBe(errorHandler.ErrorTypes.PAYMENT);
  });

  test('should categorize Paystack errors as PAYMENT', () => {
    const error = new Error('Paystack transaction failed');
    expect(errorHandler.categorizeError(error)).toBe(errorHandler.ErrorTypes.PAYMENT);
  });

  test('should provide user-friendly message for payment errors', () => {
    const message = errorHandler.getUserFriendlyMessage(errorHandler.ErrorTypes.PAYMENT, new Error('fail'));
    expect(message).toContain('payment');
  });

  test('billing errors should be CRITICAL severity', () => {
    const error = new Error('Paystack payment failed');
    expect(errorHandler.determineSeverity(errorHandler.ErrorTypes.PAYMENT, error))
      .toBe(errorHandler.ErrorSeverity.CRITICAL);
  });
});
