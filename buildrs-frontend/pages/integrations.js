import { useState, useEffect, useCallback } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import Sidebar from '../components/Sidebar';
import AuthGuard from '../components/AuthGuard';
import useAuthStore from '../store/authStore';
import { apiFetch, figmaApi, invalidateApiCache } from '../lib/api';
import useToastStore from '../store/toastStore';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Link2, Unlink, ExternalLink, Loader2, Plug2, User, RefreshCw } from 'lucide-react';

const PROVIDERS = [
  {
    key: 'github',
    name: 'GitHub',
    color: { bg: 'rgba(255,255,255,0.06)', text: '#e5e7eb' },
    description: 'Sync repositories, track commits, and manage code directly from BuildrsHQ.',
  },
  {
    key: 'discord',
    name: 'Discord',
    color: { bg: 'rgba(139,156,246,0.1)', text: '#8b9cf6' },
    description: 'Get real-time notifications and collaborate with your team via Discord channels.',
  },
  {
    key: 'slack',
    name: 'Slack',
    color: { bg: 'rgba(232,121,249,0.1)', text: '#e879f9' },
    description: 'Receive project updates and task alerts in your Slack workspace.',
  },
  {
    key: 'figma',
    name: 'Figma',
    color: { bg: 'rgba(192,132,252,0.1)', text: '#c084fc' },
    description: 'Import designs and collaborate with your design team seamlessly.',
  },
  {
    key: 'notion',
    name: 'Notion',
    color: { bg: 'rgba(255,255,255,0.06)', text: '#d4d4d8' },
    description: 'Sync documentation, project notes, and knowledge base content.',
  },
  {
    key: 'vscode',
    name: 'VS Code',
    color: { bg: 'rgba(96,165,250,0.1)', text: '#68f7ff' },
    description: 'Connect your editor environment for enhanced code sync capabilities.',
    infoOnly: true,
  },
];

