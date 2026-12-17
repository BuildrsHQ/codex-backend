const { sendInternalError } = require('../utils/httpErrors');
const express = require('express');
const { trimToLast, MAX_TWEAKS, MAX_AGENT_LOG } = require('../utils/retention');
const { agentDelegateLimiter, agentSubagentLimiter } = require('../middleware/rateLimits');
const router = express.Router();
const { authenticateToken } = require('../middleware/auth');
const { enforceConcurrentJobs, enforceTaskTimeout, enforceCreditPool, enforceCloudComputeLimit } = require('../middleware/tierEnforcement');
const CreditPoolService = require('../utils/creditPoolService');
const AgentExecution = require('../models/AgentExecution');
const SubagentExecution = require('../models/SubagentExecution');
const subagentService = require('../utils/subagentService');
const LocalTask = require('../models/LocalTask');
const LocalProject = require('../models/LocalProject');
const SpecModel = require('../models/SpecModel');
const CodeFile = require('../models/CodeFile');
const gitService = require('../utils/gitService');
const agentChangeSet = require('../utils/agentChangeSet');
const agentApprovalService = require('../utils/agentApprovalService');
const sddVerificationService = require('../utils/sddVerificationService');
const { userCanAccessProject, userCanAccessSpec, resolveAccessibleSpecs } = require('../utils/specAccess');
const { assertWorkspaceAccess } = require('../utils/workspaceAuth');
const { ensurePersonalWorkspace } = require('../utils/personalWorkspace');
const realtimeBus = require('../utils/realtimeBus');
const { agentRunTimeoutMs } = require('../utils/agentTimeouts');
const workerRegistry = require('../utils/agentWorkerRegistry');
const { Worker } = require('worker_threads');
const path = require('path');
const aiRouterService = require('../utils/aiRouterService');
const { projectFileQuery, resolveProjectId } = require('../utils/fileScope');
const { buildCodebaseSnapshot, selectSnapshotContentFiles, shrinkContextSnapshot } = require('../utils/agentContextSnapshot');

// Delegate is the expensive cloud AI path: one pool credit per job. Failed
// jobs refund below so only executions that actually ran consume budget.
const AGENT_JOB_CREDIT_COST = CreditPoolService.AGENT_JOB_CREDIT_COST;

// Approval waits for auto-validation in-request, and a first run pays a cold
// dependency install in the sandbox — 60s per command was not enough for a
// large workspace. Budget: 3 minutes per command (install is floored higher
// inside autoValidator), 10 minutes for the whole validation, so each command
// gets clamped to what is left. Both are tunable without a deploy.
const AUTO_VALIDATION_COMMAND_TIMEOUT_MS = Math.max(
  30000,
  parseInt(process.env.VALIDATOR_APPROVE_COMMAND_TIMEOUT_MS, 10) || 180000
);
const AUTO_VALIDATION_TOTAL_BUDGET_MS = Math.max(
  60000,
  parseInt(process.env.VALIDATOR_APPROVE_BUDGET_MS, 10) || 600000
);

function emitExecutionLifecycle(userId, executionId, status, extra = {}) {
  if (!userId || !executionId || !status) return;
  const payload = {
    executionId: String(executionId),
    status,
    ...extra,
  };
  if (typeof realtimeBus.emitAgentExecutionStatus === 'function') {
    realtimeBus.emitAgentExecutionStatus(userId, payload);
  }
  if (typeof realtimeBus.emitProjectUpdate === 'function') {
    realtimeBus.emitProjectUpdate(userId, {
      projectId: extra.projectId ? String(extra.projectId) : null,
      taskId: extra.taskId ? String(extra.taskId) : null,
      executionId: String(executionId),
      type: `agent:${status}`,
      status,
    });
  }
}

// A failed delegation must tell the user what actually went wrong. These stages
// are infrastructure/plumbing failures: the diagnostic stays in the log (and
// Sentry) while the response names the part that failed and is safe to retry.
const DELEGATE_STAGE_FAILURES = {
  'prepare-repository': {
    status: 503,
    code: 'AGENT_REPOSITORY_UNAVAILABLE',
    message: 'The agent could not prepare this project\'s repository. Please retry; if it keeps failing, contact support with the request id.',
  },
  'create-execution': {
    status: 503,
    code: 'AGENT_EXECUTION_CREATE_FAILED',
    message: 'The agent run could not be created. Please retry; if it keeps failing, contact support with the request id.',
  },
  'start-worker': {
    status: 503,
    code: 'AGENT_WORKER_START_FAILED',
    message: 'The agent could not start. Please retry; if it keeps failing, contact support with the request id.',
  },
};

function refundAgentCredit(userId, amount = AGENT_JOB_CREDIT_COST) {
  return CreditPoolService.refundCredits(userId, amount).catch((err) => {
    console.error('Agent credit refund error:', err.message);
  });
}

function metaValue(execution, key) {
  const meta = execution?.metadata;
  if (!meta) return undefined;
  if (typeof meta.get === 'function') return meta.get(key);
  return meta[key];
}

function setMetaValue(execution, key, value) {
  const meta = execution?.metadata;
  if (!meta) {
    execution.metadata = { [key]: value };
    return;
  }
  if (typeof meta.set === 'function') meta.set(key, value);
  else meta[key] = value;
}

// Approve/reject/tweak re-check the workspace stored on the execution because
// membership can change after delegation. Legacy rows may also hold the
// caller's user id, which assertWorkspaceAccess resolves to the caller's own
// personal workspace; any other inaccessible id has to be refused, because
// re-homing it would mutate a workspace the execution was never scoped to.
async function resolveExecutionWorkspace(execution, userId) {
  const stored = metaValue(execution, 'workspaceId');
  if (!stored) return { ok: true, workspaceId: null };
  const access = await assertWorkspaceAccess(stored, userId);
  if (!access.ok) {
    return { ok: false, reason: access.reason || 'Workspace access denied' };
  }
  if (String(stored) !== access.workspaceId) {
    setMetaValue(execution, 'workspaceId', access.workspaceId);
  }
  return { ok: true, workspaceId: access.workspaceId };
}

// Workers are process-local: this lets the cancel route stop a run in the same
// instance. Other instances can only mark the execution cancelled; their worker
// callbacks check that state before writing a terminal result.
const activeAgentWorkers = new Map();

async function executionWasCancelled(executionId) {
  try {
    const fresh = await AgentExecution.findById(executionId).select('status').lean();
    return fresh?.status === 'cancelled';
  } catch (_) {
    return false;
  }
}

