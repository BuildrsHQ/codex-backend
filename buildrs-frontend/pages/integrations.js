import { useState, useEffect, useRef, useCallback } from 'react';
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
  Search, X, Check, ChevronRight, ChevronDown,
  Github, MessageSquare, Hash, Figma as FigmaIcon,
  BookOpen, Code2, Settings, Activity, LayoutGrid,
  Loader2, RefreshCw, Zap, Shield, AlertTriangle,
  CheckCircle2, ArrowUpDown, BellRing,
} from 'lucide-react';

/* ─── Provider config ───────────────────────────────────────────────────── */
const PROVIDERS = [
  {
    key: 'github',
    name: 'GitHub',
    description: 'Import Repos, PR, Commits, and Issues',
    category: 'Development',
    categoryColor: '#12dce5',
    Icon: Github,
    iconBg: '#ffffff',
    iconColor: '#000000',
    capabilities: [
      { icon: LayoutGrid, label: 'Workspace activity', desc: 'Recent events and synchronization', enabled: true },
      { icon: Settings, label: 'Workflow automation', desc: 'Notifications, updates, and agent summaries', enabled: false },
    ],
    activities: [
      { icon: CheckCircle2, label: 'GitHub workspace checked', desc: 'Permission and connection status were verified for BuildrHQ', time: '4 minutes ago' },
      { icon: ArrowUpDown, label: 'Project updates synchronized', desc: 'Nexus Commerce activity was routed through the prototype connection', time: '4 minutes ago' },
      { icon: Zap, label: 'Agent summary delivered', desc: 'CodePilot shared a completion summary with the connected workspace', time: '4 minutes ago' },
    ],
  },
  {
    key: 'slack',
    name: 'Slack',
    description: 'Sync team alert and development workflow and updates',
    category: 'Communication',
    categoryColor: '#e879f9',
    Icon: Hash,
    iconBg: 'rgba(232,121,249,0.15)',
    iconColor: '#e879f9',
    capabilities: [
      { icon: BellRing, label: 'Channel notifications', desc: 'Post build and deployment alerts to channels', enabled: true },
      { icon: Zap, label: 'Slash commands', desc: 'Trigger agent tasks from Slack', enabled: false },
    ],
    activities: [
      { icon: CheckCircle2, label: 'Slack channel synced', desc: 'Notifications enabled for #dev-alerts', time: '12 minutes ago' },
      { icon: BellRing, label: 'Deploy alert dispatched', desc: 'Production deploy summary sent to #releases', time: '1 hour ago' },
    ],
  },
  {
    key: 'notion',
    name: 'Notion',
    description: 'Sync project notes, specifications from Notion',
    category: 'Productivity',
    categoryColor: '#e5b84a',
    Icon: BookOpen,
    iconBg: 'rgba(255,255,255,0.08)',
    iconColor: '#d4d4d8',
    capabilities: [
      { icon: LayoutGrid, label: 'Spec sync', desc: 'Pull spec pages into BuildrsHQ automatically', enabled: false },
      { icon: Settings, label: 'Note publishing', desc: 'Push meeting notes and summaries to Notion', enabled: false },
    ],
    activities: [],
  },
  {
    key: 'discord',
    name: 'Discord',
    description: 'Import project and workflow notifications for your server',
    category: 'Communication',
    categoryColor: '#12dce5',
    Icon: MessageSquare,
    iconBg: 'rgba(88,101,242,0.2)',
    iconColor: '#8b9cf6',
    capabilities: [
      { icon: BellRing, label: 'Server notifications', desc: 'Real-time build and agent alerts in your server', enabled: true },
      { icon: Shield, label: 'Role-based routing', desc: 'Route alerts to specific roles or channels', enabled: false },
    ],
    activities: [
      { icon: CheckCircle2, label: 'Discord bot connected', desc: 'Bot added to BuildrsHQ server successfully', time: '2 hours ago' },
    ],
  },
  {
    key: 'figma',
    name: 'Figma',
    description: 'Connect design files for inspection and design-to-code',
    category: 'Design',
    categoryColor: '#c084fc',
    Icon: FigmaIcon,
    iconBg: 'rgba(192,132,252,0.15)',
    iconColor: '#c084fc',
    isFigma: true,
    capabilities: [
      { icon: Code2, label: 'Design-to-code', desc: 'Convert Figma frames to production-ready components', enabled: true },
      { icon: Settings, label: 'Token sync', desc: 'Sync design tokens and variables automatically', enabled: false },
    ],
    activities: [
      { icon: CheckCircle2, label: 'Figma file indexed', desc: 'Design tokens and frames catalogued for BuildrsHQ', time: '30 minutes ago' },
      { icon: Zap, label: 'Component export queued', desc: '3 frames queued for design-to-code conversion', time: '45 minutes ago' },
    ],
  },
];

