'use strict';

jest.mock('../models/WebhookEvent', () => {
  const rows = new Map(); // `${provider}:${reference}` -> row
  const k = (p, r) => `${p}:${String(r)}`;
  const clone = (r) => (r ? JSON.parse(JSON.stringify(r)) : r);
  const api = {
    __rows: rows,
    __reset() { rows.clear(); },
    __seed(row) {
      const full = { attempts: 0, failureCount: 0, duplicateCount: 0, status: 'received', claimedAt: null, lastError: '', eventType: '', ...row };
      rows.set(k(full.provider, full.reference), full);
      return clone(full);
    },
    __get(provider, reference) { return clone(rows.get(k(provider, reference))); },
    __delete(provider, reference) { rows.delete(k(provider, reference)); },
    async create(doc) {
      const key = k(doc.provider, doc.reference);
      const dupEventId = [...rows.values()].some((r) => r.provider === doc.provider && r.eventId === doc.eventId);
      if (rows.has(key) || dupEventId) {
        const err = new Error('E11000 duplicate key');
        err.code = 11000;
        throw err;
      }
      const row = { attempts: 0, failureCount: 0, duplicateCount: 0, claimedAt: null, status: 'received', eventType: '', ...doc };
      rows.set(key, row);
      return clone(row);
    },
    async findOne(filter) { return clone(rows.get(k(filter.provider, filter.reference))) || null; },
    async findOneAndUpdate(filter, update) {
      const r = rows.get(k(filter.provider, filter.reference));
      if (!r) return null;
      if (filter.status && filter.status.$in && !filter.status.$in.includes(r.status)) return null;
      if (filter.attempts && filter.attempts.$lt !== undefined && !(r.attempts < filter.attempts.$lt)) return null;
      const conds = filter.$or || [];
      if (conds.length) {
        const ok = [];
        if (conds.some((c) => c.claimedAt === null) && (r.claimedAt === null || r.claimedAt === undefined)) ok.push(true);
        const lte = conds.find((c) => c.claimedAt && c.claimedAt.$lte);
        if (lte && r.claimedAt && new Date(r.claimedAt).getTime() <= new Date(lte.claimedAt.$lte).getTime()) ok.push(true);
        if (!ok.length) return null;
      }
      if (update.$set) Object.assign(r, update.$set);
      if (update.$inc) for (const [kk, vv] of Object.entries(update.$inc)) r[kk] = (r[kk] || 0) + vv;
      return clone(r);
    },
    async updateOne(filter, update) {
      const r = rows.get(k(filter.provider, filter.reference));
      if (!r) return { matchedCount: 0 };
      if (filter.status && filter.status.$in && !filter.status.$in.includes(r.status)) return { matchedCount: 0 };
      if (filter.status && typeof filter.status === 'string' && r.status !== filter.status) return { matchedCount: 0 };
      if (filter.attempts && filter.attempts.$gte !== undefined && !(r.attempts >= filter.attempts.$gte)) return { matchedCount: 0 };
      if (update.$set) Object.assign(r, update.$set);
      if (update.$inc) for (const [kk, vv] of Object.entries(update.$inc)) r[kk] = (r[kk] || 0) + vv;
      return { matchedCount: 1 };
    },
  };
  return api;
});

const WebhookEvent = require('../models/WebhookEvent');
const { processWebhookOnce, STALE_MS } = require('../utils/webhookIdempotency');

