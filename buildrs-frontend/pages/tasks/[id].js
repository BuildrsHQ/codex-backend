import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import {
  ArrowLeft,
  ArrowUpRight,
  CalendarDays,
  Check,
  CheckCircle2,
  Clock3,
  ExternalLink,
  GitBranch,
  Loader2,
  MessageSquareText,
  Pencil,
  Save,
  ShieldCheck,
  UserRound,
  X,
} from 'lucide-react';
import AuthGuard from '../../components/AuthGuard';
import Sidebar from '../../components/Sidebar';
import Breadcrumbs from '../../components/Breadcrumbs';
import CustomSelect from '../../components/CustomSelect';
import BrandIcon from '../../components/BrandIcon';
import {
  AgentCoreGlyph,
  BlueprintRepoGlyph,
  PrioritySignalGlyph,
  ReadinessGaugeSvg,
  SpecContractGlyph,
} from '../../components/DashboardIcons';
import ModelSelect, { readModelPreference, saveModelPreference } from '../../components/ModelSelect';
import { useCurrentCompany } from '../../hooks/useCurrentCompany';
import { agentApi, apiFetch, peekApiCache, projectApi } from '../../lib/api';
import useProjectRealtime from '../../lib/useProjectRealtime';
import { subscribeRealtimeDomain } from '../../lib/realtimeClient';
import useAuthStore from '../../store/authStore';

const STATUS_LABELS = {
  backlog: 'To do',
  pending: 'To do',
  in_progress: 'In progress',
  'in-progress': 'In progress',
  in_review: 'Review',
  review: 'Review',
  blocked: 'Blocked',
  done: 'Done',
  completed: 'Done',
};

const PRIORITY_LABELS = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  critical: 'Critical',
  urgent: 'Urgent',
};

const REQUIREMENT_STATUS = {
  pass: { label: 'Verified', className: 'is-pass' },
  fail: { label: 'Failed', className: 'is-fail' },
  pending: { label: 'Pending', className: 'is-pending' },
  unknown: { label: 'Not checked', className: 'is-pending' },
};

function taskStatus(task) {
  return STATUS_LABELS[task?.status] || task?.status || 'To do';
}

// A task keeps its last agentSessionId after a failed/rejected run (for logs),
// but it is no longer an active session and must be re-delegatable.
const AGENT_TERMINAL_STATUSES = new Set(['failed', 'rejected', 'completed', 'approved']);

function agentIsActive(task) {
  if (!task?.agentSessionId) return false;
  return !AGENT_TERMINAL_STATUSES.has(task.agentExecution?.status);
}

function formatDate(value, options = { dateStyle: 'medium', timeStyle: 'short' }) {
  if (!value) return 'Not set';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Not set' : date.toLocaleString(undefined, options);
}

function getPullRequestUrl(task, project) {
  const storedUrl = task?.pullRequestUrl || task?.pullRequest?.html_url || task?.pullRequestId;
  if (typeof storedUrl === 'string' && /^https?:\/\//i.test(storedUrl)) {
    try {
      const url = new URL(storedUrl);
      if (url.protocol === 'https:' || url.protocol === 'http:') return url.href;
    } catch {
      return '';
    }
  }

  const repositoryUrl = project?.githubRepoUrl;
  const pullRequestNumber = String(task?.pullRequestId || '');
  if (repositoryUrl && /^\d+$/.test(pullRequestNumber)) {
    try {
      const url = new URL(repositoryUrl);
      if (url.protocol === 'https:' && url.hostname === 'github.com') {
        return `${url.origin}${url.pathname.replace(/\/+$/, '')}/pull/${pullRequestNumber}`;
      }
    } catch {
      return '';
    }
  }
  return '';
}

function TaskDetailSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading task details">
      <div className="space-y-3">
        <div className="h-4 w-56 animate-pulse rounded bg-white/[0.06]" />
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <div className="h-7 w-72 max-w-full animate-pulse rounded bg-white/[0.09]" />
            <div className="h-3.5 w-80 max-w-full animate-pulse rounded bg-white/[0.05]" />
          </div>
          <div className="h-6 w-24 animate-pulse rounded-full bg-white/[0.07]" />
        </div>
      </div>

      <div className="flex items-center gap-3 rounded-lg border border-white/[0.08] bg-[#0f1521] px-4 py-3">
        <div className="h-9 w-9 shrink-0 animate-pulse rounded-full bg-white/[0.07]" />
        <div className="flex-1 space-y-2">
          <div className="h-3.5 w-32 animate-pulse rounded bg-white/[0.08]" />
          <div className="h-3 w-72 max-w-full animate-pulse rounded bg-white/[0.05]" />
        </div>
        <div className="h-2 w-28 animate-pulse rounded-full bg-white/[0.08]" />
      </div>

      <div className="tsk-detail-grid">
        <div className="tsk-detail-main-column">
          {[0, 1, 2, 3].map((panel) => (
            <section key={panel} className="tsk-detail-panel space-y-3">
              <div className="flex items-center justify-between border-b border-white/[0.07] pb-2.5">
                <div className="space-y-1.5">
                  <div className="h-4 w-32 animate-pulse rounded bg-white/[0.08]" />
                  <div className="h-2.5 w-48 animate-pulse rounded bg-white/[0.05]" />
                </div>
                <div className="h-4 w-16 animate-pulse rounded bg-white/[0.06]" />
              </div>
              <div className="space-y-2">
                <div className="h-3 w-full animate-pulse rounded bg-white/[0.06]" />
                <div className="h-3 w-5/6 animate-pulse rounded bg-white/[0.05]" />
                <div className="h-3 w-2/3 animate-pulse rounded bg-white/[0.04]" />
              </div>
            </section>
          ))}
        </div>
        <aside className="tsk-detail-aside">
          {[0, 1, 2].map((panel) => (
            <section key={panel} className="tsk-detail-panel space-y-3">
              <div className="h-4 w-28 animate-pulse rounded bg-white/[0.08]" />
              <div className="space-y-2.5">
                <div className="h-3 w-full animate-pulse rounded bg-white/[0.05]" />
                <div className="h-3 w-4/5 animate-pulse rounded bg-white/[0.06]" />
                <div className="h-3 w-3/4 animate-pulse rounded bg-white/[0.05]" />
              </div>
            </section>
          ))}
        </aside>
      </div>
    </div>
  );
}

