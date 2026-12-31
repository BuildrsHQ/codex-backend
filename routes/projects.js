const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const { authenticateToken } = require('../middleware/auth');
const { enforceProjectLimit } = require('../middleware/trial');
const LocalProject = require('../models/LocalProject');
const LocalTask = require('../models/LocalTask');
const CodeFile = require('../models/CodeFile');
const Deployment = require('../models/Deployment');
const SpecModel = require('../models/SpecModel');
const AgentExecution = require('../models/AgentExecution');
const realtimeBus = require('../utils/realtimeBus');
const { resolveAccessibleSpecs, getAccessibleProjects, userCanAccessProject } = require('../utils/specAccess');
const { normalizeMembers } = require('../utils/members');
const { assertCompanyMembership } = require('../middleware/workspaceAccess');
const { getGitHubIntegration } = require('../utils/githubApiClient');
const { normalizeNodeId, parseFigmaUrl } = require('../utils/figmaDesignSpec');

const OBJECT_ID_RE = /^[0-9a-fA-F]{24}$/;

// Reject malformed project ids before any query so Mongoose never throws a
// CastError/BSONError (logged as a 500) for values like a numeric Figma id.
router.param('projectId', (req, res, next, projectId) => {
    if (!OBJECT_ID_RE.test(String(projectId))) {
        return res.status(404).json({ success: false, message: 'Project not found' });
    }
    next();
});

// Figma link fields on a task. Accepts a pasted frame URL in `figmaUrl` or
// `figmaNodeId` (the old free-text field), or explicit key + node id.
// Returns only the fields present in the body so PUT stays partial.
function resolveTaskFigmaFields(body = {}) {
    const fields = {};
    const has = (key) => Object.prototype.hasOwnProperty.call(body, key);
    const fromUrl = parseFigmaUrl(body.figmaUrl) || (
        typeof body.figmaNodeId === 'string' && /figma\.com/i.test(body.figmaNodeId)
            ? parseFigmaUrl(body.figmaNodeId)
            : null
    );

    if (fromUrl) {
        fields.figmaFileKey = fromUrl.fileKey;
        fields.figmaNodeId = fromUrl.nodeId;
    } else {
        if (has('figmaNodeId')) {
            const raw = body.figmaNodeId ? String(body.figmaNodeId).trim() : '';
            fields.figmaNodeId = raw ? (normalizeNodeId(raw) || raw.slice(0, 200)) : null;
        }
        if (has('figmaFileKey')) {
            const parsed = body.figmaFileKey ? parseFigmaUrl(body.figmaFileKey) : null;
            fields.figmaFileKey = parsed ? parsed.fileKey : null;
        }
    }
    if (has('figmaFileName')) fields.figmaFileName = body.figmaFileName ? String(body.figmaFileName).slice(0, 300) : null;
    if (has('figmaNodeName')) fields.figmaNodeName = body.figmaNodeName ? String(body.figmaNodeName).slice(0, 300) : null;
    // Clearing the frame clears its cached name too.
    if (fields.figmaNodeId === null && !has('figmaNodeName')) fields.figmaNodeName = null;
    return fields;
}
const {
    TEMPLATE_FILES,
    provisionProject,
    retryProvisioning,
    normalizeRepoName,
    normalizeBranch
} = require('../utils/projectProvisioningService');

function provisioningPayload(project) {
    return {
        id: project._id,
        name: project.name,
        sourceType: project.sourceType,
        githubRepoName: project.githubRepoName,
        githubRepoUrl: project.githubRepoUrl,
        defaultBranch: project.defaultBranch,
        provisioningStatus: project.provisioningStatus,
        provisioningError: project.provisioningError,
        provisionedAt: project.provisionedAt,
        provisionedFileCount: project.provisionedFileCount
    };
}

/**
 * @swagger
 * /api/projects:
 *   get:
 *     summary: Get user's local projects
 *     tags:
 *       - Projects
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: List of user's local projects
 *       401:
 *         description: Unauthorized
 */
const DONE_TASK_STATUSES = new Set(['done', 'completed']);
const IN_PROGRESS_TASK_STATUSES = new Set(['in_progress', 'in-progress', 'running']);
const REVIEW_TASK_STATUSES = new Set(['in_review', 'review']);
const ACTIVE_DEPLOY_STATUSES = new Set(['pending', 'building', 'deploying']);
const ACTIVE_AGENT_STATUSES = new Set(['queued', 'running', 'approving']);
const REVIEW_AGENT_STATUSES = new Set(['awaiting_review', 'awaiting_approval']);