function spawnAgentWorker(executionId, taskId, workspaceId, projectId, specIds, provider, model, localPrivacyMode, timeoutMs = agentRunTimeoutMs(), options = {}) {
  const { userId = null, fileWorkspaceId = null } = options || {};
  return new Promise((resolve, reject) => {
    let settled = false;
    const workerPath = path.join(__dirname, '../utils/agentWorker.js');
    const worker = new Worker(workerPath, {
      workerData: {
        executionId,
        taskId,
        workspaceId,
        fileWorkspaceId: fileWorkspaceId || workspaceId,
        projectId: projectId || null,
        specIds,
        provider,
        model,
        localPrivacyMode,
      },
    });
    const workerKey = String(executionId);
    activeAgentWorkers.set(workerKey, worker);
    workerRegistry.registerWorker(workerKey, worker);
    const releaseWorker = () => {
      if (activeAgentWorkers.get(workerKey) === worker) activeAgentWorkers.delete(workerKey);
      workerRegistry.unregisterWorker(workerKey, worker);
    };

    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        worker.terminate();
      } catch (e) {}
      AgentExecution.updateOne({ _id: executionId, status: { $ne: 'cancelled' } }, {
        $set: {
          status: 'failed',
          summary: `Agent execution timed out after ${Math.round(timeoutMs / 60000)} minutes`,
          completedAt: new Date(),
          updatedAt: new Date(),
        },
        $push: {
          logs: { timestamp: new Date(), message: `Agent execution timed out after ${Math.round(timeoutMs / 60000)} minutes` },
          terminalLog: { timestamp: new Date(), type: 'error', message: `Agent execution timed out after ${Math.round(timeoutMs / 60000)} minutes` },
        },
      }).catch((error) => console.error('[agent] could not persist timeout state:', error.message));
      if (taskId) {
        LocalTask.findByIdAndUpdate(taskId, {
          'agentExecution.status': 'failed',
          'agentExecution.error': `Agent execution timed out after ${Math.round(timeoutMs / 60000)} minutes`,
          $push: { 'agentExecution.logs': { timestamp: new Date(), message: `Agent execution timed out after ${Math.round(timeoutMs / 60000)} minutes` } },
          updatedAt: new Date(),
        }).catch((error) => console.error('[agent] could not persist task timeout state:', error.message));
      }
      reject(new Error(`Agent execution timed out after ${Math.round(timeoutMs / 60000)} minutes`));
    }, timeoutMs);

    const cleanup = () => {
      if (timeout) clearTimeout(timeout);
      releaseWorker();
    };

    worker.on('message', (msg) => {
      if (settled) return;
      if (msg.type === 'progress') {
        realtimeBus.emitAgentProgress(userId || executionId, msg.payload);
        // High-frequency streaming tokens are ephemeral; push over Socket.IO immediately
        // without hammering MongoDB with hundreds of tiny $push writes per run.
        if (msg.payload?.ephemeral) return;
        AgentExecution.updateOne(
          { _id: executionId, status: { $in: ['queued', 'running', 'approving'] } },
          {
            $set: { updatedAt: new Date() },
            $push: {
              terminalLog: {
                $each: [{
                  timestamp: msg.payload.timestamp ? new Date(msg.payload.timestamp) : new Date(),
                  type: msg.payload.phase || 'progress',
                  message: msg.payload.message || msg.payload.status || 'Agent progress',
                  ...(msg.payload.metadata ? { metadata: msg.payload.metadata } : {}),
                }],
                $slice: -MAX_AGENT_LOG,
              },
            },
          }
        ).catch((error) => console.error('[agent] could not persist progress:', error.message));
      } else if (msg.type === 'complete') {
        settled = true;
        cleanup();
        worker.terminate?.().catch?.(() => {});
        resolve(msg.result);
      } else if (msg.type === 'error') {
        settled = true;
        cleanup();
        worker.terminate?.().catch?.(() => {});
        reject(new Error(msg.error));
      }
    });

    worker.on('error', (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      worker.terminate?.().catch?.((terminateError) => console.error('[agent] worker cleanup failed:', terminateError.message));
      reject(err);
    });
    worker.on('exit', (code) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(`Agent worker exited before reporting completion (code ${code})`));
    });
  });
}

