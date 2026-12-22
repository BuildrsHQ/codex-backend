const Company = require('../models/Company');
const CodeFile = require('../models/CodeFile');
const Deployment = require('../models/Deployment');
const LocalProject = require('../models/LocalProject');
const LocalTask = require('../models/LocalTask');
const TeamProject = require('../models/TeamProject');
const TeamTask = require('../models/TeamTask');
const depService = require('./deploymentService');
const { withSlot } = require('./deployQueue');
const { toEnvObject } = require('./deployEnv');
const deployConfig = require('./deployConfig');
const { validateDeployFiles, backfillFileContent, repoRefFromProject, limits: deployLimits } = require('./deployContent');
const { notifyDeploymentEvent } = require('./notificationTriggers');
const { emitDeploymentUpdate } = require('./realtimeBus');

function normalizeProjectId(value) {
  if (!value) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  return raw.startsWith('local:') ? raw.slice(6) : raw;
}

function resetSelfHealState(deployment) {
  deployment.selfHeal = {
    status: null,
    attempts: 0,
    outageRetries: 0,
    lastAttemptAt: null,
    nextAttemptAt: null,
    completedAt: null,
    agentExecutionId: null,
    summary: null,
    progress: null,
    lastError: null,
    recoveredAt: null,
    requiredEnv: [],
    attemptHistory: [],
  };
}

function scheduleSelfHeal(deploymentId) {
  if (!deploymentId) return;
  try {
    const selfHeal = require('./deploymentSelfHeal');
    Promise.resolve(selfHeal.schedule(deploymentId)).catch((error) => {
      console.error('[agent-auto-deploy] could not schedule self-heal:', error.message);
    });
  } catch (error) {
    console.error('[agent-auto-deploy] could not load self-heal worker:', error.message);
  }
}

/**
 * Redeploy an existing deployment row from the project's current CodeFiles.
 *
 * Shared by approved-change auto-deploy and the background self-heal worker.
 * The caller owns the deployment document; this function only mutates and
 * saves it (plus the container on the deploy host).
 */
