import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import Sidebar from '../components/Sidebar';
import AuthGuard from '../components/AuthGuard';
import useAuthStore from '../store/authStore';
import CreateProjectWizard from '../components/CreateProjectWizard';
import ProjectDetails from '../components/ProjectDetails';
import { ProjectMarkGlyph } from '../components/DashboardIcons';
import { agentApi, apiFetch, peekApiCache, projectApi } from '../lib/api';
import { deploymentMatchesProject, enrichProjectsWithLiveData, normalizeId } from '../lib/projectMetrics';
import useProjectRealtime from '../lib/useProjectRealtime';
import { subscribeRealtimeDomain } from '../lib/realtimeClient';
import { ArrowUpRight, ExternalLink, GitBranch, RefreshCw } from 'lucide-react';
import { LiveStatusOrb } from '../components/LiveTelemetry';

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

function getDeploymentBadge(deploymentStats) {
  const latest = deploymentStats?.latest;
  if (!latest) return { label: 'Not deployed', tone: 'text-[#748194]', dot: 'bg-[#748194]', url: null };
  if (deploymentStats.active > 0 || ['pending', 'building', 'deploying'].includes(latest.status)) {
    return { label: 'Deploying', tone: 'text-[#12dce5]', dot: 'bg-[#12dce5]', url: null };
  }
  if (latest.status === 'success') {
    const url = latest.deployedUrl || (latest.subdomain ? `https://${latest.subdomain}.buildrshq.dev` : null);
    return { label: 'Live', tone: 'text-[#56e5a9]', dot: 'bg-[#56e5a9]', url };
  }
  if (latest.status === 'failed') {
    return { label: 'Failed', tone: 'text-[#ec8f8f]', dot: 'bg-[#ec8f8f]', url: null };
  }
  return { label: String(latest.status || 'Stopped'), tone: 'text-[#9aaeba]', dot: 'bg-[#909cad]', url: null };
}

function ProjectsGridSkeleton() {
  return (
    <section
      className="grid flex-1 grid-cols-1 gap-px overflow-hidden rounded-lg border border-white/[0.08] bg-white/[0.07] md:grid-cols-2"
      role="status"
      aria-label="Loading projects"
    >
      {[0, 1, 2, 3].map((index) => (
        <article
          key={index}
          className="bg-[#0f1521] p-5"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-2">
              <div className="h-4 w-40 animate-pulse rounded bg-white/[0.08]" />
              <div className="h-3 w-56 max-w-full animate-pulse rounded bg-white/[0.05]" />
            </div>
            <div className="h-5 w-14 shrink-0 animate-pulse rounded bg-white/[0.06]" />
          </div>

          <div className="mt-4 flex gap-1.5">
            <div className="h-5 w-14 animate-pulse rounded bg-[#080c13]" />
            <div className="h-5 w-16 animate-pulse rounded bg-[#080c13]" />
            <div className="h-5 w-12 animate-pulse rounded bg-[#080c13]" />
          </div>

          <div className="mt-4 grid grid-cols-3 divide-x divide-white/[0.06] rounded-md border border-white/[0.06] bg-[#080c13]">
            {[0, 1, 2].map((cell) => (
              <div key={cell} className="px-3 py-2 space-y-1.5">
                <div className="h-2.5 w-10 animate-pulse rounded bg-white/[0.05]" />
                <div className="h-3.5 w-12 animate-pulse rounded bg-white/[0.08]" />
              </div>
            ))}
          </div>

          <div className="mt-3.5 flex items-center justify-between border-t border-white/[0.06] pt-3">
            <div className="h-3 w-24 animate-pulse rounded bg-white/[0.05]" />
            <div className="h-3 w-14 animate-pulse rounded bg-white/[0.05]" />
          </div>
        </article>
      ))}
    </section>
  );
}

