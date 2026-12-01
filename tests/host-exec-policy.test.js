'use strict';

const policy = require('../utils/hostExecPolicy');

describe('hostExecPolicy (hard seal)', () => {
  const original = {
    NODE_ENV: process.env.NODE_ENV,
    VALIDATOR_ALLOW_HOST_EXEC: process.env.VALIDATOR_ALLOW_HOST_EXEC,
    ALLOW_HOST_EXEC: process.env.ALLOW_HOST_EXEC,
  };

  afterEach(() => {
    for (const key of Object.keys(original)) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
  });

  test('fails closed in production', () => {
    process.env.NODE_ENV = 'production';

    expect(policy.hostExecAllowed({ name: 'validator' })).toBe(false);
    expect(() => policy.assertHostExecAllowed({ name: 'validator' })).toThrow(/Refusing/);
    try {
      policy.assertHostExecAllowed({ name: 'validator' });
    } catch (err) {
      expect(err.code).toBe('HOST_EXEC_FORBIDDEN');
    }
  });

  test('an env opt-in cannot override the production refusal', () => {
    process.env.NODE_ENV = 'production';
    process.env.VALIDATOR_ALLOW_HOST_EXEC = 'true';
    process.env.ALLOW_HOST_EXEC = 'true';

    expect(policy.hostExecAllowed({ name: 'validator' })).toBe(false);
    expect(() => policy.assertHostExecAllowed({ name: 'validator' })).toThrow(/HOST_EXEC_FORBIDDEN|Refusing/);
  });

  test('an unset NODE_ENV is sealed, not a bypass', () => {
    // The old gate allowed host execution whenever NODE_ENV !== 'production',
    // so simply dropping the variable enabled it.
    delete process.env.NODE_ENV;
    process.env.VALIDATOR_ALLOW_HOST_EXEC = 'true';

    expect(policy.hostExecAllowed({ name: 'validator' })).toBe(false);
    expect(policy.isProduction()).toBe(true);
  });

  test('unknown or staging environments are sealed', () => {
    for (const value of ['staging', 'ci', 'Production ', 'prod', '']) {
      process.env.NODE_ENV = value;
      expect(policy.hostExecAllowed({ name: 'validator' })).toBe(false);
    }
  });

  test('allows host execution only for an explicit development/test NODE_ENV', () => {
    process.env.NODE_ENV = 'test';
    expect(policy.hostExecAllowed({ name: 'validator' })).toBe(true);

    process.env.NODE_ENV = 'development';
    expect(policy.hostExecAllowed({ name: 'validator' })).toBe(true);

    // Case and whitespace must not turn the gate off.
    process.env.NODE_ENV = ' TEST ';
    expect(policy.hostExecAllowed({ name: 'validator' })).toBe(true);
  });

  test('the refusal names the gate and points at an isolated runner', () => {
    process.env.NODE_ENV = 'production';
    process.env.VALIDATOR_ALLOW_HOST_EXEC = 'true';

    let error;
    try {
      policy.assertHostExecAllowed({ name: 'validator' });
    } catch (err) {
      error = err;
    }

    expect(error).toBeDefined();
    expect(error.message).toMatch(/validator/);
    expect(error.message).toMatch(/sandbox|VPS runner/);
    expect(error.message).toMatch(/no env override/i);
    expect(error.message).not.toMatch(/set VALIDATOR_ALLOW_HOST_EXEC=true to opt in/);
  });
});