router.post('/delegate', agentDelegateLimiter, authenticateToken, enforceConcurrentJobs(), enforceTaskTimeout(), enforceCreditPool(), enforceCloudComputeLimit(), async (req, res) => {
  let creditCharged = false;
  let agentWorktree = null;
  let taskClaim = null;
  let execution = null;
  let workerStarted = false;
  // Tracks how far delegation got so a failure can be reported with an
  // actionable message instead of a generic 500.
  let stage = 'validate-request';
  try {
    const { taskId, taskTitle, sessionId, summary = '', provider: requestedProvider, model, localPrivacyMode: requestedLocalPrivacyMode = false } = req.body;
    let provider;
    let localPrivacyMode;
    let effectiveModel;
    try {
      const routing = aiRouterService.resolveRequestProvider(requestedProvider, requestedLocalPrivacyMode);
      provider = routing.provider;
      localPrivacyMode = routing.localPrivacyMode;
      effectiveModel = aiRouterService.normalizeModel(provider, model);
      await aiRouterService.validateModel(provider, effectiveModel);
    } catch (error) {
      console.error('[agent] provider or model validation failed:', error.message);
      const coded = error instanceof aiRouterService.ModelSelectionError;
      return res.status(coded ? 400 : 503).json({
        success: false,
        code: coded ? error.code : 'PROVIDER_UNAVAILABLE',
        message: error.message,
      });
    }

    if (!taskId && !taskTitle) {
      return res.status(400).json({ success: false, message: 'taskId or taskTitle is required' });
    }

    const { tier } = req.subscription;
    if (tier === 'developer' && !aiRouterService.isLocalProvider(provider)) {
      return res.status(403).json({ success: false, message: 'Agent delegation requires Pro tier or higher. Use local BYOM.', requiresUpgrade: true });
    }

    stage = 'load-task';
    let task = null;
    if (taskId) {
      task = await LocalTask.findOne({ _id: taskId, userId: req.userId });
      if (!task) return res.status(404).json({ success: false, message: 'Task not found' });
      if (task.agentSessionId) {
        const activeExecution = await AgentExecution.findOne({
          _id: task.agentSessionId,
          status: { $in: ['queued', 'running', 'awaiting_review', 'awaiting_approval', 'approving'] },
        }).select('_id');
        if (activeExecution) return res.status(409).json({ success: false, message: 'This task already has an active agent session' });
      }
      if (task.status === 'blocked') return res.status(409).json({ success: false, message: 'Blocked tasks cannot be delegated' });
      const unresolvedBlockers = await LocalTask.countDocuments({
        _id: { $in: task.blockedBy || [] },
        userId: req.userId,
        status: { $nin: ['done', 'completed', 'archived'] },
      });
      if (unresolvedBlockers) return res.status(409).json({ success: false, message: 'Resolve blocking tasks before delegation' });
    }

    stage = 'resolve-workspace';
    const taskProjectId = resolveProjectId({ task });
    let taskProject = null;
    if (taskProjectId) {
      taskProject = await LocalProject.findById(taskProjectId).select('workspaceId').lean();
      if (!taskProject) {
        return res.status(404).json({ success: false, message: 'Project not found' });
      }
      if (!(await userCanAccessProject(taskProjectId, req.userId))) {
        return res.status(403).json({ success: false, message: 'Project access denied' });
      }
    }
    let requestedWorkspaceId = req.body.workspaceId
      || task?.companyId?.toString()
      || taskProject?.workspaceId?.toString();
    let workspaceSource = null; // 'body' | 'task' | 'project'
    if (req.body.workspaceId) {
      requestedWorkspaceId = req.body.workspaceId;
      workspaceSource = 'body';
    } else if (task?.companyId) {
      requestedWorkspaceId = task?.companyId?.toString();
      workspaceSource = 'task';
    } else if (taskProject?.workspaceId) {
      requestedWorkspaceId = taskProject?.workspaceId?.toString();
      workspaceSource = 'project';
    }
    if (!requestedWorkspaceId) {
      // Personal users have no company workspace — ensure a personal
      // subscription exists, then use userId as the workspace scope.
      await ensurePersonalWorkspace(req.userId);
      requestedWorkspaceId = req.userId;
    } else {
      // Validate the requested workspace belongs to the user. If it doesn't
      // (e.g. stale companyId from before personal/workspace separation) but
      // the request came from task/project data (not an explicit body field),
      // fall back to the user's personal scope instead of rejecting — the
      // task/project is theirs, they should be able to use it.
      // Also fall back if an explicit body workspaceId fails (frontend may send
      // a stale selectedCompany ID). Check if task/project context exists to
      // justify the fallback.
      const access = await assertWorkspaceAccess(requestedWorkspaceId, req.userId);
      if (!access.ok) {
        const hasTaskOrProjectContext = task?.companyId || taskProject?.workspaceId;
        if (workspaceSource === 'task' || workspaceSource === 'project' || (workspaceSource === 'body' && hasTaskOrProjectContext)) {
          await ensurePersonalWorkspace(req.userId);
          requestedWorkspaceId = req.userId;
        } else {
          return res.status(403).json({ success: false, message: 'Workspace access denied' });
        }
      }
    }
    const workspaceAccess = await assertWorkspaceAccess(requestedWorkspaceId, req.userId);
    if (!workspaceAccess.ok) {
      return res.status(403).json({ success: false, message: workspaceAccess.reason || 'Workspace access denied' });
    }
    const workspaceId = workspaceAccess.workspaceId;
    // Personal users have no company — fileWorkspaceId is the userId so
    // projectFileQuery can match files owned by the user (company: null).
    const isPersonal = workspaceAccess.personal === true;
    const fileWorkspaceId = isPersonal ? req.userId : workspaceId;
    // Personal users: task.companyId / project.workspaceId may be stale
    // company IDs from before personal/workspace separation. As long as the
    // task belongs to this user, allow delegation in their personal scope.
    if (!isPersonal) {
      if (task?.companyId && String(task.companyId) !== workspaceId) {
        return res.status(403).json({ success: false, message: 'Task is linked to a different workspace' });
      }
      if (taskProject?.workspaceId && String(taskProject.workspaceId) !== workspaceId) {
        return res.status(403).json({ success: false, message: 'Project does not belong to this workspace' });
      }
    }

    stage = 'resolve-specs';
    const requestedSpecIds = [...new Set([...(req.body.specIds || []), ...(req.body.specId ? [req.body.specId] : []), ...(task?.specIds || []).map(String)])];
    // Specs belong to the task's project; the workspace check above only gates
    // the git branch, not which specs may be attached.
    const resolvedSpecs = await resolveAccessibleSpecs(requestedSpecIds, { projectId: task?.projectId || null, userId: req.userId });
    if (!resolvedSpecs.ok) {
      return res.status(400).json({ success: false, message: resolvedSpecs.message });
    }
    const specs = resolvedSpecs.specs.map((spec) => (typeof spec.toObject === 'function' ? spec.toObject() : spec));
    // Only the task's own project is readable by the agent. A delegated task
    // must never see another project's source just because both live in the
    // same workspace; unlinked tasks see only unassigned files.
    stage = 'load-files';
    const fileQuery = projectFileQuery(fileWorkspaceId, taskProjectId);
    // Read the manifest first. A large imported repository can be hundreds of
    // MB, so loading every body just to keep a bounded fallback would make
    // delegation memory-bound. Content is fetched only for the smallest text
    // files that fit the snapshot budget.
    const fileManifest = await CodeFile.find(fileQuery)
      .select('path name language size encoding contentOmitted')
      .lean();
    const contentFiles = selectSnapshotContentFiles(fileManifest);
    const contentById = new Map();
    if (contentFiles.length) {
      const contentDocs = await CodeFile.find({
        ...fileQuery,
        _id: { $in: contentFiles.map((file) => file._id) },
      })
        .select('content')
        .lean();
      for (const doc of contentDocs) contentById.set(String(doc._id), doc.content);
    }
    const codeFiles = fileManifest.map((file) => ({
      ...file,
      content: contentById.get(String(file._id)) || '',
    }));
    const taskTitleValue = taskTitle || task?.title || 'Workspace task';
    const slug = taskTitleValue.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'task';
    // Re-delegating a failed task must not collide with the branch left behind
    // by the previous run, so each execution gets a unique suffix.
    const branch = `feature/${task?._id || 'task'}-${Date.now().toString(36)}-${slug}`;
    const baseBranch = 'main';
    const executionId = new AgentExecution()._id;

    stage = 'build-context';
    // Build comprehensive context bundle for delegated agent
    let agentContextBundle = null;
    try {
      const agentContextService = require('../utils/agentContextService');
      agentContextBundle = await agentContextService.buildBundle({
        userId: req.userId,
        companyId: isPersonal ? null : workspaceId,
        workspaceId: fileWorkspaceId,
        taskId: task?._id?.toString(),
        projectId: task?.projectId?.toString(),
        message: summary || taskTitleValue,
        includeConversations: true,
        includeMeetings: true,
        includeFiles: true
      });
    } catch (ctxErr) {
      console.error('Failed to build agent context bundle for delegation:', ctxErr.message);
    }

    // The linked Figma frame is the visual source of truth for the agent.
    // Fetch failures (disconnected, no access) degrade to no design context.
    let figmaContext = null;
    if (task?.figmaFileKey) {
      try {
        const { buildFigmaTaskContext } = require('../utils/figmaContextService');
        figmaContext = await buildFigmaTaskContext(req.userId, { fileKey: task.figmaFileKey, nodeId: task.figmaNodeId });
      } catch (figmaErr) {
        console.warn('Figma context unavailable for delegation:', figmaErr.message);
      }
    }

    const contextSnapshot = shrinkContextSnapshot({
      task: task ? { id: task._id.toString(), title: task.title, description: task.description, priority: task.priority, figmaNodeId: task.figmaNodeId, figmaFileKey: task.figmaFileKey || null } : { title: taskTitleValue, description: summary },
      projectId: taskProjectId,
      specs: specs.map((spec) => ({ ...spec, _id: spec._id.toString() })),
      // Only a bounded fallback: the worker reads live project files, and the
      // execution document must stay below MongoDB's 16 MB limit even for a
      // repository with thousands of files.
      codebaseSnapshot: buildCodebaseSnapshot(codeFiles, { branch: baseBranch }),
      architecturalRules: specs.flatMap((spec) => spec.architecturalRules || []),
      figmaContext,
      contextBundle: agentContextBundle,
      capturedAt: new Date(),
    });
    if (contextSnapshot.truncated) {
      console.warn(`[agent-delegate] context snapshot exceeded ${contextSnapshot.maxBytes} bytes and was truncated (project ${taskProjectId || 'unassigned'})`);
    }

    stage = 'charge-credits';
    const credit = await CreditPoolService.deductCredits(req.userId, AGENT_JOB_CREDIT_COST);
    if (!credit.success) {
      return res.status(403).json({
        success: false,
        message: credit.message || 'Insufficient AI credits',
        code: 'CREDIT_LIMIT_REACHED',
        requiresUpgrade: true,
        remaining: credit.remaining,
      });
    }
    creditCharged = true;

    stage = 'prepare-repository';
    const branchResult = await gitService.createAgentWorktree(
      workspaceId,
      branch,
      baseBranch,
      taskProjectId,
      executionId.toString()
    );
    if (!branchResult.success) {
      throw new Error(`Could not create isolated branch: ${branchResult.error}`);
    }
    agentWorktree = { workspaceId, projectId: taskProjectId, executionId: executionId.toString() };

    stage = 'create-execution';
    execution = await AgentExecution.create({
      _id: executionId,
      userId: req.userId,
      sessionId: sessionId || null,
      taskId: task?._id || null,
      projectId: taskProjectId || null,
      taskTitle: taskTitleValue,
      summary,
      status: 'queued',
      approvalRequired: true,
      specRef: specs[0]?._id || null,
      branch,
      baseBranch,
      contextSnapshot,
      model: effectiveModel || provider,
      startedAt: new Date(),
      computeReservationHours: req.computeReservationHours || 0,
      metadata: {
        taskId: taskId || null,
        workspaceId,
        fileWorkspaceId,
        projectId: taskProjectId,
        specIds: specs.map((spec) => spec._id.toString()),
        agentBranch: branch,
        source: 'agent-v1/delegate',
        provider,
        model: effectiveModel || null,
        localPrivacyMode,
        creditsCharged: AGENT_JOB_CREDIT_COST,
      },
      logs: [{ timestamp: new Date(), message: 'Agent execution initialized' }],
    });

    if (task) {
      const previousTaskState = {
        status: task.status,
        companyId: task.companyId,
        agentSessionId: task.agentSessionId,
        branch: task.branch,
        agentExecution: task.agentExecution?.toObject?.() || task.agentExecution,
      };
      stage = 'claim-task';
      const claimedTask = await LocalTask.findOneAndUpdate(
        {
          _id: task._id,
          userId: req.userId,
          status: previousTaskState.status,
          agentSessionId: previousTaskState.agentSessionId ?? null,
        },
        {
          $set: {
            status: 'in_progress',
            companyId: workspaceId,
            agentSessionId: execution._id,
            branch,
            'agentExecution.status': 'running',
            'agentExecution.error': '',
            'agentExecution.agentBranch': branch,
            'agentExecution.specRef': specs[0]?._id || null,
            updatedAt: new Date(),
          },
          $push: {
            'agentExecution.logs': {
              timestamp: new Date(),
              message: `Agent started on branch ${branch}`,
            },
          },
        },
        { returnDocument: 'after' }
      );

      if (!claimedTask) {
        const conflict = new Error('This task was delegated by another request. Refresh and try again.');
        conflict.status = 409;
        throw conflict;
      }

      taskClaim = {
        taskId: task._id,
        executionId: execution._id,
        userId: req.userId,
        previousTaskState,
      };
      task = claimedTask;
      try {
        const cacheInvalidator = require('../utils/cacheInvalidator');
        cacheInvalidator.invalidateForTask(taskId);
        if (workspaceId) cacheInvalidator.invalidateForCompany(workspaceId);
        if (task.userId) cacheInvalidator.invalidateForUser(task.userId);
      } catch (e) { /* ignore */ }
    }

    if (typeof req.consumeComputeReservation === 'function') req.consumeComputeReservation();

    realtimeBus.emitAgentProgress(req.userId, {
      type: 'delegate',
      executionId: execution._id,
      taskId,
      status: 'running',
      provider,
    });

    execution.status = 'running';
    execution.terminalLog.push({ timestamp: new Date(), type: 'start', message: `Started on ${branch}` });
    await execution.save();
    emitExecutionLifecycle(req.userId, execution._id, 'running', {
      taskId,
      projectId: taskProjectId,
      taskTitle: execution.taskTitle,
      branch,
    });
    stage = 'start-worker';
    const workerPromise = spawnAgentWorker(
      execution._id.toString(),
      taskId,
      workspaceId,
      taskProjectId,
      specs.map((spec) => spec._id.toString()),
      provider,
      effectiveModel,
      localPrivacyMode,
      agentRunTimeoutMs(),
      { userId: req.userId, fileWorkspaceId }
    );
    workerStarted = true;

    // Completion and failure are conditional writes on the run's current state.
    // The worker saves the run too, so a save of this request's copy would
    // fail with a version error and lose the outcome (and the credit refund).
    const onWorkerComplete = async (result) => {
      let finalCreditsCharged = AGENT_JOB_CREDIT_COST;
      const usage = result?.usage || result?.tokenUsage || null;
      if (usage && typeof CreditPoolService.calculateTokenCreditCost === 'function') {
        const computedCost = CreditPoolService.calculateTokenCreditCost({
          model: effectiveModel,
          inputTokens: usage.inputTokens ?? usage.promptTokens ?? usage.prompt_tokens ?? 0,
          outputTokens: usage.outputTokens ?? usage.completionTokens ?? usage.completion_tokens ?? 0,
          baseCost: AGENT_JOB_CREDIT_COST,
        });
        const extra = Math.round((computedCost - AGENT_JOB_CREDIT_COST) * 100) / 100;
        if (extra > 0 && typeof CreditPoolService.settleExtraCredits === 'function') {
          const settled = await CreditPoolService.settleExtraCredits(req.userId, extra).catch(() => null);
          if (settled?.charged > 0) {
            finalCreditsCharged = Math.round((AGENT_JOB_CREDIT_COST + settled.charged) * 100) / 100;
          }
        }
      }
      await AgentExecution.updateOne(
        { _id: execution._id, status: { $in: ['queued', 'idle', 'running'] } },
        {
          $set: { status: 'awaiting_review', completedAt: new Date(), creditsCharged: finalCreditsCharged },
          $push: {
            logs: {
              timestamp: new Date(),
              message: result?.planOnly
                ? 'Agent returned a plan without file changes, awaiting approval'
                : 'Agent execution completed, awaiting approval',
            },
          },
        }
      );
      if (task) {
        await LocalTask.findOneAndUpdate({ _id: task._id, userId: req.userId, agentSessionId: execution._id }, {
          'agentExecution.status': 'awaiting_approval',
          'agentExecution.error': '',
          $push: {
            'agentExecution.logs': {
              timestamp: new Date(),
              message: result?.planOnly
                ? 'Agent returned a plan without file changes; review it or continue with feedback'
                : 'Agent completed; changes are ready for review',
            },
          },
          updatedAt: new Date(),
        });
        try {
          const cacheInvalidator = require('../utils/cacheInvalidator');
          cacheInvalidator.invalidateForTask(task._id);
        } catch (e) { /* ignore */ }
      }
      emitExecutionLifecycle(req.userId, execution._id, 'awaiting_review', {
        taskId,
        projectId: taskProjectId,
        completedAt: new Date().toISOString(),
        planOnly: Boolean(result?.planOnly),
      });
    };
    const onWorkerFailed = async (err) => {
      // A cancelled run is settled by the cancel route, which handles its credit.
      if (await executionWasCancelled(execution._id)) return;
      if (creditCharged) {
        creditCharged = false;
        await refundAgentCredit(req.userId);
      }
      const failureMessage = err.message || 'Agent execution failed without an error message';
      await AgentExecution.updateOne(
        { _id: execution._id, status: { $in: ['queued', 'idle', 'running'] } },
        {
          $set: { status: 'failed', completedAt: new Date(), summary: failureMessage },
          $push: {
            terminalLog: { timestamp: new Date(), type: 'error', message: failureMessage },
            logs: { timestamp: new Date(), message: `Agent worker error: ${failureMessage}` },
          },
        }
      );
      if (task) {
        await LocalTask.findOneAndUpdate({ _id: task._id, userId: req.userId, agentSessionId: execution._id }, {
          'agentExecution.status': 'failed',
          'agentExecution.error': failureMessage,
          $push: { 'agentExecution.logs': { timestamp: new Date(), message: `Agent failed: ${failureMessage}` } },
          updatedAt: new Date(),
        });
        try {
          const cacheInvalidator = require('../utils/cacheInvalidator');
          cacheInvalidator.invalidateForTask(task._id);
        } catch (e) { /* ignore */ }
      }
      emitExecutionLifecycle(req.userId, execution._id, 'failed', {
        taskId,
        projectId: taskProjectId,
        completedAt: new Date().toISOString(),
        summary: failureMessage,
      });
    };
    // Each outcome has its own handler: an error while recording success must
    // not run the failure path and mark a finished run as failed.
    workerPromise.then(
      (result) => onWorkerComplete(result).catch((error) => {
        console.error('[agent] could not record completion:', error.message);
      }),
      (err) => onWorkerFailed(err).catch((error) => {
        console.error('[agent] could not record failure:', error.message);
      })
    );

    res.status(202).json({
      success: true,
      message: 'Task delegated to agent execution',
      execution,
      taskId: task?.id || taskId || null,
      specIds: specs.map((spec) => spec._id.toString()),
      agentBranch: branch,
    });
  } catch (error) {
    if (taskClaim) {
      const { previousTaskState } = taskClaim;
      const restore = {
        $set: {
          status: previousTaskState.status,
          companyId: previousTaskState.companyId,
          agentSessionId: previousTaskState.agentSessionId,
          branch: previousTaskState.branch,
        },
      };
      if (previousTaskState.agentExecution === undefined) {
        restore.$unset = { agentExecution: 1 };
      } else {
        restore.$set.agentExecution = previousTaskState.agentExecution;
      }
      try {
        const released = await LocalTask.findOneAndUpdate(
          { _id: taskClaim.taskId, userId: taskClaim.userId, agentSessionId: taskClaim.executionId },
          restore
        );
        if (!released) console.warn('[agent-delegate] task claim changed before failed request cleanup');
      } catch (releaseError) {
        console.error('[agent-delegate] failed to release task claim:', releaseError.message);
      }
    }
    if (execution && !workerStarted) {
      await AgentExecution.deleteOne({ _id: execution._id, userId: req.userId }).catch((deleteError) => {
        console.error('[agent-delegate] failed to remove unstarted execution:', deleteError.message);
      });
    }
    if (agentWorktree) {
      const cleanup = await gitService.removeAgentWorktree(
        agentWorktree.workspaceId,
        agentWorktree.projectId,
        agentWorktree.executionId
      );
      if (!cleanup.success) console.error('[agent-delegate] worktree cleanup failed:', cleanup.error);
    }
    if (creditCharged) {
      creditCharged = false;
      await refundAgentCredit(req.userId);
    }
    console.error(`[agent-delegate] failed at stage "${stage}":`, error);
    if (error && error.status && error.status >= 400 && error.status < 500) {
      const safeMessages = {
        402: 'This agent request needs more credits than are available.',
        403: 'You do not have access to run this agent request.',
        404: 'The agent request could not be found.',
        409: 'This agent request conflicts with another active job.',
        413: 'This agent request is too large.',
        429: 'Too many agent requests. Please wait and try again.',
      };
      return res.status(error.status).json({
        success: false,
        message: safeMessages[error.status] || 'The agent request could not be completed.',
      });
    }
    const stageFailure = DELEGATE_STAGE_FAILURES[stage];
    if (stageFailure) {
      return sendInternalError(req, res, error, stageFailure);
    }
    return sendInternalError(req, res, error);
  }
});

