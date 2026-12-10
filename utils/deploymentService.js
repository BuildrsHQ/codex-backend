const { spawn, execSync } = require('child_process');
const crypto = require('crypto');
const dns = require('dns').promises;
const path = require('path');
const fs = require('fs');
const os = require('os');
const zlib = require('zlib');
const { toEnvObject, toBuildEnvObject } = require('./deployEnv');
const { cliHostKeyArgs } = require('./sshHostKey');
const { withSlot, isSlotError } = require('./deployQueue');
const {
  ConfigError,
  resolveResources,
  resolveScaling,
  resolveCustomDomains,
  resolveHooks,
  resolveStrategy,
  assertEnvEntries,
} = require('./deployConfig');

const SSH_HOST = process.env.DEPLOY_SSH_HOST;
const SSH_BIN = process.env.DEPLOY_SSH_BIN || 'ssh';
const SSH_PORT = parseInt(process.env.DEPLOY_SSH_PORT || '22');
const SSH_USER = process.env.DEPLOY_SSH_USER || 'deployer';
const DOMAIN = process.env.DEPLOY_DOMAIN || 'buildrshq.dev';
const DEPLOY_SUBDIR = (process.env.DEPLOY_ROOT || 'deployments').replace(/^\/+/, '').replace(/^~\/?/, '');
const DEPLOY_BASE = process.env.DEPLOY_BASE || '';
const DEPLOY_TIMEOUT_MS = parseInt(process.env.DEPLOY_TIMEOUT_MS) || 900000;

// ---------------------------------------------------------------------------
// Image registry. With DOCKER_USERNAME/DOCKER_PASSWORD set, every built image
// is pushed (the push must succeed or the deploy fails) so it survives loss of
// this VPS and can be pulled for rollback and promotion. Without credentials,
// images stay on this VPS and rollbacks use the local copies.
// Env: DOCKER_REGISTRY (default docker.io), DOCKER_USERNAME, DOCKER_PASSWORD,
//      DOCKER_NAMESPACE (defaults to DOCKER_USERNAME)
// ---------------------------------------------------------------------------
const DOCKER_REGISTRY = process.env.DOCKER_REGISTRY || 'docker.io';
const DOCKER_USERNAME = process.env.DOCKER_USERNAME || '';
const DOCKER_PASSWORD = process.env.DOCKER_PASSWORD || '';
const DOCKER_NAMESPACE = process.env.DOCKER_NAMESPACE || DOCKER_USERNAME;
const REGISTRY_ENABLED = Boolean(DOCKER_USERNAME && DOCKER_PASSWORD && DOCKER_NAMESPACE);
const PUSH_ATTEMPTS = 3;

// Concurrency, retention and timing knobs (see .env.example).
const BUILD_CONCURRENCY = Math.max(1, parseInt(process.env.DEPLOY_BUILD_CONCURRENCY, 10) || 2);
const BUILD_QUEUE_TIMEOUT_MS = parseInt(process.env.DEPLOY_QUEUE_TIMEOUT_MS, 10) || 15 * 60 * 1000;
const SLOT_LEASE_MS = 10 * 60 * 1000;
const BUILD_CACHE_KEEP = process.env.DEPLOY_BUILD_CACHE_KEEP || '10GB';
const HEALTH_TIMEOUT_MS = parseInt(process.env.DEPLOY_HEALTH_TIMEOUT_MS, 10) || 60000;
// A single file write is a small base64 pipe, so it does not need the whole
// deploy timeout. Bounding it keeps a dead SSH link from burning 15 minutes
// per file in the tarball fallback path.
const UPLOAD_FILE_TIMEOUT_MS = parseInt(process.env.DEPLOY_UPLOAD_TIMEOUT_MS, 10) || 2 * 60 * 1000;
const CANARY_OBSERVE_MS = parseInt(process.env.DEPLOY_CANARY_OBSERVE_MS, 10) || 30000;
const HEALTH_PATHS = ['/health', '/'];
const PROBE_B64 = Buffer.from(
  fs.readFileSync(path.join(__dirname, 'deploy-probe.sh'), 'utf8')
).toString('base64');

let registryLoggedIn = false;