async function redeployDeploymentInternal({
  deployment,
  userId,
  workspaceId = null,
  projectId = null,
  reason = null,
  preserveSelfHeal = false,
  scheduleOnFailure = true,
  fallbackFault = null,
  fallbackStage = null,
} = {}) {
  if (!deployment) throw new Error('A deployment is required to redeploy.');

  const resolvedProjectId = normalizeProjectId(
    projectId
    || deployment.projectKey
    || (deployment.projectId ? String(deployment.projectId) : null)
  );
  const resolvedWorkspaceFilter = workspaceId || deployment.workspaceId || null;
  if (!resolvedProjectId && !resolvedWorkspaceFilter) {
    throw new Error('The deployment is not linked to a project or workspace.');
  }

  const subdomain = deployment.subdomain;
  let buildLogs = '';
  let rtLogBuffer = '';
  let rtLogTimer = null;
  // Once the terminal state is being written, late step callbacks must not
  // persist over it.
  let finished = false;
  const emitUpdate = (payload) => emitDeploymentUpdate(userId, { deploymentId: deployment._id, ...payload });
  const flushRtLogs = () => {
    rtLogTimer = null;
    if (!rtLogBuffer) return;
    const chunk = rtLogBuffer;
    rtLogBuffer = '';
    emitUpdate({ logChunk: chunk });
  };
  const emitState = () => emitUpdate({
    deployment: {
      _id: deployment._id,
      status: deployment.status,
      steps: (deployment.steps || []).map((step) => ({ ...step })),
      deployedUrl: deployment.deployedUrl || null,
      errorMessage: deployment.errorMessage || null,
      fault: deployment.fault || null,
      failureStage: deployment.failureStage || null,
    },
  });
  const steps = ['prepare', 'build', 'deploy', 'verify'].map((name) => ({ name, status: 'pending' }));
  const hooks = {
    onLog(chunk) {
      const text = String(chunk || '');
      buildLogs += text;
      if (buildLogs.length > 1200000) buildLogs = buildLogs.slice(-900000);
      rtLogBuffer += text;
      if (!rtLogTimer) rtLogTimer = setTimeout(flushRtLogs, 120);
    },
    onStep({ name, status, detail }) {
      if (finished) return;
      let step = steps.find((item) => item.name === name);
      if (!step) {
        step = { name, status: 'pending' };
        steps.push(step);
      }
      step.status = status;
      if (detail) step.detail = detail;
      if (status === 'running') step.startedAt = new Date();
      if (status === 'done' || status === 'failed') step.finishedAt = new Date();
      if (name === 'deploy' && status === 'running') deployment.status = 'deploying';
      deployment.steps = steps;
      // A deployment document cannot be save()d concurrently: Mongoose throws
      // "Can't save() the same doc multiple times in parallel" and the step
      // timeline is lost. Write progress with an atomic update scoped to
      // non-terminal rows instead, so it never races the final save either.
      try {
        if (typeof Deployment.updateOne === 'function') {
          Deployment.updateOne(
            { _id: deployment._id, status: { $nin: ['success', 'failed', 'stopped'] } },
            { $set: { status: deployment.status, steps } }
          ).catch((error) => {
            console.error('[agent-auto-deploy] could not persist deployment progress:', error.message);
          });
        }
      } catch (error) {
        console.error('[agent-auto-deploy] could not persist deployment progress:', error.message);
      }
      emitState();
    },
  };

  console.log(`[agent-auto-deploy] starting redeploy for ${subdomain} (project=${resolvedProjectId || 'none'}, workspace=${resolvedWorkspaceFilter || 'none'})`);
  if (!preserveSelfHeal) resetSelfHealState(deployment);
  deployment.status = 'building';
  deployment.errorMessage = null;
  deployment.fault = null;
  deployment.failureStage = null;
  deployment.buildLogs = '';
  deployment.steps = steps;
  deployment.expiresAt = null;
  await deployment.save();
  emitState();
  notifyDeploymentEvent({
    type: 'deployment_started',
    deployment: { _id: deployment._id, environment: subdomain, company: workspaceId },
    userId,
    detail: reason || `Redeploying ${subdomain}.buildrshq.dev.`,
  });

  try {
    let files = resolvedProjectId
      ? await CodeFile.find({ project: resolvedProjectId })
        .select('name path content language encoding contentOmitted size')
        .lean()
      : [];
    if (!files.length && resolvedWorkspaceFilter) {
      files = await CodeFile.find({ company: resolvedWorkspaceFilter })
        .select('name path content language encoding contentOmitted size')
        .lean();
    }
    if (!files.length) throw new Error('The approved project has no files to deploy.');

    const normalizedFiles = files.map((file) => ({
      name: file.name,
      path: file.path || '/',
      content: typeof file.content === 'string' ? file.content : '',
      language: file.language || 'plaintext',
      encoding: file.encoding === 'base64' ? 'base64' : undefined,
      contentOmitted: file.contentOmitted === true ? true : undefined,
      size: Number.isFinite(file.size) ? file.size : undefined,
    }));
    validateDeployFiles(normalizedFiles);
    // The deployment row remembers the repository (owner/name) it came from;
    // use it to resolve files whose bytes live in GitHub rather than MongoDB.
    // Older deployments may not have repoFullName, so fall back to the
    // project's GitHub source.
    let repo = repoRefFromProject({
      repoFullName: deployment.repoFullName,
      defaultBranch: deployment.branch,
    });
    if (!repo) {
      const project = await LocalProject.findById(resolvedProjectId)
        .select('githubRepoName defaultBranch')
        .lean()
        || await TeamProject.findById(resolvedProjectId)
          .select('githubRepoName defaultBranch')
          .lean();
      repo = repoRefFromProject(project);
    }
    await backfillFileContent({
      userId,
      projectId: resolvedProjectId,
      workspaceId,
      source: repo ? 'github' : 'project',
      repo,
      files: normalizedFiles,
      deadline: Date.now() + deployLimits().backfillTimeoutMs,
    });
    validateDeployFiles(normalizedFiles);
    const detected = depService.detectRuntime(normalizedFiles);
    // Persist what we are about to build before the build runs, so a failed
    // redeploy still tells the next self-heal attempt which runtime was used
    // (the agent may have added or changed a Dockerfile since the last run).
    deployment.runtime = detected.runtime;
    const stored = typeof deployment.toObject === 'function' ? deployment.toObject() : deployment;
    const result = await depService.deployProject(subdomain, normalizedFiles, {
      ...hooks,
      // `redeployDeployment` already holds `lock:<subdomain>` via `withSlot`.
      lockHeld: true,
      // Stored entries are decrypted here and injected into `docker run`.
      env: toEnvObject(deployment.env || []),
      // Same resources, domains, hooks, strategy and scaling as the last deploy.
      config: deployConfig.configFromDeployment(stored),
      previousImage: deployment.currentImage || null,
    });
    if (result.imageTag) {
      if (deployment.currentImage && deployment.currentImage !== result.imageTag) {
        deployment.previousImage = deployment.currentImage;
      }
      deployment.currentImage = result.imageTag;
      deployment.releases = [
        ...(deployment.releases || []),
        {
          imageTag: result.imageTag,
          source: 'auto-deploy',
          branch: deployment.branch || null,
          commit: deployment.commit || null,
          note: reason || 'Auto-deploy from merge',
          createdAt: new Date(),
        },
      ].slice(-20);
    }
    if (result.exposePort) deployment.exposePort = result.exposePort;
    if (deployment.scaling) deployment.scaling.current = result.replicas || 1;
    deployment.containerId = result.containerId || null;
    deployment.deployedUrl = result.url || `https://${subdomain}.buildrshq.dev`;
    deployment.httpUrl = `http://${subdomain}.buildrshq.dev`;
    deployment.status = 'success';
    deployment.errorMessage = null;
    deployment.fault = null;
    deployment.failureStage = null;
    deployment.expiresAt = null;
    deployment.steps = steps;
    deployment.buildLogs = depService.capLogTail(buildLogs);
    deployment.runtimeLogs = String(result.runtimeLogs || '').slice(-200000);
    finished = true;
    await deployment.save();
    if (rtLogTimer) { clearTimeout(rtLogTimer); rtLogTimer = null; }
    rtLogBuffer = '';
    emitUpdate({
      deployment: {
        _id: deployment._id,
        status: 'success',
        steps: steps.map((step) => ({ ...step })),
        deployedUrl: deployment.deployedUrl,
        httpUrl: deployment.httpUrl,
        errorMessage: null,
        fault: null,
        failureStage: null,
      },
      buildLogs: deployment.buildLogs,
      runtimeLogs: deployment.runtimeLogs,
    });
    notifyDeploymentEvent({
      type: 'deployment_succeeded',
      deployment: { _id: deployment._id, environment: subdomain, company: workspaceId },
      userId,
      detail: `${subdomain}.buildrshq.dev is live.`,
    });
    return { success: true, deployment };
  } catch (error) {
    finished = true;
    deployment.status = 'failed';
    deployment.errorMessage = String(error.message || 'Redeployment failed').slice(0, 1000);
    deployment.fault = error.fault || fallbackFault || 'platform';
    deployment.failureStage = error.stage || fallbackStage || 'platform';
    deployment.steps = steps;
    deployment.buildLogs = depService.capLogTail(`${buildLogs}\n--- REDEPLOYMENT FAILED ---\n${deployment.errorMessage}\n`);
    // The crash output is what the repair agent needs on the next attempt.
    if (error.runtimeLogs) deployment.runtimeLogs = String(error.runtimeLogs).slice(-200000);
    deployment.expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    await deployment.save();
    if (rtLogTimer) { clearTimeout(rtLogTimer); rtLogTimer = null; }
    rtLogBuffer = '';
    emitUpdate({
      deployment: {
        _id: deployment._id,
        status: 'failed',
        steps: steps.map((step) => ({ ...step })),
        deployedUrl: null,
        errorMessage: deployment.errorMessage,
        fault: deployment.fault,
        failureStage: deployment.failureStage,
      },
      buildLogs: deployment.buildLogs,
      runtimeLogs: deployment.runtimeLogs,
    });
    const selfHealMod = (() => {
      try { return require('./deploymentSelfHeal'); } catch { return null; }
    })();
    const rootCause = typeof selfHealMod?.summarizeRootCause === 'function'
      ? selfHealMod.summarizeRootCause(deployment, 180)
      : '';
    const failNotice = rootCause
      ? `${subdomain}.buildrshq.dev failed (${deployment.failureStage || 'build'}): ${rootCause}${scheduleOnFailure ? ' AI auto-heal queued.' : ''}`
      : `${deployment.errorMessage}${scheduleOnFailure ? ' AI auto-heal queued.' : ''}`;
    notifyDeploymentEvent({
      type: 'deployment_failed',
      deployment: { _id: deployment._id, environment: subdomain, company: workspaceId },
      userId,
      detail: failNotice,
    });
    if (scheduleOnFailure) scheduleSelfHeal(deployment._id);
    throw error;
  }
}

