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
import {
  AgentCoreGlyph,
  ConnectionMark,
  DebugStreamGlyph,
  DeployPipelineGlyph,
  EmptySchematic,
  ReadinessGaugeSvg,
  TerminalWindowGlyph,
  ValidationGateGlyph,
  WorkspaceCubeGlyph,
} from '../components/DashboardIcons';
import {
  Plus,
  Search,
  ChevronRight,
  ArrowRight,
  CheckCircle2,
  CheckSquare,
  AlertTriangle,
  GitBranch,
  FileCode,
  FolderKanban,
  Users,
  Activity,
} from 'lucide-react';

function formatGreeting() {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

function relativeTime(date) {
  if (!date) return '';
  const diff = Math.floor((Date.now() - new Date(date).getTime()) / 1000);
  if (diff < 60) return 'just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  if (diff < 604800) return `${Math.floor(diff / 86400)}d ago`;
  return new Date(date).toLocaleDateString();
}

function ActivityGlyph({ type }) {
  if (type === 'deploy') return <DeployPipelineGlyph className="h-3.5 w-3.5" />;
  if (type === 'git') return <GitBranch className="h-3.5 w-3.5 text-[#12dce5]" />;
  if (type === 'code') return <FileCode className="h-3.5 w-3.5 text-[#54a4f2]" />;
  if (type === 'team') return <Users className="h-3.5 w-3.5 text-[#e5b84a]" />;
  return <Activity className="h-3.5 w-3.5 text-[#c795e8]" />;
}

function AttentionMeta(item) {
  if (item.type === 'validation') {
    return {
      Glyph: ValidationGateGlyph,
      accentBorder: 'border-l-[#ec8f8f]',
      chip: 'bg-[#ec1414]/10 text-[#ec8f8f] border-[#ec1414]/25',
      actionLabel: item.actionLabel || 'Inspect failures',
    };
  }
  if (item.type === 'deployment') {
    return {
      Glyph: DeployPipelineGlyph,
      accentBorder: 'border-l-[#e5b84a]',
      chip: 'bg-[#e5b84a]/10 text-[#e5b84a] border-[#e5b84a]/25',
      actionLabel: item.actionLabel || 'Review deploy',
    };
  }
  return {
    Glyph: AgentCoreGlyph,
    accentBorder: 'border-l-[#12dce5]',
    chip: 'bg-[#12dce5]/10 text-[#a4edf0] border-[#12dce5]/25',
    actionLabel: item.actionLabel || 'Review changes',
  };
}

export default function Dashboard() {
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const subscription = useAuthStore((s) => s.subscription);
  const dashboardUserId = user?._id || user?.id || user?.userId || null;
  const { overview, projects, tasks, loading, loadStats, loadOverview, loadProjects } = useDashboard(dashboardUserId);

  const [hasHydrated, setHasHydrated] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [showDevTabNav, setShowDevTabNav] = useState('Terminal');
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
    const ms = hasActiveDevelopment ? 2000 : 15000;
    const timer = setInterval(() => setClockTick(Date.now()), ms);
    return () => clearInterval(timer);
  }, [hasActiveDevelopment]);

  // Onboarding hands off with ?newProject=1 so "Create your first project"
  // lands directly in the existing wizard.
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
        matches.push({ key: `p-${p.name}`, label: p.name, sub: 'Project', href: '/workspace', Icon: FolderKanban });
      }
    });
    (tasks || []).forEach((t = {}) => {
      if (`${t.title || ''} ${t.status || ''}`.toLowerCase().includes(q)) {
        matches.push({ key: `t-${t.id || t._id || t.title}`, label: t.title, sub: `Task · ${t.status || ''}`, href: '/tasks', Icon: CheckSquare });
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
  const isEmpty = !overview || overview.isEmpty;

  const greetingName = user?.fullName?.split(' ')[0] || user?.name?.split(' ')[0] || 'there';
  const openAttentionCount = overview?.needsAttention?.length ?? 0;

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
      <div className="min-h-screen flex items-center justify-center bg-[#0f131c] text-white">
        <p className="text-sm text-[#9aaeba]">Loading workspace…</p>
      </div>
    );
  }

  return (
    <AuthGuard>
      <Head>
        <title>Dashboard - BuildrsHQ</title>
        <link rel="icon" href="/buildrs.png" />
      </Head>

      <div className="workspace-container bg-[#0f131c] text-white min-h-screen flex">
        <Sidebar
          user={user}
          subscription={subscription}
          headerBranch={ws?.branch || 'main'}
          navLocked={needsOnboarding}
          onWorkspaceClick={needsOnboarding ? undefined : () => router.push('/workspace')}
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
                <div className="absolute top-full mt-2 left-0 right-0 bg-[#101d2c] border border-white/[0.1] rounded-lg shadow-2xl overflow-hidden z-40">
                  {searchResults.length === 0 ? (
                    <div className="px-4 py-3 text-xs text-[#9aaeba]">No matches for “{searchQuery}”</div>
                  ) : (
                    searchResults.map((result) => {
                      const Icon = result.Icon;
                      return (
                        <button
                          key={result.key}
                          type="button"
                          onMouseDown={(e) => { e.preventDefault(); goToResult(result.href); }}
                          className="w-full flex items-center gap-3 px-3.5 py-2.5 text-left hover:bg-[#1d263b] transition"
                        >
                          <Icon className="w-3.5 h-3.5 text-[#12dce5] shrink-0" />
                          <span className="min-w-0 flex-1">
                            <span className="block text-xs font-medium text-white truncate">{result.label}</span>
                            <span className="block text-[11px] text-[#909cad]">{result.sub}</span>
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

        <main className="workspace-main flex-1 flex flex-col min-w-0 bg-[#0f131c]">
          {needsOnboarding ? (
            <div className="workspace-content dashboard-content p-6 lg:p-7 w-full">
              <DashboardOnboarding user={user} />
            </div>
          ) : isCreatingProject ? (
            <CreateProjectWizard
              initialSourceType="scratch"
              onClose={() => setIsCreatingProject(false)}
              onCreated={handleProjectCreated}
            />
          ) : (
            <div className="workspace-content dashboard-content p-6 lg:p-7 w-full space-y-5">
              {/* Command Center Greeting */}
              {(loading || !isEmpty) && (
                <header className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-1">
                  <div>
                    <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-[#12dce5] font-semibold mb-1.5">
                      Development Command Center
                    </p>
                    <h1 className="text-[28px] sm:text-[32px] font-bold tracking-[-0.025em] leading-[1.15] text-white">
                      {formatGreeting()}, {greetingName}.
                    </h1>
                    <p className="text-[13px] text-[#9aaeba] mt-1.5 flex items-center gap-2">
                      <span
                        className={`inline-block h-1.5 w-1.5 rounded-full ${
                          loading ? 'bg-[#909cad]' : openAttentionCount > 0 ? 'bg-[#e5b84a]' : 'bg-[#56e5a9]'
                        }`}
                        aria-hidden="true"
                      />
                      <span>
                        {loading
                          ? 'Syncing workspace state…'
                          : openAttentionCount > 0
                            ? `Workspace is active — ${openAttentionCount} item${openAttentionCount === 1 ? '' : 's'} need your review.`
                            : 'All checks healthy. Workspace is ready to build.'}
                      </span>
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      className="ov-btn-outline"
                      onClick={() => router.push('/ai-agents')}
                    >
                      <AgentCoreGlyph className="h-3.5 w-3.5" />
                      <span>Delegate to AI</span>
                    </button>
                    <button
                      type="button"
                      className="ov-btn-primary"
                      onClick={() => setIsCreatingProject(true)}
                    >
                      <Plus className="h-3.5 w-3.5 stroke-[2.2]" />
                      <span>New Project</span>
                    </button>
                  </div>
                </header>
              )}

              {loading ? (
                <div className="space-y-4" role="status" aria-label="Loading dashboard">
                  <div className="rounded-xl border border-white/[0.08] bg-[#101d2c]/80 p-5 space-y-4">
                    <div className="h-10 w-64 animate-pulse rounded-lg bg-white/[0.05]" />
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                      {[0, 1, 2, 3].map((item) => (
                        <div key={item} className="h-16 animate-pulse rounded-lg bg-[#0a0d15]" />
                      ))}
                    </div>
                  </div>
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                    <div className="lg:col-span-2 h-52 animate-pulse rounded-xl border border-white/[0.08] bg-[#101d2c]/80" />
                    <div className="h-52 animate-pulse rounded-xl border border-white/[0.08] bg-[#101d2c]/80" />
                  </div>
                </div>
              ) : isEmpty ? (
                /* Empty state — same structured grid, refined schematic visuals */
                <div className="space-y-5">
                  <section className="rounded-xl border border-white/[0.08] bg-[#101d2c]/90 px-6 py-7 shadow-[0_14px_34px_rgba(0,0,0,0.18)]">
                    <div className="mx-auto flex max-w-xl flex-col items-center text-center">
                      <EmptySchematic variant="workspace" className="mb-3 h-12 w-12" />
                      {!projects?.length && (
                        <p className="mb-1.5 font-mono text-[10px] uppercase tracking-[0.16em] text-[#12dce5]">
                          Step 1 of 2
                        </p>
                      )}
                      <h2 className="text-[18px] font-semibold tracking-tight text-white">
                        {projects?.length ? 'Your project workspace is ready' : 'Create your first project'}
                      </h2>
                      <p className="mt-1.5 text-[13px] leading-relaxed text-[#9aaeba]">
                        {projects?.length
                          ? 'Add a task to start tracking work, or delegate one straight to an agent.'
                          : 'A project holds your specs, tasks, branches, and deployments. Everything starts here.'}
                      </p>
                      <button
                        type="button"
                        className="ov-btn-primary mt-4"
                        onClick={() => setIsCreatingProject(true)}
                      >
                        <Plus className="h-3.5 w-3.5 stroke-[2.2]" />
                        <span>{projects?.length ? 'Create another project' : 'Create project'}</span>
                      </button>
                      {!projects?.length && (
                        <div className="mt-5 flex w-full flex-col items-center gap-2 border-t border-white/[0.06] pt-4">
                          <p className="text-[12px] text-[#9aaeba]">
                            <span className="mr-2 font-mono text-[10px] uppercase tracking-[0.14em] text-[#909cad]">
                              Step 2
                            </span>
                            Delegate your first task and watch the agent execute in isolation.
                          </p>
                          <button
                            type="button"
                            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#0a0d15] px-3 py-1.5 text-[12px] font-medium text-[#c7d2dd] transition hover:border-[#12dce5]/35 hover:text-white"
                            onClick={() => router.push('/ai-agents')}
                          >
                            Delegate your first task <ArrowRight className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  </section>

                  {projects?.length > 0 && (
                    <>
                      <section className="flex min-h-[176px] flex-col items-center justify-center rounded-xl border border-white/[0.08] bg-[#101d2c]/90 px-6 py-6 text-center">
                        <CheckCircle2 className="mb-2.5 h-6 w-6 text-[#56e5a9]" strokeWidth={1.6} />
                        <h3 className="text-[14px] font-semibold text-white">No items need attention</h3>
                        <p className="mt-1 text-[12px] text-[#9aaeba]">Everything is up to date. Your workspace is healthy and ready.</p>
                      </section>

                      <section className="flex min-h-[192px] flex-col items-center justify-center rounded-xl border border-white/[0.08] bg-[#101d2c]/90 px-6 py-6 text-center">
                        <AgentCoreGlyph className="mb-2.5 h-7 w-7" />
                        <h3 className="text-[14px] font-semibold text-white">No active development</h3>
                        <p className="mt-1 text-[12px] text-[#9aaeba]">There are no running agents or builds currently. Start a task to stream live progress.</p>
                        <div className="mt-4 flex flex-wrap items-center justify-center gap-5 border-b border-white/[0.06] px-3 pb-2 text-[12px] text-[#909cad]">
                          <span className="border-b-2 border-[#12dce5] pb-1.5 -mb-2.5 font-medium text-[#12dce5]">Terminal</span>
                          <span>Diff</span>
                          <span>Validation</span>
                        </div>
                        <div className="mt-4 font-mono text-[11px] leading-relaxed text-[#909cad]">
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#12dce5]/25 bg-[#12dce5]/10 px-2.5 py-0.5 text-[#a4edf0]">
                            <span className="h-1.5 w-1.5 rounded-full bg-[#12dce5]" /> idle
                          </span>
                          <p className="mt-2">Waiting for agent execution output.</p>
                        </div>
                      </section>
                    </>
                  )}

                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                    <section className="rounded-xl border border-white/[0.08] bg-[#101d2c]/90 p-5 lg:col-span-2">
                      <div className="mb-4 flex items-center justify-between">
                        <h3 className="text-[14px] font-semibold text-white">Current Sprint</h3>
                        <button type="button" className="inline-flex items-center gap-1 text-[12px] font-medium text-[#12dce5] hover:text-[#68f7ff]" onClick={() => router.push('/tasks')}>
                          Open Task Board <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="mb-4 grid grid-cols-3 divide-x divide-white/[0.06] rounded-lg border border-white/[0.07] bg-[#0a0d15]">
                        <div className="px-3.5 py-2.5 text-[12px] text-[#9aaeba]">
                          <strong className="mr-1.5 font-mono text-[14px] text-white tabular-nums">0</strong> In progress
                        </div>
                        <div className="px-3.5 py-2.5 text-[12px] text-[#9aaeba]">
                          <strong className="mr-1.5 font-mono text-[14px] text-white tabular-nums">0</strong> In review
                        </div>
                        <div className="px-3.5 py-2.5 text-[12px] text-[#9aaeba]">
                          <strong className="mr-1.5 font-mono text-[14px] text-white tabular-nums">0</strong> Completed
                        </div>
                      </div>
                      <div className="flex min-h-[110px] flex-col items-center justify-center rounded-lg border border-white/[0.06] bg-[#0a0d15]/80 px-4 py-4 text-center">
                        <EmptySchematic variant="sprint" className="mb-2 h-9 w-9" />
                        <h4 className="text-[13px] font-semibold text-white">No tasks in this sprint</h4>
                        <p className="mt-1 text-[12px] text-[#9aaeba]">Add a task to start tracking progress or plan your next sprint.</p>
                        <button
                          type="button"
                          className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-[#12dce5]/35 bg-[#12dce5]/[0.06] px-3 py-1 text-[12px] font-medium text-[#12dce5] transition hover:bg-[#12dce5]/15"
                          onClick={() => router.push('/tasks')}
                        >
                          <Plus className="h-3.5 w-3.5" /> Add task
                        </button>
                      </div>
                    </section>

                    <section className="flex min-h-[210px] flex-col rounded-xl border border-white/[0.08] bg-[#101d2c]/90 p-5">
                      <div className="mb-4 flex items-center justify-between">
                        <h3 className="text-[14px] font-semibold text-white">Recent Activity</h3>
                        <button type="button" className="text-[12px] font-medium text-[#12dce5]/40 cursor-not-allowed" disabled title="Coming soon">View all</button>
                      </div>
                      <div className="flex flex-1 flex-col items-center justify-center rounded-lg border border-white/[0.05] bg-[#0a0d15]/60 px-4 text-center">
                        <Activity className="mb-2 h-5 w-5 text-[#748194]" strokeWidth={1.5} />
                        <h4 className="text-[13px] font-semibold text-white">No recent activity</h4>
                        <p className="mt-1 text-[12px] text-[#9aaeba]">Workspace events will appear here.</p>
                      </div>
                    </section>
                  </div>

                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    <section className="rounded-xl border border-white/[0.08] bg-[#101d2c]/90 p-5">
                      <div className="flex items-start justify-between">
                        <div>
                          <h3 className="text-[14px] font-semibold text-white">Recent Terminal Output</h3>
                          <p className="text-[12px] text-[#909cad]">No recent commands</p>
                        </div>
                        <TerminalWindowGlyph className="h-5 w-5" />
                      </div>
                      <div className="mt-4 flex min-h-[120px] flex-col items-center justify-center rounded-lg border border-white/[0.06] bg-[#0a0d15] px-4 py-4 text-center">
                        <EmptySchematic variant="terminal" className="mb-2 h-10 w-10" />
                        <p className="text-[13px] font-medium text-white">Quiet terminal state</p>
                        <p className="mt-1 max-w-xs text-[12px] text-[#9aaeba]">Run a build or command in the editor to capture live output.</p>
                        <button
                          type="button"
                          className="mt-3 rounded-lg border border-white/[0.1] bg-[#1d263b] px-3.5 py-1.5 text-[12px] font-medium text-[#12dce5] transition hover:border-[#12dce5]/40 hover:bg-[#1a3345]"
                          onClick={() => router.push('/editor')}
                        >
                          Run Build Command
                        </button>
                      </div>
                    </section>

                    <section className="rounded-xl border border-white/[0.08] bg-[#101d2c]/90 p-5">
                      <div className="flex items-start justify-between">
                        <div>
                          <h3 className="text-[14px] font-semibold text-white">Debug Sessions</h3>
                          <p className="text-[12px] text-[#909cad]">No active debug rooms</p>
                        </div>
                        <DebugStreamGlyph className="h-5 w-5" />
                      </div>
                      <div className="mt-4 flex min-h-[120px] flex-col items-center justify-center rounded-lg border border-white/[0.06] bg-[#0a0d15] px-4 py-4 text-center">
                        <EmptySchematic variant="debug" className="mb-2 h-10 w-10" />
                        <p className="font-mono text-[11px] text-[#9aaeba]">
                          <span className="text-[#12dce5]">$</span> npm debug — awaiting session
                        </p>
                        <button
                          type="button"
                          disabled
                          aria-disabled="true"
                          className="mt-3 inline-flex cursor-not-allowed items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#101d2c] px-3.5 py-1.5 text-[12px] font-medium text-[#909cad] opacity-70"
                        >
                          Coming soon
                        </button>
                      </div>
                    </section>
                  </div>

                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    <section className="rounded-xl border border-white/[0.08] bg-[#101d2c]/90">
                      <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-3.5">
                        <h3 className="text-[14px] font-semibold text-white">Recent Code Activities</h3>
                      </div>
                      <div className="m-4 flex min-h-[112px] flex-col items-center justify-center rounded-lg border border-white/[0.05] bg-[#0a0d15]/80 px-4 py-4 text-center">
                        <FileCode className="mb-2 h-5 w-5 text-[#748194]" strokeWidth={1.5} />
                        <h4 className="text-[13px] font-semibold text-white">No recent code activities</h4>
                        <p className="mt-1 max-w-[260px] text-[12px] text-[#9aaeba]">Commits, merges, and agent refactors will appear here.</p>
                      </div>
                    </section>

                    <section className="rounded-xl border border-white/[0.08] bg-[#101d2c]/90">
                      <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-3.5">
                        <h3 className="text-[14px] font-semibold text-white">Workspace Connections</h3>
                        <button type="button" className="text-[12px] font-medium text-[#12dce5] hover:text-[#68f7ff]" onClick={() => router.push('/integrations')}>Manage</button>
                      </div>
                      <div className="m-4 flex min-h-[112px] flex-col items-center justify-center rounded-lg border border-white/[0.05] bg-[#0a0d15]/80 px-4 py-4 text-center">
                        <EmptySchematic variant="connections" className="mb-2 h-10 w-10" />
                        <h4 className="text-[13px] font-semibold text-white">No workspace connections yet</h4>
                        <p className="mt-1 max-w-[260px] text-[12px] text-[#9aaeba]">Connect GitHub, Figma, Slack, or an MCP server to track sync status.</p>
                        <button
                          type="button"
                          className="mt-3 rounded-lg border border-white/[0.1] bg-[#1d263b] px-3.5 py-1.5 text-[12px] font-medium text-[#12dce5] transition hover:border-[#12dce5]/40 hover:bg-[#1a3345]"
                          onClick={() => router.push('/integrations')}
                        >
                          Connect a workspace
                        </button>
                      </div>
                    </section>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  {/* Workspace overview hero card */}
                  <section className="rounded-xl border border-white/[0.08] bg-[#101d2c]/90 p-5 shadow-[0_14px_34px_rgba(0,0,0,0.18)]">
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                      <div className="flex items-center gap-3.5 min-w-0">
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#12dce5]/25 bg-[#12dce5]/[0.08]">
                          <WorkspaceCubeGlyph className="h-5 w-5" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2.5 flex-wrap">
                            <h2 className="text-[17px] font-semibold tracking-tight text-white">{ws?.name}</h2>
                            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#56e5a9]/25 bg-[#56e5a9]/10 px-2.5 py-0.5 text-[11px] font-medium text-[#56e5a9]">
                              <span className="h-1.5 w-1.5 rounded-full bg-[#56e5a9]" />
                              {ws?.status}
                            </span>
                          </div>
                          <p className="mt-1 flex items-center gap-2 flex-wrap text-[12px] text-[#9aaeba]">
                            <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[#c7d2dd]">
                              <GitBranch className="h-3 w-3 text-[#12dce5]" />
                              <span className="truncate max-w-[260px]">{ws?.repoFullName || ws?.fullName}</span>
                            </span>
                            {ws?.technologies?.length > 0 && (
                              <span className="text-[#909cad]">· {ws.technologies.slice(0, 2).join(' + ')}</span>
                            )}
                            {ws?.updatedAt && (
                              <span className="text-[#909cad]">· Updated {relativeTime(ws.updatedAt)}</span>
                            )}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        className="group inline-flex items-center gap-2 self-start lg:self-center shrink-0 rounded-lg border border-white/[0.12] bg-[#1d263b] px-4 py-2 text-[13px] font-semibold text-[#a4edf0] transition hover:border-[#12dce5]/45 hover:bg-[#1a3345] hover:text-white"
                        onClick={() => router.push('/editor')}
                      >
                        Continue building
                        <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                      </button>
                    </div>

                    <div className="mt-4 grid grid-cols-2 md:grid-cols-4 divide-y md:divide-y-0 md:divide-x divide-white/[0.06] overflow-hidden rounded-lg border border-white/[0.07] bg-[#0a0d15]">
                      {[
                        { value: ws?.openTasks ?? 0, label: 'Open tasks', mono: false },
                        { value: ws?.agentsRunning ?? 0, label: 'Agents running', mono: false, accent: (ws?.agentsRunning ?? 0) > 0 },
                        { value: ws?.validationPercent != null ? `${ws.validationPercent}%` : '—', label: 'Validation score', mono: false },
                        { value: ws?.branch || 'main', label: 'Active branch', mono: true },
                      ].map((stat) => (
                        <div key={stat.label} className="px-4 py-3">
                          <div className={`truncate leading-tight ${stat.mono ? 'font-mono text-[14px] font-semibold text-[#a4edf0]' : 'font-mono text-[20px] font-bold tabular-nums text-white'} ${stat.accent ? 'text-[#12dce5]' : ''}`}>
                            {stat.value}
                          </div>
                          <div className="mt-1 text-[11px] font-medium text-[#909cad]">{stat.label}</div>
                        </div>
                      ))}
                    </div>
                  </section>

                  {/* Needs your attention */}
                  <section className="rounded-xl border border-white/[0.08] bg-[#101d2c]/90 p-5">
                    <div className="flex items-center justify-between mb-3.5">
                      <div className="flex items-center gap-2.5">
                        <span
                          className={`h-2 w-2 rounded-full ${openAttentionCount > 0 ? 'bg-[#e5b84a]' : 'bg-[#56e5a9]'}`}
                          aria-hidden="true"
                        />
                        <h3 className="text-[14px] font-semibold text-white">Needs your attention</h3>
                        <span className={`rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
                          openAttentionCount > 0
                            ? 'border-[#e5b84a]/30 bg-[#e5b84a]/10 text-[#e5b84a]'
                            : 'border-white/[0.08] bg-white/[0.04] text-[#9aaeba]'
                        }`}>
                          {openAttentionCount}
                        </span>
                      </div>
                      {openAttentionCount > 0 && (
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 text-[12px] font-medium text-[#12dce5] hover:text-[#68f7ff] transition"
                          onClick={() => router.push('/tasks')}
                        >
                          View all <ChevronRight className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>

                    {overview.needsAttention.length === 0 ? (
                      <div className="flex min-h-[104px] flex-col items-center justify-center rounded-lg border border-white/[0.06] bg-[#0a0d15]/80 px-4 py-4 text-center">
                        <CheckCircle2 className="mb-2 h-5 w-5 text-[#56e5a9]" strokeWidth={1.6} />
                        <p className="text-[13px] font-semibold text-white">Nothing needs your attention</p>
                        <p className="mt-1 text-[12px] text-[#9aaeba]">No blockers, failed builds, or pending approvals.</p>
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {overview.needsAttention.map((item) => {
                          const meta = AttentionMeta(item);
                          const Glyph = meta.Glyph;
                          return (
                            <div
                              key={item.id}
                              className={`flex flex-col md:flex-row md:items-center justify-between gap-3 rounded-lg border border-white/[0.07] border-l-2 ${meta.accentBorder} bg-[#0a0d15] px-4 py-3 transition hover:border-white/[0.14]`}
                            >
                              <div className="flex items-start gap-3 min-w-0">
                                <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-[#101d2c]">
                                  <Glyph className="h-4 w-4" />
                                </div>
                                <div className="min-w-0">
                                  <span className={`inline-block rounded border px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wider ${meta.chip}`}>
                                    {item.badge}
                                  </span>
                                  <h4 className="mt-1.5 text-[13px] font-semibold text-white truncate">{item.title}</h4>
                                  <p className="mt-0.5 text-[12px] text-[#9aaeba] truncate">{item.subtitle}</p>
                                </div>
                              </div>
                              <button
                                type="button"
                                className="inline-flex items-center gap-1 self-end md:self-auto shrink-0 rounded-lg border border-white/[0.1] bg-[#1d263b] px-3 py-1.5 text-[12px] font-medium text-[#12dce5] transition hover:border-[#12dce5]/40 hover:bg-[#1a3345]"
                                onClick={() => router.push(item.href || '/tasks')}
                              >
                                {meta.actionLabel} <ChevronRight className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>

                  {/* Active development */}
                  <section className="rounded-xl border border-white/[0.08] bg-[#101d2c]/90 p-5">
                    <div className="flex items-center justify-between mb-3.5">
                      <div className="flex items-center gap-2.5">
                        <AgentCoreGlyph className="h-4 w-4" />
                        <h3 className="text-[14px] font-semibold text-white">Active Development</h3>
                      </div>
                      {overview.activeDevelopment && (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-[#56e5a9]/25 bg-[#56e5a9]/10 px-2.5 py-0.5 text-[11px] font-medium text-[#56e5a9]">
                          <span className="h-1.5 w-1.5 rounded-full bg-[#56e5a9] animate-pulse" /> Live
                        </span>
                      )}
                    </div>

                    {!overview.activeDevelopment ? (
                      <div className="flex min-h-[104px] flex-col items-center justify-center rounded-lg border border-white/[0.06] bg-[#0a0d15]/80 px-4 py-4 text-center">
                        <EmptySchematic variant="terminal" className="mb-2 h-9 w-9" />
                        <p className="text-[13px] font-semibold text-white">No active development</p>
                        <p className="mt-1 text-[12px] text-[#9aaeba]">There are no running agents or builds right now. Delegate a task to watch live progress.</p>
                      </div>
                    ) : (
                      <>
                        <div className="rounded-lg border border-white/[0.07] bg-[#0a0d15] p-4 mb-3.5">
                          <div className="flex items-center justify-between gap-3 mb-2">
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#12dce5]/25 bg-[#12dce5]/10">
                                <AgentCoreGlyph className="h-4 w-4" />
                              </div>
                              <div className="min-w-0">
                                <h4 className="text-[13px] font-semibold text-white truncate">{overview.activeDevelopment.taskTitle}</h4>
                                <p className="mt-0.5 font-mono text-[11px] text-[#909cad] truncate">
                                  {overview.activeDevelopment.taskCode}
                                  {overview.activeDevelopment.branch ? ` · ${overview.activeDevelopment.branch}` : ''}
                                </p>
                              </div>
                            </div>
                            <span className="shrink-0 rounded-full border border-[#12dce5]/30 bg-[#12dce5]/10 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#12dce5]">
                              {overview.activeDevelopment.status}
                            </span>
                          </div>

                          <div className="mt-3 mb-1.5 flex items-center justify-between text-[12px]">
                            <span className="text-[#c7d2dd]">{overview.activeDevelopment.stepText}</span>
                            <span className="font-mono font-semibold tabular-nums text-[#12dce5]">{overview.activeDevelopment.progressPercent}%</span>
                          </div>

                          <div className="w-full bg-white/[0.06] h-1.5 rounded-full overflow-hidden mb-3">
                            <div className="bg-[#12dce5] h-full rounded-full transition-all duration-500" style={{ width: `${overview.activeDevelopment.progressPercent}%` }} />
                          </div>

                          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-[#9aaeba]">
                            <span className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.07] bg-[#101d2c] px-2.5 py-1">
                              <GitBranch className="h-3 w-3 text-[#12dce5]" /> {overview.activeDevelopment.branch || 'agent'}
                            </span>
                            <span className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.07] bg-[#101d2c] px-2.5 py-1">
                              <FileCode className="h-3 w-3 text-[#54a4f2]" /> {overview.activeDevelopment.filesChanged} files
                            </span>
                            <span className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.07] bg-[#101d2c] px-2.5 py-1">
                              <CheckCircle2 className="h-3 w-3 text-[#56e5a9]" /> {overview.activeDevelopment.checks} checks
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-5 border-b border-white/[0.06] pb-0 mb-3 text-[12px] text-[#909cad]">
                          {['Terminal', 'Diff', 'Validation'].map((tab) => (
                            <button
                              key={tab}
                              type="button"
                              onClick={() => setShowDevTabNav(tab)}
                              className={`pb-2.5 -mb-px transition ${
                                showDevTabNav === tab
                                  ? 'border-b-2 border-[#12dce5] text-[#12dce5] font-semibold'
                                  : 'hover:text-white'
                              }`}
                            >
                              {tab}
                            </button>
                          ))}
                        </div>

                        <div className="rounded-lg border border-white/[0.06] bg-[#0a0d15] p-3.5 font-mono text-[11px] leading-relaxed text-[#c7d2dd] overflow-x-auto whitespace-pre-wrap min-h-[72px] max-h-[260px] overflow-y-auto">
                          {showDevTabNav === 'Terminal' && (
                            <>
                              <div>{overview.activeDevelopment.terminalLog || 'No output captured yet.'}</div>
                              {overview.activeDevelopment.livePreview && (
                                <div className="mt-2.5 border-t border-white/[0.06] pt-2 text-[#a4edf0]">
                                  {overview.activeDevelopment.liveFilePath && (
                                    <div className="mb-1 text-[10px] uppercase tracking-wider text-[#12dce5]">
                                      Streaming {overview.activeDevelopment.liveFilePath}
                                    </div>
                                  )}
                                  {overview.activeDevelopment.livePreview}
                                </div>
                              )}
                            </>
                          )}
                          {showDevTabNav === 'Diff' && (
                            overview.activeDevelopment.filesChanged > 0
                              ? (
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span>{overview.activeDevelopment.filesChanged} file{overview.activeDevelopment.filesChanged === 1 ? '' : 's'} changed on {overview.activeDevelopment.branch || 'agent'}.</span>
                                  <button
                                    type="button"
                                    onClick={() => router.push(`/ai-agents?session=${overview.activeDevelopment.id}&tab=diff`)}
                                    className="rounded border border-[#12dce5]/30 bg-[#12dce5]/10 px-2.5 py-1 text-[11px] font-medium text-[#12dce5] hover:bg-[#12dce5]/20"
                                  >
                                    Inspect Diff
                                  </button>
                                </div>
                              )
                              : 'No diff available yet.'
                          )}
                          {showDevTabNav === 'Validation' && (
                            overview.activeDevelopment.checks > 0
                              ? `${overview.activeDevelopment.checks} validation check${overview.activeDevelopment.checks === 1 ? '' : 's'} recorded for this run.`
                              : 'No validation results yet.'
                          )}
                        </div>
                      </>
                    )}
                  </section>

                  {/* Current Sprint (2 cols) + Recent Activity (1 col) */}
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                    <section className="lg:col-span-2 rounded-xl border border-white/[0.08] bg-[#101d2c]/90 p-5">
                      <div className="flex items-center justify-between mb-3.5">
                        <h3 className="text-[14px] font-semibold text-white">Current Sprint</h3>
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 text-[12px] font-medium text-[#12dce5] hover:text-[#68f7ff]"
                          onClick={() => router.push('/tasks')}
                        >
                          Open Task Board <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      <div className="mb-3 overflow-hidden rounded-lg border border-white/[0.07] bg-[#0a0d15]">
                        <div className="grid grid-cols-3 divide-x divide-white/[0.06]">
                          <div className="flex items-center gap-2 px-3.5 py-2.5 text-[12px] text-[#9aaeba]">
                            <span className="h-2 w-2 rounded-full bg-[#12dce5] shrink-0" aria-hidden="true" />
                            <strong className="font-mono text-[14px] text-white tabular-nums">{sprintTotals.inProg}</strong>
                            <span className="truncate">In progress</span>
                          </div>
                          <div className="flex items-center gap-2 px-3.5 py-2.5 text-[12px] text-[#9aaeba]">
                            <span className="h-2 w-2 rounded-full bg-[#e5b84a] shrink-0" aria-hidden="true" />
                            <strong className="font-mono text-[14px] text-white tabular-nums">{sprintTotals.inRev}</strong>
                            <span className="truncate">In review</span>
                          </div>
                          <div className="flex items-center gap-2 px-3.5 py-2.5 text-[12px] text-[#9aaeba]">
                            <span className="h-2 w-2 rounded-full bg-[#56e5a9] shrink-0" aria-hidden="true" />
                            <strong className="font-mono text-[14px] text-white tabular-nums">{sprintTotals.done}</strong>
                            <span className="truncate">Completed</span>
                          </div>
                        </div>
                        {sprintTotals.total > 0 && (
                          <div className="flex h-1 w-full bg-white/[0.04]">
                            <div className="bg-[#56e5a9] h-full transition-all" style={{ width: `${sprintTotals.donePct}%` }} />
                            <div className="bg-[#e5b84a] h-full transition-all" style={{ width: `${sprintTotals.revPct}%` }} />
                            <div className="bg-[#12dce5] h-full transition-all" style={{ width: `${sprintTotals.progPct}%` }} />
                          </div>
                        )}
                      </div>

                      {overview.sprint.items.length === 0 ? (
                        <div className="flex min-h-[112px] flex-col items-center justify-center rounded-lg border border-white/[0.06] bg-[#0a0d15]/80 px-4 py-4 text-center">
                          <EmptySchematic variant="sprint" className="mb-2 h-9 w-9" />
                          <p className="text-[13px] font-semibold text-white">No tasks in this sprint</p>
                          <p className="mt-1 text-[12px] text-[#9aaeba]">Add a task to track progress or plan the next sprint.</p>
                          <button
                            type="button"
                            className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-[#12dce5]/35 bg-[#12dce5]/[0.06] px-3 py-1 text-[12px] font-medium text-[#12dce5] transition hover:bg-[#12dce5]/15"
                            onClick={() => router.push('/tasks')}
                          >
                            <Plus className="h-3.5 w-3.5" /> Add task
                          </button>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {overview.sprint.items.map((task) => (
                            <button
                              key={task.id}
                              type="button"
                              onClick={() => router.push('/tasks')}
                              className="w-full flex items-center justify-between gap-3 rounded-lg border border-white/[0.06] bg-[#0a0d15] px-3.5 py-2.5 text-left transition hover:border-white/[0.14]"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <span className="shrink-0 font-mono text-[11px] font-semibold text-[#909cad]">{task.code}</span>
                                <span className="text-[13px] font-medium text-white truncate">{task.title}</span>
                              </div>
                              <div className="flex items-center gap-2.5 shrink-0">
                                <span className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                                  task.status === 'in_progress'
                                    ? 'border-[#12dce5]/25 bg-[#12dce5]/10 text-[#12dce5]'
                                    : 'border-[#e5b84a]/25 bg-[#e5b84a]/10 text-[#e5b84a]'
                                }`}>
                                  {task.status === 'in_progress' ? 'AI running' : 'Review'}
                                </span>
                                <span className="flex h-6 w-6 items-center justify-center rounded-full border border-white/[0.12] bg-[#1d263b] text-[10px] font-semibold text-[#c7d2dd]">
                                  {task.assignee}
                                </span>
                              </div>
                            </button>
                          ))}
                        </div>
                      )}
                    </section>

                    <section className="rounded-xl border border-white/[0.08] bg-[#101d2c]/90 p-5 flex flex-col">
                      <div className="flex items-center justify-between mb-3.5">
                        <h3 className="text-[14px] font-semibold text-white">Recent Activity</h3>
                        <button type="button" className="text-[12px] font-medium text-[#12dce5]/40 cursor-not-allowed" disabled title="Coming soon">
                          View all
                        </button>
                      </div>

                      {overview.recentActivity.length === 0 ? (
                        <div className="flex flex-1 min-h-[120px] flex-col items-center justify-center rounded-lg border border-white/[0.05] bg-[#0a0d15]/60 px-4 text-center">
                          <Activity className="mb-2 h-5 w-5 text-[#748194]" strokeWidth={1.5} />
                          <p className="text-[13px] font-semibold text-white">No recent activity</p>
                          <p className="mt-1 text-[12px] text-[#9aaeba]">Recent workspace events will show up here.</p>
                        </div>
                      ) : (
                        <div className="relative space-y-3.5">
                          <span className="pointer-events-none absolute left-[13px] top-3 bottom-3 w-px bg-white/[0.08]" aria-hidden="true" />
                          {overview.recentActivity.map((item) => (
                            <div key={item.id} className="relative flex items-start gap-3">
                              <div className="relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/[0.09] bg-[#0a0d15]">
                                <ActivityGlyph type={item.type} />
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className="text-[12px] font-semibold text-white truncate">{item.title}</p>
                                <p className="text-[11px] text-[#909cad] truncate">
                                  {item.subtitle} · {item.relativeTime}
                                </p>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  </div>

                  {/* Ship Readiness + Debug Rooms */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <section className="rounded-xl border border-white/[0.08] bg-[#101d2c]/90 p-5 flex flex-col">
                      <div className="flex items-center justify-between mb-3.5">
                        <h3 className="text-[14px] font-semibold text-white">Ship Readiness</h3>
                        {overview.shipReadiness.percent != null && (
                          <span className="font-mono text-[12px] font-semibold tabular-nums text-[#12dce5]">
                            {overview.shipReadiness.percent}% ready
                          </span>
                        )}
                      </div>

                      {overview.shipReadiness.percent == null ? (
                        <div className="flex flex-1 min-h-[120px] flex-col items-center justify-center rounded-lg border border-white/[0.06] bg-[#0a0d15]/80 px-4 py-4 text-center">
                          <EmptySchematic variant="readiness" className="mb-2 h-10 w-10" />
                          <p className="text-[13px] font-semibold text-white">Nothing to ship yet</p>
                          <p className="mt-1 text-[12px] text-[#9aaeba]">Ship readiness appears once you have deployments or spec validations.</p>
                        </div>
                      ) : (
                        <div className="flex flex-1 flex-col justify-between gap-4">
                          <div className="flex items-center gap-5 rounded-lg border border-white/[0.06] bg-[#0a0d15] p-4">
                            <ReadinessGaugeSvg percent={overview.shipReadiness.percent} size={68} />
                            <div className="flex-1 min-w-0 space-y-2">
                              {overview.shipReadiness.checks.map((check) => (
                                <div key={check.label} className="flex items-center justify-between gap-3 text-[12px]">
                                  <span className="flex items-center gap-2 text-[#c7d2dd] truncate">
                                    {check.ok
                                      ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#56e5a9]" />
                                      : <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#e5b84a]" />}
                                    <span className="truncate">{check.label}</span>
                                  </span>
                                  <span className={`shrink-0 font-mono text-[11px] font-medium ${check.ok ? 'text-[#56e5a9]' : 'text-[#e5b84a]'}`}>
                                    {check.value}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                          <button
                            type="button"
                            className="inline-flex w-full items-center justify-center rounded-lg border border-white/[0.1] bg-[#1d263b] px-4 py-2 text-[12px] font-semibold text-[#12dce5] transition hover:border-[#12dce5]/40 hover:bg-[#1a3345]"
                            onClick={() => router.push('/deploy')}
                          >
                            Prepare deployment
                          </button>
                        </div>
                      )}
                    </section>

                    <section className="rounded-xl border border-white/[0.08] bg-[#101d2c]/90 p-5 flex flex-col">
                      <div className="flex items-center justify-between mb-3.5 gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#56e5a9]/25 bg-[#56e5a9]/10">
                            <DebugStreamGlyph className="h-4 w-4" />
                          </div>
                          <div className="min-w-0">
                            <h3 className="text-[14px] font-semibold text-white truncate">
                              {overview.debugRooms[0]?.title || 'Debug Rooms'}
                            </h3>
                            {overview.debugRooms[0]?.participantNames?.length > 0 && (
                              <p className="text-[12px] text-[#9aaeba] truncate">
                                {overview.debugRooms[0].participantNames.join(' and ')} debugging
                              </p>
                            )}
                          </div>
                        </div>
                        {overview.debugRooms.length > 0 && (
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#56e5a9]/25 bg-[#56e5a9]/10 px-2.5 py-0.5 text-[11px] font-medium text-[#56e5a9] shrink-0">
                            <span className="h-1.5 w-1.5 rounded-full bg-[#56e5a9] animate-pulse" /> Live
                          </span>
                        )}
                      </div>

                      {overview.debugRooms.length === 0 ? (
                        <div className="flex flex-1 min-h-[120px] flex-col items-center justify-center rounded-lg border border-white/[0.06] bg-[#0a0d15]/80 px-4 py-4 text-center">
                          <EmptySchematic variant="debug" className="mb-2 h-10 w-10" />
                          <p className="text-[13px] font-semibold text-white">No active debug rooms</p>
                          <p className="mt-1 text-[12px] text-[#9aaeba]">Live collaborative debug rooms are coming soon.</p>
                          <button
                            type="button"
                            disabled
                            aria-disabled="true"
                            className="mt-3 inline-flex cursor-not-allowed items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#101d2c] px-3.5 py-1.5 text-[12px] font-semibold text-[#909cad] opacity-70"
                          >
                            Coming soon
                          </button>
                        </div>
                      ) : (
                        <div className="space-y-2.5">
                          {overview.debugRooms.map((room) => (
                            <div key={room.id} className="flex items-center justify-between gap-3 rounded-lg border border-white/[0.06] bg-[#0a0d15] px-3.5 py-2.5">
                              <div className="flex items-center gap-3 min-w-0">
                                <div className="flex -space-x-2 shrink-0">
                                  {room.participants.map((p, idx) => (
                                    <span
                                      key={idx}
                                      className={`flex h-7 w-7 items-center justify-center rounded-full border text-[10px] font-semibold ${
                                        idx % 2 === 0
                                          ? 'border-white/20 bg-[#1d263b] text-[#dee2f6]'
                                          : 'border-[#12dce5]/35 bg-[#1a3345] text-[#a4edf0]'
                                      }`}
                                    >
                                      {p}
                                    </span>
                                  ))}
                                </div>
                                <span className="text-[12px] font-medium text-[#c7d2dd] truncate">{room.title}</span>
                              </div>
                              <button
                                type="button"
                                disabled
                                aria-disabled="true"
                                className="inline-flex cursor-not-allowed items-center gap-1 shrink-0 text-[12px] font-medium text-[#909cad] opacity-70"
                              >
                                Coming soon
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  </div>

                  {/* Recent code + workspace connections */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <section className="rounded-xl border border-white/[0.08] bg-[#101d2c]/90">
                      <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-3.5">
                        <h3 className="text-[14px] font-semibold text-white">Recent Code Activities</h3>
                      </div>

                      <div className="p-4">
                        {overview.recentActivity.filter((a) => a.type === 'code' || a.type === 'git').length === 0 ? (
                          <div className="flex min-h-[112px] flex-col items-center justify-center rounded-lg border border-white/[0.05] bg-[#0a0d15]/80 px-4 py-4 text-center">
                            <FileCode className="mb-2 h-5 w-5 text-[#748194]" strokeWidth={1.5} />
                            <p className="text-[13px] font-semibold text-white">No code activity yet</p>
                            <p className="mt-1 max-w-[240px] text-[12px] text-[#9aaeba]">Commits and code changes will appear here.</p>
                          </div>
                        ) : (
                          <div className="space-y-2.5">
                            {overview.recentActivity.filter((a) => a.type === 'code' || a.type === 'git').slice(0, 4).map((item) => (
                              <div key={item.id} className="flex items-center justify-between gap-4 rounded-lg border border-white/[0.05] bg-[#0a0d15] px-3.5 py-2.5">
                                <div className="flex items-center gap-3 min-w-0">
                                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-[#101d2c]">
                                    <ActivityGlyph type={item.type} />
                                  </div>
                                  <div className="min-w-0">
                                    <p className="text-[12px] font-semibold text-white truncate">{item.title}</p>
                                    <p className="text-[11px] text-[#909cad] truncate">{item.subtitle}</p>
                                  </div>
                                </div>
                                <span className="shrink-0 font-mono text-[11px] text-[#909cad]">{item.relativeTime}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </section>

                    <section className="rounded-xl border border-white/[0.08] bg-[#101d2c]/90">
                      <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-3.5">
                        <h3 className="text-[14px] font-semibold text-white">Workspace Connections</h3>
                        <button type="button" className="text-[12px] font-medium text-[#12dce5] hover:text-[#68f7ff]" onClick={() => router.push('/integrations')}>
                          Manage
                        </button>
                      </div>

                      <div className="p-4">
                        {overview.connections.length === 0 ? (
                          <div className="flex min-h-[112px] flex-col items-center justify-center rounded-lg border border-white/[0.05] bg-[#0a0d15]/80 px-4 py-4 text-center">
                            <EmptySchematic variant="connections" className="mb-2 h-10 w-10" />
                            <p className="text-[13px] font-semibold text-white">No connections yet</p>
                            <p className="mt-1 max-w-[260px] text-[12px] text-[#9aaeba]">Connect GitHub, Figma, Slack, or an MCP server to enrich your workspace.</p>
                            <button
                              type="button"
                              className="mt-3 rounded-lg border border-white/[0.1] bg-[#1d263b] px-3.5 py-1.5 text-[12px] font-semibold text-[#12dce5] transition hover:border-[#12dce5]/40 hover:bg-[#1a3345]"
                              onClick={() => router.push('/integrations')}
                            >
                              Add connection
                            </button>
                          </div>
                        ) : (
                          <div className="space-y-2.5">
                            {overview.connections.map((conn) => (
                              <div key={conn.id} className="flex items-center justify-between gap-3 rounded-lg border border-white/[0.06] bg-[#0a0d15] px-3.5 py-2.5">
                                <div className="flex items-center gap-3 min-w-0">
                                  <ConnectionMark provider={conn.provider} />
                                  <div className="min-w-0">
                                    <p className="text-[12px] font-semibold capitalize text-white truncate">{conn.title}</p>
                                    <p className="text-[11px] text-[#909cad] truncate">{conn.subtitle}</p>
                                  </div>
                                </div>
                                {conn.status === 'warn' ? (
                                  <span className="shrink-0 rounded-full border border-[#e5b84a]/30 bg-[#e5b84a]/10 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#e5b84a]">
                                    1 issue
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1.5 shrink-0 font-mono text-[11px] text-[#56e5a9]">
                                    <span className="h-1.5 w-1.5 rounded-full bg-[#56e5a9]" />
                                    Active
                                  </span>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </section>
                  </div>
                </div>
              )}
            </div>
          )}
        </main>
      </div>
    </AuthGuard>
  );
}
