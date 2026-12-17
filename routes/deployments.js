/**
 * Deployments API Routes
 * Spins up real Docker containers on the Hetzner VPS via SSH.
 */

const express = require('express');
const router = express.Router();
const { randomUUID } = require('crypto');
const Deployment = require('../models/Deployment');
const TeamProject = require('../models/TeamProject');
const LocalProject = require('../models/LocalProject');
const CodeFile = require('../models/CodeFile');
const { authenticateToken } = require('../middleware/auth');
const { resolveWorkspaceScope } = require('../utils/workspaceIdentity');
const { enforceDeploymentLimit } = require('../middleware/tierEnforcement');
const { tierDeployCaps, limitFor } = require('../utils/tierLimits');
const depService = require('../utils/deploymentService');
const { normalizeEnv, toEnvObject, redact } = require('../utils/deployEnv');
const { redeployDeployment, resetSelfHealState } = require('../utils/agentAutoDeploy');
const { buildDeployClaimFilter } = require('../utils/deployClaim');
const deployAssets = require('../utils/deployAssets');
const { validateDeployFiles, backfillFileContent, mergeProjectFiles, repoRefFromProject, limits: deployLimits } = require('../utils/deployContent');
const { emitDeploymentUpdate } = require('../utils/realtimeBus');
const { normalizeDeployContext } = require('../utils/deployContext');
const { addAuditLog } = require('../utils/auditLogService');
const { notifyDeploymentEvent } = require('../utils/notificationTriggers');
const { publicDeployFailure } = require('../utils/deployFailure');
const deployConfig = require('../utils/deployConfig');
const deploymentSelfHeal = require('../utils/deploymentSelfHeal');

const RELEASES_KEPT = Math.max(1, parseInt(process.env.DEPLOY_KEEP_RELEASES, 10) || 5);
const RELEASE_HISTORY_MAX = 20;

// Keep in sync with DEPLOY_TIMEOUT_MS in utils/deploymentService.js — that is
// the SSH-side command timeout (the docker build itself). The HTTP-side race
// adds slack so the SSH timeout (and its clearer error) fires first.
const DEPLOY_TIMEOUT = parseInt(process.env.DEPLOY_TIMEOUT_MS) || 900000;
const DEPLOY_RACE_TIMEOUT = DEPLOY_TIMEOUT + 300000;
// A deployment still in a non-terminal state after this long lost its async
// callback (server restart) — sweep it to failed. Must exceed
// DEPLOY_RACE_TIMEOUT so an in-flight build is never marked stale.
const STALE_DEPLOY_MS = DEPLOY_TIMEOUT + 600000;

// The Render-style pipeline steps shown in the deploy log viewer.
const INITIAL_STEPS = () => ([
    { name: 'prepare', status: 'pending' },
    { name: 'build', status: 'pending' },
    { name: 'deploy', status: 'pending' },
    { name: 'verify', status: 'pending' },
]);

// Attribute a failure raised BEFORE the pipeline started (backfill,
// re-validation, runtime detection).
function classifyPreDeployError(err) {
    const msg = String(err.message || '');
    if (/limit|Invalid file path|no deployable/i.test(msg)) return { fault: 'user', failureStage: 'validation' };
    if (/github|integration|repository|token|backfill/i.test(msg)) return { fault: 'user', failureStage: 'prepare' };
    return { fault: 'platform', failureStage: 'prepare' };
}

// Request-level deploy settings, merged over the stored deployment's values so
// a redeploy that omits them keeps what was configured before.
function resolveRequestConfig(body = {}, existing = null, caps = null) {
    const current = existing ? deployConfig.configFromDeployment(existing) : null;
    return {
        resources: deployConfig.resolveResources(body.resources, current && current.resources, caps),
        scaling: deployConfig.resolveScaling(body.scaling, current && current.scaling, caps),
        customDomains: deployConfig.resolveCustomDomains(body.customDomains, current && current.customDomains, caps),
        hooks: deployConfig.resolveHooks(body.hooks, current && current.hooks),
        strategy: deployConfig.resolveStrategy(body.strategy, current && current.strategy),
    };
}

function configFields(config) {
    return {
        resources: config.resources,
        scaling: config.scaling,
        customDomains: config.customDomains,
        hooks: config.hooks,
        strategy: config.strategy,
    };
}

// A custom domain can be bound to one deployment only: two routers claiming
// the same host would make Traefik pick one arbitrarily.
async function assertDomainsAvailable(domains, exceptId) {
    if (!domains.length) return;
    const taken = await Deployment.findOne({
        customDomains: { $in: domains },
        ...(exceptId ? { _id: { $ne: exceptId } } : {}),
    }).select('customDomains').lean();
    if (taken) {
        const clash = domains.find(d => (taken.customDomains || []).includes(d));
        throw Object.assign(new Error(`${clash} is already connected to another deployment.`), { status: 409 });
    }
}

// Release history is ordered oldest to newest; the live image is always the
// last entry pushed by a successful operation.
function keepTagsFor(doc) {
    const recent = (doc.releases || []).slice(-RELEASES_KEPT).map(r => r.imageTag);
    return [doc.currentImage, ...recent].filter(Boolean);
}

const OPERATION_STEPS = () => ([
    { name: 'deploy', status: 'pending' },
    { name: 'verify', status: 'pending' },
]);