function sanitizeSubdomain(subdomain) {
  return String(subdomain || '').toLowerCase().replace(/[^a-z0-9-]/g, '-');
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function trimForUser(message) {
  return String(message || '').trim().slice(0, 400);
}

// `docker images` prints docker.io references without the registry host.
function normalizeRef(ref) {
  return String(ref || '').trim().replace(/^docker\.io\//, '');
}

function imageRepo(sanitized) {
  const name = `deploy-${sanitized}`;
  return REGISTRY_ENABLED ? `${DOCKER_REGISTRY}/${DOCKER_NAMESPACE}/${name}` : name;
}

function newImageTag(sanitized) {
  return `${imageRepo(sanitized)}:${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
}

async function registryLogin() {
  if (registryLoggedIn) return;
  // The password travels on stdin, never in the command line or the logs.
  await sshExec(
    `docker login ${shq(DOCKER_REGISTRY)} -u ${shq(DOCKER_USERNAME)} --password-stdin`,
    DOCKER_PASSWORD
  );
  registryLoggedIn = true;
}

async function pushImage(imageTag, emitLog = () => {}) {
  if (!REGISTRY_ENABLED) return false;
  let lastError = null;
  for (let attempt = 1; attempt <= PUSH_ATTEMPTS; attempt++) {
    try {
      await registryLogin();
      await sshExec(`docker push ${shq(imageTag)}`, null, emitLog);
      return true;
    } catch (err) {
      lastError = err;
      registryLoggedIn = false;
      if (attempt < PUSH_ATTEMPTS) await sleep(attempt * 3000);
    }
  }
  throw new DeployError(
    `Could not push the image to the registry after ${PUSH_ATTEMPTS} attempts: ${trimForUser(lastError && lastError.message)}`,
    { stage: 'build', fault: 'platform' }
  );
}

// True when the image is available locally, pulling it from the registry if
// needed. Never throws: callers decide what a missing image means.
async function ensureImage(imageTag, emitLog = () => {}) {
  try {
    await sshExec(`docker image inspect ${shq(imageTag)} >/dev/null 2>&1`);
    return true;
  } catch (_) {}
  if (!REGISTRY_ENABLED) return false;
  try {
    await registryLogin();
    await sshExec(`docker pull ${shq(imageTag)}`, null, emitLog);
    return true;
  } catch (_) {
    return false;
  }
}

function imageMissingError() {
  return new DeployError(
    `The image for that release is no longer available on this server${REGISTRY_ENABLED ? '' : ', and no registry is configured to pull it from'}. Deploy the project again to create a new release.`,
    { stage: 'start', fault: 'platform' }
  );
}

// Give an existing image to another deployment: it gets its own tag under
// the target's repository, so the target's retention never deletes the
// source's copy (and vice versa).
async function promoteImage(sourceTag, targetSanitized, emitLog = () => {}) {
  if (!(await ensureImage(sourceTag, emitLog))) throw imageMissingError();
  const tag = newImageTag(targetSanitized);
  await sshExec(`docker tag ${shq(sourceTag)} ${shq(tag)}`);
  if (REGISTRY_ENABLED) await pushImage(tag, emitLog);
  return tag;
}

// Build cache. BuildKit keeps layer cache on disk between builds, so a rebuild
// of an unchanged Dockerfile is near-instant as long as the cache is not
// pruned after every deploy (see pruneBuildCache). With a registry, --cache-from
// lets a build on a fresh VPS reuse the previous release's layers.
async function buildImage({ imageTag, buildDir, previousImage, buildEnv = {} }, emitLog) {
  const cacheFrom = REGISTRY_ENABLED && previousImage && (await ensureImage(previousImage))
    ? ` --cache-from ${shq(previousImage)}`
    : '';
  const buildArgs = Object.entries(buildEnv || {})
    .map(([key, value]) => ` --build-arg ${shq(`${key}=${String(value ?? '').replace(/\r?\n/g, ' ')}`)}`)
    .join('');
  const cmd = `docker build --force-rm --build-arg BUILDKIT_INLINE_CACHE=1${cacheFrom}${buildArgs} -t ${shq(imageTag)} -f ${shq(`${buildDir}/Dockerfile`)} ${shq(buildDir)}`;
  emitLog(`\n$ docker build --force-rm -t ${shq(imageTag)} ${shq(buildDir)}\n`);
  return sshExec(cmd, null, emitLog);
}

async function pruneBuildCache() {
  await sshExec(`docker builder prune -f --keep-storage ${shq(BUILD_CACHE_KEEP)} >/dev/null 2>&1 || true`).catch(() => {});
}

// ---------------------------------------------------------------------------
// Containers. Every app container is named deploy-<sub> (replica 0) or
// deploy-<sub>.r<n> (extra replicas). The dot cannot appear in a subdomain, so
// names never collide between deployments. Traffic is routed by Traefik labels
// that all replicas share, so Traefik load-balances across them.
// ---------------------------------------------------------------------------
function containerNameFor(sanitized, index = 0) {
  return index === 0 ? `deploy-${sanitized}` : `deploy-${sanitized}.r${index}`;
}

async function listDeployContainers(sanitized) {
  const out = await sshExec(`docker ps -a --format '{{.Names}}'`).catch(() => '');
  const appRe = new RegExp(`^deploy-${escapeRegExp(sanitized)}(?:\\.r(\\d+))?$`);
  // Stale: half-built replicas and containers retired by a swap that never finished.
  const nextRe = new RegExp(`^deploy-${escapeRegExp(sanitized)}\\.(?:next-\\d+(?:\\.r\\d+)?|old-\\d+)$`);
  const app = [];
  const next = [];
  for (const line of out.split('\n')) {
    const name = line.trim();
    const appMatch = appRe.exec(name);
    if (appMatch) app.push({ name, index: appMatch[1] ? Number(appMatch[1]) : 0 });
    else if (nextRe.test(name)) next.push(name);
  }
  app.sort((a, b) => a.index - b.index);
  return { app, next };
}

async function removeContainers(names) {
  const list = names.filter(Boolean);
  if (!list.length) return;
  await sshExec(`docker rm -f ${list.map(shq).join(' ')} >/dev/null 2>&1 || true`).catch(() => {});
}

async function containerLogs(name) {
  return sshExec(`docker logs --tail 2000 ${shq(name)} 2>&1`).catch(() => '');
}

// Secrets never appear in the run script or on the command line. The env file
// lives on tmpfs, is created atomically by `mktemp` with mode 0600, and is
// removed as soon as the run finishes (including on failure). The path is
// unique per release, so two concurrent releases can never share a file.
// `exec` is injectable for tests; production always uses sshExec.
async function withEnvFile(spec, name, fn, exec = sshExec) {
  const entries = Object.entries(spec.env || {});
  const dir = '/dev/shm/buildrs-runenv';
  await exec(`umask 077 && mkdir -p ${shq(dir)} && chmod 700 ${shq(dir)}`);
  // mktemp creates the file atomically (O_EXCL) and applies 0600 under umask 077.
  const file = String(await exec(`umask 077 && mktemp ${shq(`${dir}/${name}-XXXXXXXXXXXX.env`)}`)).trim();
  assertSafeRemotePath(file);
  try {
    if (entries.length) {
      // The body goes over stdin, never into the command line or logs.
      const body = entries.map(([key, value]) => `${key}=${String(value ?? '').replace(/\r?\n/g, ' ')}\n`).join('');
      await exec(`umask 077 && cat > ${shq(file)}`, body);
    }
    return await fn(file);
  } finally {
    // Runs on success and on throw (including a failed write above).
    await exec(`rm -f ${shq(file)}`).catch(() => {});
  }
}

function routeLabels(spec) {
  const s = spec.sanitized;
  const hosts = [`${s}.${DOMAIN}`, `www.${s}.${DOMAIN}`, ...(spec.customDomains || [])];
  const rule = hosts.map(host => `Host(\`${host}\`)`).join(' || ');
  return [
    'traefik.enable=true',
    `traefik.http.routers.${s}.rule=${rule}`,
    `traefik.http.routers.${s}.entrypoints=websecure`,
    `traefik.http.routers.${s}.tls.certresolver=letsencrypt`,
    `traefik.http.routers.${s}.service=${s}`,
    `traefik.http.services.${s}.loadbalancer.server.port=${spec.exposePort}`,
  ];
}

function buildRunCommand({ name, imageTag, resources, envFile, labels = [], oneOff = false, command = null }) {
  const flags = [
    oneOff ? '--rm --entrypoint sh' : '-d --restart unless-stopped',
    `--name ${shq(name)}`,
    '--cap-drop ALL',
    '--cap-add CHOWN',
    '--cap-add SETUID',
    '--cap-add SETGID',
    '--cap-add DAC_OVERRIDE',
    '--cap-add FOWNER',
    '--cap-add NET_BIND_SERVICE',
    '--security-opt no-new-privileges',
    `--memory ${resources.memoryMb}m --memory-swap ${resources.memoryMb}m`,
    `--cpus ${resources.cpus}`,
    `--pids-limit ${resources.pidsLimit}`,
    '--log-opt max-size=10m --log-opt max-file=3',
    `--env-file ${shq(envFile)}`,
    ...labels.map(label => `--label ${shq(label)}`),
  ];
  const tail = command ? ` -c ${shq(command)}` : '';
  return `docker run ${flags.join(' ')} ${shq(imageTag)}${tail}`;
}

async function startReplica(spec, name, index, emitLog) {
  return withEnvFile(spec, name, async envFile => {
    const cmd = buildRunCommand({
      name,
      imageTag: spec.imageTag,
      resources: spec.resources,
      envFile,
      labels: [...routeLabels(spec), `buildrs.app=${spec.sanitized}`, `buildrs.replica=${index}`],
    });
    emitLog(`Starting ${name}\n`);
    return (await sshExec(cmd)).trim();
  });
}

// One-off command (pre/post-deploy hook) in a throwaway container from the
// release image, with the same env, limits and capability drops as the app.
async function runHook(spec, command, emitLog) {
  const name = `deploy-${spec.sanitized}.hook-${Date.now()}`;
  return withEnvFile(spec, 'hook', envFile => sshExec(
    buildRunCommand({ name, imageTag: spec.imageTag, resources: spec.resources, envFile, oneOff: true, command }),
    null,
    emitLog
  ));
}

// ---------------------------------------------------------------------------
// Health. A replica is healthy when the app answers any HTTP status below 500
// on /health or /. A 404 on /health is fine (many apps don't have one), and a
// container that is exited or crash-looping fails fast instead of waiting out
// the whole timeout.
// ---------------------------------------------------------------------------
function parseProbeOutput(output) {
  const state = { running: false, restarting: false, restarts: 0 };
  let ok = null;
  for (const raw of String(output || '').split('\n')) {
    const parts = raw.trim().split(/\s+/);
    if (parts[0] === 'STATE') {
      state.running = parts[1] === 'true';
      state.restarting = parts[2] === 'true';
      state.restarts = Number(parts[3]) || 0;
    } else if (parts[0] === 'OK') {
      ok = { path: parts[1], code: Number(parts[2]) || 0 };
    }
  }
  return { state, ok };
}

async function probeReplica(name, port, paths = HEALTH_PATHS) {
  const out = await sshExec(
    `printf %s ${shq(PROBE_B64)} | base64 -d | bash -s -- ${shq(name)} ${Number(port)} ${paths.map(shq).join(' ')}`
  );
  return parseProbeOutput(out);
}

async function waitForHealthy(name, port, { timeoutMs = HEALTH_TIMEOUT_MS, intervalMs = 2000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let baselineRestarts = null;
  let last = null;
  let attempts = 0;
  while (Date.now() < deadline) {
    attempts++;
    last = await probeReplica(name, port).catch(() => null);
    if (last) {
      if (baselineRestarts === null) baselineRestarts = last.state.restarts;
      if (last.ok) return { healthy: true, probe: last };
      if (!last.state.running && !last.state.restarting && attempts >= 2) {
        return { healthy: false, reason: 'exited', probe: last };
      }
      if (last.state.restarts - baselineRestarts >= 2) {
        return { healthy: false, reason: 'crashing', probe: last };
      }
    }
    await sleep(intervalMs);
  }
  return { healthy: false, reason: 'timeout', probe: last };
}

// Canary observation: keep probing the new replica for a window. Two probes in
// a row with no answer, a crash, or a restart rejects the canary.
async function observeCanary(name, port, observeMs) {
  const deadline = Date.now() + observeMs;
  let baselineRestarts = null;
  let consecutiveFailures = 0;
  let samples = 0;
  while (Date.now() < deadline) {
    await sleep(3000);
    const probe = await probeReplica(name, port).catch(() => null);
    if (!probe) {
      consecutiveFailures++;
    } else {
      if (baselineRestarts === null) baselineRestarts = probe.state.restarts;
      if (!probe.state.running || probe.state.restarts > baselineRestarts) {
        return { ok: false, reason: 'the canary crashed during the observation window' };
      }
      samples++;
      consecutiveFailures = probe.ok ? 0 : consecutiveFailures + 1;
    }
    if (consecutiveFailures >= 2) {
      return { ok: false, reason: 'the canary stopped answering requests during the observation window' };
    }
  }
  if (samples === 0) return { ok: false, reason: 'no health probe succeeded' };
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Release pipeline. Every change to what serves traffic goes through
// runRelease: a new deploy, a rollback, a promotion, a custom-domain change or
// a canary. Replicas start under temporary names, are verified, and only then
// replace the old containers. A failure removes the new replicas and leaves
// the old ones serving.
// ---------------------------------------------------------------------------
async function failedStart(name, result, emitLog) {
  const runtimeLogs = await containerLogs(name);
  emitLog(`\n--- APP FAILED HEALTH CHECK (${result.reason}) ---\n`);
  const reason = result.reason === 'exited'
    ? 'Your app exited right after starting.'
    : result.reason === 'crashing'
      ? 'Your app is crash-looping (restarted repeatedly).'
      : 'Your app did not respond to health checks within the timeout.';
  return new DeployError(
    `${reason} This is caused by your application code or configuration — see the runtime logs for details. The previous deployment (if any) is still serving traffic.`,
    { stage: 'start', fault: 'user', runtimeLogs }
  );
}

async function runRelease(rawSpec, hooks = {}) {
  const emitStep = (name, status, detail = null) => {
    try { if (hooks.onStep) hooks.onStep({ name, status, detail }); } catch (_) {}
  };
  const emitLog = chunk => {
    try { if (hooks.onLog) hooks.onLog(String(chunk)); } catch (_) {}
  };
  const spec = { ...rawSpec, base: rawSpec.base || (await findWritableBase()) };
  const { sanitized, exposePort } = spec;
  const replicas = Math.max(1, spec.replicas || 1);
  const stamp = Date.now();
  const nextName = index => (index === 0
    ? `deploy-${sanitized}.next-${stamp}`
    : `deploy-${sanitized}.next-${stamp}.r${index}`);
  const cleanupNext = () => removeContainers(Array.from({ length: replicas }, (_, i) => nextName(i)));

  try {
    if (spec.hooks && spec.hooks.preDeploy) {
      emitStep('deploy', 'running', 'running pre-deploy command');
      emitLog(`\n--- pre-deploy: ${spec.hooks.preDeploy} ---\n`);
      try {
        await runHook(spec, spec.hooks.preDeploy, emitLog);
      } catch (hookErr) {
        throw new DeployError(
          `Your pre-deploy command failed, so the new version was not started. ${trimForUser(hookErr.message)}`,
          { stage: 'hook', fault: 'user' }
        );
      }
    }

    emitStep('deploy', 'running', `starting ${nextName(0)}`);
    await startReplica(spec, nextName(0), 0, emitLog);
    // A canary starts alone; the rest are only started once it passes.
    if (spec.strategy !== 'canary') {
      for (let i = 1; i < replicas; i++) await startReplica(spec, nextName(i), i, emitLog);
    }
    emitStep('deploy', 'done', `${replicas} replica(s) started`);
    emitStep('verify', 'running', 'waiting for the app to start');

    const primary = await waitForHealthy(nextName(0), exposePort);
    if (!primary.healthy) throw await failedStart(nextName(0), primary, emitLog);

    if (spec.strategy === 'canary') {
      emitLog(`Canary is healthy. Observing it for ${Math.round(CANARY_OBSERVE_MS / 1000)}s before rolling out to the other replicas.\n`);
      const observed = await observeCanary(nextName(0), exposePort, CANARY_OBSERVE_MS);
      if (!observed.ok) {
        const runtimeLogs = await containerLogs(nextName(0));
        emitLog(`\n--- CANARY REJECTED ---\n${observed.reason}\n`);
        throw new DeployError(
          `The canary version was rejected: ${observed.reason}. This is caused by your application code or configuration — see the runtime logs for details. The previous deployment (if any) is still serving traffic.`,
          { stage: 'start', fault: 'user', runtimeLogs }
        );
      }
      for (let i = 1; i < replicas; i++) await startReplica(spec, nextName(i), i, emitLog);
    }
    for (let i = 1; i < replicas; i++) {
      const result = await waitForHealthy(nextName(i), exposePort);
      if (!result.healthy) throw await failedStart(nextName(i), result, emitLog);
    }

    // Swap. Old containers are renamed out of the way first, so a failed
    // rename can be undone and the old version keeps serving.
    emitLog('Verified. Swapping traffic to the new version...\n');
    const existing = await listDeployContainers(sanitized);
    const retired = existing.app.map(c => ({ from: c.name, to: `${c.name}.old-${stamp}` }));
    for (const r of retired) {
      await sshExec(`docker rename ${shq(r.from)} ${shq(r.to)}`);
    }
    try {
      for (let i = 0; i < replicas; i++) {
        await sshExec(`docker rename ${shq(nextName(i))} ${shq(containerNameFor(sanitized, i))}`);
      }
    } catch (swapErr) {
      for (const r of retired) {
        await sshExec(`docker rename ${shq(r.to)} ${shq(r.from)}`).catch(() => {});
      }
      throw new DeployError(`Failed to swap traffic to the new container: ${trimForUser(swapErr.message)}`, { stage: 'platform', fault: 'platform' });
    }
    await removeContainers(retired.map(r => r.to));

    emitStep('verify', 'done', 'app is up');
    const runtimeLogs = await containerLogs(containerNameFor(sanitized, 0));
    const containerId = (await sshExec(`docker inspect -f '{{.Id}}' ${shq(containerNameFor(sanitized, 0))}`).catch(() => '')).trim();

    if (spec.hooks && spec.hooks.postDeploy) {
      emitLog(`\n--- post-deploy: ${spec.hooks.postDeploy} ---\n`);
      try {
        await runHook(spec, spec.hooks.postDeploy, emitLog);
      } catch (hookErr) {
        emitLog(`\nWARNING: post-deploy command failed (the release is live): ${trimForUser(hookErr.message)}\n`);
      }
    }

    return { containerId, url: `https://${sanitized}.${DOMAIN}`, runtimeLogs, imageTag: spec.imageTag, replicas };
  } catch (err) {
    await cleanupNext();
    throw err;
  }
}

// Redeploy a release that already exists as an image: rollback, promotion,
// custom-domain change. No build, so it is fast and reproducible.
async function deployExistingImage(spec, hooks = {}) {
  const emitLog = chunk => {
    try { if (hooks.onLog) hooks.onLog(String(chunk)); } catch (_) {}
  };
  emitLog(`Using existing image ${spec.imageTag}\n`);
  if (!(await ensureImage(spec.imageTag, emitLog))) throw imageMissingError();
  return runRelease(spec, hooks);
}

// Bring the number of running replicas to `desired` without changing the
// release. Scale-up failures are reported, not fatal: the primary keeps serving.
async function scaleRelease(rawSpec, desired, emitLog = () => {}) {
  const spec = { ...rawSpec, base: rawSpec.base || (await findWritableBase()) };
  const { app } = await listDeployContainers(spec.sanitized);
  const running = new Set(app.map(c => c.index));
  if (!running.has(0)) {
    throw new DeployError('The deployment is not running, so it cannot be scaled.', { stage: 'start', fault: 'platform' });
  }
  let error = null;
  for (let i = 1; i < desired; i++) {
    if (running.has(i)) continue;
    const name = containerNameFor(spec.sanitized, i);
    await startReplica(spec, name, i, emitLog);
    const result = await waitForHealthy(name, spec.exposePort);
    if (!result.healthy) {
      await removeContainers([name]);
      error = `Replica ${i + 1} failed its health check (${result.reason}).`;
      emitLog(`\n${error}\n`);
      break;
    }
    running.add(i);
  }
  for (const c of app) {
    if (c.index > 0 && c.index >= desired) {
      await removeContainers([c.name]);
      running.delete(c.index);
    }
  }
  return { replicas: running.size, error };
}

// Average CPU across a deployment's running replicas, as docker stats reports
// it (100 = one full core). Null when nothing is running.
async function sampleReplicaCpu(sanitized) {
  const { app } = await listDeployContainers(sanitized);
  if (!app.length) return null;
  const out = await sshExec(
    `docker stats --no-stream --format '{{.Name}} {{.CPUPerc}}' ${app.map(c => shq(c.name)).join(' ')}`
  ).catch(() => '');
  const samples = out.split('\n')
    .map(line => {
      const [name, pct] = line.trim().split(/\s+/);
      return { name, cpuPct: parseFloat(pct) };
    })
    .filter(s => Number.isFinite(s.cpuPct));
  if (!samples.length) return null;
  return {
    replicas: samples.length,
    cpuPct: samples.reduce((sum, s) => sum + s.cpuPct, 0) / samples.length,
  };
}

// Custom domains must resolve to this server before we ask Let's Encrypt for
// a certificate; otherwise the issuance fails and burns rate limits.
function publicIp() {
  if (process.env.DEPLOY_PUBLIC_IP) return process.env.DEPLOY_PUBLIC_IP.trim();
  if (SSH_HOST && /^\d{1,3}(\.\d{1,3}){3}$/.test(SSH_HOST)) return SSH_HOST;
  return null;
}

async function verifyCustomDomains(domains = []) {
  const expected = publicIp();
  if (!expected || !domains.length) return;
  for (const domain of domains) {
    let addresses = [];
    try { addresses = await dns.resolve4(domain); } catch (_) {}
    if (!addresses.includes(expected)) {
      throw new ConfigError(`${domain} does not point to this server yet. Add an A record for ${domain} pointing to ${expected}, then try again.`);
    }
  }
}

function getRawKey() {
  if (process.env.DEPLOY_SSH_KEY) return process.env.DEPLOY_SSH_KEY;
  const keyFilePath = process.env.DEPLOY_SSH_KEY_FILE;
  if (keyFilePath) {
    try { return fs.readFileSync(keyFilePath, 'utf8'); } catch (_) {}
  }
  return null;
}

let keyFile = null;
let homeDirCache = null;

async function getHomeDir() {
  if (homeDirCache) return homeDirCache;
  try {
    const out = await sshExec('echo $HOME');
    homeDirCache = (out.trim() || '/home/deployer').replace(/\/+$/, '');
  } catch (_) {
    homeDirCache = '/home/deployer';
  }
  return homeDirCache;
}

async function findWritableBase() {
  if (!SSH_HOST) throw new Error('DEPLOY_SSH_HOST env not set');
  const homeDir = await getHomeDir();
  const candidates = [];
  if (DEPLOY_BASE) candidates.push(DEPLOY_BASE);
  candidates.push(
    `${homeDir}/deployments`,
    `${homeDir}/${DEPLOY_SUBDIR}`,
    '/var/tmp/deployments',
    '/tmp/deployments',
    '/mnt/HC_Volume_107473764/deployments',
  );
  for (const dir of candidates) {
    try {
      await sshExec(`mkdir -p ${dir} && touch ${dir}/.writetest && rm -f ${dir}/.writetest`);
      return dir;
    } catch (_) {}
  }
  throw new Error(
    'No writable deployment directory found on the VPS. ' +
    `Tried: ${candidates.join(', ')}. ` +
    'Ensure the SSH user can write to its home directory or /var/tmp.'
  );
}

function getKeyFile() {
  if (keyFile) return keyFile;
  const rawKey = getRawKey();
  if (!rawKey) throw new Error('DEPLOY_SSH_KEY env not set');

  let key = rawKey;
  key = key.replace(/\\n/g, '\n');
  if (!key.includes('-----BEGIN')) {
    const b64 = key.replace(/[\r\n\s]+/g, '');
    key = '-----BEGIN OPENSSH PRIVATE KEY-----\n' + b64 + '\n-----END OPENSSH PRIVATE KEY-----\n';
  }
  if (!key.endsWith('\n')) key += '\n';

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-key-'));
  const file = path.join(dir, 'id_key');
  fs.writeFileSync(file, key, { mode: 0o600 });
  keyFile = file;
  return file;
}

function sshArgs(command) {
  const key = getKeyFile();
  return [
    '-i', key,
    ...cliHostKeyArgs(SSH_HOST, SSH_PORT),
    '-o', 'ConnectTimeout=20',
    '-o', 'ServerAliveInterval=30',
    '-o', 'ServerAliveCountMax=3',
    '-p', String(SSH_PORT),
    `${SSH_USER}@${SSH_HOST}`,
    command,
  ];
}

// Run a command over SSH. Uses spawn (not exec) so a long docker build can
// stream its output without Node buffering the whole log or enforcing
// exec's maxBuffer, which used to kill large builds with ENOMEM/ERR_CHILD.
function sshExec(command, input = null, onData = null, timeoutMs = DEPLOY_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    if (!SSH_HOST) return reject(new Error('DEPLOY_SSH_HOST env not set'));

    let proc;
    try {
      proc = spawn(SSH_BIN, sshArgs(String(command)), { stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (err) {
      return reject(new Error(err.message || 'SSH command failed'));
    }

    // Keep a bounded copy for error messages; streaming consumers still get
    // every chunk through onData.
    const MAX_BUFFER = 8 * 1024 * 1024;
    let stdout = '';
    let stderr = '';
    let settled = false;
    const append = (current, chunk) => (
      current.length >= MAX_BUFFER ? current : current + chunk.slice(0, MAX_BUFFER - current.length)
    );

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { proc.kill('SIGKILL'); } catch (_) {}
      reject(new Error('SSH command killed: timeout exceeded'));
    }, timeoutMs);

    proc.stdin.on('error', () => {});
    proc.stdout.on('data', (data) => {
      const text = data.toString();
      stdout = append(stdout, text);
      if (onData) onData(text);
    });
    proc.stderr.on('data', (data) => {
      const text = data.toString();
      stderr = append(stderr, text);
      if (onData) onData(text);
    });
    proc.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(err.message || 'SSH command failed'));
    });
    proc.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code !== 0) {
        return reject(new Error(stderr.trim() || `Process exited with code ${code}`));
      }
      resolve(stdout.trim());
    });

    if (input !== null && input !== undefined) proc.stdin.end(input);
    else proc.stdin.end();
  });
}

