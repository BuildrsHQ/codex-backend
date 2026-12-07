'use strict';

/**
 * Remote sandbox executor.
 *
 * Runs the validator's project install/check commands on a dedicated sandbox
 * VPS instead of the application host. The app host only needs outbound SSH:
 * the workspace is streamed over SSH (tar), run inside a locked-down
 * `docker run` on the sandbox, and removed afterwards.
 *
 * Configured entirely by env (all optional; remote mode is off unless host +
 * key are set):
 *   SANDBOX_SSH_HOST, SANDBOX_SSH_USER, SANDBOX_SSH_PORT, SANDBOX_SSH_KEY,
 *   SANDBOX_SSH_FINGERPRINT, SANDBOX_WORKDIR
 *
 * The host key is pinned to SANDBOX_SSH_FINGERPRINT (sha256) before every
 * connection; a mismatch aborts. The private key is materialised from the env
 * to a 0600 temp file and never logged.
 */

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const DEFAULT_TIMEOUT_MS = 120000;
const MAX_TIMEOUT_MS = 15 * 60 * 1000;

let materialized = null;
let pinned = null;

function config() {
  return {
    host: String(process.env.SANDBOX_SSH_HOST || '').trim(),
    user: String(process.env.SANDBOX_SSH_USER || 'root').trim(),
    port: String(process.env.SANDBOX_SSH_PORT || '22').trim(),
    key: process.env.SANDBOX_SSH_KEY || '',
    fingerprint: String(process.env.SANDBOX_SSH_FINGERPRINT || '').trim(),
    workdir: String(process.env.SANDBOX_WORKDIR || '/opt/sandbox/work').trim(),
    memory: String(process.env.SANDBOX_MEMORY || '1g').trim(),
    cpus: String(process.env.SANDBOX_CPUS || '1').trim(),
    pids: String(process.env.SANDBOX_PIDS_LIMIT || '256').trim(),
  };
}

function isConfigured() {
  const c = config();
  return Boolean(c.host && c.key);
}

