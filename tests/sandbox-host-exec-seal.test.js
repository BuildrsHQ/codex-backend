'use strict';

/**
 * C1: host execution must be sealed in production. `SANDBOX_ALLOW_HOST_EXEC`
 * is a local-development opt-in; it must never let user code run on the app
 * host in production, even when explicitly set.
 */

const sandbox = require('../utils/sandboxExecutor');
const hostExecAllowed = sandbox.hostExecAllowed;

const saved = {};
beforeEach(() => {
  for (const k of ['NODE_ENV', 'SANDBOX_ALLOW_HOST_EXEC']) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
});
afterEach(() => {
  for (const k of ['NODE_ENV', 'SANDBOX_ALLOW_HOST_EXEC']) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

test('production refuses host exec even when opted in', () => {
  process.env.NODE_ENV = 'production';
  process.env.SANDBOX_ALLOW_HOST_EXEC = 'true';
  expect(hostExecAllowed()).toBe(false);
});

test('production refuses host exec by default', () => {
  process.env.NODE_ENV = 'production';
  expect(hostExecAllowed()).toBe(false);
});

test('development can opt in', () => {
  process.env.NODE_ENV = 'development';
  process.env.SANDBOX_ALLOW_HOST_EXEC = 'true';
  expect(hostExecAllowed()).toBe(true);
});

test('development is off by default', () => {
  process.env.NODE_ENV = 'development';
  expect(hostExecAllowed()).toBe(false);
});

test('missing NODE_ENV behaves like development (explicit opt-in only)', () => {
  delete process.env.NODE_ENV;
  process.env.SANDBOX_ALLOW_HOST_EXEC = 'true';
  expect(hostExecAllowed()).toBe(true);
});
