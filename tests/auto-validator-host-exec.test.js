'use strict';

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

  test('refuses to run project commands on the host in production by default', async () => {
    process.env.NODE_ENV = 'production';
    delete process.env.VALIDATOR_ALLOW_HOST_EXEC;

    const result = await autoValidator.validate({ workspaceId: 'workspace-1' });

    expect(result.skipped).toBe(true);
    expect(result.success).toBe(false);
    expect(result.commandsRun).toEqual([]);
    expect(result.summary).toMatch(/disabled on the application host/i);
  });

  test('proceeds when host execution is explicitly enabled', async () => {
    process.env.NODE_ENV = 'test';
    delete process.env.VALIDATOR_ALLOW_HOST_EXEC;

    const originalDetect = autoValidator.detectConfig;
    autoValidator.detectConfig = async () => ({ hasConfig: false });
    try {
      const result = await autoValidator.validate({ workspaceId: 'workspace-1' });
      expect(result.skipped).toBeUndefined();
      expect(result.summary).toMatch(/No recognized project manifest/i);
    } finally {
      autoValidator.detectConfig = originalDetect;
    }
  });
});
