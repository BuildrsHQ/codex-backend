'use strict';

/**
 * Central policy for running user-supplied code on the application host.
 *
 * Production must never execute user code inside the backend container. This
 * gate has **no override**: not an env var, not an unset or misspelled
 * NODE_ENV. Host execution is available only when the process positively
 * identifies itself as a development or test environment, and every other
 * value — `production`, `staging`, empty, garbage — is treated as sealed.
 *
 * Anything that needs to run project commands in production must use the
 * isolated sandbox or the VPS runner instead. See docs/ops/host-exec-inventory.md.
 */

const HOST_EXEC_ENVS = Object.freeze(['development', 'test']);

function nodeEnv() {
  return String(process.env.NODE_ENV || '').trim().toLowerCase();
}

/**
 * True unless NODE_ENV explicitly says development or test. Note that an unset
 * NODE_ENV is sealed: dropping the variable must never turn host execution on.
 */
function isProduction() {
  return !HOST_EXEC_ENVS.includes(nodeEnv());
}

function hostExecAllowed() {
  return !isProduction();
}

function assertHostExecAllowed(context = {}) {
  if (hostExecAllowed()) return;
  const label = (context && context.name) || 'host-exec';
  const err = new Error(
    `Refusing to run user code on the application host (${label}): NODE_ENV=${nodeEnv() || 'unset'}. ` +
    'Host execution is only available when NODE_ENV is development or test; ' +
    'use the isolated sandbox or VPS runner. There is no env override for this gate.'
  );
  err.code = 'HOST_EXEC_FORBIDDEN';
  throw err;
}

module.exports = {
  isProduction,
  hostExecAllowed,
  assertHostExecAllowed,
  nodeEnv,
};
