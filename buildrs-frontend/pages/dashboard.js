import { useState, useMemo, useEffect, useRef } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import Sidebar from '../components/Sidebar';
import AuthGuard from '../components/AuthGuard';
import useAuthStore from '../store/authStore';
import { useDashboard } from '../hooks/useDashboard';
import { isDemoTourActive } from '../lib/api';
import CreateProjectWizard from '../components/CreateProjectWizard';
import DashboardOnboarding from '../components/DashboardOnboarding';
import BrandIcon from '../components/BrandIcon';
import { IntegrationAppLogo } from '../components/IntegrationLogos';
import DashboardSkeleton from '../components/dashboard/DashboardSkeleton';
import DashboardLaunchpad from '../components/dashboard/DashboardLaunchpad';
import ActionQueueBanner from '../components/dashboard/ActionQueueBanner';
import ProjectsAndSprintPanel from '../components/dashboard/ProjectsAndSprintPanel';
import LivePulsePanel from '../components/dashboard/LivePulsePanel';
import { formatGreeting } from '../components/dashboard/DashboardUtils';
import {
  AlertTriangle,
  CheckSquare,
  Cpu,
  FolderKanban,
  GitBranch,
  Plug,
  Plus,
  RefreshCw,
  Rocket,
  Search,
} from 'lucide-react';

const CONNECTION_LABELS = {
  github: 'GitHub',
  figma: 'Figma',
  slack: 'Slack',
  discord: 'Discord',
  notion: 'Notion',
  vscode: 'VS Code',
  mcp: 'MCP',
  deploy: 'Deployments',
};

function ConnectionLogo({ provider }) {
  if (['github', 'figma', 'slack', 'discord'].includes(provider)) {
    return <IntegrationAppLogo provider={provider} className="h-3.5 w-3.5 shrink-0 text-[#e2e8f0]" />;
  }
  if (['notion', 'vscode'].includes(provider)) {
    return <BrandIcon platform={provider} className="h-3.5 w-3.5 shrink-0 text-[#e2e8f0]" />;
  }
  if (provider === 'mcp') return <Cpu className="h-3.5 w-3.5 shrink-0 text-[#12dce5]" />;
  if (provider === 'deploy') return <Rocket className="h-3.5 w-3.5 shrink-0 text-[#56e5a9]" />;
  return <Plug className="h-3.5 w-3.5 shrink-0 text-[#94a3b8]" />;
}

