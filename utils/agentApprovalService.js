const agentChangeSet = require('./agentChangeSet');
const gitService = require('./gitService');
const LocalTask = require('../models/LocalTask');
const AgentExecution = require('../models/AgentExecution');
const containerWorker = require('./containerWorker');
const sddVerificationService = require('./sddVerificationService');
const verificationRunner = require('./specVerificationRunner');

function metaValue(execution, key) {
  const meta = execution?.metadata;
  if (!meta) return undefined;
  if (typeof meta.get === 'function') return meta.get(key);
  return meta[key];
}

function conflict(message, extra = {}) {
  return { ok: false, status: 409, message, ...extra };
}

// An approval that claimed the execution and then died (process restart,
// deploy, crash) would otherwise leave it in `approving` forever. After this
// window a retry may take the claim again.
const APPROVAL_RECLAIM_MS = 5 * 60 * 1000;

function approvalClaimIsStale(execution, now = Date.now()) {
  if (!execution || execution.status !== 'approving' || !execution.approvalStartedAt) return false;
  const started = new Date(execution.approvalStartedAt).getTime();
  return Number.isFinite(started) && now - started >= APPROVAL_RECLAIM_MS;
}

async function verifySpecsForExecution(execution, taskId) {
  const specIds = metaValue(execution, 'specIds') || [execution.specRef].filter(Boolean);
  const results = await Promise.all(
    specIds.map((id) => sddVerificationService.verifySpec(id, taskId || execution.taskId))
  );
  // Approval blocks on a real failure only. `not_evaluated` is neutral: an
  // unavailable runner or a manual check must never masquerade as a failure.
  const blocking = results.some((result) =>
    result.verdict === 'fail' ||
    result.verificationCommand?.status === 'fail' ||
    (result.requirements || []).some((requirement) => requirement.severity === 'blocking' && requirement.status === 'fail') ||
    (result.forbiddenImports || []).some((item) => item.status === 'fail') ||
    (result.results || []).some((item) => item.passed === false)
  );
  return { results, blocking };
}

function verificationSummary(specResults) {
  const command = verificationRunner.summarizeCommandResults(
    specResults.map((spec) => spec.verificationCommand).filter(Boolean)
  ) || {
    command: null,
    status: 'not_evaluated',
    reason: 'No verification command is configured for the attached specs.',
    output: '',
  };
  return { specs: specResults, command, ranAt: new Date() };
}