router.get('/sessions', authenticateToken, async (req, res) => {
  try {
    const isLite = req.query.lite === '1' || req.query.lite === 'true';
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 100);
    const sessionFilter = {
      userId: req.userId,
      'metadata.startedFrom': { $ne: 'deployment-self-heal' },
    };
    if (!isLite) {
      const sessions = await AgentExecution.find(sessionFilter).sort({ createdAt: -1 }).limit(limit).lean();
      return res.json({ success: true, sessions });
    }
    const sessions = await AgentExecution.find(
      sessionFilter,
      {
        snapshots: 0,
        'contextSnapshot.files': 0,
        'proposedChanges.content': 0,
        'proposedChanges.originalContent': 0,
        'proposedChanges.diff': 0,
        logs: { $slice: -20 },
        terminalLog: { $slice: -40 },
      }
    )
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();
    res.json({ success: true, sessions });
  } catch (error) {
    return sendInternalError(req, res, error);
  }
});

router.get('/sessions/:executionId', authenticateToken, async (req, res) => {
  try {
    const execution = await AgentExecution.findOne({ _id: req.params.executionId, userId: req.userId }).lean();
    if (!execution) {
      return res.status(404).json({ success: false, message: 'Session not found' });
    }
    res.json({ success: true, execution });
  } catch (error) {
    return sendInternalError(req, res, error);
  }
});

