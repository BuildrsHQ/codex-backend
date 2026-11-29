const express = require('express');
const request = require('supertest');
const mongoose = require('mongoose');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-automated-testing-32chars';
process.env.FRONTEND_URL = 'https://app.example.test';
mongoose.set('bufferCommands', false);

const savedEnv = { ...process.env };
afterEach(() => {
  process.env = { ...savedEnv };
  jest.restoreAllMocks();
});

function buildProvidersApp() {
  jest.resetModules();
  jest.doMock('../middleware/auth', () => ({
    authenticateToken: (req, _res, next) => {
      req.userId = '507f1f77bcf86cd799439011';
      req.user = { userId: '507f1f77bcf86cd799439011', email: 'u@example.test' };
      next();
    },
  }));
  const app = express();
  app.use(express.json());
  app.use('/api/v1/billing', require('../server/routes/billing'));
  return app;
}

describe('GET /api/v1/billing/providers', () => {
  test('returns only configured gateways and regional pricing table', async () => {
    process.env.PAYSTACK_SECRET_KEY = 'ps-live';
    delete process.env.FLUTTERWAVE_SECRET_KEY;

    const app = buildProvidersApp();
    const res = await request(app).get('/api/v1/billing/providers');

    expect(res.status).toBe(200);
    expect(res.body.available).toEqual(['paystack']);
    expect(res.body.regionalPricing.annualMultiple).toBe(10);
    expect(res.body.regionalPricing.tiers.pro.regional_rates.NGN.amount).toBe(21500);
  });

  test('returns both providers when both keys are present', async () => {
    process.env.PAYSTACK_SECRET_KEY = 'ps-live';
    process.env.FLUTTERWAVE_SECRET_KEY = 'flw-live';

    const app = buildProvidersApp();
    const res = await request(app).get('/api/v1/billing/providers');

    expect(res.status).toBe(200);
    expect(res.body.available).toEqual(['paystack', 'flutterwave']);
  });

  test('rejects Stripe hint on POST /checkout', async () => {
    const app = buildProvidersApp();
    const res = await request(app)
      .post('/api/v1/billing/checkout')
      .send({ plan: 'pro', interval: 'monthly', provider: 'stripe' });

    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/paystack or flutterwave/i);
  });
});

