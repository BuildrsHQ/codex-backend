'use strict';

/**
 * Status state machine for the webhook ledger (P1-9 follow-up).
 *
 * Before this, `status` was a free string that several code paths wrote
 * independently: `failed` was in the enum and in the claim filter, but nothing
 * ever set it, and the `processed` mark was written unconditionally — so a slow
 * worker finishing after another had already failed or re-claimed the row could
 * overwrite that state. The legal moves live here, and the ledger's writes are
 * guarded by them.
 *
 *   received ──► processing ──► processed   (terminal)
 *      │             │  ▲
 *      │             │  └──────── received  (apply threw; retry allowed)
 *      │             ▼
 *      └──────────► failed ──► processing   (retry, capped by MAX_ATTEMPTS)
 *
 * `processed` is terminal: a delivery whose effects applied must not be
 * resurrected into re-application by a late or duplicate writer.
 */

const STATES = Object.freeze({
  RECEIVED: 'received',
  PROCESSING: 'processing',
  PROCESSED: 'processed',
  FAILED: 'failed',
});

const TRANSITIONS = Object.freeze({
  [STATES.RECEIVED]: [STATES.PROCESSING, STATES.FAILED],
  [STATES.PROCESSING]: [STATES.PROCESSING, STATES.PROCESSED, STATES.RECEIVED, STATES.FAILED],
  // Terminal. Empty on purpose — see the header note.
  [STATES.PROCESSED]: [],
  [STATES.FAILED]: [STATES.PROCESSING, STATES.PROCESSED],
});

// Attempts include the first delivery; a provider retrying every few minutes
// exhausts this in well under an hour, which is when a persistent apply failure
// (bad payload, deleted account) needs a human rather than another retry.
const MAX_ATTEMPTS = parseInt(process.env.WEBHOOK_MAX_ATTEMPTS, 10) > 0
  ? parseInt(process.env.WEBHOOK_MAX_ATTEMPTS, 10)
  : 8;

function canTransition(from, to) {
  const allowed = TRANSITIONS[from];
  return Array.isArray(allowed) && allowed.includes(to);
}

/** States that may legally move into `to` — used as a write guard. */
function sourcesFor(to) {
  return Object.keys(TRANSITIONS).filter((from) => canTransition(from, to));
}

function isTerminal(state) {
  return Array.isArray(TRANSITIONS[state]) && TRANSITIONS[state].length === 0;
}

/**
 * Where a delivery lands after `apply` threw: back to `received` while it still
 * has attempts left, or `failed` once it does not.
 */
function afterApplyError(attempts, maxAttempts = MAX_ATTEMPTS) {
  return Number(attempts) >= maxAttempts ? STATES.FAILED : STATES.RECEIVED;
}

module.exports = {
  STATES,
  TRANSITIONS,
  MAX_ATTEMPTS,
  canTransition,
  sourcesFor,
  isTerminal,
  afterApplyError,
};
