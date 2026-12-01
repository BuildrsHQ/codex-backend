'use strict';

/**
 * Central policy for running user-supplied code on the application host.
 *
 * Production must never execute user code inside the backend container. All
 * host-exec call sites consult this module and fail closed in production unless
 * an explicit per-context opt-in env var is set (for locked-down machines only).
 */

const DEFAULT_ALLOW_ENVS = Object.freeze({
  validator: ['VALIDATOR_ALLOW_HOST_EXEC'],
  ide: ['IDE_ALLOW_HOST_EXEC'],
  terminal: ['TERMINAL_ALLOW_HOST_EXEC'],
  sandbox: ['SANDBOX_ALLOW_HOST_EXEC'],
  debug: ['IDE_ALLOW_HOST_EXEC'],
  spec: ['SPEC_ALLOW_HOST_EXEC'],
});

function isProduction() {
  return process.env.NODE_ENV === 'production';
}

function allowedEnvNames(context = {}) {
  if (Array.isArray(context.allowEnv)) return context.allowEnv;
  return DEFAULT_ALLOW_ENVS[context.name] || ['ALLOW_HOST_EXEC'];
}

function hostExecAllowed(context = {}) {
  const explicitlyAllowed = allowedEnvNames(context).some(
    (name) => process.env[name] === 'true'
  );
  if (explicitlyAllowed) return true;
  return !isProduction();
}

function assertHostExecAllowed(context = {}) {
  if (hostExecAllowed(context)) return;
  const label = context.name || 'host-exec';
  const flags = allowedEnvNames(context).join('/') || 'ALLOW_HOST_EXEC';
  const err = new Error(
    `Refusing to run user code on the application host in production (${label}). ` +
    `Use the isolated sandbox/VPS runner, or set ${flags}=true to opt in explicitly.`
  );
  err.code = 'HOST_EXEC_FORBIDDEN';
  throw err;
}

module.exports = {
  isProduction,
  hostExecAllowed,
  assertHostExecAllowed,
  allowedEnvNames,
};
