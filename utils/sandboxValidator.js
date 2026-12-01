'use strict';

/**
 * Project validation inside the isolated Docker sandbox.
 *
 * `autoValidator` runs a project's install and check commands, which is
 * arbitrary user code. On the application host that is refused
 * (utils/hostExecPolicy.js), so in production those commands run here instead:
 * a throwaway container (utils/sandboxSecurity.js `runEphemeral`) with the
 * workspace bind-mounted, all capabilities dropped, no-new-privileges and a
 * hard timeout. The container is force-removed afterwards.
 *
 * The caller falls back to the hard HOST_EXEC_FORBIDDEN refusal only when this
 * module reports no sandbox (Docker unavailable).
 */

const sandboxSecurity = require('./sandboxSecurity');
const { resolveSandboxImage } = require('./sandboxImages');

/**
 * Language -> allowlisted image. A language without an entry cannot be
 * validated safely here: running `cargo test` in a node image would just fail,
 * and falling back to the host is exactly what the seal forbids. Such projects
 * get VALIDATION_UNAVAILABLE instead.
 */
const LANGUAGE_IMAGES = Object.freeze({
  node: 'node:22-alpine',
  python: 'python:3.11-alpine',
  go: 'golang:1.22-alpine',
  rust: 'rust:1.78-alpine',
  java: 'openjdk:17-alpine',
  ruby: 'ruby:3.2-alpine',
  php: 'php:8.2-alpine',
});

const DEFAULT_TIMEOUT_MS = 120000;
const MAX_TIMEOUT_MS = 15 * 60 * 1000;

async function isAvailable() {
  try {
    return await sandboxSecurity.isDockerAvailable();
  } catch {
    return false;
  }
}

function imageFor(language) {
  const image = LANGUAGE_IMAGES[String(language || '').toLowerCase()];
  if (!image) return null;
  return resolveSandboxImage(image);
}

/**
 * Install needs the package registry; checks generally do not. Both default to
 * the bridge network (never the host namespace), and an operator can force
 * `none` once a registry mirror is available on the workspace.
 */
function networkMode() {
  return String(process.env.SANDBOX_VALIDATOR_NETWORK || 'bridge').toLowerCase() === 'none'
    ? 'none'
    : 'bridge';
}

/**
 * Run one project command in a throwaway container with `hostDir` mounted at
 * /workspace.
 *
 * Returns `{ stdout, stderr }` on success. On a non-zero exit it throws an
 * Error carrying `stdout` (the container log) so autoValidator's existing
 * parser handles sandbox output exactly like host output.
 *
 * The command is a project script (`npm run lint`, `pytest -q`, …) and is run
 * through `sh -c` *inside* the container — that is the point of a sandbox.
 * It never runs on the host.
 */
async function runCommand({ hostDir, cmd, language, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  const image = imageFor(language);
  if (!image) {
    const error = new Error(`No sandbox image is configured for ${language}; validation cannot run here.`);
    error.code = 'VALIDATION_UNAVAILABLE';
    throw error;
  }
  if (!hostDir) {
    const error = new Error('Sandbox validation needs a workspace directory to mount.');
    error.code = 'VALIDATION_UNAVAILABLE';
    throw error;
  }

  const timeout = Math.min(Math.max(Number(timeoutMs) || DEFAULT_TIMEOUT_MS, 5000), MAX_TIMEOUT_MS);

  const result = await sandboxSecurity.runEphemeral({
    hostDir,
    image,
    network: networkMode(),
    timeoutMs: timeout,
    // Capture the exit code and log instead of throwing, so a failing test run
    // is reported as a real failure with its output rather than a generic error.
    allowFailure: true,
    cmd: ['sh', '-c', String(cmd)],
  });

  const output = String(result.output || '');
  if (!result.success) {
    const error = new Error(`Sandbox command failed (exit ${result.exitCode}): ${String(cmd).slice(0, 120)}`);
    error.exitCode = result.exitCode;
    error.stdout = output;
    error.stderr = '';
    throw error;
  }
  return { stdout: output, stderr: '' };
}

module.exports = {
  isAvailable,
  imageFor,
  networkMode,
  runCommand,
  LANGUAGE_IMAGES,
};
