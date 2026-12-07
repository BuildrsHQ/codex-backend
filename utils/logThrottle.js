'use strict';

/**
 * Throttle repeated log lines by key.
 *
 * A polling client with a dead credential can otherwise write the same error
 * thousands of times (the GitHub 401s were ~500/2h and unbounded). Log the
 * first occurrence per window, then only a periodic "suppressed N" summary.
 * Buckets are pruned so the map cannot grow without bound.
 */

const DEFAULT_WINDOW_MS = 10 * 60 * 1000;
const MAX_BUCKETS = 5000;
const SUMMARY_EVERY = 100;

const buckets = new Map(); // key -> { first, last, count }

function prune(now) {
  if (buckets.size <= MAX_BUCKETS) return;
  for (const [key, bucket] of buckets) {
    if (now - bucket.last > DEFAULT_WINDOW_MS * 6) buckets.delete(key);
  }
}

function throttledLog(key, message, { windowMs = DEFAULT_WINDOW_MS, level = 'error', logger = console } = {}) {
  const now = Date.now();
  let bucket = buckets.get(key);
  if (!bucket || now - bucket.first >= windowMs) {
    bucket = { first: now, last: now, count: 0 };
    buckets.set(key, bucket);
  }
  bucket.count += 1;
  bucket.last = now;
  prune(now);

  try {
    if (bucket.count === 1) {
      logger[level](message);
    } else if (bucket.count % SUMMARY_EVERY === 0) {
      const secs = Math.max(1, Math.round((now - bucket.first) / 1000));
      logger[level](`${message} (suppressed ${bucket.count - 1} similar in ${secs}s)`);
    }
  } catch (_) { /* logging must never throw */ }

  return bucket.count;
}

module.exports = {
  throttledLog,
  stats: () => ({ buckets: buckets.size }),
  _reset: () => buckets.clear(),
};