const WORKSPACES = ['BuildrsHQ', 'Acne Labs', 'Nexus Commerce', 'Atlas API'];

/* ─── Management Modal ──────────────────────────────────────────────────── */
function ManagementModal({ provider, status, onClose, onDisconnect, figmaPat, setFigmaPat, onSavePat, savingPat, patSaved }) {
  const [tab, setTab] = useState('overview');
  const [activityFilter, setActivityFilter] = useState('All activities');
  const [workspace, setWorkspace] = useState(WORKSPACES[0]);
  const [weeklyDigest, setWeeklyDigest] = useState(false);
  const [wsOpen, setWsOpen] = useState(false);
  const wsRef = useRef(null);
  const isActive = status?.isActive;

  /* close workspace dropdown on outside click */
  useEffect(() => {
    const handler = (e) => { if (wsRef.current && !wsRef.current.contains(e.target)) setWsOpen(false); };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  /* close modal on Escape */
  useEffect(() => {
    const handler = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onClose]);

  function formatLastSync(dateStr) {
    if (!dateStr) return '—';
    const diff = Date.now() - new Date(dateStr).getTime();
    if (diff < 60_000) return 'Just now';
    if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} mins ago`;
    if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} hours ago`;
    return new Date(dateStr).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }

  const ProvIcon = provider.Icon;

  return (
    <div className="int-modal-overlay" onClick={onClose}>
      <div className="int-modal" onClick={(e) => e.stopPropagation()}>
        {/* Modal header */}
        <div className="int-modal-header">
          <div>
            <h2 className="int-modal-title">{provider.name} Management</h2>
            <p className="int-modal-sub">Manage your integrated work tool</p>
          </div>
          <button type="button" className="int-modal-close" onClick={onClose}>
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Provider identity card inside modal */}
        <div className="int-modal-identity">
          <div className="int-logo-box" style={{ background: provider.iconBg }}>
            <ProvIcon className="w-6 h-6" style={{ color: provider.iconColor }} />
          </div>
          <div className="flex-1 min-w-0">
            <p className="int-modal-pname">{provider.name}</p>
            <p className="int-modal-pdesc">{provider.description}</p>
            <span className="int-category-tag" style={{ color: provider.categoryColor }}>
              {provider.category}
            </span>
          </div>
          <span className={`int-status-pill ${isActive ? 'is-connected' : 'is-disconnected'}`}>
            {isActive ? 'Connected' : 'Not Connected'}
          </span>
        </div>

        {/* Tabs */}
        <div className="int-modal-tabs">
          {['overview', 'activities', 'settings'].map((t) => (
            <button
              key={t}
              type="button"
              className={`int-modal-tab ${tab === t ? 'is-active' : ''}`}
              onClick={() => setTab(t)}
            >
              {t.charAt(0).toUpperCase() + t.slice(1)}
            </button>
          ))}
        </div>

        {/* Tab content */}
        <div className="int-modal-body">
          {/* ── Overview ── */}
          {tab === 'overview' && (
            <>
              <div className="int-overview-stats">
                <div className="int-stat-box">
                  <p className="int-stat-label">Status</p>
                  <p className="int-stat-val">{isActive ? 'Connected' : 'Not Connected'}</p>
                </div>
                <div className="int-stat-box">
                  <p className="int-stat-label">Workspace</p>
                  <p className="int-stat-val">BuildrHQ</p>
                </div>
                <div className="int-stat-box">
                  <p className="int-stat-label">Last Checked</p>
                  <p className="int-stat-val">
                    {status?.lastSyncedAt ? formatLastSync(status.lastSyncedAt) : '—'}
                  </p>
                </div>
              </div>

              <p className="int-section-label">Connected Capabilities</p>
              <div className="int-capabilities">
                {provider.capabilities.map((cap) => {
                  const CapIcon = cap.icon;
                  return (
                    <div key={cap.label} className="int-cap-row">
                      <div className="int-cap-ico">
                        <CapIcon className="w-4 h-4" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="int-cap-name">{cap.label}</p>
                        <p className="int-cap-desc">{cap.desc}</p>
                      </div>
                      {cap.enabled ? (
                        <span className="int-enabled-pill">Enabled</span>
                      ) : (
                        <ChevronRight className="w-4 h-4 text-[#748194] flex-shrink-0" />
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Figma PAT section */}
              {provider.isFigma && isActive && (
                <div className="int-pat-section" style={{ marginTop: '1rem' }}>
                  <p className="int-pat-label">
                    {patSaved ? 'Personal access token saved ✓' : 'Personal Access Token (optional)'}
                  </p>
                  <div className="int-pat-row">
                    <input
                      type="password"
                      placeholder="figd_…"
                      value={figmaPat}
                      onChange={(e) => setFigmaPat(e.target.value)}
                      disabled={savingPat || patSaved}
                      className="int-pat-input"
                    />
                    <button
                      type="button"
                      className={`btn-workspace ${patSaved ? 'btn-secondary' : 'btn-primary'}`}
                      onClick={onSavePat}
                      disabled={savingPat || !figmaPat.trim() || patSaved}
                    >
                      {savingPat ? <Loader2 className="w-4 h-4 animate-spin" /> : patSaved ? 'Saved' : 'Save'}
                    </button>
                  </div>
                  <p className="int-pat-hint">
                    Create in Figma: Settings → Personal access tokens → &apos;file_content:read&apos;.
                  </p>
                </div>
              )}
            </>
          )}

          {/* ── Activities ── */}
          {tab === 'activities' && (
            <>
              <div className="int-act-header">
                <div>
                  <p className="int-section-label" style={{ marginBottom: '0.2rem' }}>{provider.name} activities</p>
                  <p className="int-act-sub">Recent simulated events for this workspace connection</p>
                </div>
                <div className="int-act-filter">
                  <span>{activityFilter}</span>
                  <ChevronDown className="w-4 h-4" />
                </div>
              </div>

              {provider.activities.length === 0 ? (
                <div className="int-empty-act">
                  <Activity className="w-8 h-8 text-[#748194]" />
                  <p>No activity recorded yet</p>
                </div>
              ) : (
                <div className="int-act-list">
                  {provider.activities.map((act, i) => {
                    const AIcon = act.icon;
                    return (
                      <div key={i} className="int-act-row">
                        <div className="int-act-ico">
                          <AIcon className="w-4 h-4" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="int-act-name">{act.label}</p>
                          <p className="int-act-desc">{act.desc}</p>
                        </div>
                        <span className="int-act-time">{act.time}</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {/* ── Settings ── */}
          {tab === 'settings' && (
            <>
              <div className="int-settings-field" ref={wsRef}>
                <p className="int-settings-label">Default Workplace</p>
                <button
                  type="button"
                  className="int-ws-select"
                  onClick={() => setWsOpen((o) => !o)}
                >
                  <span>{workspace}</span>
                  <ChevronDown className={`w-4 h-4 transition-transform ${wsOpen ? 'rotate-180' : ''}`} />
                </button>
                {wsOpen && (
                  <div className="int-ws-dropdown">
                    {WORKSPACES.map((w) => (
                      <button
                        key={w}
                        type="button"
                        className={`int-ws-option ${w === workspace ? 'is-active' : ''}`}
                        onClick={() => { setWorkspace(w); setWsOpen(false); }}
                      >
                        {w}
                        {w === workspace && <Check className="w-3.5 h-3.5 ml-auto text-[#12dce5]" />}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="int-toggle-row">
                <div>
                  <p className="int-settings-label">Weekly Digest</p>
                  <p className="int-toggle-desc">Send weekly summary of project progress and outstanding work</p>
                </div>
                <button
                  type="button"
                  className={`int-toggle-box ${weeklyDigest ? 'is-on' : ''}`}
                  onClick={() => setWeeklyDigest((v) => !v)}
                  aria-label="Toggle weekly digest"
                >
                  {weeklyDigest && <Check className="w-3 h-3" />}
                </button>
              </div>
            </>
          )}
        </div>

        {/* Modal footer */}
        <div className="int-modal-footer">
          <button type="button" className="btn-workspace btn-secondary" onClick={onClose}>
            Cancel
          </button>
          {tab === 'settings' ? (
            <button type="button" className="btn-workspace btn-primary">
              Save Settings
            </button>
          ) : (
            <button
              type="button"
              className="btn-workspace int-btn-disconnect"
              onClick={onDisconnect}
            >
              Disconnect
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/* ─── Main page ─────────────────────────────────────────────────────────── */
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

  /* search & filter */
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all'); // 'all' | 'connected' | 'not-connected'

  /* management modal */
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

  /* ── helpers ── */
  const getStatus = (key) => integrations.find((i) => i.provider === key);

  const handleConnect = async (key) => {
    try {
      setConnecting(key);
      const data = await apiFetch(`/api/integrations/${key}/auth`);
      const url = data.authUrl || data.url;
      if (url) window.location.href = url;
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
      toast.success(`${key} disconnected`);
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

  /* ── derived counts ── */
  const connectedCount = integrations.filter((i) => i.isActive).length;
  const totalCount = PROVIDERS.length;

  /* ── filtered list ── */
  const visibleProviders = PROVIDERS.filter((p) => {
    const status = getStatus(p.key);
    const isActive = status?.isActive;
    const matchText = p.name.toLowerCase().includes(search.toLowerCase()) ||
      p.description.toLowerCase().includes(search.toLowerCase());
    if (!matchText) return false;
    if (filter === 'connected') return isActive;
    if (filter === 'not-connected') return !isActive;
    return true;
  });

  const managingProvider = managingKey ? PROVIDERS.find((p) => p.key === managingKey) : null;

  /* ── Needs-attention logic (stub: Slack always needs attention for demo) ── */
  const needsAttention = (key) => key === 'slack';

  return (
    <AuthGuard>
      <Head>
        <title>Integrations — BuildrsHQ</title>
        <link rel="icon" href="/buildrs.png" />
      </Head>

      <div className="workspace-container">
        <Sidebar user={user} subscription={subscription} />

        <main className="workspace-main">
          {/* ── Page header ── */}
          <header className="workspace-header dash-header">
            <div>
              <p className="int-breadcrumb">COLLABORATE / INTEGRATION</p>
              <h1 className="workspace-title" style={{ marginTop: '0.2rem' }}>Integration</h1>
              <p className="int-page-sub">Bring the tools your team uses into one connected workspace</p>
            </div>
            <button
              type="button"
              className="btn-workspace btn-secondary"
              onClick={() => fetchIntegrations(true)}
            >
              <RefreshCw className="w-4 h-4" />
              Refresh
            </button>
          </header>

          <div className="workspace-content">
            {/* ── Toolbar ── */}
            <div className="int-toolbar">
              <span className="int-count-label">All Integrations ({totalCount})</span>

              <div className="int-search-wrap">
                <Search className="w-4 h-4 int-search-ico" />
                <input
                  type="text"
                  placeholder="Search tool"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="int-search-input"
                />
              </div>

              <div className="int-filter-tabs">
                {[['all', 'All'], ['connected', 'Connected'], ['not-connected', 'Not Connected']].map(
                  ([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      className={`int-filter-tab ${filter === val ? 'is-active' : ''}`}
                      onClick={() => setFilter(val)}
                    >
                      {label}
                    </button>
                  )
                )}
              </div>
            </div>

            {/* ── Loading / Error / Grid ── */}
            {loading ? (
              <div className="dash-empty" style={{ paddingTop: '4rem' }}>
                <div className="dash-empty-ico">
                  <Loader2 className="w-5 h-5 animate-spin" />
                </div>
                <p className="dash-empty-title">Loading integrations…</p>
              </div>
            ) : error ? (
              <div className="workspace-card" style={{ marginTop: '1rem' }}>
                <div className="std-alert std-alert-error m-4">
                  <AlertTriangle className="w-4 h-4 flex-shrink-0" />
                  <p className="flex-1">{error}</p>
                </div>
                <div className="p-4 pt-0">
                  <button type="button" className="btn-workspace btn-primary" onClick={fetchIntegrations}>
                    Retry
                  </button>
                </div>
              </div>
            ) : (
              <>
                {visibleProviders.length === 0 ? (
                  <div className="dash-empty" style={{ paddingTop: '3rem' }}>
                    <p className="dash-empty-title">No integrations match your search</p>
                  </div>
                ) : (
                  <div className="int-new-grid">
                    {visibleProviders.map((provider) => {
                      const status = getStatus(provider.key);
                      const isActive = status?.isActive;
                      const isConnecting = connecting === provider.key;
                      const ProvIcon = provider.Icon;
                      const attention = needsAttention(provider.key) && isActive;

                      return (
                        <div
                          key={provider.key}
                          className={`int-new-card ${isActive ? 'is-connected' : ''}`}
                        >
                          {/* Card top */}
                          <div className="int-new-card-top">
                            <div className="int-logo-box" style={{ background: provider.iconBg }}>
                              <ProvIcon className="w-7 h-7" style={{ color: provider.iconColor }} />
                            </div>

                            {/* Status pill */}
                            {attention ? (
                              <span className="int-status-pill is-attention">Needs Attention</span>
                            ) : isActive ? (
                              <span className="int-status-pill is-connected">Connected</span>
                            ) : (
                              <span className="int-status-pill is-disconnected">Not Connected</span>
                            )}
                          </div>

                          {/* Card body */}
                          <div className="int-new-card-body">
                            <p className="int-new-name">{provider.name}</p>
                            <p className="int-new-desc">{provider.description}</p>
                            <span
                              className="int-category-tag"
                              style={{ color: provider.categoryColor }}
                            >
                              {provider.category}
                            </span>
                          </div>

                          {/* Card action */}
                          <div className="int-new-card-foot">
                            {isActive ? (
                              <button
                                type="button"
                                className="int-manage-btn"
                                onClick={() => setManagingKey(provider.key)}
                              >
                                Manage
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="int-connect-btn"
                                onClick={() => handleConnect(provider.key)}
                                disabled={isConnecting}
                              >
                                {isConnecting
                                  ? <Loader2 className="w-4 h-4 animate-spin" />
                                  : 'Connect'}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        </main>
      </div>

      {/* Management modal */}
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
      <ConfirmDialog
        isOpen={!!confirmDisconnect}
        onClose={() => setConfirmDisconnect(null)}
        onConfirm={handleConfirmDisconnect}
        title="Disconnect Integration"
        message={`Are you sure you want to disconnect ${confirmDisconnect}?`}
        confirmText="Disconnect"
      />
    </AuthGuard>
  );
}
