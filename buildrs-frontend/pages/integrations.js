import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import Sidebar from '../components/Sidebar';
import AuthGuard from '../components/AuthGuard';
import useAuthStore from '../store/authStore';
import { apiFetch, figmaApi, invalidateApiCache, peekApiCache } from '../lib/api';
import { subscribeRealtimeDomain } from '../lib/realtimeClient';
import useToastStore from '../store/toastStore';
import { ConfirmDialog } from '../components/ConfirmDialog';
import {
  GitHubLogo,
  FigmaLogo,
  SlackLogo,
  DiscordLogo,
} from '../components/IntegrationLogos';
import {
  Search, X, Check, ChevronRight, ChevronDown,
  Settings, Activity, Loader2, RefreshCw, Zap, Shield, AlertTriangle,
  CheckCircle2, BellRing, Layers, Radio, Sparkles, Lock, ExternalLink,
} from 'lucide-react';

/* ─── Providers Configuration ────────────────────────────────────────────── */
const PROVIDERS = [
  {
    key: 'github',
    name: 'GitHub',
    tagline: 'Source code, pull requests & code intelligence',
    description: 'Sync repositories, track pull requests, and let AI agents create branches and commit code directly.',
    category: 'Development',
    categoryColor: '#12dce5',
    Logo: GitHubLogo,
    logoBg: 'rgba(255, 255, 255, 0.08)',
    borderGlow: 'rgba(255, 255, 255, 0.15)',
    features: ['Repo & Branch Sync', 'PR Review', 'Agent Commits'],
    capabilities: [
      { label: 'Workspace Activity Sync', desc: 'Sync repository commits, pull requests, and active branches', enabled: true },
      { label: 'Autonomous Agent Branching', desc: 'Allow CodePilot to propose and push branch changes', enabled: true },
      { label: 'Automated PR Reviews', desc: 'Deliver instant architectural and test summaries on new PRs', enabled: false },
    ],
    activities: [
      { label: 'Repository sync checked', desc: 'All connected branches verified for BuildrsHQ workspace', time: '3 minutes ago' },
      { label: 'Branch activity updated', desc: 'CodePilot inspected diffs on branch feat/realtime-sync', time: '18 minutes ago' },
      { label: 'PR check completed', desc: 'Automated architectural review passed on PR #104', time: '1 hour ago' },
    ],
  },
  {
    key: 'figma',
    name: 'Figma',
    tagline: 'Design tokens, frame inspection & design-to-code',
    description: 'Connect design systems and frames for instant pixel-perfect code generation by AI agents.',
    category: 'Design',
    categoryColor: '#c084fc',
    Logo: FigmaLogo,
    logoBg: 'rgba(242, 78, 30, 0.08)',
    borderGlow: 'rgba(162, 89, 255, 0.2)',
    isFigma: true,
    features: ['Design-to-Code', 'Token Sync', 'Frame Inspect'],
    capabilities: [
      { label: 'Design-to-Code Conversion', desc: 'Convert Figma frames directly to React and Tailwind components', enabled: true },
      { label: 'Design Token Extraction', desc: 'Sync typography, color, spacing variables directly into project code', enabled: true },
      { label: 'Live Frame Inspection', desc: 'Inspect node layout, auto-layout, vectors, and component hierarchies', enabled: true },
    ],
    activities: [
      { label: 'Design tokens extracted', desc: '48 typography and color variables synced to project styles', time: '10 minutes ago' },
      { label: 'Frame export completed', desc: 'TaskModal design converted to clean responsive JSX', time: '32 minutes ago' },
      { label: 'Design system checked', desc: 'BuildrsHQ UI component library mapped to Figma styles', time: '2 hours ago' },
    ],
  },
  {
    key: 'slack',
    name: 'Slack',
    tagline: 'Team alerts, standups & workflow notifications',
    description: 'Route build notifications, project milestones, and agent standup summaries straight to Slack channels.',
    category: 'Communication',
    categoryColor: '#e879f9',
    Logo: SlackLogo,
    logoBg: 'rgba(224, 30, 90, 0.08)',
    borderGlow: 'rgba(54, 197, 240, 0.2)',
    features: ['Channel Alerts', 'AI Standups', 'Deploy Ping'],
    capabilities: [
      { label: 'Channel Notifications', desc: 'Post deployment status, test failures, and releases to channels', enabled: true },
      { label: 'Daily AI Standup Summaries', desc: 'Automated morning digests posted to your team’s channel', enabled: true },
      { label: 'Slash Commands', desc: 'Trigger agent tasks and review code summaries with /buildrs', enabled: false },
    ],
    activities: [
      { label: 'Alert channel synced', desc: 'Production release notifications routed to #releases', time: '14 minutes ago' },
      { label: 'Deploy alert dispatched', desc: 'Staging deploy summary sent to #dev-alerts', time: '1 hour ago' },
    ],
  },
  {
    key: 'discord',
    name: 'Discord',
    tagline: 'Community notifications, agent alerts & bot hooks',
    description: 'Broadcast deployment updates, active task completions, and agent collaboration alerts to your Discord server.',
    category: 'Communication',
    categoryColor: '#5865F2',
    Logo: DiscordLogo,
    logoBg: 'rgba(88, 101, 242, 0.1)',
    borderGlow: 'rgba(88, 101, 242, 0.25)',
    features: ['Server Webhooks', 'Agent Feed', 'Role Alerts'],
    capabilities: [
      { label: 'Server Webhook Broadcasts', desc: 'Real-time task and build events in dedicated server channels', enabled: true },
      { label: 'Agent Activity Feed', desc: 'Notify channel members when AI agents complete runs', enabled: true },
      { label: 'Role-based Ping Routing', desc: 'Route urgent build break alerts to on-call roles', enabled: false },
    ],
    activities: [
      { label: 'Discord webhook linked', desc: 'BuildrsHQ Bot connected to #dev-feed successfully', time: '45 minutes ago' },
      { label: 'Agent event broadcasted', desc: 'Task completion alert delivered to server channel', time: '2 hours ago' },
    ],
  },
];