router.get('/status/:taskId', authenticateToken, async (req, res) => {
  try {
    const { taskId } = req.params;
    const execution = await AgentExecution.findOne({ userId: req.userId, 'metadata.taskId': taskId }).sort({ createdAt: -1 }).lean();

    if (!execution) {
      return res.status(404).json({ success: false, message: 'No agent execution found for this task' });
    }

    res.json({ success: true, execution });
  } catch (error) {
    console.error('Get execution status error:', error);
    return sendInternalError(req, res, error);
  }
});

router.post('/:executionId/subagents', authenticateToken, agentSubagentLimiter, async (req, res) => {
  try {
    const { executionId } = req.params;
    const { role, instruction } = req.body;

    const execution = await AgentExecution.findOne({ _id: executionId, userId: req.userId });
    if (!execution) {
      return res.status(404).json({ success: false, message: 'Agent execution not found' });
    }

    const subagent = await subagentService.spawnSubagent({
      parentExecutionId: execution._id,
      role,
      instruction,
      userId: req.userId,
      sessionId: execution.sessionId || null,
      taskId: execution.taskId || null,
      projectId: execution.projectId || null,
    });

    realtimeBus.emitAgentProgress(req.userId, {
      type: 'subagent:spawned',
      executionId: execution._id,
      subagentExecutionId: subagent._id,
      role,
      status: 'idle',
    });

    return res.status(200).json({
      success: true,
      message: 'Subagent spawned',
      subagent,
    });
  } catch (error) {
    console.error('Spawn subagent error:', error);
    if (error.message && /invalid|required|not found/i.test(error.message)) {
      return res.status(400).json({ success: false, message: error.message });
    }
    return sendInternalError(req, res, error);
  }
});