// Serialize redeploys per deployment across every API instance. The self-heal
// worker, an approved agent merge, and a manual redeploy can otherwise race on
// the same document/container. The lease exceeds the deploy timeout so a live
// redeploy is never stolen mid-build; a crashed holder frees it on expiry.
function redeployLockName(subdomain) {
  // Same slot as the manual deploy path (deploymentService): a self-heal
  // redeploy and a manual deploy of the same subdomain must not run together.
  return `lock:${String(subdomain || '').toLowerCase().replace(/[^a-z0-9-]/g, '-')}`;
}

async function redeployDeployment(args = {}) {
  const { deployment } = args;
  if (!deployment) throw new Error('A deployment is required to redeploy.');
  const leaseMs = Math.max(
    10 * 60 * 1000,
    (parseInt(process.env.DEPLOY_TIMEOUT_MS, 10) || 900000) + 5 * 60 * 1000
  );
  return withSlot(
    redeployLockName(deployment.subdomain),
    { max: 1, leaseMs, queue: true, waitMs: 120000 },
    () => redeployDeploymentInternal(args)
  );
}

async function resolveDeployContextForMerge({ execution, workspaceId, userId = null }) {
  const meta = execution?.metadata;
  const metaProjectId = meta?.get ? (meta.get('projectId') || meta.get('projectKey')) : (meta?.projectId || meta?.projectKey);
  let projectId = normalizeProjectId(execution?.projectId || metaProjectId);
  if (!projectId && execution?.taskId) {
    const lt = await LocalTask.findById(execution.taskId).select('projectId').lean().catch(() => null);
    const tt = !lt ? await TeamTask.findById(execution.taskId).select('project').lean().catch(() => null) : null;
    projectId = normalizeProjectId(lt?.projectId || tt?.project);
  }
  const metaWorkspaceId = meta?.get ? meta.get('workspaceId') : meta?.workspaceId;
  const fallbackWorkspaceId = workspaceId || metaWorkspaceId || null;
  if (!projectId && !fallbackWorkspaceId) {
    return { skipped: true, reason: 'Execution is not linked to a project or workspace.' };
  }

  const project = projectId
    ? ((await LocalProject.findById(projectId).select('name workspaceId githubRepoName').lean().catch(() => null))
      || (await TeamProject.findById(projectId).select('name company githubRepoName').lean().catch(() => null)))
    : null;
  const resolvedWorkspaceId = fallbackWorkspaceId || project?.workspaceId || project?.company || null;
  if (resolvedWorkspaceId) {
    const company = await Company.findById(resolvedWorkspaceId).select('settings.autoDeployOnMerge').lean().catch(() => null);
    if (company?.settings?.autoDeployOnMerge === false) {
      return { skipped: true, reason: 'Auto-deploy on agent merge is disabled for this workspace.' };
    }
  }

  const repoRef = repoRefFromProject(project);
  const repoFullName = repoRef?.fullName || project?.githubRepoName || null;
  const isObjectId = projectId ? /^[0-9a-fA-F]{24}$/.test(projectId) : false;
  const orFilters = [
    ...(projectId ? [{ projectKey: { $in: [projectId, `local:${projectId}`] } }] : []),
    ...(isObjectId ? [{ projectId }] : []),
    ...(repoFullName ? [{ repoFullName }] : []),
  ];
  const activeStatuses = ['success', 'live', 'deployed', 'active', 'running', 'building', 'deploying', 'queued', 'failed'];
  let deployment = orFilters.length
    ? await Deployment.findOne({
      $or: orFilters,
      status: { $in: activeStatuses },
    }).sort({ updatedAt: -1 })
    : null;

  if (!deployment && resolvedWorkspaceId) {
    deployment = await Deployment.findOne({
      workspaceId: String(resolvedWorkspaceId),
      status: { $in: activeStatuses },
    }).sort({ updatedAt: -1 });
  }

  if (!deployment && project?.name && (userId || execution?.userId)) {
    const slug = String(project.name).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
    if (slug) {
      deployment = await Deployment.findOne({
        userId: userId || execution.userId,
        subdomain: slug,
        status: { $in: activeStatuses },
      }).sort({ updatedAt: -1 });
    }
  }

  if (!deployment) return { skipped: true, reason: 'No active or failed deployment exists for this project.' };

  return { skipped: false, deployment, resolvedWorkspaceId, projectId };
}

async function redeployApprovedProject({ execution, userId, workspaceId, deployment: preloadedDeployment = null }) {
  let deployment = preloadedDeployment;
  let resolvedWorkspaceId = workspaceId || null;
  let projectId = normalizeProjectId(execution?.projectId);

  if (!deployment) {
    const resolved = await resolveDeployContextForMerge({ execution, workspaceId, userId });
    if (resolved.skipped) return resolved;
    deployment = resolved.deployment;
    resolvedWorkspaceId = resolved.resolvedWorkspaceId;
    projectId = resolved.projectId;
  }

  return redeployDeployment({
    deployment,
    userId,
    workspaceId: resolvedWorkspaceId,
    projectId: normalizeProjectId(projectId || deployment.projectKey || (deployment.projectId ? String(deployment.projectId) : null)),
    reason: `Automatic deployment started from merge (${deployment.subdomain}.buildrshq.dev).`,
  });
}

module.exports = {
  redeployLockName,
  resolveDeployContextForMerge,
  redeployApprovedProject,
  redeployDeployment,
  resetSelfHealState,
};