describe('webhook idempotency (P1-9)', () => {
  beforeEach(() => WebhookEvent.__reset());

  test('applies effects once; duplicate reference is a no-op', async () => {
    let applied = 0;
    const apply = async () => { applied += 1; };

    const first = await processWebhookOnce({ provider: 'paystack', eventType: 'charge.success', reference: 'ref-1', apply });
    const second = await processWebhookOnce({ provider: 'paystack', eventType: 'charge.success', reference: 'ref-1', apply });

    expect(first.applied).toBe(true);
    expect(first.kind).toBe('payment.succeeded');
    expect(second).toEqual({ applied: false, reason: 'duplicate', kind: 'payment.succeeded', duplicateCount: 1 });
    expect(applied).toBe(1);
    expect(WebhookEvent.__get('paystack', 'ref-1').status).toBe('processed');
  });

  test('records eventId as eventType:reference', async () => {
    await processWebhookOnce({ provider: 'paystack', eventType: 'charge.success', reference: 'ref-2', apply: async () => {} });
    expect(WebhookEvent.__get('paystack', 'ref-2').eventId).toBe('charge.success:ref-2');
  });

  test('a different event type for the same transaction does not double-apply', async () => {
    let applied = 0;
    const apply = async () => { applied += 1; };

    await processWebhookOnce({ provider: 'flutterwave', eventType: 'charge.completed', reference: 'tx-9', apply });
    const second = await processWebhookOnce({ provider: 'flutterwave', eventType: 'subscription.cancel', reference: 'tx-9', apply });

    expect(second.applied).toBe(false);
    expect(applied).toBe(1);
  });

  test('retries after a crash between claim and apply (stale processing) exactly once', async () => {
    WebhookEvent.__seed({ provider: 'flutterwave', eventId: 'charge.completed:tx-crash', reference: 'tx-crash', eventType: 'charge.completed', status: 'processing', claimedAt: new Date(Date.now() - STALE_MS - 60000), attempts: 1 });

    let applied = 0;
    const result = await processWebhookOnce({ provider: 'flutterwave', eventType: 'charge.completed', reference: 'tx-crash', apply: async () => { applied += 1; } });

    expect(result.applied).toBe(true);
    expect(applied).toBe(1);
    expect(WebhookEvent.__get('flutterwave', 'tx-crash').status).toBe('processed');
    expect(WebhookEvent.__get('flutterwave', 'tx-crash').attempts).toBe(2);
  });

  test('does not apply while a fresh claim is in progress', async () => {
    WebhookEvent.__seed({ provider: 'paystack', eventId: 'charge.success:inflight', reference: 'inflight', status: 'processing', claimedAt: new Date(), attempts: 1 });

    let applied = 0;
    const result = await processWebhookOnce({ provider: 'paystack', eventType: 'charge.success', reference: 'inflight', apply: async () => { applied += 1; } });

    expect(result).toEqual({ applied: false, reason: 'in_progress', kind: 'payment.succeeded' });
    expect(applied).toBe(0);
  });

  test('re-applies after the effect ran but the processed mark was lost (at-least-once window)', async () => {
    await processWebhookOnce({ provider: 'paystack', eventType: 'charge.success', reference: 'ref-lost', apply: async () => {} });

    // Simulate the processed mark being lost (crash between effect and mark).
    const row = WebhookEvent.__rows.get('paystack:ref-lost');
    row.status = 'processing';
    row.claimedAt = new Date(Date.now() - STALE_MS - 60000);

    let applied = 0;
    const replay = await processWebhookOnce({ provider: 'paystack', eventType: 'charge.success', reference: 'ref-lost', apply: async () => { applied += 1; } });

    expect(replay.applied).toBe(true);
    expect(applied).toBe(1);
    expect(WebhookEvent.__get('paystack', 'ref-lost').status).toBe('processed');
  });

  test('replays as new after the ledger row has expired (TTL)', async () => {
    let applied = 0;
    const apply = async () => { applied += 1; };

    await processWebhookOnce({ provider: 'paystack', eventType: 'charge.success', reference: 'ref-ttl', apply });
    expect(applied).toBe(1);

    // Simulate the 90-day TTL expiring the row.
    WebhookEvent.__delete('paystack', 'ref-ttl');

    const replay = await processWebhookOnce({ provider: 'paystack', eventType: 'charge.success', reference: 'ref-ttl', apply });
    expect(replay.applied).toBe(true);
    expect(applied).toBe(2);
  });

  test('resets to received on apply failure and applies exactly once on retry', async () => {
    await expect(
      processWebhookOnce({ provider: 'paystack', eventType: 'charge.success', reference: 'evt-retry', apply: async () => { throw new Error('boom'); } })
    ).rejects.toThrow('boom');

    expect(WebhookEvent.__get('paystack', 'evt-retry').status).toBe('received');
    expect(WebhookEvent.__get('paystack', 'evt-retry').lastError).toMatch(/boom/);

    const row = WebhookEvent.__rows.get('paystack:evt-retry');
    row.claimedAt = new Date(Date.now() - STALE_MS - 60000);

    let applied = 0;
    const retry = await processWebhookOnce({ provider: 'paystack', eventType: 'charge.success', reference: 'evt-retry', apply: async () => { applied += 1; } });
    expect(retry.applied).toBe(true);
    expect(applied).toBe(1);
  });

  test('records the classified kind on the ledger row', async () => {
    await processWebhookOnce({ provider: 'stripe', eventType: 'customer.subscription.updated', reference: 'sub-1', apply: async () => {} });

    const row = WebhookEvent.__get('stripe', 'sub-1');
    expect(row.kind).toBe('subscription.updated');
    expect(row.eventType).toBe('customer.subscription.updated');
  });

  test('an unclassified event is recorded as unknown, not dropped', async () => {
    let applied = 0;
    const result = await processWebhookOnce({
      provider: 'paystack',
      eventType: 'customer.identification.failed',
      reference: 'unclassified-1',
      apply: async () => { applied += 1; },
    });

    expect(result.kind).toBe('unknown');
    // Route-level handling still decides whether to apply; classification is
    // descriptive. What matters is the delivery is on the ledger.
    expect(applied).toBe(1);
    expect(WebhookEvent.__get('paystack', 'unclassified-1').kind).toBe('unknown');
  });

  test('a caller-supplied kind wins over classification', async () => {
    const result = await processWebhookOnce({
      provider: 'paystack',
      eventType: 'charge.success',
      reference: 'override-1',
      kind: 'payment.succeeded',
      apply: async () => {},
    });

    expect(result.kind).toBe('payment.succeeded');
  });

  test('counts duplicate deliveries atomically', async () => {
    await processWebhookOnce({ provider: 'paystack', eventType: 'charge.success', reference: 'dup-count', apply: async () => {} });

    const r1 = await processWebhookOnce({ provider: 'paystack', eventType: 'charge.success', reference: 'dup-count', apply: async () => {} });
    const r2 = await processWebhookOnce({ provider: 'paystack', eventType: 'charge.success', reference: 'dup-count', apply: async () => {} });

    expect(r1.duplicateCount).toBe(1);
    expect(r2.duplicateCount).toBe(2);
    expect(WebhookEvent.__get('paystack', 'dup-count').duplicateCount).toBe(2);
  });

  test('counts apply failures atomically', async () => {
    await expect(
      processWebhookOnce({ provider: 'paystack', eventType: 'charge.success', reference: 'fail-count', apply: async () => { throw new Error('boom'); } })
    ).rejects.toThrow('boom');

    expect(WebhookEvent.__get('paystack', 'fail-count').failureCount).toBe(1);
    expect(WebhookEvent.__get('paystack', 'fail-count').status).toBe('received');

    // A successful retry does not add to the failure count.
    const row = WebhookEvent.__rows.get('paystack:fail-count');
    row.claimedAt = new Date(Date.now() - STALE_MS - 60000);
    await processWebhookOnce({ provider: 'paystack', eventType: 'charge.success', reference: 'fail-count', apply: async () => {} });

    expect(WebhookEvent.__get('paystack', 'fail-count').failureCount).toBe(1);
    expect(WebhookEvent.__get('paystack', 'fail-count').status).toBe('processed');
  });

  test('parks the row in failed and stops applying once MAX_ATTEMPTS is reached', async () => {
    const { MAX_ATTEMPTS } = require('../utils/webhookLedgerState');
    WebhookEvent.__seed({
      provider: 'paystack', eventId: 'charge.success:exhausted', reference: 'exhausted',
      eventType: 'charge.success', status: 'processing',
      claimedAt: new Date(Date.now() - STALE_MS - 60000), attempts: MAX_ATTEMPTS,
    });

    let applied = 0;
    const result = await processWebhookOnce({
      provider: 'paystack', eventType: 'charge.success', reference: 'exhausted',
      apply: async () => { applied += 1; },
    });

    expect(result.applied).toBe(false);
    expect(result.reason).toBe('exhausted');
    expect(result.attempts).toBe(MAX_ATTEMPTS);
    expect(applied).toBe(0);
    expect(WebhookEvent.__get('paystack', 'exhausted').status).toBe('failed');
  });

  test('a processed row is never resurrected by a late writer', async () => {
    await processWebhookOnce({ provider: 'paystack', eventType: 'charge.success', reference: 'terminal', apply: async () => {} });
    expect(WebhookEvent.__get('paystack', 'terminal').status).toBe('processed');

    // A duplicate delivery of a processed row never applies effects again.
    let applied = 0;
    const dup = await processWebhookOnce({ provider: 'paystack', eventType: 'charge.success', reference: 'terminal', apply: async () => { applied += 1; } });
    expect(dup.applied).toBe(false);
    expect(dup.reason).toBe('duplicate');
    expect(applied).toBe(0);
    expect(WebhookEvent.__get('paystack', 'terminal').status).toBe('processed');
  });

  test('requires a reference', async () => {
    await expect(processWebhookOnce({ provider: 'paystack', eventType: 'charge.success', reference: '', apply: async () => {} }))
      .rejects.toThrow(/reference is required/);
  });
});