async function approveExecution({
  execution,
  userId,
  taskId,
  workspaceId,
  source = 'rest',
  // Fail closed: every approval path (REST and socket) verifies attached specs
  // unless a caller explicitly opts out.
  verifySpecs = true,
  requireWorkspace = true,
  requireChanges = true,
} = {}) {
  if (execution.status === 'approved' || execution.status === 'completed') {
    return { ok: true, execution, alreadyApproved: true };
  }
  const previousStatus = execution.status;
  const reclaiming = approvalClaimIsStale(execution);
  const claim = await AgentExecution.findOneAndUpdate(
    reclaiming
      ? {
        _id: execution._id,
        status: 'approving',
        approvalStartedAt: execution.approvalStartedAt,
      }
      : {
        _id: execution._id,
        status: { $in: ['awaiting_review', 'awaiting_approval'] },
      },
    { $set: { status: 'approving', approvalStartedAt: new Date() } },
    { returnDocument: 'after' }
  );
  if (!claim) {
    return conflict(
      reclaiming
        ? 'Another approval attempt resumed this session; refresh to see its result'
        : 'This execution is already being approved or is no longer awaiting approval',
      { execution }
    );
  }
  execution.status = 'approving';
  let approvalSaved = false;

  try {
  const branch = execution.branch || metaValue(execution, 'agentBranch');
  const hasChanges = Boolean((execution.proposedChanges || []).length || (execution.filesChanged || []).length);
  const planOnly = !hasChanges;
  if (requireWorkspace && (!workspaceId || !branch)) {
    await AgentExecution.updateOne({ _id: execution._id }, { $set: { status: previousStatus } });
    execution.status = previousStatus;
    return conflict('Session is missing its workspace branch');
  }
  if (requireChanges && !hasChanges) {
    await AgentExecution.updateOne({ _id: execution._id }, { $set: { status: previousStatus } });
    execution.status = previousStatus;
    return conflict('This run produced no file changes to merge.');
  }

  let specResults = [];
  if (verifySpecs && hasChanges) {
    const verification = await verifySpecsForExecution(execution, taskId);
    specResults = verification.results;
    if (verification.blocking) {
      execution.validationResult = verificationSummary(specResults);
      await AgentExecution.updateOne({ _id: execution._id }, { $set: { status: previousStatus, validationResult: execution.validationResult } });
      execution.status = previousStatus;
      return conflict('Blocking spec requirements failed; the branch was not merged', {
        execution,
        sddVerification: specResults,
      });
    }
  }

  // A plan-only run has no branch commit to merge. Accepting it records the
  // human decision and closes the task without pretending files changed.
  let appliedChanges = null;
  if (workspaceId && branch && hasChanges) {
    const baseBranch = execution.baseBranch || 'main';
    const repositoryReady = await gitService.withRepositoryLock(workspaceId, execution.projectId, async () => {
      let branchList = await gitService.branches(workspaceId, execution.projectId);
      if (!branchList.success && /not a git repository/i.test(branchList.error || '')) {
        const initializedRepo = await gitService.init(workspaceId, {}, execution.projectId);
        if (!initializedRepo.success) return { success: false, error: initializedRepo.error || 'Could not initialize project Git repository' };
        const initializedBase = await gitService.ensureBaseCommit(
          workspaceId,
          baseBranch,
          'Initialize project from VFS',
          execution.projectId
        );
        if (!initializedBase.success) return { success: false, error: initializedBase.error || 'Could not initialize project base branch' };
        branchList = await gitService.branches(workspaceId, execution.projectId);
      }
      if (!branchList.success) return { success: false, error: branchList.error || 'Could not inspect project Git repository' };
      if (!branchList.branches.includes(baseBranch)) {
        const initializedBase = await gitService.ensureBaseCommit(
          workspaceId,
          baseBranch,
          'Initialize project from VFS',
          execution.projectId
        );
        if (!initializedBase.success) return { success: false, error: initializedBase.error || `Base branch ${baseBranch} does not exist` };
        branchList = await gitService.branches(workspaceId, execution.projectId);
      }
      return branchList.success && branchList.branches.includes(baseBranch)
        ? { success: true, branchList }
        : { success: false, error: branchList.error || `Base branch ${baseBranch} does not exist` };
    });
    if (!repositoryReady.success) {
      execution.logs.push({ timestamp: new Date(), message: `Merge failed: ${repositoryReady.error}` });
      await AgentExecution.updateOne({ _id: execution._id }, { $set: { status: previousStatus, logs: execution.logs } });
      execution.status = previousStatus;
      return conflict(repositoryReady.error, { execution });
    }

    if (!repositoryReady.branchList.branches.includes(branch)) {
      const worktree = await gitService.createAgentWorktree(
        workspaceId,
        branch,
        baseBranch,
        execution.projectId,
        String(execution._id)
      );
      if (!worktree.success) {
        execution.logs.push({ timestamp: new Date(), message: `Merge failed: ${worktree.error}` });
        await AgentExecution.updateOne({ _id: execution._id }, { $set: { status: previousStatus, logs: execution.logs } });
        execution.status = previousStatus;
        return conflict(worktree.error || `Could not restore agent branch ${branch}`, { execution });
      }
      const staged = await agentChangeSet.stageChanges(workspaceId, execution.proposedChanges || [], {
        message: `Agent changes for ${execution.taskTitle || 'task'}`,
        branch,
        projectId: execution.projectId,
        executionId: String(execution._id),
      });
      if (!staged.success) {
        const cleanup = await gitService.removeAgentWorktree(
          workspaceId,
          execution.projectId,
          String(execution._id),
          { branchName: branch, deleteBranch: true }
        );
        const cleanupFailure = cleanup.success ? '' : `; cleanup failed: ${cleanup.error}`;
        execution.logs.push({ timestamp: new Date(), message: `Merge failed: ${staged.error || staged.reason || 'Could not restore agent changes'}${cleanupFailure}` });
        await AgentExecution.updateOne({ _id: execution._id }, { $set: { status: previousStatus, logs: execution.logs } });
        execution.status = previousStatus;
        return conflict(staged.error || staged.reason || 'Could not restore agent changes', { execution });
      }
    }

    const mergeResult = await gitService.withRepositoryLock(workspaceId, execution.projectId, async () => {
      const checkout = await gitService.checkout(workspaceId, baseBranch, execution.projectId);
      if (!checkout.success) return { success: false, error: checkout.error || `Could not check out ${baseBranch}` };
      const current = await gitService.getGit(workspaceId, execution.projectId);
      const currentStatus = await current.status();
      if (currentStatus.current !== baseBranch) {
        return { success: false, error: `Merge target is ${currentStatus.current || 'detached'}, expected ${baseBranch}` };
      }
      const result = await gitService.merge(workspaceId, branch, execution.projectId);
      if (!result.success) return result;
      if (hasChanges) {
        appliedChanges = await agentChangeSet.applyExecutionChanges(execution);
      }
      return result;
    });
    if (!mergeResult.success) {
      let rollback = { restored: 0 };
      if (appliedChanges?.snapshots?.length) {
        try {
          rollback = await agentChangeSet.rollbackVFS(appliedChanges.workspaceId || workspaceId, appliedChanges.snapshots);
        } catch (rollbackError) {
          rollback = { restored: 0, error: rollbackError.message };
        }
      }
      execution.logs.push({
        timestamp: new Date(),
        message: `Merge failed: ${mergeResult.error}; rolled back ${rollback.restored || 0} applied file change(s)`,
      });
      await AgentExecution.updateOne({ _id: execution._id }, { $set: { status: previousStatus, logs: execution.logs } });
      execution.status = previousStatus;
      return conflict(mergeResult.error, { execution, rollback });
    }
    const cleanup = await gitService.removeAgentWorktree(
      workspaceId,
      execution.projectId,
      String(execution._id)
    );
    if (!cleanup.success) console.error('[agent-approval] worktree cleanup failed:', cleanup.error);
  } else if (hasChanges) {
    appliedChanges = await agentChangeSet.applyExecutionChanges(execution);
  }

  if (appliedChanges?.applied) {
      execution.logs.push({
        timestamp: new Date(),
        message: `Applied ${appliedChanges.applied} change(s) to project files (${appliedChanges.created || 0} created, ${appliedChanges.updated || 0} updated, ${appliedChanges.deleted || 0} deleted)`,
      });
  }

  execution.status = source === 'socket' ? 'completed' : 'approved';
  execution.approvalRequired = false;
  execution.approvedBy = userId;
  execution.approvedAt = new Date();
  execution.updatedAt = new Date();
  execution.logs.push({
    timestamp: new Date(),
    message: planOnly
      ? 'Agent plan accepted (no file changes were proposed)'
      : 'Agent changes approved and merged',
  });
  if (verifySpecs) execution.validationResult = verificationSummary(specResults);
  const approvalSet = {
    status: execution.status, approvalRequired: false, approvedBy: userId,
    approvedAt: execution.approvedAt, updatedAt: execution.updatedAt, logs: execution.logs,
  };
  if (execution.validationResult !== undefined) approvalSet.validationResult = execution.validationResult;
  await AgentExecution.updateOne({ _id: execution._id }, { $set: approvalSet });
  approvalSaved = true;

  const targetTaskId = taskId || execution.taskId || metaValue(execution, 'taskId');
  let syncedTask = null;
  if (targetTaskId) {
    try {
      syncedTask = await LocalTask.findOneAndUpdate(
        { _id: targetTaskId, userId },
        { status: 'done', completedAt: new Date(), 'agentExecution.status': 'completed', updatedAt: new Date() }
      );
    } catch (error) {
      console.error('[agent-approval] could not sync completed task:', error.message);
    }
  }
  if (execution.metadata?.containerId) {
    try { await containerWorker.teardownWorker(targetTaskId); } catch { /* best effort */ }
  }

  const rawProjectId = execution.projectId
    || metaValue(execution, 'projectId')
    || metaValue(execution, 'projectKey')
    || syncedTask?.projectId
    || (typeof agentChangeSet.resolveProjectId === 'function' ? agentChangeSet.resolveProjectId({ execution }) : null)
    || null;
  const resolvedProjectId = rawProjectId ? String(rawProjectId).replace(/^local:/, '') : null;
  const shouldAutoDeploy = Boolean((hasChanges || appliedChanges?.applied) && (resolvedProjectId || workspaceId));
  const autoDeploy = { triggered: shouldAutoDeploy };
  if (shouldAutoDeploy) {
    const executionForDeploy = (!resolvedProjectId || execution.projectId === resolvedProjectId)
      ? execution
      : { ...(typeof execution.toObject === 'function' ? execution.toObject() : execution), projectId: resolvedProjectId };
    setImmediate(() => {
      require('./agentAutoDeploy')
        .redeployApprovedProject({ execution: executionForDeploy, userId, workspaceId })
        .then((res) => {
          if (res?.skipped) {
            console.log('[agent-approval] auto-deploy skipped:', res.reason);
          } else if (res?.deployment?.subdomain) {
            console.log(`[agent-approval] auto-deploy completed for ${res.deployment.subdomain}.buildrshq.dev`);
          }
        })
        .catch((error) => console.error('[agent-approval] automatic redeployment failed:', error.message));
    });
  }

  return { ok: true, execution, sddVerification: specResults, autoDeploy };
  } catch (error) {
    if (!approvalSaved) {
      await AgentExecution.updateOne({ _id: execution._id }, { $set: { status: previousStatus } }).catch(() => {});
      execution.status = previousStatus;
    }
    throw error;
  }
}