// Shared lifecycle for release operations on a stored deployment (rollback,
// promotion, custom-domain change). The deployment is claimed first, so a
// deploy or another operation cannot run at the same time. The work runs in
// the background with the same realtime updates as a deploy. If the failure
// happened before the swap, the previous version is still serving, and the
// deployment is recorded as live with an explanation rather than as failed.
async function startReleaseOperation(req, res, deployment, {
    label,
    claimPatch = {},
    revertPatch = {},
    work,
    releaseSource = null,
    releaseNote = null,
    releaseBranch = null,
    releaseCommit = null,
    notifySuccess = null,
}) {
    const priorImage = deployment.currentImage || null;
    const buildRunId = randomUUID();
    const claimed = await Deployment.findOneAndUpdate(
        buildDeployClaimFilter({ id: deployment._id, userId: req.userId }),
        {
            $set: {
                ...claimPatch,
                status: 'deploying',
                buildRunId,
                errorMessage: null,
                steps: OPERATION_STEPS(),
            },
        },
        { returnDocument: 'after' }
    );
    if (!claimed) {
        return res.status(409).json({ error: 'A deployment for this app is already running.' });
    }

    const deployId = deployment._id;
    const filter = { _id: deployId, userId: req.userId, buildRunId };
    const emitUpdate = payload => emitDeploymentUpdate(req.userId, { deploymentId: deployId, ...payload });
    const steps = OPERATION_STEPS();
    const finishSteps = () => steps.map(step => ({
        ...step,
        status: step.status === 'running' ? 'failed' : step.status,
    }));
    let log = '';

    res.status(202).json({
        success: true,
        deployment: { _id: deployId, status: 'deploying', steps: steps.map(s => ({ ...s })) },
    });

    const onStep = ({ name, status, detail }) => {
        const step = steps.find(s => s.name === name);
        if (step) {
            step.status = status;
            if (status === 'running') step.startedAt = new Date();
            if (status === 'done' || status === 'failed') step.finishedAt = new Date();
            if (detail) step.detail = detail;
        }
        Deployment.updateOne(filter, { $set: { steps } }).catch(() => {});
        emitUpdate({ deployment: { _id: deployId, status: 'deploying', steps: steps.map(s => ({ ...s })) } });
    };
    const onLog = chunk => {
        log += chunk;
        if (log.length > 1200000) log = `${log.slice(0, 150000)}\n... [earlier output omitted] ...\n${log.slice(-900000)}`;
        emitUpdate({ logChunk: String(chunk) });
    };

    setImmediate(async () => {
        try {
            const result = await work({ onStep, onLog });
            const existingReleases = Array.isArray(deployment.releases) ? deployment.releases : [];
            const alreadyTracked = releaseSource === 'rollback'
                && existingReleases.some(r => r && r.imageTag === result.imageTag);
            if (releaseSource && !alreadyTracked) {
                await Deployment.updateOne(filter, { $pull: { releases: { imageTag: result.imageTag } } });
            }
            const nextPreviousImage = (priorImage && result.imageTag && priorImage !== result.imageTag)
                ? priorImage
                : (deployment.previousImage || null);
            const completed = await Deployment.findOneAndUpdate(
                filter,
                {
                    $set: {
                        status: 'success',
                        containerId: result.containerId,
                        deployedUrl: result.url,
                        currentImage: result.imageTag,
                        previousImage: nextPreviousImage,
                        exposePort: claimPatch.exposePort || deployment.exposePort || 80,
                        errorMessage: null,
                        fault: null,
                        failureStage: null,
                        steps: steps.map(s => ({ ...s, status: 'done' })),
                        buildLogs: depService.capLogTail(log),
                        runtimeLogs: String(result.runtimeLogs || '').slice(-200000),
                        'scaling.current': result.replicas || 1,
                        'scaling.lastError': null,
                    },
                    ...(releaseSource && !alreadyTracked ? {
                        $push: {
                            releases: {
                                $each: [{
                                    imageTag: result.imageTag,
                                    source: releaseSource,
                                    branch: releaseBranch ?? deployment.branch ?? null,
                                    commit: releaseCommit ?? null,
                                    note: releaseNote || (releaseSource === 'promotion' ? 'Promoted release' : 'Release update'),
                                    createdAt: new Date(),
                                }],
                                $slice: -RELEASE_HISTORY_MAX,
                            },
                        },
                    } : {}),
                    $unset: { buildRunId: 1 },
                },
                { returnDocument: 'after' }
            );
            if (!completed) return;
            emitUpdate({
                deployment: {
                    _id: deployId,
                    status: 'success',
                    steps: steps.map(s => ({ ...s, status: 'done' })),
                    deployedUrl: result.url,
                    errorMessage: null,
                    fault: null,
                    failureStage: null,
                },
                buildLogs: depService.capLogTail(log),
            });
            if (notifySuccess) {
                notifyDeploymentEvent({
                    type: 'deployment_succeeded',
                    deployment: { _id: deployId, environment: deployment.subdomain, company: deployment.workspaceId || null },
                    userId: req.userId,
                    detail: notifySuccess(result),
                });
            }
            try { await depService.cleanupOldImages(deployment.subdomain, keepTagsFor(completed)); } catch (_) {}
        } catch (err) {
            const stage = err.stage || 'platform';
            const fault = err.fault || 'platform';
            const previousStillServing = stage === 'start' || stage === 'hook' || stage === 'validation';
            const detail = publicDeployFailure({ fault, stage });
            const errorMessage = previousStillServing
                ? `${label} did not complete. The previous version is still serving traffic. ${detail}`
                : `${label} failed. ${detail}`;
            console.error(`[deploy] ${label.toLowerCase()} for ${deployment.subdomain} failed:`, err.message);
            const failed = await Deployment.findOneAndUpdate(
                filter,
                {
                    $set: {
                        ...revertPatch,
                        status: previousStillServing ? 'success' : 'failed',
                        errorMessage,
                        fault: previousStillServing ? null : fault,
                        failureStage: previousStillServing ? null : stage,
                        steps: finishSteps(),
                        buildLogs: depService.capLogTail(`${log}\n--- ${label.toUpperCase()} FAILED ---\n${errorMessage}\n`),
                    },
                    $unset: { buildRunId: 1 },
                },
                { returnDocument: 'after' }
            );
            if (!failed) return;
            emitUpdate({
                deployment: {
                    _id: deployId,
                    status: failed.status,
                    steps: finishSteps(),
                    errorMessage,
                    fault: failed.fault,
                    failureStage: failed.failureStage,
                },
            });
        }
    });
}

// List deployments for the logged-in user
router.get('/', authenticateToken, async (req, res) => {
    try {
        // Auto-fail stale deployments stuck in a non-terminal state (e.g.
        // the async deploy lost its callback on a server restart). The
        // threshold sits comfortably above the deploy race timeout so an
        // in-flight build is never swept.
        const staleThreshold = new Date(Date.now() - STALE_DEPLOY_MS);
        await Deployment.updateMany(
            {
                userId: req.userId,
                status: { $in: ['pending', 'building', 'deploying'] },
                updatedAt: { $lt: staleThreshold }
            },
            {
                $set: {
                    status: 'failed',
                    errorMessage: 'Deployment timed out. Please try again.',
                    fault: 'platform',
                    failureStage: 'platform',
                    selfHeal: {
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
                        requiredEnv: [],
                    },
                    expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
                },
                $unset: { buildRunId: 1 }
            }
        );

        // List view never needs the log payloads — they can be hundreds of KB.
        const deployments = await Deployment.find({ userId: req.userId })
            .select('-buildLogs -runtimeLogs -env')
            .sort({ createdAt: -1 })
            .populate('projectId', 'name')
            .lean();

        res.json({ success: true, deployments });
    } catch (error) {
        console.error('List deployments error:', error);
        res.status(500).json({ error: 'Failed to fetch deployments' });
    }
});

// Deployment detail — polled by the log viewer while a deploy is in flight
// (build log, runtime log, step timeline, fault attribution).
router.get('/:id', authenticateToken, async (req, res) => {
    try {
        const { id } = req.params;
        if (!/^[0-9a-fA-F]{24}$/.test(id)) {
            return res.status(400).json({ error: 'Invalid deployment id' });
        }
        const deployment = await Deployment.findOne({ _id: id, userId: req.userId })
            .populate('projectId', 'name')
            .lean();
        if (!deployment) {
            return res.status(404).json({ error: 'Deployment not found' });
        }
        // Never return secret env values; the UI only needs to know they're set.
        deployment.env = redact(deployment.env || []);
        if (deployment.status === 'failed') {
            deployment.failureDigest = deploymentSelfHeal.buildErrorDigest(deployment, 1000);
        }
        res.json({ success: true, deployment });
    } catch (error) {
        console.error('Get deployment error:', error);
        res.status(500).json({ error: 'Failed to fetch deployment' });
    }
});

