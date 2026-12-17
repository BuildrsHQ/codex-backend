/**
 * Uptime checks and replica autoscaling for live deployments.
 *
 * Uptime: each interval, every live deployment's public URL is probed from
 * this backend, which is an outside view rather than the VPS's own view. A
 * deployment goes down after DEPLOY_MONITOR_DOWN_AFTER consecutive failed
 * probes; the owner is notified on the transition to down and on recovery.
 *
 * Autoscaling: deployments with max > min are sampled with `docker stats`.
 * Sustained high utilisation adds a replica and sustained low utilisation
 * removes one, with a cooldown between changes so the count does not thrash.
 * Scaling is bounded by DEPLOY_MAX_REPLICAS and by this one server's capacity.
 *
 * Both sweeps run under cron leadership, so only one API instance probes and
 * scales at a time.
 */

const axios = require('axios');
const Deployment = require('../models/Deployment');
const depService = require('./deploymentService');
const { withLeadership } = require('./redis');
const { notifyDeploymentEvent } = require('./notificationTriggers');
const { releaseSpecFor, platformDomain } = require('./deployConfig');

const ENABLED = process.env.DEPLOY_MONITOR_ENABLED !== 'false';
const INTERVAL_MS = parseInt(process.env.DEPLOY_MONITOR_INTERVAL_MS, 10) || 60000;
const PROBE_TIMEOUT_MS = parseInt(process.env.DEPLOY_MONITOR_TIMEOUT_MS, 10) || 10000;
const DOWN_AFTER = parseInt(process.env.DEPLOY_MONITOR_DOWN_AFTER, 10) || 3;
const BATCH_SIZE = 50;
const PROBE_CONCURRENCY = 10;
// A deployment whose async build callback died (process restart, OOM) would
// otherwise sit in building/deploying forever. updatedAt moves on every log or
// step flush, so this only matches work that genuinely stopped progressing.
const STALE_DEPLOY_MS = parseInt(process.env.DEPLOY_STALE_MS, 10)
  || (parseInt(process.env.DEPLOY_TIMEOUT_MS, 10) || 900000) + 600000;

const SCALE = {
  // Percent of the replica's CPU allowance (its --cpus limit).
  upThreshold: Number(process.env.DEPLOY_SCALE_UP_PERCENT) || 70,
  downThreshold: Number(process.env.DEPLOY_SCALE_DOWN_PERCENT) || 15,
  downTicks: 3,
  cooldownMs: parseInt(process.env.DEPLOY_SCALE_COOLDOWN_MS, 10) || 120000,
};

// Pure: the next uptime state after one probe, and any notification to send.
function nextMonitorState(prev = {}, observation, { downAfter = DOWN_AFTER, now = new Date() } = {}) {
  const ok = observation.ok === true;
  const failures = ok ? 0 : (prev.consecutiveFailures || 0) + 1;
  const previousStatus = prev.status || 'unknown';
  let status = previousStatus;
  let transition = null;

  if (ok) {
    if (previousStatus === 'down') transition = 'recovered';
    status = 'up';
  } else if (failures >= downAfter) {
    if (previousStatus !== 'down') transition = 'down';
    status = 'down';
  }

  return {
    next: {
      status,
      consecutiveFailures: failures,
      lastCheckedAt: now,
      lastStatusCode: observation.statusCode ?? null,
      responseTimeMs: observation.responseTimeMs ?? null,
      lastUpAt: ok ? now : (prev.lastUpAt || null),
      lastDownAt: transition === 'down' ? now : (prev.lastDownAt || null),
    },
    transition,
  };
}

