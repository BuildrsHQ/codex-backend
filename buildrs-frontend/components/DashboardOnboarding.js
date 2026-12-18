import { useState } from 'react';
import Image from 'next/image';
import {
  Bot,
  Box,
  Briefcase,
  Check,
  ChevronDown,
  ClipboardList,
  Code2,
  Cpu,
  Eye,
  EyeOff,
  Globe,
  Hexagon,
  Loader2,
  MoreHorizontal,
  PenTool,
  Server,
  Smartphone,
  Sparkles,
  User,
  Users,
  X,
} from 'lucide-react';
import useAuthStore from '../store/authStore';
import { apiFetch, invalidateApiCache } from '../lib/api';
import { dispatchDomainSync } from '../lib/realtimeClient';
import BuildrsMascot from './BuildrsMascot';

const STEPS = ['Collaborate', 'Use Case', 'Primary Focus', 'BYOM'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_INVITES = 8;

const USE_CASES = [
  { id: 'web', label: 'Web app', hint: 'Sites, dashboards, and full-stack apps', Icon: Globe },
  { id: 'api', label: 'API/Backend', hint: 'Services, endpoints, and infrastructure.', Icon: Server },
  { id: 'mobile', label: 'Mobile app', hint: 'Experiences built for iOS and Android.', Icon: Smartphone },
  { id: 'ai', label: 'AI agent/app', hint: 'Intelligent tools and AI-powered workflows.', Icon: Bot },
  { id: 'prototype', label: 'Prototype/MVP', hint: 'Test an idea and ship a first version.', Icon: Box },
  { id: 'other', label: 'Other', hint: 'Something different? Make it your own.', Icon: MoreHorizontal },
];

const FOCUS_OPTIONS = [
  { id: 'developer', label: 'Developer', hint: 'Build, debug, and ship working code', Icon: Code2 },
  { id: 'designer', label: 'Designer', hint: 'Shape experiences with shared specs.', Icon: PenTool },
  { id: 'product', label: 'Product Manager', hint: 'Define specs and align collaborators', Icon: ClipboardList },
  { id: 'other', label: 'Other', hint: 'Explore tools for the way you work.', Icon: Sparkles },
];

const FOCUS_EXTRAS = {
  developer: {
    question: 'Which technologies feel familiar',
    hint: "We'll use these to suggest a stack, not limit options",
    options: ['React', 'Next.js', 'TypeScript', 'Python', 'Node.js', 'Still exploring'],
    defaults: ['React', 'Next.js'],
  },
  designer: {
    question: 'How do you like to bring designs to life?',
    hint: 'Pick any that fit. You can change this later.',
    options: ['Share design references', 'Collaborate with teammates', 'Prepare & refine specs'],
    defaults: [],
  },
  product: {
    question: 'As Product manager, what matters most?',
    hint: 'Turn needs into clear requirements, prioritize the work, and align your team for delivery',
    options: ['Write requirements & specs', 'Plan & Prioritize', 'Collaborate & hand off'],
    defaults: [],
  },
  other: {
    question: 'What would help you most on day one?',
    hint: 'Optional. This only tunes what you see first.',
    options: ['Explore the workspace', 'Bring my team in', 'See a sample project'],
    defaults: [],
  },
};

const CLOUD_PROVIDERS = [
  { id: 'anthropic', name: 'Anthropic', hint: 'Claude models for reasoning and agents', logo: '/images/providers/anthropic.svg' },
  { id: 'openrouter', name: 'OpenRouter', hint: 'One key for hundreds of models', logo: '/images/providers/openrouter.svg' },
  { id: 'openai', name: 'OpenAI', hint: 'GPT models for chat and code', logo: '/images/providers/openai.svg' },
  { id: 'grok', name: 'Grok', hint: 'Fast, low-latency open models', logo: '/images/providers/grok.svg' },
  { id: 'gemini', name: 'Google Gemini', hint: 'Gemini models with long context', logo: '/images/providers/google-gemini.svg' },
  { id: 'custom', name: 'Custom OpenAI-compatible', hint: 'Any endpoint with an OpenAI-style API', Icon: Hexagon, tint: '#9aaeba' },
];

const LOCAL_PROVIDERS = [
  { id: 'ollama', name: 'Ollama', hint: 'Detect on http://localhost:11434', Icon: Box, endpoint: 'http://localhost:11434' },
  { id: 'lm-studio', name: 'LM Studio', hint: 'Detect on http://localhost:1234', Icon: Cpu, endpoint: 'http://localhost:1234' },
];

function greeting() {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

function emptyProvider(extra = {}) {
  return {
    open: false,
    status: 'idle',
    apiKey: '',
    showKey: false,
    endpoint: '',
    tunnel: '',
    customDraft: '',
    customModels: [],
    fetchedModels: [],
    error: '',
    notice: '',
    busy: '',
    tunnelOk: false,
    ...extra,
  };
}

export default function DashboardOnboarding({ user }) {
  const setAuth = useAuthStore((s) => s.setAuth);
  const [phase, setPhase] = useState('welcome');
  const [step, setStep] = useState(1);
  const [useMode, setUseMode] = useState('solo');
  const [invites, setInvites] = useState([]);
  const [inviteDraft, setInviteDraft] = useState('');
  const [inviteError, setInviteError] = useState('');
  const [useCase, setUseCase] = useState('web');
  const [focus, setFocus] = useState('developer');
  const [focusExtras, setFocusExtras] = useState(FOCUS_EXTRAS.developer.defaults);
  const [providers, setProviders] = useState(() => {
    const initial = {};
    CLOUD_PROVIDERS.forEach((item) => {
      initial[item.id] = emptyProvider();
    });
    LOCAL_PROVIDERS.forEach((item) => {
      initial[item.id] = emptyProvider({ endpoint: item.endpoint, tunnel: item.endpoint });
    });
    return initial;
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const firstName = (user?.fullName || user?.name || 'there').trim().split(/\s+/)[0];
  const focusExtra = focus ? FOCUS_EXTRAS[focus] : null;

  const commitInvites = (raw) => {
    const parts = raw.split(/[,\n;]+/).map((part) => part.trim()).filter(Boolean);
    if (!parts.length) {
      setInviteDraft('');
      setInviteError('');
      return true;
    }
    const invalid = parts.filter((part) => !EMAIL_RE.test(part));
    if (invalid.length) {
      setInviteError('Enter a valid email. Separate addresses with commas.');
      return false;
    }
    setInvites((prev) => {
      const next = [...prev];
      parts.forEach((part) => {
        const email = part.toLowerCase();
        if (next.some((invite) => invite.email === email) || next.length >= MAX_INVITES) return;
        next.push({ email, role: 'editor' });
      });
      return next;
    });
    setInviteDraft('');
    setInviteError('');
    return true;
  };

  const stepValid = (() => {
    if (step === 1 && useMode === 'team') {
      if (inviteError) return false;
      if (inviteDraft.trim() && !inviteDraft.split(/[,\n;]+/).every((part) => !part.trim() || EMAIL_RE.test(part.trim()))) {
        return false;
      }
    }
    if (step === 2) return Boolean(useCase);
    if (step === 3) return Boolean(focus);
    return true;
  })();

  const goNext = () => {
    if (step === 1 && useMode === 'team' && inviteDraft.trim() && !commitInvites(inviteDraft)) return;
    if (!stepValid) return;
    setError('');
    setStep((current) => Math.min(current + 1, 4));
  };

  const goBack = () => {
    setError('');
    if (step === 1) {
      setPhase('welcome');
      return;
    }
    setStep((current) => Math.max(current - 1, 1));
  };

  const selectFocus = (id) => {
    setFocus(id);
    setFocusExtras(FOCUS_EXTRAS[id]?.defaults ?? []);
  };

  const toggleExtra = (option) => {
    setFocusExtras((prev) => (prev.includes(option) ? prev.filter((item) => item !== option) : [...prev, option]));
  };

  const patchProvider = (id, patch) => {
    setProviders((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
  };

  const probe = async (id, body) => {
    patchProvider(id, { busy: body.action || 'test', error: '', notice: '' });
    try {
      const res = await apiFetch('/api/ai-pair/byom/probe', {
        method: 'POST',
        body: JSON.stringify(body),
        returnErrorData: true,
      });
      if (!res?.success) {
        patchProvider(id, {
          busy: '',
          error: res?.message || 'Could not reach that provider.',
          ...(body.provider === 'tunnel' ? { tunnelOk: false } : { status: 'idle' }),
        });
        return;
      }
      if (body.provider === 'tunnel') {
        patchProvider(id, { busy: '', tunnelOk: true, error: '' });
        return;
      }
      patchProvider(id, {
        busy: '',
        status: 'connected',
        fetchedModels: res.models || [],
        notice: 'Validated Model Fetched.',
        error: '',
      });
      invalidateApiCache('/api/ai-pair');
      dispatchDomainSync('agents', { source: 'byom-probe', provider: id });
    } catch (err) {
      patchProvider(id, { busy: '', error: err.data?.message || err.message || 'Could not reach that provider.' });
    }
  };

  const addCustomModel = (id, label, local) => {
    const current = providers[id];
    const modelId = current.customDraft.trim();
    if (!modelId) return;
    if (current.status !== 'connected') {
      patchProvider(id, {
        error: local
          ? 'Detect models before adding a custom model ID.'
          : `API key required first. Please enter and verify your ${label} key above before adding custom model IDs`,
      });
      return;
    }
    if (current.customModels.includes(modelId)) {
      patchProvider(id, { customDraft: '' });
      return;
    }
    patchProvider(id, {
      customModels: [...current.customModels, modelId].slice(0, 12),
      customDraft: '',
      error: '',
    });
  };

  const finish = async () => {
    setSaving(true);
    setError('');
    const token = typeof window !== 'undefined' ? localStorage.getItem('authToken') : null;
    const byomProviders = Object.entries(providers)
      .filter(([, cfg]) => cfg.status === 'connected' || cfg.tunnelOk || (cfg.customModels && cfg.customModels.length > 0))
      .map(([id, cfg]) => ({
        provider: id,
        apiKey: cfg.apiKey?.trim() || undefined,
        endpoint: cfg.endpoint?.trim() || undefined,
        models: cfg.fetchedModels || [],
        customModels: cfg.customModels || [],
      }));
    try {
      const res = await apiFetch('/api/auth/complete-onboarding', {
        method: 'POST',
        body: JSON.stringify({
          useMode,
          invites: useMode === 'team' ? invites : [],
          useCase,
          focus,
          focusExtras,
          startMode: 'scratch',
          teamSize: useMode === 'team' ? String(invites.length + 1) : 'Just me',
          role: focus ? [focus] : [],
          goals: focusExtras,
          byomProviders,
        }),
        returnErrorData: true,
      });
      if (!res?.user) throw new Error(res?.message || 'Could not save your setup. Please try again.');
      invalidateApiCache('/api/ai-pair');
      dispatchDomainSync('agents', { source: 'onboarding-byom' });
      if (!token) {
        setError('Workspace saved, but the updated profile could not be loaded.');
        return;
      }
      setAuth(token, res.user);
    } catch (err) {
      setError(err.data?.message || err.message || 'Failed to complete onboarding.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="dash-onb min-h-screen bg-[#0b0f17] text-[#e2e8f0] flex flex-col">
      <header className="workspace-header">
        <div className="min-w-0">
          <h1 className="workspace-title">
            {greeting()}, {firstName}.
          </h1>
          <p className="workspace-subtitle mt-0.5">
            {phase === 'wizard'
              ? 'Personalize your workspace collaboration, stack focus, and optional BYOM keys.'
              : 'Set up your workspace to begin building, planning specs, and shipping.'}
          </p>
        </div>
        {phase === 'wizard' && (
          <button
            type="button"
            onClick={() => { setError(''); setPhase('welcome'); }}
            disabled={saving}
            className="btn-workspace btn-secondary shrink-0"
          >
            Cancel
          </button>
        )}
      </header>

      <div className="mx-auto w-full max-w-[960px] flex-1 flex flex-col px-5 sm:px-6 py-6">
      {phase === 'welcome' ? (
        <section className="dash-onb-card dash-onb-welcome">
          <div className="mb-3 flex justify-center">
            <BuildrsMascot
              variant="welcome"
              size={92}
              showSpeech
              speechText="Hey! Let’s set up your workspace."
            />
          </div>
          <p className="dash-onb-kicker">Welcome to BuildrsHQ</p>
          <h2>Set up your workspace</h2>
          <p>Tell us about yourself and how you build, we&apos;ll shape your workspace around it.</p>
          <button type="button" className="btn-workspace btn-primary mt-1" onClick={() => { setPhase('wizard'); setStep(1); }}>
            Set up Workspace
          </button>
        </section>
      ) : (
        <div className="flex flex-col gap-4">
          <ol className="dash-onb-steps" aria-label="Onboarding steps">
            {STEPS.map((label, index) => {
              const number = index + 1;
              const state = number < step ? 'done' : number === step ? 'active' : 'todo';
              return (
                <li key={label} className={`dash-onb-step is-${state}`} aria-current={state === 'active' ? 'step' : undefined}>
                  <span className="dash-onb-step-dot">{state === 'done' ? '✓' : `0${number}`}</span>
                  <span>{label}</span>
                </li>
              );
            })}
          </ol>

          <section className="dash-onb-card">

          {step === 1 && (
            <div className="dash-onb-body">
              <h2>How will you be working?</h2>
              <p className="dash-onb-sub">Pick the setup that fits how you work. You can change it anytime.</p>
              <p className="dash-onb-label">Choose your preference</p>
              <div className="dash-onb-grid">
                <Choice selected={useMode === 'solo'} Icon={User} title="Just me" hint="A focused space for my own projects." onClick={() => setUseMode('solo')} />
                <Choice selected={useMode === 'team'} Icon={Users} title="With a team" hint="Build and collaborate in a shared space." onClick={() => setUseMode('team')} />
              </div>
              {useMode === 'team' && (
                <div className="dash-onb-panel">
                  <div className="dash-onb-panel-head">
                    <p className="dash-onb-label">Invite your teammates <span>Optional</span></p>
                  </div>
                  <p className="dash-onb-hint">
                    <strong>Viewer</strong> · View projects and specs. <strong>Editor</strong> · Create and edit projects and specs.
                  </p>
                  <label className="dash-onb-label" htmlFor="onb-invite">Email Address</label>
                  <input
                    id="onb-invite"
                    className="dash-onb-input"
                    value={inviteDraft}
                    placeholder="Enter your email address"
                    onChange={(e) => {
                      const value = e.target.value;
                      setInviteError('');
                      if (/[,;\n]\s*$/.test(value)) commitInvites(value);
                      else setInviteDraft(value);
                    }}
                    onBlur={() => { if (inviteDraft.trim()) commitInvites(inviteDraft); }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        commitInvites(inviteDraft);
                      }
                    }}
                  />
                  <p className="dash-onb-hint">Add commas to separate two or more emails</p>
                  {inviteError && <p className="dash-onb-error">{inviteError}</p>}
                  {invites.map((invite, index) => (
                    <div className="dash-onb-invite" key={invite.email}>
                      <span>{invite.email}</span>
                      <div className="dash-onb-roles">
                        <button type="button" className={invite.role === 'viewer' ? 'is-on' : ''} onClick={() => setInvites((prev) => prev.map((item, i) => (i === index ? { ...item, role: 'viewer' } : item)))}>Viewer</button>
                        <button type="button" className={invite.role === 'editor' ? 'is-on' : ''} onClick={() => setInvites((prev) => prev.map((item, i) => (i === index ? { ...item, role: 'editor' } : item)))}>Editor</button>
                      </div>
                      <button type="button" className="dash-onb-icon-btn" aria-label={`Remove ${invite.email}`} onClick={() => setInvites((prev) => prev.filter((_, i) => i !== index))}>
                        <X size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {step === 2 && (
            <div className="dash-onb-body">
              <h2>What are you building?</h2>
              <p className="dash-onb-sub">Pick your main case</p>
              <div className="dash-onb-grid">
                {USE_CASES.map(({ id, label, hint, Icon }) => (
                  <Choice key={id} selected={useCase === id} Icon={Icon} title={label} hint={hint} onClick={() => setUseCase(id)} />
                ))}
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="dash-onb-body">
              <h2>What is your primary focus</h2>
              <p className="dash-onb-sub">We will bring the right tools forward. You&apos;ll still have access to everything</p>
              <div className="dash-onb-grid">
                {FOCUS_OPTIONS.map(({ id, label, hint, Icon }) => (
                  <Choice key={id} selected={focus === id} Icon={Icon} title={label} hint={hint} onClick={() => selectFocus(id)} />
                ))}
              </div>
              {focusExtra && (
                <div className="dash-onb-panel">
                  <p className="dash-onb-label">{focusExtra.question} <span>Optional</span></p>
                  {focusExtra.hint && <p className="dash-onb-hint">{focusExtra.hint}</p>}
                  <div className="dash-onb-chips">
                    {focusExtra.options.map((option) => (
                      <button key={option} type="button" className={`dash-onb-chip ${focusExtras.includes(option) ? 'is-on' : ''}`} onClick={() => toggleExtra(option)}>
                        {focusExtras.includes(option) && <Check size={12} />}
                        {option}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {step === 4 && (
            <div className="dash-onb-body">
              <h2>Bring Your Own Models (Optional)</h2>
              <p className="dash-onb-sub">Bring your own keys or run local models and connect your AI models. You can skip this and set later in settings</p>
              <p className="dash-onb-section">Cloud Providers</p>
              {CLOUD_PROVIDERS.map((item) => (
                <ProviderRow
                  key={item.id}
                  item={item}
                  state={providers[item.id]}
                  onToggle={() => patchProvider(item.id, { open: !providers[item.id].open })}
                  onChange={(patch) => patchProvider(item.id, patch)}
                  onTest={() => probe(item.id, {
                    provider: item.id,
                    apiKey: providers[item.id].apiKey,
                    endpoint: providers[item.id].endpoint,
                    action: 'test',
                  })}
                  onAdd={() => addCustomModel(item.id, item.name)}
                />
              ))}
              <p className="dash-onb-section">Local Models</p>
              {LOCAL_PROVIDERS.map((item) => (
                <LocalRow
                  key={item.id}
                  item={item}
                  state={providers[item.id]}
                  onToggle={() => patchProvider(item.id, { open: !providers[item.id].open })}
                  onChange={(patch) => patchProvider(item.id, patch)}
                  onDetect={() => probe(item.id, { provider: item.id, endpoint: providers[item.id].endpoint, action: 'detect' })}
                  onTunnel={() => probe(item.id, { provider: 'tunnel', endpoint: providers[item.id].tunnel, action: 'tunnel' })}
                  onAdd={() => addCustomModel(item.id, item.name, true)}
                />
              ))}
            </div>
          )}

          {error && <p className="dash-onb-error" role="alert">{error}</p>}

          <div className="dash-onb-actions">
            <span>About 2 minutes. Built around you.</span>
            <div>
              <button type="button" className="btn-workspace btn-secondary" onClick={step === 4 ? () => { setError(''); setPhase('welcome'); } : goBack} disabled={saving}>
                {step === 4 ? 'Cancel' : 'Back'}
              </button>
              {step < 4 ? (
                <button type="button" className="btn-workspace btn-primary" onClick={goNext} disabled={!stepValid}>
                  Next
                </button>
              ) : (
                <button type="button" className="btn-workspace btn-primary" onClick={finish} disabled={saving}>
                  {saving && <Loader2 size={14} className="dash-onb-spin" />}
                  {saving ? 'Creating workspace…' : 'Create Workspace'}
                </button>
              )}
            </div>
          </div>
        </section>
        </div>
      )}
      </div>
    </div>
  );
}

function Choice({ selected, Icon, title, hint, onClick }) {
  return (
    <button type="button" className={`dash-onb-choice ${selected ? 'is-selected' : ''}`} onClick={onClick} aria-pressed={selected}>
      <span className="dash-onb-choice-icon"><Icon size={16} /></span>
      <span className="dash-onb-choice-copy">
        <strong>{title}</strong>
        <span>{hint}</span>
      </span>
      <span className={`dash-onb-radio ${selected ? 'is-on' : ''}`} aria-hidden="true" />
    </button>
  );
}

function ProviderRow({ item, state, onToggle, onChange, onTest, onAdd }) {
  const Icon = item.Icon;
  return (
    <div className={`dash-onb-provider ${state.open ? 'is-open' : ''}`}>
      <button type="button" className="dash-onb-provider-head" onClick={onToggle} aria-expanded={state.open}>
        <span className="dash-onb-provider-icon" style={{ color: item.tint }}>
          {item.logo ? <Image src={item.logo} alt="" aria-hidden="true" width={20} height={20} /> : <Icon size={16} />}
        </span>
        <span className="dash-onb-provider-copy">
          <strong>{item.name}</strong>
          <span>{item.hint}</span>
        </span>
        <span className={`dash-onb-status ${state.status === 'connected' ? 'is-on' : ''}`}>
          {state.status === 'connected' ? 'Connected' : 'Not Connected'}
        </span>
        <ChevronDown size={16} className={state.open ? 'is-open' : ''} />
      </button>
      {state.open && (
        <div className="dash-onb-provider-body">
          {item.id !== 'custom' && (
            <>
              <label className="dash-onb-label">{item.name} API KEY</label>
              <div className="dash-onb-key-row">
                <input
                  className="dash-onb-input"
                  type={state.showKey ? 'text' : 'password'}
                  value={state.apiKey}
                  placeholder="Enter or paste API keys"
                  autoComplete="off"
                  onChange={(e) => onChange({ apiKey: e.target.value, status: 'idle', notice: '' })}
                />
                <button type="button" className="dash-onb-icon-btn" aria-label={state.showKey ? 'Hide API key' : 'Show API key'} onClick={() => onChange({ showKey: !state.showKey })}>
                  {state.showKey ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
                <button type="button" className="btn-workspace btn-primary shrink-0" onClick={onTest} disabled={Boolean(state.busy)}>
                  {state.busy === 'test' && <Loader2 size={14} className="dash-onb-spin" />}
                  Test and Fetch models
                </button>
              </div>
            </>
          )}
          {item.id === 'custom' && (
            <>
              <label className="dash-onb-label">Base URL</label>
              <input className="dash-onb-input" value={state.endpoint} placeholder="https://api.yourhost.com/v1" onChange={(e) => onChange({ endpoint: e.target.value, status: 'idle', notice: '' })} />
              <label className="dash-onb-label">API Key</label>
              <div className="dash-onb-key-row">
                <input
                  className="dash-onb-input"
                  type={state.showKey ? 'text' : 'password'}
                  value={state.apiKey}
                  placeholder="Enter or paste API keys"
                  autoComplete="off"
                  onChange={(e) => onChange({ apiKey: e.target.value })}
                />
                <button type="button" className="dash-onb-icon-btn" aria-label={state.showKey ? 'Hide API key' : 'Show API key'} onClick={() => onChange({ showKey: !state.showKey })}>
                  {state.showKey ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
                <button type="button" className="btn-workspace btn-primary shrink-0" onClick={onTest} disabled={Boolean(state.busy)}>
                  {state.busy === 'test' && <Loader2 size={14} className="dash-onb-spin" />}
                  Test and Fetch models
                </button>
              </div>
            </>
          )}
          {state.notice && <p className="dash-onb-ok">{state.notice}</p>}
          {state.fetchedModels.length > 0 && (
            <div className="dash-onb-chips">
              {state.fetchedModels.slice(0, 6).map((model) => (
                <span key={model} className="dash-onb-chip is-static">{model}</span>
              ))}
            </div>
          )}
          <label className="dash-onb-label">Custom Model IDs</label>
          <div className="dash-onb-key-row">
            <input className="dash-onb-input" value={state.customDraft} placeholder="Add model ID" onChange={(e) => onChange({ customDraft: e.target.value, error: '' })} />
            <button type="button" className="btn-workspace btn-secondary shrink-0" onClick={onAdd}>Add</button>
          </div>
          {state.customModels.length > 0 && (
            <div className="dash-onb-chips">
              {state.customModels.map((model) => (
                <span key={model} className="dash-onb-chip is-static">{model}</span>
              ))}
            </div>
          )}
          {state.error && <p className="dash-onb-error">{state.error}</p>}
        </div>
      )}
    </div>
  );
}

function LocalRow({ item, state, onToggle, onChange, onDetect, onTunnel, onAdd }) {
  const Icon = item.Icon;
  const isLocalHost = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])/i.test(state.endpoint || '');
  return (
    <div className={`dash-onb-provider ${state.open ? 'is-open' : ''}`}>
      <button type="button" className="dash-onb-provider-head" onClick={onToggle} aria-expanded={state.open}>
        <span className="dash-onb-provider-icon"><Icon size={16} /></span>
        <span className="dash-onb-provider-copy">
          <strong>{item.name}</strong>
          <span>{item.hint}</span>
        </span>
        <span className={`dash-onb-status ${state.status === 'connected' ? 'is-on' : ''}`}>
          {state.status === 'connected' ? 'Connected' : 'Not Connected'}
        </span>
        <ChevronDown size={16} className={state.open ? 'is-open' : ''} />
      </button>
      {state.open && (
        <div className="dash-onb-provider-body">
          <label className="dash-onb-label">Endpoint URL</label>
          <div className="dash-onb-key-row">
            <input className="dash-onb-input" value={state.endpoint} onChange={(e) => onChange({ endpoint: e.target.value, status: 'idle', notice: '' })} />
            <button type="button" className="btn-workspace btn-primary shrink-0" onClick={onDetect} disabled={Boolean(state.busy)}>
              {state.busy === 'detect' && <Loader2 size={14} className="dash-onb-spin" />}
              Detect Models
            </button>
          </div>
          {state.notice && <p className="dash-onb-ok">{state.notice}</p>}
          {state.fetchedModels.length > 0 && (
            <>
              <p className="dash-onb-hint">Detected models:</p>
              <div className="dash-onb-chips">
                {state.fetchedModels.slice(0, 6).map((model) => (
                  <span key={model} className="dash-onb-chip is-static">{model}</span>
                ))}
              </div>
            </>
          )}
          <label className="dash-onb-label">Custom Model IDs</label>
          <div className="dash-onb-key-row">
            <input className="dash-onb-input" value={state.customDraft} placeholder="Add model ID" onChange={(e) => onChange({ customDraft: e.target.value, error: '' })} />
            <button type="button" className="btn-workspace btn-secondary shrink-0" onClick={onAdd}>Add</button>
          </div>
          <label className="dash-onb-label">Tunnel URL for background agents (optional)</label>
          <div className="dash-onb-key-row">
            <input className="dash-onb-input" value={state.tunnel} placeholder="https://your-tunnel.example" onChange={(e) => onChange({ tunnel: e.target.value, tunnelOk: false })} />
            <button type="button" className="btn-workspace btn-secondary shrink-0" onClick={onTunnel} disabled={Boolean(state.busy)}>
              {state.busy === 'tunnel' && <Loader2 size={14} className="dash-onb-spin" />}
              Test Tunnel
            </button>
          </div>
          {state.tunnelOk ? (
            <p className="dash-onb-ok">Agents can use your local models with this tab closed. Keep the tunnel running.</p>
          ) : isLocalHost ? (
            <p className="dash-onb-warn">Agent can&apos;t reach localhost once your tab is closed. Keep the tunnel running or use a cloud key for agents.</p>
          ) : null}
          {state.error && <p className="dash-onb-error">{state.error}</p>}
        </div>
      )}
    </div>
  );
}