router.get('/:executionId/subagents', authenticateToken, async (req, res) => {
  try {
    const { executionId } = req.params;

    const execution = await AgentExecution.findOne({ _id: executionId, userId: req.userId });
    if (!execution) {
      return res.status(404).json({ success: false, message: 'Agent execution not found' });
    }

    const subagents = await subagentService.listSubagents(execution._id, req.userId);

    return res.json({
      success: true,
      executionId,
      subagents,
      count: subagents.length,
    });
  } catch (error) {
    console.error('List subagents error:', error);
    return sendInternalError(req, res, error);
  }
});

router.post('/approve', authenticateToken, async (req, res) => {
  try {
    const { executionId, taskId } = req.body;
    const execution = await AgentExecution.findOne({ _id: executionId || taskId, userId: req.userId });
    if (!execution) {
      return res.status(404).json({ success: false, message: 'Execution not found' });
    }

    const awaitingDecision = execution.status === 'awaiting_review' || execution.status === 'awaiting_approval';
    // A crashed approval leaves the session in `approving`; allow a retry once
    // the claim is past the reclaim window instead of failing forever.
    if (!awaitingDecision && !agentApprovalService.approvalClaimIsStale(execution)) {
      return res.status(409).json({ success: false, message: 'Only sessions awaiting review can be approved' });
    }
    const workspaceAccess = await resolveExecutionWorkspace(execution, req.userId);
    if (!workspaceAccess.ok) {
      return res.status(403).json({ success: false, message: workspaceAccess.reason || 'Workspace access denied' });
    }
    const workspaceId = workspaceAccess.workspaceId;
    if (taskId) {
      const task = await LocalTask.findOne({ _id: taskId, userId: req.userId });
      if (!task) return res.status(404).json({ success: false, message: 'Task not found' });
    }
    const planOnly = Boolean(metaValue(execution, 'planOnly'))
      || !((execution.proposedChanges || []).length || (execution.filesChanged || []).length);
    // Run auto-validation on changes before merge. A plan-only run has nothing
    // to validate and should still be acceptable by a human.
    if (!planOnly) {
      try {
        const autoValidator = require('../utils/autoValidator');
        const autoValidation = await autoValidator.validate({
          workspaceId,
          projectId: execution.projectId || metaValue(execution, 'projectId') || metaValue(execution, 'projectKey') || null,
          timeoutMs: AUTO_VALIDATION_COMMAND_TIMEOUT_MS,
          totalBudgetMs: AUTO_VALIDATION_TOTAL_BUDGET_MS,
        });
        // Any failure blocks. A validation that could not run (no sandbox,
        // unmountable workspace) is not a pass: nothing was checked, so there
        // is no evidence the change is safe to merge.
        if (autoValidation && !autoValidation.success) {
          execution.validationResult = { ...(execution.validationResult || {}), autoValidation, ranAt: new Date() };
          await AgentExecution.updateOne({ _id: execution._id }, { $set: { validationResult: execution.validationResult } });
          const errorCount = (autoValidation.errors || []).length;
          const message = autoValidation.error === 'HOST_EXEC_FORBIDDEN'
            ? 'Auto-validation cannot run: user-code execution is disabled on this host and no isolated sandbox is available. Approval is blocked until validation is available.'
            : autoValidation.error === 'VALIDATION_UNAVAILABLE'
              ? `Auto-validation could not run: ${String(autoValidation.summary || 'the isolated sandbox is unavailable').replace(/^Validation unavailable:\s*/, '')} Approval is blocked until validation is available.`
              : autoValidation.error === 'VALIDATION_TIMEOUT'
                ? `Auto-validation timed out: ${String(autoValidation.summary || '').replace(/^Validation timed out:?\s*/, '')} Approval is blocked; retry, or raise VALIDATOR_APPROVE_COMMAND_TIMEOUT_MS / VALIDATOR_APPROVE_BUDGET_MS for large workspaces.`
                : errorCount > 0
                ? `Auto-validation found ${errorCount} error(s). Fix them or review carefully.`
                : `Auto-validation failed: ${autoValidation.summary || 'unknown validation error'}`;
          return res.status(409).json({ success: false, message, execution, autoValidation });
        }
      } catch (valErr) {
        // Fail closed: a validator that cannot run must not silently approve
        // code. Record the error and block the merge until a human retries.
        console.error('Auto-validation in approve:', valErr.message);
        execution.validationResult = {
          ...(execution.validationResult || {}),
          autoValidation: { success: false, errors: [{ message: valErr.message }], ran: false },
          ranAt: new Date(),
        };
        await AgentExecution.updateOne({ _id: execution._id }, { $set: { validationResult: execution.validationResult } });
        return res.status(409).json({
          success: false,
          message: 'Auto-validation could not run; approval blocked. Retry once validation is available.',
          execution,
        });
      }
    }

    const result = await agentApprovalService.approveExecution({
      execution,
      userId: req.userId,
      taskId,
      workspaceId,
      source: 'rest',
      verifySpecs: true,
      requireChanges: !planOnly,
    });
    if (!result.ok) {
      return res.status(result.status).json({
        success: false,
        message: result.message,
        execution: result.execution,
        ...(result.sddVerification ? { sddVerification: result.sddVerification } : {}),
      });
    }
    let autoDeployPayload = result.autoDeploy || null;
    if (autoDeployPayload?.triggered && !autoDeployPayload.subdomain) {
      try {
        const agentAutoDeploy = require('../utils/agentAutoDeploy');
        const resolvedDeploy = await agentAutoDeploy.resolveDeployContextForMerge({
          execution: result.execution,
          workspaceId,
          userId: req.userId,
        });
        if (!resolvedDeploy.skipped && resolvedDeploy.deployment) {
          autoDeployPayload = {
            triggered: true,
            deploymentId: String(resolvedDeploy.deployment._id),
            subdomain: resolvedDeploy.deployment.subdomain,
          };
        } else {
          autoDeployPayload = { triggered: false, reason: resolvedDeploy.reason || 'No active deployment found.' };
        }
      } catch (deployLookupErr) {
        console.warn('[agent-v1] auto-deploy lookup:', deployLookupErr.message);
      }
    }
    emitExecutionLifecycle(req.userId, result.execution._id, result.execution.status || 'approved', {
      taskId: taskId || result.execution.taskId,
      projectId: result.execution.projectId || resolveProjectId({ execution: result.execution }),
      autoDeploy: autoDeployPayload,
    });
    res.json({
      success: true,
      execution: result.execution,
      message: planOnly
        ? 'Agent plan accepted'
        : autoDeployPayload?.triggered && autoDeployPayload?.subdomain
        ? `Agent branch merged — auto-deploying ${autoDeployPayload.subdomain}.buildrshq.dev`
        : 'Agent branch merged',
      sddVerification: result.sddVerification,
      autoDeploy: autoDeployPayload,
    });
  } catch (error) {
    console.error('Approve execution error:', error);
    return sendInternalError(req, res, error);
  }
});