function normalizeRepoSlug(value) {
    if (!value) return null;
    const cleaned = String(value)
        .trim()
        .replace(/^https?:\/\/github\.com\//i, '')
        .replace(/\.git$/i, '')
        .replace(/^\/+|\/+$/g, '')
        .toLowerCase();
    return cleaned.includes('/') ? cleaned : null;
}

function escapeRegex(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function safeModelFind(Model, query, { select, sort, limit } = {}) {
    try {
        if (!Model || typeof Model.find !== 'function') return [];
        let cursor = Model.find(query);
        if (!cursor) return [];
        if (select && typeof cursor.select === 'function') cursor = cursor.select(select);
        if (sort && typeof cursor.sort === 'function') cursor = cursor.sort(sort);
        if (limit && typeof cursor.limit === 'function') cursor = cursor.limit(limit);
        if (typeof cursor.lean === 'function') cursor = cursor.lean();
        const rows = await cursor;
        return Array.isArray(rows) ? rows : [];
    } catch {
        return [];
    }
}

function computeMemberCount(project) {
    const ids = new Set();
    if (project?.userId) ids.add(String(project.userId?._id || project.userId));
    for (const member of normalizeMembers(project?.members)) {
        const id = member?._id || member;
        if (id) ids.add(String(id));
    }
    return ids.size;
}

function computeTaskStats(tasks = []) {
    let completed = 0;
    let inProgress = 0;
    let inReview = 0;
    let blocked = 0;
    for (const task of tasks) {
        const status = String(task?.status || 'pending').toLowerCase();
        if (DONE_TASK_STATUSES.has(status)) completed += 1;
        else if (IN_PROGRESS_TASK_STATUSES.has(status)) inProgress += 1;
        else if (REVIEW_TASK_STATUSES.has(status)) inReview += 1;
        else if (status === 'blocked') blocked += 1;
    }
    const total = tasks.length;
    return {
        total,
        completed,
        inProgress,
        inReview,
        blocked,
        open: Math.max(0, total - completed),
    };
}

function computeLatestDate(...values) {
    let bestMs = 0;
    for (const value of values) {
        if (!value) continue;
        const ts = new Date(value).getTime();
        if (Number.isFinite(ts) && ts > bestMs) bestMs = ts;
    }
    return bestMs ? new Date(bestMs).toISOString() : null;
}

function serializeDeploymentSummary(d) {
    const id = d?._id || d?.id;
    return {
        id: id ? String(id) : null,
        _id: id ? String(id) : null,
        projectId: d?.projectId ? String(d.projectId?._id || d.projectId) : null,
        projectKey: d?.projectKey ? String(d.projectKey) : null,
        repoFullName: d?.repoFullName || null,
        subdomain: d?.subdomain || null,
        status: d?.status || 'pending',
        runtime: d?.runtime || 'unknown',
        deployedUrl: d?.deployedUrl || null,
        httpUrl: d?.httpUrl || null,
        branch: d?.branch || null,
        environment: d?.environment || null,
        commit: d?.commit || null,
        errorMessage: d?.errorMessage || null,
        selfHeal: d?.selfHeal || null,
        createdAt: d?.createdAt || null,
        updatedAt: d?.updatedAt || null,
    };
}

function serializeAgentRunSummary(run) {
    const id = run?._id || run?.id;
    return {
        id: id ? String(id) : null,
        _id: id ? String(id) : null,
        taskId: run?.taskId ? String(run.taskId) : null,
        projectId: run?.projectId ? String(run.projectId) : null,
        taskTitle: run?.taskTitle || 'Agent run',
        summary: run?.summary || '',
        status: run?.status || 'idle',
        model: run?.model || '',
        branch: run?.branch || '',
        iterations: Number(run?.iterations) || 0,
        diffSummary: run?.diffSummary || null,
        startedAt: run?.startedAt || null,
        completedAt: run?.completedAt || null,
        createdAt: run?.createdAt || null,
        updatedAt: run?.updatedAt || null,
    };
}

function serializeSpecSummary(spec) {
    const requirements = Array.isArray(spec?.requirements) ? spec.requirements : [];
    const passedRequirements = requirements.filter((req) => req?.status === 'pass').length;
    const id = spec?._id || spec?.id;
    return {
        id: id ? String(id) : null,
        _id: id ? String(id) : null,
        specId: spec?.specId || null,
        title: spec?.title || 'Specification',
        status: spec?.status || 'unvalidated',
        verdict: spec?.verdict || null,
        requirementCount: requirements.length,
        passedRequirements,
        lastValidatedAt: spec?.lastValidatedAt || null,
        updatedAt: spec?.updatedAt || null,
    };
}

function deploymentBelongsToProject(deployment, projectIdStr, repoSlug) {
    const depKey = deployment?.projectKey ? String(deployment.projectKey) : null;
    const depPid = deployment?.projectId ? String(deployment.projectId?._id || deployment.projectId) : null;
    const depRepo = normalizeRepoSlug(deployment?.repoFullName);
    return (
        depKey === projectIdStr ||
        depPid === projectIdStr ||
        Boolean(repoSlug && depRepo && depRepo === repoSlug)
    );
}

// Get all user's local projects
router.get('/', authenticateToken, async (req, res) => {
    try {
        const userId = req.userId || req.user.userId || req.user.id;
        const projects = await getAccessibleProjects(userId);
        const projectIds = projects.map((p) => p._id).filter(Boolean);
        const projectIdStrs = projectIds.map((id) => String(id));
        const repoSlugs = [...new Set(
            projects
                .map((p) => normalizeRepoSlug(p.githubRepoName || p.githubRepoUrl))
                .filter(Boolean)
        )];

        const deploymentClauses = [
            ...(projectIdStrs.length ? [{ projectKey: { $in: projectIdStrs } }] : []),
            ...(projectIds.length ? [{ projectId: { $in: projectIds } }] : []),
            ...repoSlugs.map((slug) => ({ repoFullName: new RegExp(`^${escapeRegex(slug)}$`, 'i') })),
        ];

        const [tasks, specs, codeFiles, deployments] = projectIds.length
            ? await Promise.all([
                safeModelFind(LocalTask, { projectId: { $in: projectIds } }, {
                    select: 'projectId status priority updatedAt createdAt',
                    sort: { updatedAt: -1 },
                }),
                safeModelFind(SpecModel, { projectId: { $in: projectIds } }, {
                    select: 'projectId status verdict updatedAt',
                    sort: { updatedAt: -1 },
                }),
                safeModelFind(CodeFile, { project: { $in: projectIds } }, {
                    select: 'project updatedAt',
                    sort: { updatedAt: -1 },
                }),
                deploymentClauses.length
                    ? safeModelFind(Deployment, { $or: deploymentClauses }, {
                        select: 'projectId projectKey repoFullName subdomain status runtime deployedUrl httpUrl branch environment commit errorMessage createdAt updatedAt',
                        sort: { createdAt: -1 },
                    })
                    : Promise.resolve([]),
            ])
            : [[], [], [], []];

        const taskIds = tasks.map((t) => t._id).filter(Boolean);
        const agentRuns = projectIds.length
            ? await safeModelFind(AgentExecution, {
                $or: [
                    { projectId: { $in: projectIds } },
                    ...(taskIds.length ? [{ taskId: { $in: taskIds } }] : []),
                ],
            }, {
                select: 'projectId taskId taskTitle status model branch iterations updatedAt createdAt',
                sort: { createdAt: -1 },
                limit: 200,
            })
            : [];

        const taskProjectById = new Map();
        const tasksByProject = new Map();
        for (const task of tasks) {
            const pid = task?.projectId ? String(task.projectId) : null;
            if (!pid) continue;
            if (task._id) taskProjectById.set(String(task._id), pid);
            if (!tasksByProject.has(pid)) tasksByProject.set(pid, []);
            tasksByProject.get(pid).push(task);
        }

        const specsByProject = new Map();
        for (const spec of specs) {
            const pid = spec?.projectId ? String(spec.projectId) : null;
            if (!pid) continue;
            if (!specsByProject.has(pid)) specsByProject.set(pid, []);
            specsByProject.get(pid).push(spec);
        }

        const filesByProject = new Map();
        for (const file of codeFiles) {
            const pid = file?.project ? String(file.project) : null;
            if (!pid) continue;
            const prev = filesByProject.get(pid) || { count: 0, latestAt: null };
            prev.count += 1;
            if (!prev.latestAt || (file.updatedAt && new Date(file.updatedAt) > new Date(prev.latestAt))) {
                prev.latestAt = file.updatedAt;
            }
            filesByProject.set(pid, prev);
        }

        const agentsByProject = new Map();
        for (const run of agentRuns) {
            const pid = (run?.projectId ? String(run.projectId) : null)
                || (run?.taskId ? taskProjectById.get(String(run.taskId)) : null);
            if (!pid) continue;
            if (!agentsByProject.has(pid)) agentsByProject.set(pid, []);
            agentsByProject.get(pid).push(run);
        }

        const payload = projects.map((p) => {
            const pid = String(p._id);
            const projectTasks = tasksByProject.get(pid) || [];
            const taskStats = computeTaskStats(projectTasks);
            const liveProgress = taskStats.total > 0
                ? Math.round((taskStats.completed / taskStats.total) * 100)
                : Math.min(100, Math.max(0, Number(p.progress) || 0));

            const projectSpecs = specsByProject.get(pid) || [];
            const approvedSpecCount = projectSpecs.filter((s) => s.verdict === 'pass' || s.status === 'healthy').length;

            const fileMeta = filesByProject.get(pid);
            const fileCount = fileMeta ? fileMeta.count : (Number(p.provisionedFileCount) || 0);

            const repoSlug = normalizeRepoSlug(p.githubRepoName || p.githubRepoUrl);
            const projectDeployments = deployments.filter((d) => deploymentBelongsToProject(d, pid, repoSlug));
            const liveDeployments = projectDeployments.filter((d) => d.status === 'success').length;
            const activeDeployments = projectDeployments.filter((d) => ACTIVE_DEPLOY_STATUSES.has(d.status)).length;
            const failedDeployments = projectDeployments.filter((d) => d.status === 'failed').length;
            const latestDeployment = projectDeployments[0] ? serializeDeploymentSummary(projectDeployments[0]) : null;

            const projectAgents = agentsByProject.get(pid) || [];
            const runningAgents = projectAgents.filter((r) => ACTIVE_AGENT_STATUSES.has(r.status)).length;
            const reviewAgents = projectAgents.filter((r) => REVIEW_AGENT_STATUSES.has(r.status)).length;
            const latestAgent = projectAgents[0] ? serializeAgentRunSummary(projectAgents[0]) : null;

            const lastActivityAt = computeLatestDate(
                p.updatedAt,
                projectTasks[0]?.updatedAt || projectTasks[0]?.createdAt,
                projectSpecs[0]?.updatedAt,
                fileMeta?.latestAt,
                projectDeployments[0]?.updatedAt || projectDeployments[0]?.createdAt,
                projectAgents[0]?.updatedAt || projectAgents[0]?.createdAt
            );

            return {
                id: p._id,
                name: p.name,
                description: p.description,
                status: p.status,
                priority: p.priority,
                progress: liveProgress,
                tags: p.tags,
                isGitEnabled: p.isGitEnabled,
                pushedToGitHub: p.pushedToGitHub,
                githubRepoUrl: p.githubRepoUrl,
                githubRepoName: p.githubRepoName,
                visibility: p.visibility,
                sourceType: p.sourceType,
                defaultBranch: p.defaultBranch,
                template: p.template,
                provisioningStatus: p.provisioningStatus,
                provisioningError: p.provisioningError,
                provisionedAt: p.provisionedAt,
                provisionedFileCount: p.provisionedFileCount,
                fileCount,
                specCount: projectSpecs.length,
                approvedSpecCount,
                taskStats,
                deploymentStats: {
                    total: projectDeployments.length,
                    live: liveDeployments,
                    active: activeDeployments,
                    failed: failedDeployments,
                    latest: latestDeployment,
                },
                agentStats: {
                    total: projectAgents.length,
                    running: runningAgents,
                    awaitingReview: reviewAgents,
                    latest: latestAgent,
                },
                memberCount: computeMemberCount(p),
                technologies: p.technologies,
                intelligence: p.intelligence,
                workspaceId: p.workspaceId,
                members: normalizeMembers(p.members),
                createdAt: p.createdAt,
                updatedAt: p.updatedAt,
                lastActivityAt: lastActivityAt || p.updatedAt,
            };
        });

        payload.sort((a, b) => new Date(b.lastActivityAt || b.updatedAt || 0) - new Date(a.lastActivityAt || a.updatedAt || 0));

        res.json({
            success: true,
            projects: payload,
        });
    } catch (error) {
        console.error('Get projects error:', error);
        res.status(500).json({ success: false, message: 'Error fetching projects' });
    }
});

/**
 * @swagger
 * /api/projects:
 *   post:
 *     summary: Create a new local project
 *     tags:
 *       - Projects
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name:
 *                 type: string
 *               description:
 *                 type: string
 *               priority:
 *                 type: string
 *                 enum: [low, medium, high, urgent]
 *               tags:
 *                 type: array
 *                 items:
 *                   type: string
 *               visibility:
 *                 type: string
 *                 enum: [private, public]
 *               sourceType:
 *                 type: string
 *                 enum: [scratch, github, template]
 *               githubRepoUrl:
 *                 type: string
 *               defaultBranch:
 *                 type: string
 *               template:
 *                 type: string
 *               technologies:
 *                 type: array
 *                 items:
 *                   type: string
 *               intelligence:
 *                 type: object
 *                 properties:
 *                   figma:
 *                     type: boolean
 *                   starterSpec:
 *                     type: boolean
 *                   aiAgents:
 *                     type: boolean
 *     responses:
 *       201:
 *         description: Project created successfully
 *       401:
 *         description: Unauthorized
 */
// Create local project
router.post('/', authenticateToken, enforceProjectLimit, async (req, res) => {
    try {
        const userId = req.userId || req.user.userId || req.user.id;
        const {
            name, description, priority, tags, visibility = 'private',
            sourceType = 'scratch', githubRepoUrl, githubRepoName, defaultBranch = 'main',
            template = '', technologies = [], intelligence = {}
        } = req.body;

        if (typeof name !== 'string' || !name.trim()) {
            return res.status(400).json({ success: false, message: 'Project name is required' });
        }

        if (!['private', 'public'].includes(visibility)) {
            return res.status(400).json({ success: false, message: 'Visibility must be private or public' });
        }
        if (!['scratch', 'github', 'template'].includes(sourceType)) {
            return res.status(400).json({ success: false, message: 'Source type must be scratch, github, or template' });
        }
        if (typeof description !== 'undefined' && typeof description !== 'string') {
            return res.status(400).json({ success: false, message: 'Description must be a string' });
        }
        if (typeof defaultBranch !== 'string' || typeof template !== 'string') {
            return res.status(400).json({ success: false, message: 'Branch and template must be strings' });
        }
        if (!Array.isArray(technologies) || technologies.some((technology) => typeof technology !== 'string')) {
            return res.status(400).json({ success: false, message: 'Technologies must be an array of strings' });
        }
        if (typeof tags !== 'undefined' && (!Array.isArray(tags) || tags.some((tag) => typeof tag !== 'string'))) {
            return res.status(400).json({ success: false, message: 'Tags must be an array of strings' });
        }
        if (!intelligence || typeof intelligence !== 'object' || Array.isArray(intelligence)) {
            return res.status(400).json({ success: false, message: 'Intelligence settings must be an object' });
        }
        const intelligenceSettings = {};
        for (const setting of ['figma', 'starterSpec', 'aiAgents']) {
            if (typeof intelligence[setting] !== 'undefined' && typeof intelligence[setting] !== 'boolean') {
                return res.status(400).json({ success: false, message: `${setting} must be a boolean` });
            }
            if (typeof intelligence[setting] !== 'undefined') {
                intelligenceSettings[setting] = intelligence[setting];
            }
        }

        let repositoryUrl;
        let repositoryName;
        let branch;
        if (sourceType === 'github') {
            try {
                const repository = normalizeRepoName(githubRepoName || githubRepoUrl);
                repositoryName = repository.fullName;
                repositoryUrl = repository.url;
                branch = normalizeBranch(defaultBranch || 'main');
                await getGitHubIntegration(userId);
            } catch (error) {
                return res.status(400).json({
                    success: false,
                    message: error.code === 'GITHUB_NOT_CONNECTED'
                        ? 'Connect GitHub before importing a repository.'
                        : 'A valid GitHub repository and branch are required when using a GitHub source'
                });
            }
        } else {
            try {
                branch = normalizeBranch(defaultBranch || 'main');
            } catch {
                return res.status(400).json({ success: false, message: 'A valid branch name is required' });
            }
        }

        if (sourceType === 'template' && !TEMPLATE_FILES[String(template).trim()]) {
            return res.status(400).json({ success: false, message: 'Choose a supported project template' });
        }

        // Personal projects only. Team-scoped projects are created from the
        // teams page by product admins, not from this endpoint.
        // Personal workspaces are scoped by userId only — no company is created.
        const project = await LocalProject.create({
            userId,
            name: name.trim(),
            description: (description || '').trim(),
            priority: priority || 'medium',
            tags: tags || [],
            status: 'active',
            visibility,
            sourceType,
            githubRepoUrl: repositoryUrl,
            githubRepoName: repositoryName,
            defaultBranch: branch,
            template: template.trim(),
            provisioningStatus: 'pending',
            technologies: [...new Set(technologies.map((technology) => technology.trim()).filter(Boolean))],
            intelligence: intelligenceSettings
        });

        if (sourceType === 'github') {
            provisionProject(project._id, userId).catch((error) => {
                console.error('Project provisioning kickoff failed:', project._id, error?.message || error);
            });

            return res.status(201).json({
                success: true,
                message: 'Project created; repository import started',
                project
            });
        }

        const provisionedProject = await provisionProject(project._id, userId);
        const provisioningFailed = provisionedProject?.provisioningStatus === 'failed';

        res.status(201).json({
            success: true,
            message: provisioningFailed
                ? (provisionedProject.provisioningError || 'Project created; setup needs a retry')
                : 'Project created successfully',
            project: provisionedProject || project
        });
        realtimeBus.emitProjectUpdate(userId, { projectId: String(project._id), type: 'project:created' });
    } catch (error) {
        console.error('Create project error:', error);
        res.status(500).json({ success: false, message: 'Error creating project' });
    }
});

// ============ STANDALONE TASKS (must come before /:projectId routes) ============

// Shared serializer so GET /tasks and GET /tasks/:taskId return identical task shapes
const serializeTask = (t) => ({
    id: t._id,
    title: t.title,
    description: t.description,
    status: t.status,
    priority: t.priority,
    taskType: t.taskType,
    projectId: t.projectId,
    companyId: t.companyId,
    specIds: t.specIds,
    figmaNodeId: t.figmaNodeId,
    figmaFileKey: t.figmaFileKey || null,
    figmaFileName: t.figmaFileName || null,
    figmaNodeName: t.figmaNodeName || null,
    blockedBy: t.blockedBy,
    branch: t.branch,
    pullRequestId: t.pullRequestId,
    agentSessionId: t.agentSessionId,
    agentExecution: t.agentExecution,
    dueDate: t.dueDate,
    labels: t.labels,
    checkedCriteria: t.checkedCriteria || [],
    assignee: t.assignee,
    assigneeName: t.assigneeName,
    githubIssueUrl: t.githubIssueUrl,
    githubIssueNumber: t.githubIssueNumber,
    githubRepoName: t.githubRepoName,
    isPushedToGit: t.isPushedToGit,
    completedAt: t.completedAt,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt
});

/**
 * @swagger
 * /api/projects/tasks:
 *   get:
 *     summary: Get all user's tasks (local + integrated)
 *     tags:
 *       - Tasks
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: List of user tasks
 */
// Get all user tasks
router.get('/tasks', authenticateToken, async (req, res) => {
    try {
        const userId = req.userId || req.user.userId || req.user.id;
        const tasks = await LocalTask.find({
            userId,
            status: { $ne: 'archived' }
        }).populate('assignee', 'fullName name').sort({ createdAt: -1 });

        res.json({
            success: true,
            tasks: tasks.map(serializeTask)
        });
    } catch (error) {
        console.error('Get tasks error:', error);
        res.status(500).json({ success: false, message: 'Error fetching tasks' });
    }
});

/**
 * @swagger
 * /api/projects/tasks:
 *   post:
 *     summary: Create a standalone local task
 *     tags:
 *       - Tasks
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               title:
 *                 type: string
 *               description:
 *                 type: string
 *               priority:
 *                 type: string
 *               taskType:
 *                 type: string
 *               status:
 *                 type: string
 *                 enum: [backlog, in_progress, in_review, blocked, done]
 *               assignToMe:
 *                 type: boolean
 *               labels:
 *                 type: array
 *                 items:
 *                   type: string
 *     responses:
 *       201:
 *         description: Task created successfully
 */
// Create standalone task
router.post('/tasks', authenticateToken, async (req, res) => {
    try {
        const userId = req.userId || req.user.userId || req.user.id;
        const {
            title, description, priority, taskType, dueDate, projectId,
            specIds = [], figmaNodeId, blockedBy = [], status = 'backlog',
            assignToMe = false, labels = [],
        } = req.body;

        if (!title) {
            return res.status(400).json({ success: false, message: 'Task title is required' });
        }

        if (!projectId) {
            return res.status(400).json({ success: false, message: 'Project is required' });
        }

        if (!['critical', 'high', 'medium', 'low', 'urgent'].includes(priority || 'medium')) {
            return res.status(400).json({ success: false, message: 'Invalid task priority' });
        }
        if (!['backlog', 'in_progress', 'in_review', 'blocked', 'done'].includes(status)) {
            return res.status(400).json({ success: false, message: 'Invalid task status' });
        }
        if (typeof assignToMe !== 'boolean') {
            return res.status(400).json({ success: false, message: 'assignToMe must be a boolean' });
        }
        if (!assignToMe) {
            return res.status(400).json({ success: false, message: 'An assignee is required' });
        }
        if (!Array.isArray(labels) || labels.some((label) => typeof label !== 'string' || !label.trim())) {
            return res.status(400).json({ success: false, message: 'Labels must be an array of non-empty strings' });
        }

        if (specIds.length) {
            const resolved = await resolveAccessibleSpecs(specIds, { projectId, userId });
            if (!resolved.ok) {
                return res.status(400).json({ success: false, message: resolved.message });
            }
        }

        // Personal tasks only. Team-scoped tasks are created from the teams
        // page by product admins, not from this endpoint.
        // Personal workspaces are scoped by userId only — companyId is null.

        if (projectId) {
            const project = await LocalProject.findById(projectId).select('_id userId').lean();
            if (!project) {
                return res.status(404).json({ success: false, message: 'Project not found' });
            }
            if (!(await userCanAccessProject(projectId, userId))) {
                return res.status(403).json({ success: false, message: 'Project access denied' });
            }
        }

        const task = await LocalTask.create({
            userId,
            title,
            description: description || '',
            priority: priority || 'medium',
            taskType: ['github', 'gitlab'].includes(taskType) ? taskType : 'local',
            dueDate: dueDate ? new Date(dueDate) : null,
            projectId: projectId || null,
            companyId: null,
            specIds,
            figmaNodeId: figmaNodeId || null,
            ...resolveTaskFigmaFields(req.body),
            blockedBy,
            status,
            completedAt: status === 'done' ? new Date() : null,
            assignee: assignToMe ? userId : null,
            assigneeName: assignToMe ? (req.user.fullName || req.user.name || '') : '',
            labels: [...new Set(labels.map((label) => label.trim()).filter(Boolean))],
        });

        realtimeBus.emitProjectUpdate(userId, {
            projectId: task?.projectId ? String(task.projectId) : null,
            taskId: String(task._id),
            type: 'task:created',
        });

        res.status(201).json({
            success: true,
            message: 'Task created successfully',
            task
        });
    } catch (error) {
        console.error('Create task error:', error);
        res.status(500).json({ success: false, message: 'Error creating task' });
    }
});

/**
 * @swagger
 * /api/projects/tasks/{taskId}:
 *   get:
 *     summary: Get a single task by ID
 *     tags:
 *       - Tasks
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: taskId
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Task found
 *       404:
 *         description: Task not found
 *   put:
 *     summary: Update a task status
 *     tags:
 *       - Tasks
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: taskId
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               status:
 *                 type: string
 *                 enum: [pending, in-progress, in_review, completed, archived]
 *     responses:
 *       200:
 *         description: Task updated successfully
 */
// Get single task by ID
router.get('/tasks/:taskId', authenticateToken, async (req, res) => {
    try {
        const userId = req.userId || req.user.userId || req.user.id;
        const { taskId } = req.params;

        if (!mongoose.Types.ObjectId.isValid(taskId)) {
            return res.status(404).json({ success: false, message: 'Task not found' });
        }

        const task = await LocalTask.findOne({ _id: taskId, userId });
        if (!task) {
            return res.status(404).json({ success: false, message: 'Task not found' });
        }

        res.json({
            success: true,
            task: serializeTask(task)
        });
    } catch (error) {
        console.error('Get task error:', error);
        res.status(500).json({ success: false, message: 'Error fetching task' });
    }
});

// Update task status
router.put('/tasks/:taskId', authenticateToken, async (req, res) => {
    try {
        const userId = req.userId || req.user.userId || req.user.id;
        const { status, title, description, priority, specIds, blockedBy } = req.body;

        const task = await LocalTask.findOne({ _id: req.params.taskId, userId });
        if (!task) {
            return res.status(404).json({ success: false, message: 'Task not found' });
        }

        if (status) {
            if (!['backlog', 'in_progress', 'in_review', 'blocked', 'done', 'pending', 'in-progress', 'completed'].includes(status)) {
                return res.status(400).json({ success: false, message: 'Invalid task status' });
            }
            task.status = status;
            if (status === 'completed' || status === 'done') {
                task.completedAt = new Date();
            }
        }
        if (title) task.title = title;
        if (description !== undefined) task.description = description;
        if (priority) {
            if (!['critical', 'high', 'medium', 'low', 'urgent'].includes(priority)) {
                return res.status(400).json({ success: false, message: 'Invalid task priority' });
            }
            task.priority = priority;
        }
        if (specIds !== undefined) {
            const resolved = await resolveAccessibleSpecs(specIds, { projectId: task.projectId || null, userId });
            if (!resolved.ok) {
                return res.status(400).json({ success: false, message: resolved.message });
            }
            task.specIds = specIds;
        }
        Object.assign(task, resolveTaskFigmaFields(req.body));
        if (blockedBy !== undefined) {
            const blockers = await LocalTask.find({ _id: { $in: blockedBy }, userId });
            if (blockers.length !== new Set(blockedBy.map(String)).size) {
                return res.status(400).json({ success: false, message: 'One or more blocking tasks were not found' });
            }
            task.blockedBy = blockedBy;
        }

        await task.save();

        realtimeBus.emitProjectUpdate(userId, {
            projectId: task.projectId ? String(task.projectId) : null,
            taskId: String(task._id),
            type: 'task:updated',
        });

        res.json({
            success: true,
            message: 'Task updated successfully',
            task
        });
    } catch (error) {
        console.error('Update task error:', error);
        res.status(500).json({ success: false, message: 'Error updating task' });
    }
});

// Tick or untick one acceptance criterion on a task. The criterion text and
// its spec verification status are never copied onto the task; this records
// only the caller's manual confirmation for this task.
router.put('/tasks/:taskId/criteria', authenticateToken, async (req, res) => {
    try {
        const userId = req.userId || req.user.userId || req.user.id;
        const { specId, requirementId, checked } = req.body || {};

        if (!specId || !requirementId || typeof checked !== 'boolean') {
            return res.status(400).json({ success: false, message: 'specId, requirementId and a boolean checked are required' });
        }
        if (!mongoose.Types.ObjectId.isValid(req.params.taskId)) {
            return res.status(404).json({ success: false, message: 'Task not found' });
        }

        const task = await LocalTask.findOne({ _id: req.params.taskId, userId });
        if (!task) {
            return res.status(404).json({ success: false, message: 'Task not found' });
        }

        const linked = (task.specIds || []).some((id) => String(id?._id || id) === String(specId));
        if (!linked) {
            return res.status(400).json({ success: false, message: 'Specification is not linked to this task' });
        }

        const resolved = await resolveAccessibleSpecs([specId], { projectId: task.projectId || null, userId });
        if (!resolved.ok) {
            return res.status(403).json({ success: false, message: resolved.message });
        }
        const spec = resolved.specs[0];
        const requirement = (spec.requirements || []).find((item) => String(item.id) === String(requirementId));
        if (!requirement) {
            return res.status(400).json({ success: false, message: 'Acceptance criterion not found on this specification' });
        }

        const key = `${specId}:${requirementId}`;
        const next = new Set((task.checkedCriteria || []).map(String));
        if (checked) next.add(key);
        else next.delete(key);
        task.checkedCriteria = [...next];
        await task.save();

        realtimeBus.emitProjectUpdate(userId, {
            projectId: task.projectId ? String(task.projectId) : null,
            taskId: String(task._id),
            type: 'task:criteria-updated',
        });

        res.json({
            success: true,
            task: serializeTask(task)
        });
    } catch (error) {
        console.error('Update task criteria error:', error);
        res.status(500).json({ success: false, message: 'Error updating acceptance criteria' });
    }
});

// ============ PROJECT-SPECIFIC ROUTES ============

router.get('/:projectId/provisioning', authenticateToken, async (req, res) => {
    try {
        const userId = req.userId || req.user.userId || req.user.id;
        const project = await LocalProject.findById(req.params.projectId);

        if (!project || !await userCanAccessProject(project._id, userId)) {
            return res.status(404).json({ success: false, message: 'Project not found' });
        }

        res.json({
            success: true,
            project: provisioningPayload(project)
        });
    } catch (error) {
        console.error('Get project provisioning error:', error);
        res.status(500).json({ success: false, message: 'Error fetching project setup status' });
    }
});

router.post('/:projectId/provisioning/retry', authenticateToken, async (req, res) => {
    try {
        const userId = req.userId || req.user.userId || req.user.id;
        const project = await LocalProject.findById(req.params.projectId);

        if (!project || !await userCanAccessProject(project._id, userId)) {
            return res.status(404).json({ success: false, message: 'Project not found' });
        }
        if (project.provisioningStatus === 'ready') {
            return res.json({
                success: true,
                message: 'Project setup is already complete',
                project: provisioningPayload(project)
            });
        }
        if (project.provisioningStatus === 'provisioning') {
            return res.status(409).json({
                success: false,
                message: 'Project setup is already running',
                project: provisioningPayload(project)
            });
        }

        if (project.sourceType === 'github') {
            try {
                await getGitHubIntegration(userId);
            } catch {
                return res.status(400).json({
                    success: false,
                    message: 'Connect GitHub before importing a repository'
                });
            }

            retryProvisioning(project._id, userId).catch((error) => {
                console.error('Project provisioning retry failed:', project._id, error?.message || error);
            });

            const pending = await LocalProject.findById(project._id);
            return res.status(202).json({
                success: true,
                message: 'Project setup retry started',
                project: provisioningPayload(pending)
            });
        }

        const updated = await retryProvisioning(project._id, userId);
        const updatedStatus = updated?.provisioningStatus;
        res.json({
            success: true,
            message: updatedStatus === 'failed'
                ? (updated.provisioningError || 'Project setup failed')
                : updatedStatus === 'ready'
                    ? 'Project setup completed'
                    : 'Project setup is already running',
            project: provisioningPayload(updated || project)
        });
    } catch (error) {
        console.error('Retry project provisioning error:', error);
        res.status(500).json({ success: false, message: 'Error retrying project setup' });
    }
});

/**
 * @swagger
 * /api/projects/{projectId}:
 *   get:
 *     Summary: Get a single local project
 *     tags:
 *       - Projects
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: projectId
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Project details
 *       404:
 *         description: Project not found
 */
// Get single project
router.get('/:projectId', authenticateToken, async (req, res) => {
    try {
        const userId = req.userId || req.user.userId || req.user.id;
        const project = await LocalProject.findById(req.params.projectId);

        if (!project || !await userCanAccessProject(project._id, userId)) {
            return res.status(404).json({ success: false, message: 'Project not found' });
        }

        const pid = String(project._id);
        const repoSlug = normalizeRepoSlug(project.githubRepoName || project.githubRepoUrl);
        const shortRepoName = repoSlug ? repoSlug.split('/').pop() : null;
        const deployQueryClauses = [
            { projectKey: pid },
            { projectId: project._id },
            ...(repoSlug ? [{ repoFullName: new RegExp(`^${escapeRegex(repoSlug)}$`, 'i') }] : []),
            ...(shortRepoName ? [{ userId: project.userId, projectKey: null, repoFullName: new RegExp(`^${escapeRegex(shortRepoName)}$`, 'i') }] : []),
        ];

        const [tasks, specs, codeFiles, deployments] = await Promise.all([
            safeModelFind(LocalTask, { projectId: project._id }, { sort: { createdAt: -1 } }),
            safeModelFind(SpecModel, { projectId: project._id }, { sort: { updatedAt: -1 } }),
            safeModelFind(CodeFile, { project: project._id }, {
                select: 'name path language size updatedAt createdAt',
                sort: { updatedAt: -1 },
            }),
            safeModelFind(Deployment, { $or: deployQueryClauses }, {
                select: '-buildLogs -runtimeLogs',
                sort: { createdAt: -1 },
            }),
        ]);

        const taskIds = tasks.map((t) => t._id).filter(Boolean);
        const agentRuns = await safeModelFind(AgentExecution, {
            $or: [
                { projectId: project._id },
                ...(taskIds.length ? [{ taskId: { $in: taskIds } }] : []),
            ],
        }, {
            select: 'taskId projectId taskTitle summary status model branch iterations diffSummary startedAt completedAt createdAt updatedAt',
            sort: { createdAt: -1 },
            limit: 50,
        });

        const taskStats = computeTaskStats(tasks);
        const liveProgress = taskStats.total > 0
            ? Math.round((taskStats.completed / taskStats.total) * 100)
            : Math.min(100, Math.max(0, Number(project.progress) || 0));
        const fileCount = codeFiles.length || Number(project.provisionedFileCount) || 0;
        const memberCount = computeMemberCount(project);
        const lastActivityAt = computeLatestDate(
            project.updatedAt,
            tasks[0]?.updatedAt || tasks[0]?.createdAt,
            specs[0]?.updatedAt,
            codeFiles[0]?.updatedAt,
            deployments[0]?.updatedAt || deployments[0]?.createdAt,
            agentRuns[0]?.updatedAt || agentRuns[0]?.createdAt
        );

        const baseProject = typeof project.toObject === 'function' ? project.toObject() : { ...project };
        const serializedDeployments = deployments.map(serializeDeploymentSummary);
        const serializedAgents = agentRuns.map(serializeAgentRunSummary);
        const serializedSpecs = specs.map(serializeSpecSummary);

        res.json({
            success: true,
            project: {
                ...baseProject,
                id: project._id,
                progress: liveProgress,
                fileCount,
                memberCount,
                lastActivityAt: lastActivityAt || project.updatedAt,
            },
            tasks: tasks.map(t => ({
                id: t._id,
                title: t.title,
                description: t.description,
                status: t.status,
                priority: t.priority,
                taskType: t.taskType,
                specIds: t.specIds || [],
                figmaNodeName: t.figmaNodeName || null,
                agentSessionId: t.agentSessionId || null,
                agentExecution: t.agentExecution || null,
                dueDate: t.dueDate,
                createdAt: t.createdAt,
                updatedAt: t.updatedAt,
                completedAt: t.completedAt
            })),
            deployments: serializedDeployments,
            agentRuns: serializedAgents,
            specs: serializedSpecs,
            recentFiles: codeFiles.slice(0, 6).map((file) => ({
                id: file._id ? String(file._id) : null,
                name: file.name,
                path: file.path || '/',
                language: file.language || 'plaintext',
                updatedAt: file.updatedAt || file.createdAt || null,
            })),
            fileCount,
        });
    } catch (error) {
        console.error('Get project error:', error);
        res.status(500).json({ success: false, message: 'Error fetching project' });
    }
});

/**
 * @swagger
 * /api/projects/{projectId}:
 *   put:
 *     summary: Update a local project
 *     tags:
 *       - Projects
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: projectId
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name:
 *                 type: string
 *               description:
 *                 type: string
 *               status:
 *                 type: string
 *               priority:
 *                 type: string
 *               progress:
 *                 type: number
 *               tags:
 *                 type: array
 *     responses:
 *       200:
 *         description: Project updated successfully
 */
// Update project
router.put('/:projectId', authenticateToken, async (req, res) => {
    try {
        const userId = req.userId || req.user.userId || req.user.id;
        const { name, description, status, priority, progress, tags, workspaceId,
            isGitEnabled, pushedToGitHub, githubRepoUrl, githubRepoName } = req.body;

        const project = await LocalProject.findOne({ _id: req.params.projectId, userId });
        if (!project) {
            return res.status(404).json({ success: false, message: 'Project not found' });
        }

        // A project may only be attached to a workspace the caller belongs to;
        // otherwise it becomes a handle for deploying another tenant's files.
        if (workspaceId && !(await assertCompanyMembership(workspaceId, userId, res))) return;

        if (name) project.name = name;
        if (description !== undefined) project.description = description;
        if (status) project.status = status;
        if (priority) project.priority = priority;
        if (progress !== undefined) project.progress = progress;
        if (tags) project.tags = tags;
        if (workspaceId) project.workspaceId = workspaceId;
        if (isGitEnabled !== undefined) project.isGitEnabled = isGitEnabled;
        if (pushedToGitHub !== undefined) project.pushedToGitHub = pushedToGitHub;
        if (githubRepoUrl) project.githubRepoUrl = githubRepoUrl;
        if (githubRepoName) project.githubRepoName = githubRepoName;

        await project.save();

        realtimeBus.emitProjectUpdate(userId, {
            projectId: String(project._id),
            type: 'project:updated',
        });

        res.json({
            success: true,
            message: 'Project updated successfully',
            project
        });
    } catch (error) {
        console.error('Update project error:', error);
        res.status(500).json({ success: false, message: 'Error updating project' });
    }
});

/**
 * @swagger
 * /api/projects/{projectId}:
 *   delete:
 *     Summary: Delete/archive a local project
 *     tags:
 *       - Projects
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: projectId
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Project archived successfully
 */
// Archive project (soft delete)
router.delete('/:projectId', authenticateToken, async (req, res) => {
    try {
        const userId = req.userId || req.user.userId || req.user.id;
        const project = await LocalProject.findOne({ _id: req.params.projectId, userId });

        if (!project) {
            return res.status(404).json({ success: false, message: 'Project not found' });
        }

        project.isArchived = true;
        await project.save();

        realtimeBus.emitProjectUpdate(userId, {
            projectId: String(project._id),
            type: 'project:archived',
        });

        res.json({
            success: true,
            message: 'Project archived successfully'
        });
    } catch (error) {
        console.error('Archive project error:', error);
        res.status(500).json({ success: false, message: 'Error archiving project' });
    }
});

/**
 * @swagger
 * /api/projects/{projectId}/tasks:
 *   post:
 *     Summary: Create a task in a project (local or GitHub issue)
 *     tags:
 *       - Projects
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: projectId
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               title:
 *                 type: string
 *               description:
 *                 type: string
 *               priority:
 *                 type: string
 *               taskType:
 *                 type: string
 *                 enum: [local, github]
 *               dueDate:
 *                 type: string
 *     responses:
 *       201:
 *         description: Task created successfully
 */
// Create task in project
router.post('/:projectId/tasks', authenticateToken, async (req, res) => {
    try {
        const userId = req.userId || req.user.userId || req.user.id;
        const { title, description, priority, taskType, dueDate, assignToMe = false, assignee = null } = req.body;

        if (!title) {
            return res.status(400).json({ success: false, message: 'Task title is required' });
        }

        const assigneeId = assignToMe ? userId : (assignee || null);
        if (!assigneeId) {
            return res.status(400).json({ success: false, message: 'An assignee is required' });
        }

        // Verify project ownership
        const project = await LocalProject.findOne({ _id: req.params.projectId, userId });
        if (!project) {
            return res.status(404).json({ success: false, message: 'Project not found' });
        }

        const task = await LocalTask.create({
            userId,
            projectId: project._id,
            title,
            description: description || '',
            priority: priority || 'medium',
            taskType: taskType || 'local',
            dueDate: dueDate ? new Date(dueDate) : null,
            status: 'pending',
            assignee: assigneeId,
            assigneeName: assignToMe ? ((req.user && (req.user.fullName || req.user.name)) || '') : '',
            companyId: project.workspaceId ? String(project.workspaceId) : null
        });

        realtimeBus.emitProjectUpdate(userId, {
            projectId: task?.projectId ? String(task.projectId) : null,
            taskId: String(task._id),
            type: 'task:created',
        });

        res.status(201).json({
            success: true,
            message: 'Task created successfully',
            task
        });
    } catch (error) {
        console.error('Create task error:', error);
        res.status(500).json({ success: false, message: 'Error creating task' });
    }
});

// Delete a task in a project
router.delete('/:projectId/tasks/:taskId', authenticateToken, async (req, res) => {
    try {
        const userId = req.userId || req.user.userId || req.user.id;
        const project = await LocalProject.findOne({ _id: req.params.projectId, userId }).select('_id');
        if (!project) {
            return res.status(404).json({ success: false, message: 'Project not found' });
        }
        const deleted = await LocalTask.findOneAndDelete({
            _id: req.params.taskId,
            userId,
            projectId: project._id,
        });
        if (!deleted) {
            return res.status(404).json({ success: false, message: 'Task not found' });
        }
        realtimeBus.emitProjectUpdate(userId, {
            projectId: String(project._id),
            taskId: String(deleted._id),
            type: 'task:deleted',
        });
        return res.json({ success: true, message: 'Task deleted' });
    } catch (error) {
        console.error('Delete task error:', error.message);
        return res.status(500).json({ success: false, message: 'Error deleting task' });
    }
});

/**
 * @swagger
 * /api/projects/{projectId}/tasks:
 *   get:
 *     Summary: Get tasks for a project
 *     tags:
 *       - Projects
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: projectId
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: List of project tasks
 */
// Get project tasks
router.get('/:projectId/tasks', authenticateToken, async (req, res) => {
    try {
        const userId = req.userId || req.user.userId || req.user.id;
        const tasks = await LocalTask.find({
            userId,
            projectId: req.params.projectId
        }).sort({ createdAt: -1 });

        res.json({
            success: true,
            tasks: tasks.map(t => ({
                id: t._id,
                title: t.title,
                description: t.description,
                status: t.status,
                priority: t.priority,
                taskType: t.taskType,
                dueDate: t.dueDate,
                labels: t.labels,
                createdAt: t.createdAt,
                updatedAt: t.updatedAt
            }))
        });
    } catch (error) {
        console.error('Get project tasks error:', error);
        res.status(500).json({ success: false, message: 'Error fetching tasks' });
    }
});

/**
 * @swagger
 * /api/projects/{projectId}/files:
 *   get:
 *     summary: Get all code files for a project
 *     tags:
 *       - Projects
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: projectId
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: List of files in the project
 *       404:
 *         description: Project not found
 */
// Get files for a project (from VFS / CodeFile collection)
router.get('/:projectId/files', authenticateToken, async (req, res) => {
    try {
        const userId = req.userId || req.user.userId || req.user.id;
        const { projectId } = req.params;

        // Verify project ownership
        const project = await LocalProject.findOne({ _id: projectId, userId });
        if (!project) {
            return res.status(404).json({ success: false, message: 'Project not found' });
        }

        // Strict project scoping. The old fallback (`{ company: workspaceId }`
        // when the project had a workspace) returned EVERY file of the whole
        // workspace, so one project's explorer showed another project's files.
        // Files created from the editor carry `project`, so scope by it.
        const query = { project: projectId };

        const files = await CodeFile.find(query)
            .select('name path language size encoding contentOmitted updatedAt createdAt')
            .sort({ path: 1, name: 1 })
            .lean();

        res.json({
            success: true,
            files,
            project: {
                id: project._id,
                name: project.name,
                description: project.description
            }
        });
    } catch (error) {
        console.error('Get project files error:', error);
        res.status(500).json({ success: false, message: 'Error fetching project files' });
    }
});

module.exports = router;module.exports.resolveTaskFigmaFields = resolveTaskFigmaFields;