export default function Dashboard() {
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const subscription = useAuthStore((s) => s.subscription);
  const dashboardUserId = user?._id || user?.id || user?.userId || null;
  const { overview, integrations, projects, tasks, loading, refreshAll, loadStats, loadOverview, loadProjects } =
    useDashboard(dashboardUserId);

  const [hasHydrated, setHasHydrated] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [isCreatingProject, setIsCreatingProject] = useState(false);
  const [, setClockTick] = useState(() => Date.now());
  const openedNewProjectRef = useRef(false);

  useEffect(() => {
    setHasHydrated(true);
  }, []);

  useEffect(() => {
    if (router.isReady) {
      loadOverview({ forceRefresh: true });
      loadProjects({ forceRefresh: true });
    }
  }, [router.isReady, loadOverview, loadProjects]);

  const hasActiveDevelopment = Boolean(overview?.activeDevelopment);
  useEffect(() => {
    const ms = hasActiveDevelopment ? 3000 : 15000;
    const timer = setInterval(() => setClockTick(Date.now()), ms);
    return () => clearInterval(timer);
  }, [hasActiveDevelopment]);

  useEffect(() => {
    if (!router.isReady || openedNewProjectRef.current) return;
    if (router.query.newProject !== '1') return;
    openedNewProjectRef.current = true;
    setIsCreatingProject(true);
    router.replace('/dashboard', undefined, { shallow: true });
  }, [router]);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (q.length < 2) return [];
    const matches = [];

    (projects || []).forEach((p) => {
      if (`${p.name} ${p.description || ''}`.toLowerCase().includes(q)) {
        const pid = p._id || p.id;
        matches.push({
          key: `p-${pid || p.name}`,
          label: p.name,
          sub: 'Project',
          href: pid ? `/projects?id=${encodeURIComponent(pid)}` : '/projects',
          Icon: FolderKanban,
        });
      }
    });
    (tasks || []).forEach((t = {}) => {
      if (`${t.title || ''} ${t.status || ''}`.toLowerCase().includes(q)) {
        matches.push({
          key: `t-${t.id || t._id || t.title}`,
          label: t.title,
          sub: `Task · ${t.status || ''}`,
          href: '/tasks',
          Icon: CheckSquare,
        });
      }
    });
    (overview?.sprint?.items || []).forEach((s) => {
      if (s.title.toLowerCase().includes(q)) {
        matches.push({ key: `s-${s.id}`, label: s.title, sub: `Sprint · ${s.code}`, href: '/tasks', Icon: CheckSquare });
      }
    });
    (overview?.needsAttention || []).forEach((a) => {
      if (a.title.toLowerCase().includes(q)) {
        matches.push({ key: a.id, label: a.title, sub: 'Needs attention', href: a.href || '/tasks', Icon: AlertTriangle });
      }
    });

    return matches.slice(0, 8);
  }, [searchQuery, projects, tasks, overview]);

  const needsOnboarding = Boolean(user) && !user.onboardingCompleted && !isDemoTourActive();

  const goToResult = (href) => {
    if (needsOnboarding) return;
    setSearchOpen(false);
    setSearchQuery('');
    router.push(href);
  };

  const handleSearch = (e) => {
    e.preventDefault();
    if (searchResults.length > 0) goToResult(searchResults[0].href);
  };

  const handleProjectCreated = async () => {
    await Promise.all([loadStats(), loadOverview(), loadProjects()]);
    setIsCreatingProject(false);
  };

  const ws = overview?.workspace;
  const hasFailedLoad = !loading && !overview;
  const isEmpty = Boolean(overview?.isEmpty) || (!loading && overview && !(projects || []).length && !ws);
  const greetingName = user?.fullName?.split(' ')[0] || user?.name?.split(' ')[0] || 'there';
  const attentionItems = overview?.needsAttention || [];
  const openAttentionCount = attentionItems.length;
  const connections = useMemo(() => {
    const raw = (overview?.connections && overview.connections.length)
      ? overview.connections
      : (integrations || []).filter((item) => item?.connected);
    return raw.map((conn, idx) => {
      const provider = String(conn.provider || conn.platform || conn.id || '').toLowerCase();
      const isConnected = conn.connected !== undefined
        ? Boolean(conn.connected)
        : conn.status === 'ok';
      const label = (provider === 'mcp' || provider === 'deploy')
        ? (conn.title || CONNECTION_LABELS[provider] || provider)
        : (CONNECTION_LABELS[provider] || conn.name || conn.title || provider || 'Integration');
      return {
        key: conn.id || provider || `conn-${idx}`,
        provider,
        label,
        subtitle: conn.subtitle || '',
        isConnected,
        isWarn: conn.status === 'warn',
        href: provider === 'deploy' ? '/deploy' : '/integrations',
      };
    });
  }, [overview?.connections, integrations]);

  const sprintTotals = useMemo(() => {
    const inProg = overview?.sprint?.inProgress || 0;
    const inRev = overview?.sprint?.inReview || 0;
    const done = overview?.sprint?.completed || 0;
    const total = inProg + inRev + done;
    return {
      inProg,
      inRev,
      done,
      total,
      donePct: total ? (done / total) * 100 : 0,
      revPct: total ? (inRev / total) * 100 : 0,
      progPct: total ? (inProg / total) * 100 : 0,
    };
  }, [overview?.sprint]);

  if (!hasHydrated) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#0b0f17] text-white">
        <p className="text-sm text-[#9aaeba]">Loading workspace…</p>
      </div>
    );
  }

  return (
    <AuthGuard>
      <Head>
        <title>Overview — BuildrsHQ</title>
        <link rel="icon" href="/buildrs.png" />
      </Head>

      <div className="workspace-container bg-[#0b0f17] text-[#e2e8f0] min-h-screen flex">
        <Sidebar
          user={user}
          subscription={subscription}
          headerBranch={ws?.branch || 'main'}
          navLocked={needsOnboarding}
          searchContent={(
            <form onSubmit={handleSearch} className="ail-global-search">
              <Search className="h-4 w-4 text-[#9aaeba]" />
              <input
                type="text"
                placeholder="Search tasks, projects"
                value={searchQuery}
                onChange={(e) => { if (needsOnboarding) return; setSearchQuery(e.target.value); setSearchOpen(true); }}
                onFocus={() => { if (!needsOnboarding) setSearchOpen(true); }}
                onBlur={() => setTimeout(() => setSearchOpen(false), 150)}
                readOnly={needsOnboarding}
                aria-label="Search tasks and projects"
              />
              {searchOpen && searchQuery.trim().length >= 2 && (
                <div className="absolute top-full mt-2 left-0 right-0 bg-[#0c111b] border border-white/[0.1] rounded-md shadow-2xl overflow-hidden z-40">
                  {searchResults.length === 0 ? (
                    <div className="px-3.5 py-2.5 text-xs text-[#8b9bb0]">No matches for “{searchQuery}”</div>
                  ) : (
                    searchResults.map((result) => {
                      const Icon = result.Icon;
                      return (
                        <button
                          key={result.key}
                          type="button"
                          onMouseDown={(e) => { e.preventDefault(); goToResult(result.href); }}
                          className="w-full flex items-center gap-3 px-3.5 py-2 text-left hover:bg-white/[0.04] transition"
                        >
                          <Icon className="w-3.5 h-3.5 text-[#94a3b8] shrink-0" />
                          <span className="min-w-0 flex-1">
                            <span className="block text-xs font-medium text-[#f1f5f9] truncate">{result.label}</span>
                            <span className="block text-[11px] text-[#64748b]">{result.sub}</span>
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </form>
          )}
        />

        <main className="workspace-main flex-1 flex flex-col min-w-0 bg-[#0b0f17]">
          {needsOnboarding ? (
            <DashboardOnboarding
              user={user}
              onComplete={() => {
                loadStats();
                loadOverview({ forceRefresh: true });
                loadProjects({ forceRefresh: true });
              }}
            />
          ) : isCreatingProject ? (
            <CreateProjectWizard
              onClose={() => setIsCreatingProject(false)}
              onCreated={handleProjectCreated}
            />
          ) : (
            <>
              {/* Uniform Sticky Workspace Header */}
              <header className="workspace-header">
                <div className="min-w-0">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h1 className="workspace-title">
                      {formatGreeting()}, {greetingName}
                    </h1>
                    <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[#7c8ca1]">
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          loading ? 'bg-[#64748b]' : openAttentionCount > 0 ? 'bg-[#e5b84a]' : 'bg-[#56e5a9]'
                        }`}
                      />
                      {loading
                        ? 'Syncing'
                        : openAttentionCount > 0
                          ? `${openAttentionCount} pending`
                          : 'Nominal'}
                    </span>
                  </div>
                  <p className="mt-0.5 flex items-center gap-2 text-[12.5px] text-[#7c8ca1] flex-wrap">
                    <span>{ws?.name || 'Workspace'}</span>
                    <span>·</span>
                    <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[#94a3b8]">
                      <GitBranch className="h-3 w-3" />
                      {ws?.branch || 'main'}
                    </span>
                    {(ws?.repoFullName || ws?.fullName) && (
                      <>
                        <span>·</span>
                        <span className="font-mono text-[11px] text-[#7c8ca1] truncate max-w-[220px]">
                          {ws.repoFullName || ws.fullName}
                        </span>
                      </>
                    )}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => router.push('/editor')}
                    className="btn-workspace btn-secondary"
                  >
                    Open Editor
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsCreatingProject(true)}
                    className="btn-workspace btn-primary"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    New Project
                  </button>
                </div>
              </header>

              <div className="w-full px-5 sm:px-6 py-5 space-y-4">

              {/* Main Content States */}
              {loading && !overview ? (
                <DashboardSkeleton />
              ) : hasFailedLoad ? (
                <div className="rounded-lg border border-white/[0.08] bg-[#0c111b] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <h2 className="text-[14px] font-semibold text-[#f1f5f9]">Unable to load workspace overview</h2>
                    <p className="mt-1 text-[12.5px] text-[#7c8ca1]">
                      Check your connection or retry syncing workspace telemetry.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => refreshAll?.({ forceRefresh: true })}
                    className="inline-flex items-center gap-1.5 self-start sm:self-center rounded-md border border-white/[0.12] bg-[#111826] px-3 py-1.5 text-[12px] font-medium text-white hover:border-white/[0.24]"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Retry
                  </button>
                </div>
              ) : isEmpty ? (
                <DashboardLaunchpad
                  onCreateProject={() => setIsCreatingProject(true)}
                  onOpenAgent={() => router.push('/ai-agents')}
                  onOpenIntegrations={() => router.push('/integrations')}
                />
              ) : (
                <>
                  <ActionQueueBanner
                    items={attentionItems}
                    onNavigate={(href) => router.push(href)}
                  />

                  {/* Unified 4-Column Telemetry Strip (no cards inside cards) */}
                  <section className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-white/[0.06] rounded-lg border border-white/[0.08] bg-[#0f1521]">
                    {[
                      { label: 'Open tasks', value: ws?.openTasks ?? 0 },
                      {
                        label: 'Agents running',
                        value: ws?.agentsRunning ?? 0,
                        accent: (ws?.agentsRunning ?? 0) > 0,
                      },
                      {
                        label: 'Validation',
                        value: ws?.validationPercent != null ? `${ws.validationPercent}%` : '—',
                      },
                      {
                        label: 'Sprint completion',
                        value: sprintTotals.total > 0 ? `${Math.round(sprintTotals.donePct)}%` : '—',
                      },
                    ].map((stat) => (
                      <div key={stat.label} className="px-4 py-3">
                        <div className="text-[11px] font-medium text-[#64748b]">{stat.label}</div>
                        <div
                          className={`mt-1 font-mono text-[18px] font-semibold tabular-nums ${
                            stat.accent ? 'text-[#12dce5]' : 'text-[#f8fafc]'
                          }`}
                        >
                          {stat.value}
                        </div>
                      </div>
                    ))}
                  </section>

                  {/* Unified 12-Col Hairline-Divided Workspace */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-white/[0.06] rounded-lg border border-white/[0.08] bg-[#0f1521] overflow-hidden">
                    <ProjectsAndSprintPanel
                      projects={projects || []}
                      sprint={overview?.sprint}
                      sprintTotals={sprintTotals}
                      onNavigate={(href) => router.push(href)}
                      onNewProject={() => setIsCreatingProject(true)}
                    />
                    <LivePulsePanel
                      overview={overview}
                      onNavigate={(href) => router.push(href)}
                    />
                  </div>

                  {/* Slim Footer Strip */}
                  <footer className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-1 pt-1 text-[11.5px] text-[#64748b]">
                    <div className="flex items-center flex-wrap gap-2">
                      <span className="font-mono uppercase tracking-wider text-[10.5px] mr-1">Integrations</span>
                      {connections.length === 0 ? (
                        <span>None connected</span>
                      ) : (
                        connections.slice(0, 6).map((conn) => (
                          <button
                            key={conn.key}
                            type="button"
                            onClick={() => router.push(conn.href)}
                            title={conn.subtitle ? `${conn.label} · ${conn.subtitle}` : conn.label}
                            className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#0f1521] px-2 py-1 text-[11.5px] font-medium text-[#cbd5e1] transition hover:border-white/[0.2] hover:text-white"
                          >
                            <ConnectionLogo provider={conn.provider} />
                            <span>{conn.label}</span>
                            {(conn.isConnected || conn.isWarn) && (
                              <span
                                className={`h-1.5 w-1.5 rounded-full ${
                                  conn.isWarn ? 'bg-[#e5b84a]' : 'bg-[#56e5a9]'
                                }`}
                                aria-hidden="true"
                              />
                            )}
                          </button>
                        ))
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => router.push('/integrations')}
                      className="self-start sm:self-center shrink-0 text-[#94a3b8] hover:text-white transition"
                    >
                      Manage integrations →
                    </button>
                  </footer>
                </>
              )}
              </div>
            </>
          )}
        </main>
      </div>
    </AuthGuard>
  );
}
