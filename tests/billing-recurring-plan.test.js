'use strict';

const { nextChargeAt, recurringIdempotencyKey } = require('../server/services/billing/recurringPlan');

test('nextChargeAt adds one month or one year', () => {
  const from = new Date('2026-12-07T00:00:00.000Z');
  expect(nextChargeAt('monthly', from).toISOString()).toBe('2027-01-06T00:00:00.000Z');
  expect(nextChargeAt('yearly', from).toISOString()).toBe('2027-12-07T00:00:00.000Z');
});

test('recurring idempotency key is stable per user/plan/interval/date', () => {
  const next = new Date('2027-01-06T00:00:00.000Z');
  const a = recurringIdempotencyKey({ userId: 'u1', plan: 'pro', interval: 'monthly', next });
  const b = recurringIdempotencyKey({ userId: 'u1', plan: 'pro', interval: 'monthly', next });
  expect(a).toBe(b);
  expect(a).toBe('recurring:u1:pro:monthly:2027-01-06T00:00:00.000Z');
});