// Create a new deployment (spins up a real Docker container)
// Each create provisions real infrastructure on the shared VPS, so it is
// quota-limited per tier. Applied here rather than as a router-level mount so
// hitting the cap blocks provisioning but still allows listing/inspecting/
// deleting existing deployments.
router.post('/', authenticateToken, enforceDeploymentLimit(), async (req, res) => {
    try {
        const { projectId, subdomain, companyId, source, repo, files: directFiles, env: directEnv } = req.body;

        if (!subdomain) {
            return res.status(400).json({ error: 'subdomain is required' });
        }

        // companyId is client-supplied and is used to select CodeFile rows.
        // Never let it name a workspace the caller does not belong to. This
        // accepts both Company workspaces and the caller's own personal
        // workspace (a Subscription whose _id is what projects/files store).
        //
        // When a project is selected the client derives companyId from the
        // project's stored workspace, so that value is validated after the
        // project ownership check (and may fall back to personal if stale).
        let workspaceScope = null;
        if (companyId && !projectId) {
            workspaceScope = await resolveWorkspaceScope(companyId, req.userId);
            if (!workspaceScope.ok) {
                return res.status(403).json({ error: 'Access denied' });
            }
        }

        // Fail fast with a clear message if the deployment backend isn't configured
        if (!process.env.DEPLOY_SSH_HOST || (!process.env.DEPLOY_SSH_KEY && !process.env.DEPLOY_SSH_KEY_FILE)) {
            return res.status(503).json({
                error: 'Deployment backend is not configured. Set DEPLOY_SSH_HOST and DEPLOY_SSH_KEY (or DEPLOY_SSH_KEY_FILE) environment variables on the server.'
            });
        }

        const sanitized = subdomain.toLowerCase().replace(/[^a-z0-9-]/g, '-');
        // Strict subdomain validation: must start/end with alphanumeric, 2-63 chars, no consecutive hyphens
        if (!/^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/.test(sanitized)) {
            return res.status(400).json({ error: 'Invalid subdomain: must be 2-63 chars, start/end with alphanumeric, no consecutive hyphens' });
        }
        // Block reserved names
        const reserved = ['www', 'api', 'admin', 'root', 'mail', 'ftp', 'localhost', 'null', 'undefined'];
        if (reserved.includes(sanitized)) {
            return res.status(400).json({ error: 'Subdomain is reserved' });
        }

        let files = Array.isArray(directFiles) && directFiles.length ? directFiles : [];
        let project = null;
        let resolvedRepo = repo || null;

        if (projectId) {
            const validId = typeof projectId === 'string' && /^[0-9a-fA-F]{24}$/.test(projectId);
            if (!validId) {
                return res.status(400).json({ error: 'Invalid projectId' });
            }

            const localProject = await LocalProject.findOne({ _id: projectId, userId: req.userId }).lean();
            const teamProject = !localProject
                ? await TeamProject.findOne({ _id: projectId, owner: req.userId }).lean()
                : null;

            if (!localProject && !teamProject) {
                return res.status(404).json({ error: 'Project not found or not owned by you' });
            }

            project = localProject || teamProject;
            const projectWorkspaceRef =
                project.workspaceId ||
                companyId ||
                project.company?.toString() ||
                null;

            // A project's stored workspace predates this request. It may name
            // the caller's personal workspace (a Subscription id), a company
            // they belong to, or a stale/legacy id. Since the project itself
            // is already proven to belong to the caller, fall back to their
            // personal scope rather than denying access to their own project.
            const projectScope = await resolveWorkspaceScope(projectWorkspaceRef, req.userId, {
                fallbackToPersonal: true,
            });
            if (!projectScope.ok) {
                return res.status(403).json({ error: 'Access denied' });
            }
            workspaceScope = projectScope;

            // A selected project deploys exactly that project's files. The
            // project is proven to belong to the caller above, so `project` is
            // the authoritative scope; scoping by workspace as well used to
            // hide files whose `company` no longer matched the project
            // (moved projects, agent/terminal writes) — including stylesheets,
            // which then deployed as empty files.
            const projectFiles = await CodeFile.find({ project: projectId }).lean();
            if (!files.length) {
                files = projectFiles;
            } else {
                // The client sends its open buffers. Fill empty/metadata-only
                // entries from stored content and append every stored file the
                // payload omitted, so a stylesheet nobody opened still ships.
                files = mergeProjectFiles(files, projectFiles);
            }

            // A project that was imported from GitHub can have files whose
            // bytes were never stored in MongoDB (large/binary assets) or that
            // the editor never loaded. Derive the repository here so backfill
            // can stream those bytes from GitHub even when the client sent
            // only a projectId (the deployment wizard / redeploy path).
            if (!resolvedRepo) {
                resolvedRepo = repoRefFromProject(project);
            }
        }

        // No workspace was named by the client or a project: scope the
        // deployment to the caller's personal workspace. This keeps files,
        // audit rows and notifications consistently owned by the user.
        if (!workspaceScope) {
            workspaceScope = await resolveWorkspaceScope(null, req.userId);
            if (!workspaceScope.ok) {
                return res.status(403).json({ error: workspaceScope.reason || 'Access denied' });
            }
        }

        const workspaceId = workspaceScope.workspaceId;

        if (files.length === 0 && !projectId && !Array.isArray(directFiles)) {
            return res.status(400).json({ error: 'No files available to deploy. Select a project, repo, or file in the explorer first.' });
        }

        if (files.length === 0 && Array.isArray(directFiles) && directFiles.length === 0) {
            return res.status(400).json({ error: 'Project has no files to deploy. Create a file in the editor first.' });
        }

        const normalizedFiles = files.map(f => ({
            name: f.name,
            path: f.path || '/',
            content: typeof f.content === 'string' ? f.content : (f.content || ''),
            language: f.language || 'plaintext',
            sha: f.sha || undefined,
            encoding: f.encoding === 'base64' ? 'base64' : undefined,
            // True when the DB/repo listing intentionally omitted the bytes.
            // Backfill treats it as pending instead of an empty file.
            contentOmitted: f.contentOmitted === true ? true : undefined,
            size: Number.isFinite(f.size) ? f.size : undefined,
            // Respect an intentional empty buffer; otherwise the server
            // backfills the real bytes from the project or repository.
            _resolved: f._resolved === true ? true : undefined,
        }));

        if (!normalizedFiles.length) {
            return res.status(400).json({ error: 'Project has no deployable files.' });
        }

        // Env-configurable caps (count, per-file, total) + path safety —
        // replaces the old hard 200-file / 1MB-per-file / strict-regex checks
        // that rejected large repos and names with spaces or unicode.
        try {
            validateDeployFiles(normalizedFiles);
        } catch (valErr) {
            return res.status(400).json({ error: valErr.message });
        }

        let deployment = await Deployment.findOne({ subdomain: sanitized });
        if (deployment && deployment.userId.toString() !== req.userId.toString()) {
            return res.status(409).json({ error: 'Subdomain already taken by another user.' });
        }
        const previousImage = deployment ? deployment.currentImage || null : null;
        // Validate/normalise env vars. Undefined input keeps whatever the
        // deployment already has (a redeploy without touching the env form).
        console.log('[deploy] directEnv keys:', (directEnv || []).map(e => e.key));
        const envEntries = normalizeEnv(directEnv, { existing: deployment ? deployment.env : [] });
        console.log('[deploy] envEntries stored:', envEntries.map(e => e.key));
        const deployCaps = tierDeployCaps(req.subscription?.tier);
        const maxBundleMB = req.subscription?.tier ? limitFor(req.subscription.tier, 'maxStorageMB') : null;
        if (maxBundleMB && maxBundleMB > 0) {
            const totalBytes = normalizedFiles.reduce((sum, f) => sum + Buffer.byteLength(String(f?.content || ''), 'utf8'), 0);
            if (totalBytes > maxBundleMB * 1024 * 1024) {
                return res.status(403).json({
                    error: `Deployment bundle (${Math.round(totalBytes / (1024 * 1024))} MB) exceeds your plan's ${maxBundleMB} MB storage limit.`,
                    code: 'STORAGE_LIMIT_REACHED',
                });
            }
        }
        let requestConfig;
        try {
            requestConfig = resolveRequestConfig(req.body, deployment, deployCaps);
            const added = requestConfig.customDomains.filter(d => !(deployment?.customDomains || []).includes(d));
            deployConfig.assertEnvEntries(
                Object.entries(toEnvObject(envEntries)).map(([key, value]) => ({ key, value }))
            );
            if (added.length) await depService.verifyCustomDomains(added);
            await assertDomainsAvailable(requestConfig.customDomains, deployment ? deployment._id : null);
        } catch (cfgErr) {
            if (!(cfgErr instanceof deployConfig.ConfigError) && !cfgErr.status) throw cfgErr;
            return res.status(cfgErr.status || 400).json({ error: cfgErr.message });
        }
        const repoFullName = resolvedRepo
            ? (resolvedRepo.fullName || (resolvedRepo.owner && resolvedRepo.name ? `${resolvedRepo.owner}/${resolvedRepo.name}` : null))
            : null;
        const projectKey = projectId ? String(projectId) : null;
        // Branch / environment / commit + requested build settings. Omitting
        // them on a redeploy preserves the existing deployment's values.
        let deployContext;
        try {
            deployContext = normalizeDeployContext(req.body, {
                existing: deployment,
                project,
                subdomain: sanitized,
            });
        } catch (ctxErr) {
            return res.status(400).json({ error: ctxErr.message });
        }
        const buildRunId = randomUUID();
        if (deployment) {
            deployment = await Deployment.findOneAndUpdate(
                buildDeployClaimFilter({ id: deployment._id, userId: req.userId }),
                {
                    $set: {
                        userId: req.userId,
                        projectId: projectId || null,
                        projectKey,
                        repoFullName,
                        workspaceId: workspaceId ? String(workspaceId) : null,
                        ...deployContext,
                        ...configFields(requestConfig),
                        env: envEntries,
                        status: 'building',
                        buildRunId,
                        errorMessage: null,
                        deployedUrl: null,
                        containerId: null,
                        fault: null,
                        failureStage: null,
                        buildLogs: '',
                        runtimeLogs: '',
                        steps: INITIAL_STEPS(),
                        expiresAt: null,
                        // A fresh manual deploy starts a fresh self-heal budget.
                        selfHeal: {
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
                            requiredEnv: [],
                        },
                    },
                },
                { returnDocument: 'after' }
            );
            if (!deployment) {
                return res.status(409).json({ error: 'A deployment for this subdomain is already running.' });
            }
        } else {
            try {
                deployment = await Deployment.create({
                    userId: req.userId,
                    projectId: projectId || null,
                    projectKey,
                    repoFullName,
                    workspaceId: workspaceId ? String(workspaceId) : null,
                    ...deployContext,
                    ...configFields(requestConfig),
                    subdomain: sanitized,
                    env: envEntries,
                    status: 'building',
                    buildRunId,
                    steps: INITIAL_STEPS()
                });
            } catch (error) {
                if (error.code === 11000) {
                    return res.status(409).json({ error: 'A deployment for this subdomain is already starting.' });
                }
                throw error;
            }
        }

        const deployId = deployment._id;
        // Asset CDN: when enabled, phase 2 (upload+rewrite) runs inside the
        // build step before deployProject; otherwise just record the manifest.
        if (!deployAssets.isCdnEnabled()) {
            setImmediate(() => {
                deployAssets.recordAssets({ deploymentId: deployId, subdomain: sanitized, files: normalizedFiles }).catch(() => {});
            });
        }
        const activeRunFilter = {
            _id: deployId,
            userId: req.userId,
            buildRunId,
            status: { $in: ['building', 'deploying'] },
        };

        addAuditLog({
            companyId: workspaceId || null,
            actorId: req.userId,
            event: 'deployment.created',
            category: 'deployment',
            target: `${sanitized}.buildrshq.dev`,
            details: {
                projectId: projectId || null,
                deployment: deployId.toString(),
                source: source || 'local',
                branch: deployContext.branch,
                environment: deployContext.environment,
                commit: deployContext.commit,
            },
            req
        });

        // Send immediate response so client isn't blocked by docker build time
        res.status(201).json({
            success: true,
            deployment: {
                ...deployment.toObject(),
                env: redact(deployment.env || []),
                deployedUrl: null,
                httpUrl: null
            }
        });

        emitDeploymentUpdate(req.userId, {
            deploymentId: deployId,
            deployment: {
                _id: deployId,
                status: 'building',
                steps: INITIAL_STEPS(),
                deployedUrl: null,
                httpUrl: null,
            },
        });

        setImmediate(async () => {
            // ---- Observability state (Render-style log streaming) ----
            let buildLog = '';
            let logFlushTimer = null;
            let finished = false;
            let liveSteps = INITIAL_STEPS();
            let liveStatus = 'building';
            // Real-time fan-out: status/steps and log chunks go straight to the
            // user's sockets instead of waiting for the next poll.
            let rtLogBuffer = '';
            let rtLogTimer = null;

            const emitUpdate = (payload) => emitDeploymentUpdate(req.userId, { deploymentId: deployId, ...payload });
            const flushRealtimeLogs = () => {
                rtLogTimer = null;
                if (!rtLogBuffer) return;
                const chunk = rtLogBuffer;
                rtLogBuffer = '';
                emitUpdate({ logChunk: chunk });
            };
            const emitState = (extra = {}) => emitUpdate({
                deployment: {
                    _id: deployId,
                    status: liveStatus,
                    steps: liveSteps.map(s => ({ ...s })),
                    ...extra,
                },
            });

            const flushLogs = async () => {
                logFlushTimer = null;
                if (finished || !buildLog) return;
                try {
                    await Deployment.updateOne(
                        activeRunFilter,
                        { $set: { buildLogs: depService.capLogTail(buildLog) } }
                    );
                } catch (flushErr) {
                    console.warn('[deploy] build log flush failed:', flushErr.message);
                }
            };
            const persistSteps = async (extra = {}) => {
                if (finished) return;
                try {
                    await Deployment.updateOne(activeRunFilter, { $set: { steps: liveSteps, ...extra } });
                } catch (e) {
                    console.warn('[deploy] steps persist failed:', e.message);
                }
            };

            const deployHooks = {
                onLog: chunk => {
                    if (finished) return;
                    buildLog += chunk;
                    // Bound memory during long builds (keep head + recent tail).
                    if (buildLog.length > 1200000) {
                        buildLog = `${buildLog.slice(0, 150000)}\n... [earlier build output omitted] ...\n${buildLog.slice(-900000)}`;
                    }
                    if (!logFlushTimer) logFlushTimer = setTimeout(flushLogs, 1200);
                    rtLogBuffer += chunk;
                    if (!rtLogTimer) rtLogTimer = setTimeout(flushRealtimeLogs, 120);
                },
                onStep: ({ name, status, detail }) => {
                    if (finished) return;
                    const step = liveSteps.find(s => s.name === name);
                    const now = new Date();
                    if (step) {
                        if (status === 'running') {
                            step.status = 'running';
                            step.startedAt = now;
                            if (detail) step.detail = detail;
                        } else if (status === 'done' || status === 'failed') {
                            step.status = status;
                            step.finishedAt = now;
                            if (detail) step.detail = detail;
                        }
                    }
                    const extra = {};
                    if (name === 'deploy' && status === 'running') extra.status = 'deploying';
                    if (extra.status) liveStatus = extra.status;
                    persistSteps(extra);
                    emitState();
                },
            };

            const persistFailure = async (depErr) => {
                finished = true;
                if (logFlushTimer) { clearTimeout(logFlushTimer); logFlushTimer = null; }
                if (rtLogTimer) { clearTimeout(rtLogTimer); rtLogTimer = null; }
                rtLogBuffer = '';
                const failedStep = liveSteps.find(s => s.status === 'running');
                // Mark every in-flight step failed (normally only the last one
                // is running; deploy completes before verify starts). Steps
                // still pending never ran — leave them pending.
                liveSteps.forEach(s => {
                    if (s.status === 'running') {
                        s.status = 'failed';
                        s.finishedAt = new Date();
                    }
                });
                const timedOut = depErr && depErr.message === 'Deployment timed out';
                // DeployError carries explicit stage/fault; timeouts are
                // attributed by whichever step was still running (a hung or
                // endless build is the user's build; a hang before/after is
                // our infrastructure); anything else unexpected is platform.
                let fault = depErr && depErr.fault;
                let failureStage = depErr && depErr.stage;
                if (!fault && timedOut) {
                    const inFlight = failedStep || liveSteps.find(s => s.status === 'running');
                    const isBuild = inFlight && inFlight.name === 'build';
                    fault = isBuild ? 'user' : 'platform';
                    failureStage = isBuild ? 'build' : (inFlight ? inFlight.name : 'platform');
                } else if (!fault) {
                    fault = 'platform';
                    failureStage = failureStage || 'platform';
                }
                if (timedOut) {
                    const mins = Math.round(DEPLOY_RACE_TIMEOUT / 60000);
                    const what = failedStep ? ` while "${failedStep.name}" was running` : '';
                    depErr = Object.assign(new Error(`Deployment timed out after ${mins} minutes${what}. ` +
                        (fault === 'user'
                            ? 'Your build or startup exceeded the time limit.'
                            : 'Our build infrastructure did not respond in time — please retry.')), { fault, stage: failureStage });
                }
                const publicErrorMessage = publicDeployFailure({
                    fault,
                    stage: failureStage,
                    timedOutMessage: timedOut ? depErr.message : null,
                });
                // Raw provider/Docker diagnostics stay in the server log; the
                // deployment and the logs modal only ever see the safe copy.
                console.error('[deploy] failure detail', {
                    deployment: deployId.toString(),
                    stage: failureStage || 'platform',
                    fault,
                    detail: depErr.message,
                });
                const logTail = buildLog
                    ? `${buildLog}\n--- DEPLOYMENT FAILED ---\n${publicErrorMessage}\n`
                    : `--- DEPLOYMENT FAILED ---\n${publicErrorMessage}\n`;
                const diagnosticSnapshot = {
                    errorMessage: depErr?.message || publicErrorMessage,
                    buildLogs: logTail,
                    runtimeLogs: depErr?.runtimeLogs || '',
                };
                const rootCause = deploymentSelfHeal.summarizeRootCause(diagnosticSnapshot, 180);
                const failureDigest = deploymentSelfHeal.buildErrorDigest(diagnosticSnapshot, 1000);
                let failedDeployment = null;
                try {
                    failedDeployment = await Deployment.findOneAndUpdate(
                        activeRunFilter,
                        {
                            $set: {
                                status: 'failed',
                                errorMessage: publicErrorMessage,
                                fault,
                                failureStage: failureStage || 'platform',
                                steps: liveSteps,
                                buildLogs: depService.capLogTail(logTail),
                                'selfHeal.lastError': rootCause || null,
                                expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
                                ...(depErr.runtimeLogs ? { runtimeLogs: String(depErr.runtimeLogs).slice(-200000) } : {}),
                            },
                            $unset: { buildRunId: 1 },
                        },
                        { returnDocument: 'after' }
                    );
                    if (!failedDeployment) {
                        await finishCancelledBuild();
                        return;
                    }
                } catch (saveErr) {
                    console.error('[deploy] failed to persist failure state:', saveErr.message);
                }
                const stageLabel = failureStage || 'build';
                const failureNotificationText = rootCause
                    ? `${sanitized}.buildrshq.dev failed (${stageLabel}): ${rootCause} Auto-heal is investigating.`
                    : `${publicErrorMessage || 'Deployment failed.'} Auto-heal is investigating.`;
                notifyDeploymentEvent({
                    type: 'deployment_failed',
                    deployment: { _id: deployId, environment: sanitized, company: workspaceId || null },
                    userId: req.userId,
                    detail: failureNotificationText,
                });
                if (failedDeployment) {
                    liveStatus = 'failed';
                    emitUpdate({
                        deployment: {
                            _id: deployId,
                            status: 'failed',
                            steps: liveSteps.map(s => ({ ...s })),
                            errorMessage: publicErrorMessage,
                            failureDigest,
                            fault,
                            failureStage: failureStage || 'platform',
                            deployedUrl: null,
                            httpUrl: null,
                            selfHeal: failedDeployment.selfHeal,
                        },
                        buildLogs: depService.capLogTail(logTail),
                    });
                }
                // Hand the failure to the background repair worker. This is
                // fire-and-forget: scheduling must never fail the request.
                if (failedDeployment) {
                    deploymentSelfHeal
                        .schedule(failedDeployment._id)
                        .catch((healErr) => {
                            console.error('[deploy] could not schedule self-heal:', healErr.message);
                        });
                }
            };

            const finishCancelledBuild = async () => {
                const cancelled = await Deployment.findOne({
                    _id: deployId,
                    userId: req.userId,
                    buildRunId,
                    status: 'stopped',
                }).select('_id').lean();
                if (!cancelled) return false;
                await depService.stopDeployment(sanitized);
                await Deployment.updateOne(
                    { _id: deployId, userId: req.userId, buildRunId, status: 'stopped' },
                    { $unset: { buildRunId: 1 } }
                );
                return true;
            };

            try {
                // File lists from the project API and GitHub tree are metadata-only;
                // pull real content (DB or GitHub) before building the image.
                // Backfill has its own deadline so a slow GitHub fetch can't
                // outlive the deploy timeout.
                const backfillDeadline = Date.now() + Math.min(
                    deployLimits().backfillTimeoutMs,
                    Math.floor(DEPLOY_TIMEOUT * 0.8)
                );
                await backfillFileContent({
                    userId: req.userId,
                    projectId,
                    workspaceId,
                    personal: workspaceScope.personal === true,
                    source,
                    repo: resolvedRepo,
                    files: normalizedFiles,
                    deadline: backfillDeadline
                });

                // Re-validate now that real content is present (backfilled
                // bytes never went through the request-size caps above).
                validateDeployFiles(normalizedFiles);

                // Record the detected runtime + build context up front so a
                // failed deploy still shows what was detected instead of
                // leaving runtime: 'unknown'.
                try {
                    const detected = depService.detectRuntime(normalizedFiles);
                    await Deployment.updateOne(activeRunFilter, {
                        $set: { runtime: detected.runtime, 'metadata.contextDir': detected.contextDir }
                    });
                } catch (detectErr) {
                    console.warn('[deploy] runtime detection persist failed:', detectErr.message);
                }

                const stillActive = await Deployment.exists(activeRunFilter);
                if (!stillActive) {
                    finished = true;
                    await finishCancelledBuild();
                    return;
                }

                let containerId = null;
                let url = `https://${sanitized}.buildrshq.dev`;
                let httpUrl = `http://${sanitized}.buildrshq.dev`;
                let runtimeLogs = '';
                let imageTag = null;
                let replicas = 1;
                let exposePort = null;

                if (deployAssets.isCdnEnabled()) {
                    try {
                        const cdn = await deployAssets.prepareForDeploy({
                            files: normalizedFiles,
                            subdomain: sanitized,
                            deployId: String(deployId),
                        });
                        await Deployment.updateOne({ _id: deployId }, { $set: { assetCdn: cdn } }).catch(() => {});
                        if (cdn.uploaded) {
                            console.log(`[deploy] CDN: uploaded ${cdn.uploaded} asset(s), rewrote ${cdn.rewritten} file(s)`);
                        }
                    } catch (cdnErr) {
                        console.warn('[deploy] asset CDN preparation failed (continuing):', cdnErr.message);
                    }
                }

                const deployPromise = depService.deployProject(sanitized, normalizedFiles, {
                    ...deployHooks,
                    env: toEnvObject(envEntries),
                    config: configFields(requestConfig),
                    previousImage,
                });
                const timeoutPromise = new Promise((_, reject) =>
                    setTimeout(() => reject(new Error('Deployment timed out')), DEPLOY_RACE_TIMEOUT)
                );

                let result;
                try {
                    result = await Promise.race([deployPromise, timeoutPromise]);
                    containerId = result.containerId;
                    url = result.url || url;
                    runtimeLogs = result.runtimeLogs || '';
                    imageTag = result.imageTag || null;
                    replicas = result.replicas || 1;
                    exposePort = result.exposePort || null;
                } catch (depErr) {
                    console.error(`[deploy] ${sanitized} failed:`, depErr.message);
                    await persistFailure(depErr);
                    return;
                }

                finished = true;
                if (logFlushTimer) { clearTimeout(logFlushTimer); logFlushTimer = null; }
                if (rtLogTimer) { clearTimeout(rtLogTimer); rtLogTimer = null; }
                rtLogBuffer = '';
                // Service emitted each step; make sure none are left dangling.
                liveSteps.forEach(s => {
                    if (s.status !== 'done') {
                        s.status = 'done';
                        s.finishedAt = new Date();
                    }
                });
                const completed = await Deployment.findOneAndUpdate(
                    activeRunFilter,
                    {
                        $set: {
                            containerId,
                            deployedUrl: url,
                            httpUrl,
                            status: 'success',
                            fault: null,
                            failureStage: null,
                            errorMessage: null,
                            steps: liveSteps,
                            buildLogs: depService.capLogTail(buildLog),
                            runtimeLogs: String(runtimeLogs).slice(-200000),
                            currentImage: imageTag || undefined,
                            ...(previousImage && imageTag && previousImage !== imageTag ? { previousImage } : {}),
                            exposePort: exposePort || undefined,
                            'scaling.current': replicas,
                            'scaling.lastError': null,
                            monitor: { status: 'unknown', consecutiveFailures: 0, lastCheckedAt: null },
                        },
                        ...(imageTag ? {
                            $push: {
                                releases: {
                                    $each: [{
                                        imageTag,
                                        source: 'build',
                                        branch: deployContext.branch || null,
                                        commit: deployContext.commit || null,
                                        note: previousImage ? 'Manual redeploy' : 'Initial deploy',
                                        createdAt: new Date(),
                                    }],
                                    $slice: -RELEASE_HISTORY_MAX,
                                },
                            },
                        } : {}),
                        $unset: { buildRunId: 1 },
                    },
                    { returnDocument: 'after' }
                );
                if (!completed) {
                    finished = true;
                    await finishCancelledBuild();
                    return;
                }
                console.log(`[deploy] ${sanitized}.buildrshq.dev is live`);
                // Best-effort cleanup of old Docker images so redeploys don't
                // fill the VPS disk with unused tagged images. Recent releases
                // stay so rollback can return to them.
                try { await depService.cleanupOldImages(sanitized, keepTagsFor(completed)); } catch (_) {}
                liveStatus = 'success';
                emitUpdate({
                    deployment: {
                        _id: deployId,
                        status: 'success',
                        steps: liveSteps.map(s => ({ ...s })),
                        deployedUrl: url,
                        httpUrl,
                        errorMessage: null,
                        fault: null,
                        failureStage: null,
                    },
                    buildLogs: depService.capLogTail(buildLog),
                    runtimeLogs: String(runtimeLogs).slice(-200000),
                });
                notifyDeploymentEvent({
                    type: 'deployment_succeeded',
                    deployment: { _id: deployId, environment: sanitized, company: workspaceId || null },
                    userId: req.userId,
                    detail: `${sanitized}.buildrshq.dev is live.`,
                });
            } catch (err) {
                console.error(`[deploy] ${sanitized} failed:`, err.message);
                const { fault, failureStage } = classifyPreDeployError(err);
                await persistFailure(Object.assign(err, { fault, stage: failureStage }));
            }
        });
        return;
    } catch (error) {
        console.error('Create deployment error:', error);
        if (res.headersSent) return;
        const message = error.code === 11000
            ? 'A deployment with this subdomain already exists.'
            : 'Failed to start deployment';
        res.status(500).json({ error: message });
    }
});

