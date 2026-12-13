'use strict';

/**
 * Reconciles active deployments for accounts demoted to the Free (`developer`)
 * tier after a 1-day (24-hour) grace period:
 *  1. Stops excess active deployments beyond `maxActiveDeployments` (1).
 *  2. Immediately downscales any kept deployment's container resources, replicas,
 *     and custom domains to `developer` caps (`512 MB`, `0.5 CPU`, `1` replica,
 *     0 custom domains) without waiting for the user's next manual redeploy.
 */

const Deployment = require('../models/Deployment');
const Subscription = require('../models/Subscription');
const depService = require('./deploymentService');
const deployConfig = require('./deployConfig');
const { limitFor, tierDeployCaps } = require('./tierLimits');
const { emitDeploymentUpdate } = require('./realtimeBus');
const NotificationService = require('./notificationService');

const GRACE_MS = 24 * 60 * 60 * 1000; // 1 day
const ACTIVE_STATUSES = ['success', 'live', 'deployed', 'active', 'running', 'building', 'deploying', 'pending', 'queued'];

function demotedTimestamp(sub) {
  const raw = sub?.demotedAt || sub?.trialEndsAt || sub?.changeEffectiveAt || sub?.cancelledAt || sub?.updatedAt;
  if (!raw) return null;
  const ms = new Date(raw).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function exceedsCaps(dep, caps) {
  if (!dep || !caps) return false;
  const mem = Number(dep.resources?.memoryMb || 512);
  const cpus = Number(dep.resources?.cpus || 1);
  const maxRep = Number(dep.scaling?.max || 1);
  const desiredRep = Number(dep.scaling?.desired || 1);
  const domains = Array.isArray(dep.customDomains) ? dep.customDomains.length : 0;
  return (
    (caps.maxMemoryMb != null && mem > caps.maxMemoryMb)
    || (caps.maxCpus != null && cpus > caps.maxCpus)
    || (caps.maxReplicas != null && (maxRep > caps.maxReplicas || desiredRep > caps.maxReplicas))
    || (caps.maxCustomDomains != null && domains > caps.maxCustomDomains)
  );
}

async function reconcileUserDeployments(sub, deployments, now = new Date()) {
  const maxActive = limitFor(sub.tier, 'maxActiveDeployments');
  const caps = tierDeployCaps(sub.tier);
  if (maxActive == null || !caps) return { stopped: 0, downscaled: 0, warned: 0 };

  const demotedMs = demotedTimestamp(sub);
  if (demotedMs === null) return { stopped: 0, downscaled: 0, warned: 0 };

  const needsAction = deployments.length > maxActive || deployments.some((d) => exceedsCaps(d, caps));
  if (!needsAction) return { stopped: 0, downscaled: 0, warned: 0 };

  const elapsedMs = now.getTime() - demotedMs;
  if (elapsedMs < GRACE_MS) {
    if (!sub.downgradeGraceNotifiedAt) {
      sub.downgradeGraceNotifiedAt = now;
      await sub.save().catch(() => {});
      await NotificationService.notifyUser(String(sub.userId), {
        type: 'system_alert',
        title: 'Free tier limit notice (24h grace)',
        message: `Your plan moved to Free (${maxActive} deployment, ${caps.maxMemoryMb}MB RAM). Excess apps or Pro resources will be scaled down in 24 hours.`,
        link: '/billing',
        priority: 'high',
      }).catch(() => {});
      return { stopped: 0, downscaled: 0, warned: 1 };
    }
    return { stopped: 0, downscaled: 0, warned: 0 };
  }

  // Grace period elapsed — enforce immediately.
  const sorted = [...deployments].sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));
  let stopped = 0;
  let downscaled = 0;

  for (let i = 0; i < sorted.length; i += 1) {
    const dep = sorted[i];
    if (i >= maxActive) {
      await depService.stopDeployment(dep.subdomain).catch(() => {});
      dep.status = 'stopped';
      dep.containerId = null;
      if (dep.scaling) dep.scaling.current = 0;
      dep.errorMessage = 'Stopped after 1-day Free tier grace period.';
      await dep.save().catch(() => {});
      emitDeploymentUpdate(String(sub.userId), {
        deploymentId: dep._id,
        deployment: { _id: dep._id, status: 'stopped', errorMessage: dep.errorMessage },
      });
      await NotificationService.notifyUser(String(sub.userId), {
        type: 'system_alert',
        title: `Deployment stopped: ${dep.subdomain}`,
        message: `${dep.subdomain}.buildrshq.dev was stopped after the 24-hour Free tier grace period.`,
        link: '/deploy',
        priority: 'high',
      }).catch(() => {});
      stopped += 1;
      continue;
    }

    if (exceedsCaps(dep, caps)) {
      const nextResources = deployConfig.resolveResources(undefined, dep.resources, caps);
      const nextScaling = { min: 1, max: caps.maxReplicas || 1, desired: 1, current: 1 };
      dep.resources = nextResources;
      dep.scaling = nextScaling;
      dep.customDomains = [];
      await dep.save().catch(() => {});

      if (dep.currentImage) {
        const plain = typeof dep.toObject === 'function' ? dep.toObject() : dep;
        await depService.deployExistingImage(deployConfig.releaseSpecFor(plain)).catch((err) => {
          console.error(`[tier-reaper] downscale release failed for ${dep.subdomain}:`, err.message);
        });
      }
      emitDeploymentUpdate(String(sub.userId), {
        deploymentId: dep._id,
        deployment: { _id: dep._id, status: dep.status },
      });
      downscaled += 1;
    }
  }

  return { stopped, downscaled, warned: 0 };
}

async function reconcileDowngradedDeployments({ now = new Date() } = {}) {
  if (Deployment.db?.readyState !== 1) return { stopped: 0, downscaled: 0, warned: 0 };
  const activeDeps = await Deployment.find({ status: { $in: ACTIVE_STATUSES } });
  if (!activeDeps.length) return { stopped: 0, downscaled: 0, warned: 0 };

  const byScope = new Map();
  for (const dep of activeDeps) {
    const wsId = dep.workspaceId ? String(dep.workspaceId) : '';
    const uid = dep.userId ? String(dep.userId) : '';
    const key = wsId ? `team:${wsId}:${uid}` : `user:${uid}`;
    if (!uid && !wsId) continue;
    if (!byScope.has(key)) byScope.set(key, { wsId, uid, deps: [] });
    byScope.get(key).deps.push(dep);
  }

  let totalStopped = 0;
  let totalDownscaled = 0;
  let totalWarned = 0;

  for (const { wsId, uid, deps } of byScope.values()) {
    let sub = wsId
      ? await Subscription.findOne({ company: wsId, type: 'team' }).catch(() => null)
      : null;
    if (!sub && uid) {
      sub = await Subscription.findOne({ userId: uid, type: 'personal' });
    }
    if (!sub || sub.tier !== 'developer') continue;
    const res = await reconcileUserDeployments(sub, deps, now);
    totalStopped += res.stopped;
    totalDownscaled += res.downscaled;
    totalWarned += res.warned;
  }

  return { stopped: totalStopped, downscaled: totalDownscaled, warned: totalWarned };
}

module.exports = {
  GRACE_MS,
  ACTIVE_STATUSES,
  exceedsCaps,
  reconcileUserDeployments,
  reconcileDowngradedDeployments,
};