const WORKSPACES = ['BuildrsHQ', 'Nexus Commerce', 'Atlas Cloud', 'Acne Labs'];

function formatRelativeTime(dateStr) {
  if (!dateStr) return '—';
  const diff = Date.now() - new Date(dateStr).getTime();
  if (diff < 60_000) return 'Just now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return new Date(dateStr).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/* ─── Revamped Management Modal ─────────────────────────────────────────── */
function ManagementModal({
  provider,
  status,
  onClose,
  onDisconnect,
  figmaPat,
  setFigmaPat,
  onSavePat,
  savingPat,
  patSaved,
}) {
  const [tab, setTab] = useState('overview');
  const [workspace, setWorkspace] = useState(WORKSPACES[0]);
  const [weeklyDigest, setWeeklyDigest] = useState(true);
  const [wsOpen, setWsOpen] = useState(false);
  const wsRef = useRef(null);
  const isActive = Boolean(status?.isActive);

  const LogoComponent = provider.Logo;

  useEffect(() => {
    const handler = (e) => {
      if (wsRef.current && !wsRef.current.contains(e.target)) setWsOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  useEffect(() => {
    const handler = (e) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-in fade-in duration-150">
      <div
        className="relative w-full max-w-[620px] rounded-2xl border border-white/10 bg-[#0d121c] shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/[0.08] px-6 py-5 bg-[#101724]">
          <div className="flex items-center gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[#162030] p-2.5 shadow-sm">
              <LogoComponent className="h-6 w-6" />
            </div>
            <div>
              <h2 className="text-[18px] font-semibold tracking-tight text-white">
                {provider.name} Management
              </h2>
              <p className="text-[12px] text-[#909cad]">Configure permissions, sync frequency & credentials</p>
            </div>
          </div>
          <button
            type="button"
            className="rounded-lg p-2 text-[#909cad] hover:bg-white/5 hover:text-white transition"
            onClick={onClose}
            aria-label="Close modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Identity banner */}
        <div className="px-6 py-4 bg-[#0a0e17] border-b border-white/[0.06] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <span
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium"
              style={{
                backgroundColor: `${provider.categoryColor}15`,
                color: provider.categoryColor,
                border: `1px solid ${provider.categoryColor}30`,
              }}
            >
              {provider.category}
            </span>
            <div className="min-w-0 truncate text-[13px] text-[#c7d2dd]">
              {status?.providerUsername ? (
                <span>Connected as <strong className="text-white">@{status.providerUsername}</strong></span>
              ) : status?.providerEmail ? (
                <span>Connected via <strong className="text-white">{status.providerEmail}</strong></span>
              ) : (
                <span className="text-[#909cad]">{provider.tagline}</span>
              )}
            </div>
          </div>

          <div className="shrink-0">
            {isActive ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                Active
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-white/[0.04] text-[#909cad] border border-white/[0.08]">
                Not Connected
              </span>
            )}
          </div>
        </div>

        {/* Navigation tabs */}
        <div className="flex border-b border-white/[0.08] px-6 bg-[#0d131f]">
          {['overview', 'activities', 'settings'].map((t) => (
            <button
              key={t}
              type="button"
              className={`px-4 py-3 text-[13px] font-medium transition border-b-2 capitalize ${
                tab === t
                  ? 'border-[#12dce5] text-[#12dce5]'
                  : 'border-transparent text-[#909cad] hover:text-white'
              }`}
              onClick={() => setTab(t)}
            >
              {t}
            </button>
          ))}
        </div>

        {/* Body content */}
        <div className="p-6 overflow-y-auto space-y-6 flex-1">
          {tab === 'overview' && (
            <>
              {/* Quick stats grid */}
              <div className="grid grid-cols-3 gap-3">
                <div className="rounded-xl border border-white/[0.06] bg-[#121927] p-3.5">
                  <p className="text-[11px] font-medium uppercase tracking-wider text-[#748194]">Connection</p>
                  <p className="mt-1 text-[14px] font-semibold text-white">
                    {isActive ? 'Connected' : 'Disconnected'}
                  </p>
                </div>
                <div className="rounded-xl border border-white/[0.06] bg-[#121927] p-3.5">
                  <p className="text-[11px] font-medium uppercase tracking-wider text-[#748194]">Target Workspace</p>
                  <p className="mt-1 text-[14px] font-semibold text-white truncate">{workspace}</p>
                </div>
                <div className="rounded-xl border border-white/[0.06] bg-[#121927] p-3.5">
                  <p className="text-[11px] font-medium uppercase tracking-wider text-[#748194]">Last Synced</p>
                  <p className="mt-1 text-[14px] font-semibold text-[#12dce5]">
                    {formatRelativeTime(status?.lastSyncedAt)}
                  </p>
                </div>
              </div>

              {/* Capabilities checklist */}
              <div>
                <h4 className="text-[13px] font-semibold text-white mb-3 flex items-center gap-2">
                  <Layers className="h-4 w-4 text-[#12dce5]" />
                  Active Capabilities
                </h4>
                <div className="space-y-2.5">
                  {provider.capabilities.map((cap) => (
                    <div
                      key={cap.label}
                      className="flex items-center justify-between p-3.5 rounded-xl border border-white/[0.06] bg-[#121927] hover:border-white/[0.1] transition"
                    >
                      <div className="min-w-0 pr-4">
                        <p className="text-[13px] font-medium text-white">{cap.label}</p>
                        <p className="text-[12px] text-[#909cad] mt-0.5">{cap.desc}</p>
                      </div>
                      <span className="shrink-0 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-[11px] font-medium bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                        <Check className="h-3 w-3" />
                        Enabled
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Figma PAT special section */}
              {provider.isFigma && (
                <div className="rounded-xl border border-[#c084fc]/20 bg-[#161324] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h5 className="text-[13px] font-semibold text-white flex items-center gap-2">
                      <Lock className="h-4 w-4 text-[#c084fc]" />
                      Figma Personal Access Token (PAT)
                    </h5>
                    {patSaved && (
                      <span className="text-[11px] font-medium text-emerald-400 flex items-center gap-1">
                        <Check className="h-3 w-3" /> Verified & Saved
                      </span>
                    )}
                  </div>
                  <p className="text-[12px] text-[#909cad] leading-relaxed">
                    Required for AI agents to inspect vector layers, download node assets, and export high-resolution frames directly.
                  </p>
                  <div className="flex items-center gap-2">
                    <input
                      type="password"
                      placeholder="figd_…"
                      value={figmaPat}
                      onChange={(e) => setFigmaPat(e.target.value)}
                      disabled={savingPat || patSaved}
                      className="flex-1 rounded-lg border border-white/10 bg-[#0d101a] px-3.5 py-2 text-[13px] text-white placeholder:text-[#607084] focus:border-[#c084fc] focus:outline-none"
                    />
                    <button
                      type="button"
                      className="rounded-lg px-4 py-2 text-[13px] font-medium text-white bg-[#c084fc] hover:bg-[#a855f7] disabled:opacity-50 transition"
                      onClick={onSavePat}
                      disabled={savingPat || !figmaPat.trim() || patSaved}
                    >
                      {savingPat ? <Loader2 className="h-4 w-4 animate-spin" /> : patSaved ? 'Saved' : 'Save Token'}
                    </button>
                  </div>
                </div>
              )}
            </>
          )}

          {tab === 'activities' && (
            <div className="space-y-3">
              <h4 className="text-[13px] font-semibold text-white flex items-center justify-between">
                <span>Recent Event Stream</span>
                <span className="text-[11px] font-normal text-[#748194]">WebSocket sync</span>
              </h4>
              {provider.activities.length === 0 ? (
                <div className="p-8 text-center rounded-xl border border-white/[0.05] bg-[#121927]">
                  <Activity className="h-7 w-7 text-[#748194] mx-auto mb-2 opacity-50" />
                  <p className="text-[13px] text-[#909cad]">No simulated events recorded yet</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {provider.activities.map((act, i) => (
                    <div
                      key={i}
                      className="flex items-start gap-3 p-3.5 rounded-xl border border-white/[0.06] bg-[#121927]"
                    >
                      <div className="h-7 w-7 rounded-lg bg-white/[0.05] flex items-center justify-center shrink-0 text-[#12dce5] mt-0.5">
                        <CheckCircle2 className="h-4 w-4" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[13px] font-medium text-white">{act.label}</p>
                          <span className="text-[11px] text-[#748194] shrink-0">{act.time}</span>
                        </div>
                        <p className="text-[12px] text-[#909cad] mt-0.5">{act.desc}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'settings' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl border border-white/[0.06] bg-[#121927] space-y-3" ref={wsRef}>
                <label className="block text-[13px] font-medium text-white">Default Destination Workspace</label>
                <div className="relative">
                  <button
                    type="button"
                    className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-lg border border-white/10 bg-[#0d121c] text-white text-[13px] hover:border-white/20 transition"
                    onClick={() => setWsOpen((o) => !o)}
                  >
                    <span>{workspace}</span>
                    <ChevronDown className={`h-4 w-4 transition-transform ${wsOpen ? 'rotate-180' : ''}`} />
                  </button>
                  {wsOpen && (
                    <div className="absolute top-full left-0 right-0 mt-1 z-20 rounded-lg border border-white/10 bg-[#121927] shadow-xl py-1">
                      {WORKSPACES.map((w) => (
                        <button
                          key={w}
                          type="button"
                          className="w-full text-left px-3.5 py-2 text-[13px] text-white hover:bg-white/[0.08] flex items-center justify-between"
                          onClick={() => {
                            setWorkspace(w);
                            setWsOpen(false);
                          }}
                        >
                          <span>{w}</span>
                          {w === workspace && <Check className="h-4 w-4 text-[#12dce5]" />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="p-4 rounded-xl border border-white/[0.06] bg-[#121927] flex items-center justify-between">
                <div>
                  <p className="text-[13px] font-medium text-white">Weekly Progress Digest</p>
                  <p className="text-[12px] text-[#909cad]">Receive a weekly AI rollup of activities and commits via this connection</p>
                </div>
                <button
                  type="button"
                  className={`h-6 w-11 rounded-full transition-colors flex items-center px-0.5 ${
                    weeklyDigest ? 'bg-[#12dce5]' : 'bg-[#1d263b]'
                  }`}
                  onClick={() => setWeeklyDigest((d) => !d)}
                  aria-label="Toggle weekly digest"
                >
                  <div
                    className={`h-5 w-5 rounded-full bg-white transition-transform ${
                      weeklyDigest ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-white/[0.08] px-6 py-4 bg-[#101724]">
          {isActive ? (
            <button
              type="button"
              className="px-4 py-2 rounded-lg text-[13px] font-medium text-[#f87171] hover:bg-red-500/10 transition"
              onClick={onDisconnect}
            >
              Disconnect Integration
            </button>
          ) : (
            <span className="text-[12px] text-[#748194]">Integration is inactive</span>
          )}

          <div className="flex items-center gap-3">
            <button
              type="button"
              className="px-4 py-2 rounded-lg text-[13px] font-medium text-[#c7d2dd] hover:bg-white/[0.06] transition"
              onClick={onClose}
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ─── Main Integrations Page ─────────────────────────────────────────────── */
export default function Integrations() {
  const user = useAuthStore((s) => s.user);
  const subscription = useAuthStore((s) => s.subscription);

  const cachedIntegrations = peekApiCache('/api/integrations')?.integrations;
  const [integrations, setIntegrations] = useState(() => (Array.isArray(cachedIntegrations) ? cachedIntegrations : []));
  const [loading, setLoading] = useState(() => !Array.isArray(cachedIntegrations));
  const hasLoadedRef = useRef(Array.isArray(cachedIntegrations));
  const [error, setError] = useState(null);
  const [connecting, setConnecting] = useState(null);
  const [disconnecting, setDisconnecting] = useState(null);
  const [figmaPat, setFigmaPat] = useState('');
  const [savingPat, setSavingPat] = useState(false);
  const [patSaved, setPatSaved] = useState(false);
  const toast = useToastStore();

  /* Search & Filter State */
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'connected' | 'available'

  /* Management Modal */
  const [managingKey, setManagingKey] = useState(null);
  const router = useRouter();
  const [confirmDisconnect, setConfirmDisconnect] = useState(null);

  const notifyFigmaUpdated = useCallback(() => {
    try {
      window.localStorage.setItem('buildrs_figma_updated_at', String(Date.now()));
    } catch {
      /* storage unavailable */
    }
  }, []);

  const fetchIntegrations = useCallback(async (force = false, { silent = false } = {}) => {
    const keepVisible = silent || hasLoadedRef.current;
    try {
      if (!keepVisible) setLoading(true);
      setError(null);
      const data = await apiFetch('/api/integrations', force ? { forceRefresh: true, noCache: true } : undefined);
      hasLoadedRef.current = true;
      setIntegrations(data.integrations || []);
    } catch (err) {
      console.error('Failed to load integrations:', err);
      if (!keepVisible) setError(err.message || 'Failed to load integrations');
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchFigmaStatus = useCallback(async () => {
    try {
      const data = await figmaApi.getStatus({ noCache: true });
      setPatSaved(Boolean(data?.hasPat));
    } catch {
      // Figma status unavailable; PAT input still shown.
    }
  }, []);

  useEffect(() => {
    fetchIntegrations();
    fetchFigmaStatus();
    return subscribeRealtimeDomain(['integrations', 'dashboard'], () => {
      fetchIntegrations(true, { silent: true });
      fetchFigmaStatus();
    });
  }, [fetchIntegrations, fetchFigmaStatus]);

  useEffect(() => {
    if (!router.isReady) return;
    if (router.query.figma === 'connected' || router.query.connected === '1') {
      invalidateApiCache('/api/integrations');
      invalidateApiCache('/api/figma');
      notifyFigmaUpdated();
      fetchIntegrations(true);
      fetchFigmaStatus();
      const { figma: _figma, connected: _connected, ...rest } = router.query;
      router.replace({ pathname: '/integrations', query: rest }, undefined, { shallow: true });
    }
  }, [router, router.isReady, router.query.figma, router.query.connected, fetchIntegrations, fetchFigmaStatus, notifyFigmaUpdated]);

  useEffect(() => {
    const refreshLive = () => {
      invalidateApiCache('/api/integrations');
      invalidateApiCache('/api/figma');
      fetchIntegrations(true, { silent: true });
      fetchFigmaStatus();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') refreshLive();
    };
    const onStorage = (event) => {
      if (event.key === 'buildrs_figma_updated_at') refreshLive();
    };
    window.addEventListener('focus', refreshLive);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('focus', refreshLive);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('storage', onStorage);
    };
  }, [fetchIntegrations, fetchFigmaStatus]);

  const getStatus = useCallback((key) => integrations.find((i) => i.provider === key), [integrations]);

  const handleConnect = async (key) => {
    try {
      setConnecting(key);
      const data = await apiFetch(`/api/integrations/${key}/auth`);
      const url = data.authUrl || data.url;
      if (url) {
        window.location.href = url;
      } else {
        toast.error(`Authentication URL for ${key} was not returned.`);
      }
    } catch (err) {
      console.error(`Failed to initiate ${key} connection:`, err);
      toast.error(`Failed to start ${key} connection. Please try again.`);
    } finally {
      setConnecting(null);
    }
  };

  const handleDisconnect = (key) => setConfirmDisconnect(key);

  const handleConfirmDisconnect = async () => {
    const key = confirmDisconnect;
    if (!key) return;
    setConfirmDisconnect(null);
    try {
      setDisconnecting(key);
      await apiFetch(`/api/integrations/${key}/disconnect`, { method: 'DELETE' });
      if (key === 'figma') {
        invalidateApiCache('/api/figma');
        invalidateApiCache('/api/integrations');
        notifyFigmaUpdated();
        fetchFigmaStatus();
      }
      setIntegrations((prev) => prev.filter((item) => item.provider !== key));
      setManagingKey(null);
      toast.success(`${key} disconnected successfully`);
    } catch (err) {
      console.error(`Failed to disconnect ${key}:`, err);
      toast.error(`Failed to disconnect ${key}. Please try again.`);
    } finally {
      setDisconnecting(null);
    }
  };

  const handleSaveFigmaPat = async () => {
    const token = figmaPat.trim();
    if (!token) return;
    setSavingPat(true);
    try {
      await figmaApi.savePersonalAccessToken(token);
      invalidateApiCache('/api/figma');
      invalidateApiCache('/api/integrations');
      notifyFigmaUpdated();
      setPatSaved(true);
      setFigmaPat('');
      toast.success('Figma personal access token saved');
      fetchIntegrations(true);
    } catch (err) {
      toast.error(err.message || 'Failed to save Figma token');
    } finally {
      setSavingPat(false);
    }
  };

  /* Counts & Filtering */
  const connectedCount = integrations.filter((i) => i.isActive).length;
  const totalCount = PROVIDERS.length;

  const categories = useMemo(() => {
    const set = new Set(PROVIDERS.map((p) => p.category));
    return ['All', ...Array.from(set)];
  }, []);

  const visibleProviders = useMemo(() => {
    return PROVIDERS.filter((p) => {
      const status = getStatus(p.key);
      const isActive = Boolean(status?.isActive);

      if (category !== 'All' && p.category !== category) return false;

      if (statusFilter === 'connected' && !isActive) return false;
      if (statusFilter === 'available' && isActive) return false;

      if (search.trim()) {
        const q = search.toLowerCase();
        const match =
          p.name.toLowerCase().includes(q) ||
          p.tagline.toLowerCase().includes(q) ||
          p.description.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q) ||
          p.features.some((f) => f.toLowerCase().includes(q));
        if (!match) return false;
      }

      return true;
    });
  }, [category, statusFilter, search, getStatus]);

  const managingProvider = managingKey ? PROVIDERS.find((p) => p.key === managingKey) : null;
  const needsAttention = (key) => key === 'slack' && Boolean(getStatus('slack')?.isActive);

  return (
    <AuthGuard>
      <Head>
        <title>Integrations & Workspaces — BuildrsHQ</title>
        <link rel="icon" href="/buildrs.png" />
      </Head>

      <div className="workspace-container">
        <Sidebar user={user} subscription={subscription} />

        <main className="workspace-main">
          {/* Header */}
          <header className="workspace-header dash-header">
            <div>
              <p className="int-breadcrumb font-mono text-[11px] uppercase tracking-wider text-[#748194]">
                COLLABORATE / INTEGRATION
              </p>
              <h1 className="workspace-title text-[28px] font-bold tracking-tight text-white mt-1">
                Integrations
              </h1>
              <p className="int-page-sub text-[13px] text-[#9aaeba] mt-0.5">
                Connect your design, code repository, and messaging tools directly into BuildrsHQ’s autonomous agent pipeline.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <span className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] font-medium bg-[#12dce5]/[0.08] text-[#12dce5] border border-[#12dce5]/20">
                <span className="h-2 w-2 rounded-full bg-[#12dce5] animate-pulse" />
                Real-time sync active
              </span>
              <button
                type="button"
                className="btn-workspace btn-secondary inline-flex items-center gap-2"
                onClick={() => fetchIntegrations(true)}
                disabled={loading}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>
          </header>

          <div className="workspace-content space-y-6">
            {/* Top Metrics / Status Row */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div className="p-4 rounded-xl border border-white/[0.08] bg-gradient-to-b from-[#131b28] to-[#0d121c] shadow-sm">
                <div className="flex items-center justify-between text-[#748194] text-[11px] uppercase font-mono tracking-wider">
                  <span>Connected Tools</span>
                  <Radio className="h-3.5 w-3.5 text-[#12dce5]" />
                </div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="text-[24px] font-bold text-white">{connectedCount}</span>
                  <span className="text-[13px] text-[#748194]">of {totalCount} active</span>
                </div>
                <div className="mt-2 flex items-center gap-1.5">
                  {PROVIDERS.filter((p) => getStatus(p.key)?.isActive).slice(0, 4).map((p) => {
                    const MiniLogo = p.Logo;
                    return (
                      <div key={p.key} className="h-5 w-5 rounded-md bg-white/[0.08] p-0.5 flex items-center justify-center">
                        <MiniLogo className="h-3.5 w-3.5" />
                      </div>
                    );
                  })}
                  {connectedCount === 0 && (
                    <span className="text-[11px] text-[#748194]">No active connections yet</span>
                  )}
                </div>
              </div>

              <div className="p-4 rounded-xl border border-white/[0.08] bg-gradient-to-b from-[#131b28] to-[#0d121c] shadow-sm">
                <div className="flex items-center justify-between text-[#748194] text-[11px] uppercase font-mono tracking-wider">
                  <span>Sync Engine</span>
                  <Zap className="h-3.5 w-3.5 text-emerald-400" />
                </div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="text-[24px] font-bold text-white">WebSocket</span>
                  <span className="text-[13px] text-emerald-400">Live</span>
                </div>
                <p className="mt-2 text-[11px] text-[#9aaeba] truncate">Bidirectional event broadcasting active</p>
              </div>

              <div className="p-4 rounded-xl border border-white/[0.08] bg-gradient-to-b from-[#131b28] to-[#0d121c] shadow-sm">
                <div className="flex items-center justify-between text-[#748194] text-[11px] uppercase font-mono tracking-wider">
                  <span>AI Agent Pipeline</span>
                  <Sparkles className="h-3.5 w-3.5 text-[#c084fc]" />
                </div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="text-[24px] font-bold text-white">Full Bridge</span>
                </div>
                <p className="mt-2 text-[11px] text-[#9aaeba] truncate">Design-to-code and PR review enabled</p>
              </div>

              <div className="p-4 rounded-xl border border-white/[0.08] bg-gradient-to-b from-[#131b28] to-[#0d121c] shadow-sm">
                <div className="flex items-center justify-between text-[#748194] text-[11px] uppercase font-mono tracking-wider">
                  <span>Security & Auth</span>
                  <Shield className="h-3.5 w-3.5 text-[#56e5a9]" />
                </div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="text-[24px] font-bold text-white">OAuth 2.0</span>
                  <span className="text-[13px] text-[#56e5a9]">PKCE</span>
                </div>
                <p className="mt-2 text-[11px] text-[#9aaeba] truncate">AES-256 encrypted token vault</p>
              </div>
            </div>

            {/* Toolbar: Search, Category Pills & Status Tabs */}
            <div className="p-3.5 rounded-xl border border-white/[0.08] bg-[#0d121c] flex flex-col md:flex-row md:items-center justify-between gap-3">
              {/* Left: Search input */}
              <div className="relative flex-1 max-w-md">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#748194]" />
                <input
                  type="text"
                  placeholder="Search tools, capabilities, or keywords..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="w-full h-10 pl-10 pr-9 rounded-lg border border-white/10 bg-[#121927] text-[13px] text-white placeholder:text-[#607084] focus:border-[#12dce5]/60 focus:outline-none transition"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#748194] hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {/* Right: Category filters & Status switch */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center rounded-lg border border-white/[0.08] bg-[#121927] p-1 gap-1">
                  {categories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      className={`px-3 py-1.5 rounded-md text-[12px] font-medium transition ${
                        category === cat
                          ? 'bg-[#12dce5] text-[#0a0d15] font-semibold'
                          : 'text-[#909cad] hover:text-white'
                      }`}
                      onClick={() => setCategory(cat)}
                    >
                      {cat}
                    </button>
                  ))}
                </div>

                <div className="flex items-center rounded-lg border border-white/[0.08] bg-[#121927] p-1 gap-1">
                  {[
                    ['all', 'All Status'],
                    ['connected', `Connected (${connectedCount})`],
                    ['available', 'Available'],
                  ].map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      className={`px-3 py-1.5 rounded-md text-[12px] font-medium transition ${
                        statusFilter === val
                          ? 'bg-white/[0.12] text-white font-semibold'
                          : 'text-[#748194] hover:text-[#c7d2dd]'
                      }`}
                      onClick={() => setStatusFilter(val)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Main Content Area */}
            {loading ? (
              <div className="dash-empty py-16 text-center">
                <Loader2 className="w-8 h-8 animate-spin text-[#12dce5] mx-auto mb-3" />
                <p className="text-[15px] font-medium text-white">Loading integrations…</p>
                <p className="text-[12px] text-[#748194] mt-1">Checking live workspace connections</p>
              </div>
            ) : error ? (
              <div className="rounded-xl border border-red-500/30 bg-red-500/[0.05] p-6 text-center">
                <AlertTriangle className="h-8 w-8 text-red-400 mx-auto mb-2" />
                <p className="text-[15px] font-semibold text-white">Failed to load integrations</p>
                <p className="text-[13px] text-red-300/80 mt-1">{error}</p>
                <button
                  type="button"
                  className="mt-4 px-4 py-2 rounded-lg bg-red-500/20 text-red-200 hover:bg-red-500/30 font-medium text-[13px] transition"
                  onClick={() => fetchIntegrations(true)}
                >
                  Retry Connection Check
                </button>
              </div>
            ) : visibleProviders.length === 0 ? (
              <div className="rounded-xl border border-white/[0.06] bg-[#0d121c] p-12 text-center">
                <Layers className="h-10 w-10 text-[#748194] mx-auto mb-3 opacity-40" />
                <h3 className="text-[16px] font-semibold text-white">No integrations match your filter</h3>
                <p className="text-[13px] text-[#748194] mt-1 max-w-sm mx-auto">
                  Try clearing your search query or selecting a different category filter.
                </p>
                <button
                  type="button"
                  className="mt-4 px-4 py-2 rounded-lg border border-white/10 text-white text-[13px] font-medium hover:bg-white/5 transition"
                  onClick={() => {
                    setSearch('');
                    setCategory('All');
                    setStatusFilter('all');
                  }}
                >
                  Clear All Filters
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 lg:gap-5">
                {visibleProviders.map((provider) => {
                  const status = getStatus(provider.key);
                  const isActive = Boolean(status?.isActive);
                  const isConnecting = connecting === provider.key;
                  const attention = needsAttention(provider.key);
                  const Logo = provider.Logo;

                  return (
                    <div
                      key={provider.key}
                      className={`group relative flex flex-col justify-between rounded-2xl border p-5 transition-all duration-200 ${
                        isActive
                          ? 'border-[#12dce5]/25 bg-gradient-to-b from-[#101b2a] to-[#0c131f] shadow-[0_4px_24px_rgba(18,220,229,0.06)]'
                          : 'border-white/[0.08] bg-gradient-to-b from-[#111724] to-[#0a0e17] hover:border-white/20 hover:shadow-[0_8px_30px_rgba(0,0,0,0.3)]'
                      }`}
                    >
                      {/* Card Header */}
                      <div>
                        <div className="flex items-start justify-between gap-3 mb-4">
                          {/* Authentic App Vector Logo */}
                          <div
                            className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border border-white/10 p-3 shadow-md transition-transform duration-200 group-hover:scale-105"
                            style={{
                              backgroundColor: provider.logoBg,
                              boxShadow: `0 4px 18px ${provider.borderGlow}`,
                            }}
                          >
                            <Logo className="h-8 w-8" />
                          </div>

                          {/* Status and Category Badges */}
                          <div className="flex flex-col items-end gap-1.5">
                            {attention ? (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-amber-500/10 text-amber-400 border border-amber-500/25">
                                <span className="h-1.5 w-1.5 rounded-full bg-amber-400 animate-pulse" />
                                Needs Attention
                              </span>
                            ) : isActive ? (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-emerald-500/10 text-emerald-400 border border-emerald-500/25">
                                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                                Connected
                              </span>
                            ) : (
                              <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-medium bg-white/[0.04] text-[#8494a8] border border-white/[0.08]">
                                Available
                              </span>
                            )}

                            <span
                              className="text-[11px] font-semibold uppercase tracking-wider"
                              style={{ color: provider.categoryColor }}
                            >
                              {provider.category}
                            </span>
                          </div>
                        </div>

                        {/* Title and Tagline */}
                        <div className="mb-2">
                          <h3 className="text-[18px] font-bold tracking-tight text-white flex items-center gap-2">
                            {provider.name}
                          </h3>
                          <p className="text-[12px] font-medium text-[#12dce5] mt-0.5">
                            {provider.tagline}
                          </p>
                        </div>

                        {/* Description */}
                        <p className="text-[13px] leading-relaxed text-[#9aaeba] mb-4">
                          {provider.description}
                        </p>

                        {/* Capabilities Feature Pills */}
                        <div className="flex flex-wrap gap-1.5 mb-4">
                          {provider.features.map((feat) => (
                            <span
                              key={feat}
                              className="inline-flex items-center px-2.5 py-1 rounded-lg text-[11px] font-medium bg-white/[0.04] text-[#c7d2dd] border border-white/[0.06]"
                            >
                              {feat}
                            </span>
                          ))}
                        </div>

                        {/* Connection Metadata if connected */}
                        {isActive && (
                          <div className="mb-4 rounded-xl border border-white/[0.06] bg-[#0a0f19] px-3.5 py-2.5 flex items-center justify-between text-[12px]">
                            <span className="text-[#909cad] truncate">
                              {status?.providerUsername ? (
                                <span>Account: <strong className="text-white">@{status.providerUsername}</strong></span>
                              ) : status?.providerEmail ? (
                                <span>Account: <strong className="text-white">{status.providerEmail}</strong></span>
                              ) : (
                                <span>Target: <strong className="text-white">BuildrsHQ Workspace</strong></span>
                              )}
                            </span>
                            <span className="text-[#748194] shrink-0 text-[11px]">
                              Synced {formatRelativeTime(status?.lastSyncedAt)}
                            </span>
                          </div>
                        )}
                      </div>

                      {/* Card Action Button */}
                      <div className="mt-2 pt-3 border-t border-white/[0.06]">
                        {isActive ? (
                          <button
                            type="button"
                            className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-[13px] font-semibold text-white bg-white/[0.05] border border-white/10 hover:bg-white/[0.1] hover:border-[#12dce5]/40 transition"
                            onClick={() => setManagingKey(provider.key)}
                          >
                            <Settings className="h-4 w-4 text-[#12dce5]" />
                            <span>Manage Integration</span>
                            <ChevronRight className="h-3.5 w-3.5 text-[#748194] ml-auto" />
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-[13px] font-semibold text-[#0a0d15] bg-[#12dce5] hover:bg-[#68f7ff] disabled:opacity-50 transition shadow-sm"
                            onClick={() => handleConnect(provider.key)}
                            disabled={isConnecting}
                          >
                            {isConnecting ? (
                              <>
                                <Loader2 className="h-4 w-4 animate-spin text-[#0a0d15]" />
                                <span>Connecting {provider.name}…</span>
                              </>
                            ) : (
                              <>
                                <Zap className="h-4 w-4 text-[#0a0d15]" />
                                <span>Connect {provider.name}</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </main>
      </div>

      {/* Revamped Management Modal */}
      {managingProvider && (
        <ManagementModal
          provider={managingProvider}
          status={getStatus(managingProvider.key)}
          onClose={() => setManagingKey(null)}
          onDisconnect={() => handleDisconnect(managingProvider.key)}
          figmaPat={figmaPat}
          setFigmaPat={setFigmaPat}
          onSavePat={handleSaveFigmaPat}
          savingPat={savingPat}
          patSaved={patSaved}
        />
      )}

      {/* Disconnect Confirmation Dialog */}
      <ConfirmDialog
        isOpen={Boolean(confirmDisconnect)}
        onClose={() => setConfirmDisconnect(null)}
        onConfirm={handleConfirmDisconnect}
        title="Disconnect Integration"
        message={`Are you sure you want to disconnect ${confirmDisconnect}? Your AI agents will lose access to its repositories, design files, or alert channels until reconnected.`}
        confirmText="Disconnect"
        confirmDanger
      />
    </AuthGuard>
  );
}
