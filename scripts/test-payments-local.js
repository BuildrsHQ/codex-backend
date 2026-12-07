#!/usr/bin/env node
'use strict';

/**
 * Local billing flow test — test keys only, in-memory Mongo, localhost server.
 *
 * Exercises: providers → checkout (Paystack/Flutterwave test APIs, mock fallback)
 * → signed webhooks → entitlement activation → period-end cancel (honest
 * providerRevoked) → gated recurring schedule. Refuses to run with live keys.
 *
 * Run: node scripts/test-payments-local.js
 */

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const express = require('express');
const mongoose = require('mongoose');
const axios = require('axios');
const { MongoMemoryServer } = require('mongodb-memory-server');

const log = (...a) => console.log(...a);
function assert(cond, msg) { if (!cond) throw new Error(msg); }

// ---- Safety: test keys only -------------------------------------------------
const pk = process.env.PAYSTACK_SECRET_KEY || '';
const flw = process.env.FLUTTERWAVE_SECRET_KEY || '';
if (/^sk_live/.test(pk) || /^FLWSECK-(?!TEST)/.test(flw)) {
  console.error('Refusing to run: LIVE provider keys detected.');
  process.exit(2);
}
if (!/^sk_test/.test(pk)) { console.error('Need PAYSTACK_SECRET_KEY test key (sk_test_...) in .env'); process.exit(2); }
if (!/^FLWSECK_TEST/.test(flw)) { console.error('Need FLUTTERWAVE_SECRET_KEY test key (FLWSECK_TEST...) in .env'); process.exit(2); }

process.env.NODE_ENV = 'test';
process.env.FLUTTERWAVE_WEBHOOK_HASH = process.env.FLUTTERWAVE_WEBHOOK_HASH || 'local-test-flw-hash';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'local-test-secret-'.padEnd(48, 'x');

// ---- Real test API first, mock fallback so the run is deterministic --------
const realPost = axios.post.bind(axios);
axios.post = async function patchedPost(url, data, cfg) {
  try {
    return await realPost(url, data, cfg);
  } catch (err) {
    if (/paystack\.co\/transaction\/initialize/.test(url)) {
      log('… Paystack test API unreachable → mock');
      return { data: { status: true, data: { authorization_url: `https://checkout.paystack.com/mock-${Date.now()}`, reference: `mock_${Date.now()}` } } };
    }
    if (/flutterwave\.com\/v3\/payments/.test(url)) {
      log('… Flutterwave test API unreachable → mock');
      return { data: { status: 'success', data: { link: `https://checkout.flutterwave.com/mock-${Date.now()}` } } };
    }
    throw err;
  }
};