async function loadOwnedDeployment(req, res) {
    const { id } = req.params;
    if (!/^[0-9a-fA-F]{24}$/.test(id)) {
        res.status(400).json({ error: 'Invalid deployment id' });
        return null;
    }
    const deployment = await Deployment.findOne({ _id: id, userId: req.userId });
    if (!deployment) {
        res.status(404).json({ error: 'Deployment not found' });
        return null;
    }
    return deployment;
}

// One-click rollback to an earlier release. Defaults to the most recent
// release that is not live. The image is reused, so nothing is rebuilt.
router.post('/:id/rollback', authenticateToken, async (req, res) => {
    try {
        const deployment = await loadOwnedDeployment(req, res);
        if (!deployment) return;
        if (!deployment.currentImage) {
            return res.status(409).json({ error: 'Nothing has been deployed yet, so there is nothing to roll back to.' });
        }
        const releases = deployment.releases || [];
        const requested = typeof req.body?.imageTag === 'string' ? req.body.imageTag.trim() : '';
        const target = requested
            ? releases.find(r => r.imageTag === requested)
            : [...releases].reverse().find(r => r.imageTag !== deployment.currentImage);
        if (!target) {
            return res.status(409).json({ error: requested
                ? 'That release is not in this deployment\'s history.'
                : 'There is no earlier release to roll back to.' });
        }
        if (target.imageTag === deployment.currentImage) {
            return res.status(409).json({ error: 'That release is already live.' });
        }
        const doc = deployment.toObject();
        return startReleaseOperation(req, res, deployment, {
            label: 'Rollback',
            work: hooks => depService.deployExistingImage(
                deployConfig.releaseSpecFor(doc, target.imageTag),
                hooks
            ),
            releaseSource: 'rollback',
            notifySuccess: () => `${deployment.subdomain}.buildrshq.dev was rolled back to an earlier release.`,
        });
    } catch (error) {
        console.error('Rollback deployment error:', error);
        if (res.headersSent) return;
        res.status(500).json({ error: 'Failed to roll back deployment' });
    }
});

