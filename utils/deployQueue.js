/**
 * Deployment concurrency primitives.
 *
 * - Named slot semaphores with leases: a holder that crashes frees its slot
 *   when the lease expires, so nothing is wedged forever. Holders renew their
 *   lease while they run, so long builds never expire mid-flight.
 * - Optional FIFO queueing: waiters are served in arrival order and report
 *   their position, which the deploy timeline shows as "queued (position N)".
 *
 * With REDIS_URL set, slots are shared by every API instance (one atomic Lua
 * script decides each acquire). Without Redis the same algorithm runs
 * in-process, which is only correct for a single API instance.
 */

const crypto = require('crypto');
const { getRedisClients } = require('./redis');

const DEFAULT_POLL_MS = 1500;

// Keep in lockstep with memoryAcquire(): both branches must agree.
const ACQUIRE_LUA = `
local now = tonumber(ARGV[1])
local lease = tonumber(ARGV[2])
local token = ARGV[3]
local max = tonumber(ARGV[4])
local queued = ARGV[5] == '1'
local waitStale = tonumber(ARGV[6])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now)
if redis.call('ZSCORE', KEYS[1], token) then
  redis.call('ZADD', KEYS[1], now + lease, token)
  return {1, 0}
end
if not queued then
  if redis.call('ZCARD', KEYS[1]) < max then
    redis.call('ZADD', KEYS[1], now + lease, token)
    return {1, 0}
  end
  return {0, 0}
end
redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', now - waitStale)
redis.call('ZADD', KEYS[2], 'NX', now, token)
local rank = redis.call('ZRANK', KEYS[2], token)
local free = max - redis.call('ZCARD', KEYS[1])
if rank < free then
  redis.call('ZREM', KEYS[2], token)
  redis.call('ZADD', KEYS[1], now + lease, token)
  return {1, 0}
end
return {0, rank + 1}
`;

class SlotError extends Error {
  constructor(code, name) {
    super(code === 'SLOT_BUSY'
      ? `Slot "${name}" is busy`
      : `Timed out waiting for slot "${name}"`);
    this.name = 'SlotError';
    this.code = code;
    this.slot = name;
  }
}

const memory = new Map(); // name -> { active: Map<token, expiresAt>, waiting: Map<token, enqueuedAt> }

function memoryState(name) {
  let state = memory.get(name);
  if (!state) {
    state = { active: new Map(), waiting: new Map() };
    memory.set(name, state);
  }
  return state;
}

function memoryAcquire(name, { now, lease, token, max, queued, waitStale }) {
  const state = memoryState(name);
  for (const [t, expiresAt] of state.active) if (expiresAt <= now) state.active.delete(t);
  if (state.active.has(token)) {
    state.active.set(token, now + lease);
    return { acquired: true, position: 0 };
  }
  if (!queued) {
    if (state.active.size < max) {
      state.active.set(token, now + lease);
      return { acquired: true, position: 0 };
    }
    return { acquired: false, position: 0 };
  }
  for (const [t, enqueuedAt] of state.waiting) if (enqueuedAt < now - waitStale) state.waiting.delete(t);
  if (!state.waiting.has(token)) state.waiting.set(token, now);
  const order = [...state.waiting.entries()].sort((a, b) => a[1] - b[1]).map(([t]) => t);
  const rank = order.indexOf(token);
  const free = max - state.active.size;
  if (rank < free) {
    state.waiting.delete(token);
    state.active.set(token, now + lease);
    return { acquired: true, position: 0 };
  }
  return { acquired: false, position: rank + 1 };
}

function memoryRelease(name, token) {
  const state = memory.get(name);
  if (!state) return;
  state.active.delete(token);
  state.waiting.delete(token);
}

function keys(name) {
  return [`deploy:slot:${name}:active`, `deploy:slot:${name}:waiting`];
}

async function tryAcquire(name, { max, lease, token, queued, waitStale }) {
  const args = { now: Date.now(), lease, token, max, queued, waitStale };
  const redis = await getRedisClients();
  if (redis) {
    try {
      const [ok, position] = await redis.pub.eval(
        ACQUIRE_LUA, 2, ...keys(name),
        args.now, lease, token, max, queued ? '1' : '0', waitStale
      );
      return { acquired: Number(ok) === 1, position: Number(position) || 0 };
    } catch (err) {
      console.warn(`[deploy-queue] Redis slot "${name}" unavailable, using in-process slots:`, err.message);
    }
  }
  return memoryAcquire(name, args);
}

async function releaseSlot(name, token) {
  memoryRelease(name, token);
  const redis = await getRedisClients();
  if (!redis) return;
  try {
    const [active, waiting] = keys(name);
    await redis.pub.multi().zrem(active, token).zrem(waiting, token).exec();
  } catch (_) {}
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Run `fn` while holding a slot named `name`.
 *   max       how many holders may run at once
 *   leaseMs   how long a holder keeps a slot without renewing (crash recovery)
 *   queue     wait FIFO for a slot instead of failing immediately
 *   waitMs    how long a queued caller waits before giving up
 *   onQueued  called with the 1-based queue position whenever it changes
 */
async function withSlot(name, { max = 1, leaseMs = 30 * 60 * 1000, queue = false, waitMs = 0, pollMs = DEFAULT_POLL_MS, onQueued } = {}, fn) {
  const token = crypto.randomBytes(12).toString('hex');
  const waitStale = waitMs + 60 * 1000;
  const deadline = Date.now() + (queue ? waitMs : 0);
  let lastPosition = null;

  for (;;) {
    const result = await tryAcquire(name, { max, lease: leaseMs, token, queued: queue, waitStale });
    if (result.acquired) break;
    if (!queue) throw new SlotError('SLOT_BUSY', name);
    if (Date.now() >= deadline) {
      await releaseSlot(name, token);
      throw new SlotError('SLOT_TIMEOUT', name);
    }
    if (onQueued && result.position !== lastPosition) {
      lastPosition = result.position;
      try { onQueued(result.position); } catch (_) {}
    }
    await sleep(pollMs + Math.floor(Math.random() * 250));
  }

  const renewer = setInterval(() => {
    tryAcquire(name, { max, lease: leaseMs, token, queued: false, waitStale }).catch(() => {});
  }, Math.max(1000, Math.floor(leaseMs / 3)));
  if (renewer.unref) renewer.unref();

  try {
    return await fn();
  } finally {
    clearInterval(renewer);
    await releaseSlot(name, token);
  }
}

function isSlotError(err) {
  return err instanceof SlotError;
}

module.exports = {
  withSlot,
  isSlotError,
  SlotError,
  // exported for tests
  _memoryAcquire: memoryAcquire,
  _memoryRelease: memoryRelease,
  _resetMemory: () => memory.clear(),
};
