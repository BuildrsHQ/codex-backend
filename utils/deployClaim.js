'use strict';

/**
 * Atomic deploy claim filter.
 *
 * A deploy claims its Deployment row by writing a fresh `buildRunId` only if it
 * is not already running. The failure modes this covers:
 *
 * - Normal redeploy: record is terminal (failed/success/stopped) and may still
 *   carry the previous `buildRunId` if the process crashed before its cleanup
 *   `$unset` ran. Terminal rows are always reclaimable.
 * - Clean idle row: no `buildRunId`, not running.
 * - Wedged row: a crash left status `building`/`deploying` with a stale
 *   `updatedAt`. Once it is older than the deploy timeout + buffer (or
 *   DEPLOY_CLAIM_STALE_MS), it is reclaimable so nothing blocks forever.
 *
 * A deploy that is genuinely running keeps refreshing `updatedAt`, so it stays
 * claimed until it completes or truly stalls.
 */

const TERMINAL_STATUSES = ['failed', 'stopped', 'success'];
const RUNNING_STATUSES = ['building', 'deploying'];
const DEFAULT_STALE_MS = 60 * 60 * 1000;

function staleMs() {
  const explicit = parseInt(process.env.DEPLOY_CLAIM_STALE_MS, 10);
  if (Number.isFinite(explicit) && explicit > 0) return explicit;
  const timeout = parseInt(process.env.DEPLOY_TIMEOUT_MS, 10);
  if (Number.isFinite(timeout) && timeout > 0) return timeout + 10 * 60 * 1000;
  return DEFAULT_STALE_MS;
}

function buildDeployClaimFilter({ id, userId, now = Date.now() } = {}) {
  const staleBefore = new Date(now - staleMs());
  return {
    _id: id,
    userId,
    $or: [
      // Idle and not running (null or missing buildRunId).
      { status: { $nin: RUNNING_STATUSES }, buildRunId: null },
      // Terminal rows are always reclaimable, even if a crash left buildRunId set.
      { status: { $in: TERMINAL_STATUSES } },
      // Crashed mid-run: reclaim once it has been stale past the timeout.
      { status: { $in: RUNNING_STATUSES }, updatedAt: { $lte: staleBefore } },
    ],
  };
}

module.exports = {
  buildDeployClaimFilter,
  staleMs,
  TERMINAL_STATUSES,
  RUNNING_STATUSES,
};