// Pure: what the autoscaler should do given the average utilisation (percent
// of allowance) of a deployment's running replicas.
function decideScale({ min, max, desired, lastScaledAt, lowTicks = 0 }, utilPct, nowMs, cfg = SCALE) {
  const cooling = lastScaledAt && nowMs - new Date(lastScaledAt).getTime() < cfg.cooldownMs;
  if (cooling) return { action: 'none', desired, lowTicks };
  if (utilPct >= cfg.upThreshold) {
    return desired < max
      ? { action: 'up', desired: desired + 1, lowTicks: 0 }
      : { action: 'none', desired, lowTicks: 0 };
  }
  if (utilPct <= cfg.downThreshold) {
    const next = lowTicks + 1;
    if (next >= cfg.downTicks && desired > min) {
      return { action: 'down', desired: desired - 1, lowTicks: 0 };
    }
    return { action: 'none', desired, lowTicks: next };
  }
  return { action: 'none', desired, lowTicks: 0 };
}

async function probeDeployment(subdomain) {
  const url = `https://${subdomain}.${platformDomain()}/`;
  const started = Date.now();
  try {
    const res = await axios.get(url, {
      timeout: PROBE_TIMEOUT_MS,
      maxRedirects: 3,
      validateStatus: () => true,
      headers: { 'User-Agent': 'BuildrsHQ-Uptime/1.0' },
    });
    return { ok: res.status < 500, statusCode: res.status, responseTimeMs: Date.now() - started };
  } catch (err) {
    return { ok: false, statusCode: null, responseTimeMs: Date.now() - started, error: err.code || err.message };
  }
}

async function inChunks(items, size, fn) {
  for (let i = 0; i < items.length; i += size) {
    await Promise.all(items.slice(i, i + size).map(fn));
  }
}

async function runUptimeTick(now = new Date()) {
  const due = await Deployment.find({
    status: 'success',
    deployedUrl: { $ne: null },
    $or: [
      { 'monitor.lastCheckedAt': null },
      { 'monitor.lastCheckedAt': { $lte: new Date(now.getTime() - INTERVAL_MS) } },
    ],
  })
    .sort({ 'monitor.lastCheckedAt': 1 })
    .limit(BATCH_SIZE)
    .select('_id subdomain userId workspaceId monitor')
    .lean();

  await inChunks(due, PROBE_CONCURRENCY, async (deployment) => {
    const observation = await probeDeployment(deployment.subdomain);
    const { next, transition } = nextMonitorState(deployment.monitor, observation, { now });
    const $set = {};
    for (const [key, value] of Object.entries(next)) $set[`monitor.${key}`] = value;
    await Deployment.updateOne({ _id: deployment._id }, { $set });

    if (transition) {
      const host = `${deployment.subdomain}.${platformDomain()}`;
      notifyDeploymentEvent({
        type: transition === 'down' ? 'deployment_down' : 'deployment_recovered',
        deployment: { _id: deployment._id, environment: deployment.subdomain, company: deployment.workspaceId || null },
        userId: deployment.userId,
        detail: transition === 'down'
          ? `${host} is not responding (${DOWN_AFTER} checks in a row failed).`
          : `${host} is responding again.`,
      });
    }
  });
  return { checked: due.length };
}

async function runAutoscaleTick(now = Date.now()) {
  if (!process.env.DEPLOY_SSH_HOST) return { scaled: 0 };
  const candidates = await Deployment.find({
    status: 'success',
    currentImage: { $ne: null },
    $expr: { $gt: ['$scaling.max', '$scaling.min'] },
  })
    .limit(BATCH_SIZE)
    .lean();

  let scaled = 0;
  for (const deployment of candidates) {
    const sample = await depService.sampleReplicaCpu(deployment.subdomain).catch(() => null);
    if (!sample) continue;
    const allowance = (deployment.resources && deployment.resources.cpus) || 1;
    const utilPct = (sample.cpuPct / allowance);
    const scaling = deployment.scaling || {};
    const decision = decideScale(
      {
        min: scaling.min || 1,
        max: scaling.max || 1,
        desired: scaling.desired || sample.replicas,
        lastScaledAt: scaling.lastScaledAt,
        lowTicks: scaling.lowTicks || 0,
      },
      utilPct,
      now,
    );

    if (decision.action === 'none') {
      if (decision.lowTicks !== (scaling.lowTicks || 0)) {
        await Deployment.updateOne({ _id: deployment._id }, { $set: { 'scaling.lowTicks': decision.lowTicks } });
      }
      continue;
    }

    const spec = releaseSpecFor(deployment);
    const result = await depService.scaleRelease(spec, decision.desired).catch(err => ({
      replicas: sample.replicas,
      error: err.message,
    }));
    await Deployment.updateOne({ _id: deployment._id }, {
      $set: {
        'scaling.desired': decision.desired,
        'scaling.current': result.replicas,
        'scaling.lastScaledAt': new Date(now),
        'scaling.lowTicks': 0,
        'scaling.lastError': result.error || null,
      },
    });
    scaled++;
    console.log(`[deploy-monitor] ${deployment.subdomain} scaled ${decision.action} to ${result.replicas} replica(s) (cpu ${utilPct.toFixed(0)}%)`);
  }
  return { scaled };
}