async function rejectExecution({
  execution,
  userId,
  taskId,
  workspaceId,
  reason = '',
  source = 'rest',
} = {}) {
  // Claim atomically: rejecting an already-merged or already-rejected run used
  // to wipe the change set and delete the branch, leaving the audit trail out
  // of step with the VFS.
  const claim = await AgentExecution.findOneAndUpdate(
    { _id: execution._id, status: { $in: ['awaiting_review', 'awaiting_approval'] } },
    { $set: { status: 'rejecting' } },
    { returnDocument: 'after' }
  );
  if (!claim) {
    return conflict('This execution is not awaiting review', { execution });
  }

  execution.status = 'rejected';
  execution.approvalRequired = false;
  execution.rejectedBy = userId;
  execution.rejectedAt = new Date();
  execution.rejectionReason = reason;
  execution.updatedAt = new Date();
  execution.proposedChanges = [];
  execution.filesChanged = [];
  execution.logs.push({ timestamp: new Date(), message: 'Agent work rejected and task rolled back' });
  await AgentExecution.updateOne({ _id: execution._id }, { $set: {
    status: 'rejected', approvalRequired: false, rejectedBy: userId,
    rejectedAt: execution.rejectedAt, rejectionReason: reason,
    updatedAt: execution.updatedAt, proposedChanges: [], filesChanged: [],
    logs: execution.logs,
  }});

  const targetTaskId = taskId || execution.taskId || metaValue(execution, 'taskId');
  if (targetTaskId) {
    await LocalTask.findOneAndUpdate(
      { _id: targetTaskId, userId },
      { status: 'backlog', agentSessionId: null, branch: null, 'agentExecution.status': 'idle', updatedAt: new Date() }
    );
  }

  const branch = execution.branch || metaValue(execution, 'agentBranch');
  if (workspaceId && branch) {
    try {
      await gitService.deleteBranch(workspaceId, branch, execution.baseBranch || 'main', execution.projectId);
    } catch (error) {
      console.error('Agent branch cleanup failed:', error.message);
    }
  }
  if (execution.metadata?.containerId) {
    try { await containerWorker.teardownWorker(targetTaskId); } catch { /* best effort */ }
  }

  return { ok: true, execution, source };
}

module.exports = {
  APPROVAL_RECLAIM_MS,
  approvalClaimIsStale,
  approveExecution,
  rejectExecution,
};
