import { useState, useEffect, useCallback } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import Sidebar from '../components/Sidebar';
import AuthGuard from '../components/AuthGuard';
import useAuthStore from '../store/authStore';
import { apiFetch, isDemoTourActive } from '../lib/api';
import { resolveTier, TIER_LABELS } from '../lib/tier';
import {
  Cpu,
  KeyRound,
  HardDrive,
  ShieldCheck,
  CheckCircle2,
  Loader2,
  Trash2,
  Lock,
} from 'lucide-react';

const PROVIDER_OPTIONS = [
  { key: 'openrouter', label: 'OpenRouter' },
  { key: 'openai', label: 'OpenAI' },
  { key: 'anthropic', label: 'Anthropic' },
];

export default function ByomPage() {
  const user = useAuthStore((s) => s.user);
  const subscription = useAuthStore((s) => s.subscription);

  const tier = resolveTier(subscription, user?.subscription?.tier) || 'developer';
  const demoTour = isDemoTourActive();
  const allowed = demoTour || tier === 'developer';

  const [config, setConfig] = useState(null);
  const [providers, setProviders] = useState(PROVIDER_OPTIONS.map((p) => p.key));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [clock, setClock] = useState('');
  const [removing, setRemoving] = useState(false);

  const [activeMode, setActiveMode] = useState('api_key');

  const [apiProvider, setApiProvider] = useState('openrouter');
  const [apiKey, setApiKey] = useState('');
  const [apiModel, setApiModel] = useState('');
  const [savingKey, setSavingKey] = useState(false);
  const [keyError, setKeyError] = useState(null);
  const [keySuccess, setKeySuccess] = useState(null);

  const [ollamaUrl, setOllamaUrl] = useState('http://localhost:11434');
  const [ollamaModel, setOllamaModel] = useState('');
  const [savingOllama, setSavingOllama] = useState(false);
  const [ollamaError, setOllamaError] = useState(null);
  const [ollamaSuccess, setOllamaSuccess] = useState(null);

  useEffect(() => {
    const tick = () => {
      setClock(new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true }));
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, []);

  const applyConfig = useCallback((next) => {
    setConfig(next || null);
    if (!next || !next.configured) return;
    setActiveMode(next.mode === 'ollama' ? 'ollama' : 'api_key');
    if (next.provider) setApiProvider(next.provider);
    if (next.baseUrl) setOllamaUrl(next.baseUrl);
    if (next.mode === 'ollama') setOllamaModel(next.model || '');
    else setApiModel(next.model || '');
  }, []);

  const load = useCallback(async (force = false) => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch('/api/byom', force ? { forceRefresh: true } : undefined);
      if (Array.isArray(res.providers) && res.providers.length) setProviders(res.providers);
      applyConfig(res.config);
    } catch (err) {
      setError(err.message || 'Could not load your model settings');
    } finally {
      setLoading(false);
    }
  }, [applyConfig]);

  useEffect(() => {
    if (!allowed) {
      setLoading(false);
      return;
    }
    load();
  }, [allowed, load]);

  async function saveApiKey(e) {
    e.preventDefault();
    setKeyError(null);
    setKeySuccess(null);
    if (!apiKey.trim()) {
      setKeyError('Paste your provider API key.');
      return;
    }
    setSavingKey(true);
    try {
      const res = await apiFetch('/api/byom/api-key', {
        method: 'POST',
        body: JSON.stringify({ provider: apiProvider, apiKey: apiKey.trim(), model: apiModel.trim() || undefined }),
      });
      applyConfig(res.config);
      setApiKey('');
      setKeySuccess('Key verified and saved. It is encrypted at rest and will not be shown again.');
      load(true);
    } catch (err) {
      setKeyError(err.message || 'Could not verify that API key.');
    } finally {
      setSavingKey(false);
    }
  }

  async function saveOllama(e) {
    e.preventDefault();
    setOllamaError(null);
    setOllamaSuccess(null);
    if (!ollamaUrl.trim()) {
      setOllamaError('Enter the URL of your Ollama server.');
      return;
    }
    setSavingOllama(true);
    try {
      const res = await apiFetch('/api/byom/ollama', {
        method: 'POST',
        body: JSON.stringify({ baseUrl: ollamaUrl.trim(), model: ollamaModel.trim() || undefined }),
      });
      applyConfig(res.config);
      const count = Array.isArray(res.models) ? res.models.length : 0;
      setOllamaSuccess(`Connected to Ollama${count ? ` · ${count} model${count === 1 ? '' : 's'} found` : ''}.`);
      load(true);
    } catch (err) {
      setOllamaError(err.message || 'Could not reach that Ollama server.');
    } finally {
      setSavingOllama(false);
    }
  }

  async function disconnect() {
    if (!confirm('Remove your Bring Your Own Model configuration and stored key?')) return;
    setRemoving(true);
    try {
      await apiFetch('/api/byom', { method: 'DELETE' });
      setConfig(null);
      setApiKey('');
      setApiModel('');
      setOllamaModel('');
      setKeySuccess(null);
      setOllamaSuccess(null);
      load(true);
    } catch (err) {
      setError(err.message || 'Could not remove your configuration');
    } finally {
      setRemoving(false);
    }
  }

  const connected = Boolean(config?.configured);
  const modeLabel = config?.mode === 'ollama'
    ? 'Local Ollama'
    : config?.provider
      ? (PROVIDER_OPTIONS.find((p) => p.key === config.provider)?.label || config.provider)
      : 'API key';

  return (
    <AuthGuard>
      <Head>
        <title>Bring Your Own Model - BuildrsHQ</title>
        <link rel="icon" href="/buildrs.png" />
      </Head>

      <div className="workspace-container">
        <Sidebar user={user} subscription={subscription} />

        <main className="workspace-main">
          <header className="workspace-header dash-header">
            <div>
              <p className="dash-crumb">
                BuildrsHQ <span className="sep">/</span> AI
              </p>
              <h1 className="dash-title">Bring Your Own Model</h1>
              <div className="dash-statusline">
                <span className={`status-indicator ${connected ? 'status-online' : ''}`} />
                <span>{connected ? `Connected · ${modeLabel}` : 'Not configured'}</span>
                <span className="dash-clock">· {clock || '—:——:——'}</span>
              </div>
            </div>
          </header>

          <div className="workspace-content">
            <div className="dash-content">
              {error && <p className="text-sm text-figma-error-soft mb-4">{error}</p>}

              {!allowed ? (
                <div className="workspace-card">
                  <div className="workspace-card-body text-center py-10">
                    <ShieldCheck className="w-8 h-8 mx-auto mb-3" style={{ color: 'var(--figma-border-strong)' }} />
                    <h2 className="text-base font-semibold text-white mb-1">Available on the Free plan</h2>
                    <p className="text-sm text-muted max-w-md mx-auto">
                      Bring Your Own Model is available on the Free/Developer plan. You are on the{' '}
                      <b>{TIER_LABELS[tier] || tier}</b> plan, which includes managed AI.
                    </p>
                    <Link href="/billing" className="btn-workspace btn-secondary inline-flex mt-4" style={{ textDecoration: 'none' }}>
                      View plans
                    </Link>
                  </div>
                </div>
              ) : (
                <>
                  <section className="dash-section">
                    <div className="dash-section-head">
                      <div className="dash-eyebrow">
                        <span className="dot" />
                        <b>Connection</b> · your model, your key
                      </div>
                    </div>
                    <div className="workspace-card">
                      <div className="workspace-card-body flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5">
                          <span className="card-ico">
                            {config?.mode === 'ollama' ? <HardDrive className="w-4 h-4" /> : <KeyRound className="w-4 h-4" />}
                          </span>
                          <div>
                            <p className="text-sm font-semibold text-white">{connected ? modeLabel : 'No model connected'}</p>
                            <p className="text-xs text-muted">
                              {connected
                                ? `${config?.mode === 'ollama' ? config.baseUrl : 'Encrypted API key'}${config?.model ? ` · ${config.model}` : ''}`
                                : 'Add an API key or point to a local Ollama server below.'}
                            </p>
                          </div>
                        </div>
                        {connected && (
                          <button
                            type="button"
                            className="btn-workspace btn-secondary inline-flex items-center gap-1.5"
                            style={{ color: '#ec1414' }}
                            onClick={disconnect}
                            disabled={removing}
                          >
                            {removing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                            Remove
                          </button>
                        )}
                      </div>
                    </div>
                  </section>

                  <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                    {/* API key */}
                    <form className="workspace-card" onSubmit={saveApiKey}>
                      <div className="workspace-card-header">
                        <div className="flex items-center gap-2.5">
                          <span className="card-ico"><KeyRound className="w-4 h-4" /></span>
                          <div>
                            <h3 className="text-sm font-semibold text-white">Provider API key</h3>
                            <p className="text-xs text-muted">OpenAI, Anthropic, or OpenRouter</p>
                          </div>
                        </div>
                        {config?.mode === 'api_key' && (
                          <span className="status-chip status-chip-ok inline-flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3" /> Saved
                          </span>
                        )}
                      </div>
                      <div className="workspace-card-body space-y-3">
                        <div>
                          <label className="ws-label">Provider</label>
                          <select className="ws-select" value={apiProvider} onChange={(e) => setApiProvider(e.target.value)}>
                            {(providers.length ? providers : PROVIDER_OPTIONS.map((p) => p.key)).map((key) => (
                              <option key={key} value={key}>
                                {PROVIDER_OPTIONS.find((p) => p.key === key)?.label || key}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="ws-label">API key</label>
                          <input
                            type="password"
                            className="ws-input"
                            value={apiKey}
                            onChange={(e) => setApiKey(e.target.value)}
                            placeholder="sk-..."
                            autoComplete="off"
                            spellCheck={false}
                          />
                          <p className="text-xs text-muted mt-1 flex items-center gap-1">
                            <Lock className="w-3 h-3" /> Encrypted at rest; never shown again after saving.
                          </p>
                        </div>
                        <div>
                          <label className="ws-label">Model (optional)</label>
                          <input
                            type="text"
                            className="ws-input"
                            value={apiModel}
                            onChange={(e) => setApiModel(e.target.value)}
                            placeholder="e.g. gpt-4o-mini"
                          />
                        </div>
                        {keyError && <p className="text-xs text-figma-error-soft">{keyError}</p>}
                        {keySuccess && <p className="text-xs" style={{ color: 'var(--figma-accent, #12dce5)' }}>{keySuccess}</p>}
                        <button type="submit" className="btn-workspace btn-primary inline-flex items-center gap-1.5" disabled={savingKey}>
                          {savingKey ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
                          {savingKey ? 'Verifying…' : 'Verify & save key'}
                        </button>
                      </div>
                    </form>

                    {/* Ollama */}
                    <form className="workspace-card" onSubmit={saveOllama}>
                      <div className="workspace-card-header">
                        <div className="flex items-center gap-2.5">
                          <span className="card-ico"><HardDrive className="w-4 h-4" /></span>
                          <div>
                            <h3 className="text-sm font-semibold text-white">Local Ollama</h3>
                            <p className="text-xs text-muted">Point at an Ollama server you run</p>
                          </div>
                        </div>
                        {config?.mode === 'ollama' && (
                          <span className="status-chip status-chip-ok inline-flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3" /> Connected
                          </span>
                        )}
                      </div>
                      <div className="workspace-card-body space-y-3">
                        <div>
                          <label className="ws-label">Base URL</label>
                          <input
                            type="text"
                            className="ws-input"
                            value={ollamaUrl}
                            onChange={(e) => setOllamaUrl(e.target.value)}
                            placeholder="http://localhost:11434"
                          />
                          <p className="text-xs text-muted mt-1">Host and port only — no path.</p>
                        </div>
                        <div>
                          <label className="ws-label">Model (optional)</label>
                          <input
                            type="text"
                            className="ws-input"
                            value={ollamaModel}
                            onChange={(e) => setOllamaModel(e.target.value)}
                            placeholder="e.g. llama3"
                          />
                        </div>
                        {ollamaError && <p className="text-xs text-figma-error-soft">{ollamaError}</p>}
                        {ollamaSuccess && <p className="text-xs" style={{ color: 'var(--figma-accent, #12dce5)' }}>{ollamaSuccess}</p>}
                        <button type="submit" className="btn-workspace btn-primary inline-flex items-center gap-1.5" disabled={savingOllama}>
                          {savingOllama ? <Loader2 className="w-4 h-4 animate-spin" /> : <HardDrive className="w-4 h-4" />}
                          {savingOllama ? 'Connecting…' : 'Test & connect'}
                        </button>
                      </div>
                    </form>
                  </div>

                  <p className="text-xs text-muted mt-4 flex items-center gap-1.5">
                    <Cpu className="w-3.5 h-3.5" />
                    {loading ? 'Checking current configuration…' : 'Your key stays on the server, encrypted with AES-256-GCM. Only your account can use it.'}
                  </p>
                </>
              )}
            </div>
          </div>
        </main>
      </div>
    </AuthGuard>
  );
}