// Environment promotion: give this deployment's live release to another
// deployment (e.g. staging -> production). The target keeps its own env,
// domains and scaling; only the code moves, and it is never rebuilt.
router.post('/:id/promote', authenticateToken, async (req, res) => {
    try {
        const source = await loadOwnedDeployment(req, res);
        if (!source) return;
        if (source.status !== 'success' || !source.currentImage) {
            return res.status(409).json({ error: 'Only a live deployment can be promoted.' });
        }
        const targetId = typeof req.body?.targetId === 'string' ? req.body.targetId.trim() : '';
        if (!/^[0-9a-fA-F]{24}$/.test(targetId)) {
            return res.status(400).json({ error: 'targetId must be a deployment id' });
        }
        if (targetId === String(source._id)) {
            return res.status(400).json({ error: 'Choose a different deployment to promote into.' });
        }
        const target = await Deployment.findOne({ _id: targetId, userId: req.userId });
        if (!target) {
            return res.status(404).json({ error: 'Target deployment not found' });
        }
        const sourceDoc = source.toObject();
        return startReleaseOperation(req, res, target, {
            label: 'Promotion',
            claimPatch: { promotedFrom: source._id, exposePort: source.exposePort || 80 },
            work: async hooks => {
                const tag = await depService.promoteImage(sourceDoc.currentImage, target.subdomain, hooks.onLog);
                const spec = deployConfig.releaseSpecFor(
                    { ...target.toObject(), exposePort: sourceDoc.exposePort || 80 },
                    tag
                );
                return depService.deployExistingImage(spec, hooks);
            },
            releaseSource: 'promotion',
            releaseBranch: sourceDoc.branch || null,
            releaseNote: `Promoted from ${source.subdomain}`,
            notifySuccess: () => `${target.subdomain}.buildrshq.dev now runs the release from ${source.subdomain}.`,
        });
    } catch (error) {
        console.error('Promote deployment error:', error);
        if (res.headersSent) return;
        res.status(500).json({ error: 'Failed to promote deployment' });
    }
});

