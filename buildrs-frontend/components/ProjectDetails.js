import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileCode2,
  GitBranch,
  Plus,
  RefreshCw,
} from 'lucide-react';
import BrandIcon from './BrandIcon';
import {
  AgentCoreGlyph,
  DeployPipelineGlyph,
  ProjectConfigGlyph,
  ProjectMarkGlyph,
  ReadinessGaugeSvg,
  SpecContractGlyph,
} from './DashboardIcons';
import { agentApi, apiFetch, peekApiCache, projectApi } from '../lib/api';
import {
  agentRunMatchesProject,
  computeLatestTimestamp,
  deploymentMatchesProject,
  normalizeId,
} from '../lib/projectMetrics';
import { applyDeploymentPatch } from '../lib/useDeploymentRealtime';
import useProjectRealtime from '../lib/useProjectRealtime';
import { subscribeRealtimeDomain } from '../lib/realtimeClient';

const DONE_STATUSES = ['done', 'completed'];
const IN_PROGRESS_STATUSES = ['in_progress', 'in-progress', 'running'];
const REVIEW_STATUSES = ['in_review', 'review'];
const ACTIVE_DEPLOY_STATUSES = ['pending', 'building', 'deploying'];
const ACTIVE_AGENT_STATUSES = ['queued', 'running', 'approving'];

function formatRelativeTime(value, nowMs = Date.now()) {
  if (!value) return '';
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return '';
  const minutes = Math.max(0, Math.floor((nowMs - timestamp) / 60000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

function normalizeSpecSummary(spec) {
  const requirements = Array.isArray(spec?.requirements) ? spec.requirements : [];
  const passedRequirements = typeof spec?.passedRequirements === 'number'
    ? spec.passedRequirements
    : requirements.filter((req) => req?.status === 'pass').length;
  const requirementCount = typeof spec?.requirementCount === 'number'
    ? spec.requirementCount
    : requirements.length;
  return {
    id: normalizeId(spec?.id || spec?._id),
    specId: spec?.specId || null,
    title: spec?.title || 'Specification',
    status: spec?.status || 'unvalidated',
    verdict: spec?.verdict || null,
    requirementCount,
    passedRequirements,
    lastValidatedAt: spec?.lastValidatedAt || null,
    updatedAt: spec?.updatedAt || null,
  };
}

function getDeployStatusMeta(status) {
  const normalized = String(status || 'pending').toLowerCase();
  if (normalized === 'success') {
    return {
      label: 'Live',
      pillClass: 'border-[#56e5a9]/30 bg-[#56e5a9]/10 text-[#56e5a9]',
      dotClass: 'bg-[#56e5a9]',
    };
  }
  if (normalized === 'failed' || normalized === 'stopped') {
    return {
      label: normalized === 'failed' ? 'Failed' : 'Stopped',
      pillClass: normalized === 'failed'
        ? 'border-[#ec8f8f]/30 bg-[#ec8f8f]/10 text-[#ec8f8f]'
        : 'border-white/[0.12] bg-white/[0.04] text-[#9aaeba]',
      dotClass: normalized === 'failed' ? 'bg-[#ec8f8f]' : 'bg-[#909cad]',
    };
  }
  return {
    label: normalized === 'deploying' ? 'Deploying' : 'Building',
    pillClass: 'border-[#12dce5]/30 bg-[#12dce5]/10 text-[#a4edf0]',
    dotClass: 'bg-[#12dce5] animate-pulse',
  };
}

function getAgentStatusMeta(status) {
  const normalized = String(status || 'idle').toLowerCase();
  if (ACTIVE_AGENT_STATUSES.includes(normalized)) {
    return {
      label: normalized === 'queued' ? 'Queued' : 'Running',
      pillClass: 'border-[#12dce5]/30 bg-[#12dce5]/10 text-[#a4edf0]',
    };
  }
  if (['awaiting_review', 'awaiting_approval'].includes(normalized)) {
    return {
      label: 'Awaiting review',
      pillClass: 'border-[#e5b84a]/30 bg-[#e5b84a]/10 text-[#e5b84a]',
    };
  }
  if (['approved', 'completed'].includes(normalized)) {
    return {
      label: 'Completed',
      pillClass: 'border-[#56e5a9]/30 bg-[#56e5a9]/10 text-[#56e5a9]',
    };
  }
  if (['failed', 'rejected', 'cancelled'].includes(normalized)) {
    return {
      label: normalized.charAt(0).toUpperCase() + normalized.slice(1),
      pillClass: 'border-[#ec8f8f]/30 bg-[#ec8f8f]/10 text-[#ec8f8f]',
    };
  }
  return {
    label: normalized,
    pillClass: 'border-white/[0.1] bg-white/[0.04] text-[#9aaeba]',
  };
}

function getSpecStatusMeta(spec) {
  const status = String(spec?.verdict || spec?.status || 'unvalidated').toLowerCase();
  if (status === 'pass' || status === 'healthy') {
    return { label: 'Verified', cls: 'border-[#56e5a9]/30 bg-[#56e5a9]/10 text-[#56e5a9]' };
  }
  if (status === 'fail' || status === 'failing' || status === 'drifted') {
    return { label: status === 'drifted' ? 'Drifted' : 'Failing', cls: 'border-[#ec8f8f]/30 bg-[#ec8f8f]/10 text-[#ec8f8f]' };
  }
  if (status === 'warning' || status === 'partial') {
    return { label: 'Partial', cls: 'border-[#e5b84a]/30 bg-[#e5b84a]/10 text-[#e5b84a]' };
  }
  return { label: 'Unvalidated', cls: 'border-white/[0.1] bg-white/[0.04] text-[#9aaeba]' };
}

function getTaskStatus(task) {
  const status = String(task.status || 'backlog').toLowerCase();
  if (DONE_STATUSES.includes(status)) return 'Completed';
  if (IN_PROGRESS_STATUSES.includes(status)) return 'In progress';
  if (REVIEW_STATUSES.includes(status)) return 'In review';
  if (status === 'blocked') return 'Blocked';
  return 'Open';
}

function ProjectDetailsSkeleton() {
  return (
    <div
      className="min-h-screen overflow-x-hidden bg-[#0f131c] p-6 lg:p-7 text-white"
      role="status"
      aria-label="Loading project"
    >
      <div className="mb-6">
        <div className="mb-5 flex items-center gap-3">
          <div className="h-8 w-8 animate-pulse rounded-lg bg-white/[0.06]" />
          <div className="space-y-1.5">
            <div className="h-2.5 w-24 animate-pulse rounded bg-white/[0.06]" />
            <div className="h-5 w-44 animate-pulse rounded bg-white/[0.08]" />
          </div>
        </div>

        <section className="rounded-xl border border-white/[0.08] bg-[#101d2c]/90 p-5">
          <div className="flex flex-col justify-between gap-5 md:flex-row md:items-start">
            <div className="flex items-start gap-3.5 flex-1 min-w-0">
              <div className="h-11 w-11 shrink-0 animate-pulse rounded-xl bg-white/[0.07]" />
              <div className="space-y-2 flex-1 max-w-md">
                <div className="h-5 w-48 animate-pulse rounded bg-white/[0.08]" />
                <div className="h-3 w-32 animate-pulse rounded bg-white/[0.05]" />
                <div className="mt-3 h-3.5 w-full animate-pulse rounded bg-white/[0.05]" />
              </div>
            </div>
            <div className="flex items-center gap-2.5 shrink-0">
              <div className="h-9 w-32 animate-pulse rounded-lg bg-white/[0.06]" />
              <div className="h-9 w-28 animate-pulse rounded-lg bg-white/[0.08]" />
            </div>
          </div>
        </section>
      </div>

      <div className="mb-6 grid grid-cols-2 gap-3 xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="rounded-xl border border-white/[0.08] bg-[#101d2c]/90 p-4 space-y-2">
            <div className="h-3 w-20 animate-pulse rounded bg-white/[0.06]" />
            <div className="h-7 w-12 animate-pulse rounded bg-white/[0.08]" />
            <div className="h-2.5 w-24 animate-pulse rounded bg-white/[0.04]" />
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(280px,1fr)]">
        <div className="space-y-6">
          <section className="rounded-xl border border-white/[0.08] bg-[#101d2c]/90 p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="h-4 w-32 animate-pulse rounded bg-white/[0.08]" />
              <div className="h-4 w-16 animate-pulse rounded bg-white/[0.06]" />
            </div>
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-14 animate-pulse rounded-lg bg-[#0a0d15]" />
            ))}
          </section>
          <section className="rounded-xl border border-white/[0.08] bg-[#101d2c]/90 p-5 space-y-4">
            <div className="h-4 w-40 animate-pulse rounded bg-white/[0.08]" />
            <div className="grid grid-cols-2 gap-3">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="h-16 animate-pulse rounded-lg bg-[#0a0d15]" />
              ))}
            </div>
          </section>
        </div>

        <aside className="space-y-5">
          {[0, 1, 2].map((i) => (
            <section key={i} className="rounded-xl border border-white/[0.08] bg-[#101d2c]/90 p-5 space-y-3">
              <div className="h-4 w-28 animate-pulse rounded bg-white/[0.08]" />
              <div className="h-16 animate-pulse rounded-lg bg-[#0a0d15]" />
            </section>
          ))}
        </aside>
      </div>
    </div>
  );
}