router.post('/reject', authenticateToken, async (req, res) => {
  try {
    const { executionId, taskId } = req.body;
    const execution = await AgentExecution.findOne({ _id: executionId || taskId, userId: req.userId });
    if (!execution) {
      return res.status(404).json({ success: false, message: 'Execution not found' });
    }

    const workspaceAccess = await resolveExecutionWorkspace(execution, req.userId);
    if (!workspaceAccess.ok) {
      return res.status(403).json({ success: false, message: workspaceAccess.reason || 'Workspace access denied' });
    }
    const workspaceId = workspaceAccess.workspaceId;
    if (taskId) {
      const ownedTask = await LocalTask.findOne({ _id: taskId, userId: req.userId });
      if (!ownedTask) return res.status(404).json({ success: false, message: 'Task not found' });
    }

    const result = await agentApprovalService.rejectExecution({
      execution,
      userId: req.userId,
      taskId,
      workspaceId,
      reason: req.body.reason || '',
      source: 'rest',
    });
    emitExecutionLifecycle(req.userId, execution._id, 'rejected', {
      taskId: taskId || execution.taskId,
      projectId: resolveProjectId({ execution }),
    });
    res.json({ success: true, execution: result.execution, message: 'Agent work rejected and task rolled back' });
  } catch (error) {
    console.error('Reject execution error:', error);
    return sendInternalError(req, res, error);
  }
});

router.post('/tweak', authenticateToken, async (req, res) => {
  let creditCharged = false;
  try {
    const { executionId, instruction, modelTier } = req.body;
    const feedback = String(instruction || '').trim();
    const execution = await AgentExecution.findOne({ _id: executionId, userId: req.userId });
    if (!execution) return res.status(404).json({ success: false, message: 'Session not found' });
    if (!['awaiting_review', 'awaiting_approval', 'failed'].includes(execution.status)) return res.status(409).json({ success: false, message: 'Session cannot be resumed in its current state' });
    // A failed run can be retried with its original task. An instruction is
    // only required when changing a run that is awaiting review.
    if (execution.status !== 'failed' && !feedback) {
      return res.status(400).json({ success: false, message: 'Instruction is required' });
    }

    const workspaceAccess = await resolveExecutionWorkspace(execution, req.userId);
    if (!workspaceAccess.ok) {
      return res.status(403).json({ success: false, message: workspaceAccess.reason || 'Workspace access denied' });
    }
    // Personal runs store no workspace id. Their user id is the file scope,
    // so use it on retry to reload current files instead of an old snapshot.
    const workspaceId = workspaceAccess.workspaceId || req.userId;

    // Retry the original run's model by default. A hard-coded cheap model is
    // not configured on the server, so it could fail before the worker started.
    // Callers can still explicitly ask for the standard model tier.
    const tier = modelTier && ['cheap', 'standard', 'premium'].includes(modelTier) ? modelTier : 'standard';
    const tweakProvider = metaValue(execution, 'provider') || undefined;
    const tweakModel = aiRouterService.normalizeModel(tweakProvider || 'openrouter', metaValue(execution, 'model') || execution.model || null);
    const creditCost = tier === 'cheap'
      ? Math.max(0.25, Number((AGENT_JOB_CREDIT_COST * 0.4).toFixed(2)))
      : AGENT_JOB_CREDIT_COST;
    const credit = await CreditPoolService.deductCredits(req.userId, creditCost);
    if (!credit.success) {
      return res.status(403).json({
        success: false,
        message: credit.message || 'Insufficient AI credits',
        code: 'CREDIT_LIMIT_REACHED',
        requiresUpgrade: true,
        remaining: credit.remaining,
      });
    }
    creditCharged = true;

    if (feedback) {
      execution.tweaks.push({ instruction: feedback, addedAt: new Date(), modelTier: tier });
      trimToLast(execution.tweaks, MAX_TWEAKS);
    }
    execution.retryCount = (execution.retryCount || 0) + 1;
    // Conditional update: the worker may already have saved this run. The old
    // document save failed with a version error and silently lost the retry.
    const claimed = await AgentExecution.updateOne(
      { _id: execution._id, status: { $in: ['awaiting_review', 'awaiting_approval', 'failed'] } },
      {
        $set: {
          status: 'running', startedAt: new Date(), completedAt: null, summary: null,
          // Retry with no feedback: use the original task, not the last tweak.
          tweaks: feedback ? execution.tweaks : [], retryCount: execution.retryCount,
          tweakModelTier: tier, tweakModelUsed: tweakModel,
        },
        ...(feedback ? { $push: { terminalLog: { timestamp: new Date(), type: 'follow_up', message: feedback } } } : {}),
      }
    );
    if (claimed && claimed.modifiedCount === 0) {
      if (creditCharged) {
        creditCharged = false;
        await refundAgentCredit(req.userId, creditCost);
      }
      return res.status(409).json({ success: false, message: 'Session is already running or can no longer be resumed' });
    }
    execution.status = 'running';
    const specIds = metaValue(execution, 'specIds') || [];
    const localPrivacyMode = metaValue(execution, 'localPrivacyMode') || false;
    const targetTaskId = execution.taskId?.toString() || metaValue(execution, 'taskId') || null;
    const projectId = resolveProjectId({ execution });
    emitExecutionLifecycle(req.userId, execution._id, 'running', {
      taskId: targetTaskId,
      projectId,
      taskTitle: execution.taskTitle,
      branch: execution.branch,
    });
    const tweakFileWorkspaceId = metaValue(execution, 'fileWorkspaceId')
      || (workspaceAccess.personal ? req.userId : workspaceId);
    spawnAgentWorker(
      execution._id.toString(),
      targetTaskId,
      workspaceId,
      projectId,
      specIds,
      tweakProvider,
      tweakModel,
      localPrivacyMode,
      agentRunTimeoutMs(),
      { userId: req.userId, fileWorkspaceId: tweakFileWorkspaceId }
    )
      .then(
        async () => {
          if (await executionWasCancelled(execution._id)) return;
          await AgentExecution.updateOne(
            { _id: execution._id, status: { $in: ['queued', 'idle', 'running'] } },
            { $set: { status: 'awaiting_review', completedAt: new Date() } }
          );
          if (targetTaskId) {
            await LocalTask.findOneAndUpdate({ _id: targetTaskId, userId: req.userId }, {
              'agentExecution.status': 'awaiting_approval',
              'agentExecution.error': '',
              $push: { 'agentExecution.logs': { timestamp: new Date(), message: 'Agent follow-up completed; changes are ready for review' } },
              updatedAt: new Date(),
            }).catch((error) => console.error('[agent] could not sync tweak task:', error.message));
          }
          emitExecutionLifecycle(req.userId, execution._id, 'awaiting_review', {
            taskId: targetTaskId,
            projectId,
            completedAt: new Date().toISOString(),
          });
        },
        async (error) => {
          if (await executionWasCancelled(execution._id)) return;
          const message = error.message || 'Agent follow-up failed';
          if (creditCharged) {
            creditCharged = false;
            await refundAgentCredit(req.userId, creditCost);
          }
          await AgentExecution.updateOne(
            { _id: execution._id, status: { $in: ['queued', 'idle', 'running'] } },
            {
              $set: { status: 'failed', completedAt: new Date(), summary: message },
              $push: { terminalLog: { timestamp: new Date(), type: 'error', message } },
            }
          );
          if (targetTaskId) {
            await LocalTask.findByIdAndUpdate(targetTaskId, {
              'agentExecution.status': 'failed',
              'agentExecution.error': message,
              $push: { 'agentExecution.logs': { timestamp: new Date(), message: `Agent follow-up failed: ${message}` } },
              updatedAt: new Date(),
            }).catch((taskError) => console.error('[agent] could not sync tweak failure:', taskError.message));
          }
          emitExecutionLifecycle(req.userId, execution._id, 'failed', {
            taskId: targetTaskId,
            projectId,
            completedAt: new Date().toISOString(),
            summary: message,
          });
        }
      );

    res.json({ success: true, execution, tweakModelTier: tier, tweakModelUsed: tweakModel });
  } catch (error) {
    if (creditCharged) {
      creditCharged = false;
      await refundAgentCredit(req.userId, creditCost);
    }
    return sendInternalError(req, res, error);
  }
});