describe('Paystack immediate vs 14-day trial NGN flows', () => {
  function loadPaystackApp() {
    jest.resetModules();
    process.env.PAYSTACK_SECRET_KEY = 'ps-test';
    process.env.FRONTEND_URL = 'https://app.example.test';
    jest.doMock('../middleware/auth', () => ({
      authenticateToken: (req, _res, next) => {
        req.userId = '507f1f77bcf86cd799439011';
        req.user = { userId: '507f1f77bcf86cd799439011' };
        next();
      },
    }));
    const paystack = {
      transaction: { initialize: jest.fn(), verify: jest.fn(), charge: jest.fn() },
      customer: { create: jest.fn() },
    };
    jest.doMock('../config/paystack', () => paystack);
    const scheduler = {
      scheduleFirstCharge: jest.fn(async () => ({})),
      scheduleSecondCharge: jest.fn(async () => ({})),
      scheduleRecurringCharge: jest.fn(async () => ({})),
      cancelUserCharges: jest.fn(async () => ({})),
    };
    jest.doMock('../utils/paystackScheduler', () => scheduler);
    const User = require('../models/User');
    const Subscription = require('../models/Subscription');
    const router = require('../routes/paystack-billing');
    const app = express();
    app.use(express.json());
    app.use('/api/v1/billing/paystack', router);
    return { app, paystack, scheduler, User, Subscription };
  }

  test('immediate mode initializes full NGN price and activates subscription directly on verify', async () => {
    const { app, paystack, scheduler, User, Subscription } = loadPaystackApp();
    jest.spyOn(User, 'findById').mockResolvedValue({
      _id: '507f1f77bcf86cd799439011',
      email: 'ada@example.test',
      fullName: 'Ada Lovelace',
      paystackCustomerId: 'CUS_1',
    });
    paystack.transaction.initialize.mockResolvedValue({
      status: true,
      data: { authorization_url: 'https://paystack.co/checkout/1', reference: 'ps_ref_1', access_code: 'ac_1' },
    });

    const initRes = await request(app)
      .post('/api/v1/billing/paystack/initialize')
      .send({ plan: 'pro', interval: 'yearly', mode: 'immediate', currency: 'NGN' });

    expect(initRes.status).toBe(200);
    expect(paystack.transaction.initialize).toHaveBeenCalledWith(expect.objectContaining({
      amount: 21500000,
      currency: 'NGN',
      metadata: expect.objectContaining({ plan: 'pro', interval: 'yearly', mode: 'immediate', isVerification: false }),
    }));

    const subDoc = new Subscription({ userId: '507f1f77bcf86cd799439011', tier: 'developer', status: 'active' });
    jest.spyOn(subDoc, 'save').mockImplementation(async function () { return this; });
    jest.spyOn(Subscription, 'findOne').mockResolvedValue(subDoc);
    paystack.transaction.verify.mockResolvedValue({
      status: true,
      data: {
        id: 88,
        status: 'success',
        amount: 21500000,
        currency: 'NGN',
        channel: 'card',
        authorization: { authorization_code: 'AUTH_99' },
        metadata: { userId: '507f1f77bcf86cd799439011', plan: 'pro', interval: 'yearly', currency: 'NGN', mode: 'immediate' },
      },
    });

    const verifyRes = await request(app)
      .post('/api/v1/billing/paystack/verify')
      .send({ reference: 'ps_ref_1' });

    expect(verifyRes.status).toBe(200);
    expect(subDoc.status).toBe('active');
    expect(subDoc.tier).toBe('pro');
    expect(subDoc.pricing).toEqual({ amount: 215000, currency: 'NGN', interval: 'yearly' });
    expect(scheduler.scheduleFirstCharge).not.toHaveBeenCalled();
    expect(scheduler.scheduleRecurringCharge).toHaveBeenCalled();
  });

  test('trial mode initializes ₦100 verification fee and schedules NGN charge after 14 days', async () => {
    const { app, paystack, scheduler, User, Subscription } = loadPaystackApp();
    jest.spyOn(User, 'findById').mockResolvedValue({
      _id: '507f1f77bcf86cd799439011',
      email: 'ada@example.test',
      fullName: 'Ada Lovelace',
      paystackCustomerId: 'CUS_2',
    });
    paystack.transaction.initialize.mockResolvedValue({
      status: true,
      data: { authorization_url: 'https://paystack.co/checkout/2', reference: 'ps_ref_2', access_code: 'ac_2' },
    });

    const initRes = await request(app)
      .post('/api/v1/billing/paystack/initialize')
      .send({ plan: 'pro_plus', interval: 'monthly', mode: 'trial', currency: 'NGN' });

    expect(initRes.status).toBe(200);
    expect(paystack.transaction.initialize).toHaveBeenCalledWith(expect.objectContaining({
      amount: 10000,
      currency: 'NGN',
      channels: ['card'],
      metadata: expect.objectContaining({ plan: 'pro_plus', interval: 'monthly', mode: 'trial', isVerification: true }),
    }));

    const subDoc = new Subscription({ userId: '507f1f77bcf86cd799439011', tier: 'developer', status: 'active' });
    jest.spyOn(subDoc, 'save').mockImplementation(async function () { return this; });
    jest.spyOn(Subscription, 'findOne').mockResolvedValue(subDoc);
    paystack.transaction.verify.mockResolvedValue({
      status: true,
      data: {
        id: 89,
        status: 'success',
        amount: 10000,
        currency: 'NGN',
        authorization: { authorization_code: 'AUTH_TRIAL' },
        metadata: { userId: '507f1f77bcf86cd799439011', plan: 'pro_plus', interval: 'monthly', currency: 'NGN', mode: 'trial', isVerification: true },
      },
    });

    const verifyRes = await request(app)
      .post('/api/v1/billing/paystack/verify')
      .send({ reference: 'ps_ref_2' });

    expect(verifyRes.status).toBe(200);
    expect(subDoc.status).toBe('trial');
    expect(subDoc.tier).toBe('pro_plus');
    expect(subDoc.pricing).toEqual({ amount: 64000, currency: 'NGN', interval: 'monthly' });
    expect(scheduler.scheduleFirstCharge).toHaveBeenCalledWith(
      '507f1f77bcf86cd799439011',
      expect.anything(),
      expect.any(Date),
      'pro_plus',
      expect.objectContaining({ currency: 'NGN', interval: 'monthly', amountMinor: 6400000 })
    );
  });
});

