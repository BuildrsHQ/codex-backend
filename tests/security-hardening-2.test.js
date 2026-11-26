const crypto = require('crypto');
const { PaystackAdapter } = require('../server/services/billing/adapters/paystack');
const { FlutterwaveAdapter } = require('../server/services/billing/adapters/flutterwave');
const sandboxSecurity = require('../utils/sandboxSecurity');
const agentApprovalService = require('../utils/agentApprovalService');

jest.mock('../models/AgentExecution', () => ({ findOneAndUpdate: jest.fn() }));
jest.mock('../models/LocalTask', () => ({ findOneAndUpdate: jest.fn() }));
jest.mock('../utils/gitService', () => ({ deleteBranch: jest.fn() }));
jest.mock('../utils/containerWorker', () => ({ teardownWorker: jest.fn() }));

const AgentExecution = require('../models/AgentExecution');

describe('Paystack webhook signature (M-10)', () => {
  const secret = 'sk_test_paystack_secret';
  let adapter;

  beforeEach(() => {
    process.env.PAYSTACK_SECRET_KEY = secret;
    adapter = new PaystackAdapter();
  });

  afterEach(() => {
    delete process.env.PAYSTACK_SECRET_KEY;
  });

  test('accepts a correct signature and rejects a wrong one', async () => {
    const rawBody = Buffer.from(JSON.stringify({ event: 'charge.success', data: { id: 1 } }));
    const signature = crypto.createHmac('sha512', secret).update(rawBody).digest('hex');

    await expect(adapter.verifyWebhook({ rawBody, signature })).resolves.toBeTruthy();
    await expect(adapter.verifyWebhook({ rawBody, signature: 'f'.repeat(signature.length) }))
      .rejects.toThrow('Invalid Paystack signature');
    await expect(adapter.verifyWebhook({ rawBody, signature: undefined }))
      .rejects.toThrow('Invalid Paystack signature');
  });
});

describe('Flutterwave webhook hash (M-11)', () => {
  let adapter;

  beforeEach(() => {
    process.env.FLUTTERWAVE_SECRET_KEY = 'FLWSECK_TEST-secret';
    adapter = new FlutterwaveAdapter();
  });

  afterEach(() => {
    delete process.env.FLUTTERWAVE_SECRET_KEY;
    delete process.env.FLUTTERWAVE_WEBHOOK_HASH;
  });

  test('refuses to verify when no dedicated webhook hash is configured', async () => {
    await expect(
      adapter.verifyWebhook({ rawBody: Buffer.from('{}'), signature: 'anything' })
    ).rejects.toThrow('FLUTTERWAVE_WEBHOOK_HASH is not configured');
  });

  test('accepts the configured hash only', async () => {
    process.env.FLUTTERWAVE_WEBHOOK_HASH = 'hash-123';
    const rawBody = Buffer.from(JSON.stringify({ event: 'charge.completed', data: { status: 'successful' } }));

    await expect(adapter.verifyWebhook({ rawBody, signature: 'hash-123' })).resolves.toBeTruthy();
    await expect(adapter.verifyWebhook({ rawBody, signature: 'hash-456' }))
      .rejects.toThrow('Invalid Flutterwave signature');
  });
});

describe('sandbox container rootfs (M-5)', () => {
  const originalDocker = sandboxSecurity.docker;
  const originalContainers = sandboxSecurity.containers;

  afterEach(() => {
    sandboxSecurity.docker = originalDocker;
    sandboxSecurity.containers = originalContainers;
  });

  test('runs with a read-only rootfs and a writable /tmp tmpfs', async () => {
    let captured;
    sandboxSecurity.containers = new Map();
    sandboxSecurity.docker = {
      createContainer: jest.fn(async (config) => {
        captured = config;
        return { remove: jest.fn(), inspect: jest.fn() };
      }),
    };

    await sandboxSecurity.createIsolatedContainer('user-1', 'workspace-1');

    expect(captured.HostConfig.ReadonlyRootfs).toBe(true);
    expect(captured.HostConfig.Tmpfs['/tmp']).toMatch(/^rw/);
    expect(captured.HostConfig.Binds[0]).toContain(':/workspace:rw');
  });
});

describe('rejectExecution status guard (M-2)', () => {
  test('refuses to reject an execution that is not awaiting review', async () => {
    AgentExecution.findOneAndUpdate.mockResolvedValue(null);
    const execution = { _id: 'a'.repeat(24), status: 'completed', save: jest.fn() };

    const result = await agentApprovalService.rejectExecution({
      execution,
      userId: 'user-1',
      workspaceId: 'workspace-1',
    });

    expect(result).toMatchObject({ ok: false, status: 409 });
    expect(execution.save).not.toHaveBeenCalled();
    expect(execution.status).toBe('completed');
  });
});