// Replace the custom domains bound to a deployment. New domains must resolve
// to this server and must not belong to another deployment. The change is
// applied as a release of the current image, so Traefik can request the
// certificates, and it is reverted if the swap does not complete.
router.patch('/:id/domains', authenticateToken, async (req, res) => {
    try {
        const deployment = await loadOwnedDeployment(req, res);
        if (!deployment) return;
        if (!Array.isArray(req.body?.customDomains)) {
            return res.status(400).json({ error: 'customDomains must be a list of hostnames' });
        }
        const domains = deployConfig.resolveCustomDomains(req.body.customDomains, null, tierDeployCaps(req.subscription?.tier));
        const existing = deployment.customDomains || [];
        const added = domains.filter(d => !existing.includes(d));
        await depService.verifyCustomDomains(added);
        await assertDomainsAvailable(domains, deployment._id);

        if (!deployment.currentImage) {
            deployment.customDomains = domains;
            await deployment.save();
            return res.json({ success: true, customDomains: domains, applied: false });
        }
        const doc = { ...deployment.toObject(), customDomains: domains };
        return startReleaseOperation(req, res, deployment, {
            label: 'Domain update',
            claimPatch: { customDomains: domains },
            revertPatch: { customDomains: existing },
            work: hooks => depService.deployExistingImage(deployConfig.releaseSpecFor(doc), hooks),
            notifySuccess: () => 'Custom domains were updated.',
        });
    } catch (error) {
        console.error('Update custom domains error:', error);
        if (error instanceof deployConfig.ConfigError || error.status === 409) {
            return res.status(error.status || 400).json({ error: error.message });
        }
        if (res.headersSent) return;
        res.status(500).json({ error: 'Failed to update custom domains' });
    }
});

