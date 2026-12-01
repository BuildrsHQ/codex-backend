'use strict';

const fs = require('fs');
const path = require('path');

describe('autoValidator host-exec gate (P0-5)', () => {
  const original = {
    NODE_ENV: process.env.NODE_ENV,
    VALIDATOR_ALLOW_HOST_EXEC: process.env.VALIDATOR_ALLOW_HOST_EXEC,
  };
  let autoValidator;

  beforeAll(() => {
    // eslint-disable-next-line global-require
    autoValidator = require('../utils/autoValidator');
  });

  afterEach(() => {
    for (const key of Object.keys(original)) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
  });

  test('refuses to run project commands on the host in production', async () => {
    process.env.NODE_ENV = 'production';
    delete process.env.VALIDATOR_ALLOW_HOST_EXEC;

    const result = await autoValidator.validate({ workspaceId: 'workspace-1' });

    // A sealed host is a failure with a code callers can branch on — never a
    // "skipped" result that looks like success.
    expect(result.success).toBe(false);
    expect(result.error).toBe('HOST_EXEC_FORBIDDEN');
    expect(result.skipped).toBeUndefined();
    expect(result.commandsRun).toEqual([]);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].code).toBe('HOST_EXEC_FORBIDDEN');
    expect(result.errors[0].severity).toBe('error');
    expect(result.errors[0].message).toMatch(/disabled on the application host/i);
    expect(result.summary).toMatch(/unavailable/i);
    expect(result.summary).toMatch(/No commands were run/i);
  });

  test('an env opt-in cannot unseal production', async () => {
    process.env.NODE_ENV = 'production';
    process.env.VALIDATOR_ALLOW_HOST_EXEC = 'true';

    const result = await autoValidator.validate({ workspaceId: 'workspace-1' });

    expect(result.success).toBe(false);
    expect(result.error).toBe('HOST_EXEC_FORBIDDEN');
    expect(result.commandsRun).toEqual([]);
  });

  test('an unset NODE_ENV is sealed too', async () => {
    delete process.env.NODE_ENV;
    process.env.VALIDATOR_ALLOW_HOST_EXEC = 'true';

    const result = await autoValidator.validate({ workspaceId: 'workspace-1' });

    expect(result.success).toBe(false);
    expect(result.error).toBe('HOST_EXEC_FORBIDDEN');
  });

  test('proceeds in test/development', async () => {
    process.env.NODE_ENV = 'test';
    delete process.env.VALIDATOR_ALLOW_HOST_EXEC;

    const originalDetect = autoValidator.detectConfig;
    autoValidator.detectConfig = async () => ({ hasConfig: false });
    try {
      const result = await autoValidator.validate({ workspaceId: 'workspace-1' });
      expect(result.error).toBeUndefined();
      expect(result.skipped).toBeUndefined();
      expect(result.summary).toMatch(/No recognized project manifest/i);
    } finally {
      autoValidator.detectConfig = originalDetect;
    }
  });
});

describe('every autoValidator caller surfaces a sealed host', () => {
  const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

  // The gate returns a normal-looking result object, so a caller that only
  // checks `success` would be fine — but one that ignores the result entirely
  // would silently approve or redeploy unverified code. These call sites are
  // the three that consume validate().
  test.each([
    ['routes/agent-v1.js', /HOST_EXEC_FORBIDDEN/],
    ['utils/agentOrchestrator.js', /HOST_EXEC_FORBIDDEN/],
    ['utils/deploymentSelfHeal.js', /HOST_EXEC_FORBIDDEN/],
  ])('%s branches on HOST_EXEC_FORBIDDEN', (file, pattern) => {
    expect(read(file)).toMatch(pattern);
  });

  test('no caller still treats the sealed result as a skip', () => {
    for (const file of ['routes/agent-v1.js', 'utils/agentOrchestrator.js', 'utils/deploymentSelfHeal.js']) {
      expect(read(file)).not.toMatch(/autoValidation?\.skipped|validation\?\.skipped/);
    }
  });
});
