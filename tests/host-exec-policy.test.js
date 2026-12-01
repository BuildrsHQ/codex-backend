'use strict';

const policy = require('../utils/hostExecPolicy');

describe('hostExecPolicy', () => {
  const original = {
    NODE_ENV: process.env.NODE_ENV,
    VALIDATOR_ALLOW_HOST_EXEC: process.env.VALIDATOR_ALLOW_HOST_EXEC,
  };

  afterEach(() => {
    for (const key of Object.keys(original)) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
  });

  test('fails closed in production without an explicit opt-in', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.VALIDATOR_ALLOW_HOST_EXEC;

    expect(policy.hostExecAllowed({ name: 'validator' })).toBe(false);
    expect(() => policy.assertHostExecAllowed({ name: 'validator' })).toThrow(/Refusing/);
    try {
      policy.assertHostExecAllowed({ name: 'validator' });
    } catch (err) {
      expect(err.code).toBe('HOST_EXEC_FORBIDDEN');
    }
  });

  test('allows production only with the explicit opt-in env', () => {
    process.env.NODE_ENV = 'production';
    process.env.VALIDATOR_ALLOW_HOST_EXEC = 'true';

    expect(policy.hostExecAllowed({ name: 'validator' })).toBe(true);
    expect(() => policy.assertHostExecAllowed({ name: 'validator' })).not.toThrow();
  });

  test('allows host execution outside production', () => {
    process.env.NODE_ENV = 'test';
    delete process.env.VALIDATOR_ALLOW_HOST_EXEC;

    expect(policy.hostExecAllowed({ name: 'validator' })).toBe(true);
  });
});