export default function Projects() {
  const router = useRouter();
  const user = useAuthStore((state) => state.user);
  const subscription = useAuthStore((state) => state.subscription);
  const [hasHydrated, setHasHydrated] = useState(false);
  const [isCreatingProject, setIsCreatingProject] = useState(false);
  const [createSourceType, setCreateSourceType] = useState('scratch');
  const [selectedProjectId, setSelectedProjectId] = useState(null);
  const cachedInitialProjects = peekApiCache('/api/projects')?.projects;
  const [projects, setProjects] = useState(() => (Array.isArray(cachedInitialProjects) ? cachedInitialProjects : []));
  const [loadingProjects, setLoadingProjects] = useState(() => !Array.isArray(cachedInitialProjects));
  const [refreshingProjects, setRefreshingProjects] = useState(false);
  const [projectsError, setProjectsError] = useState('');
  const [nowTick, setNowTick] = useState(() => Date.now());
  const refreshTimerRef = useRef(null);
  const hasLoadedProjectsRef = useRef(Array.isArray(cachedInitialProjects));

  const activeProjectCount = projects.filter((project) => project.status === 'active').length;
  const completedProjectCount = projects.filter((project) => project.status === 'completed').length;
  const liveDeploymentCount = projects.reduce((total, project) => total + (Number(project.deploymentStats?.live) || 0), 0);
  const activeDeploymentCount = projects.reduce((total, project) => total + (Number(project.deploymentStats?.active) || 0), 0);
  const averageProgress = projects.length
    ? Math.round(projects.reduce((total, project) => total + (Number(project.progress) || 0), 0) / projects.length)
    : 0;

  const hasRealtimeWork = useMemo(() => (
    projects.some((project) => (
      ['pending', 'provisioning'].includes(project.provisioningStatus) ||
      (project.deploymentStats?.active || 0) > 0 ||
      (project.agentStats?.running || 0) > 0
    ))
  ), [projects]);

  const loadProjects = useCallback(async ({ silent = false, forceRefresh = true } = {}) => {
    const keepVisible = silent || hasLoadedProjectsRef.current;
    if (keepVisible) {
      setRefreshingProjects(true);
    } else {
      setLoadingProjects(true);
      setProjectsError('');
    }
    try {
      const fetchOpts = forceRefresh ? { forceRefresh: true } : {};
      const [projectsRes, tasksRes, deploymentsRes, sessionsRes] = await Promise.allSettled([
        projectApi.list(fetchOpts),
        projectApi.listTasks(fetchOpts),
        apiFetch('/api/deployments', fetchOpts),
        agentApi.sessions({ lite: true, ...fetchOpts }),
      ]);

      if (projectsRes.status !== 'fulfilled') {
        throw projectsRes.reason || new Error('Could not load projects.');
      }
      const response = projectsRes.value;
      if (!response?.success || !Array.isArray(response.projects)) {
        throw new Error(response?.message || 'Could not load projects.');
      }

      const rawProjects = response.projects;
      const tasks = tasksRes.status === 'fulfilled' && Array.isArray(tasksRes.value?.tasks)
        ? tasksRes.value.tasks
        : null;
      const deployments = deploymentsRes.status === 'fulfilled' && Array.isArray(deploymentsRes.value?.deployments)
        ? deploymentsRes.value.deployments
        : null;
      const agentRuns = sessionsRes.status === 'fulfilled' && Array.isArray(sessionsRes.value?.sessions)
        ? sessionsRes.value.sessions
        : null;

      let specsByProject = null;
      if (rawProjects.some((p) => p.specCount == null)) {
        const specEntries = await Promise.allSettled(
          rawProjects.map(async (project) => {
            const pid = normalizeId(project.id || project._id);
            const specRes = await apiFetch(`/api/v1/specs/project/${pid}`, { noCache: true });
            return [pid, Array.isArray(specRes?.specs) ? specRes.specs : []];
          })
        );
        specsByProject = new Map();
        for (const result of specEntries) {
          if (result.status === 'fulfilled' && result.value[0]) {
            specsByProject.set(result.value[0], result.value[1]);
          }
        }
      }

      const enriched = enrichProjectsWithLiveData(rawProjects, {
        tasks,
        deployments,
        agentRuns,
        specsByProject,
      });

      hasLoadedProjectsRef.current = true;
      setProjects(enriched);
      setProjectsError('');
      setNowTick(Date.now());
    } catch (error) {
      if (!silent && !hasLoadedProjectsRef.current) {
        setProjectsError(error.message || 'Could not load projects. Please try again.');
      }
    } finally {
      if (keepVisible) {
        setRefreshingProjects(false);
      } else {
        setLoadingProjects(false);
      }
    }
  }, []);

  const scheduleSilentRefresh = useCallback(() => {
    if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    refreshTimerRef.current = setTimeout(() => {
      refreshTimerRef.current = null;
      loadProjects({ silent: true, forceRefresh: true });
    }, 150);
  }, [loadProjects]);

  useEffect(() => {
    setHasHydrated(true);
    loadProjects();
    return () => {
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    };
  }, [loadProjects]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        loadProjects({ silent: true });
      }
    };
    const onFocus = () => loadProjects({ silent: true });
    const offDomain = subscribeRealtimeDomain(['projects', 'tasks', 'deployments', 'agents', 'specs'], () => {
      scheduleSilentRefresh();
    });
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onFocus);
    const clockTimer = setInterval(() => setNowTick(Date.now()), 30000);
    return () => {
      offDomain();
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onFocus);
      clearInterval(clockTimer);
    };
  }, [loadProjects, scheduleSilentRefresh]);

  useEffect(() => {
    if (selectedProjectId || isCreatingProject) return undefined;
    const pollMs = hasRealtimeWork ? 5000 : 30000;
    const interval = setInterval(() => {
      loadProjects({ silent: true });
    }, pollMs);
    return () => clearInterval(interval);
  }, [hasRealtimeWork, selectedProjectId, isCreatingProject, loadProjects]);

  useProjectRealtime({
    onProjectUpdate: (payload) => {
      if (payload?.projectId && payload?.provisioningStatus) {
        setProjects((current) => current.map((project) => (
          String(project.id) === String(payload.projectId)
            ? {
                ...project,
                provisioningStatus: payload.provisioningStatus,
                provisionedFileCount: payload.provisionedFileCount ?? project.provisionedFileCount,
                lastActivityAt: payload.timestamp || new Date().toISOString(),
              }
            : project
        )));
      }
      scheduleSilentRefresh();
    },
    onDeploymentUpdate: (payload) => {
      const patch = payload?.deployment;
      const depId = payload?.deploymentId ? String(payload.deploymentId) : null;
      if (patch && depId) {
        setProjects((current) => current.map((project) => {
          const latest = project.deploymentStats?.latest;
          const matchesLatest = latest && String(latest._id || latest.id) === depId;
          const matchesProject = deploymentMatchesProject(patch, project, current);
          if (!matchesLatest && !matchesProject) return project;
          const mergedLatest = { ...(latest || {}), ...patch, _id: depId, id: depId };
          return {
            ...project,
            lastActivityAt: payload.timestamp || new Date().toISOString(),
            deploymentStats: {
              ...(project.deploymentStats || {}),
              total: Math.max(project.deploymentStats?.total || 0, 1),
              live: mergedLatest.status === 'success' ? Math.max(project.deploymentStats?.live || 0, 1) : (project.deploymentStats?.live || 0),
              active: ['pending', 'building', 'deploying'].includes(mergedLatest.status) ? 1 : 0,
              latest: mergedLatest,
            },
          };
        }));
      }
      if (!patch || ['success', 'failed', 'stopped'].includes(patch.status)) {
        scheduleSilentRefresh();
      }
    },
    onAgentStatus: () => {
      scheduleSilentRefresh();
    },
  });

  const requestedCreateSource = router.isReady && typeof router.query.createSource === 'string'
    ? router.query.createSource
    : null;
  useEffect(() => {
    if (requestedCreateSource !== 'github' && requestedCreateSource !== 'scratch') return;
    setCreateSourceType(requestedCreateSource);
    setIsCreatingProject(true);
    router.replace('/projects', undefined, { shallow: true });
  }, [router, requestedCreateSource]);

  const requestedProjectId = router.isReady
    ? (typeof router.query.id === 'string'
      ? router.query.id
      : (typeof router.query.projectId === 'string' ? router.query.projectId : null))
    : null;
  const prevRequestedProjectIdRef = useRef(null);
  useEffect(() => {
    if (requestedProjectId) {
      setSelectedProjectId(requestedProjectId);
    } else if (prevRequestedProjectIdRef.current) {
      setSelectedProjectId(null);
    }
    prevRequestedProjectIdRef.current = requestedProjectId;
  }, [requestedProjectId]);

  if (!hasHydrated) {
    return (
      <div className="min-h-screen bg-[#0b0f17] p-6 lg:p-7 text-white">
        <div className="w-full space-y-5">
          <div className="h-14 w-64 animate-pulse rounded-md bg-white/[0.04]" />
          <div className="h-16 animate-pulse rounded-lg border border-white/[0.08] bg-[#0f1521]" />
          <ProjectsGridSkeleton />
        </div>
      </div>
    );
  }

  return (
    <AuthGuard>
      <Head>
        <title>Projects - BuildrsHQ</title>
        <link rel="icon" href="/buildrs.png" />
      </Head>

      <div className="workspace-container min-h-screen bg-[#0b0f17] text-white">
        <Sidebar user={user} subscription={subscription} headerBranch="main" />

        <main className="workspace-main min-w-0 bg-[#0b0f17]">
          {selectedProjectId ? (
            <ProjectDetails
              projectId={selectedProjectId}
              onBack={() => {
                setSelectedProjectId(null);
                if (router.query.id || router.query.projectId) {
                  router.replace('/projects', undefined, { shallow: true });
                }
                loadProjects({ silent: true });
              }}
              onCreateTask={() => router.push({ pathname: '/tasks', query: { action: 'new', projectId: selectedProjectId } })}
            />
          ) : isCreatingProject ? (
            <CreateProjectWizard
              initialSourceType={createSourceType}
              onClose={() => setIsCreatingProject(false)}
              onCreated={(project) => {
                const projectId = project?.id || project?._id;
                setIsCreatingProject(false);
                loadProjects({ silent: true });
                if (projectId) setSelectedProjectId(projectId);
              }}
            />
          ) : (
            <>
              {/* Uniform Sticky Workspace Header */}
              <header className="workspace-header">
                <div className="min-w-0">
                  <h1 className="workspace-title">Projects</h1>
                  <p className="workspace-subtitle mt-0.5">
                    Create and manage product repositories, specifications, and deliveries.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => loadProjects({ silent: true })}
                    disabled={loadingProjects || refreshingProjects}
                    title="Refresh live project data"
                    className="btn-workspace btn-secondary"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${refreshingProjects ? 'animate-spin text-[#12dce5]' : ''}`} />
                    {refreshingProjects ? 'Syncing' : 'Sync'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCreateSourceType('github');
                      setIsCreatingProject(true);
                    }}
                    className="btn-workspace btn-secondary"
                  >
                    Import from GitHub
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCreateSourceType('scratch');
                      setIsCreatingProject(true);
                    }}
                    className="btn-workspace btn-primary"
                  >
                    New Project
                  </button>
                </div>
              </header>

              <div className="projects-content flex flex-col gap-4 px-5 sm:px-6 py-5">
              {/* Unified 4-Column Telemetry Strip */}
              <section
                className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-white/[0.06] rounded-lg border border-white/[0.08] bg-[#0f1521]"
                aria-label="Project overview"
              >
                {[
                  {
                    label: 'Total projects',
                    detail: 'Across workspace',
                    value: projects.length,
                  },
                  {
                    label: 'Active',
                    detail: `${completedProjectCount} completed`,
                    value: activeProjectCount,
                  },
                  {
                    label: 'Live deployments',
                    detail: activeDeploymentCount > 0 ? `${activeDeploymentCount} building` : 'Production',
                    value: liveDeploymentCount,
                    accent: liveDeploymentCount > 0,
                  },
                  {
                    label: 'Avg progress',
                    detail: 'From live tasks',
                    value: `${averageProgress}%`,
                  },
                ].map((stat) => (
                  <div key={stat.label} className="px-4 py-3">
                    <div className="text-[11px] font-medium text-[#64748b]">{stat.label}</div>
                    {loadingProjects ? (
                      <div className="mt-1.5 h-5 w-12 animate-pulse rounded bg-white/[0.08]" />
                    ) : (
                      <div className={`mt-1 font-mono text-[18px] font-semibold leading-none tabular-nums ${stat.accent ? 'text-[#12dce5]' : 'text-[#f8fafc]'}`}>
                        {projectsError ? '—' : stat.value}
                      </div>
                    )}
                    <div className="mt-1 text-[11px] text-[#64748b]">{stat.detail}</div>
                  </div>
                ))}
              </section>

              {projectsError ? (
                <section className="flex min-h-[260px] flex-col items-center justify-center rounded-lg border border-[#ff6b72]/25 bg-[#0f1521] px-6 py-10 text-center">
                  <p role="alert" className="text-[13px] font-medium text-[#ff9aa0]">{projectsError}</p>
                  <button
                    type="button"
                    onClick={() => loadProjects({ silent: false })}
                    className="btn-workspace btn-secondary mt-4"
                  >
                    <RefreshCw className="h-3.5 w-3.5" /> Try again
                  </button>
                </section>
              ) : loadingProjects ? (
                <ProjectsGridSkeleton />
              ) : projects.length === 0 ? (
                <section className="flex min-h-[360px] flex-1 flex-col items-center justify-center rounded-lg border border-white/[0.08] bg-[#0f1521] px-6 py-12 text-center">
                  <h2 className="text-[16px] font-semibold tracking-tight text-[#f8fafc]">No projects yet</h2>
                  <p className="mt-1.5 max-w-md text-[13px] leading-relaxed text-[#7c8ca1]">
                    You haven’t added any projects yet. Create a new project from scratch or import a repository from GitHub.
                  </p>
                  <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setCreateSourceType('github');
                        setIsCreatingProject(true);
                      }}
                      className="btn-workspace btn-secondary"
                    >
                      Import from GitHub
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCreateSourceType('scratch');
                        setIsCreatingProject(true);
                      }}
                      className="btn-workspace btn-primary"
                    >
                      Create New Project
                    </button>
                  </div>
                </section>
              ) : (
                <section className="grid flex-1 grid-cols-1 content-start gap-px overflow-hidden rounded-lg border border-white/[0.08] bg-white/[0.07] md:grid-cols-2" aria-label="Projects">
                  {projects.map((project) => {
                    const progress = Math.min(100, Math.max(0, Number(project.progress) || 0));
                    const technologies = Array.isArray(project.technologies) && project.technologies.length
                      ? project.technologies
                      : (Array.isArray(project.tags) ? project.tags : []);
                    const statusLabel = project.status || 'active';
                    const isActive = statusLabel === 'active';
                    const taskTotal = Number(project.taskStats?.total) || 0;
                    const taskCompleted = Number(project.taskStats?.completed) || 0;
                    const deployBadge = getDeploymentBadge(project.deploymentStats);
                    const runningAgents = Number(project.agentStats?.running) || 0;
                    const reviewAgents = Number(project.agentStats?.awaitingReview) || 0;
                    const specCount = Number(project.specCount) || 0;
                    const fileCount = Number(project.fileCount ?? project.provisionedFileCount) || 0;
                    const updatedLabel = formatRelativeTime(project.lastActivityAt || project.updatedAt, nowTick);

                    return (
                      <article
                        key={project.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => setSelectedProjectId(project.id)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            setSelectedProjectId(project.id);
                          }
                        }}
                        aria-label={`Open ${project.name} project details`}
                        className="group flex min-w-0 flex-col bg-[#0f1521] p-5 text-left transition hover:bg-[#131b2b]"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex min-w-0 items-center gap-3">
                            <ProjectMarkGlyph
                              sourceType={project.sourceType}
                              githubRepoName={project.githubRepoName}
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <h2 className="truncate text-[14.5px] font-semibold tracking-tight text-[#f8fafc] group-hover:text-white transition-colors">
                                  {project.name}
                                </h2>
                                <span
                                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${isActive ? 'bg-[#56e5a9]' : 'bg-[#64748b]'}`}
                                  aria-hidden="true"
                                />
                              </div>
                              <p className="mt-0.5 truncate text-[12px] text-[#7c8ca1]">
                                {project.description || 'No description provided.'}
                              </p>
                            </div>
                          </div>
                          <ArrowUpRight className="h-4 w-4 shrink-0 text-[#64748b] transition group-hover:text-[#e2e8f0]" aria-hidden="true" />
                        </div>

                        <div className="mt-3.5 flex min-h-5 flex-wrap items-center gap-1.5">
                          {technologies.length ? technologies.slice(0, 4).map((technology) => (
                            <span
                              key={technology}
                              className="rounded border border-white/[0.08] bg-[#080c13] px-2 py-0.5 font-mono text-[10.5px] text-[#94a3b8]"
                            >
                              {technology}
                            </span>
                          )) : (
                            <span className="text-[11px] text-[#64748b]">
                              {fileCount ? `${fileCount} workspace files` : 'No stack tags'}
                            </span>
                          )}
                          {technologies.length > 4 && (
                            <span className="rounded border border-white/[0.07] bg-[#080c13] px-1.5 py-0.5 font-mono text-[10.5px] text-[#7c8ca1]">
                              +{technologies.length - 4}
                            </span>
                          )}
                          {(runningAgents > 0 || reviewAgents > 0) && (
                            <span className="ml-auto inline-flex items-center gap-1 rounded border border-[#12dce5]/30 bg-[#12dce5]/10 px-2 py-0.5 font-mono text-[10px] font-medium text-[#8cf0f5]">
                              <LiveStatusOrb tone={runningAgents > 0 ? 'cyan' : 'amber'} size={7} />
                              {runningAgents > 0 ? `${runningAgents} running` : `${reviewAgents} review`}
                            </span>
                          )}
                        </div>

                        <div className="mt-3.5 grid grid-cols-3 divide-x divide-white/[0.06] border-t border-b border-white/[0.06] py-2.5">
                          <div className="pr-3">
                            <p className="text-[10.5px] text-[#64748b]">Tasks</p>
                            <p className="mt-0.5 truncate font-mono text-[12px] font-medium tabular-nums text-[#e2e8f0]">
                              {taskTotal > 0 ? `${taskCompleted}/${taskTotal}` : '0'}
                            </p>
                          </div>
                          <div className="px-3">
                            <p className="text-[10.5px] text-[#64748b]">Deployment</p>
                            <p className={`mt-0.5 flex items-center gap-1.5 truncate text-[12px] font-medium ${deployBadge.tone}`}>
                              <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${deployBadge.dot}`} aria-hidden="true" />
                              <span className="truncate">{deployBadge.label}</span>
                            </p>
                          </div>
                          <div className="pl-3">
                            <p className="text-[10.5px] text-[#64748b]">Progress</p>
                            <p className="mt-0.5 font-mono text-[12px] font-semibold tabular-nums text-[#56e5a9]">{progress}%</p>
                          </div>
                        </div>

                        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 text-[11px] text-[#64748b]">
                          <span className="inline-flex min-w-0 items-center gap-1.5 truncate font-mono">
                            <GitBranch className="h-3 w-3 shrink-0 text-[#12dce5]" />
                            <span>{project.defaultBranch || 'main'}</span>
                            {project.githubRepoName && (
                              <span className="truncate text-[#748194]">· {project.githubRepoName}</span>
                            )}
                            {deployBadge.url && (
                              <a
                                href={deployBadge.url}
                                target="_blank"
                                rel="noreferrer"
                                onClick={(event) => event.stopPropagation()}
                                className="inline-flex items-center gap-1 rounded border border-[#56e5a9]/25 bg-[#56e5a9]/10 px-1.5 py-0.5 text-[10px] font-medium text-[#56e5a9] hover:border-[#56e5a9]/50"
                              >
                                Live <ExternalLink className="h-2.5 w-2.5" />
                              </a>
                            )}
                          </span>
                          <span className="ml-2 flex shrink-0 items-center gap-2">
                            <button type="button" onClick={async (event) => { event.stopPropagation(); if (!window.confirm('Delete this project and its tasks?')) return; try { await apiFetch(`/api/projects/${project.id || project._id}`, { method: 'DELETE' }); setProjects((current) => current.filter((item) => String(item.id || item._id) !== String(project.id || project._id))); } catch (err) { setProjectsError(err.message || 'Failed to delete project'); } }} title="Delete project" aria-label="Delete project" className="rounded border border-[#ec1414]/30 bg-[#ec1414]/10 px-1.5 py-0.5 text-[10px] font-medium text-[#ec8f8f] hover:border-[#ec1414]/60">Delete</button>
                            {project.provisioningStatus === 'failed' && (
                              <span className="text-[#ec8f8f] font-medium">Setup failed</span>
                            )}
                            {project.provisioningStatus === 'not_started' && (
                              <span className="text-[#e5b84a] font-medium">Setup pending</span>
                            )}
                            {['pending', 'provisioning'].includes(project.provisioningStatus) && (
                              <span className="text-[#12dce5] font-medium">Setting up</span>
                            )}
                            {specCount > 0 && <span className="font-mono">{specCount} spec{specCount === 1 ? '' : 's'}</span>}
                            {updatedLabel && <span className="font-mono">{updatedLabel}</span>}
                          </span>
                        </div>
                      </article>
                    );
                  })}
                </section>
              )}
            </div>
            </>
          )}
        </main>
      </div>
    </AuthGuard>
  );
}
