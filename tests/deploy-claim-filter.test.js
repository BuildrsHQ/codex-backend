'use strict';

/**
 * A deploy claim must be reclaimable when a previous attempt crashed and left
 * `buildRunId` behind (terminal or stale `building`/`deploying`). Otherwise the
 * row wedges and every redeploy returns 409 "already running".
 */

const { buildDeployClaimFilter, staleMs } = require('../utils/deployClaim');

const RUNNING = ['building', 'deploying'];
const TERMINAL = ['failed', 'stopped', 'success'];

const saved = {};
beforeEach(() => {
  for (const k of ['DEPLOY_CLAIM_STALE_MS', 'DEPLOY_TIMEOUT_MS']) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
});
afterEach(() => {
  for (const k of ['DEPLOY_CLAIM_STALE_MS', 'DEPLOY_TIMEOUT_MS']) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

function clauseMatches(clause, doc) {
  return Object.entries(clause).every(([key, cond]) => {
    if (key === 'status') {
      if (cond.$nin) return !cond.$nin.includes(doc.status);
      if (cond.$in) return cond.$in.includes(doc.status);
    }
    if (key === 'buildRunId') {
      if (cond === null) return doc.buildRunId === null || doc.buildRunId === undefined;
      if (cond.$in) return cond.$in.includes(doc.buildRunId);
    }
    if (key === 'updatedAt' && cond.$lte) {
      return new Date(doc.updatedAt).getTime() <= new Date(cond.$lte).getTime();
    }
    return false;
  });
}
const matches = (filter, doc) => filter.$or.some((clause) => clauseMatches(clause, doc));

test('terminal rows are reclaimable even with a leftover buildRunId', () => {
  const now = Date.now();
  const filter = buildDeployClaimFilter({ id: 'd1', userId: 'u1', now });
  for (const status of TERMINAL) {
    expect(matches(filter, { status, buildRunId: 'stale-run', updatedAt: new Date(now) })).toBe(true);
  }
});

test('idle row without buildRunId is reclaimable', () => {
  const now = Date.now();
  const filter = buildDeployClaimFilter({ id: 'd1', userId: 'u1', now });
  expect(matches(filter, { status: 'pending', buildRunId: null, updatedAt: new Date(now) })).toBe(true);
});

test('a fresh running deploy is not reclaimable', () => {
  const now = Date.now();
  const filter = buildDeployClaimFilter({ id: 'd1', userId: 'u1', now });
  for (const status of RUNNING) {
    expect(matches(filter, { status, buildRunId: 'live-run', updatedAt: new Date(now - 60 * 1000) })).toBe(false);
  }
});

test('a stale running deploy (crash) becomes reclaimable', () => {
  const now = Date.now();
  const filter = buildDeployClaimFilter({ id: 'd1', userId: 'u1', now });
  const staleAt = new Date(now - staleMs() - 1000);
  for (const status of RUNNING) {
    expect(matches(filter, { status, buildRunId: 'crashed-run', updatedAt: staleAt })).toBe(true);
  }
});

test('stale window follows the deploy timeout and can be overridden', () => {
  process.env.DEPLOY_TIMEOUT_MS = '1800000';
  expect(staleMs()).toBe(1800000 + 10 * 60 * 1000);
  process.env.DEPLOY_CLAIM_STALE_MS = '120000';
  expect(staleMs()).toBe(120000);
});