function sanitizeId(value) {
  return String(value || 'ws').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'ws';
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

/**
 * Extraction command run on the sandbox. The uploaded workspace is written by
 * the SSH user (often non-root), but validation containers run as root with
 * `--cap-drop ALL` (no DAC_OVERRIDE), so they cannot write `node_modules` into
 * a directory owned by that user. Normalise to root ownership when possible
 * (direct chown, or sudo -n), else make it world-writable.
 */
function buildSyncCommand(remoteDir) {
  const q = shellQuote(remoteDir);
  return [
    'set -e',
    'umask 022',
    `mkdir -p ${q}`,
    `tar --no-same-owner --no-same-permissions -xzf - -C ${q}`,
    `if chown -R 0:0 ${q} 2>/dev/null; then chmod -R u+rwX,go+rX ${q}; elif sudo -n chown -R 0:0 ${q} 2>/dev/null; then sudo -n chmod -R u+rwX,go+rX ${q}; else chmod -R a+rwX ${q}; fi`,
  ].join('; ');
}

function ensureMaterialized() {
  const c = config();
  if (materialized && materialized.host === c.host && materialized.port === c.port) {
    return materialized;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sandbox-ssh-'));
  const keyPath = path.join(dir, 'id_ed25519');
  fs.writeFileSync(keyPath, c.key.endsWith('\n') ? c.key : `${c.key}\n`, { mode: 0o600 });
  fs.chmodSync(keyPath, 0o600);
  materialized = {
    dir,
    keyPath,
    knownHosts: path.join(dir, 'known_hosts'),
    host: c.host,
    port: c.port,
  };
  return materialized;
}

function sshArgs() {
  const c = config();
  const m = ensureMaterialized();
  return [
    '-i', m.keyPath,
    '-p', c.port,
    '-o', 'IdentitiesOnly=yes',
    '-o', 'BatchMode=yes',
    '-o', `UserKnownHostsFile=${m.knownHosts}`,
    '-o', 'StrictHostKeyChecking=yes',
    '-o', 'ConnectTimeout=15',
    '-o', 'ServerAliveInterval=15',
    '-o', 'ServerAliveCountMax=3',
  ];
}

function runProcess(bin, args, { input = null, timeoutMs = 30000 } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(bin, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (err) {
      resolve({ code: -1, stdout: '', stderr: err.message, error: err });
      return;
    }
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const killer = timeoutMs > 0 ? setTimeout(() => {
      timedOut = true;
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
    }, timeoutMs) : null;

    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('error', (err) => {
      if (killer) clearTimeout(killer);
      resolve({ code: -1, stdout, stderr: `${stderr}${err.message}`, error: err });
    });
    child.on('close', (code) => {
      if (killer) clearTimeout(killer);
      resolve({ code: timedOut ? 124 : code, stdout, stderr });
    });
    if (input != null) child.stdin.write(input);
    child.stdin.end();
  });
}

async function ensurePinned() {
  if (pinned) return pinned;
  pinned = (async () => {
    const c = config();
    const m = ensureMaterialized();
    const scan = await runProcess('ssh-keyscan', ['-p', c.port, '-t', 'ed25519', c.host], { timeoutMs: 15000 });
    const line = String(scan.stdout || '').split('\n').find((l) => l && !l.startsWith('#'));
    if (!line) throw new Error(`could not read the sandbox host key from ${c.host}`);
    if (c.fingerprint) {
      const fp = await runProcess('ssh-keygen', ['-lf', '-'], { input: `${line}\n`, timeoutMs: 5000 });
      const got = (String(fp.stdout || '').trim().split(/\s+/)[1] || '').trim();
      if (got !== c.fingerprint) {
        throw new Error(`sandbox host key mismatch (expected ${c.fingerprint}, got ${got || 'unknown'})`);
      }
    }
    fs.writeFileSync(m.knownHosts, `${line}\n`, { mode: 0o600 });
    return true;
  })().catch((err) => { pinned = null; throw err; });
  return pinned;
}

async function sshExec(command, { input = null, timeoutMs = 60000 } = {}) {
  const c = config();
  await ensurePinned();
  return runProcess('ssh', [...sshArgs(), `${c.user}@${c.host}`, command], { input, timeoutMs });
}

/**
 * Stream `localDir` to a fresh directory on the sandbox. Returns the remote
 * directory (under SANDBOX_WORKDIR) to run commands against and clean up.
 */
async function sync(localDir, workspaceId) {
  const c = config();
  const remoteDir = `${c.workdir.replace(/\/+$/, '')}/${sanitizeId(workspaceId)}-${Date.now()}`;
  await ensurePinned();

  const tar = spawn('tar', ['czf', '-', '-C', localDir, '.'], { stdio: ['ignore', 'pipe', 'pipe'] });
  const ssh = spawn('ssh', [
    ...sshArgs(),
    `${c.user}@${c.host}`,
    buildSyncCommand(remoteDir),
  ], { stdio: ['pipe', 'pipe', 'pipe'] });

  let sshErr = '';
  let tarErr = '';
  ssh.stderr.on('data', (d) => { sshErr += d.toString(); });
  tar.stderr.on('data', (d) => { tarErr += d.toString(); });
  tar.stdout.pipe(ssh.stdin);

  const finished = new Promise((resolve) => {
    let tarCode = null;
    let sshCode = null;
    const done = () => {
      if (tarCode !== null && sshCode !== null) resolve({ tarCode, sshCode });
    };
    tar.on('close', (code) => { tarCode = code; done(); });
    ssh.on('close', (code) => { sshCode = code; done(); });
  });

  const result = await finished;
  if (result.tarCode !== 0) {
    await cleanup(remoteDir).catch(() => {});
    throw new Error(`could not archive the workspace (tar exit ${result.tarCode}): ${tarErr.slice(0, 200)}`);
  }
  if (result.sshCode !== 0) {
    await cleanup(remoteDir).catch(() => {});
    throw new Error(`could not upload the workspace (ssh exit ${result.sshCode}): ${sshErr.slice(0, 200)}`);
  }
  return { remoteDir };
}

/**
 * Run one project command in a throwaway container on the sandbox with the
 * uploaded workspace mounted at /workspace. Mirrors sandboxValidator's contract:
 * resolves `{ stdout, stderr }` on success, throws (with `.stdout`) on failure.
 */
async function runCommand({ remoteDir, cmd, language, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  const timeout = Math.min(Math.max(Number(timeoutMs) || DEFAULT_TIMEOUT_MS, 5000), MAX_TIMEOUT_MS);

  let image = null;
  let network = 'bridge';
  try {
    // eslint-disable-next-line global-require
    const sandboxValidator = require('./sandboxValidator');
    image = sandboxValidator.imageFor(language);
    network = sandboxValidator.networkMode();
  } catch { /* fall through to the explicit error below */ }

  if (!image) {
    const error = new Error(`No sandbox image is configured for ${language}; validation cannot run here.`);
    error.code = 'VALIDATION_UNAVAILABLE';
    throw error;
  }
  if (!remoteDir) {
    const error = new Error('Remote sandbox validation needs an uploaded workspace directory.');
    error.code = 'VALIDATION_UNAVAILABLE';
    throw error;
  }

  const c = config();
  const seconds = Math.ceil(timeout / 1000);
  const remote = [
    `timeout -k 5 ${seconds}`,
    'docker run --rm',
    `--network ${network}`,
    `--memory ${c.memory}`,
    `--cpus ${c.cpus}`,
    `--pids-limit ${c.pids}`,
    '--cap-drop ALL',
    '--security-opt no-new-privileges',
    `-v ${shellQuote(`${remoteDir}:/workspace`)}`,
    '-w /workspace',
    shellQuote(image),
    'sh -c',
    shellQuote(cmd),
  ].join(' ');

  const res = await sshExec(remote, { timeoutMs: timeout + 30000 });
  const output = `${res.stdout || ''}${res.stderr || ''}`;

  if (res.code === 124 || res.code === 137) {
    const error = new Error(`Sandbox command timed out: ${String(cmd).slice(0, 120)}`);
    error.code = 'SANDBOX_TIMEOUT';
    error.stdout = output;
    error.stderr = '';
    throw error;
  }
  if (res.code !== 0) {
    const error = new Error(`Sandbox command failed (exit ${res.code}): ${String(cmd).slice(0, 120)}`);
    error.exitCode = res.code;
    error.stdout = output;
    error.stderr = '';
    throw error;
  }
  return { stdout: output, stderr: '' };
}

/**
 * Removal command for the uploaded workspace. The dir may be chowned to root
 * (so the container can write it), which the non-root SSH user cannot delete;
 * fall back to `sudo -n` and never fail the caller on cleanup.
 */
function buildCleanupCommand(remoteDir) {
  const q = shellQuote(remoteDir);
  return `rm -rf -- ${q} 2>/dev/null || sudo -n rm -rf -- ${q} 2>/dev/null || true`;
}

async function cleanup(remoteDir) {
  if (!remoteDir) return;
  try {
    await sshExec(buildCleanupCommand(remoteDir), { timeoutMs: 20000 });
  } catch { /* best effort */ }
}

module.exports = {
  isConfigured,
  sync,
  runCommand,
  cleanup,
  _internals: { config, sanitizeId, shellQuote, buildSyncCommand, buildCleanupCommand },
};