router.post('/cancel', authenticateToken, async (req, res) => {
  try {
    const { executionId } = req.body;
    if (!executionId) {
      return res.status(400).json({ success: false, message: 'executionId is required' });
    }
    const execution = await AgentExecution.findOne({ _id: executionId, userId: req.userId });
    if (!execution) {
      return res.status(404).json({ success: false, message: 'Session not found' });
    }
    if (execution.status === 'cancelled') {
      return res.json({ success: true, execution });
    }
    if (!['queued', 'running'].includes(execution.status)) {
      const message = ['awaiting_review', 'awaiting_approval'].includes(execution.status)
        ? 'This session is awaiting review. Reject it to discard the changes.'
        : execution.status === 'approving'
          ? 'This session is already being merged.'
          : 'This session can no longer be stopped.';
      return res.status(409).json({ success: false, message });
    }

    // Stop a worker running in this process before recording the state so it
    // cannot append more progress. Callbacks in other processes are guarded by
    // executionWasCancelled().
    const workerKey = String(execution._id);
    const worker = activeAgentWorkers.get(workerKey);
    if (worker) {
      try {
        await worker.terminate();
      } catch (terminateError) {
        console.warn('[agent-cancel] worker termination failed:', terminateError.message);
      }
      activeAgentWorkers.delete(workerKey);
      workerRegistry.unregisterWorker(workerKey, worker);
    } else {
      await workerRegistry.terminateWorker(workerKey);
    }

    const cancelNow = new Date();
    await AgentExecution.updateOne(
      { _id: execution._id, status: { $nin: ['approved', 'completed', 'rejected', 'cancelled'] } },
      {
        $set: { status: 'cancelled', completedAt: cancelNow, rejectionReason: 'Stopped by user' },
        $push: {
          terminalLog: { timestamp: cancelNow, type: 'cancelled', message: 'Session stopped by user' },
          logs: { timestamp: cancelNow, message: 'Session stopped by user' },
        },
      }
    );
    execution.status = 'cancelled';
    execution.completedAt = cancelNow;
    execution.rejectionReason = 'Stopped by user';

    if (execution.taskId) {
      LocalTask.findOneAndUpdate(
        { _id: execution.taskId, userId: req.userId, agentSessionId: execution._id },
        {
          $set: { status: 'backlog', agentSessionId: null, 'agentExecution.status': 'cancelled' },
          $push: { 'agentExecution.logs': { timestamp: new Date(), message: 'Agent session stopped by user' } },
          updatedAt: new Date(),
        }
      ).catch((taskError) => console.error('[agent-cancel] could not release task claim:', taskError.message));
    }

    const workspaceRef = metaValue(execution, 'workspaceId');
    if (execution.branch && workspaceRef) {
      try {
        const cleanup = await gitService.removeAgentWorktree(
          String(workspaceRef),
          resolveProjectId({ execution }),
          execution._id.toString(),
          { branchName: execution.branch, deleteBranch: true }
        );
        if (cleanup && cleanup.success === false) {
          console.warn('[agent-cancel] worktree cleanup failed:', cleanup.error || cleanup.message);
        }
      } catch (cleanupError) {
        console.error('[agent-cancel] worktree cleanup failed:', cleanupError.message);
      }
    }

    // Refund the charged credit once. Delegate charges upfront; worker failure
    // paths skip refunds for cancelled runs because this route owns them.
    const creditsCharged = Number(metaValue(execution, 'creditsCharged') || 0);
    const creditRefunded = Boolean(metaValue(execution, 'creditRefunded'));
    if (!creditRefunded && creditsCharged > 0) {
      const refund = await CreditPoolService.refundCredits(req.userId, creditsCharged).catch((err) => {
        console.error('[agent-cancel] credit refund error:', err.message);
        return null;
      });
      if (refund?.success) {
        await AgentExecution.updateOne({ _id: execution._id }, { $set: { 'metadata.creditRefunded': true } });
        execution.metadata = { ...(execution.metadata?.toObject?.() || execution.metadata || {}), creditRefunded: true };
      }
    }

    emitExecutionLifecycle(req.userId, execution._id, 'cancelled', {
      taskId: execution.taskId,
      projectId: resolveProjectId({ execution }),
      completedAt: execution.completedAt ? execution.completedAt.toISOString() : new Date().toISOString(),
    });
    res.json({ success: true, execution });
  } catch (error) {
    console.error('Cancel execution error:', error);
    return sendInternalError(req, res, error);
  }
});

router.post('/verify', authenticateToken, async (req, res) => {
  try {
    const { executionId, taskId, specId } = req.body;
    const execution = await AgentExecution.findOne({ _id: executionId || taskId, userId: req.userId });
    const spec = specId ? await SpecModel.findById(specId) : (execution?.specRef ? await SpecModel.findById(execution.specRef) : null);

    if (!spec) {
      return res.status(404).json({ success: false, message: 'Spec not found' });
    }

    if (!await userCanAccessSpec(spec, req.userId)) {
      return res.status(403).json({ success: false, message: 'Project access denied' });
    }

    if (taskId) {
      const task = await LocalTask.findOne({ _id: taskId, userId: req.userId });
      if (!task) {
        return res.status(404).json({ success: false, message: 'Task not found' });
      }
    }

    const result = await sddVerificationService.verifySpec(spec._id, taskId);
    res.json({ success: true, verification: result });
  } catch (error) {
    console.error('Verify spec error:', error);
    return sendInternalError(req, res, error);
  }
});

module.exports = router;
