'use strict';

jest.mock('../models/WebhookEvent', () => {
  const rows = new Map();
  const k = (p, e) => `${p}:${e}`;
  const clone = (r) => (r ? JSON.parse(JSON.stringify(r)) : r);
  const api = {
    __rows: rows,
    __reset() { rows.clear(); },
    __seed(row) {
      const full = { attempts: 0, status: 'received', claimedAt: null, lastError: '', ...row };
      rows.set(k(full.provider, full.eventId), full);
      return clone(full);
    },
    __get(provider, eventId) { return clone(rows.get(k(provider, eventId))); },
    async create(doc) {
      const key = k(doc.provider, doc.eventId);
      if (rows.has(key)) {
        const err = new Error('E11000 duplicate key');
        err.code = 11000;
        throw err;
      }
      const row = { attempts: 0, claimedAt: null, status: 'received', ...doc };
      rows.set(key, row);
      return clone(row);
    },
    async findOne(filter) {
      return clone(rows.get(k(filter.provider, filter.eventId))) || null;
    },
    async findOneAndUpdate(filter, update) {
      const r = rows.get(k(filter.provider, filter.eventId));
      if (!r) return null;
      if (filter.status && filter.status.$in && !filter.status.$in.includes(r.status)) return null;
      const conds = filter.$or || [];
      if (conds.length) {
        const stash = [];
        if (conds.some((c) => c.claimedAt === null) && (r.claimedAt === null || r.claimedAt === undefined)) stash.push(true);
        const lte = conds.find((c) => c.claimedAt && c.claimedAt.$lte);
        if (lte && r.claimedAt && new Date(r.claimedAt).getTime() <= new Date(lte.claimedAt.$lte).getTime()) stash.push(true);
        if (!stash.length) return null;
      }
      if (update.$set) Object.assign(r, update.$set);
      if (update.$inc) for (const [kk, vv] of Object.entries(update.$inc)) r[kk] = (r[kk] || 0) + vv;
      return clone(r);
    },
    async updateOne(filter, update) {
      const r = rows.get(k(filter.provider, filter.eventId));
      if (!r) return { matchedCount: 0 };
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

  test('applies effects once; duplicate delivery is a no-op', async () => {
    let applied = 0;
    const apply = async () => { applied += 1; };

    const first = await processWebhookOnce({ provider: 'paystack', eventId: 'evt-1', apply });
    const second = await processWebhookOnce({ provider: 'paystack', eventId: 'evt-1', apply });

    expect(first.applied).toBe(true);
    expect(second).toEqual({ applied: false, reason: 'duplicate' });
    expect(applied).toBe(1);
    expect(WebhookEvent.__get('paystack', 'evt-1').status).toBe('processed');
  });

  test('retries after a crash between claim and apply (stale processing) exactly once', async () => {
    const stale = new Date(Date.now() - STALE_MS - 60000);
    WebhookEvent.__seed({ provider: 'flutterwave', eventId: 'evt-crash', status: 'processing', claimedAt: stale, attempts: 1 });

    let applied = 0;
    const result = await processWebhookOnce({ provider: 'flutterwave', eventId: 'evt-crash', apply: async () => { applied += 1; } });

    expect(result.applied).toBe(true);
    expect(applied).toBe(1);
    const row = WebhookEvent.__get('flutterwave', 'evt-crash');
    expect(row.status).toBe('processed');
    expect(row.attempts).toBe(2);
  });

  test('does not apply while a fresh claim is in progress', async () => {
    WebhookEvent.__seed({ provider: 'paystack', eventId: 'evt-inflight', status: 'processing', claimedAt: new Date(), attempts: 1 });

    let applied = 0;
    const result = await processWebhookOnce({ provider: 'paystack', eventId: 'evt-inflight', apply: async () => { applied += 1; } });

    expect(result).toEqual({ applied: false, reason: 'in_progress' });
    expect(applied).toBe(0);
  });

  test('resets to received on apply failure and applies exactly once on retry', async () => {
    await expect(
      processWebhookOnce({ provider: 'paystack', eventId: 'evt-retry', apply: async () => { throw new Error('boom'); } })
    ).rejects.toThrow('boom');

    const failedRow = WebhookEvent.__get('paystack', 'evt-retry');
    expect(failedRow.status).toBe('received');
    expect(failedRow.lastError).toMatch(/boom/);

    // Simulate the retry window passing.
    const row = WebhookEvent.__rows.get('paystack:evt-retry');
    row.claimedAt = new Date(Date.now() - STALE_MS - 60000);

    let applied = 0;
    const retry = await processWebhookOnce({ provider: 'paystack', eventId: 'evt-retry', apply: async () => { applied += 1; } });
    expect(retry.applied).toBe(true);
    expect(applied).toBe(1);

    const again = await processWebhookOnce({ provider: 'paystack', eventId: 'evt-retry', apply: async () => { applied += 1; } });
    expect(again.applied).toBe(false);
    expect(applied).toBe(1);
  });

  test('requires an eventId', async () => {
    await expect(processWebhookOnce({ provider: 'paystack', eventId: '', apply: async () => {} }))
      .rejects.toThrow(/eventId is required/);
  });
});
