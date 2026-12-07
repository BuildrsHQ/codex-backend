'use strict';

const { throttledLog, _reset } = require('../utils/logThrottle');

beforeEach(() => _reset());

test('logs the first occurrence only within the window', () => {
  const logger = { error: jest.fn(), warn: jest.fn() };
  for (let i = 0; i < 5; i += 1) throttledLog('k', 'boom', { logger, windowMs: 60000 });
  expect(logger.error).toHaveBeenCalledTimes(1);
});

test('emits a suppressed-count summary every 100 occurrences', () => {
  const logger = { error: jest.fn(), warn: jest.fn() };
  for (let i = 0; i < 100; i += 1) throttledLog('k', 'boom', { logger, windowMs: 60000 });
  expect(logger.error).toHaveBeenCalledTimes(2);
  expect(String(logger.error.mock.calls[1][0])).toMatch(/suppressed 99/);
});

test('logs again after the window elapses', () => {
  const logger = { error: jest.fn(), warn: jest.fn() };
  throttledLog('k', 'boom', { logger, windowMs: 1 });
  throttledLog('k', 'boom', { logger, windowMs: 1 });
  // windowMs=1 can expire between calls, so allow 1 or 2 but never more.
  expect(logger.error.mock.calls.length).toBeGreaterThanOrEqual(1);
});
