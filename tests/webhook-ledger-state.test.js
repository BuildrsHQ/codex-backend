'use strict';

const {
  STATES,
  TRANSITIONS,
  MAX_ATTEMPTS,
  canTransition,
  sourcesFor,
  isTerminal,
  afterApplyError,
} = require('../utils/webhookLedgerState');

describe('webhook ledger state machine', () => {
  test('STATES covers the four persisted statuses', () => {
    expect(Object.values(STATES)).toEqual(['received', 'processing', 'processed', 'failed']);
  });

  test('processed is terminal — nothing may leave it', () => {
    expect(isTerminal(STATES.PROCESSED)).toBe(true);
    expect(TRANSITIONS[STATES.PROCESSED]).toEqual([]);
    for (const next of Object.values(STATES)) {
      expect(canTransition(STATES.PROCESSED, next)).toBe(false);
    }
  });

  test('the legal transitions match the lifecycle', () => {
    // received can be claimed, or parked straight to failed.
    expect(canTransition('received', 'processing')).toBe(true);
    expect(canTransition('received', 'failed')).toBe(true);
    expect(canTransition('received', 'processed')).toBe(false);

    // processing may re-claim, succeed, fail, or be parked.
    expect(canTransition('processing', 'processing')).toBe(true);
    expect(canTransition('processing', 'processed')).toBe(true);
    expect(canTransition('processing', 'received')).toBe(true);
    expect(canTransition('processing', 'failed')).toBe(true);

    // failed is retryable but only into processing or processed.
    expect(canTransition('failed', 'processing')).toBe(true);
    expect(canTransition('failed', 'processed')).toBe(true);
    expect(canTransition('failed', 'received')).toBe(false);
  });

  test('sourcesFor is the inverse of canTransition', () => {
    for (const to of Object.values(STATES)) {
      const sources = sourcesFor(to);
      for (const from of Object.values(STATES)) {
        expect(sources.includes(from)).toBe(canTransition(from, to));
      }
    }
  });

  test('sourcesFor(processing) is exactly the claimable set', () => {
    expect(sourcesFor(STATES.PROCESSING).sort()).toEqual(['failed', 'processing', 'received']);
  });

  test('afterApplyError parks the row once attempts are exhausted', () => {
    expect(afterApplyError(MAX_ATTEMPTS - 1)).toBe('received');
    expect(afterApplyError(MAX_ATTEMPTS)).toBe('failed');
    expect(afterApplyError(MAX_ATTEMPTS + 5)).toBe('failed');
  });

  test('MAX_ATTEMPTS honours WEBHOOK_MAX_ATTEMPTS', () => {
    const original = process.env.WEBHOOK_MAX_ATTEMPTS;
    process.env.WEBHOOK_MAX_ATTEMPTS = '3';
    jest.resetModules();
    const { MAX_ATTEMPTS: m } = require('../utils/webhookLedgerState');
    expect(m).toBe(3);
    if (original === undefined) delete process.env.WEBHOOK_MAX_ATTEMPTS;
    else process.env.WEBHOOK_MAX_ATTEMPTS = original;
    jest.resetModules();
  });

  test('unknown states have no transitions', () => {
    expect(canTransition('nope', 'processing')).toBe(false);
    expect(isTerminal('nope')).toBe(false);
    expect(sourcesFor('nope')).toEqual([]);
  });
});
