const { parentPort, workerData } = require('worker_threads');
const mongoose = require('mongoose');
const agentRunner = require('./agentRunner');
const sddVerificationService = require('./sddVerificationService');
const agentChangeSet = require('./agentChangeSet');
const gitService = require('./gitService');
const verificationRunner = require('./specVerificationRunner');
const AgentExecution = require('../models/AgentExecution');
const LocalProject = require('../models/LocalProject');
const LocalTask = require('../models/LocalTask');
const CodeFile = require('../models/CodeFile');
const SpecModel = require('../models/SpecModel');
const { slicedPush, trimToLast, MAX_AGENT_LOG } = require('./retention');
const { connectWorkerDatabase } = require('./agentWorkerDatabase');
const { projectFileQuery, resolveProjectId } = require('./fileScope');
const { agentAiCallTimeoutMs } = require('./agentTimeouts');
const { extractPlanText } = require('./agentPlan');
const { executionId, taskId, workspaceId, fileWorkspaceId, projectId: workerProjectId, specIds = [], provider, model, localPrivacyMode } = workerData;

const AI_TIMEOUT_MS = agentAiCallTimeoutMs();

function postProgress(payload) {
  parentPort.postMessage({
    type: 'progress',
    payload: { executionId, timestamp: new Date().toISOString(), ...payload },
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

async function isRunStillActive(id) {
  if (typeof AgentExecution.findOne !== 'function') return true;
  try {
    const active = await AgentExecution.findOne({
      _id: id,
      status: { $in: ['queued', 'idle', 'running'] },
    }).select('_id').lean();
    return Boolean(active);
  } catch (_) {
    return true;
  }
}

function priorAttemptFrom(execution) {
  const logs = (execution.logs || []).slice(-10);
  const terminal = (execution.terminalLog || []).slice(-10);
  const hasPrior = (execution.retryCount || 0) > 0
    || (execution.tweaks || []).length > 0
    || execution.status === 'failed'
    || [...logs, ...terminal].some((entry) => /error|fail/i.test(String(entry?.type || entry?.message || '')));
  if (!hasPrior) return null;
  return {
    status: execution.status,
    error: execution.status === 'failed' ? execution.summary : '',
    summary: execution.summary,
    filesChanged: execution.filesChanged,
    logs: [...logs, ...terminal],
  };
}

async function loadProject(execution, task, explicitProjectId = null) {
  const projectId = explicitProjectId || execution.projectId || task?.projectId;
  if (!projectId) return null;
  try {
    return await LocalProject.findById(projectId).lean();
  } catch (error) {
    console.error('[agent-worker] could not load project context:', error.message);
    return null;
  }
}

async function loadLiveTask(taskId) {
  if (!taskId) return null;
  try {
    return await LocalTask.findById(taskId).lean();
  } catch (error) {
    console.error('[agent-worker] could not load live task:', error.message);
    return null;
  }
}

async function loadSpecs(snapshotSpecs, specIds) {
  const wanted = [...new Set([
    ...(specIds || []).map(String),
    ...(snapshotSpecs || []).map((spec) => String(spec?._id || '')).filter(Boolean),
  ])];
  const valid = wanted.filter((id) => /^[a-f0-9]{24}$/i.test(id));
  if (!valid.length) return snapshotSpecs || [];
  try {
    const loaded = await SpecModel.find({ _id: { $in: valid } }).lean();
    if (!loaded.length) return snapshotSpecs || [];
    return loaded.map((spec) => ({ ...spec, _id: String(spec._id) }));
  } catch (error) {
    console.error('[agent-worker] could not load live specs:', error.message);
    return snapshotSpecs || [];
  }
}

async function loadCodeFiles(workspaceId, projectId, snapshotFiles) {
  if (!workspaceId) return snapshotFiles || [];
  try {
    // Strict project scoping: a delegated task only sees files from its own
    // project. Without a project the query targets unassigned files, never the
    // whole workspace (other projects are unrelated applications).
    return await CodeFile.find(projectFileQuery(workspaceId, projectId))
      .select('path name language content')
      .lean();
  } catch (error) {
    // A failed read is not an empty project. Surface it so the run fails with
    // the real reason instead of running with no repository context.
    throw new Error(`The project files could not be loaded: ${error.message}`);
  }
}

async function runAgent() {
  try {
    await connectWorkerDatabase();
    const execution = await AgentExecution.findById(executionId);
    if (!execution) {
      parentPort.postMessage({ type: 'error', error: 'Execution not found' });
      return;
    }

    const snapshot = execution.contextSnapshot || {};
    const snapshotTask = snapshot.task || {};
    const specs = await loadSpecs(snapshot.specs || [], specIds);
    const liveTask = await loadLiveTask(taskId || execution.taskId);
    const task = {
      ...snapshotTask,
      ...(liveTask
        ? {
          title: liveTask.title || snapshotTask.title,
          description: liveTask.description || snapshotTask.description,
          priority: liveTask.priority || snapshotTask.priority,
          labels: liveTask.labels || snapshotTask.labels,
          projectId: liveTask.projectId || snapshotTask.projectId,
        }
        : {}),
    };
    postProgress({
      status: 'running',
      phase: 'context_assembly',
      message: 'Loading project files and preparing branch...',
    });
    const projectId = resolveProjectId({
      projectId: workerProjectId || snapshot.projectId || null,
      task,
      execution,
    });
    const scopedFileWorkspaceId = fileWorkspaceId || metaValue(execution, 'fileWorkspaceId') || workspaceId;
    const codeFiles = await loadCodeFiles(scopedFileWorkspaceId, projectId, snapshot.codebaseSnapshot?.files || []);
    if (codeFiles.length === 0) {
      throw new Error('No project files were found. Open the project so its files are synced, then retry the run.');
    }
    const project = await loadProject(execution, task, projectId);

    // A follow-up reuses the execution's branch. Worktrees live in tmpdir, so
    // restore the worktree/branch if a restart or tmp cleaner removed it before
    // the run starts; otherwise staging fails with ENOENT after the model work.
    if (workspaceId) {
      const ensured = await agentChangeSet.ensureExecutionWorktree(execution, { workspaceId, projectId });
      if (!ensured.success) {
        throw new Error(`Could not prepare agent branch ${execution.branch || 'branch'}: ${ensured.error}`);
      }
    }
    // Follow-ups continue from the previously proposed changes, not from the
    // pre-agent VFS (which stays untouched until approval).
    const contextFiles = agentChangeSet.filesWithPendingChanges(execution, codeFiles);

    let contextSummary = '';
    if (snapshot.contextBundle) {
      try {
        const agentContextService = require('./agentContextService');
        contextSummary = agentContextService.toPromptSummary(snapshot.contextBundle);
      } catch (error) {
        console.error('[agent-worker] could not summarize context bundle:', error.message);
      }
    }

    // Follow-up instructions from `/tweak` are part of the task brief, not a
    // replacement for it: the model still needs the repository and prior work.
    const feedback = (execution.tweaks || []).map((tweak) => tweak.instruction).filter(Boolean).slice(-5);
    if (feedback.length) {
      task.description = [task.description, ...feedback.map((line) => `Follow-up instruction: ${line}`)].filter(Boolean).join('\n');
    }

    let figmaSummary = '';
    if (snapshot.figmaContext) {
      try {
        figmaSummary = require('./figmaContextService').toFigmaPromptBlock(snapshot.figmaContext);
      } catch (error) {
        console.error('[agent-worker] could not summarize Figma context:', error.message);
      }
    }

    const { messages, codeContext } = agentRunner.buildAgentContext({
      task,
      taskTitle: execution.taskTitle,
      project,
      specs,
      codeFiles: contextFiles,
      contextSummary,
      figmaSummary,
      priorAttempt: priorAttemptFrom(execution),
      branch: execution.branch,
      baseBranch: execution.baseBranch,
      workspaceId,
      provider,
      model,
    });

    const selectedNames = (codeContext.files || [])
      .map((file) => agentChangeSet.normalizeFullPath(file))
      .filter(Boolean)
      .slice(0, 6);
    const filePreview = selectedNames.length
      ? `: ${selectedNames.join(', ')}${codeContext.files.length > selectedNames.length ? ', ...' : ''}`
      : '';
    postProgress({
      status: 'running',
      phase: 'context_assembly',
      message: `Reviewed ${codeContext.files.length} relevant project file(s)${filePreview}`,
      metadata: {
        files: selectedNames,
        totalFiles: codeContext.fileManifest.total,
      },
    });
    postProgress({
      status: 'running',
      phase: 'tool_start',
      message: 'Requesting an implementation from the selected AI model',
      metadata: { tool: 'AI code generation', provider, model },
    });

    let lastStreamProgressAt = 0;
    let lastStreamPath = '';
    let lastMilestoneMessage = '';
    const handleWorkerThought = (entry) => {
      if (!entry || typeof entry !== 'object') return;
      // Never forward raw private model reasoning (`type === 'thinking'`).
      if (String(entry.type || '').toLowerCase() === 'thinking') return;
      if (entry.type === 'stream') {
        const now = Date.now();
        const nextPath = entry.path || '';
        if (nextPath === lastStreamPath && now - lastStreamProgressAt < 110) return;
        lastStreamProgressAt = now;
        lastStreamPath = nextPath;
        postProgress({
          status: 'running',
          phase: 'stream',
          ephemeral: true,
          message: entry.message || (nextPath ? `Generating ${nextPath}...` : 'Generating output...'),
          metadata: {
            kind: entry.kind || 'content',
            path: nextPath || null,
            preview: entry.preview || '',
            delta: entry.delta || '',
            chars: entry.chars || 0,
          },
        });
        return;
      }
      const message = String(entry.message || '').trim();
      if (!message || message === lastMilestoneMessage) return;
      lastMilestoneMessage = message;
      const phase = entry.type === 'writing' ? 'writing_file' : (entry.type === 'planning' ? 'planning' : 'generation');
      postProgress({
        status: 'running',
        phase,
        message,
        ...(entry.path ? { metadata: { path: entry.path } } : {}),
      });
    };

    const result = await agentRunner.requestChangeSet({
      messages,
      codeContext,
      codeFiles: contextFiles,
      provider,
      model,
      localPrivacyMode,
      timeoutMs: AI_TIMEOUT_MS,
      onAttempt: ({ attempt, maxAttempts }) => postProgress({
        status: 'running',
        phase: 'generation',
        message: attempt === 1
          ? `Analyzing task and generating changes (${model || provider || 'default model'})...`
          : `Response had no applicable changes; refining output (${attempt}/${maxAttempts})...`,
      }),
      // Stream public planning/file-writing milestones + safe generation previews while
      // still suppressing private chain-of-thought reasoning (`type === 'thinking'`).
      onThought: handleWorkerThought,
    });

    if (!result.success) {
      postProgress({
        status: 'running',
        phase: 'tool_result',
        message: 'AI code generation did not return a usable result',
        metadata: { tool: 'AI code generation', outcome: 'failed' },
      });
      throw new Error(result.error || 'Agent execution failed without an error message');
    }
    postProgress({
      status: 'running',
      phase: 'tool_result',
      message: result.planOnly
        ? 'AI code generation returned a plan without file changes'
        : `AI code generation prepared ${result.changes?.length || 0} file change(s)`,
      metadata: {
        tool: 'AI code generation',
        outcome: result.planOnly ? 'plan_only' : 'passed',
        changeCount: result.changes?.length || 0,
      },
    });

    if (result.planOnly) {
      // Every repair attempt came back without an applicable file change. That
      // is a failed run, reported as one, with the plan the model wrote kept for
      // review and for a follow-up instruction.
      const plan = extractPlanText(result.content);
      const message = `The agent returned no applicable file changes after ${result.attemptsUsed} attempt(s), so nothing was changed. The plan it wrote is kept below.`;
      execution.status = 'failed';
      execution.summary = message;
      execution.plan = plan;
      execution.completedAt = new Date();
      execution.filesChanged = [];
      execution.proposedChanges = [];
      execution.diffSummary = { filesChanged: 0, insertions: 0, deletions: 0 };
      setMetaValue(execution, 'planOnly', true);
      setMetaValue(execution, 'attemptsUsed', result.attemptsUsed);
      setMetaValue(execution, 'attemptSummary', agentRunner.describeAttempts(result.attempts));
      execution.logs = [
        ...(execution.logs || []),
        { timestamp: new Date(), message },
      ].slice(-MAX_AGENT_LOG);
      execution.terminalLog.push({ timestamp: new Date(), type: 'error', message });
      trimToLast(execution.terminalLog, MAX_AGENT_LOG);
      if (!(await isRunStillActive(executionId))) {
        parentPort.postMessage({ type: 'error', error: message });
        return;
      }
      await execution.save();

      postProgress({ status: 'failed', phase: 'complete', message, planOnly: true });
      parentPort.postMessage({ type: 'error', error: message });
      return;
    }

    postProgress({
      status: 'awaiting_approval',
      phase: 'verification',
      message: 'Staging changes and running SDD verification...',
    });

    // Turn the model's proposal into a real, reviewable change set and stage it
    // on the isolated agent branch. The VFS is untouched until a human approves,
    // so no unverified change is ever visible in the editor.
    // Keep earlier turns in the cumulative change set so approving a follow-up
    // applies the whole reviewed branch state, then diff against the VFS base.
    const changes = agentChangeSet.mergePendingChanges(execution, result.changes);
    const { filesChanged, diffSummary } = agentChangeSet.summarize(changes, codeFiles);
    changes.forEach((change) => {
      const action = String(change.action || 'update').toLowerCase();
      const description = ['delete', 'remove'].includes(action)
        ? 'Prepared deletion'
        : ['create', 'created', 'add', 'added'].includes(action)
          ? 'Prepared new file'
          : 'Prepared file update';
      postProgress({
        status: 'running',
        phase: 'file_change',
        message: `${description}: ${change.path}`,
        metadata: { path: change.path, action },
      });
    });

    let staged = { success: true, committed: false, skipped: true };
    if (workspaceId) {
      postProgress({
        status: 'running',
        phase: 'tool_start',
        message: `Staging ${changes.length} proposed file change(s) on the agent branch`,
        metadata: { tool: 'git stage and commit', branch: execution.branch },
      });
      try {
        staged = await agentChangeSet.stageChanges(workspaceId, changes, {
          message: `Agent: ${task.title || execution.taskTitle}`.slice(0, 200),
          branch: execution.branch,
          projectId,
          executionId,
        });
        if (!staged.success || !staged.committed) {
          throw new Error(`Could not stage agent changes on branch ${execution.branch}: ${staged.error || staged.reason || 'commit did not complete'}`);
        }
      } catch (error) {
        postProgress({
          status: 'running',
          phase: 'tool_result',
          message: 'Git staging did not complete',
          metadata: { tool: 'git stage and commit', outcome: 'failed', branch: execution.branch },
        });
        throw error;
      }
      postProgress({
        status: 'running',
        phase: 'tool_result',
        message: `Staged ${changes.length} file change(s) on the agent branch`,
        metadata: { tool: 'git stage and commit', outcome: 'passed', branch: execution.branch },
      });
    }
    const proposedFiles = agentChangeSet.applyChangesToFileList(changes, codeFiles);

    // Verify the branch as staged, not the pre-agent VFS. The worktree is the
    // exact code a human is reviewing, so the verification command runs there.
    const verificationDir = staged?.committed && workspaceId
      ? gitService.agentWorktreePath(workspaceId, projectId, executionId)
      : null;
    postProgress({
      status: 'running',
      phase: 'tool_start',
      message: specs.length
        ? `Running specification checks for ${specs.length} attached spec(s)`
        : 'No specification checks are attached to this task',
      metadata: {
        tool: 'specification verification',
        specCount: specs.length,
      },
    });
    const verificationCommands = new Map();
    specs.forEach((spec) => {
      const commandText = String(spec.verificationCommand || '').trim();
      if (!commandText || verificationCommands.has(commandText)) return;
      verificationCommands.set(commandText, spec.title || 'Attached specification');
      postProgress({
        status: 'running',
        phase: 'tool_start',
        message: `Running the configured verification command for ${spec.title || 'an attached specification'}`,
        metadata: { tool: 'verification command', specTitle: spec.title || '' },
      });
    });
    let specResults;
    try {
      specResults = await sddVerificationService.verifySpecSnapshots(specs, proposedFiles, {
        hostDir: verificationDir,
      });
    } catch (error) {
      postProgress({
        status: 'running',
        phase: 'tool_result',
        message: 'Specification verification could not complete',
        metadata: { tool: 'specification verification', outcome: 'failed' },
      });
      throw error;
    }
    const command = verificationRunner.summarizeCommandResults(
      specResults.map((spec) => spec.verificationCommand).filter(Boolean)
    ) || {
      command: null,
      status: 'not_evaluated',
      reason: 'No verification command is configured for the attached specs.',
      output: '',
    };
    const sddResult = { specs: specResults, command, ranAt: new Date() };
    const emittedCommands = new Set();
    specResults.forEach((spec) => {
      const check = spec.verificationCommand;
      const commandText = String(check?.command || '').trim();
      if (!check || !commandText || emittedCommands.has(commandText)) return;
      emittedCommands.add(commandText);
      const outcome = check.status === 'pass'
        ? 'passed'
        : check.status === 'fail'
          ? 'failed'
          : 'not_evaluated';
      postProgress({
        status: 'running',
        phase: 'tool_result',
        message: `Verification command for ${spec.title || 'an attached specification'} ${outcome.replace('_', ' ')}`,
        metadata: {
          tool: 'verification command',
          specTitle: spec.title || verificationCommands.get(commandText) || '',
          outcome,
          exitCode: Number.isFinite(check.exitCode) ? check.exitCode : null,
          durationMs: Number.isFinite(check.durationMs) ? check.durationMs : null,
        },
      });
    });
    const verificationOutcome = !specs.length
      ? 'not_evaluated'
      : specResults.some((spec) => spec.verdict === 'fail' || spec.status === 'failing')
        ? 'failed'
        : specResults.some((spec) => spec.verdict === 'not_evaluated' || spec.status === 'partial')
          ? 'not_evaluated'
          : 'passed';
    postProgress({
      status: 'running',
      phase: 'tool_result',
      message: specs.length
        ? `Specification checks ${verificationOutcome.replace('_', ' ')}`
        : 'Specification checks were not run because no specs are attached',
      metadata: {
        tool: 'specification verification',
        outcome: verificationOutcome,
        specCount: specs.length,
        commandOutcome: command.status || 'not_evaluated',
      },
    });

    execution.status = 'awaiting_review';
    execution.filesChanged = filesChanged;
    execution.proposedChanges = changes.map((change) => ({
      path: change.path,
      action: change.action,
      language: change.language,
      content: change.content,
    }));
    execution.diffSummary = diffSummary;
    execution.summary = result.content || result.summary || '';
    execution.plan = extractPlanText(result.content);
    execution.validationResult = sddResult;
    execution.completedAt = new Date();
    setMetaValue(execution, 'planOnly', false);
    setMetaValue(execution, 'attemptsUsed', result.attemptsUsed);
    setMetaValue(execution, 'attemptSummary', agentRunner.describeAttempts(result.attempts));
    execution.logs = [
      ...(execution.logs || []),
      {
        timestamp: new Date(),
        message: `Agent execution completed (${changes.length} file(s) staged on ${execution.branch || 'branch'}) after ${result.attemptsUsed} attempt(s), awaiting approval`,
      },
    ].slice(-MAX_AGENT_LOG);
    execution.terminalLog.push({
      timestamp: new Date(),
      type: 'complete',
      message: 'Agent response and spec checks completed',
    });
    trimToLast(execution.terminalLog, MAX_AGENT_LOG);
    if (!(await isRunStillActive(executionId))) {
      return;
    }
    await execution.save();

    postProgress({
      status: 'awaiting_approval',
      phase: 'complete',
      message: 'Agent execution completed',
      sddVerification: sddResult,
    });
    parentPort.postMessage({
      type: 'complete',
      result: {
        ...result,
        filesChanged,
        diffSummary,
        staged,
      },
    });
  } catch (error) {
    try {
      const failureSet = {
        status: 'failed',
        summary: error.message,
        completedAt: new Date(),
        updatedAt: new Date(),
      };
      const failurePush = {
        logs: slicedPush({ timestamp: new Date(), message: `Agent worker error: ${error.message}` }, MAX_AGENT_LOG),
        terminalLog: slicedPush({ timestamp: new Date(), type: 'error', message: error.message }, MAX_AGENT_LOG),
      };
      if (typeof AgentExecution.updateOne === 'function') {
        await AgentExecution.updateOne(
          { _id: executionId, status: { $in: ['queued', 'idle', 'running'] } },
          { $set: failureSet, $push: failurePush }
        );
      } else if (typeof AgentExecution.findByIdAndUpdate === 'function') {
        await AgentExecution.findByIdAndUpdate(executionId, {
          ...failureSet,
          $push: failurePush,
        });
      }
    } catch (persistError) {
      console.error('[agent-worker] could not persist failure:', persistError.message);
    }
    parentPort.postMessage({ type: 'error', error: error.message });
  } finally {
    if (parentPort && mongoose.connection && mongoose.connection.readyState !== 0) {
      await mongoose.disconnect().catch(() => {});
    }
  }
}

if (parentPort) runAgent();

module.exports = {
  runAgent,
  extractPlan: extractPlanText,
  extractPlanText,
  priorAttemptFrom,
  metaValue,
};