// Replica bounds for autoscaling. Changing the bounds also moves the running
// replica count to the requested desired value straight away.
router.patch('/:id/scaling', authenticateToken, async (req, res) => {
    try {
        const deployment = await loadOwnedDeployment(req, res);
        if (!deployment) return;
        if (deployment.status === 'building' || deployment.status === 'deploying') {
            return res.status(409).json({ error: 'Wait for the current deployment to finish before changing scaling.' });
        }
        const scaling = deployConfig.resolveScaling(req.body, deployment.scaling, tierDeployCaps(req.subscription?.tier));
        const current = deployment.scaling || {};
        await Deployment.updateOne(
            { _id: deployment._id, userId: req.userId },
            { $set: { scaling: { ...scaling, current: current.current || 0, lastScaledAt: current.lastScaledAt || null, lowTicks: 0, lastError: null } } }
        );
        res.json({ success: true, scaling });

        if (deployment.status === 'success' && deployment.currentImage) {
            const doc = { ...deployment.toObject(), scaling };
            setImmediate(async () => {
                const result = await depService.scaleRelease(deployConfig.releaseSpecFor(doc), scaling.desired)
                    .catch(err => ({ replicas: current.current || 0, error: err.message }));
                await Deployment.updateOne(
                    { _id: deployment._id, userId: req.userId },
                    { $set: {
                        'scaling.current': result.replicas,
                        'scaling.lastError': result.error || null,
                        'scaling.lastScaledAt': new Date(),
                    } }
                ).catch(() => {});
            });
        }
    } catch (error) {
        console.error('Update scaling error:', error);
        if (error instanceof deployConfig.ConfigError) {
            return res.status(400).json({ error: error.message });
        }
        if (res.headersSent) return;
        res.status(500).json({ error: 'Failed to update scaling' });
    }
});