export default function TaskDetails() {
  const router = useRouter();
  const user = useAuthStore((state) => state.user);
  const subscription = useAuthStore((state) => state.subscription);
  const { selectedCompany } = useCurrentCompany();
  const taskId = typeof router.query.id === 'string' ? router.query.id : '';
  const cachedTask = taskId ? peekApiCache(`/api/projects/tasks/${taskId}`)?.task : null;
  const cachedProjects = peekApiCache('/api/projects')?.projects;
  const [task, setTask] = useState(() => (
    cachedTask ? { ...cachedTask, id: String(cachedTask.id || cachedTask._id) } : null
  ));
  const [projects, setProjects] = useState(() => (Array.isArray(cachedProjects) ? cachedProjects : []));
  const [specs, setSpecs] = useState([]);
  const [loading, setLoading] = useState(() => !cachedTask);
  const hasLoadedTaskRef = useRef(Boolean(cachedTask));
  const [error, setError] = useState('');
  const [projectsError, setProjectsError] = useState('');
  const [specsError, setSpecsError] = useState('');
  const [actionError, setActionError] = useState('');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({ title: '', description: '', status: '', priority: '' });
  const [saving, setSaving] = useState(false);
  const [delegating, setDelegating] = useState(false);
  const [delegateOpen, setDelegateOpen] = useState(false);
  const [modelChoice, setModelChoice] = useState(null);
  const [delegateNote, setDelegateNote] = useState('');
  const [stopping, setStopping] = useState(false);
  const [criteriaBusy, setCriteriaBusy] = useState('');
  const [criteriaError, setCriteriaError] = useState('');
  const loadSequence = useRef(0);

  const loadTask = useCallback(async ({ silent = false } = {}) => {
    if (!taskId) return;
    const sequence = ++loadSequence.current;
    if (!silent && !hasLoadedTaskRef.current) {
      setLoading(true);
    }
    setError('');
    setProjectsError('');
    try {
      const taskResult = await projectApi.getTask(taskId, silent ? { forceRefresh: true } : undefined);
      if (taskResult.success === false || !taskResult.task) {
        throw new Error(taskResult.message || 'Task not found.');
      }
      if (sequence !== loadSequence.current) return;
      hasLoadedTaskRef.current = true;
      setTask({ ...taskResult.task, id: String(taskResult.task.id || taskResult.task._id) });
      try {
        const projectResult = await projectApi.list();
        if (sequence !== loadSequence.current) return;
        setProjects(projectResult.projects || []);
        setProjectsError('');
      } catch (projectError) {
        if (sequence !== loadSequence.current) return;
        setProjects([]);
        setProjectsError(projectError.message || 'Could not load project details.');
      }
    } catch (loadError) {
      if (sequence === loadSequence.current && !hasLoadedTaskRef.current) {
        setError(loadError.message || 'Could not load this task.');
      }
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  }, [taskId]);

  useEffect(() => {
    if (router.isReady) loadTask();
  }, [router.isReady, loadTask]);

  useProjectRealtime({
    onAgentStatus: (payload) => {
      if (!taskId) return;
      const normalizedStatus = payload.status === 'awaiting_review' ? 'awaiting_approval' : payload.status;
      setTask((current) => {
        if (!current) return current;
        const matches = (current.agentSessionId && String(current.agentSessionId) === String(payload.executionId))
          || (payload.taskId && String(current.id) === String(payload.taskId));
        if (!matches) return current;
        return {
          ...current,
          ...(normalizedStatus === 'approved' || normalizedStatus === 'completed' ? { status: 'done' } : {}),
          agentExecution: {
            ...current.agentExecution,
            status: normalizedStatus,
            error: normalizedStatus === 'failed' ? (payload.summary || current.agentExecution?.error || '') : '',
          },
        };
      });
      loadTask({ silent: true });
    },
    onAgentProgress: (payload) => {
      if (!payload || payload.ephemeral || !payload.message) return;
      setTask((current) => {
        if (!current || String(current.agentSessionId) !== String(payload.executionId)) return current;
        const prevLogs = current.agentExecution?.logs || [];
        return {
          ...current,
          agentExecution: {
            ...current.agentExecution,
            logs: [...prevLogs, { timestamp: payload.timestamp || new Date().toISOString(), message: payload.message }].slice(-30),
          },
        };
      });
    },
    onProjectUpdate: (payload) => {
      if (!taskId || (payload?.taskId && String(payload.taskId) !== String(taskId))) return;
      loadTask({ silent: true });
    },
  });

  useEffect(() => {
    if (!taskId) return undefined;
    return subscribeRealtimeDomain(['tasks', 'agents', 'specs'], () => {
      loadTask({ silent: true });
    });
  }, [taskId, loadTask]);

  useEffect(() => {
    setModelChoice(readModelPreference());
  }, []);

  useEffect(() => {
    if (!task?.agentSessionId || !['queued', 'running'].includes(task.agentExecution?.status)) return undefined;
    let active = true;
    const refreshExecution = async () => {
      try {
        const result = await agentApi.status(task.id, { noCache: true });
        if (!active || result.success === false || !result.execution) return;
        const execution = result.execution;
        const lastFailure = [...(execution.terminalLog || [])].reverse()
          .find((entry) => entry.type === 'error')?.message;
        setTask((current) => current ? ({
          ...current,
          agentExecution: {
            ...current.agentExecution,
            status: execution.status === 'awaiting_review' ? 'awaiting_approval' : execution.status,
            error: execution.status === 'failed' ? (execution.summary || lastFailure || 'The agent stopped without a detailed error.') : '',
            logs: execution.logs || current.agentExecution?.logs || [],
          },
        }) : current);
      } catch (statusError) {
        console.error('Could not refresh delegated agent status:', statusError.message);
      }
    };
    refreshExecution();
    const intervalId = setInterval(refreshExecution, 5000);
    return () => {
      active = false;
      clearInterval(intervalId);
    };
  }, [task?.agentSessionId, task?.agentExecution?.status, task?.id]);

  useEffect(() => {
    let active = true;
    const projectId = String(task?.projectId?._id || task?.projectId || '');
    if (!projectId) {
      setSpecs([]);
      setSpecsError('');
      return () => { active = false; };
    }

    apiFetch(`/api/v1/specs/project/${projectId}`)
      .then((result) => {
        if (active) {
          setSpecs(result.specs || []);
          setSpecsError('');
        }
      })
      .catch((loadError) => {
        if (active) {
          setSpecs([]);
          setSpecsError(loadError.message || 'Could not load linked specifications.');
        }
      });
    return () => { active = false; };
  }, [task?.projectId]);

  const projectId = String(task?.projectId?._id || task?.projectId || '');
  const project = projects.find((item) => String(item.id || item._id) === projectId);
  const linkedSpecs = useMemo(
    () => specs.filter((spec) => (task?.specIds || []).some((id) => String(id?._id || id) === String(spec._id))),
    [specs, task?.specIds]
  );
  const requirements = useMemo(
    () => linkedSpecs.flatMap((spec) => (spec.requirements || []).map((requirement) => ({ ...requirement, specTitle: spec.title, specKey: spec._id }))),
    [linkedSpecs]
  );
  const checkedCriteria = useMemo(() => new Set((task?.checkedCriteria || []).map(String)), [task?.checkedCriteria]);
  const checkedRequirements = requirements.filter((requirement) => checkedCriteria.has(`${requirement.specKey}:${requirement.id}`)).length;
  const readiness = requirements.length ? Math.round((checkedRequirements / requirements.length) * 100) : 0;
  const pullRequestUrl = getPullRequestUrl(task, project);
  const assigneeName = task?.assigneeName || task?.assignee?.fullName || task?.assignee?.name || '';
  const userName = user?.fullName || user?.name || 'You';
  const activity = useMemo(() => {
    const entries = [];
    if (task?.createdAt) {
      entries.push({
        id: 'created',
        message: 'Task created',
        timestamp: task.createdAt,
        icon: CheckCircle2,
      });
    }
    (task?.agentExecution?.logs || []).forEach((log, index) => {
      entries.push({
        id: `agent-${index}`,
        message: log.message || 'Agent execution update',
        timestamp: log.timestamp || task.updatedAt,
        icon: AgentCoreGlyph,
      });
    });
    if (task?.updatedAt && task.updatedAt !== task.createdAt && !(task?.agentExecution?.logs || []).length) {
      entries.push({
        id: 'updated',
        message: 'Task details updated',
        timestamp: task.updatedAt,
        icon: Pencil,
      });
    }
    return entries.sort((left, right) => new Date(right.timestamp || 0) - new Date(left.timestamp || 0));
  }, [task]);

  const beginEdit = () => {
    setDraft({
      title: task.title || '',
      description: task.description || '',
      status: task.status || 'backlog',
      priority: task.priority || 'medium',
    });
    setEditing(true);
    setActionError('');
  };

  const saveChanges = async (event) => {
    event.preventDefault();
    const title = draft.title.trim();
    if (!title) {
      setActionError('Task title is required.');
      return;
    }

    setSaving(true);
    setActionError('');
    try {
      const result = await apiFetch(`/api/projects/tasks/${task.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          title,
          description: draft.description,
          status: draft.status,
          priority: draft.priority,
        }),
      });
      if (result.success === false || !result.task) {
        throw new Error(result.message || 'Could not save task changes.');
      }
      setTask((current) => ({ ...current, ...result.task, id: String(result.task.id || result.task._id || current.id) }));
      setEditing(false);
    } catch (saveError) {
      setActionError(saveError.message || 'Could not save task changes.');
    } finally {
      setSaving(false);
    }
  };

  // The tick is saved per task, so it needs the real task id. Update the UI
  // first and roll back if the write fails so the checkbox never lies.
  const toggleCriterion = async (specId, requirementId) => {
    if (!task) return;
    const key = `${specId}:${requirementId}`;
    const checked = !checkedCriteria.has(key);
    setCriteriaError('');
    setCriteriaBusy(key);
    setTask((current) => {
      if (!current) return current;
      const next = new Set(current.checkedCriteria || []);
      if (checked) next.add(key); else next.delete(key);
      return { ...current, checkedCriteria: [...next] };
    });
    try {
      const result = await projectApi.setCriterion(task.id, { specId, requirementId, checked });
      if (result.success === false) throw new Error(result.message || 'Could not save this check.');
      if (result.task?.checkedCriteria) {
        setTask((current) => current ? { ...current, checkedCriteria: result.task.checkedCriteria } : current);
      }
    } catch (saveError) {
      setTask((current) => {
        if (!current) return current;
        const reverted = new Set(current.checkedCriteria || []);
        if (checked) reverted.delete(key); else reverted.add(key);
        return { ...current, checkedCriteria: [...reverted] };
      });
      setCriteriaError(saveError.message || 'Could not save this check.');
    } finally {
      setCriteriaBusy('');
    }
  };

  const delegateTask = async () => {
    const workspaceId = selectedCompany?._id || selectedCompany?.id || task?.companyId?._id || task?.companyId || undefined;
    setDelegating(true);
    setActionError('');
    try {
      const { tasks: allTasks = [] } = await projectApi.listTasks();
      const unresolvedBlockers = (task.blockedBy || []).some((blocker) => {
        const blockerId = String(blocker?._id || blocker);
        const linkedTask = allTasks.find((item) => String(item.id || item._id) === blockerId);
        return linkedTask && !['done', 'completed', 'archived'].includes(linkedTask.status);
      });
      if (unresolvedBlockers) {
        setActionError('Resolve blocking tasks from the task board before delegating.');
        return;
      }

      const result = await apiFetch('/api/v1/agent/delegate', {
        method: 'POST',
        timeoutMs: 120000,
        body: JSON.stringify({
          taskId: task.id,
          workspaceId,
          specIds: task.specIds || [],
          summary: delegateNote.trim(),
          provider: modelChoice?.provider,
          model: modelChoice?.model,
        }),
      });
      if (result.success === false) throw new Error(result.message || 'Could not delegate this task.');
      setDelegateOpen(false);
      setDelegateNote('');
      await loadTask();
    } catch (delegateError) {
      setActionError(delegateError.message || 'Could not delegate this task.');
    } finally {
      setDelegating(false);
    }
  };

  const stopAgent = async () => {
    if (!task?.agentSessionId) return;
    if (!window.confirm('Stop this agent run? Unmerged work in the sandbox will be discarded.')) return;
    setStopping(true);
    setActionError('');
    try {
      const result = await agentApi.cancel(task.agentSessionId);
      if (result.success === false) throw new Error(result.message || 'Could not stop this agent run.');
      await loadTask();
    } catch (stopError) {
      setActionError(stopError.message || 'Could not stop this agent run.');
    } finally {
      setStopping(false);
    }
  };

  const openDelegateModal = () => {
    setDelegateNote('');
    setActionError('');
    setDelegateOpen(true);
  };

  const handleSaveKeyDown = (event) => {
    if (event.key === 'Escape') setEditing(false);
  };

  const agentActive = agentIsActive(task);
  const canDelegate = Boolean(task) && !agentActive && task.status !== 'blocked';
  const delegateLabel = agentActive
    ? 'Agent assigned'
    : task?.agentSessionId
      ? 'Retry agent'
      : 'Delegate to AI';

  return (
    <AuthGuard>
      <Head>
        <title>{task?.title ? `${task.title} - BuildrsHQ` : 'Task Details - BuildrsHQ'}</title>
        <link rel="icon" href="/buildrs.png" />
      </Head>
      <div className="workspace-container tsk-workspace-shell">
        <Sidebar user={user} subscription={subscription} />
        <main className="workspace-main">
          <header className="workspace-header tsk-detail-header">
            <div className="tsk-detail-header-title">
              <Link href="/tasks" className="tsk-back-link" aria-label="Back to tasks">
                <ArrowLeft className="w-4 h-4" />
              </Link>
              <h1>Task Details</h1>
            </div>
            <div className="tsk-detail-header-actions">
              <a
                className={`tsk-review-pr ${pullRequestUrl ? '' : 'is-disabled'}`}
                href={pullRequestUrl || undefined}
                target={pullRequestUrl ? '_blank' : undefined}
                rel={pullRequestUrl ? 'noreferrer' : undefined}
                aria-disabled={!pullRequestUrl}
                title={pullRequestUrl ? 'Open the linked pull request' : 'No pull request is linked to this task'}
                onClick={(event) => { if (!pullRequestUrl) event.preventDefault(); }}
              >
                Review PR
                {pullRequestUrl && <ExternalLink className="w-3.5 h-3.5" />}
              </a>
              {agentActive && (
                <button type="button" className="tsk-stop-agent" onClick={stopAgent} disabled={stopping} title="Stop the running agent session">
                  {stopping ? <Loader2 className="w-4 h-4 animate-spin" /> : <X className="w-4 h-4" />}
                  {stopping ? 'Stopping' : 'Stop agent'}
                </button>
              )}
              <button type="button" className="btn-workspace btn-primary" onClick={openDelegateModal} disabled={delegating || !canDelegate} title={agentActive ? 'This task already has an active agent session' : task?.status === 'blocked' ? 'Blocked tasks cannot be delegated' : undefined}>
                {delegating ? <Loader2 className="w-4 h-4 animate-spin" /> : <AgentCoreGlyph className="w-4 h-4" />}
                {delegating ? 'Delegating' : delegateLabel}
              </button>
            </div>
          </header>

          <div className="workspace-content tsk-detail-content">
            {actionError && <div className="std-alert std-alert-error tsk-detail-alert">{actionError}<button type="button" className="ml-auto" onClick={() => setActionError('')} aria-label="Dismiss error"><X className="w-4 h-4" /></button></div>}
            {task?.agentExecution?.status === 'failed' && (
              <div className="std-alert std-alert-error tsk-detail-alert" role="alert">
                <AgentCoreGlyph className="h-4 w-4 flex-shrink-0" />
                <span className="flex-1">Agent execution failed: {task.agentExecution.error || 'No failure details were saved.'}</span>
                {task.agentSessionId && <Link href={`/ai-agents?executionId=${task.agentSessionId}`} className="text-xs underline">Open run logs</Link>}
                <button type="button" className="text-xs underline whitespace-nowrap" onClick={openDelegateModal} disabled={delegating || task.status === 'blocked'}>
                  {delegating ? 'Retrying…' : 'Retry agent'}
                </button>
              </div>
            )}
            {loading ? (
              <TaskDetailSkeleton />
            ) : error ? (
              <div className="tsk-detail-state is-error">
                <p>{error}</p>
                <button type="button" className="btn-workspace btn-secondary" onClick={loadTask}>Try again</button>
              </div>
            ) : task ? (
              <>
                <div className="tsk-detail-intro">
                  <div className="tsk-detail-breadcrumb">
                    <Breadcrumbs items={[{ label: 'Tasks', href: '/tasks' }, { label: task.title || 'Task' }]}>
                      <li>
                        <span className={`tsk-detail-status status-${String(task.status || 'backlog').replace(/_/g, '-')}`}>{taskStatus(task)}</span>
                      </li>
                    </Breadcrumbs>
                  </div>
                  <div className="tsk-detail-title-row">
                    <div>
                      <h2>{task.title}</h2>
                      <p>Track the scope, linked work, and review progress for this task.</p>
                    </div>
                    <span className={`tsk-priority-pill priority-${task.priority || 'medium'}`}>{PRIORITY_LABELS[task.priority] || task.priority || 'Medium'} priority</span>
                  </div>
                </div>

                <section className={`tsk-readiness ${requirements.length && readiness === 100 ? 'is-ready' : ''}`}>
                  {requirements.length ? (
                    <ReadinessGaugeSvg percent={readiness} size={46} />
                  ) : (
                    <div className="tsk-readiness-icon"><SpecContractGlyph className="w-4 h-4" /></div>
                  )}
                  <div className="tsk-readiness-copy">
                    <strong>{requirements.length ? (readiness === 100 ? 'Ready for review' : 'Review readiness') : 'Task overview'}</strong>
                    <span>{requirements.length ? `${checkedRequirements} of ${requirements.length} linked acceptance checks confirmed.` : 'Review linked specs and implementation details before moving this task forward.'}</span>
                  </div>
                  <div className="tsk-readiness-progress">
                    <span>{requirements.length ? `${readiness}%` : '—'}</span>
                    <div><span style={{ width: `${readiness}%` }} /></div>
                  </div>
                </section>

                {specsError && <div className="std-alert std-alert-error tsk-detail-alert">{specsError}</div>}
                {projectsError && <div className="std-alert std-alert-error tsk-detail-alert">{projectsError}</div>}

                <div className="tsk-detail-grid">
                  <div className="tsk-detail-main-column">
                    <section className="tsk-detail-panel tsk-overview-panel">
                      <header className="tsk-panel-header">
                        <div><h3>Overview</h3><span>Task summary and implementation context</span></div>
                        {!editing && <button type="button" className="tsk-edit-button" onClick={beginEdit}><Pencil className="w-3.5 h-3.5" /> Edit</button>}
                      </header>
                      {editing ? (
                        <form className="tsk-edit-form" onSubmit={saveChanges} onKeyDown={handleSaveKeyDown}>
                          <label>Title<input value={draft.title} onChange={(event) => setDraft((current) => ({ ...current, title: event.target.value }))} required maxLength={180} /></label>
                          <label>Description<textarea value={draft.description} onChange={(event) => setDraft((current) => ({ ...current, description: event.target.value }))} rows={4} /></label>
                          <div className="tsk-edit-fields">
                            <div className="flex flex-col gap-1.5 text-[12px] font-medium text-[#cbd5e1]">
                              <span>Status</span>
                              <CustomSelect
                                ariaLabel="Task status"
                                value={draft.status}
                                onChange={(val) => setDraft((current) => ({ ...current, status: val }))}
                                options={[
                                  { value: 'backlog', label: 'To do' },
                                  { value: 'in_progress', label: 'In progress' },
                                  { value: 'in_review', label: 'Review' },
                                  { value: 'blocked', label: 'Blocked' },
                                  { value: 'done', label: 'Done' },
                                ]}
                              />
                            </div>
                            <div className="flex flex-col gap-1.5 text-[12px] font-medium text-[#cbd5e1]">
                              <span>Priority</span>
                              <CustomSelect
                                ariaLabel="Task priority"
                                value={draft.priority}
                                onChange={(val) => setDraft((current) => ({ ...current, priority: val }))}
                                options={[
                                  { value: 'low', label: 'Low' },
                                  { value: 'medium', label: 'Medium' },
                                  { value: 'high', label: 'High' },
                                  { value: 'critical', label: 'Critical' },
                                  { value: 'urgent', label: 'Urgent' },
                                ]}
                              />
                            </div>
                          </div>
                          <div className="tsk-edit-actions">
                            <button type="button" className="tsk-edit-cancel" onClick={() => setEditing(false)} disabled={saving}>Cancel</button>
                            <button type="submit" className="btn-workspace btn-primary" disabled={saving}>{saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Save changes</button>
                          </div>
                        </form>
                      ) : (
                        <>
                          <p className="tsk-overview-description">{task.description || 'No description has been added to this task yet.'}</p>
                          {(task.figmaNodeId || task.figmaFileKey) && <div className="tsk-implementation-note"><BrandIcon platform="figma" className="w-3.5 h-3.5 text-[#a4edf0]" /><span>Figma frame linked: <code>{task.figmaNodeName || task.figmaNodeId || task.figmaFileName}</code>{task.figmaFileKey ? ' — delegated agents receive its exact layout, colors, typography and copy.' : ' — add the Figma file on the task to give agents the design.'}</span></div>}
                        </>
                      )}
                    </section>

                    <section className="tsk-detail-panel">
                      <header className="tsk-panel-header">
                        <div><h3>Acceptance criteria</h3><span>Requirements from linked specifications — tick what you have confirmed</span></div>
                        <span className="tsk-panel-count">{requirements.length ? `${checkedRequirements} / ${requirements.length} complete` : 'No checks linked'}</span>
                      </header>
                      {criteriaError && <div className="std-alert std-alert-error tsk-detail-alert">{criteriaError}</div>}
                      {requirements.length ? (
                        <ul className="tsk-requirement-list">
                          {requirements.map((requirement) => {
                            const status = REQUIREMENT_STATUS[requirement.status] || REQUIREMENT_STATUS.unknown;
                            const requirementKey = `${requirement.specKey}:${requirement.id}`;
                            const checked = checkedCriteria.has(requirementKey);
                            const busy = criteriaBusy === requirementKey;
                            return <li key={`${requirement.specKey}-${requirement.id}`} className={checked ? 'is-checked' : ''}>
                              <label className="tsk-requirement-toggle">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  disabled={busy}
                                  onChange={() => toggleCriterion(requirement.specKey, requirement.id)}
                                  aria-label={`Mark "${requirement.text}" as confirmed`}
                                />
                                <span className="tsk-requirement-icon">{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : checked ? <Check className="w-3.5 h-3.5" /> : null}</span>
                                <span className="tsk-requirement-copy"><strong>{requirement.text}</strong><small>{requirement.specTitle} · {requirement.id}</small></span>
                              </label>
                              <span className={`tsk-requirement-status ${status.className}`}>{status.label}</span>
                            </li>;
                          })}
                        </ul>
                      ) : (
                        <div className="tsk-panel-empty">{specsError ? 'Acceptance checks could not be loaded.' : 'Attach a spec with requirements to track acceptance checks here.'}</div>
                      )}
                    </section>

                    <section className="tsk-detail-panel">
                      <header className="tsk-panel-header"><div><h3>Linked work</h3><span>Specifications and code references attached to this task</span></div></header>
                      <div className="tsk-linked-work">
                        {linkedSpecs.map((spec) => <Link className="tsk-linked-card" href={`/workspace/specs/${spec._id}`} key={spec._id}>
                          <span className="tsk-linked-card-icon is-purple"><SpecContractGlyph className="w-4 h-4" /></span>
                          <span className="tsk-linked-card-copy"><b>SPEC</b><strong>{spec.title}</strong><small>{spec.specId || spec.status || 'Specification'}</small></span>
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </Link>)}
                        {task.figmaFileKey ? <Link className="tsk-linked-card" href={{ pathname: '/figma', query: task.figmaNodeId ? { file: task.figmaFileKey, node: task.figmaNodeId } : { file: task.figmaFileKey } }}>
                          <span className="tsk-linked-card-icon is-cyan"><BrandIcon platform="figma" className="w-4 h-4 text-[#a4edf0]" /></span>
                          <span className="tsk-linked-card-copy"><b>FIGMA</b><strong>{task.figmaNodeName || 'Design frame'}</strong><small>{task.figmaFileName || task.figmaNodeId || 'Whole file'}</small></span>
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </Link> : task.figmaNodeId && <div className="tsk-linked-card">
                          <span className="tsk-linked-card-icon is-cyan"><BrandIcon platform="figma" className="w-4 h-4 text-[#a4edf0]" /></span>
                          <span className="tsk-linked-card-copy"><b>FIGMA</b><strong>Design frame</strong><small>{task.figmaNodeId}</small></span>
                        </div>}
                        {task.pullRequestId && pullRequestUrl && <a className="tsk-linked-card" href={pullRequestUrl} target="_blank" rel="noreferrer">
                          <span className="tsk-linked-card-icon is-blue"><GitBranch className="w-4 h-4" /></span>
                          <span className="tsk-linked-card-copy"><b>PULL REQUEST</b><strong>Review changes</strong><small>{task.branch || `Pull request ${task.pullRequestId}`}</small></span>
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </a>}
                        {task.branch && !task.pullRequestId && <div className="tsk-linked-card">
                          <span className="tsk-linked-card-icon is-blue"><GitBranch className="w-4 h-4" /></span>
                          <span className="tsk-linked-card-copy"><b>BRANCH</b><strong>{task.branch}</strong><small>Task branch</small></span>
                        </div>}
                        {!linkedSpecs.length && !task.figmaNodeId && !task.pullRequestId && !task.branch && <div className="tsk-panel-empty">No specifications, designs, or code references linked yet.</div>}
                      </div>
                    </section>

                    <section className="tsk-detail-panel">
                      <header className="tsk-panel-header"><div><h3>Activity</h3><span>Task and agent execution updates</span></div><span className="tsk-panel-count">{activity.length} {activity.length === 1 ? 'event' : 'events'}</span></header>
                      {activity.length ? <div className="tsk-activity-list">
                        {activity.map((entry) => {
                          const Icon = entry.icon;
                          return <div className="tsk-activity-item" key={entry.id}>
                            <span className="tsk-activity-icon"><Icon className="w-3.5 h-3.5" /></span>
                            <div className="tsk-activity-copy"><strong>{entry.message}</strong><span>{entry.id.startsWith('agent-') ? 'Buildrs Agent' : userName}</span></div>
                            <time>{formatDate(entry.timestamp, { dateStyle: 'short', timeStyle: 'short' })}</time>
                          </div>;
                        })}
                      </div> : <div className="tsk-panel-empty">No activity has been recorded for this task yet.</div>}
                    </section>
                  </div>

                  <aside className="tsk-detail-aside">
                    <section className="tsk-detail-panel tsk-task-facts">
                      <header className="tsk-panel-header"><div><h3>Task details</h3></div></header>
                      <dl>
                        <div><dt><CheckCircle2 />Status</dt><dd><span className={`tsk-fact-status status-${String(task.status || 'backlog').replace(/_/g, '-')}`}>{taskStatus(task)}</span></dd></div>
                        <div><dt><PrioritySignalGlyph priority={task.priority || 'medium'} />Priority</dt><dd className={`priority-text-${task.priority || 'medium'}`}>{PRIORITY_LABELS[task.priority] || task.priority || 'Medium'}</dd></div>
                        <div><dt><UserRound />Assignee</dt><dd>{assigneeName || 'Unassigned'}</dd></div>
                        <div><dt><UserRound />Reviewer</dt><dd>Not assigned</dd></div>
                        <div><dt><CalendarDays />Due date</dt><dd>{formatDate(task.dueDate, { dateStyle: 'medium' })}</dd></div>
                        <div><dt><BlueprintRepoGlyph />Project</dt><dd>{project?.name || 'No project'}</dd></div>
                        <div><dt><GitBranch />Branch</dt><dd className="tsk-fact-branch">{task.branch || 'Not created'}</dd></div>
                      </dl>
                      {!!task.labels?.length && <div className="tsk-label-list">{task.labels.map((label) => <span key={label}>{label}</span>)}</div>}
                    </section>

                    <section className="tsk-detail-panel tsk-review-checks">
                      <header className="tsk-panel-header"><div><h3>Review checks</h3></div></header>
                      <div className="tsk-review-check-row"><span>Acceptance checks</span><b>{checkedRequirements} / {requirements.length}</b></div>
                      <div className="tsk-review-check-row"><span>Linked specifications</span><b>{linkedSpecs.length}</b></div>
                      <div className="tsk-review-check-row"><span>Agent execution</span><b className={task.agentSessionId ? 'is-check-active' : ''}>{task.agentSessionId ? task.agentExecution?.status || 'Active' : 'Not started'}</b></div>
                      {requirements.length > 0 && <div className="tsk-review-meter"><span style={{ width: `${readiness}%` }} /></div>}
                    </section>

                    <section className="tsk-detail-panel tsk-participants">
                      <header className="tsk-panel-header"><div><h3>Participants</h3></div><UserRound className="w-4 h-4" /></header>
                      <div className="tsk-participant-row">
                        <span className="tsk-participant-avatar">{(assigneeName || '?').slice(0, 1).toUpperCase()}</span>
                        <span><strong>{assigneeName || 'No assignee'}</strong><small>Assignee</small></span>
                      </div>
                      {task.agentSessionId && <div className="tsk-participant-row">
                        <span className="tsk-participant-avatar is-agent"><AgentCoreGlyph className="w-3.5 h-3.5" /></span>
                        <span><strong>Buildrs Agent</strong><small>{task.agentExecution?.status || 'Assigned'}</small></span>
                      </div>}
                      {task.agentSessionId && <Link className="tsk-open-session" href={`/ai-agents?executionId=${task.agentSessionId}`}>Open agent session <ExternalLink className="w-3.5 h-3.5" /></Link>}
                    </section>

                    <section className="tsk-detail-panel tsk-task-timestamps">
                      <div><Clock3 className="w-3.5 h-3.5" /><span>Created</span><time>{formatDate(task.createdAt, { dateStyle: 'medium' })}</time></div>
                      {task.updatedAt && <div><Pencil className="w-3.5 h-3.5" /><span>Updated</span><time>{formatDate(task.updatedAt, { dateStyle: 'medium' })}</time></div>}
                      {task.description && <div><MessageSquareText className="w-3.5 h-3.5" /><span>Description</span><time>Added</time></div>}
                    </section>
                  </aside>
                </div>
              </>
            ) : null}
          </div>
        </main>

        {delegateOpen && task && (
          <div
            className="tsk-delegate-overlay"
            role="presentation"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget && !delegating) setDelegateOpen(false);
            }}
          >
            <section className="tsk-delegate-modal" role="dialog" aria-modal="true" aria-labelledby="tsk-delegate-title">
              <header className="tsk-delegate-header">
                <div>
                  <h2 id="tsk-delegate-title">Delegate to AI</h2>
                  <p>Give your agent the context it needs to finish this task.</p>
                </div>
                <button type="button" className="tsk-delegate-close" onClick={() => setDelegateOpen(false)} disabled={delegating} aria-label="Close delegate dialog">
                  <X className="w-4 h-4" />
                </button>
              </header>

              <div className="tsk-delegate-task">
                <span className="tsk-delegate-task-project">{project?.name || 'No project'}</span>
                <div className="tsk-delegate-task-title">
                  <strong>{task.title}</strong>
                  <span className={`tsk-detail-status status-${String(task.status || 'backlog').replace(/_/g, '-')}`}>{taskStatus(task)}</span>
                </div>
                <small>{task.branch || 'Branch is created when the agent starts'}</small>
              </div>

              <ModelSelect
                id="tsk-delegate-model"
                value={modelChoice}
                disabled={delegating}
                onChange={(next) => {
                  setModelChoice(next);
                  saveModelPreference(next);
                }}
                hint="The model this agent run uses. Later runs reuse the same pick."
              />

              <label className="tsk-delegate-field">
                Additional information
                <textarea
                  value={delegateNote}
                  onChange={(event) => setDelegateNote(event.target.value)}
                  rows={4}
                  maxLength={2000}
                  placeholder="Anything the agent should know: edge cases, rollout notes, files to leave untouched."
                  disabled={delegating}
                />
              </label>
              <p className="tsk-delegate-hint">The task brief, acceptance criteria, and linked context are included automatically.</p>

              <div className="tsk-delegate-context">
                <p className="tsk-delegate-eyebrow">Linked context · included with this task</p>
                {linkedSpecs.map((spec) => (
                  <div className="tsk-delegate-context-row" key={spec._id}>
                    <SpecContractGlyph className="w-4 h-4" />
                    <span>{spec.title}</span>
                    <small>{spec.specId || spec.status || 'Specification'}</small>
                  </div>
                ))}
                {task.figmaFileKey && (
                  <div className="tsk-delegate-context-row">
                    <BrandIcon platform="figma" className="w-4 h-4 text-[#a4edf0]" />
                    <span>{task.figmaNodeName || 'Design frame'}</span>
                    <small>{task.figmaFileName || task.figmaNodeId || 'Figma'}</small>
                  </div>
                )}
                {task.pullRequestId && (
                  <div className="tsk-delegate-context-row">
                    <GitBranch className="w-4 h-4" />
                    <span>{task.branch || 'Linked pull request'}</span>
                    <small>#{task.pullRequestId}</small>
                  </div>
                )}
                {!linkedSpecs.length && !task.figmaFileKey && !task.pullRequestId && (
                  <p className="tsk-delegate-empty">No specs, designs, or pull requests are linked to this task yet.</p>
                )}
              </div>

              {actionError && <div className="std-alert std-alert-error tsk-delegate-alert">{actionError}</div>}

              <p className="tsk-delegate-note">
                <ShieldCheck className="w-4 h-4" />
                The agent can propose changes. Review is required before merging.
              </p>

              <footer className="tsk-delegate-actions">
                <button type="button" className="tsk-delegate-cancel" onClick={() => setDelegateOpen(false)} disabled={delegating}>Cancel</button>
                <button type="button" className="btn-workspace btn-primary" onClick={delegateTask} disabled={delegating || task.status === 'blocked'}>
                  {delegating ? <Loader2 className="w-4 h-4 animate-spin" /> : <AgentCoreGlyph className="w-4 h-4" />}
                  {delegating ? 'Delegating' : 'Delegate Now'}
                </button>
              </footer>
            </section>
          </div>
        )}
      </div>
    </AuthGuard>
  );
}