describe('Flutterwave immediate vs trial & scheduler interval fixes', () => {
  test('immediate yearly USD charges $192 and activates subscription immediately without trial', async () => {
    jest.resetModules();
    process.env.FLUTTERWAVE_SECRET_KEY = 'flw-test';
    process.env.FRONTEND_URL = 'https://app.example.test';
    jest.doMock('../middleware/auth', () => ({
      authenticateToken: (req, _res, next) => {
        req.userId = '507f1f77bcf86cd799439011';
        req.user = { userId: '507f1f77bcf86cd799439011' };
        next();
      },
    }));
    const flw = {
      Payment: { initialize: jest.fn().mockResolvedValue({ status: 'success', data: { link: 'https://flw.test/pay' } }) },
      Transaction: { verify: jest.fn() },
      Tokenized: { charge: jest.fn() },
    };
    jest.doMock('../config/flutterwave', () => flw);
    const scheduler = {
      scheduleFirstCharge: jest.fn(async () => ({})),
      scheduleSecondCharge: jest.fn(async () => ({})),
      scheduleRecurringCharge: jest.fn(async () => ({})),
      cancelUserCharges: jest.fn(async () => ({})),
    };
    jest.doMock('../utils/flutterwaveScheduler', () => scheduler);
    const User = require('../models/User');
    const Subscription = require('../models/Subscription');
    const router = require('../routes/flutterwave-billing');
    const app = express();
    app.use(express.json());
    app.use('/api/v1/billing/flutterwave', router);

    jest.spyOn(User, 'findById').mockResolvedValue({
      _id: '507f1f77bcf86cd799439011',
      email: 'ada@example.test',
      fullName: 'Ada Lovelace',
    });

    const initRes = await request(app)
      .post('/api/v1/billing/flutterwave/initialize')
      .send({ plan: 'pro', interval: 'yearly', mode: 'immediate', currency: 'USD' });

    expect(initRes.status).toBe(200);
    expect(flw.Payment.initialize).toHaveBeenCalledWith(expect.objectContaining({
      amount: 192,
      currency: 'USD',
      meta: expect.objectContaining({ plan: 'pro', interval: 'yearly', mode: 'immediate' }),
    }));

    const subDoc = new Subscription({ userId: '507f1f77bcf86cd799439011', tier: 'developer', status: 'active' });
    jest.spyOn(subDoc, 'save').mockImplementation(async function () { return this; });
    jest.spyOn(Subscription, 'findOne').mockResolvedValue(subDoc);
    flw.Transaction.verify.mockResolvedValue({
      status: 'success',
      data: {
        id: 501,
        status: 'successful',
        amount: 192,
        currency: 'USD',
        tx_ref: 'txref_1_507f1f77bcf86cd799439011',
        meta: { userId: '507f1f77bcf86cd799439011', plan: 'pro', interval: 'yearly', mode: 'immediate', expectedCurrency: 'USD' },
        customer: { id: 'cu_1' },
      },
    });

    const verifyRes = await request(app)
      .post('/api/v1/billing/flutterwave/verify')
      .send({ transaction_id: '501' });

    expect(verifyRes.status).toBe(200);
    expect(subDoc.status).toBe('active');
    expect(subDoc.tier).toBe('pro');
    expect(subDoc.pricing).toEqual({ amount: 192, currency: 'USD', interval: 'yearly' });
    expect(scheduler.scheduleFirstCharge).not.toHaveBeenCalled();
  });

  test('scheduleSecondCharge advances 1 month (or 1 year) rather than 2 months', async () => {
    jest.resetModules();
    jest.dontMock('../utils/paystackScheduler');
    jest.dontMock('../utils/flutterwaveScheduler');
    const BillingSchedule = require('../models/BillingSchedule');
    jest.spyOn(BillingSchedule.prototype, 'save').mockResolvedValue({});
    const PaystackScheduler = jest.requireActual('../utils/paystackScheduler');
    const flutterwaveScheduler = jest.requireActual('../utils/flutterwaveScheduler');

    const base = new Date('2026-01-15T00:00:00.000Z');
    const psMonthly = await PaystackScheduler.scheduleSecondCharge('507f1f77bcf86cd799439011', '507f1f77bcf86cd799439012', base, 'pro', {
      interval: 'monthly',
      currency: 'NGN',
      amountMinor: 2150000,
    });
    const flwYearly = await flutterwaveScheduler.scheduleSecondCharge('507f1f77bcf86cd799439011', '507f1f77bcf86cd799439012', base, 'pro', {
      interval: 'yearly',
      currency: 'USD',
      amountMinor: 19200,
    });

    expect(psMonthly.scheduledFor.getUTCMonth()).toBe(1); // Feb (1 month later, not Mar)
    expect(psMonthly.currency).toBe('NGN');
    expect(psMonthly.amount).toBe(2150000);
    expect(flwYearly.scheduledFor.getUTCFullYear()).toBe(2027);
    expect(flwYearly.currency).toBe('USD');
    expect(flwYearly.amount).toBe(19200);
  });

  test('describeState exposes pricing currency and trial usage history', () => {
    const { describeState } = require('../utils/subscriptionLifecycle');
    const state = describeState({
      tier: 'pro',
      status: 'active',
      paymentProvider: 'paystack',
      trialStartedAt: new Date('2026-01-01T00:00:00Z'),
      pricing: { amount: 21500, currency: 'NGN', interval: 'monthly' },
    });

    expect(state.pricing).toEqual({
      amount: 21500,
      currency: 'NGN',
      interval: 'monthly',
      label: '₦21500/monthly',
    });
    expect(state.hasUsedTrial).toBe(true);
  });
});