function assertSafeRemotePath(remotePath) {
  if (remotePath.includes('..') || remotePath.includes('\n') || /[\u0000-\u001f\u007f\\$`]/.test(remotePath)) {
    throw new Error('Invalid remote path');
  }
}

// Stream a local file to the VPS. Used for the deployment tarball so a
// multi-gigabyte repository is never base64-encoded into the Node heap.
async function sshUploadFile(localPath, remotePath) {
  assertSafeRemotePath(remotePath);
  const parentDir = remotePath.includes('/')
    ? remotePath.slice(0, remotePath.lastIndexOf('/'))
    : '.';
  await sshExec(`mkdir -p ${shq(parentDir)}`);

  await new Promise((resolve, reject) => {
    if (!SSH_HOST) return reject(new Error('DEPLOY_SSH_HOST env not set'));

    let proc;
    try {
      proc = spawn(SSH_BIN, sshArgs(`cat > ${shq(remotePath)}`), { stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (err) {
      return reject(new Error(err.message || 'SSH upload failed'));
    }

    let stderr = '';
    let settled = false;
    let timer = null;
    const stream = fs.createReadStream(localPath);
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try { stream.destroy(); } catch (_) {}
      try { proc.kill('SIGKILL'); } catch (_) {}
      fn(value);
    };
    timer = setTimeout(() => {
      finish(reject, new Error('SSH upload killed: timeout exceeded'));
    }, DEPLOY_TIMEOUT_MS);

    stream.on('error', (err) => finish(reject, err));
    proc.stdin.on('error', () => {});
    proc.stderr.on('data', (data) => {
      if (stderr.length < 1024 * 1024) stderr += data.toString();
    });
    proc.on('error', (err) => finish(reject, new Error(err.message || 'SSH upload failed')));
    proc.on('close', (code) => {
      if (settled) return;
      if (code !== 0) {
        return finish(reject, new Error(stderr.trim() || `SSH upload exited with code ${code}`));
      }
      finish(resolve);
    });

    stream.pipe(proc.stdin);
  });
}


// ---------------------------------------------------------------------------
// Runtime detection & Dockerfile generation
//
// detectRuntime(files) returns:
//   runtime    - 'node' | 'python' | 'go' | 'ruby' | 'php' | 'rust' | 'java'
//                | 'dotnet' | 'elixir' | 'swift' | 'dart' | 'static'
//                | 'docker' | 'compose'
//   dockerfile - generated template text, or the user's own Dockerfile text
//                when runtime === 'docker'
//   exposePort - container port advertised to traefik
//   contextDir - repo-relative docker build context ('.' = repo root)
//   unsupported - true when the project shape cannot be run on this platform
//                 (currently Docker Compose); the caller must fail with the
//                 supplied reason instead of silently serving files statically.
//
// Markers are matched ROOT-FIRST so a monorepo's nested app never hijacks a
// root project. A nested match (e.g. gateway/Dockerfile, gateway/go.mod) sets
// contextDir to its own directory; the build then runs
// `docker build -f <dir>/Dockerfile <dir>` so COPY statements resolve inside
// the app dir instead of the repo root — aegis-ai failed with
// `COPY go.mod go.sum ./` → "/go.sum": not found when its nested
// gateway/Dockerfile was hoisted to the repo root.
// ---------------------------------------------------------------------------

// First path segment that usually marks the real app dir in a monorepo.
const APP_DIR_PRIORITY = ['app', 'api', 'server', 'backend', 'gateway', 'service', 'src', 'web', 'frontend', 'client'];
// Deps that compile native addons: node:alpine needs python3/make/g++.
const NATIVE_DEP_RE = /node-pty|bcrypt|sharp|canvas|better-sqlite3|sqlite3|serialport|epoll|bufferutil|utf-8-validate|node-sass|grpc|re2|leveldown|classic-level|node-gyp|prebuild/;
// Files whose presence marks a directory as the deployable app (Dockerfile scoring).
const APP_MANIFESTS = [
  'package.json', 'requirements.txt', 'go.mod', 'gemfile', 'composer.json',
  'pom.xml', 'build.gradle', 'build.gradle.kts', 'cargo.toml', 'mix.exs',
  'package.swift', 'pubspec.yaml', 'tsconfig.json',
];
// Signals that a nested package.json directory is the real app root.
const NESTED_PKG_SIGNALS = ['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb', 'dockerfile', 'tsconfig.json'];
// Docker Compose cannot be represented by the single-container deploy path.
const COMPOSE_NAMES = ['docker-compose.yml', 'docker-compose.yaml', 'compose.yml', 'compose.yaml'];

function fileText(f) {
  return f && f.encoding === 'base64'
    ? Buffer.from(String(f.content || ''), 'base64').toString('utf8')
    : String((f && f.content) || '');
}

function parseJsonSafe(text) {
  try { return JSON.parse(text); } catch (_) { return null; }
}

function clampPort(value) {
  const n = parseInt(value, 10);
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null;
}

// Classified deploy failure. `stage` says WHERE it broke (validation |
// prepare | build | start | platform), `fault` says WHOSE fault:
//   'user'    — the deployed codebase/Dockerfile/app is at fault
//               (Render-style: "your build failed", "your app crashed")
//   'platform'— BuildrsHQ infrastructure (SSH, VPS, our swap logic)
class DeployError extends Error {
  constructor(message, { stage = 'platform', fault = 'platform', runtimeLogs = null } = {}) {
    super(message);
    this.name = 'DeployError';
    this.stage = stage;
    this.fault = fault;
    if (runtimeLogs) this.runtimeLogs = runtimeLogs;
  }
}

// Keep stored logs bounded: build output can run to megabytes (npm ci noise,
// buildkit traces). Retain the HEAD (setup context) and the TAIL (where the
// failure is) — tail matters most, so it gets the larger share.
function capLogTail(text, maxBytes = 512 * 1024) {
  const s = String(text || '');
  if (Buffer.byteLength(s, 'utf8') <= maxBytes) return s;
  const tail = s.slice(-Math.floor(maxBytes * 0.85));
  const head = s.slice(0, Math.floor(maxBytes * 0.1));
  const dropped = s.length - head.length - tail.length;
  return `${head}\n\n... [${dropped} chars of build output omitted] ...\n\n${tail}`;
}

function frontendResult(dir, { findIn, text }) {
  const dk = dir.toLowerCase();
  const pkgEntry = findIn(dk, 'package.json');
  const pkg = (pkgEntry && parseJsonSafe(text(pkgEntry))) || {};
  const scripts = (pkg.scripts && typeof pkg.scripts === 'object' && !Array.isArray(pkg.scripts)) ? pkg.scripts : {};

  // Detect frontend framework
  const hasNext = findIn(dk, 'next.config.js') || findIn(dk, 'next.config.mjs');
  const hasVite = findIn(dk, 'vite.config.js') || findIn(dk, 'vite.config.ts');
  const hasVue = findIn(dk, 'vue.config.js');
  const hasAngular = findIn(dk, 'angular.json');
  const hasSvelte = findIn(dk, 'svelte.config.js');

  // TypeScript frontend: tsconfig.json + a JSX entry (.tsx). A bare index.ts
  // is ambiguous (TypeScript servers start from it too), so it is not enough.
  const hasTsConfig = findIn(dk, 'tsconfig.json');
  const hasTsEntry = findIn(dk, 'index.tsx') || findIn(dk, 'App.tsx') ||
    findIn(dk, 'main.tsx');

  const isFrontend = hasNext || hasVite || hasVue || hasAngular || hasSvelte ||
    (hasTsConfig && hasTsEntry);

  if (!isFrontend) return null;

  // Determine build command
  // Run the build through npm (or npx for a bare tsc build). A raw script
  // such as `next build` would fail in RUN: node_modules/.bin is not on PATH.
  const hasBuildScript = typeof scripts.build === 'string' && scripts.build.trim().length > 0;
  const buildCommand = hasBuildScript
    ? 'npm run build'
    : (hasTsConfig ? 'npx tsc --project tsconfig.json' : 'npm run build');

  const nextConfigEntry = hasNext ? (findIn(dk, 'next.config.js') || findIn(dk, 'next.config.mjs')) : null;
  const nextStaticExport = Boolean(nextConfigEntry) && /output\s*:\s*['"]export['"]/.test(text(nextConfigEntry));

  // Determine build output directory based on framework
  let outputDir = 'dist';
  if (hasNext) outputDir = nextStaticExport ? 'out' : '.next';
  else if (hasVite) outputDir = 'dist';
  else if (hasVue) outputDir = 'dist';
  else if (hasAngular) outputDir = 'dist';
  else if (hasSvelte) outputDir = 'build';
  else if (hasTsConfig) outputDir = 'dist'; // tsc default outDir

  const locks = ['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml']
    .filter(n => findIn(dk, n));
  const copyLine = `COPY package.json${locks.length ? ' ' + locks.join(' ') : ''} ./`;
  const install = `RUN npm install --no-audit --no-fund`;

  // Next.js server apps (SSR, API routes) cannot be served as static files:
  // run `next start` on Node. Static exports and other frameworks are plain
  // files served by nginx.
  if (hasNext && !nextStaticExport) {
    const dockerfile = `FROM node:20-alpine AS builder
WORKDIR /app
${copyLine}
${install}
COPY . .
RUN ${buildCommand}
FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=3000
COPY --from=builder /app ./
EXPOSE 3000
CMD ["npx", "next", "start", "-H", "0.0.0.0", "-p", "3000"]
`;
    return { runtime: 'frontend', exposePort: 3000, contextDir: dir || '.', dockerfile };
  }

  // The nginx base image ships its own index.html (the "Welcome to nginx"
  // page). It is removed before the build output is copied, and a build with no
  // index.html fails instead of quietly serving that page.
  const dockerfile = `FROM node:20-alpine AS builder
WORKDIR /app
${copyLine}
${install}
COPY . .
RUN ${buildCommand}
FROM nginx:alpine
RUN rm -rf /usr/share/nginx/html/*
COPY --from=builder /app/${outputDir} /usr/share/nginx/html
RUN test -f /usr/share/nginx/html/index.html || (echo "The build output (${outputDir}) has no index.html. Check the build output directory." >&2 && exit 1)
RUN echo 'server { listen 80; root /usr/share/nginx/html; index index.html index.htm; location / { try_files \$uri \$uri/ /index.html; } }' > /etc/nginx/conf.d/default.conf
EXPOSE 80
`;

  return {
    runtime: 'frontend',
    exposePort: 80,
    contextDir: dir || '.',
    dockerfile,
  };
}

function detectRuntime(files) {
  // `rel` keeps original case for filesystem use; `key`/`dirKey`/`name` are
  // lowercased for case-insensitive marker matching.
  const entries = [];
  for (const f of files) {
    const rel = buildFileRelPath(f);
    const slash = rel.lastIndexOf('/');
    const dir = slash === -1 ? '' : rel.slice(0, slash);
    entries.push({
      f,
      rel,
      dir,
      key: rel.toLowerCase(),
      dirKey: dir.toLowerCase(),
      name: (slash === -1 ? rel : rel.slice(slash + 1)).toLowerCase(),
    });
  }
  const textCache = new Map();
  const text = e => {
    if (!textCache.has(e)) textCache.set(e, fileText(e.f));
    return textCache.get(e);
  };
  const inRoot = name => entries.find(e => e.dirKey === '' && e.name === name);
  const findIn = (dirKey, name) => entries.find(e => e.dirKey === dirKey && e.name === name);
  // Path of `e` relative to its context dir (what a Dockerfile COPY uses).
  const ctxRelOf = (e, dir) => (dir ? e.rel.slice(dir.length + 1) : e.rel);
  const dirRank = dir => {
    const i = APP_DIR_PRIORITY.indexOf(dir.split('/')[0].toLowerCase());
    return i === -1 ? APP_DIR_PRIORITY.length : i;
  };
  // Pick the most app-like directory: explicit flag first, then well-known
  // app dir names (app/api/.../gateway/.../client), then alphabetical.
  const pickDir = (cands, flagFn) => {
    const ranked = cands.map(e => ({ e, flag: flagFn ? !!flagFn(e) : false }));
    ranked.sort((a, b) =>
      (a.flag === b.flag ? 0 : a.flag ? -1 : 1) ||
      (dirRank(a.e.dir) - dirRank(b.e.dir)) ||
      (a.e.key < b.e.key ? -1 : a.e.key > b.e.key ? 1 : 0));
    return ranked[0].e;
  };
  const shallowest = cands => cands.slice().sort((a, b) =>
    (a.key.split('/').length - b.key.split('/').length) ||
    (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))[0];

  // Static nginx image (two variants: custom conf or a generated default
  // conf). ensureStaticEntry() guarantees a root index.html exists in the
  // file set *before* the build (copied from the project's own index.html,
  // or a generated file listing with HTML-escaped / URL-encoded names) — the
  // old in-image shell listing broke on spaces, unicode and quotes in
  // filenames. Context is always the repo root so generated entries land
  // inside the build context.
  const staticResult = (confRel = null) => ({
    runtime: 'static',
    exposePort: 80,
    contextDir: '.',
    dockerfile: confRel
      ? `FROM nginx:alpine
RUN rm -f /usr/share/nginx/html/index.html /usr/share/nginx/html/50x.html
COPY ${confRel} /etc/nginx/nginx.conf
COPY . /usr/share/nginx/html
EXPOSE 80
`
      : `FROM nginx:alpine
RUN rm -f /usr/share/nginx/html/index.html /usr/share/nginx/html/50x.html
COPY . /usr/share/nginx/html
RUN echo 'server { listen 80; root /usr/share/nginx/html; index index.html index.htm; location / { try_files \$uri \$uri/ /index.html; } }' > /etc/nginx/conf.d/default.conf
EXPOSE 80
`,
  });

  const dockerResult = (e, dir) => {
    const dfText = repairGoToolchain(text(e), dir);
    const m = /^\s*EXPOSE\s+(\d+)/im.exec(dfText);
    return {
      runtime: 'docker',
      dockerfile: dfText,
      exposePort: (m && clampPort(m[1])) || 80,
      contextDir: dir || '.',
    };
  };

  // Official golang images run with GOTOOLCHAIN=local, so a Dockerfile that
  // pins an older toolchain than go.mod's `go` directive hard-fails with
  // "go.mod requires go >= X". go.mod is authoritative — bump outdated
  // `FROM golang:` tags (variant suffix like -alpine preserved) and leave a
  // comment explaining the repair. Images already satisfying go.mod are
  // untouched, as are digest-pinned FROMs.
  const repairGoToolchain = (dfText, dir) => {
    const goMod = findIn(dir.toLowerCase(), 'go.mod');
    if (!goMod) return dfText;
    const gm = /^go\s+(\d+)\.(\d+)(?:\.(\d+))?/m.exec(text(goMod));
    if (!gm) return dfText;
    const req = [Number(gm[1]), Number(gm[2]), Number(gm[3] || 0)];
    const reqTag = gm[3] ? `${gm[1]}.${gm[2]}.${gm[3]}` : `${gm[1]}.${gm[2]}`;
    let patched = null;
    const out = dfText.replace(/^FROM[ \t]+golang:(\d+)\.(\d+)(?:\.(\d+))?(\S*)/gm, (line, ma, mi, pa, suffix) => {
      if (suffix.includes('@')) return line;
      const cur = [Number(ma), Number(mi), Number(pa || 0)];
      const cmp = (req[0] - cur[0]) || (req[1] - cur[1]) || (req[2] - cur[2]);
      if (cmp <= 0) return line;
      patched = `golang:${ma}.${mi}${pa ? '.' + pa : ''}${suffix}`;
      return `FROM golang:${reqTag}${suffix}`;
    });
    if (!patched) return dfText;
    return `# buildrs: bumped ${patched} to golang:${reqTag} to satisfy go.mod\n${out}`;
  };

  const phpResult = dir => ({
    runtime: 'php',
    exposePort: 80,
    contextDir: dir || '.',
    dockerfile: `FROM php:8.2-apache
RUN rm -f /var/www/html/index.html /var/www/html/index.php
COPY . /var/www/html
EXPOSE 80
`,
  });

  const pythonResult = dir => {
    const dk = dir.toLowerCase();
    const entry = ['manage.py', 'app.py', 'main.py', 'server.py', 'run.py']
      .map(n => findIn(dk, n)).find(Boolean);
    // No recognizable entry: serve the files instead of building a dead image.
    if (!entry) return staticResult();
    const manage = entry.name === 'manage.py';
    let port = 8000;
    if (!manage) {
      const t = text(entry);
      const pm = t.match(/\.PORT\s*\|\|\s*(\d{4,5})/) || t.match(/listen\(\s*(\d{4,5})/) || t.match(/\bport\s*=\s*(\d{4,5})/i);
      if (pm) port = clampPort(pm[1]) || 8000;
    }
    const entryRel = ctxRelOf(entry, dir);
    const cmd = manage
      ? `CMD ["python", ${JSON.stringify(entryRel)}, "runserver", "0.0.0.0:${port}"]`
      : `CMD ["python", ${JSON.stringify(entryRel)}]`;
    const req = findIn(dk, 'requirements.txt');
    const reqRel = req ? ctxRelOf(req, dir) : 'requirements.txt';
    return {
      runtime: 'python',
      exposePort: port,
      contextDir: dir || '.',
      dockerfile: `FROM python:3.11-slim
WORKDIR /app
COPY "${reqRel}" ./
RUN pip install --no-cache-dir -r "${reqRel}"
COPY . .
EXPOSE ${port}
ENV PORT=${port}
${cmd}
`,
    };
  };

  const goResult = dir => {
    const dk = dir.toLowerCase();
    const under = e => !dir || e.key.startsWith(dk + '/');
    const goFiles = entries.filter(e => e.name.endsWith('.go') && under(e));
    const mainFiles = goFiles.filter(e => /\bpackage\s+main\b/.test(text(e)));
    // A module without a main package has nothing to run: serve the files.
    if (!mainFiles.length) return staticResult();
    let pkg = '.';
    if (!mainFiles.some(e => e.dirKey === dk)) {
      const mainDirs = [...new Set(mainFiles.map(e => e.dirKey))].sort();
      const cmdDir = mainDirs.find(d => d.startsWith((dk ? dk + '/' : '') + 'cmd/'));
      const chosen = cmdDir || mainDirs[0];
      pkg = './' + (dir ? chosen.slice(dir.length + 1) : chosen);
    }
    const goMod = findIn(dk, 'go.mod');
    const goSum = findIn(dk, 'go.sum');
    // go.mod `go` directive → full version tag (patch included: `go 1.26.3`
    // must map to golang:1.26.3-alpine, not a possibly-older 1.26 minor).
    let goVer = '1.22';
    if (goMod) {
      const vm = /^go\s+(\d+)\.(\d+)(?:\.(\d+))?/m.exec(text(goMod));
      if (vm) {
        const minor = Number(vm[2]);
        if (Number(vm[1]) === 1 && minor >= 21) goVer = vm[1] + '.' + vm[2] + (vm[3] ? '.' + vm[3] : '');
      }
    }
    let port = 8080;
    for (const mf of mainFiles) {
      const am = text(mf).match(/"[:](\d{4,5})"/);
      if (am) {
        const p = clampPort(am[1]);
        if (p) { port = p; break; }
      }
    }
    const copyLine = `COPY ${goMod ? ctxRelOf(goMod, dir) : 'go.mod'}${goSum ? ' ' + ctxRelOf(goSum, dir) : ''} ./`;
    return {
      runtime: 'go',
      exposePort: port,
      contextDir: dir || '.',
      dockerfile: `FROM golang:${goVer}-alpine AS build
WORKDIR /src
${copyLine}
COPY . .
RUN go mod download
RUN CGO_ENABLED=0 go build -o /out/app ${pkg}

FROM alpine:3.19
RUN apk add --no-cache ca-certificates git
COPY --from=build /out/app /usr/local/bin/app
EXPOSE ${port}
ENV PORT=${port}
CMD ["app"]
`,
    };
  };

  const rubyResult = dir => {
    const dk = dir.toLowerCase();
    const gemfile = findIn(dk, 'gemfile');
    const gemLock = findIn(dk, 'gemfile.lock');
    const copyLine = `COPY ${gemfile ? ctxRelOf(gemfile, dir) : 'Gemfile'}${gemLock ? ' ' + ctxRelOf(gemLock, dir) : ''} ./`;
    return {
      runtime: 'ruby',
      exposePort: 3000,
      contextDir: dir || '.',
      dockerfile: `FROM ruby:3.2-alpine
WORKDIR /app
${copyLine}
RUN bundle install
COPY . .
EXPOSE 3000
ENV PORT=3000
CMD ["bundle", "exec", "rails", "server", "-b", "0.0.0.0"]
`,
    };
  };

  const nodeResult = dir => {
    const dk = dir.toLowerCase();
    const pkgEntry = findIn(dk, 'package.json');
    const pkg = (pkgEntry && parseJsonSafe(text(pkgEntry))) || {};
    const scripts = (pkg.scripts && typeof pkg.scripts === 'object' && !Array.isArray(pkg.scripts)) ? pkg.scripts : {};
    // Only THIS package.json's scripts.build decides a build step — the old
    // code substring-matched '"build"' in any package.json (buildrs-frontend
    // hijacked the root app and emitted a doomed `npm run build`).
    const hasBuild = typeof scripts.build === 'string' && scripts.build.trim().length > 0;

    // engines.node: first declared major, floored at 20, snapped to an even
    // (LTS) major, capped at 24. No/odd engines → node:20-alpine.
    let nodeMajor = 20;
    if (pkg.engines && typeof pkg.engines.node === 'string') {
      const em = pkg.engines.node.match(/(\d+)/);
      if (em) {
        let v = parseInt(em[1], 10);
        if (Number.isInteger(v)) {
          if (v < 20) v = 20;
          if (v % 2 === 1) v += 1;
          if (v > 24) v = 24;
          nodeMajor = v;
        }
      }
    }

    const depNames = [];
    for (const b of [pkg.dependencies, pkg.devDependencies, pkg.optionalDependencies]) {
      if (b && typeof b === 'object') depNames.push(...Object.keys(b));
    }
    // Native addons (node-pty, bcrypt, sharp, ...) need python3/make/g++ on
    // alpine or `npm install` dies with "gyp ERR! find Python".
    const native = NATIVE_DEP_RE.test(depNames.join(' '))
      || NATIVE_DEP_RE.test(Object.values(scripts).filter(v => typeof v === 'string').join(' '))
      || !!findIn(dk, 'binding.gyp');

    const locks = ['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml']
      .filter(n => findIn(dk, n));
    const hasNpmLock = locks.includes('package-lock.json') || locks.includes('npm-shrinkwrap.json');
    const omit = hasBuild ? '' : ' --omit=dev';
    const install = hasNpmLock
      ? `RUN npm ci --no-audit --no-fund${omit} || npm install --no-audit --no-fund${omit}`
      : `RUN npm install --no-audit --no-fund${omit}`;
    const copyLine = `COPY package.json${locks.length ? ' ' + locks.join(' ') : ''} ./`;

    const start = typeof scripts.start === 'string' ? scripts.start.trim() : '';
    const rootEntryName = ['server.js', 'app.js', 'index.js', 'main.js'].find(n => findIn(dk, n));
    let cmd = null;
    let entryFile = null;
    const startNode = start.match(/^node\s+([^\s;&|]+)/);
    if (startNode) {
      entryFile = startNode[1].replace(/^\.\//, '');
      cmd = `CMD ["node", ${JSON.stringify(entryFile)}]`;
    } else if (start) {
      cmd = 'CMD ["npm", "start"]';
      entryFile = rootEntryName || null;
    } else if (rootEntryName) {
      entryFile = rootEntryName;
      cmd = `CMD ["node", ${JSON.stringify(rootEntryName)}]`;
    } else if (typeof pkg.main === 'string' && pkg.main.trim()) {
      const main = pkg.main.trim().replace(/^\.\//, '');
      const wanted = [main, main.endsWith('.js') ? main : main + '.js']
        .map(c => (dir ? dir + '/' + c : c).toLowerCase());
      const found = entries.find(e => wanted.includes(e.key));
      if (found) {
        entryFile = ctxRelOf(found, dir);
        cmd = `CMD ["node", ${JSON.stringify(entryFile)}]`;
      } else if (/\.js$/i.test(main)) {
        entryFile = main;
        cmd = `CMD ["node", ${JSON.stringify(main)}]`;
      }
    }
    // package.json without a runnable entry: serve the files instead.
    if (!cmd) return staticResult();

    let port = 3000;
    const startPort = start.match(/(?:^|\s)(?:-p|--port)(?:=|\s+)(\d{2,5})/) || start.match(/\bPORT=(\d{2,5})/);
    if (startPort) {
      port = clampPort(startPort[1]) || 3000;
    } else if (entryFile) {
      const ef = entries.find(e => e.key === (dir ? dir + '/' + entryFile : entryFile).toLowerCase());
      if (ef) {
        const t = text(ef);
        const pm = t.match(/\.PORT\s*\|\|\s*(\d{4,5})/) || t.match(/\.listen\(\s*(\d{4,5})/) || t.match(/\bport\s*=\s*(\d{4,5})/i);
        if (pm) port = clampPort(pm[1]) || 3000;
      }
    }

    return {
      runtime: 'node',
      exposePort: port,
      contextDir: dir || '.',
      dockerfile: `FROM node:${nodeMajor}-alpine
${native ? 'RUN apk add --no-cache python3 make g++ libc6-compat\n' : ''}WORKDIR /app
${copyLine}
${install}
COPY . .
${hasBuild ? 'RUN npm run build\nRUN npm prune --omit=dev || true\n' : ''}EXPOSE ${port}
ENV PORT=${port}
${cmd}
`,
    };
  };

  // TypeScript projects: tsconfig.json + .ts source files. Compiles with tsc
  // (or the project's own build script) and runs the emitted JavaScript entry
  // point. Falls back to static only when no runnable entry point exists.
  const typescriptResult = dir => {
    const dk = dir.toLowerCase();
    const tsConfig = findIn(dk, 'tsconfig.json');
    const pkgEntry = findIn(dk, 'package.json');
    const pkg = (pkgEntry && parseJsonSafe(text(pkgEntry))) || {};
    const scripts = (pkg.scripts && typeof pkg.scripts === 'object' && !Array.isArray(pkg.scripts)) ? pkg.scripts : {};
    const hasBuild = typeof scripts.build === 'string' && scripts.build.trim().length > 0;

    // Read tsconfig outDir (default 'dist').
    let outDir = 'dist';
    if (tsConfig) {
      const tsCfg = parseJsonSafe(text(tsConfig));
      if (tsCfg && tsCfg.compilerOptions && typeof tsCfg.compilerOptions.outDir === 'string') {
        outDir = tsCfg.compilerOptions.outDir.replace(/\/$/, '');
      }
    }

    // Lock files for reproducible installs.
    const locks = ['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml']
      .filter(n => findIn(dk, n));
    const copyLine = `COPY package.json${locks.length ? ' ' + locks.join(' ') : ''} ./`;
    const install = `RUN npm install --no-audit --no-fund`;

    // TypeScript entry points (.ts), checked before compiled output paths.
    const tsEntryNames = ['server.ts', 'app.ts', 'index.ts', 'main.ts'];
    const rootEntryName = tsEntryNames.find(n => findIn(dk, n));
    let cmd = null;
    let entryTsFile = null;
    let entryJsOut = null;

    const resolveTsCmd = (entryRel) => {
      const tsRel = entryRel.replace(/^\.\//, '');
      const jsRel = tsRel.replace(/\.ts$/, '.js');
      // If tsconfig sets an outDir, the compiled file lands under it.
      const outPath = outDir && outDir !== '.' ? `${outDir}/${jsRel.replace(/^\.\//, '')}` : jsRel;
      entryTsFile = tsRel;
      entryJsOut = outPath;
      cmd = `CMD ["node", ${JSON.stringify(outPath)}]`;
    };

    if (rootEntryName) {
      resolveTsCmd(rootEntryName);
    } else if (typeof pkg.main === 'string' && pkg.main.trim()) {
      const main = pkg.main.trim().replace(/^\.\//, '');
      const candidates = [
        main,
        main.endsWith('.ts') ? main : main + '.ts',
        main.endsWith('.js') ? main : main + '.ts',
      ].map(c => (dir ? dir + '/' + c : c).toLowerCase());
      const found = entries.find(e => candidates.includes(e.key));
      if (found) {
        resolveTsCmd(ctxRelOf(found, dir));
      }
    }

    // package.json without a runnable TypeScript entry: cannot execute.
    if (!cmd) return staticResult();

    // Port detection: from start script, then from .ts source files.
    let port = 3000;
    const start = typeof scripts.start === 'string' ? scripts.start.trim() : '';
    const startNode = start.match(/^node\s+([^\s;&|]+)/);
    const startTs = start.match(/^(?:ts-node|tsx|npx\s+tsx|npx\s+ts-node)\s+([^\s;&|]+)/);

    const scanFileForPort = (entryRel) => {
      const key = (dir ? dir + '/' + entryRel : entryRel).toLowerCase();
      const ef = entries.find(e => e.key === key);
      if (ef) {
        const t = text(ef);
        const pm = t.match(/\.PORT\s*\|\|\s*(\d{4,5})/) || t.match(/\.listen\(\s*(\d{4,5})/) || t.match(/\bport\s*=\s*(\d{4,5})/i);
        if (pm) return clampPort(pm[1]) || 3000;
      }
      return null;
    };

    let foundPort = null;
    if (startNode) {
      foundPort = scanFileForPort(startNode[1].replace(/^\.\//, ''));
    } else if (startTs) {
      foundPort = scanFileForPort(startTs[1].replace(/^\.\//, ''));
    } else if (entryTsFile) {
      foundPort = scanFileForPort(entryTsFile);
    }
    if (!foundPort) {
      // Scan all .ts source files in context for port hints.
      for (const e of entries) {
        if (e.name.endsWith('.ts') && (!dir || e.key.startsWith(dk + '/'))) {
          const t = text(e);
          const pm = t.match(/\.PORT\s*\|\|\s*(\d{4,5})/) || t.match(/\.listen\(\s*(\d{4,5})/) || t.match(/\bport\s*=\s*(\d{4,5})/i);
          if (pm) { foundPort = clampPort(pm[1]) || 3000; break; }
        }
      }
    }
    if (foundPort) port = foundPort;

    const buildStep = hasBuild
      ? `RUN npm run build`
      : `RUN npx tsc --project tsconfig.json`;

    return {
      runtime: 'typescript',
      exposePort: port,
      contextDir: dir || '.',
      dockerfile: `FROM node:20-alpine
WORKDIR /app
${copyLine}
${install}
COPY . .
${buildStep}
EXPOSE ${port}
ENV PORT=${port}
${cmd}
`,
    };
  };

  const rustResult = dir => {
    const dk = dir.toLowerCase();
    const cargo = findIn(dk, 'cargo.toml');
    if (!cargo) return staticResult();
    const manifest = text(cargo);
    const packageName = (manifest.match(/^\s*name\s*=\s*"([^"]+)"/m) || [])[1];
    const binSection = manifest.match(/\[\[bin\]\][\s\S]*?(?=\n\[|$)/);
    const binName = binSection ? (binSection[0].match(/^\s*name\s*=\s*"([^"]+)"/m) || [])[1] : null;
    const binary = String(binName || packageName || 'app').replace(/[^A-Za-z0-9_-]/g, '') || 'app';
    let port = 8080;
    const under = e => !dir || e.key.startsWith(dk + '/');
    for (const entry of entries.filter(e => e.name.endsWith('.rs') && under(e))) {
      const pm = text(entry).match(/(?:bind|listen|addr)[^\n]{0,120}?(\d{4,5})/i);
      if (pm) {
        const parsed = clampPort(pm[1]);
        if (parsed) { port = parsed; break; }
      }
    }
    return {
      runtime: 'rust',
      exposePort: port,
      contextDir: dir || '.',
      dockerfile: `FROM rust:1-slim-bookworm AS build
WORKDIR /src
COPY . .
RUN cargo build --release
FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates libssl3 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /src/target/release/${binary} /usr/local/bin/app
ENV PORT=${port}
EXPOSE ${port}
CMD ["app"]
`,
    };
  };

  const javaResult = dir => {
    const dk = dir.toLowerCase();
    const pom = findIn(dk, 'pom.xml');
    const gradle = findIn(dk, 'build.gradle') || findIn(dk, 'build.gradle.kts');
    if (!pom && !gradle) return staticResult();
    const manifest = pom ? text(pom) : text(gradle);
    const jm = manifest.match(/<java\.version>\s*(\d+)/i)
      || manifest.match(/<maven\.compiler\.(?:source|release)>\s*(\d+)/i)
      || manifest.match(/sourceCompatibility\s*=\s*['"]?(\d+)/i)
      || manifest.match(/JavaLanguageVersion\.of\(\s*(\d+)/i);
    let major = jm ? parseInt(jm[1], 10) : 21;
    if (!Number.isFinite(major)) major = 21;
    if (![8, 11, 17, 21].includes(major)) {
      major = major >= 21 ? 21 : major >= 17 ? 17 : major >= 11 ? 11 : 8;
    }
    let port = 8080;
    const props = entries.find(e =>
      (!dir || e.key.startsWith(dk + '/')) && /^application\.(properties|ya?ml)$/i.test(e.name)
    );
    if (props) {
      const pm = text(props).match(/(?:server\.port|port)\s*[:=]\s*(\d{2,5})/i);
      if (pm) port = clampPort(pm[1]) || port;
    }
    const buildStage = pom
      ? `FROM maven:3.9-eclipse-temurin-${major} AS build
WORKDIR /src
COPY . .
RUN mvn -q -DskipTests package`
      : `FROM gradle:8-jdk${major} AS build
WORKDIR /src
COPY . .
RUN if [ -x ./gradlew ]; then ./gradlew build -x test --no-daemon; else gradle build -x test --no-daemon; fi`;
    const artifactCopy = pom
      ? 'COPY --from=build /src/target /app/artifacts'
      : 'COPY --from=build /src/build/libs /app/artifacts';
    return {
      runtime: 'java',
      exposePort: port,
      contextDir: dir || '.',
      dockerfile: `${buildStage}
FROM eclipse-temurin:${major}-jre
WORKDIR /app
${artifactCopy}
ENV PORT=${port}
ENV SERVER_PORT=${port}
EXPOSE ${port}
CMD ["sh", "-c", "JAR=$(find /app/artifacts -maxdepth 1 -name '*.jar' ! -name '*-sources.jar' ! -name '*-javadoc.jar' | head -n1); exec java -jar \\"$JAR\\""]
`,
    };
  };

  const dotnetResult = dir => {
    const dk = dir.toLowerCase();
    const under = e => !dir || e.key.startsWith(dk + '/');
    let project = entries.find(e => e.dirKey === dk && /\.(csproj|fsproj|vbproj)$/i.test(e.name));
    if (!project) {
      const sln = entries.find(e => e.dirKey === dk && e.name.endsWith('.sln'));
      if (!sln) return staticResult();
      project = entries.find(e => under(e) && /\.(csproj|fsproj|vbproj)$/i.test(e.name)) || sln;
    }
    const manifest = text(project);
    const tfm = manifest.match(/<TargetFramework>\s*net(\d+)\.(\d+)/i);
    let major = tfm ? parseInt(tfm[1], 10) : 8;
    if (!Number.isFinite(major)) major = 8;
    if (![6, 7, 8, 9].includes(major)) major = major >= 9 ? 9 : major >= 8 ? 8 : major >= 7 ? 7 : 6;
    const assembly = project.rel.split('/').pop().replace(/\.(csproj|fsproj|vbproj|sln)$/i, '') || 'app';
    return {
      runtime: 'dotnet',
      exposePort: 8080,
      contextDir: dir || '.',
      dockerfile: `FROM mcr.microsoft.com/dotnet/sdk:${major}.0 AS build
WORKDIR /src
COPY . .
RUN dotnet publish -c Release -o /out
FROM mcr.microsoft.com/dotnet/aspnet:${major}.0
WORKDIR /app
COPY --from=build /out .
ENV ASPNETCORE_URLS=http://+:8080
ENV PORT=8080
EXPOSE 8080
ENTRYPOINT ["dotnet", "${assembly}.dll"]
`,
    };
  };

  const elixirResult = dir => {
    const dk = dir.toLowerCase();
    const mix = findIn(dk, 'mix.exs');
    if (!mix) return staticResult();
    const manifest = text(mix);
    const phoenix = /phoenix/i.test(manifest);
    let port = 4000;
    const config = entries.find(e => (!dir || e.key.startsWith(dk + '/')) && /(?:runtime|prod|config)\.exs$/i.test(e.name));
    if (config) {
      const pm = text(config).match(/port\s*:\s*(\d{2,5})/i);
      if (pm) port = clampPort(pm[1]) || port;
    }
    return {
      runtime: 'elixir',
      exposePort: port,
      contextDir: dir || '.',
      dockerfile: `FROM elixir:1.16
RUN apt-get update && apt-get install -y --no-install-recommends git build-essential && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV MIX_ENV=prod
ENV PORT=${port}
RUN mix local.hex --force && mix local.rebar --force
COPY . .
RUN mix deps.get --only prod && mix compile
EXPOSE ${port}
CMD ["mix", ${phoenix ? '"phx.server"' : '"run", "--no-halt"'}]
`,
    };
  };

  const swiftResult = dir => {
    const dk = dir.toLowerCase();
    const pkg = findIn(dk, 'package.swift');
    if (!pkg) return staticResult();
    const name = (text(pkg).match(/\bname\s*:\s*"([^"]+)"/) || [])[1] || 'app';
    const binary = String(name).replace(/[^A-Za-z0-9_-]/g, '') || 'app';
    return {
      runtime: 'swift',
      exposePort: 8080,
      contextDir: dir || '.',
      dockerfile: `FROM swift:5.10 AS build
WORKDIR /src
COPY . .
RUN swift build -c release
FROM swift:5.10-slim
WORKDIR /app
COPY --from=build /src/.build/release/${binary} /usr/local/bin/app
ENV PORT=8080
EXPOSE 8080
CMD ["app"]
`,
    };
  };

  const dartResult = dir => {
    const dk = dir.toLowerCase();
    const pubspec = findIn(dk, 'pubspec.yaml');
    if (!pubspec) return staticResult();
    const name = (text(pubspec).match(/^name:\s*([A-Za-z0-9_]+)/m) || [])[1] || 'app';
    const entry = entries.find(e =>
      (!dir || e.key.startsWith(dk + '/')) &&
      ctxRelOf(e, dir).startsWith('bin/') &&
      e.name.endsWith('.dart')
    );
    const entryRel = entry ? ctxRelOf(entry, dir) : `bin/${name}.dart`;
    return {
      runtime: 'dart',
      exposePort: 8080,
      contextDir: dir || '.',
      dockerfile: `FROM dart:stable AS build
WORKDIR /src
COPY . .
RUN dart pub get
RUN dart compile exe ${entryRel} -o /out/app
FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=build /out/app /usr/local/bin/app
ENV PORT=8080
EXPOSE 8080
CMD ["app"]
`,
    };
  };

  // Root-first marker chain. Root markers (design order) always beat nested
  // ones so a monorepo subdir never hijacks the root project.
  const rootDockerfile = inRoot('dockerfile');
  if (rootDockerfile) return dockerResult(rootDockerfile, '');
  // Frontend frameworks (Next.js, React/Vite, Vue, Angular, Svelte) have
  // package.json + a config file but NO server entry point. They must be
  // built (npm run build) and the build output served via nginx with SPA
  // fallback, NOT treated as a Node server or raw static files.
  if (inRoot('next.config.js') || inRoot('next.config.mjs') ||
      inRoot('vite.config.js') || inRoot('vite.config.ts') ||
      inRoot('vue.config.js') || inRoot('angular.json') ||
      inRoot('svelte.config.js')) return frontendResult('', { findIn, text });
  // Frontend frameworks (Next.js, React/Vite, Vue, Angular, Svelte) have
  // package.json + a config file but NO server entry point. They must be
  // built (npm run build) and the build output served via nginx with SPA
  // fallback, NOT treated as a Node server or raw static files.
  if (inRoot('next.config.js') || inRoot('next.config.mjs') ||
      inRoot('vite.config.js') || inRoot('vite.config.ts') ||
      inRoot('vue.config.js') || inRoot('angular.json') ||
      inRoot('svelte.config.js')) return frontendResult('', { findIn, text });

  // Frontend TypeScript projects have tsconfig.json + .tsx/.ts entry files
  // but NO server entry point. They must be built (npx tsc or npm run build)
  // and the build output served via nginx with SPA fallback.
  if (inRoot('tsconfig.json')) {
    const tsxEntry = entries.find(e =>
      e.dirKey === '' &&
      (e.name === 'index.tsx' || e.name === 'App.tsx' || e.name === 'main.tsx')
    );
    if (tsxEntry) return frontendResult('', { findIn, text });
  }

  // TypeScript projects carry tsconfig.json; detect before package.json so a
  // project with both tsconfig.json + package.json is treated as TypeScript
  // (its source is .ts, not .js).
  if (inRoot('tsconfig.json')) return typescriptResult('');
  if (inRoot('package.json')) return nodeResult('');
  if (inRoot('requirements.txt')) return pythonResult('');
  if (inRoot('go.mod')) return goResult('');
  if (inRoot('gemfile')) return rubyResult('');
  if (inRoot('cargo.toml')) return rustResult('');
  if (inRoot('pom.xml') || inRoot('build.gradle') || inRoot('build.gradle.kts')) return javaResult('');
  if (entries.some(e => e.dirKey === '' && /\.(csproj|fsproj|vbproj|sln)$/i.test(e.name))) return dotnetResult('');
  if (inRoot('mix.exs')) return elixirResult('');
  if (inRoot('package.swift')) return swiftResult('');
  if (inRoot('pubspec.yaml')) return dartResult('');

  // Docker Compose describes a multi-container app. The deploy path runs one
  // image, so fail clearly instead of silently serving the source as a static
  // site. A compose file with only `image:` services is treated as local
  // development tooling and falls through to the normal static detection.
  const compose = entries.find(e => COMPOSE_NAMES.includes(e.name));
  if (compose && /^\s*build\s*:/m.test(text(compose))) {
    return {
      runtime: 'compose',
      exposePort: 80,
      contextDir: compose.dir || '.',
      unsupported: true,
      reason: 'This project uses Docker Compose, which this deployment platform does not run. ' +
        'Add a Dockerfile for the service you want to deploy, or deploy a single service that does not need sidecar containers.',
    };
  }

  const rootNginx = inRoot('nginx.conf');
  if (rootNginx) return staticResult(ctxRelOf(rootNginx, ''));
  if (entries.some(e => e.dirKey === '' && e.name.endsWith('.php'))) return phpResult('');
  const SERVER_SOURCE_EXTS = ['.ts', '.py', '.go', '.rb', '.java', '.rs', '.cs', '.fs', '.vb', '.ex', '.exs', '.dart', '.swift'];
  // Helper/tooling directories don't make a frontend project "server-side":
  // e.g. a static site with scripts/optimize-images.py must still deploy as
  // static. Only server source at the root or in a real source dir counts.
  const TOOLING_DIRS = new Set(['scripts', 'tools', 'bin', 'docs', 'doc', 'examples', 'example', 'tests', 'test', '__tests__', '.github', 'assets', 'ci', '.ci']);
  const hasServerSource = entries.some(e => {
    if (!SERVER_SOURCE_EXTS.includes(path.extname(e.name).toLowerCase())) return false;
    const top = String(e.dirKey || '').split('/').filter(Boolean)[0] || '';
    return !TOOLING_DIRS.has(top);
  });
  if (entries.some(e => e.dirKey === '' && (e.name.endsWith('.html') || e.name.endsWith('.htm'))) && !hasServerSource) return staticResult();

  // Nested markers: build ONLY from the app dir (`docker build -f <dir>/Dockerfile <dir>`).
  const nestedDockerfiles = entries.filter(e => e.dirKey !== '' && e.name === 'dockerfile');
  if (nestedDockerfiles.length) {
    const best = pickDir(nestedDockerfiles, e => APP_MANIFESTS.some(n => findIn(e.dirKey, n)));
    return dockerResult(best, best.dir);
  }
  const nestedTsConfigs = entries.filter(e => e.dirKey !== '' && e.name === 'tsconfig.json');
  if (nestedTsConfigs.length) {
    const best = pickDir(nestedTsConfigs, e => APP_MANIFESTS.some(n => findIn(e.dirKey, n)));
    return typescriptResult(best.dir);
  }
  const nestedPkgs = entries.filter(e => e.dirKey !== '' && e.name === 'package.json');
  if (nestedPkgs.length) {
    const best = pickDir(nestedPkgs, e => NESTED_PKG_SIGNALS.some(n => findIn(e.dirKey, n)));
    return nodeResult(best.dir);
  }
  const nestedReqs = entries.filter(e => e.dirKey !== '' && e.name === 'requirements.txt');
  if (nestedReqs.length) return pythonResult(pickDir(nestedReqs).dir);
  const nestedGoMods = entries.filter(e => e.dirKey !== '' && e.name === 'go.mod');
  if (nestedGoMods.length) return goResult(pickDir(nestedGoMods).dir);
  const nestedCargo = entries.filter(e => e.dirKey !== '' && e.name === 'cargo.toml');
  if (nestedCargo.length) return rustResult(pickDir(nestedCargo).dir);
  const nestedJava = entries.filter(e =>
    e.dirKey !== '' && (e.name === 'pom.xml' || e.name === 'build.gradle' || e.name === 'build.gradle.kts')
  );
  if (nestedJava.length) return javaResult(pickDir(nestedJava).dir);
  const nestedDotnet = entries.filter(e => e.dirKey !== '' && /\.(csproj|fsproj|vbproj|sln)$/i.test(e.name));
  if (nestedDotnet.length) return dotnetResult(pickDir(nestedDotnet).dir);
  const nestedMix = entries.filter(e => e.dirKey !== '' && e.name === 'mix.exs');
  if (nestedMix.length) return elixirResult(pickDir(nestedMix).dir);
  const nestedSwift = entries.filter(e => e.dirKey !== '' && e.name === 'package.swift');
  if (nestedSwift.length) return swiftResult(pickDir(nestedSwift).dir);
  const nestedDart = entries.filter(e => e.dirKey !== '' && e.name === 'pubspec.yaml');
  if (nestedDart.length) return dartResult(pickDir(nestedDart).dir);

  // Source code extensions that indicate a server-side application. A project
  // with these files but no recognized runtime manifest should fail clearly
  // rather than silently serving source files as static downloads (which is
  // what the old catch-all staticResult did).
  const isHtmlName = name => name.toLowerCase().endsWith('.html') || name.toLowerCase().endsWith('.htm');

  const anyNginx = entries.filter(e => e.name === 'nginx.conf');
  if (anyNginx.length) return staticResult(shallowest(anyNginx).rel);
  const phpFiles = entries.filter(e => e.name.endsWith('.php'));
  if (phpFiles.length) return phpResult(shallowest(phpFiles).dir);
  // Pure static sites (only HTML/CSS/JS/assets) → serve via nginx.
  // Projects with unrecognized server-side source code → fail with a clear
  // message instead of serving source files as static downloads.
  if (entries.some(e => isHtmlName(e.name)) && !hasServerSource) return staticResult();
  if (!hasServerSource) return staticResult();
  return {
    runtime: 'unsupported',
    exposePort: 80,
    contextDir: '.',
    unsupported: true,
    reason: 'This project contains server-side source code but no recognized ' +
      'build or runtime manifest (package.json, tsconfig.json, requirements.txt, ' +
      'go.mod, cargo.toml, pom.xml, build.gradle, mix.exs, pubspec.yaml, Dockerfile, etc.). ' +
      'Add a Dockerfile or a supported manifest so the platform can build and run it.',
  };
}

// Build the archive-relative path for a file. `f.path` may be a directory
// ('/', 'src') or a full path that already includes the filename
// ('/game.html' from the GitHub tree API, '/name' from editor saves).
// Joining blindly produced nested paths like 'game.html/game.html'.
function buildFileRelPath(f) {
  const dir = String(f.path || '').replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
  if (!dir) return f.name;
  if (dir === f.name || dir.endsWith('/' + f.name)) return dir;
  return path.join(dir, f.name);
}

// Guarantee a static deployment ALWAYS has a root index.html entry point so
// nginx never returns 403 Forbidden. Like Vercel, we detect any project type
// and serve it properly:
//   1. index.html exists → use it
//   2. Any .html/.htm → copy first as index.html (nested included)
//   3. No HTML at all → generate an index.html that redirects to the first
//      file, or shows a clean landing page. Never return entries unchanged.
// `entries` use archive-relative paths (see buildFileRelPath output).
function ensureStaticEntry(entries) {
  const rel = e => String(e.path || '').replace(/^\//, '');
  const isHtml = name => name.toLowerCase().endsWith('.html') || name.toLowerCase().endsWith('.htm');
  const isImage = name => /\.(png|jpg|jpeg|gif|svg|ico|webp|avif)$/i.test(name);
  const isCss = name => name.toLowerCase().endsWith('.css');
  const isJs = name => name.toLowerCase().endsWith('.js');

  // 1. index.html already exists → use it
  if (entries.some(e => rel(e) === 'index.html')) return entries;

  // 2. Any root .html/.htm → copy first alphabetically as root index.html
  const rootHtml = entries
    .filter(e => !rel(e).includes('/') && isHtml(rel(e)))
    .sort((a, b) => (rel(a) < rel(b) ? -1 : rel(a) > rel(b) ? 1 : 0));
  if (rootHtml.length >= 1) {
    return [...entries, {
      name: 'index.html',
      path: 'index.html',
      content: rootHtml[0].content || '',
      encoding: rootHtml[0].encoding,
    }];
  }

  // 3. No root .html/.htm, but a nested .html/.htm exists → serve that as entry
  const nestedHtml = entries
    .filter(e => rel(e).includes('/') && isHtml(rel(e)))
    .sort((a, b) => (rel(a) < rel(b) ? -1 : rel(a) > rel(b) ? 1 : 0));
  if (nestedHtml.length >= 1) {
    return [...entries, {
      name: 'index.html',
      path: 'index.html',
      content: nestedHtml[0].content || '',
      encoding: nestedHtml[0].encoding,
    }];
  }

  // 4. NO HTML at all → generate a proper index.html entry point.
  //    Find the first meaningful file (not dotfiles, not lock files) and
  //    redirect to it, or render a clean landing page if nothing exists.
  const allFiles = entries.filter(e => !rel(e).startsWith('.') && rel(e) !== 'dockerfile' && rel(e) !== '.dockerignore');
  const firstFile = allFiles[0];

  if (firstFile) {
    const href = '/' + rel(firstFile).split('/').map(encodeURIComponent).join('/');
    const label = rel(firstFile).split('/').pop() || 'index';
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Buildrs Deployment</title><style>body{font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;max-width:640px;margin:48px auto;padding:0 16px;color:#111}@media(prefers-color-scheme:dark){body{color:#e5e7eb;background:#0f172a}}a{color:#2563eb;text-decoration:none}a:hover{text-decoration:underline}.card{border:1px solid #e5e7eb;border-radius:12px;padding:24px;background:#fff}@media(prefers-color-scheme:dark){.card{background:#1e293b;border-color:#334155}}.btn{display:inline-block;margin-top:16px;padding:10px 20px;border:1px solid #2563eb;color:#2563eb;border-radius:8px;text-decoration:none;font-weight:500}.btn:hover{background:#2563eb;color:#fff}</style></head><body><div class="card"><h2>Deployed on BuildrsHQ</h2><p>Your project is live. No <code>index.html</code> was found, so we&rsquo;re redirecting you to the first file in your deployment:</p><p><a href="${href}">${escapeHtml(label)}</a></p><p class="btn" onclick="location.href='${href}'">Open ${escapeHtml(label)}</a></p><p style="font-size:12px;color:#64748b">Files deployed: ${entries.length}</p></div></body></html>`;
    return [...entries, {
      name: 'index.html',
      path: 'index.html',
      content: html,
      encoding: 'utf8',
    }];
  }

  // 5. Truly empty project → generate a minimal index.html so nginx never 403s
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>BuildrsHQ</title><style>body{font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;max-width:640px;margin:48px auto;padding:0 16px;color:#111}@media(prefers-color-scheme:dark){body{color:#e5e7eb;background:#0f172a}}</style></head><body><h2>BuildrsHQ</h2><p>Your project is deployed but contains no files yet.</p><p>Add files to your project and redeploy to see them here.</p></body></html>`;
  return [...entries, { name: 'index.html', path: 'index.html', content: html, encoding: 'utf8' }];
}

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// .dockerignore for the build context. dist/ and build/ are deliberately NOT
// ignored: static sites that ship prebuilt output (or Node apps serving a
// checked-in dist/) would deploy empty if we dropped them. node_modules and
// the rest are safe to exclude for every runtime.
function dockerIgnoreFor() {
  return [
    'node_modules', 'npm-debug.log', '.git', '.env', '.env.*',
    '__pycache__', '*.pyc', '*.pyo', '*.log', 'coverage', '.nyc_output',
    '.venv', 'venv', 'Dockerfile', '.dockerignore', '',
  ].join('\n');
}

function createTarballSync(files) {
  const tarPath = path.join(os.tmpdir(), `deploy-${Date.now()}.tar.gz`);
  const tmpDir = path.join(os.tmpdir(), `deploy-src-${Date.now()}`);
  fs.mkdirSync(tmpDir, { recursive: true });
  try {
    for (const file of files) {
      const relPath = file.path.replace(/^\//, '');
      assertSafeRelPath(relPath);
      const fullPath = path.join(tmpDir, relPath);
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      // Binary files carry base64 content + encoding flag; utf8 round-tripping
      // them would corrupt images/fonts/wasm.
      const buf = file.encoding === 'base64'
        ? Buffer.from(String(file.content || ''), 'base64')
        : Buffer.from(String(file.content || ''), 'utf8');
      fs.writeFileSync(fullPath, buf);
    }
    // COPYFILE_DISABLE: don't add macOS AppleDouble (._*) junk that breaks re-extraction
    execSync(`tar -czf '${tarPath}' -C '${tmpDir}' .`, {
      env: { ...process.env, COPYFILE_DISABLE: '1' }
    });
  } catch (error) {
    try { fs.rmSync(tarPath, { force: true }); } catch (__) {}
    if (/Invalid file path/.test(error?.message || '')) throw error;
    throw new Error('Failed to create tarball');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  return tarPath;
}

function resolveDeploySettings(config = {}) {
  return {
    resources: resolveResources(config.resources),
    customDomains: resolveCustomDomains(config.customDomains),
    hooks: resolveHooks(config.hooks),
    strategy: resolveStrategy(config.strategy),
    replicas: resolveScaling(config.scaling).desired,
  };
}

async function deployProject(subdomain, files, hooks = {}) {
  const sanitized = sanitizeSubdomain(subdomain);
  if (!sanitized || sanitized.length < 2) {
    throw new DeployError('Subdomain must be at least 2 characters', { stage: 'validation', fault: 'user' });
  }
  if (!files || files.length === 0) {
    throw new DeployError('No files to deploy. Please add files to your project before deploying.', { stage: 'validation', fault: 'user' });
  }
  // One deploy per subdomain at a time. Callers that already hold `lock:<sanitized>`
  // (e.g. agentAutoDeploy.redeployDeployment) pass `hooks.lockHeld = true` so they
  // don't self-deadlock on the same non-reentrant slot.
  if (hooks && hooks.lockHeld === true) {
    return await deployProjectInternal(subdomain, sanitized, files, hooks);
  }
  try {
    return await withSlot(
      `lock:${sanitized}`,
      { max: 1, leaseMs: SLOT_LEASE_MS },
      () => deployProjectInternal(subdomain, sanitized, files, hooks)
    );
  } catch (err) {
    if (isSlotError(err) && err.code === 'SLOT_BUSY') {
      throw new DeployError(
        `Deployment already in progress for '${sanitized}'. Please wait and try again.`,
        { stage: 'validation', fault: 'user' }
      );
    }
    throw err;
  }
}

async function deployProjectInternal(subdomain, sanitizedSubdomain, files, hooks = {}) {
  // Observability hooks (Render-style): onStep drives the step timeline in
  // the UI, onLog streams raw build output while docker build runs.
  const emitStep = (name, status, detail = null) => {
    try { if (hooks.onStep) hooks.onStep({ name, status, detail }); } catch (_) {}
  };
  const emitLog = chunk => {
    try { if (hooks.onLog) hooks.onLog(String(chunk)); } catch (_) {}
  };

  const sanitized = sanitizedSubdomain;
  let deployBase;
  try {
    deployBase = await findWritableBase();
  } catch (fsErr) {
    throw new DeployError(`Deployment storage is unavailable: ${fsErr.message}`, { stage: 'platform', fault: 'platform' });
  }

  const deploymentDir = `${deployBase}/${sanitized}`;

  const detected = detectRuntime(files);
  const { runtime, dockerfile, exposePort, contextDir } = detected;
  if (detected.unsupported) {
    throw new DeployError(detected.reason || 'This project uses a deployment mode that is not supported.', {
      stage: 'validation',
      fault: 'user',
    });
  }
  let settings;
  let env;
  try {
    settings = resolveDeploySettings(hooks.config || {});
    env = toEnvObject(hooks.env);
    assertEnvEntries(Object.entries(env).map(([key, value]) => ({ key, value })));
  } catch (cfgErr) {
    throw new DeployError(cfgErr.message, { stage: 'validation', fault: 'user' });
  }

  const contextRel = String(contextDir || '.').replace(/^\.?\/+/, '').replace(/\/+$/, '') || '.';
  const buildDir = contextRel === '.' ? deploymentDir : `${deploymentDir}/${contextRel}`;
  console.log(`[deploy] Runtime: ${runtime}, port: ${exposePort}, context: ${contextRel}, dir: ${deploymentDir}`);
  emitLog(`Detected ${runtime} application (build context: ${contextRel}, port ${exposePort})\n`);

  // Rebuild the directory from scratch: stale paths from a prior deploy (e.g.
  // directories created by the old double-path bug) break extraction and writes.
  try {
    await sshExec(`rm -rf '${deploymentDir}' && mkdir -p '${deploymentDir}'`);
  } catch (prepErr) {
    throw new DeployError(`Could not prepare the deployment directory on the VPS: ${prepErr.message}`, { stage: 'platform', fault: 'platform' });
  }

  let fileEntries = files.map(f => ({
    name: f.name,
    path: buildFileRelPath(f),
    content: typeof f.content === 'string' ? f.content : (f.content || ''),
    encoding: f.encoding === 'base64' ? 'base64' : undefined,
  }));
  // Static deployments need a root entry page; generate it here (before the
  // tarball) so odd filenames survive HTML/URL escaping correctly.
  if (runtime === 'static') fileEntries = ensureStaticEntry(fileEntries);
  // Validate before tarball + fallback: blocks local tmpDir escape,
  // Tar Slip on the VPS, and remote-path breakout.
  for (const file of fileEntries) {
    try {
      assertSafeRelPath(file.path);
    } catch (valErr) {
      throw new DeployError(valErr.message, { stage: 'validation', fault: 'user' });
    }
  }

  try {
    const tarPath = createTarballSync(fileEntries);
    try {
      // Stream the archive to the VPS instead of base64-encoding the whole
      // tarball into memory (which failed for large repositories). A single
      // SSH connection can be reset by the network or sshd rate limiting;
      // retry once with a fresh connection before paying for the per-file
      // fallback (one SSH process per file).
      let lastErr = null;
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        try {
          await sshUploadFile(tarPath, `${deploymentDir}/deploy.tar.gz`);
          await sshExec(`cd '${deploymentDir}' && tar --no-same-owner -xzf deploy.tar.gz && rm deploy.tar.gz`);
          lastErr = null;
          break;
        } catch (uploadErr) {
          lastErr = uploadErr;
          if (attempt === 1) {
            console.warn(`[deploy] tarball upload failed (${uploadErr.message}); retrying once`);
            emitLog(`Upload connection reset; retrying...\n`);
            await sleep(1500);
          }
        }
      }
      if (lastErr) throw lastErr;
    } finally {
      try { fs.rmSync(tarPath, { force: true }); } catch (_) {}
    }
    const fileCount = await sshExec(`find ${deploymentDir} -type f | wc -l`).catch(() => '0');
    const fileList = await sshExec(`ls ${deploymentDir}`).catch(() => '');
    console.log(`[deploy] ${fileCount.trim()} files in ${deploymentDir}: ${fileList}`);
    emitLog(`Uploaded ${fileCount.trim()} file(s) to the build server\n`);
  } catch (tarErr) {
    console.error(`[deploy] Tarball failed: ${tarErr.message}`);
    try {
      for (const file of fileEntries) {
        const relPath = file.path.replace(/^\//, '');
        await writeRemoteFile(`${deploymentDir}/${relPath}`, file.content || '', file.encoding === 'base64');
      }
    } catch (upErr) {
      throw new DeployError(`Failed to upload project files to the VPS: ${upErr.message}`, { stage: 'prepare', fault: 'platform' });
    }
  }

  // Write the Dockerfile and .dockerignore AFTER extraction: a repo file can
  // never clobber the one we build with, and the file is present even if the
  // per-file fallback above stopped early. For nested contexts both live
  // inside the context dir — the build runs `docker build -f <ctx>/Dockerfile <ctx>`
  // so COPY statements resolve inside the app dir (aegis-ai monorepo fix).
  const buildEnv = toBuildEnvObject(env);
  const buildArgKeys = Object.keys(buildEnv);
  try {
    if (dockerfile) {
      let finalDockerfile = dockerfile;
      if (buildArgKeys.length > 0) {
        const argLines = buildArgKeys.map((k) => `ARG ${k}`).join('\n');
        finalDockerfile = finalDockerfile.replace(/(WORKDIR\s+\/app[^\n]*\n)/i, `$1${argLines}\n`);
      }
      await writeRemoteFile(`${buildDir}/Dockerfile`, finalDockerfile);
    }
    const dockerignoreRel = (contextRel === '.' ? '.dockerignore' : `${contextRel}/.dockerignore`).toLowerCase();
    const hasDockerignore = files.some(f => buildFileRelPath(f).toLowerCase() === dockerignoreRel);
    if (!hasDockerignore) {
      await writeRemoteFile(`${buildDir}/.dockerignore`, dockerIgnoreFor());
    }
  } catch (dfErr) {
    throw new DeployError(`Failed to write the build files on the VPS: ${dfErr.message}`, { stage: 'platform', fault: 'platform' });
  }

  emitStep('prepare', 'done', `${fileEntries.length} files`);

  const imageTag = newImageTag(sanitized);
  emitStep('build', 'running', `docker build (${runtime}, context ${contextRel})`);
  try {
    await withSlot(
      'build',
      {
        max: BUILD_CONCURRENCY,
        leaseMs: SLOT_LEASE_MS,
        queue: true,
        waitMs: BUILD_QUEUE_TIMEOUT_MS,
        onQueued: position => emitStep('build', 'running', `queued for a build slot (position ${position})`),
      },
      async () => {
        emitStep('build', 'running', `docker build (${runtime}, context ${contextRel})`);
        try {
          await buildImage({ imageTag, buildDir, previousImage: hooks.previousImage || null, buildEnv }, emitLog);
        } catch (err) {
          const ctxList = await sshExec(`ls -la ${shq(buildDir)} 2>/dev/null || echo 'DIR_MISSING'`).catch(() => 'DIR_MISSING');
          const rootList = contextRel === '.'
            ? ''
            : ` Repo root: ${await sshExec(`ls -la ${shq(deploymentDir)} 2>/dev/null || echo 'DIR_MISSING'`).catch(() => 'DIR_MISSING')}`;
          const detail = ` Context contents: ${ctxList}.${rootList}`;
          // A failed docker build is almost always the user's code/Dockerfile:
          // dependency errors, compile failures, bad Dockerfile instructions.
          // SSH timeouts during build mean the build itself hung or exceeded the
          // time limit — also on the user's side of the contract.
          const isTimeout = /timeout exceeded/i.test(err.message || '');
          const message = isTimeout
            ? `Your build exceeded the ${Math.round(DEPLOY_TIMEOUT_MS / 60000)} minute time limit and was stopped.${detail}`
            : `Your build failed (${runtime}, context '${contextRel}'). See the build log for the failing step.${detail}`;
          emitLog(`\n--- BUILD FAILED ---\n${err.message}\n`);
          throw new DeployError(message, { stage: 'build', fault: 'user' });
        }
        emitLog(`\nBuild succeeded — image ${imageTag}\n`);
        // Pushed while the build slot is still held, so a push never runs
        // alongside more builds than the server can take.
        if (REGISTRY_ENABLED) {
          emitLog('Pushing image to the registry...\n');
          await pushImage(imageTag, emitLog);
          emitLog('Image pushed to the registry.\n');
        }
      }
    );
  } catch (err) {
    if (isSlotError(err)) {
      throw new DeployError(
        `No build slot became free within ${Math.round(BUILD_QUEUE_TIMEOUT_MS / 60000)} minutes. Please try again shortly.`,
        { stage: 'build', fault: 'platform' }
      );
    }
    throw err;
  }
  emitStep('build', 'done', REGISTRY_ENABLED ? 'image built and pushed' : 'image built');

  const release = await runRelease({
    sanitized,
    base: deployBase,
    imageTag,
    exposePort,
    env,
    resources: settings.resources,
    customDomains: settings.customDomains,
    hooks: settings.hooks,
    strategy: settings.strategy,
    replicas: settings.replicas,
  }, hooks);

  return {
    containerId: release.containerId,
    url: release.url,
    runtimeLogs: release.runtimeLogs,
    imageTag,
    exposePort,
    replicas: release.replicas,
  };
}

async function writeRemoteFile(remotePath, content, isBase64 = false) {
  assertSafeRemotePath(remotePath);
  const encoded = isBase64 ? content : Buffer.from(content || '').toString('base64');
  const parentDir = remotePath.includes('/')
    ? remotePath.slice(0, remotePath.lastIndexOf('/'))
    : '.';
  await sshExec(`mkdir -p ${shq(parentDir)}`, null, null, UPLOAD_FILE_TIMEOUT_MS);
  await sshExec(`cat | base64 -d > ${shq(remotePath)}`, encoded, null, UPLOAD_FILE_TIMEOUT_MS);
}

// Single-quote a value for the remote shell. sshExec wraps the whole command
// in JSON double quotes, which the local shell passes through literally, so
// the remote shell only ever sees our single-quoted tokens — apostrophes,
// spaces and unicode survive, and `$`/backtick (rejected by
// assertSafeRelPath) can never be expanded by either shell.
function shq(s) {
  return `'` + String(s).replace(/'/g, `'\"'\"'`) + `'`;
}

// Shared validation: every file path segment must be a safe, single-level
// name. Protects local tmpDir writes, tarball entries (Tar Slip on the VPS),
// and the per-file remote fallback.
//
// Real-world names — spaces, unicode, parentheses, '@+#~,()[]' — are allowed.
// Rejected: traversal ('.', '..'), empty segments (e.g. 'a//b', leading '/'),
// control characters, and the characters that would be expanded by the local
// shell wrapping ssh commands (`$`, backtick) or break remote writes ('\').
// Segments must fit the 255-byte filesystem name limit.
function assertSafeRelPath(relPath) {
  const raw = String(relPath == null ? '' : relPath);
  if (!raw || raw.length > 4096) throw new Error('Invalid file path');
  for (const segment of raw.split('/')) {
    if (!segment || segment === '.' || segment === '..') throw new Error('Invalid file path');
    if (/[\u0000-\u001f\u007f\\$`]/.test(segment)) throw new Error(`Invalid file path: unsafe character in "${segment}"`);
    if (Buffer.byteLength(segment, 'utf8') > 255) throw new Error(`Invalid file path: name too long in "${segment.slice(0, 50)}..."`);
  }
}

// Removes every container, image and build directory for a deployment. Unlike
// stopDeployment this throws when the server cannot be reached: callers that
// delete the database record (account deletion) must not do so while a live
// container is still serving traffic.
async function teardownDeployment(subdomain, timeoutMs = DEPLOY_TIMEOUT_MS) {
  const sanitized = sanitizeSubdomain(subdomain);
  if (!sanitized) return;
  const names = (await sshExec(`docker ps -a --format '{{.Names}}'`, null, null, timeoutMs)).split('\n').map(n => n.trim());
  const re = new RegExp(`^deploy-${escapeRegExp(sanitized)}(?:\\.(?:r\\d+|next-\\d+(?:\\.r\\d+)?|old-\\d+|hook-\\d+))?$`);
  const matches = names.filter(n => re.test(n));
  if (matches.length) await sshExec(`docker rm -f ${matches.map(shq).join(' ')} >/dev/null 2>&1 || true`, null, null, timeoutMs);
  for (const repo of new Set([`deploy-${sanitized}`, imageRepo(sanitized)])) {
    const ids = (await sshExec(`docker images -q ${shq(repo)} 2>/dev/null || true`).catch(() => '', null, null, timeoutMs)).trim();
    if (ids) await sshExec(`docker rmi -f ${ids.split(/\s+/).map(shq).join(' ')} >/dev/null 2>&1 || true`).catch(() => {}, null, null, timeoutMs);
  }
  const base = await findWritableBase();
  await sshExec(`rm -rf ${shq(`${base}/${sanitized}`)}`, null, null, timeoutMs);
  const homeDir = await getHomeDir();
  await sshExec(`rm -rf ${shq(`${homeDir}/${DEPLOY_SUBDIR}/${sanitized}`)}`, null, null, timeoutMs);
}

async function stopDeployment(subdomain) {
  const sanitized = sanitizeSubdomain(subdomain);
  try {
    const { app, next } = await listDeployContainers(sanitized);
    await removeContainers([...app.map(c => c.name), ...next]);
    // Images for this app: local tags (deploy-<sub>) and registry repo tags.
    for (const repo of new Set([`deploy-${sanitized}`, imageRepo(sanitized)])) {
      const ids = (await sshExec(`docker images -q ${shq(repo)} 2>/dev/null || true`).catch(() => '')).trim();
      if (ids) {
        await sshExec(`docker rmi -f ${ids.split(/\s+/).map(shq).join(' ')} >/dev/null 2>&1 || true`).catch(() => {});
      }
    }
    // Remove the build dir from the SAME base deployProject resolved —
    // findWritableBase falls back to /var/tmp/deployments when the SSH
    // user's home is not writable, and removing only the home path left
    // stale build dirs behind on the VPS.
    try {
      const base = await findWritableBase();
      await sshExec(`rm -rf ${shq(`${base}/${sanitized}`)}`);
    } catch (_) {}
    const homeDir = await getHomeDir();
    await sshExec(`rm -rf ${shq(`${homeDir}/${DEPLOY_SUBDIR}/${sanitized}`)} 2>/dev/null || true`);
  } catch (_) {}
}

async function isSubdomainTaken(subdomain) {
  const sanitized = sanitizeSubdomain(subdomain);
  try {
    const out = await sshExec(`docker ps -a --filter "name=deploy-${sanitized}" --format "{{.Names}}"`);
    return out.trim().length > 0;
  } catch (_) { return false; }
}

// Keep local images for the release tags passed in (the live image plus the
// most recent releases, which rollback and promotion can return to). Everything
// else for this app is removed so redeploys don't fill the VPS disk. Images
// that were pushed to the registry stay there and can still be pulled.
async function cleanupOldImages(subdomain, keepTags = []) {
  const sanitized = sanitizeSubdomain(subdomain);
  const keep = new Set(keepTags.filter(Boolean).map(normalizeRef));
  try {
    for (const repo of new Set([`deploy-${sanitized}`, imageRepo(sanitized)])) {
      const out = await sshExec(
        `docker images --format '{{.Repository}}:{{.Tag}}' ${shq(repo)} 2>/dev/null || true`
      ).catch(() => '');
      for (const raw of out.split('\n')) {
        const ref = raw.trim();
        if (!ref || ref.endsWith(':<none>')) continue;
        if (keep.has(normalizeRef(ref))) continue;
        // Docker refuses to remove an image a container still uses; that is
        // the right outcome, so the error is ignored.
        await sshExec(`docker rmi ${shq(ref)} >/dev/null 2>&1 || true`).catch(() => {});
      }
    }
    await pruneBuildCache();
  } catch (_) {
    // Best-effort cleanup; never fail a deploy because image/cache cleanup failed.
  }
}

module.exports = {
  sshExec,
  sshUploadFile,
  writeRemoteFile,
  detectRuntime,
  deployProject,
  deployExistingImage,
  promoteImage,
  scaleRelease,
  sampleReplicaCpu,
  verifyCustomDomains,
  stopDeployment,
  teardownDeployment,
  cleanupOldImages,
  isSubdomainTaken,
  createTarballSync,
  assertSafeRelPath,
  buildFileRelPath,
  ensureStaticEntry,
  shq,
  DeployError,
  capLogTail,
  // exported for tests
  buildRunCommand,
  withEnvFile,
  parseProbeOutput,
  routeLabels,
  containerNameFor,
  normalizeRef,
};