// Recover builds whose in-process callback vanished (deploy/restart/crash).
// Marking them failed is what makes the failure visible and lets the same
// self-heal worker retry the deploy instead of leaving the row stuck.
async function runStaleSweep(now = new Date()) {
  const threshold = new Date(now.getTime() - STALE_DEPLOY_MS);
  const stale = await Deployment.find({
    status: { $in: ['building', 'deploying'] },
    updatedAt: { $lte: threshold },
  })
    .sort({ updatedAt: 1 })
    .limit(BATCH_SIZE)
    .select('_id subdomain userId workspaceId')
    .lean();

  let failed = 0;
  for (const item of stale) {
    const updated = await Deployment.findOneAndUpdate(
      {
        _id: item._id,
        status: { $in: ['building', 'deploying'] },
        updatedAt: { $lte: threshold },
      },
      {
        $set: {
          status: 'failed',
          fault: 'platform',
          failureStage: 'platform',
          errorMessage: 'The deployment was interrupted before it finished. Please retry.',
          expiresAt: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
          'selfHeal.lastError': 'Deployment interrupted before it finished.',
        },
        $unset: { buildRunId: 1 },
      },
      { returnDocument: 'after' }
    ).catch((error) => {
      console.error('[deploy-monitor] could not sweep stale deployment:', error.message);
      return null;
    });
    if (!updated) continue;
    failed += 1;
    notifyDeploymentEvent({
      type: 'deployment_failed',
      deployment: {
        _id: updated._id,
        environment: updated.subdomain,
        company: updated.workspaceId || null,
      },
      userId: updated.userId,
      detail: `${updated.subdomain}.buildrshq.dev was interrupted before it finished. Retrying automatically.`,
    });
    try {
      await require('./deploymentSelfHeal').schedule(updated._id);
    } catch (_) { /* self-heal module may be unavailable in tests */ }
  }
  return { failed };
}

let timer = null;
let activeTick = null;

function startDeployMonitor() {
  if (!ENABLED) {
    console.log('[deploy-monitor] disabled by DEPLOY_MONITOR_ENABLED');
    return;
  }
  if (timer) return;
  const tick = () => {
    if (activeTick) return;
    activeTick = withLeadership('deploy-monitor', INTERVAL_MS * 2, async () => {
      await runStaleSweep();
      await runUptimeTick();
      await runAutoscaleTick();
    })
      .catch(err => console.error('[deploy-monitor] tick failed:', err.message))
      .finally(() => { activeTick = null; });
  };
  timer = setInterval(tick, INTERVAL_MS);
  if (timer.unref) timer.unref();
}

async function stopDeployMonitor() {
  if (timer) clearInterval(timer);
  timer = null;
  if (activeTick) await activeTick;
}

module.exports = {
  startDeployMonitor,
  stopDeployMonitor,
  runStaleSweep,
  runUptimeTick,
  runAutoscaleTick,
  nextMonitorState,
  decideScale,
  SCALE,
};