// Update a deployment's environment variables and redeploy with them. Secret
// values are encrypted at rest (when DEPLOY_ENV_KEY is set) and never echoed.
router.patch('/:id/env', authenticateToken, async (req, res) => {
    try {
        const { id } = req.params;
        if (!/^[0-9a-fA-F]{24}$/.test(id)) {
            return res.status(400).json({ error: 'Invalid deployment id' });
        }
        const deployment = await Deployment.findOne({ _id: id, userId: req.userId });
        if (!deployment) {
            return res.status(404).json({ error: 'Deployment not found' });
        }
        if (deployment.status === 'building' || deployment.status === 'deploying') {
            return res.status(409).json({ error: 'A deployment is already running for this app.' });
        }
        const projectRef = deployment.projectKey || (deployment.projectId ? String(deployment.projectId) : null);
        if (!projectRef) {
            return res.status(400).json({ error: 'This deployment is not linked to a project, so it cannot be redeployed with new env vars.' });
        }
        if (!Array.isArray(req.body?.env) && typeof req.body?.env !== 'object') {
            return res.status(400).json({ error: 'env must be an object of KEY: value pairs.' });
        }

        const envEntries = normalizeEnv(req.body.env, {
            existing: deployment.env || [],
            merge: Boolean(req.body?.merge),
        });
        try {
            deployConfig.assertEnvEntries(envEntries);
        } catch (cfgErr) {
            if (!(cfgErr instanceof deployConfig.ConfigError) && !cfgErr.status) throw cfgErr;
            return res.status(cfgErr.status || 400).json({ error: cfgErr.message });
        }
        deployment.env = envEntries;
        // A changed environment gets a fresh self-heal budget.
        resetSelfHealState(deployment);
        await deployment.save();

        res.json({ success: true, env: redact(envEntries), redeploying: true });

        setImmediate(() => {
            redeployDeployment({
                deployment,
                userId: req.userId,
                workspaceId: deployment.workspaceId || null,
                projectId: projectRef,
                reason: 'Redeploying after environment variables changed.',
            }).catch((error) => {
                console.error('[deploy] env-triggered redeploy failed:', error.message);
            });
        });
    } catch (error) {
        console.error('Update deployment env error:', error);
        res.status(500).json({ error: 'Failed to update environment variables' });
    }
});

// Trigger or retry AI self-heal immediately for a failed deployment
router.post('/:id/heal', authenticateToken, async (req, res) => {
    try {
        const deployment = await loadOwnedDeployment(req, res);
        if (!deployment) return;
        if (deployment.status === 'building' || deployment.status === 'deploying') {
            return res.status(409).json({ error: 'A deployment is already running for this app.' });
        }
        if (deployment.status !== 'failed') {
            return res.status(409).json({ error: 'Only failed deployments can run AI auto-heal.' });
        }
        if (deployment.selfHeal?.status === 'running') {
            return res.status(409).json({ error: 'AI auto-heal is already running for this deployment.' });
        }

        resetSelfHealState(deployment);
        await deployment.save();
        await deploymentSelfHeal.schedule(deployment._id);
        const updated = await Deployment.findById(deployment._id).populate('projectId', 'name').lean();
        if (updated) {
            updated.env = redact(updated.env || []);
            updated.failureDigest = deploymentSelfHeal.buildErrorDigest(updated, 1000);
        }
        res.json({ success: true, deployment: updated });
    } catch (error) {
        console.error('Trigger deployment heal error:', error);
        res.status(500).json({ error: 'Failed to start AI auto-heal' });
    }
});

// Delete/stop a deployment
router.delete('/:id', authenticateToken, async (req, res) => {
    try {
        const { id } = req.params;
        if (!id || !id.match(/^[0-9a-fA-F]{24}$/)) {
            return res.status(400).json({ message: 'Invalid deployment id' });
        }

        const deployment = await Deployment.findOne({ _id: id, userId: req.userId });
        if (!deployment) {
            return res.status(404).json({ message: 'Deployment not found' });
        }

        const stopRunId = deployment.buildRunId || randomUUID();
        const stopping = await Deployment.findOneAndUpdate(
            {
                _id: id,
                userId: req.userId,
                status: deployment.status,
                buildRunId: deployment.buildRunId ?? null,
            },
            {
                $set: {
                    status: 'stopped',
                    deployedUrl: null,
                    expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
                    buildRunId: stopRunId,
                },
            },
            { returnDocument: 'after' }
        );
        if (!stopping) {
            return res.status(409).json({ message: 'Deployment state changed. Refresh and try again.' });
        }

        // Mark stopped before contacting Docker so a late build completion
        // cannot publish over the user's stop action.
        if (deployment.subdomain) {
            try {
                await depService.stopDeployment(deployment.subdomain);
            } catch (stopErr) {
                console.warn('[deploy] Could not reach VPS to stop container:', stopErr.message);
            }
        }

        if (!deployment.buildRunId) {
            await Deployment.updateOne(
                { _id: id, userId: req.userId, buildRunId: stopRunId, status: 'stopped' },
                { $unset: { buildRunId: 1 } }
            );
        }

        emitDeploymentUpdate(req.userId, {
            deploymentId: id,
            deployment: {
                _id: id,
                status: 'stopped',
                steps: stopping.steps || [],
                deployedUrl: null,
                httpUrl: null,
            },
        });

        let stopCompanyId = null;
        try {
            const proj = deployment.projectId
                ? (await LocalProject.findOne({ _id: deployment.projectId }).lean())
                    || (await TeamProject.findOne({ _id: deployment.projectId }).lean())
                : null;
            stopCompanyId = proj?.workspaceId || proj?.company?.toString() || null;
        } catch {}
        addAuditLog({
            companyId: stopCompanyId,
            actorId: req.userId,
            event: 'deployment.stopped',
            category: 'deployment',
            target: deployment.subdomain ? `${deployment.subdomain}.buildrshq.dev` : '',
            details: { deploymentId: id },
            req
        });

        if (deployment.subdomain) {
            deployAssets.deleteDeployAssets(deployment.subdomain, String(deployment._id)).catch(() => {});
        }

        res.json({ success: true, message: 'Deployment stopped and cleaned up' });
    } catch (error) {
        console.error('Delete deployment error:', error);
        res.status(500).json({ message: 'Failed to stop deployment' });
    }
});

module.exports = router;