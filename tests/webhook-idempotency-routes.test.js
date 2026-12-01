'use strict';

const crypto = require('crypto');
const express = require('express');
const request = require('supertest');
const mongoose = require('mongoose');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-automated-testing-32chars';
process.env.PAYSTACK_SECRET_KEY = 'paystack-test-secret';
process.env.FLUTTERWAVE_WEBHOOK_HASH = 'flw-hash';
mongoose.set('bufferCommands', false);

jest.mock('../models/WebhookEvent', () => {
  const state = {
    createCalls: [],
    create: null,
    findOne: null,
    findOneAndUpdate: null,
    updateOne: null,
  };
  const api = {
    __state: state,
    __reset() {
      state.createCalls = [];
      state.create = async (d) => ({ ...d, attempts: 1 });
      state.findOne = async () => null;
      state.findOneAndUpdate = async () => null;
      state.updateOne = async () => ({ matchedCount: 1 });
    },
    async create(d) { state.createCalls.push(d); return state.create(d); },
    async findOne(f) { return state.findOne(f); },
    async findOneAndUpdate(f, u) { return state.findOneAndUpdate(f, u); },
    async updateOne(f, u) { return state.updateOne(f, u); },
  };
  return api;
});

const WebhookEvent = require('../models/WebhookEvent');

function buildApp() {
  const app = express();
  app.use(express.json({ verify: (req, res, buf) => { req.rawBody = buf; } }));
  app.use('/api/paystack-billing', require('../routes/paystack-billing'));
  app.use('/api/flutterwave-billing', require('../routes/flutterwave-billing'));
  return app;
}

function paystackSignature(body) {
  return crypto.createHmac('sha512', process.env.PAYSTACK_SECRET_KEY).update(body).digest('hex');
}

describe('webhook signature ordering and routes (P1-9)', () => {
  beforeEach(() => WebhookEvent.__reset());

  test('paystack: forged signature writes nothing', async () => {
    const body = { event: 'charge.success', data: { reference: 'R', id: 1 } };
    const res = await request(buildApp())
      .post('/api/paystack-billing/webhook')
      .set('x-paystack-signature', 'deadbeef')
      .send(body);

    expect(res.status).toBe(400);
    expect(WebhookEvent.__state.createCalls).toHaveLength(0);
  });

  test('flutterwave: forged signature writes nothing', async () => {
    const res = await request(buildApp())
      .post('/api/flutterwave-billing/webhook')
      .set('verif-hash', 'wrong-hash')
      .send({ event: 'charge.completed', data: { id: 9, tx_ref: 'tx', status: 'successful' } });

    expect(res.status).toBe(400);
    expect(WebhookEvent.__state.createCalls).toHaveLength(0);
  });

  test('flutterwave: non-successful status is ignored without a ledger write', async () => {
    const res = await request(buildApp())
      .post('/api/flutterwave-billing/webhook')
      .set('verif-hash', process.env.FLUTTERWAVE_WEBHOOK_HASH)
      .send({ event: 'charge.completed', data: { id: 9, tx_ref: 'tx', status: 'failed' } });

    expect(res.status).toBe(200);
    expect(res.body.ignored).toBe(true);
    expect(WebhookEvent.__state.createCalls).toHaveLength(0);
  });

  test('in-flight duplicate returns 409 (never 2xx)', async () => {
    WebhookEvent.__state.create = async () => { const e = new Error('dup'); e.code = 11000; throw e; };
    WebhookEvent.__state.findOne = async () => ({ provider: 'paystack', reference: 'R', status: 'processing', claimedAt: new Date() });
    WebhookEvent.__state.findOneAndUpdate = async () => null;

    const body = { event: 'charge.success', data: { reference: 'R', id: 1 } };
    const res = await request(buildApp())
      .post('/api/paystack-billing/webhook')
      .set('x-paystack-signature', paystackSignature(JSON.stringify(body)))
      .send(body);

    expect(res.status).toBe(409);
  });

  test('eventId includes the event type; second event type for the same transaction is a duplicate', async () => {
    // First: charge.success for reference R (no metadata.userId → effect is a no-op, no DB).
    const body1 = { event: 'charge.success', data: { reference: 'R', id: 1 } };
    await request(buildApp())
      .post('/api/paystack-billing/webhook')
      .set('x-paystack-signature', paystackSignature(JSON.stringify(body1)))
      .send(body1)
      .expect(200);

    expect(WebhookEvent.__state.createCalls[0].eventId).toBe('charge.success:R');
    expect(WebhookEvent.__state.createCalls[0].reference).toBe('R');

    // Simulate the row now being processed, so the second event type is deduped.
    WebhookEvent.__state.create = async () => { const e = new Error('dup'); e.code = 11000; throw e; };
    WebhookEvent.__state.findOne = async () => ({ provider: 'paystack', reference: 'R', status: 'processed' });

    const body2 = { event: 'subscription.create', data: { reference: 'R', subscription_code: 'SC' } };
    const res = await request(buildApp())
      .post('/api/paystack-billing/webhook')
      .set('x-paystack-signature', paystackSignature(JSON.stringify(body2)))
      .send(body2);

    expect(res.status).toBe(200);
    expect(res.body.applied).toBe(false);
    expect(res.body.reason).toBe('duplicate');
  });
});