export default function Integrations() {
  const user = useAuthStore((s) => s.user);
  const subscription = useAuthStore((s) => s.subscription);

  const [integrations, setIntegrations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [connecting, setConnecting] = useState(null);
  const [disconnecting, setDisconnecting] = useState(null);
  const [figmaPat, setFigmaPat] = useState('');
  const [savingPat, setSavingPat] = useState(false);
  const [patSaved, setPatSaved] = useState(false);
  const toast = useToastStore();
  const router = useRouter();
  const [confirmDisconnect, setConfirmDisconnect] = useState(null);
  const [clock, setClock] = useState('');

  const notifyFigmaUpdated = useCallback(() => {
    try {
      window.localStorage.setItem('buildrs_figma_updated_at', String(Date.now()));
    } catch {
      /* storage unavailable */
    }
  }, []);

  useEffect(() => {
    const tick = () => {
      setClock(new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true }));
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, []);

  const fetchIntegrations = useCallback(async (force = false, { silent = false } = {}) => {
    try {
      if (!silent) setLoading(true);
      setError(null);
      const data = await apiFetch('/api/integrations', force ? { forceRefresh: true, noCache: true } : undefined);
      setIntegrations(data.integrations || []);
    } catch (err) {
      console.error('Failed to load integrations:', err);
      setError(err.message || 'Failed to load integrations');
    } finally {
      if (!silent) setLoading(false);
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

  const getStatus = (providerKey) => {
    return integrations.find((i) => i.provider === providerKey);
  };

  const handleConnect = async (providerKey) => {
    try {
      setConnecting(providerKey);
      const data = await apiFetch(`/api/integrations/${providerKey}/auth`);
      const authUrl = data.authUrl || data.url;
      if (authUrl) {
        window.location.href = authUrl;
      }
    } catch (err) {
      console.error(`Failed to initiate ${providerKey} connection:`, err);
      toast.error(`Failed to start ${providerKey} connection. Please try again.`);
    } finally {
      setConnecting(null);
    }
  };

  const handleDisconnect = async (providerKey) => {
    setConfirmDisconnect(providerKey);
  };

  const handleConfirmDisconnect = async () => {
    const providerKey = confirmDisconnect;
    if (!providerKey) return;
    setConfirmDisconnect(null);
    try {
      setDisconnecting(providerKey);
      await apiFetch(`/api/integrations/${providerKey}/disconnect`, { method: 'DELETE' });
      if (providerKey === 'figma') {
        invalidateApiCache('/api/figma');
        invalidateApiCache('/api/integrations');
        notifyFigmaUpdated();
        fetchFigmaStatus();
      }
      setIntegrations((prev) => prev.filter((i) => i.provider !== providerKey));
      toast.success(`${providerKey} disconnected`);
    } catch (err) {
      console.error(`Failed to disconnect ${providerKey}:`, err);
      toast.error(`Failed to disconnect ${providerKey}. Please try again.`);
    } finally {
      setDisconnecting(null);
    }
  };

  const connectedCount = integrations.filter((i) => i.isActive).length;
  const availableCount = PROVIDERS.filter((p) => !p.infoOnly).length;
  const infoCount = PROVIDERS.filter((p) => p.infoOnly).length;
  const unconnectedCount = availableCount - connectedCount;

  function formatLastSync(dateStr) {
    if (!dateStr) return 'Synced pending';
    const d = new Date(dateStr);
    const now = Date.now();
    const diff = now - d.getTime();
    if (diff < 60_000) return 'Synced just now';
    if (diff < 3_600_000) return `Synced ${Math.floor(diff / 60_000)}m ago`;
    if (diff < 86_400_000) return `Synced ${Math.floor(diff / 3_600_000)}h ago`;
    return `Synced ${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
  }

  return (
    <AuthGuard>
      <Head>
        <title>Integrations - BuildrsHQ</title>
        <link rel="icon" href="/buildrs.png" />
      </Head>

      <div className="workspace-container">
        <Sidebar user={user} subscription={subscription} />

        <main className="workspace-main">
          <header className="workspace-header dash-header">
            <div>
              <p className="dash-crumb">
                BuildrsHQ <span className="sep">/</span> Integrations
              </p>
              <h1 className="dash-title">Integrations</h1>
              <div className="dash-statusline">
                <span className="status-indicator status-online" />
                <span>{connectedCount} of {availableCount} integrations connected</span>
                <span className="dash-clock">· {clock || '—:——:——'}</span>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <span className="dash-pill hidden md:inline-flex">
                <Plug2 className="w-3 h-3" style={{ color: '#12dce5' }} />
                {connectedCount}/{availableCount} connected
              </span>
              <button type="button" className="btn-workspace btn-secondary" onClick={() => fetchIntegrations(true)}>
                <RefreshCw className="w-4 h-4" />
                Refresh
              </button>
            </div>
          </header>

          <div className="workspace-content">
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-4" style={{ marginBottom: '1.5rem' }}>
              <div className="dash-kpi dash-kpi-blue" style={{ cursor: 'default' }}>
                <div className="dash-kpi-head">
                  <span className="dash-kpi-eyebrow">Connected</span>
                  <span className="dash-kpi-ico"><Plug2 className="w-4 h-4" /></span>
                </div>
                <div className="dash-kpi-value">{connectedCount}</div>
                <div className="dash-kpi-meta-row">
                  <span className="dash-kpi-meta">of {availableCount} available</span>
                </div>
              </div>
              <div className="dash-kpi dash-kpi-green" style={{ cursor: 'default' }}>
                <div className="dash-kpi-head">
                  <span className="dash-kpi-eyebrow">Ready to connect</span>
                  <span className="dash-kpi-ico"><Link2 className="w-4 h-4" /></span>
                </div>
                <div className="dash-kpi-value">{unconnectedCount}</div>
                <div className="dash-kpi-meta-row">
                  <span className="dash-kpi-meta">not yet configured</span>
                </div>
              </div>
              <div className="dash-kpi dash-kpi-orange" style={{ cursor: 'default' }}>
                <div className="dash-kpi-head">
                  <span className="dash-kpi-eyebrow">Total connections</span>
                  <span className="dash-kpi-ico"><ExternalLink className="w-4 h-4" /></span>
                </div>
                <div className="dash-kpi-value">{integrations.length}</div>
                <div className="dash-kpi-meta-row">
                  <span className="dash-kpi-meta">across your workspace</span>
                </div>
              </div>
              <div className="dash-kpi dash-kpi-purple" style={{ cursor: 'default' }}>
                <div className="dash-kpi-head">
                  <span className="dash-kpi-eyebrow">Built-in features</span>
                  <span className="dash-kpi-ico"><User className="w-4 h-4" /></span>
                </div>
                <div className="dash-kpi-value">{infoCount}</div>
                <div className="dash-kpi-meta-row">
                  <span className="dash-kpi-meta">included with your tier</span>
                </div>
              </div>
            </div>

            {loading ? (
              <div className="dash-empty" style={{ paddingTop: '4rem' }}>
                <div className="dash-empty-ico">
                  <Loader2 className="w-5 h-5 animate-spin" />
                </div>
                <p className="dash-empty-title">Loading integrations...</p>
              </div>
            ) : error ? (
              <div className="workspace-card">
                <div className="std-alert std-alert-error m-4">
                  <Loader2 className="w-4 h-4 flex-shrink-0" />
                  <p className="flex-1">{error}</p>
                </div>
                <div className="p-4 pt-0">
                  <button type="button" className="btn-workspace btn-primary" onClick={fetchIntegrations}>
                    Retry
                  </button>
                </div>
              </div>
            ) : (
              <div className="int-grid">
                {PROVIDERS.map((provider) => {
                  const status = getStatus(provider.key);
                  const isActive = status?.isActive;
                  const isConnecting = connecting === provider.key;
                  const isDisconnectingVal = disconnecting === provider.key;

                  return (
                    <div
                      key={provider.key}
                      className={`int-card ${isActive ? 'is-active' : ''}`}
                    >
                      <div className="int-card-top">
                        <div className="int-title-row">
                          <div
                            className="int-ico"
                            style={{ background: provider.color.bg, color: provider.color.text }}
                          >
                            {provider.name[0]}
                          </div>
                          <div className="int-name-wrap">
                            <p className="int-name">{provider.name}</p>
                            <p className="int-kind">Integration</p>
                          </div>
                        </div>
                        {provider.infoOnly ? (
                          <span className="pill int-pill" style={{ background: 'rgba(18,220,229,0.08)', color: '#12dce5' }}>
                            Info Only
                          </span>
                        ) : isActive ? (
                          <span className="pill int-pill" style={{ background: 'rgba(3,186,3,0.12)', color: '#03ba03' }}>
                            Connected
                          </span>
                        ) : (
                          <span className="pill int-pill" style={{ background: 'rgba(255,255,255,0.05)', color: '#9aaeba' }}>
                            Not Connected
                          </span>
                        )}
                      </div>

                      <p className="int-desc">{provider.description}</p>

                      <div className="int-meta">
                        <div className="int-meta-item">
                          <User className="w-3.5 h-3.5" />
                          <span className="int-meta-val">
                            {isActive && status?.providerUsername
                              ? status.providerUsername
                              : provider.infoOnly
                                ? 'Built-in'
                                : '—'}
                          </span>
                        </div>
                        <div className="int-meta-item">
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span className="int-meta-val">
                            {isActive && status?.lastSyncedAt
                              ? formatLastSync(status.lastSyncedAt)
                              : provider.infoOnly
                                ? 'Always available'
                                : 'No sync yet'}
                          </span>
                        </div>
                      </div>

                      <div className="int-actions">
                        {provider.infoOnly ? (
                          <span className="int-footnote">
                            Included in every workspace
                          </span>
                        ) : isActive ? (
                          <button
                            type="button"
                            className="btn-workspace btn-secondary"
                            onClick={() => handleDisconnect(provider.key)}
                            disabled={isDisconnectingVal}
                          >
                            {isDisconnectingVal ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <Unlink className="w-4 h-4" />
                            )}
                            Disconnect
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn-workspace btn-primary"
                            onClick={() => handleConnect(provider.key)}
                            disabled={isConnecting}
                          >
                            {isConnecting ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <Link2 className="w-4 h-4" />
                            )}
                            Connect
                          </button>
                        )}
                      </div>

                      {provider.key === 'figma' && isActive && (
                        <div className="int-pat-section">
                          <p className="int-pat-label">
                            {patSaved ? 'Personal access token saved ✓' : 'Figma Personal Access Token (optional)'}
                          </p>
                          <div className="int-pat-row">
                            <input
                              type="password"
                              placeholder="figd_…"
                              value={figmaPat}
                              onChange={(e) => setFigmaPat(e.target.value)}
                              disabled={savingPat}
                              className="int-pat-input"
                            />
                            <button
                              type="button"
                              className={`btn-workspace ${patSaved ? 'btn-secondary' : 'btn-primary'}`}
                              onClick={handleSaveFigmaPat}
                              disabled={savingPat || !figmaPat.trim() || patSaved}
                            >
                              {savingPat ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                              ) : patSaved ? (
                                'Saved'
                              ) : (
                                'Save'
                              )}
                            </button>
                          </div>
                          <p className="int-pat-hint">
                            Create one in Figma: Settings → Personal access tokens → &apos;file_content:read&apos;. This lets Buildrs read your design files directly — no browser extension needed.
                          </p>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </main>
      </div>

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
  return (
    <>
      {page}
      <section className="mx-auto max-w-[1200px] px-5 sm:px-8 py-10">
        <p className="text-[12px] text-[#748194]">Connectors listed reflect implemented routes in codebase (Partial where WIP). See features page for maturity.</p>
      </section>
    </>
  );
}