(async () => {
  const mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  log('✓ in-memory Mongo', mongoose.connection.name);

  const User = require('../models/User');
  const Entitlement = require('../server/models/EntitlementModel');
  const Subscription = require('../models/Subscription');
  const BillingSchedule = require('../models/BillingSchedule');
  const { canonicalAmountsMinor } = require('../server/services/billing/paymentValidation');

  const user = await User.create({
    email: `local-paytest-${Date.now()}@example.com`,
    password: 'Test-pass-123!',
    fullName: 'Local Pay Tester',
    tokenVersion: 0,
  });
  // Production users have a Subscription row that the entitlement mirrors into.
  await Subscription.updateOne(
    { userId: user._id },
    { $setOnInsert: { userId: user._id, tier: 'pro', status: 'active' } },
    { upsert: true }
  );
  const token = jwt.sign({ userId: String(user._id), tokenVersion: 0 }, process.env.JWT_SECRET, { expiresIn: '1h' });
  const auth = { Authorization: `Bearer ${token}` };

  const app = express();
  app.use(express.json({ verify: (req, res, buf) => { req.rawBody = buf; } }));
  app.use('/api/v1/billing', require('../server/routes/billing'));
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  log('✓ local server', base);

  const call = async (method, url, body, headers = {}) => {
    const res = await fetch(base + url, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
    });
    let data = null;
    try { data = await res.json(); } catch { /* non-json */ }
    return { status: res.status, data };
  };

  // 1) providers
  const prov = await call('GET', '/api/v1/billing/providers');
  log('providers', prov.status, prov.data?.available);
  assert(prov.status === 200 && Array.isArray(prov.data?.available) && prov.data.available.includes('paystack'), 'paystack not configured');

  // 2) Paystack checkout
  const co = await call('POST', '/api/v1/billing/checkout', { plan: 'pro', interval: 'monthly', currency: 'NGN', provider: 'paystack' }, auth);
  log('checkout paystack', co.status, co.data?.data?.provider, co.data?.data?.url);
  assert(co.status === 200 && co.data?.data?.provider === 'paystack' && co.data?.data?.url, 'paystack checkout failed');

  // 3) Paystack signed webhook → entitlement
  const amountMinor = canonicalAmountsMinor('pro', 'NGN', 'monthly').amountsMinor[0];
  const id1 = Date.now();
  const evt = {
    event: 'charge.success',
    data: {
      id: id1,
      reference: `ref_${id1}`,
      amount: amountMinor,
      currency: 'NGN',
      status: 'success',
      customer: { email: user.email, customer_code: `cus_${id1}` },
      authorization: { authorization_code: 'AUTH_local_test', reusable: true },
      metadata: { userId: String(user._id), plan: 'pro', interval: 'monthly' },
    },
  };
  const raw = JSON.stringify(evt);
  const sig = crypto.createHmac('sha512', process.env.PAYSTACK_SECRET_KEY).update(raw).digest('hex');
  const wh = await call('POST', '/api/v1/billing/webhook/paystack', raw, { 'x-paystack-signature': sig });
  log('paystack webhook', wh.status, wh.data?.data);
  assert(wh.status === 200 && wh.data?.data?.status === 'active', 'paystack webhook did not activate');

  const ent = await call('GET', '/api/v1/billing/entitlement', undefined, auth);
  log('entitlement', ent.status, ent.data?.data);
  assert(ent.status === 200 && ent.data?.data?.status === 'active' && ent.data?.data?.plan === 'pro', 'entitlement not active/pro');

  // 4) cancel — honest providerRevoked
  const cancel = await call('POST', '/api/v1/billing/cancel', {}, auth);
  log('cancel', cancel.status, cancel.data?.data);
  assert(cancel.status === 200 && cancel.data?.data?.cancelAtPeriodEnd === true, 'cancel not period-end');
  assert(cancel.data?.data?.providerRevoked === false, 'cancel should report providerRevoked:false without token');

  // 5) gated recurring schedule
  await Entitlement.updateOne({ userId: user._id }, { $set: { status: 'active', cancelAtPeriodEnd: false } });
  process.env.BILLING_RECURRING_ENABLED = 'true';
  const id2 = id1 + 1;
  const evt2 = { ...evt, data: { ...evt.data, id: id2, reference: `ref_${id2}` } };
  const raw2 = JSON.stringify(evt2);
  const sig2 = crypto.createHmac('sha512', process.env.PAYSTACK_SECRET_KEY).update(raw2).digest('hex');
  const wh2 = await call('POST', '/api/v1/billing/webhook/paystack', raw2, { 'x-paystack-signature': sig2 });
  log('paystack webhook (recurring)', wh2.status, wh2.data?.data?.status);

  const sched = await BillingSchedule.findOne({ userId: user._id, chargeType: 'recurring' }).lean();
  const sub = await Subscription.findOne({ userId: user._id }).lean();
  log('recurring schedule', sched && { tier: sched.tier, provider: sched.provider, interval: sched.interval, amount: sched.amount });
  assert(sched && sched.provider === 'paystack' && sched.chargeType === 'recurring', 'recurring schedule not created');
  assert(sub && sub.paymentId === 'AUTH_local_test', 'subscription paymentId not stored');

  // 5b) Execute the recurring charge locally (the scheduler, provider stubbed).
  const paystackClient = require('../config/paystack');
  const scheduler = require('../utils/paystackScheduler');
  const originalCharge = paystackClient.transaction.charge;

  paystackClient.transaction.charge = async () => ({ status: true, data: { status: 'success', reference: 'chg_ok_1', id: 'chg_ok_1' } });
  await BillingSchedule.updateOne({ _id: sched._id }, { $set: { scheduledFor: new Date(Date.now() - 1000) } });
  const pass = await scheduler.processScheduledCharges();
  const done = await BillingSchedule.findById(sched._id).lean();
  const subAfter = await Subscription.findById(sub._id).lean();
  const nextSched = await BillingSchedule.findOne({ userId: user._id, chargeType: 'recurring', status: 'pending', _id: { $ne: sched._id } }).lean();
  log('recurring pass', pass, 'completed=', done && done.status, 'nextBillingDate=', subAfter && subAfter.nextBillingDate, 'next=', Boolean(nextSched));
  assert(done && done.status === 'completed', 'recurring charge did not complete');
  assert(nextSched, 'next recurring schedule not created');
  assert(subAfter && subAfter.nextBillingDate && new Date(subAfter.nextBillingDate) > new Date(), 'subscription period not extended');

  // failure path: a declined charge must fail the schedule and mark past_due
  paystackClient.transaction.charge = async () => { throw new Error('card declined (test)'); };
  const failSched = await BillingSchedule.create({ userId: user._id, subscriptionId: sub._id, provider: 'paystack', chargeType: 'recurring', scheduledFor: new Date(Date.now() - 1000), amount: 30, currency: 'NGN', interval: 'monthly', tier: 'pro', status: 'pending' });
  await scheduler.processScheduledCharges();
  const failed = await BillingSchedule.findById(failSched._id).lean();
  const subFailed = await Subscription.findById(sub._id).lean();
  log('failure pass', 'status=', failed && failed.status, 'attempts=', failed && failed.attempts, 'sub=', subFailed && subFailed.status);
  assert(failed && failed.status === 'failed' && failed.attempts >= 1, 'failed charge not recorded');
  assert(subFailed && subFailed.status === 'past_due', 'subscription not past_due after failure');

  // provider scoping: paystack pass must not claim a flutterwave row
  const other = await BillingSchedule.create({ userId: user._id, subscriptionId: sub._id, provider: 'flutterwave', chargeType: 'recurring', scheduledFor: new Date(Date.now() - 1000), amount: 30, currency: 'USD', interval: 'monthly', tier: 'pro', status: 'pending' });
  await scheduler.processScheduledCharges();
  const otherAfter = await BillingSchedule.findById(other._id).lean();
  log('provider scoping', 'flutterwave row=', otherAfter && otherAfter.status);
  assert(otherAfter && otherAfter.status === 'pending', 'paystack scheduler claimed a flutterwave row');

  // cancel must cancel pending schedules so nothing charges afterwards
  const cancel2 = await call('POST', '/api/v1/billing/cancel', {}, auth);
  const pendingLeft = await BillingSchedule.countDocuments({ userId: user._id, status: 'pending' });
  log('cancel stops pending', cancel2.data?.data?.pendingChargesCancelled, 'pendingLeft=', pendingLeft);
  assert(pendingLeft === 0, 'cancel did not cancel pending schedules');
  paystackClient.transaction.charge = async () => ({ status: true, data: { status: 'success', reference: 'should-not-run', id: 'should-not-run' } });
  const afterCancel = await scheduler.processScheduledCharges();
  log('after cancel pass', afterCancel);
  assert(afterCancel.processed === 0, 'a cancelled schedule was still charged');

  paystackClient.transaction.charge = originalCharge;

  // 6) Flutterwave checkout + webhook
  const flwCo = await call('POST', '/api/v1/billing/checkout', { plan: 'pro', interval: 'monthly', currency: 'USD', provider: 'flutterwave' }, auth);
  log('checkout flutterwave', flwCo.status, flwCo.data?.data?.provider, flwCo.data?.data?.url);
  assert(flwCo.status === 200 && flwCo.data?.data?.provider === 'flutterwave', 'flutterwave checkout failed');

  const usdMinor = canonicalAmountsMinor('pro', 'USD', 'monthly').amountsMinor[0];
  const id3 = id1 + 2;
  const fEvt = {
    event: 'charge.completed',
    data: {
      id: id3,
      tx_ref: `flw_${id3}`,
      status: 'successful',
      amount: usdMinor / 100,
      currency: 'USD',
      customer: { email: user.email },
      meta: { userId: String(user._id), plan: 'pro', interval: 'monthly' },
    },
  };
  const fRaw = JSON.stringify(fEvt);
  const fWh = await call('POST', '/api/v1/billing/webhook/flutterwave', fRaw, { 'verif-hash': process.env.FLUTTERWAVE_WEBHOOK_HASH });
  log('flutterwave webhook', fWh.status, fWh.data?.data);
  assert(fWh.status === 200, 'flutterwave webhook failed');

  log('\nALL PAYMENT CHECKS PASSED');
  server.close();
  await mongoose.disconnect();
  await mongod.stop();
})().catch(async (err) => {
  console.error('✗ FAILED:', err.message);
  try { await mongoose.disconnect(); } catch {}
  process.exit(1);
});