export default function ProjectDetails({ projectId, onBack, onCreateTask }) {
  const router = useRouter();
  const cachedProjectDetail = projectId ? peekApiCache(`/api/projects/${projectId}`) : null;
  const cachedDeployments = peekApiCache('/api/deployments')?.deployments;
  const cachedSpecs = projectId ? peekApiCache(`/api/v1/specs/project/${projectId}`)?.specs : null;
  const hasCachedInitial = Boolean(cachedProjectDetail?.project);

  const [project, setProject] = useState(() => cachedProjectDetail?.project || null);
  const [tasks, setTasks] = useState(() => (Array.isArray(cachedProjectDetail?.tasks) ? cachedProjectDetail.tasks : []));
  const [deployments, setDeployments] = useState(() => (
    Array.isArray(cachedProjectDetail?.deployments)
      ? cachedProjectDetail.deployments
      : (Array.isArray(cachedDeployments) ? cachedDeployments : [])
  ));
  const [agentRuns, setAgentRuns] = useState(() => (Array.isArray(cachedProjectDetail?.agentRuns) ? cachedProjectDetail.agentRuns : []));
  const [specs, setSpecs] = useState(() => (Array.isArray(cachedProjectDetail?.specs) ? cachedProjectDetail.specs : (Array.isArray(cachedSpecs) ? cachedSpecs : [])));
  const [recentFiles, setRecentFiles] = useState(() => (Array.isArray(cachedProjectDetail?.recentFiles) ? cachedProjectDetail.recentFiles : []));
  const [fileCount, setFileCount] = useState(() => Number(cachedProjectDetail?.fileCount || 0));
  const [loading, setLoading] = useState(() => !hasCachedInitial);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [retryingProvisioning, setRetryingProvisioning] = useState(false);
  const [provisioningError, setProvisioningError] = useState('');
  const [nowTick, setNowTick] = useState(() => Date.now());
  const refreshTimerRef = useRef(null);
  const projectRef = useRef(null);
  const hasLoadedDetailRef = useRef(hasCachedInitial);
  projectRef.current = project;

  const loadProjectData = useCallback(async ({ silent = false } = {}) => {
    if (!projectId) return;
    const keepVisible = silent || hasLoadedDetailRef.current;
    if (keepVisible) {
      setRefreshing(true);
    } else {
      setLoading(true);
      setError('');
    }

    try {
      const [projectRes, deploymentsRes, sessionsRes, specsRes, filesRes] = await Promise.allSettled([
        projectApi.get(projectId, { forceRefresh: true }),
        apiFetch('/api/deployments', { forceRefresh: true }),
        agentApi.sessions({ lite: true, forceRefresh: true }),
        apiFetch(`/api/v1/specs/project/${projectId}`, { forceRefresh: true }),
        projectApi.listProjectFiles(projectId, { forceRefresh: true }),
      ]);

      if (projectRes.status !== 'fulfilled') {
        throw projectRes.reason || new Error('Could not load this project.');
      }
      const response = projectRes.value;
      if (!response?.success || !response.project) {
        throw new Error(response?.message || 'Could not load this project.');
      }

      const loadedProject = response.project;
      const loadedTasks = Array.isArray(response.tasks) ? response.tasks : [];
      const taskIdsSet = new Set(loadedTasks.map((t) => normalizeId(t.id || t._id)).filter(Boolean));

      const backendDeployments = Array.isArray(response.deployments) ? response.deployments : [];
      const allDeployments = deploymentsRes.status === 'fulfilled' && Array.isArray(deploymentsRes.value?.deployments)
        ? deploymentsRes.value.deployments
        : [];
      const matchedFallbackDeployments = allDeployments.filter((d) => (
        deploymentMatchesProject(d, loadedProject, [loadedProject])
      ));
      const deploymentMap = new Map();
      for (const dep of [...backendDeployments, ...matchedFallbackDeployments]) {
        const key = normalizeId(dep._id || dep.id) || dep.subdomain;
        if (!key || deploymentMap.has(key)) continue;
        deploymentMap.set(key, dep);
      }
      const nextDeployments = [...deploymentMap.values()]
        .sort((a, b) => new Date(b.createdAt || b.updatedAt || 0) - new Date(a.createdAt || a.updatedAt || 0));

      const backendRuns = Array.isArray(response.agentRuns) ? response.agentRuns : [];
      const allSessions = sessionsRes.status === 'fulfilled' && Array.isArray(sessionsRes.value?.sessions)
        ? sessionsRes.value.sessions
        : [];
      const matchedFallbackRuns = allSessions.filter((run) => (
        agentRunMatchesProject(run, loadedProject, taskIdsSet)
      ));
      const agentMap = new Map();
      for (const run of [...backendRuns, ...matchedFallbackRuns]) {
        const key = normalizeId(run._id || run.id);
        if (!key || agentMap.has(key)) continue;
        agentMap.set(key, run);
      }
      const nextAgentRuns = [...agentMap.values()]
        .sort((a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0));

      const rawSpecs = Array.isArray(response.specs) && response.specs.length
        ? response.specs
        : (specsRes.status === 'fulfilled' && Array.isArray(specsRes.value?.specs) ? specsRes.value.specs : []);
      const nextSpecs = rawSpecs.map(normalizeSpecSummary);

      const rawFiles = filesRes.status === 'fulfilled' && Array.isArray(filesRes.value?.files)
        ? filesRes.value.files
        : [];
      const sortedFiles = [...rawFiles]
        .sort((a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0))
        .slice(0, 6)
        .map((file) => ({
          id: normalizeId(file._id || file.id),
          name: file.name,
          path: file.path || '/',
          language: file.language || 'plaintext',
          updatedAt: file.updatedAt || file.createdAt || null,
        }));
      const nextRecentFiles = Array.isArray(response.recentFiles) && response.recentFiles.length
        ? response.recentFiles
        : sortedFiles;
      const nextFileCount = Number(response.fileCount ?? (rawFiles.length || loadedProject.fileCount || loadedProject.provisionedFileCount)) || 0;

      const lastActivityAt = computeLatestTimestamp(
        loadedProject.lastActivityAt,
        loadedProject.updatedAt,
        loadedTasks[0]?.updatedAt || loadedTasks[0]?.createdAt,
        nextDeployments[0]?.updatedAt || nextDeployments[0]?.createdAt,
        nextAgentRuns[0]?.updatedAt || nextAgentRuns[0]?.createdAt,
        nextSpecs[0]?.updatedAt,
        nextRecentFiles[0]?.updatedAt
      );

      hasLoadedDetailRef.current = true;
      setProject({
        ...loadedProject,
        lastActivityAt: lastActivityAt || loadedProject.updatedAt,
      });
      setTasks(loadedTasks);
      setDeployments(nextDeployments);
      setAgentRuns(nextAgentRuns);
      setSpecs(nextSpecs);
      setRecentFiles(nextRecentFiles);
      setFileCount(nextFileCount);
      setError('');
      setNowTick(Date.now());
    } catch (loadError) {
      if (!silent && !hasLoadedDetailRef.current) {
        setError(loadError.message || 'Could not load this project.');
      }
    } finally {
      if (keepVisible) {
        setRefreshing(false);
      } else {
        setLoading(false);
      }
    }
  }, [projectId]);

  const scheduleSilentRefresh = useCallback(() => {
    if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    refreshTimerRef.current = setTimeout(() => {
      refreshTimerRef.current = null;
      loadProjectData({ silent: true });
    }, 150);
  }, [loadProjectData]);

  useEffect(() => {
    loadProjectData({ silent: false });
    return () => {
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    };
  }, [loadProjectData]);

  const hasFastActivity = useMemo(() => (
    ['pending', 'provisioning'].includes(project?.provisioningStatus) ||
    deployments.some((d) => ACTIVE_DEPLOY_STATUSES.includes(d.status)) ||
    agentRuns.some((r) => ACTIVE_AGENT_STATUSES.includes(r.status))
  ), [project?.provisioningStatus, deployments, agentRuns]);

  useEffect(() => {
    if (!projectId) return undefined;
    const pollMs = hasFastActivity ? 10000 : 30000;
    const interval = setInterval(() => {
      loadProjectData({ silent: true });
    }, pollMs);

    const offDomain = subscribeRealtimeDomain(['projects', 'tasks', 'deployments', 'agents', 'specs', 'workspace'], () => {
      scheduleSilentRefresh();
    });

    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        loadProjectData({ silent: true });
      }
    };
    const onFocus = () => loadProjectData({ silent: true });
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onFocus);
    const clockTimer = setInterval(() => setNowTick(Date.now()), hasFastActivity ? 5000 : 30000);

    return () => {
      clearInterval(interval);
      offDomain();
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onFocus);
      clearInterval(clockTimer);
    };
  }, [projectId, hasFastActivity, loadProjectData, scheduleSilentRefresh]);

  useEffect(() => {
    if (!project || !['pending', 'provisioning'].includes(project.provisioningStatus)) return undefined;
    let active = true;
    const timer = setInterval(() => {
      projectApi.getProvisioning(projectId, { noCache: true })
        .then((response) => {
          if (active && response?.project) {
            setProject((current) => ({ ...current, ...response.project }));
            if (['ready', 'failed'].includes(response.project.provisioningStatus)) {
              scheduleSilentRefresh();
            }
          }
        })
        .catch(() => {});
    }, 2500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [projectId, project, scheduleSilentRefresh]);

  useProjectRealtime({
    onProjectUpdate: (payload) => {
      if (!payload?.projectId || String(payload.projectId) === String(projectId)) {
        if (payload?.provisioningStatus) {
          setProject((current) => (current ? {
            ...current,
            provisioningStatus: payload.provisioningStatus,
            provisionedFileCount: payload.provisionedFileCount ?? current.provisionedFileCount,
          } : current));
        }
        scheduleSilentRefresh();
      }
    },
    onDeploymentUpdate: (payload) => {
      const depId = payload?.deploymentId ? String(payload.deploymentId) : null;
      const patch = payload?.deployment;
      const currentProject = projectRef.current;
      let matchedKnown = false;

      if (depId) {
        setDeployments((prev) => {
          const index = prev.findIndex((item) => String(item._id || item.id) === depId);
          if (index >= 0) {
            matchedKnown = true;
            const next = [...prev];
            next[index] = applyDeploymentPatch(next[index], payload);
            return next;
          }
          if (patch && currentProject && deploymentMatchesProject(patch, currentProject, [currentProject])) {
            matchedKnown = true;
            return [applyDeploymentPatch({ _id: depId, id: depId }, payload), ...prev];
          }
          return prev;
        });
      }

      if (!matchedKnown || !patch || ['success', 'failed', 'stopped'].includes(patch.status)) {
        scheduleSilentRefresh();
      }
    },
    onAgentStatus: (payload) => {
      const execId = payload?.executionId ? String(payload.executionId) : null;
      if (execId) {
        setAgentRuns((prev) => prev.map((run) => (
          String(run._id || run.id) === execId
            ? { ...run, status: payload.status, updatedAt: payload.timestamp || new Date().toISOString() }
            : run
        )));
      }
      scheduleSilentRefresh();
    },
    onAgentProgress: (payload) => {
      const execId = payload?.executionId ? String(payload.executionId) : null;
      if (execId && typeof payload?.iterations === 'number') {
        setAgentRuns((prev) => prev.map((run) => (
          String(run._id || run.id) === execId
            ? { ...run, iterations: payload.iterations, updatedAt: payload.timestamp || new Date().toISOString() }
            : run
        )));
      }
    },
  });

  const retryProjectSetup = async () => {
    setRetryingProvisioning(true);
    setProvisioningError('');
    try {
      const response = await projectApi.retryProvisioning(projectId);
      if (response?.project) {
        setProject((current) => ({ ...current, ...response.project }));
      }
      scheduleSilentRefresh();
    } catch (retryError) {
      setProvisioningError(retryError.message || 'Could not start project setup.');
    } finally {
      setRetryingProvisioning(false);
    }
  };

  if (loading) {
    return <ProjectDetailsSkeleton />;
  }

  if (error || !project) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center bg-[#0f131c] px-6 text-center">
        <p role="alert" className="text-[13px] font-medium text-[#ec8f8f]">{error || 'Project not found.'}</p>
        <div className="mt-4 flex gap-2.5">
          <button
            type="button"
            onClick={onBack}
            className="rounded-lg border border-white/[0.12] bg-[#101d2c] px-4 py-2 text-[12px] font-medium text-white transition hover:bg-[#1d263b]"
          >
            Back to projects
          </button>
          <button
            type="button"
            onClick={() => loadProjectData({ silent: false })}
            className="inline-flex items-center gap-2 rounded-lg border border-white/[0.12] bg-[#1d263b] px-4 py-2 text-[12px] font-medium text-[#12dce5] transition hover:border-[#12dce5]/40"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Retry
          </button>
        </div>
      </div>
    );
  }

  const technologies = Array.isArray(project.technologies) && project.technologies.length
    ? project.technologies
    : (Array.isArray(project.tags) ? project.tags : []);
  const completedTasks = tasks.filter((task) => DONE_STATUSES.includes(String(task.status || '').toLowerCase())).length;
  const inProgressTasks = tasks.filter((task) => IN_PROGRESS_STATUSES.includes(String(task.status || '').toLowerCase())).length;
  const reviewTasks = tasks.filter((task) => REVIEW_STATUSES.includes(String(task.status || '').toLowerCase())).length;
  const openTasks = tasks.length - completedTasks;
  const progress = tasks.length
    ? Math.round((completedTasks / tasks.length) * 100)
    : Math.min(100, Math.max(0, Number(project.progress) || 0));
  const updatedLabel = formatRelativeTime(project.lastActivityAt || project.updatedAt, nowTick);
  const memberCount = Number(project.memberCount) || (project.members?.length ? project.members.length : 1);
  const liveDeployments = deployments.filter((d) => d.status === 'success').length;
  const buildingDeployments = deployments.filter((d) => ACTIVE_DEPLOY_STATUSES.includes(d.status)).length;
  const runningAgentsCount = agentRuns.filter((r) => ACTIVE_AGENT_STATUSES.includes(r.status)).length;

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#0f131c] p-6 lg:p-7 text-white">
      <div className="mb-6">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to projects"
              className="rounded-lg border border-white/[0.08] bg-[#101d2c] p-2 text-[#c7d2dd] transition hover:border-white/[0.16] hover:bg-[#1d263b] hover:text-white"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div>
              <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-[#12dce5]">Work / Projects</p>
              <h1 className="text-[22px] font-bold tracking-tight text-white">{project.name}</h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#56e5a9]/25 bg-[#56e5a9]/10 px-2.5 py-1 font-mono text-[10.5px] font-medium text-[#56e5a9]">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#56e5a9]" aria-hidden="true" />
              Live synced{updatedLabel ? ` · ${updatedLabel}` : ''}
            </span>
            <button
              type="button"
              onClick={() => loadProjectData({ silent: true })}
              disabled={refreshing}
              className="ov-btn-outline inline-flex items-center gap-1.5"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin text-[#12dce5]' : ''}`} />
              {refreshing ? 'Syncing' : 'Refresh'}
            </button>
          </div>
        </div>

        <section className="rounded-xl border border-white/[0.08] bg-[#101d2c]/90 p-5 shadow-[0_14px_34px_rgba(0,0,0,0.18)]">
          <div className="flex flex-col justify-between gap-5 md:flex-row md:items-start">
            <div className="min-w-0">
              <div className="flex items-center gap-3.5">
                <ProjectMarkGlyph
                  sourceType={project.sourceType}
                  githubRepoName={project.githubRepoName}
                  size="lg"
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-2.5">
                    <h2 className="truncate text-[18px] font-bold tracking-tight text-white">{project.name}</h2>
                    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium capitalize ${
                      project.status === 'active'
                        ? 'border-[#56e5a9]/25 bg-[#56e5a9]/10 text-[#56e5a9]'
                        : 'border-white/[0.1] bg-white/[0.04] text-[#9aaeba]'
                    }`}>
                      <span className={`h-1.5 w-1.5 rounded-full ${project.status === 'active' ? 'bg-[#56e5a9]' : 'bg-[#909cad]'}`} />
                      {project.status || 'active'}
                    </span>
                  </div>
                  <p className="mt-1 text-[12px] capitalize text-[#9aaeba]">
                    {project.priority || 'medium'} priority
                    {project.githubRepoName ? ` · ${project.githubRepoName}` : ''}
                  </p>
                </div>
              </div>
              <p className="mt-4 max-w-3xl text-[13px] leading-relaxed text-[#c7d2dd]">
                {project.description || 'No project description provided.'}
              </p>
            </div>

            <div className="flex shrink-0 flex-col gap-3 md:items-end">
              <div className="flex flex-wrap items-center gap-2.5">
                {project.githubRepoUrl && (
                  <a
                    href={project.githubRepoUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-2 rounded-lg border border-white/[0.12] bg-[#1d263b] px-3.5 py-2 text-[12px] font-semibold text-white transition hover:border-[#12dce5]/40 hover:bg-[#1a3345]"
                  >
                    <BrandIcon platform="github" className="h-3.5 w-3.5 text-[#dee2f6]" /> Open repository
                  </a>
                )}
                <button
                  type="button"
                  onClick={onCreateTask}
                  className="ov-btn-primary inline-flex items-center gap-1.5"
                >
                  <Plus className="h-3.5 w-3.5" /> Create task
                </button>
              </div>
              <div className="flex items-center gap-2.5 font-mono text-[11px] text-[#909cad]">
                <span className="inline-flex items-center gap-1">
                  <GitBranch className="h-3 w-3 text-[#12dce5]" /> {project.defaultBranch || 'main'}
                </span>
                {project.visibility && (
                  <span className="rounded border border-white/[0.1] bg-[#0a0d15] px-1.5 py-0.5 capitalize text-[#9aaeba]">
                    {project.visibility}
                  </span>
                )}
                {updatedLabel && <span>{updatedLabel}</span>}
              </div>
            </div>
          </div>
        </section>
      </div>

      {['not_started', 'pending', 'provisioning', 'failed'].includes(project.provisioningStatus) && (
        <section className={`mb-6 rounded-xl border p-4 ${
          project.provisioningStatus === 'failed'
            ? 'border-[#ec1414]/25 bg-[#ec1414]/[0.06]'
            : 'border-[#12dce5]/25 bg-[#12dce5]/[0.05]'
        }`}>
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div>
              <p className={`text-[13px] font-semibold ${project.provisioningStatus === 'failed' ? 'text-[#ec8f8f]' : 'text-[#a4edf0]'}`}>
                {project.provisioningStatus === 'failed'
                  ? 'Project setup failed'
                  : project.provisioningStatus === 'not_started'
                    ? 'Project setup has not started'
                    : 'Preparing project files'}
              </p>
              <p className={`mt-1 text-[12px] ${project.provisioningStatus === 'failed' ? 'text-[#ec8f8f]/80' : 'text-[#c7d2dd]'}`}>
                {project.provisioningStatus === 'failed'
                  ? (project.provisioningError || 'The workspace could not be prepared.')
                  : project.provisioningStatus === 'not_started'
                    ? 'Start setup to import the repository or write the project template into this workspace.'
                    : `${project.provisionedFileCount || 0} files written so far. This can take a moment for larger repositories.`}
              </p>
              {provisioningError && <p role="alert" className="mt-1 text-[12px] text-[#ec8f8f]">{provisioningError}</p>}
            </div>
            {['failed', 'not_started'].includes(project.provisioningStatus) && (
              <button
                type="button"
                onClick={retryProjectSetup}
                disabled={retryingProvisioning}
                className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-white/[0.12] bg-[#1d263b] px-3.5 py-2 text-[12px] font-semibold text-white transition hover:border-[#12dce5]/40 hover:bg-[#1a3345] disabled:cursor-wait disabled:opacity-60"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${retryingProvisioning ? 'animate-spin' : ''}`} />
                {retryingProvisioning ? 'Starting...' : project.provisioningStatus === 'not_started' ? 'Start setup' : 'Retry setup'}
              </button>
            )}
          </div>
        </section>
      )}

      <div className="mb-6 grid grid-cols-2 gap-3 xl:grid-cols-4">
        {[
          { label: 'Total tasks', value: tasks.length, detail: `${openTasks} open` },
          { label: 'In progress', value: inProgressTasks, detail: 'Tasks being worked on' },
          { label: 'In review', value: reviewTasks, detail: 'Waiting for review' },
          { label: 'Completed', value: completedTasks, detail: `${progress}% project progress` },
        ].map((item) => (
          <div key={item.label} className="rounded-xl border border-white/[0.08] bg-[#101d2c]/90 p-4">
            <p className="text-[12px] font-medium text-[#9aaeba]">{item.label}</p>
            <p className="mt-2 font-mono text-[22px] font-bold tabular-nums text-white">{item.value}</p>
            <p className="mt-1 text-[11px] text-[#909cad]">{item.detail}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(280px,1fr)]">
        <div className="space-y-5">
          <section className="rounded-xl border border-white/[0.08] bg-[#101d2c]/90 p-5">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="text-[15px] font-semibold text-white">Project tasks</h2>
                <p className="mt-0.5 text-[12px] text-[#909cad]">Tasks linked to {project.name}</p>
              </div>
              <button
                type="button"
                onClick={onCreateTask}
                className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#12dce5] hover:text-[#68f7ff]"
              >
                <Plus className="h-3.5 w-3.5" /> Add task
              </button>
            </div>
            {tasks.length === 0 ? (
              <div className="flex min-h-32 flex-col items-center justify-center rounded-lg border border-white/[0.06] bg-[#0a0d15]/80 px-4 py-6 text-center">
                <CheckCircle2 className="mb-2 h-5 w-5 text-[#748194]" strokeWidth={1.5} />
                <p className="text-[13px] font-medium text-white">No tasks yet</p>
                <p className="mt-1 text-[12px] text-[#9aaeba]">Create a task to start tracking work on this project.</p>
              </div>
            ) : (
              <div className="divide-y divide-white/[0.06] rounded-lg border border-white/[0.06] bg-[#0a0d15] px-4">
                {tasks.map((task) => {
                  const taskId = task.id || task._id;
                  const agentStatus = task.agentExecution?.status && task.agentExecution.status !== 'idle'
                    ? getAgentStatusMeta(task.agentExecution.status)
                    : null;
                  const taskTime = formatRelativeTime(task.updatedAt || task.createdAt, nowTick);
                  return (
                    <article
                      key={taskId}
                      role="button"
                      tabIndex={0}
                      onClick={() => taskId && router.push(`/tasks/${taskId}`)}
                      onKeyDown={(event) => {
                        if (taskId && (event.key === 'Enter' || event.key === ' ')) {
                          event.preventDefault();
                          router.push(`/tasks/${taskId}`);
                        }
                      }}
                      className="flex cursor-pointer items-start justify-between gap-4 py-3.5 transition hover:opacity-90"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="truncate text-[13px] font-medium text-white hover:text-[#a4edf0]">{task.title}</h3>
                          {agentStatus && (
                            <span className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${agentStatus.pillClass}`}>
                              Agent: {agentStatus.label}
                            </span>
                          )}
                        </div>
                        {task.description && (
                          <p className="mt-1 line-clamp-2 text-[12px] text-[#9aaeba]">{task.description}</p>
                        )}
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1.5">
                        <span className="rounded-md border border-white/[0.08] bg-[#101d2c] px-2 py-0.5 font-mono text-[10px] capitalize text-[#c7d2dd]">
                          {getTaskStatus(task)}
                        </span>
                        <span className="text-[11px] capitalize text-[#909cad]">
                          {task.priority || 'medium'} priority{taskTime ? ` · ${taskTime}` : ''}
                        </span>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          <section className="rounded-xl border border-white/[0.08] bg-[#101d2c]/90 p-5">
            <div className="mb-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <SpecContractGlyph className="h-4 w-4 text-[#c795e8]" />
                <div>
                  <h2 className="text-[15px] font-semibold text-white">Specifications</h2>
                  <p className="mt-0.5 text-[12px] text-[#909cad]">
                    {specs.length ? `${specs.length} linked contract${specs.length === 1 ? '' : 's'}` : 'Project specification health'}
                  </p>
                </div>
              </div>
              <Link
                href="/specs"
                className="inline-flex items-center gap-1 text-[12px] font-medium text-[#12dce5] hover:text-[#68f7ff]"
              >
                Open specs
              </Link>
            </div>
            {specs.length === 0 ? (
              <div className="rounded-lg border border-white/[0.06] bg-[#0a0d15]/80 px-4 py-4 text-[12px] text-[#9aaeba]">
                No specifications created for this project yet.
              </div>
            ) : (
              <div className="divide-y divide-white/[0.06] rounded-lg border border-white/[0.06] bg-[#0a0d15] px-4">
                {specs.map((spec) => {
                  const specMeta = getSpecStatusMeta(spec);
                  const specTime = formatRelativeTime(spec.lastValidatedAt || spec.updatedAt, nowTick);
                  return (
                    <Link
                      key={spec.id}
                      href={`/workspace/specs/${spec.id}`}
                      className="flex items-center justify-between gap-4 py-3 transition hover:opacity-90"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-medium text-white hover:text-[#a4edf0]">{spec.title}</p>
                        <p className="mt-0.5 font-mono text-[11px] text-[#909cad]">
                          {spec.passedRequirements}/{spec.requirementCount} checks passing{specTime ? ` · ${specTime}` : ''}
                        </p>
                      </div>
                      <span className={`shrink-0 rounded-md border px-2 py-0.5 font-mono text-[10px] font-medium ${specMeta.cls}`}>
                        {specMeta.label}
                      </span>
                    </Link>
                  );
                })}
              </div>
            )}
          </section>

          <section className="rounded-xl border border-white/[0.08] bg-[#101d2c]/90 p-5">
            <div className="mb-4 flex items-center gap-2.5">
              <ProjectConfigGlyph className="h-4 w-4" />
              <h2 className="text-[15px] font-semibold text-white">Project configuration</h2>
            </div>
            <p className="mb-4 text-[13px] leading-relaxed text-[#9aaeba]">
              {project.description || 'No project description provided.'}
            </p>
            <div className="flex flex-wrap gap-2">
              {technologies.length ? technologies.map((technology) => (
                <span
                  key={technology}
                  className="rounded-md border border-white/[0.08] bg-[#0a0d15] px-2.5 py-1 font-mono text-[11px] text-[#a4edf0]"
                >
                  {technology}
                </span>
              )) : <span className="text-[12px] text-[#909cad]">No technology stack configured.</span>}
            </div>
            <div className="mt-5 grid grid-cols-2 gap-3 text-[12px] sm:grid-cols-3">
              <div className="rounded-lg border border-white/[0.06] bg-[#0a0d15] p-3">
                <p className="text-[11px] text-[#909cad]">Source</p>
                <p className="mt-1 font-medium capitalize text-white">{project.sourceType || (project.githubRepoUrl ? 'github' : 'scratch')}</p>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-[#0a0d15] p-3">
                <p className="text-[11px] text-[#909cad]">Template</p>
                <p className="mt-1 font-medium text-white">{project.template || 'None'}</p>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-[#0a0d15] p-3">
                <p className="text-[11px] text-[#909cad]">Files</p>
                <p className="mt-1 font-mono font-medium text-white">{fileCount}</p>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-[#0a0d15] p-3">
                <p className="text-[11px] text-[#909cad]">Figma context</p>
                <p className="mt-1 font-medium text-white">{project.intelligence?.figma ? 'Enabled' : 'Disabled'}</p>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-[#0a0d15] p-3">
                <p className="text-[11px] text-[#909cad]">AI agents</p>
                <p className="mt-1 font-medium text-white">{project.intelligence?.aiAgents ? 'Enabled' : 'Disabled'}</p>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-[#0a0d15] p-3">
                <p className="text-[11px] text-[#909cad]">Members</p>
                <p className="mt-1 font-mono font-medium text-white">{memberCount}</p>
              </div>
            </div>

            {recentFiles.length > 0 && (
              <div className="mt-4 rounded-lg border border-white/[0.06] bg-[#0a0d15] p-3">
                <div className="mb-2 flex items-center justify-between">
                  <p className="text-[11px] font-medium text-[#909cad]">Recent workspace files</p>
                  <Link href={`/editor?projectId=${encodeURIComponent(projectId)}`} className="text-[11px] font-medium text-[#12dce5] hover:text-[#68f7ff]">
                    Open editor
                  </Link>
                </div>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {recentFiles.map((file) => (
                    <div key={file.id || `${file.path}/${file.name}`} className="flex items-center justify-between gap-2 rounded border border-white/[0.05] bg-[#101d2c]/60 px-2.5 py-1.5 text-[11px]">
                      <span className="inline-flex min-w-0 items-center gap-1.5 truncate font-mono text-[#c7d2dd]">
                        <FileCode2 className="h-3 w-3 shrink-0 text-[#12dce5]" />
                        <span className="truncate">{file.path && file.path !== '/' ? `${file.path.replace(/^\/+|\/+$/g, '')}/${file.name}` : file.name}</span>
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-[#748194]">{formatRelativeTime(file.updatedAt, nowTick)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>

        <aside className="space-y-5">
          <section className="rounded-xl border border-white/[0.08] bg-[#101d2c]/90 p-5">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <DeployPipelineGlyph className="h-4 w-4" />
                <h2 className="text-[14px] font-semibold text-white">Deployments</h2>
              </div>
              <div className="flex items-center gap-2">
                {deployments.length > 0 && (
                  <span className="rounded-md border border-white/[0.08] bg-[#0a0d15] px-2 py-0.5 font-mono text-[10px] text-[#c7d2dd]">
                    {liveDeployments} live{buildingDeployments > 0 ? ` · ${buildingDeployments} building` : ''}
                  </span>
                )}
                <Link href={`/deploy?projectId=${encodeURIComponent(projectId)}`} className="text-[11px] font-medium text-[#12dce5] hover:text-[#68f7ff]">
                  Manage
                </Link>
              </div>
            </div>

            {deployments.length === 0 ? (
              <div className="rounded-lg border border-white/[0.06] bg-[#0a0d15] p-3.5">
                <p className="text-[12px] leading-relaxed text-[#9aaeba]">
                  No deployments found for this project yet.
                </p>
                <Link
                  href={`/deploy?projectId=${encodeURIComponent(projectId)}&action=new`}
                  className="mt-2.5 inline-flex items-center gap-1.5 text-[12px] font-medium text-[#12dce5] hover:text-[#68f7ff]"
                >
                  Deploy project <ExternalLink className="h-3 w-3" />
                </Link>
              </div>
            ) : (
              <div className="space-y-2.5">
                {deployments.slice(0, 4).map((dep) => {
                  const statusInfo = getDeployStatusMeta(dep.status);
                  const liveUrl = dep.deployedUrl || (dep.status === 'success' && dep.subdomain ? `https://${dep.subdomain}.buildrshq.dev` : null);
                  const depTime = formatRelativeTime(dep.updatedAt || dep.createdAt, nowTick);
                  return (
                    <div
                      key={dep._id || dep.id || dep.subdomain}
                      className="rounded-lg border border-white/[0.06] bg-[#0a0d15] p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-mono text-[12px] font-semibold text-white">
                          {dep.subdomain || dep.repoFullName || 'Deployment'}
                        </span>
                        <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium ${statusInfo.pillClass}`}>
                          <span className={`h-1.5 w-1.5 rounded-full ${statusInfo.dotClass}`} aria-hidden="true" />
                          {statusInfo.label}
                        </span>
                      </div>
                      <p className="mt-1.5 flex flex-wrap items-center gap-1.5 font-mono text-[10.5px] text-[#909cad]">
                        <span>{dep.environment || 'Production'}</span>
                        {dep.branch && <span>· {dep.branch}</span>}
                        {dep.runtime && dep.runtime !== 'unknown' && <span>· {dep.runtime}</span>}
                        {depTime && <span>· {depTime}</span>}
                      </p>
                      {liveUrl && (
                        <a
                          href={liveUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-2 inline-flex max-w-full items-center gap-1.5 truncate font-mono text-[11px] text-[#12dce5] hover:text-[#68f7ff]"
                        >
                          <span className="truncate">{liveUrl.replace(/^https?:\/\//, '')}</span>
                          <ExternalLink className="h-3 w-3 shrink-0" />
                        </a>
                      )}
                      {dep.status === 'failed' && dep.errorMessage && (
                        <p className="mt-1.5 line-clamp-2 text-[11px] text-[#ec8f8f]">
                          {dep.errorMessage}
                        </p>
                      )}
                    </div>
                  );
                })}
                {deployments.length > 4 && (
                  <Link href={`/deploy?projectId=${encodeURIComponent(projectId)}`} className="block text-center text-[11px] font-medium text-[#9aaeba] hover:text-[#12dce5]">
                    View all {deployments.length} deployments
                  </Link>
                )}
              </div>
            )}
          </section>

          <section className="rounded-xl border border-white/[0.08] bg-[#101d2c]/90 p-5">
            <h2 className="text-[14px] font-semibold text-white">Project health</h2>
            <div className="mt-4 flex items-center gap-4 rounded-lg border border-white/[0.06] bg-[#0a0d15] p-3.5">
              <ReadinessGaugeSvg percent={progress} size={58} />
              <div>
                <p className="text-[12px] font-medium text-white">Completion</p>
                <p className="mt-0.5 text-[11px] text-[#909cad]">
                  {completedTasks} of {tasks.length} tasks completed
                </p>
              </div>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2.5">
              <div className="rounded-lg border border-white/[0.06] bg-[#0a0d15] p-3">
                <p className="text-[11px] text-[#909cad]">Branch</p>
                <p className="mt-1 flex items-center gap-1.5 font-mono text-[12px] text-white truncate">
                  <GitBranch className="h-3 w-3 shrink-0 text-[#12dce5]" />
                  <span className="truncate">{project.defaultBranch || 'main'}</span>
                </p>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-[#0a0d15] p-3">
                <p className="text-[11px] text-[#909cad]">Last activity</p>
                <p className="mt-1 flex items-center gap-1.5 font-mono text-[12px] text-white truncate">
                  <Clock className="h-3 w-3 shrink-0 text-[#12dce5]" />
                  <span className="truncate">{updatedLabel || 'Unknown'}</span>
                </p>
              </div>
            </div>
          </section>

          <section className="rounded-xl border border-white/[0.08] bg-[#101d2c]/90 p-5">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <AgentCoreGlyph className="h-4 w-4" />
                <h2 className="text-[14px] font-semibold text-white">AI agents</h2>
              </div>
              <div className="flex items-center gap-2">
                {runningAgentsCount > 0 && (
                  <span className="rounded-md border border-[#12dce5]/30 bg-[#12dce5]/10 px-2 py-0.5 font-mono text-[10px] font-medium text-[#a4edf0]">
                    {runningAgentsCount} running
                  </span>
                )}
                <Link href={`/ai-agents?projectId=${encodeURIComponent(projectId)}`} className="text-[11px] font-medium text-[#12dce5] hover:text-[#68f7ff]">
                  All runs
                </Link>
              </div>
            </div>
            {agentRuns.length === 0 ? (
              <p className="text-[12px] leading-relaxed text-[#9aaeba]">
                {project.intelligence?.aiAgents
                  ? 'AI agent support is enabled for this project. No project agent runs yet.'
                  : 'AI agent support is disabled for this project.'}
              </p>
            ) : (
              <div className="space-y-2.5">
                {agentRuns.slice(0, 4).map((run) => {
                  const runStatus = getAgentStatusMeta(run.status);
                  const runTime = formatRelativeTime(run.updatedAt || run.createdAt, nowTick);
                  return (
                    <div
                      key={run._id || run.id}
                      className="rounded-lg border border-white/[0.06] bg-[#0a0d15] p-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="line-clamp-1 text-[12px] font-medium text-white">{run.taskTitle}</p>
                        <span className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${runStatus.pillClass}`}>
                          {runStatus.label}
                        </span>
                      </div>
                      <p className="mt-1.5 flex flex-wrap items-center gap-1.5 font-mono text-[10.5px] text-[#909cad]">
                        {run.model && <span>{run.model}</span>}
                        {run.iterations > 0 && <span>· {run.iterations} iter</span>}
                        {run.diffSummary?.filesChanged > 0 && <span>· {run.diffSummary.filesChanged} files</span>}
                        {runTime && <span>· {runTime}</span>}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
