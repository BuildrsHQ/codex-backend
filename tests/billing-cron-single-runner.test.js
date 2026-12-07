/**
 * Billing cron single-runner guarantee (blocker #2, docs/ops/vps-status-2026-12-01.md).
 *
 * server.js calls BillingCron.start() on every backend instance, and each
 * instance schedules its own `* * * * *` tick. The tick body is wrapped in
 * withLeadership('billing-cron', 55000, …) so a shared Redis admits exactly one
 * runner per minute; losing instances skip the tick instead of charging twice.
 *
 * These tests drive two instances against one shared fake Redis and assert a
 * single charge pass per tick, that the lock is released for the next minute,
 * and that a Redis write failure fails open rather than stalling billing.
 */

jest.mock('mongoose', () => ({ connection: { readyState: 1 } }));
jest.mock('node-cron', () => ({ schedule: jest.fn(() => ({ destroy: jest.fn() })) }));

// Minimal ioredis stand-in: one shared key store, real SET NX PX + the
// token-guarded release script, so withLeadership's actual lock logic runs.
jest.mock('ioredis', () => {
  const store = new Map();

  class FakeRedis {
    constructor(url, options) {
      this.url = url;
      this.options = options;
    }

    on() {
      return this;
    }

    async connect() {
      return this;
    }

    duplicate() {
      return new FakeRedis(this.url, this.options);
    }

    async set(key, value, ...args) {
      const pxAt = args.indexOf('PX');
      const ttlMs = pxAt >= 0 ? Number(args[pxAt + 1]) : null;
      const nx = args.includes('NX');

      const current = store.get(key);
      if (current && current.expiresAt <= Date.now()) store.delete(key);
      if (nx && store.has(key)) return null;

      store.set(key, {
        value,
        expiresAt: ttlMs ? Date.now() + ttlMs : Infinity,
      });
      return 'OK';
    }

    // if redis.call('get',KEYS[1])==ARGV[1] then del else 0 end
    async eval(_script, _numKeys, key, token) {
      const current = store.get(key);
      if (current && current.value === token) {
        store.delete(key);
        return 1;
      }
      return 0;
    }

    async publish() {
      return 0;
    }

    async subscribe() {
      return 1;
    }

    async disconnect() {}

    async quit() {
      return 'OK';
    }
  }

  FakeRedis.__store = store;
  return FakeRedis;
});

jest.mock('../utils/paystackScheduler', () => ({
  processScheduledCharges: jest.fn(async () => ({ processed: 0 })),
}));
jest.mock('../utils/flutterwaveScheduler', () => ({
  processScheduledCharges: jest.fn(async () => ({ processed: 0 })),
}));
jest.mock('../utils/billingScheduler', () => ({
  processScheduledCharges: jest.fn(async () => ({ processed: 0 })),
  reapStuckCharges: jest.fn(async () => ({ scanned: 0, completed: 0, failed: 0, pending: 0 })),
}));
jest.mock('../utils/agentExecutionReaper', () => ({
  reapStaleAgentExecutions: jest.fn(async () => ({ reaped: 0 })),
}));

const cron = require('node-cron');
const FakeRedis = require('ioredis');
const redis = require('../utils/redis');
const BillingCron = require('../utils/billingCron');
const paystack = require('../utils/paystackScheduler');

const store = FakeRedis.__store;
const LOCK_KEY = 'leader:billing-cron';

async function waitFor(predicate, timeoutMs = 1000) {
  const startedAt = Date.now();
  while (!predicate()) {
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error('Timed out waiting for condition');
    }
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}

// Launch the cron once and hand back its per-minute tick callback.
function startAndCaptureTick() {
  BillingCron.start();
  const scheduled = cron.schedule.mock.calls[cron.schedule.mock.calls.length - 1];
  return scheduled[1];
}

beforeEach(() => {
  jest.clearAllMocks();
  store.clear();
  redis.resetRedisCache();
  process.env.REDIS_URL = 'redis://fake:6379';
  process.env.PAYSTACK_SECRET_KEY = 'sk_test_fake';
  delete process.env.FLUTTERWAVE_SECRET_KEY;
  paystack.processScheduledCharges.mockReset().mockResolvedValue({ processed: 0 });
  jest.spyOn(BillingCron, 'checkTrialLifecycle').mockResolvedValue();
  jest.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  BillingCron.stop();
  jest.restoreAllMocks();
  delete process.env.REDIS_URL;
  delete process.env.PAYSTACK_SECRET_KEY;
});

describe('withLeadership — single runner', () => {
  test('a held lock makes the second caller skip without running', async () => {
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const ran = [];

    const leader = redis.withLeadership('billing-cron', 55000, async () => {
      ran.push('leader');
      await gate;
      return 'leader-ran';
    });
    await waitFor(() => store.has(LOCK_KEY));

    const follower = await redis.withLeadership('billing-cron', 55000, async () => {
      ran.push('follower');
      return 'follower-ran';
    });

    expect(follower).toEqual({ skipped: true, leader: false });
    expect(ran).toEqual(['leader']);

    release();
    expect(await leader).toBe('leader-ran');
  });

  test('the lock is released after the run so the next minute can proceed', async () => {
    await redis.withLeadership('billing-cron', 55000, async () => 'first');
    expect(store.has(LOCK_KEY)).toBe(false);

    const second = await redis.withLeadership('billing-cron', 55000, async () => 'second');
    expect(second).toBe('second');
  });

  test('a Redis write failure fails open instead of stalling billing', async () => {
    const clients = await redis.getRedisClients();
    clients.pub.set = async () => {
      throw new Error('redis unavailable');
    };

    let ran = 0;
    const outcome = await redis.withLeadership('billing-cron', 55000, async () => {
      ran += 1;
      return 'ran';
    });

    expect(ran).toBe(1);
    expect(outcome).toBe('ran');
  });

  test('fail-closed callers skip when the leadership write fails (money safety)', async () => {
    const clients = await redis.getRedisClients();
    clients.pub.set = async () => { throw new Error('redis unavailable'); };

    let ran = 0;
    const outcome = await redis.withLeadership('billing-cron', 55000, async () => {
      ran += 1;
      return 'ran';
    }, { failClosed: true });

    expect(outcome).toMatchObject({ skipped: true, leader: false });
    expect(ran).toBe(0);
  });
});

describe('BillingCron tick — one instance charges per minute', () => {
  test('two instances ticking concurrently run the charge pass exactly once', async () => {
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    paystack.processScheduledCharges.mockImplementation(async () => {
      await gate;
      return { processed: 0 };
    });

    const tick = startAndCaptureTick();

    // Instance A: acquires leadership, then blocks mid-charge pass.
    const instanceA = tick();
    await waitFor(() => paystack.processScheduledCharges.mock.calls.length === 1);

    // Instance B: same minute, same Redis — must skip, not charge again.
    await tick();

    expect(paystack.processScheduledCharges).toHaveBeenCalledTimes(1);
    expect(console.log).toHaveBeenCalledWith(
      expect.stringContaining('another instance holds leadership')
    );

    release();
    await instanceA;

    expect(paystack.processScheduledCharges).toHaveBeenCalledTimes(1);
  });

  test('without leadership contention a normal tick runs the charge pass', async () => {
    const tick = startAndCaptureTick();

    await tick();

    expect(paystack.processScheduledCharges).toHaveBeenCalledTimes(1);
    expect(console.log).not.toHaveBeenCalledWith(
      expect.stringContaining('another instance holds leadership')
    );
  });
});
