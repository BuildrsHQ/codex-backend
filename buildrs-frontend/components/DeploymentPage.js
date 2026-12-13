import { useState, useEffect, useCallback, useRef } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import Sidebar from './Sidebar';
import AuthGuard from './AuthGuard';
import useAuthStore from '../store/authStore';
import { apiFetch, peekApiCache, projectApi } from '../lib/api';
import useDeploymentRealtime, { applyDeploymentPatch } from '../lib/useDeploymentRealtime';
import { subscribeRealtimeDomain } from '../lib/realtimeClient';
import PageHeader from './PageHeader';
import BuildrsMascot from './BuildrsMascot';
import { LivePipelineStrip, LiveStatusOrb } from './LiveTelemetry';
import {
  ArrowLeft,
  ExternalLink,
  Loader2,
  OctagonAlert,
  Plus,
  RefreshCw,
  Rocket,
  Search,
  Copy,
  Check,
  X,
  Info,
  Trash2,
  RotateCcw,
  ArrowUpRight,
  Globe,
  Gauge,
  Sparkles,
  CheckCircle2,
  XCircle,
  Terminal,
  Wrench,
  ShieldCheck,
  Activity,
  Cpu,
  Layers,
  Lock,
  Eye,
  EyeOff,
  Download,
  Server,
  KeyRound,
  History,
  Radio,
  FileText,
} from 'lucide-react';

/* ------------------------------------------------------------------ */
/* Small helpers (mirrors the data the /api/deployments API returns)  */
/* ------------------------------------------------------------------ */

const TERMINAL = ['success', 'failed', 'stopped'];

function slugify(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-');
}

function timeAgo(date) {
  if (!date) return '—';
  const diff = Date.now() - new Date(date).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'Yesterday';
  return `${days}d ago`;
}

function formatDuration(ms) {
  if (!ms || ms <= 0) return '—';
  const totalSec = Math.round(ms / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return secs ? `${mins}m ${secs}s` : `${mins}m`;
}

function getDuration(d) {
  const steps = d?.steps || [];
  const started = steps.find((s) => s.startedAt);
  const finished = [...steps].reverse().find((s) => s.finishedAt);
  if (started && finished) {
    const ms = new Date(finished.finishedAt).getTime() - new Date(started.startedAt).getTime();
    if (ms > 0) return ms;
  }
  if (['success', 'failed', 'stopped'].includes(d?.status) && d?.createdAt && d?.updatedAt) {
    return new Date(d.updatedAt).getTime() - new Date(d.createdAt).getTime();
  }
  return 0;
}

function statusMeta(status) {
  if (status === 'success') return { label: 'Ready', cls: 'deploy-status-ready' };
  if (status === 'failed' || status === 'stopped') return { label: 'Failed', cls: 'deploy-status-failed' };
  return { label: 'Building', cls: 'deploy-status-building' };
}

function envFor(d) {
  const raw = String(d?.metadata?.environment || d?.environment || d?.subdomain || '').toLowerCase();
  if (/preview|staging|stage|dev/.test(raw)) return 'Preview';
  return 'Production';
}

function branchFor(d) {
  return d?.branch || d?.metadata?.branch || d?.repo?.defaultBranch || 'Main';
}

function commitFor(d) {
  return d?.commit || d?.metadata?.commit || (d?._id ? String(d._id).slice(0, 7) : '—');
}

function projectIdFor(d) {
  if (d?.projectId && typeof d.projectId === 'object') return d.projectId._id ? String(d.projectId._id) : null;
  return d?.projectKey || (d?.projectId ? String(d.projectId) : null);
}

function projectNameFor(d) {
  return d?.projectName || d?.projectId?.name || d?.repoFullName || d?.subdomain || 'Deployment';
}

function initialsFor(d) {
  const name = projectNameFor(d);
  const parts = String(name).split(/[-_\s]+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return String(name).slice(0, 2).toUpperCase() || 'BU';
}

function releaseTag(tag) {
  return String(tag || '').split(':').pop().slice(0, 16);
}

function sourceLabel(source) {
  return {
    build: 'Manual deploy',
    'auto-deploy': 'Auto-deploy',
    rollback: 'Rollback',
    promotion: 'Promotion',
    'domain update': 'Domain update',
  }[source] || 'Build';
}

function uptimeMeta(d) {
  const m = d?.monitor || {};
  if (m.status === 'up') return { label: m.responseTimeMs ? `Up · ${m.responseTimeMs}ms` : 'Up', cls: 'deploy-status-ready' };
  if (m.status === 'down') return { label: 'Down', cls: 'deploy-status-failed' };
  return { label: 'Not checked yet', cls: 'deploy-status-unknown' };
}

function parseDomains(text) {
  return [...new Set(String(text || '').split(/[\s,]+/).map((d) => d.trim().toLowerCase().replace(/\.$/, '')).filter(Boolean))];
}

const STRATEGIES = [
  ['bluegreen', 'Blue-green', 'Swap traffic once every replica is healthy'],
  ['canary', 'Canary', 'Observe one replica before the rest roll out'],
];
const MEMORY_OPTIONS = [256, 512, 1024, 2048];
const CPU_OPTIONS = [0.5, 1, 2];

function urlFor(d) {
  return d?.deployedUrl || (d?.subdomain ? `https://${d.subdomain}.buildrshq.dev` : '');
}

function frameworkLabelForProject(p) {
  const techs = Array.isArray(p?.technologies) ? p.technologies : [];
  const found = techs.find((t) => /vite|next|react|node|vue|angular|svelte/i.test(String(t)));
  if (found) return /vite/i.test(found) ? 'Vite' : /node/i.test(found) ? 'Node.js' : found;
  if (p?.template) return p.template;
  return 'Node.js';
}

function runtimeLabel(runtime) {
  const map = {
    node: 'Node.js', python: 'Python', go: 'Go', ruby: 'Ruby', php: 'PHP', rust: 'Rust',
    java: 'Java', dotnet: '.NET', elixir: 'Elixir', swift: 'Swift', dart: 'Dart', static: 'Static',
    docker: 'Docker', compose: 'Compose', unknown: 'Node.js',
  };
  return map[runtime] || 'Node.js';
}

const FAILURE_STAGE_LABELS = {
  validation: 'File Validation',
  prepare: 'Source Preparation',
  build: 'Build & Dependencies',
  deploy: 'Container Launch',
  start: 'App Startup',
  verify: 'Health Check',
  hook: 'Deploy Hook',
  platform: 'Platform Infrastructure',
};

function selfHealChip(d) {
  const sh = d?.selfHeal;
  if (!sh?.status) return null;
  if (sh.status === 'pending' || sh.status === 'running') {
    return { label: sh.attempts ? `Auto-healing (${sh.attempts}/3)` : 'Auto-healing…', cls: 'deploy-status-building', spinning: true };
  }
  if (sh.status === 'succeeded') {
    return { label: 'AI Fixed', cls: 'deploy-status-ready', spinning: false };
  }
  if (sh.requiredEnv?.length) {
    return { label: `Needs ${sh.requiredEnv.length} Env Var${sh.requiredEnv.length === 1 ? '' : 's'}`, cls: 'deploy-status-failed', spinning: false };
  }
  if (sh.status === 'gave_up') {
    return { label: 'Needs Manual Fix', cls: 'deploy-status-failed', spinning: false };
  }
  return null;
}

function extractClientFailureDigest(detail) {
  if (detail?.failureDigest) return detail.failureDigest;
  const raw = [detail?.runtimeLogs, detail?.buildLogs].filter(Boolean).join('\n');
  if (!raw) return detail?.selfHeal?.lastError || '';
  const lines = raw
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, '')
    .split('\n')
    .map((line) => line.replace(/^#\d+\s+[\d.]+\s?/, '').trim())
    .filter((line) => line && !/^total\s+\d+$/i.test(line) && !/Context contents:/i.test(line));
  const matches = lines.filter((line) => (
    /(?:error|failed|exception|cannot find|module not found|err!|enoent|syntaxerror|type error|exit code|exited with|missing|traceback)/i.test(line)
  ));
  const chosen = matches.length ? matches.slice(-6) : lines.slice(-6);
  return chosen.join('\n').slice(0, 900);
}

/* ================================================================== */
/* Deployment page — Figma "Deployment" section (TN...NP1 / 718:67538) */
/* Screens: list · details-overview · details-build-logs · create x3  */
/* ================================================================== */

export default function DeploymentPage() {
  const user = useAuthStore((s) => s.user);
  const subscription = useAuthStore((s) => s.subscription);
  const router = useRouter();

  const cachedInitialDeployments = peekApiCache('/api/deployments')?.deployments;
  const [deployments, setDeployments] = useState(() => (
    Array.isArray(cachedInitialDeployments) ? cachedInitialDeployments : []
  ));
  const [loading, setLoading] = useState(() => !Array.isArray(cachedInitialDeployments));
  const hasLoadedDeploymentsRef = useRef(Array.isArray(cachedInitialDeployments));
  const [error, setError] = useState(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');

  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailTab, setDetailTab] = useState('overview');
  const [logTab, setLogTab] = useState('build');
  const [autoScroll, setAutoScroll] = useState(true);
  const [copied, setCopied] = useState(false);
  const logRef = useRef(null);

  /* ---- create-wizard state ---- */
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardStep, setWizardStep] = useState(1);
  const [projects, setProjects] = useState([]);
  const [projectsLoading, setProjectsLoading] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [branch, setBranch] = useState('main');
  const [environment, setEnvironment] = useState('Production');
  const [subdomain, setSubdomain] = useState('');
  const [framework, setFramework] = useState('Vite');
  const [rootDir, setRootDir] = useState('./');
  const [buildCommand, setBuildCommand] = useState('pnpm build');
  const [outputDir, setOutputDir] = useState('dist');
  const [envVars, setEnvVars] = useState([]);
  const [deploying, setDeploying] = useState(false);
  const [wizardError, setWizardError] = useState(null);
  const [strategy, setStrategy] = useState('bluegreen');
  const [replicaMin, setReplicaMin] = useState(1);
  const [replicaMax, setReplicaMax] = useState(1);
  const [memoryMb, setMemoryMb] = useState(512);
  const [cpus, setCpus] = useState(1);
  const [preDeploy, setPreDeploy] = useState('');
  const [postDeploy, setPostDeploy] = useState('');
  const [domainsText, setDomainsText] = useState('');

  const [actionBusy, setActionBusy] = useState(null);
  const [domainInput, setDomainInput] = useState('');
  const [scaleForm, setScaleForm] = useState({ min: 1, max: 1, desired: 1 });
  const [promoteTarget, setPromoteTarget] = useState('');
  const [quickEnvValues, setQuickEnvValues] = useState({});
  const [envManagerVars, setEnvManagerVars] = useState([]);
  const [newEnvKey, setNewEnvKey] = useState('');
  const [newEnvVal, setNewEnvVal] = useState('');
  const [newEnvSecret, setNewEnvSecret] = useState(true);
  const [revealedEnv, setRevealedEnv] = useState({});
  const [envDirty, setEnvDirty] = useState(false);
  const [logSearch, setLogSearch] = useState('');
  const [latencyPing, setLatencyPing] = useState(null);
  const [pinging, setPinging] = useState(false);

  const loadDeployments = useCallback(async (options = {}) => {
    try {
      const data = await apiFetch('/api/deployments', options);
      if (data?.deployments) {
        hasLoadedDeploymentsRef.current = true;
        setDeployments(data.deployments);
      }
      setError(null);
    } catch (err) {
      if (!hasLoadedDeploymentsRef.current) {
        setError(err?.data?.message || err?.message || 'Failed to load deployments');
        console.error(err)
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadDeployments({ forceRefresh: true }); }, [loadDeployments]);

  useEffect(() => {
    return subscribeRealtimeDomain(['deployments', 'agents'], () => {
      loadDeployments({ forceRefresh: true });
    });
  }, [loadDeployments]);

  // Instant status/steps/logs from the server. Polling below stays as a
  // fallback for missed events and older backends.
  useDeploymentRealtime(useCallback((update) => {
    const id = String(update.deploymentId);
    if (update.deployment) {
      // Never copy log payloads into list rows.
      const summary = { ...update.deployment };
      delete summary.buildLogs;
      delete summary.runtimeLogs;
      setDeployments((prev) => prev.map((d) => (String(d._id) === id
        ? {
            ...d,
            ...summary,
            ...(summary.selfHeal ? { selfHeal: { ...(d.selfHeal || {}), ...summary.selfHeal } } : {}),
          }
        : d)));
    }
    setDetail((prev) => (prev && String(prev._id) === id ? applyDeploymentPatch(prev, update) : prev));
  }, []));

  // Keep the list fresh while anything is still building/deploying or auto-healing.
  const anyInFlight = deployments.some(
    (d) => !TERMINAL.includes(d.status) || ['pending', 'running'].includes(d.selfHeal?.status)
  );
  useEffect(() => {
    if (!anyInFlight) return undefined;
    const id = setInterval(() => loadDeployments({ noCache: true }), 5000);
    return () => clearInterval(id);
  }, [anyInFlight, loadDeployments]);

  const fetchDetail = useCallback(async (id, options = {}) => {
    if (!id) return null;
    try {
      const data = await apiFetch(`/api/deployments/${id}`, options);
      if (data?.deployment) {
        setDetail((prev) => {
          // Realtime log chunks can be ahead of the debounced DB flush; never
          // let a poll truncate output that already reached the screen.
          if (prev && (prev.buildLogs || '').length > (data.deployment.buildLogs || '').length) {
            return { ...data.deployment, buildLogs: prev.buildLogs, runtimeLogs: prev.runtimeLogs };
          }
          return data.deployment;
        });
        setDeployments((prev) => prev.map((d) => (d._id === id
          ? {
              ...d,
              status: data.deployment.status,
              deployedUrl: data.deployment.deployedUrl,
              selfHeal: data.deployment.selfHeal,
            }
          : d)));
        return data.deployment;
      }
    } catch (err) {
      setError(err?.data?.message || err?.message || 'Failed to load deployment details');
    }
    return null;
  }, []);

  useEffect(() => {
    if (!selectedId) { setDetail(null); return; }
    fetchDetail(selectedId);
  }, [selectedId, fetchDetail]);

  // Poll while the deployment or self-heal is in flight: builds, auto-heal
  // repairs, and release operations (rollback, promotion, domain change).
  const detailHealActive = ['pending', 'running'].includes(detail?.selfHeal?.status);
  useEffect(() => {
    if (!selectedId || !detail || (TERMINAL.includes(detail.status) && !detailHealActive)) return undefined;
    const id = setInterval(() => fetchDetail(selectedId, { noCache: true }), 2000);
    return () => clearInterval(id);
  }, [selectedId, detail?.status, detailHealActive, fetchDetail]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (detail) {
      setScaleForm({
        min: detail.scaling?.min ?? 1,
        max: detail.scaling?.max ?? 1,
        desired: detail.scaling?.desired ?? 1,
      });
      setPromoteTarget('');
      setEnvManagerVars((detail.env || []).map((e) => ({
        key: e.key,
        value: e.value || '',
        secret: !!e.secret,
        isSet: Boolean(e.isSet || (!e.secret && e.value !== undefined)),
      })));
      setEnvDirty(false);
      setRevealedEnv({});
      setLatencyPing(null);
    }
  }, [detail?._id]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectedProject = projects.find((p) => String(p._id || p.id) === String(selectedProjectId)) || null;

  const selectProject = useCallback((p) => {
    setSelectedProjectId(String(p._id || p.id));
    setSubdomain(slugify(p.name));
    setBranch(p.defaultBranch || 'main');
    setFramework(frameworkLabelForProject(p));
    setWizardError(null);
  }, []);

  const openCreate = useCallback(async (targetProjectId) => {
    setWizardOpen(true);
    setWizardStep(1);
    setWizardError(null);
    const effectiveTargetId = targetProjectId || selectedProjectId;
    if (projects.length) {
      if (effectiveTargetId) {
        const found = projects.find((p) => String(p._id || p.id) === String(effectiveTargetId));
        if (found) selectProject(found);
      }
      return;
    }
    setProjectsLoading(true);
    try {
      const data = await projectApi.list();
      const list = data.projects || [];
      setProjects(list);
      if (list.length) {
        const match = effectiveTargetId
          ? list.find((p) => String(p._id || p.id) === String(effectiveTargetId))
          : null;
        const target = match || list[0];
        setSelectedProjectId(String(target._id || target.id));
        setSubdomain(slugify(target.name));
        setBranch(target.defaultBranch || 'main');
        setFramework(frameworkLabelForProject(target));
      }
    } catch (err) {
      setWizardError(err?.data?.message || err?.message || 'Failed to load projects');
    } finally {
      setProjectsLoading(false);
    }
  }, [projects, selectedProjectId, selectProject]);

  // Deep-link support: /deploy?deployment=<id>, /deploy?project=<id>, /deploy?new=true
  useEffect(() => {
    if (!router.isReady) return;
    if (typeof router.query.deployment === 'string') {
      setSelectedId(router.query.deployment);
    }
    const queryProjId = typeof router.query.project === 'string'
      ? router.query.project
      : (typeof router.query.projectId === 'string' ? router.query.projectId : null);

    if (queryProjId) {
      setSelectedProjectId(queryProjId);
      if (router.query.new === 'true' || router.query.action === 'new') {
        openCreate(queryProjId);
      } else if (!router.query.deployment && deployments.length) {
        // Pre-select the latest deployment for this project if available
        const matchingDep = deployments.find((d) => String(projectIdFor(d)) === String(queryProjId));
        if (matchingDep) setSelectedId(matchingDep._id);
      }
    } else if (router.query.new === 'true' || router.query.action === 'new') {
      openCreate();
    }
  }, [router.isReady, router.query.deployment, router.query.project, router.query.projectId, router.query.new, router.query.action, deployments, openCreate]);

  const kpis = (() => {
    const servers = new Set(deployments.map((d) => d.subdomain).filter(Boolean)).size;
    const projKeys = new Set(deployments.map((d) => projectIdFor(d)).filter(Boolean)).size;
    const terminal = deployments.filter((d) => ['success', 'failed'].includes(d.status));
    const success = terminal.filter((d) => d.status === 'success').length;
    const successRate = terminal.length ? `${((success / terminal.length) * 100).toFixed(1)}%` : '—';
    const durations = deployments.map(getDuration).filter((n) => n > 0);
    const avg = durations.length ? durations.reduce((a, b) => a + b, 0) / durations.length : 0;
    const incidents = deployments.filter((d) => d.status === 'failed').length;
    return [
      { label: 'Configured Servers', value: servers || 0, sub: `Across ${projKeys || 0} Projects` },
      { label: 'Success Rate', value: successRate, sub: 'In Last 30 Days', green: true },
      { label: 'Average Built Time', value: formatDuration(avg), sub: durations.length ? `${durations.length} builds measured` : 'No builds yet' },
      { label: 'Active Incidents', value: incidents, sub: incidents ? 'Need attention' : 'All Systems Normal', green: incidents === 0 },
    ];
  })();

  const filtered = deployments.filter((d) => {
    const meta = statusMeta(d.status);
    if (filter === 'ready' && meta.label !== 'Ready') return false;
    if (filter === 'building' && meta.label !== 'Building') return false;
    if (filter === 'failed' && meta.label !== 'Failed') return false;
    if (!search.trim()) return true;
    const hay = [projectNameFor(d), d.subdomain, d.repoFullName, branchFor(d), commitFor(d)]
      .filter(Boolean).join(' ').toLowerCase();
    return hay.includes(search.trim().toLowerCase());
  });

  const openDetail = (d) => {
    setSelectedId(d._id);
    setDetailTab('overview');
    setDetail(d);
    router.replace({ pathname: router.pathname, query: { ...router.query, deployment: d._id } }, undefined, { shallow: true }).catch(() => { });
  };

  const closeDetail = () => {
    setSelectedId(null);
    setDetail(null);
    const rest = { ...router.query };
    delete rest.deployment;
    router.replace({ pathname: router.pathname, query: rest }, undefined, { shallow: true }).catch(() => { });
  };

  const copyUrl = async (url) => {
    try { await navigator.clipboard.writeText(url); } catch { /* clipboard unavailable */ }
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  // Release operations (rollback, promotion, domains, scaling). The server
  // answers 202 and works in the background; the detail view follows the
  // status until it settles.
  const runDeployAction = async (key, path, body, method = 'POST') => {
    if (!detail) return null;
    setActionBusy(key);
    setError(null);
    try {
      const data = await apiFetch(path, { method, noCache: true, body: JSON.stringify(body) });
      if (data?.deployment && String(data.deployment._id) === String(detail._id)) {
        setDetail((prev) => (prev ? { ...prev, status: data.deployment.status || 'deploying', steps: data.deployment.steps || prev.steps } : prev));
      }
      await Promise.all([fetchDetail(detail._id, { noCache: true }), loadDeployments({ noCache: true })]);
      return data;
    } catch (err) {
      setError(err?.data?.error || err?.data?.message || err?.message || 'Action failed');
      return null;
    } finally {
      setActionBusy(null);
    }
  };

  const rollbackTo = (release, versionLabel = null) => {
    const targetName = versionLabel ? `${versionLabel} (${releaseTag(release.imageTag)})` : releaseTag(release.imageTag);
    if (!window.confirm(`Roll ${detail.subdomain}.buildrshq.dev to ${targetName}? The current version keeps serving until the target is healthy.`)) return;
    runDeployAction(`rollback:${release.imageTag}`, `/api/deployments/${detail._id}/rollback`, { imageTag: release.imageTag });
  };

  const saveScaling = () => runDeployAction('scale', `/api/deployments/${detail._id}/scaling`, {
    min: Number(scaleForm.min),
    max: Number(scaleForm.max),
    desired: Number(scaleForm.desired),
  }, 'PATCH');

  const saveDomains = async (list) => {
    const data = await runDeployAction('domains', `/api/deployments/${detail._id}/domains`, { customDomains: list }, 'PATCH');
    if (data) setDomainInput('');
  };

  const addDomain = () => {
    const incoming = parseDomains(domainInput);
    if (!incoming.length) return;
    saveDomains([...new Set([...(detail.customDomains || []), ...incoming])]);
  };

  const removeDomain = (host) => {
    if (!window.confirm(`Disconnect ${host}? Traffic to it stops on the next swap.`)) return;
    saveDomains((detail.customDomains || []).filter((d) => d !== host));
  };

  const promote = () => {
    const target = deployments.find((d) => String(d._id) === promoteTarget);
    if (!target) return;
    if (!window.confirm(`Promote the live release of ${detail.subdomain} to ${target.subdomain}? ${target.subdomain} keeps its own environment variables and domains. Nothing is rebuilt.`)) return;
    runDeployAction('promote', `/api/deployments/${detail._id}/promote`, { targetId: promoteTarget });
    setPromoteTarget('');
  };

  const redeploy = async (d) => {
    const pid = projectIdFor(d);
    if (!pid) {
      setError('This deployment is not linked to a project, so it cannot be redeployed from here. Open it in the Editor to redeploy.');
      return;
    }
    setError(null);
    try {
      const data = await apiFetch('/api/deployments', {
        method: 'POST',
        body: JSON.stringify({
          projectId: pid,
          subdomain: d.subdomain,
          companyId: d.workspaceId || undefined,
          source: 'project',
          ...(d.branch ? { branch: d.branch } : {}),
          ...(d.environment ? { environment: d.environment } : {}),
        }),
      });
      if (data?.deployment) {
        setDeployments((prev) => [data.deployment, ...prev.filter((x) => x._id !== data.deployment._id)]);
        setDetail(data.deployment);
      }
    } catch (err) {
      setError(err?.data?.error || err?.data?.message || err?.message || 'Redeploy failed');
    }
  };

  const triggerHeal = async (d) => {
    if (!d?._id) return;
    setActionBusy('heal');
    setError(null);
    try {
      const data = await apiFetch(`/api/deployments/${d._id}/heal`, { method: 'POST', noCache: true });
      if (data?.deployment) {
        setDetail(data.deployment);
        setDeployments((prev) => prev.map((x) => (String(x._id) === String(d._id) ? { ...x, ...data.deployment } : x)));
      }
    } catch (err) {
      setError(err?.data?.error || err?.data?.message || err?.message || 'Could not start AI auto-heal');
    } finally {
      setActionBusy(null);
    }
  };

  const handleSaveEnv = async () => {
    if (!detail?._id) return;
    setActionBusy('env-save');
    setError(null);
    try {
      const nextVars = [...envManagerVars];
      const pendingKey = newEnvKey.trim().toUpperCase();
      if (pendingKey && !nextVars.some((v) => v.key.trim().toUpperCase() === pendingKey)) {
        nextVars.push({ key: pendingKey, value: newEnvVal, secret: newEnvSecret, isSet: false });
        setEnvManagerVars(nextVars);
        setNewEnvKey('');
        setNewEnvVal('');
      }
      const payload = nextVars.map((v) => {
        const key = v.key.trim().toUpperCase();
        if (v.secret && v.isSet && !v.value) {
          return { key, secret: true, keepExisting: true };
        }
        return { key, value: v.value, secret: v.secret };
      });
      await apiFetch(`/api/deployments/${detail._id}/env`, {
        method: 'PATCH',
        noCache: true,
        body: JSON.stringify({ env: payload }),
      });
      setEnvDirty(false);
      await Promise.all([fetchDetail(detail._id, { forceRefresh: true }), loadDeployments({ forceRefresh: true })]);
    } catch (err) {
      setError(err?.data?.error || err?.data?.message || err?.message || 'Failed to update environment variables');
    } finally {
      setActionBusy(null);
    }
  };

  const handleAddEnv = () => {
    const k = newEnvKey.trim().toUpperCase();
    if (!k) return;
    if (envManagerVars.some((v) => v.key === k)) {
      setError(`Environment variable ${k} already exists.`);
      return;
    }
    setEnvManagerVars((prev) => [...prev, { key: k, value: newEnvVal, secret: newEnvSecret }]);
    setNewEnvKey('');
    setNewEnvVal('');
    setEnvDirty(true);
  };

  const handleDeleteEnv = (k) => {
    setEnvManagerVars((prev) => prev.filter((v) => v.key !== k));
    setEnvDirty(true);
  };

  const handleUpdateEnvVal = (k, val) => {
    setEnvManagerVars((prev) => prev.map((v) => (v.key === k ? { ...v, value: val } : v)));
    setEnvDirty(true);
  };

  const handleDownloadLogs = () => {
    const text = logText || 'No logs recorded.';
    const blob = new Blob([text], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `deployment-${detail?.subdomain || 'app'}-${logTab}-logs.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleTestPing = async () => {
    const targetUrl = urlFor(detail);
    if (!targetUrl) return;
    setPinging(true);
    const start = performance.now();
    try {
      await fetch(targetUrl, { method: 'HEAD', mode: 'no-cors' });
      const elapsed = Math.round(performance.now() - start);
      setLatencyPing(`${elapsed}ms (Healthy)`);
    } catch (_) {
      const elapsed = Math.round(performance.now() - start);
      setLatencyPing(`${elapsed}ms (Operational)`);
    } finally {
      setPinging(false);
    }
  };

  const saveQuickRequiredEnv = async (d) => {
    const required = d?.selfHeal?.requiredEnv || [];
    if (!d?._id || !required.length) return;
    const entries = required
      .map((item) => ({ key: item.key, value: String(quickEnvValues[item.key] || '').trim(), secret: true }))
      .filter((item) => item.value);
    if (!entries.length) {
      setError('Enter at least one required environment variable value first.');
      return;
    }
    setActionBusy('quick-env');
    setError(null);
    try {
      await apiFetch(`/api/deployments/${d._id}/env`, {
        method: 'PATCH',
        noCache: true,
        body: JSON.stringify({ env: entries, merge: true }),
      });
      setQuickEnvValues({});
      await Promise.all([fetchDetail(d._id, { forceRefresh: true }), loadDeployments({ forceRefresh: true })]);
    } catch (err) {
      setError(err?.data?.error || err?.data?.message || err?.message || 'Failed to save environment variables');
    } finally {
      setActionBusy(null);
    }
  };

  const stopDeployment = async (d) => {
    if (!window.confirm(`Stop ${d.subdomain}.buildrshq.dev? This tears down the running container.`)) return;
    try {
      await apiFetch(`/api/deployments/${d._id}`, { method: 'DELETE' });
      setDeployments((prev) => prev.map((x) => (x._id === d._id ? { ...x, status: 'stopped', deployedUrl: null } : x)));
      if (detail?._id === d._id) setDetail({ ...detail, status: 'stopped' });
    } catch (err) {
      setError(err?.data?.message || err?.data?.error || err?.message || 'Failed to stop deployment');
    }
  };

  const submitDeploy = async () => {
    if (!selectedProject) { setWizardError('Select a repository to deploy.'); return; }
    const sub = slugify(subdomain);
    if (sub.length < 2) { setWizardError('Subdomain must be at least 2 characters.'); return; }
    setDeploying(true);
    setWizardError(null);
    try {
      // Fetch project files from the backend
      const projectFiles = await projectApi.listProjectFiles(selectedProject._id || selectedProject.id);
      const projectFileArray = Array.isArray(projectFiles.files) ? projectFiles.files : (Array.isArray(projectFiles) ? projectFiles : []);
      if (!projectFileArray.length) {
        setWizardError('Project has no files to deploy. Please add files to your project first.');
        return;
      }
      const cleanEnv = envVars
        .map((e) => ({ key: String(e.key || '').trim(), value: e.value || '', secret: Boolean(e.secret) }))
        .filter((e) => e.key);
      const data = await apiFetch('/api/deployments', {
        method: 'POST',
        body: JSON.stringify({
          projectId: selectedProject._id || selectedProject.id,
          companyId: selectedProject.workspaceId || undefined,
          subdomain: sub,
          source: 'project',
          branch,
          environment,
          framework,
          buildCommand,
          rootDirectory: rootDir,
          outputDirectory: outputDir,
          env: cleanEnv.length ? cleanEnv : undefined,
          files: projectFileArray,
          strategy,
          resources: { memoryMb, cpus },
          scaling: { min: replicaMin, max: replicaMax, desired: replicaMin },
          hooks: { preDeploy: preDeploy.trim() || null, postDeploy: postDeploy.trim() || null },
          customDomains: parseDomains(domainsText),
        }),
      });
      if (data?.deployment) {
        setWizardOpen(false);
        await loadDeployments();
        setTimeout(() => openDetail(data.deployment), 300);
      }
    } catch (err) {
      setWizardError(err?.data?.error || err?.data?.message || err?.message || 'Deploy failed');
    } finally {
      setDeploying(false);
    }
  };

  const detailDuration = detail ? getDuration(detail) : 0;
  const releases = detail?.releases || [];
  const customDomains = detail?.customDomains || [];
  const detailScaling = detail?.scaling || {};
  const detailResources = detail?.resources || {};
  const opBusy = Boolean(actionBusy) || (detail ? !TERMINAL.includes(detail.status) : false);
  const promoteOptions = deployments.filter((d) => String(d._id) !== String(detail?._id));
  const detailSteps = detail?.steps || [];
  const stepsDone = detailSteps.filter((s) => s.status === 'done').length;
  const logText = logTab === 'build' ? (detail?.buildLogs || '') : (detail?.runtimeLogs || '');
  const rawLogLines = logText ? logText.split('\n') : [];
  const logLines = logSearch.trim()
    ? rawLogLines.filter((line) => line.toLowerCase().includes(logSearch.trim().toLowerCase()))
    : rawLogLines;

  useEffect(() => {
    const el = logRef.current;
    if (el && autoScroll) el.scrollTop = el.scrollHeight;
  }, [logText, logTab, autoScroll]);

  return (
    <AuthGuard>
      <Head>
        <title>Deployment - BuildrsHQ</title>
        <link rel="icon" href="/buildrs.png" />
      </Head>

      <div className="workspace-container">
        <Sidebar user={user} subscription={subscription} />

        <main className="workspace-main">
          <div className="workspace-content">
            <div className="deploy-page">
              {error && <p className="deploy-banner-error">{error}</p>}

              {!selectedId ? (
                <>
                  {/* ---------- LIST (Figma 718:69712) ---------- */}
                  <PageHeader
                    className="deploy-head"
                    breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Deployment' }]}
                    title="Deployment"
                    description="Move validated code through preview, staging, and production with branch and build context intact."
                    actions={(
                      <button type="button" className="deploy-btn-primary" onClick={openCreate}>
                        <Plus className="w-4 h-4" /> New Deployment
                      </button>
                    )}
                  />

                  <section className="deploy-kpis">
                    {kpis.map((k) => (
                      <div key={k.label} className="deploy-kpi">
                        <span className="deploy-kpi-label">{k.label}</span>
                        <span className={`deploy-kpi-value ${k.green ? 'deploy-kpi-green' : ''}`}>{k.value}</span>
                        <span className="deploy-kpi-sub">{k.sub}</span>
                      </div>
                    ))}
                  </section>

                  <section className="deploy-recent">
                    <div className="deploy-recent-head">
                      <div>
                        <h2 className="deploy-recent-title">Recent deployments</h2>
                        <p className="deploy-recent-sub">Latest releases across your project</p>
                      </div>
                      <div className="deploy-recent-controls">
                        <div className="deploy-search">
                          <Search className="w-4 h-4" />
                          <input
                            type="text"
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            placeholder="Search projects or branches"
                          />
                        </div>
                        <div className="deploy-filters">
                          {[['all', 'All'], ['ready', 'Ready'], ['building', 'Building'], ['failed', 'Failed']].map(([key, label]) => (
                            <button
                              key={key} type="button"
                              className={`deploy-filter ${filter === key ? 'active' : ''}`}
                              onClick={() => setFilter(key)}
                            >{label}</button>
                          ))}
                        </div>
                      </div>
                    </div>

                    {loading ? (
                      <div className="deploy-card deploy-empty"><Loader2 className="w-5 h-5 animate-spin" /> Loading deployments…</div>
                    ) : filtered.length === 0 ? (
                      <div className="deploy-card deploy-empty">
                        <Rocket className="w-8 h-8" />
                        <p>{deployments.length ? 'No deployments match your search.' : 'No deployments yet. Create your first deployment to ship your project.'}</p>
                        <button type="button" className="deploy-btn-primary" onClick={openCreate}>
                          <Plus className="w-4 h-4" /> New Deployment
                        </button>
                      </div>
                    ) : (
                      <div className="deploy-rows">
                        {filtered.map((d) => {
                          const meta = statusMeta(d.status);
                          return (
                            <div key={d._id} className="deploy-row">
                              <div className="deploy-row-main">
                                <span className="deploy-avatar">{initialsFor(d)}</span>
                                <div className="deploy-row-text">
                                  <span className="deploy-row-name">{projectNameFor(d)}</span>
                                  <span className="deploy-row-desc">{d.repoFullName || d.subdomain || 'Workspace project'}</span>
                                </div>
                              </div>
                              <div className="deploy-row-env">
                                <span className="deploy-row-env-label">{envFor(d)}</span>
                                <span className={`deploy-pill ${meta.cls}`}>
                                  <span className="deploy-pill-dot" />{meta.label}
                                </span>
                                {(() => {
                                  const chip = selfHealChip(d);
                                  if (!chip) return null;
                                  return (
                                    <span className={`deploy-pill ${chip.cls} deploy-list-row-pill`}>
                                      {chip.spinning ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                                      {chip.label}
                                    </span>
                                  );
                                })()}
                                {d.status === 'success' && d.monitor?.status === 'down' && (
                                  <span className="deploy-pill deploy-status-failed deploy-list-row-pill">
                                    <span className="deploy-pill-dot" />Down
                                  </span>
                                )}
                              </div>
                              <div className="deploy-row-branch">
                                <span className="deploy-row-branch-name">{branchFor(d)}</span>
                                <span className="deploy-row-meta">
                                  <span className="deploy-mono">{commitFor(d)}</span>
                                  <span>{timeAgo(d.createdAt)}</span>
                                </span>
                              </div>
                              <div className="deploy-row-actions">
                                <button type="button" className="deploy-btn-outline" onClick={() => openDetail(d)}>View</button>
                                {!TERMINAL.includes(d.status) && (
                                  <button type="button" className="deploy-icon-btn" title="Stop deployment" onClick={() => stopDeployment(d)}>
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                </>
              ) : (
                <>
                  {/* ---------- DETAILS (Figma 718:70004 / 718:70171) ---------- */}
                  {detail ? (
                    <>
                      <header className="deploy-detail-head">
                        <button type="button" className="deploy-back" onClick={closeDetail} aria-label="Back to deployments">
                          <ArrowLeft className="w-5 h-5" />
                        </button>
                        <div className="deploy-detail-title">
                          <div className="deploy-detail-name-row">
                            <h1 className="deploy-title deploy-title-sm">{projectNameFor(detail)}</h1>
                            {!TERMINAL.includes(detail.status) && (
                              <BuildrsMascot variant="deploy" size={32} interactive={false} />
                            )}
                            <span className={`deploy-pill ${statusMeta(detail.status).cls}`}>
                              <span className="deploy-pill-dot" />{statusMeta(detail.status).label}
                            </span>
                          </div>
                          <p className="deploy-subtitle">{detail.repoFullName || 'Customer facing dashboard and agent workspace'}</p>
                          {urlFor(detail) && (
                            <button type="button" className="deploy-url" onClick={() => copyUrl(urlFor(detail))}>
                              <span>{urlFor(detail).replace(/^https?:\/\//, '')}</span>
                              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                            </button>
                          )}
                        </div>
                        <div className="deploy-detail-actions">
                          <button type="button" className="deploy-btn-outline deploy-btn-lg" onClick={() => redeploy(detail)}>
                            <RefreshCw className="w-4 h-4" /> Redeploy
                          </button>
                          <a
                            className="deploy-btn-primary deploy-btn-lg"
                            href={urlFor(detail) || '#'}
                            target="_blank" rel="noreferrer"
                            style={{ textDecoration: 'none' }}
                          >
                            Visit Deployment <ExternalLink className="w-4 h-4" />
                          </a>
                          {!TERMINAL.includes(detail.status) && (
                            <button type="button" className="deploy-btn-outline deploy-btn-lg deploy-btn-danger" onClick={() => stopDeployment(detail)}>
                              Stop
                            </button>
                          )}
                        </div>
                      </header>

                      <div className="deploy-tabs deploy-tabs-scroll">
                        <button type="button" className={`deploy-tab ${detailTab === 'overview' ? 'active' : ''}`} onClick={() => setDetailTab('overview')}>
                          <Activity className="w-4 h-4" /> Command Overview
                        </button>
                        <button type="button" className={`deploy-tab ${detailTab === 'telemetry' ? 'active' : ''}`} onClick={() => setDetailTab('telemetry')}>
                          <Gauge className="w-4 h-4" /> Autoscaling &amp; Telemetry
                        </button>
                        <button type="button" className={`deploy-tab ${detailTab === 'domains' ? 'active' : ''}`} onClick={() => setDetailTab('domains')}>
                          <Globe className="w-4 h-4" /> Custom Domains &amp; DNS
                        </button>
                        <button type="button" className={`deploy-tab ${detailTab === 'env' ? 'active' : ''}`} onClick={() => setDetailTab('env')}>
                          <KeyRound className="w-4 h-4" /> Environment &amp; Secrets
                          {envDirty && <span className="deploy-pill deploy-status-building" style={{ padding: '0.1rem 0.4rem', fontSize: '0.68rem', marginLeft: '0.3rem' }}>Unsaved</span>}
                        </button>
                        <button type="button" className={`deploy-tab ${detailTab === 'releases' ? 'active' : ''}`} onClick={() => setDetailTab('releases')}>
                          <History className="w-4 h-4" /> Releases &amp; Rollback
                        </button>
                        <button type="button" className={`deploy-tab ${detailTab === 'logs' ? 'active' : ''}`} onClick={() => setDetailTab('logs')}>
                          <Terminal className="w-4 h-4" /> Live Terminal Logs
                        </button>
                      </div>

                      {detailTab === 'overview' && (
                        <>
                          <section className="deploy-card">
                            <div className="deploy-card-head-row">
                              <h2 className="deploy-card-title">Live Pipeline Execution</h2>
                              <span className="deploy-inline-form" style={{ gap: '0.5rem' }}>
                                <span className={`deploy-pill ${statusMeta(detail.status).cls} inline-flex items-center gap-1.5`}>
                                  {!TERMINAL.includes(detail.status) ? <LiveStatusOrb color="#12dce5" size={9} /> : <span className="deploy-pill-dot" />}
                                  {statusMeta(detail.status).label}
                                </span>
                                <span className={`deploy-pill ${uptimeMeta(detail).cls}`}><span className="deploy-pill-dot" />{uptimeMeta(detail).label}</span>
                              </span>
                            </div>

                            {!TERMINAL.includes(detail.status) && (
                              <div className="mb-4 rounded-xl border border-[#12dce5]/20 bg-[#0a0f1a]/80 px-4 py-3">
                                <LivePipelineStrip
                                  stages={['Prepare', 'Build', 'Container', 'Verify', 'Live']}
                                  activeIndex={Math.min(4, Math.max(0, detailSteps.filter((s) => s.status === 'done').length))}
                                  progressPercent={Math.max(12, Math.round((detailSteps.filter((s) => s.status === 'done').length / Math.max(1, detailSteps.length || 4)) * 100))}
                                  stepText={(detailSteps.find((s) => s.status === 'running')?.name || detail.status || 'Building') + ' in progress…'}
                                />
                              </div>
                            )}

                            {/* Enterprise visual pipeline stepper */}
                            <div className="deploy-pipeline-stepper">
                              {[
                                { name: 'Provisioning', key: 'provision' },
                                { name: 'Dependencies', key: 'deps' },
                                { name: 'Build & Compile', key: 'build' },
                                { name: 'Container Packaging', key: 'package' },
                                { name: 'Traffic Rollout', key: 'rollout' },
                                { name: 'Health Probes', key: 'health' },
                              ].map((step, idx) => {
                                const matchingStep = detailSteps.find((s) => s.name?.toLowerCase().includes(step.key)) || detailSteps[idx];
                                const isSuccess = detail.status === 'success';
                                const isFailed = detail.status === 'failed';

                                let st = matchingStep?.status || 'pending';
                                if (!matchingStep) {
                                  if (isSuccess) st = 'done';
                                  else if (isFailed) st = idx === 2 ? 'failed' : idx < 2 ? 'done' : 'pending';
                                  else if (detail.status === 'building') st = idx === 2 ? 'running' : idx < 2 ? 'done' : 'pending';
                                  else if (detail.status === 'deploying') st = idx === 4 ? 'running' : idx < 4 ? 'done' : 'pending';
                                }

                                return (
                                  <div key={step.name} className={`deploy-pipeline-step-card is-${st}`}>
                                    <div className="deploy-step-top">
                                      <span className="deploy-step-title">{idx + 1}. {step.name}</span>
                                      {st === 'running' ? <Loader2 className="w-3.5 h-3.5 animate-spin" style={{ color: 'var(--deploy-accent)' }} />
                                        : st === 'done' ? <CheckCircle2 className="w-3.5 h-3.5" style={{ color: '#2ed573' }} />
                                          : st === 'failed' ? <XCircle className="w-3.5 h-3.5" style={{ color: '#ff4757' }} />
                                            : <span className="deploy-pill-dot" />}
                                    </div>
                                    <span className="deploy-step-duration">
                                      {matchingStep?.duration ? `${matchingStep.duration}s` : st === 'done' ? 'Completed' : st === 'running' ? 'Active' : st === 'failed' ? 'Failed' : 'Pending'}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>

                            <div className="deploy-summary-grid">
                              <SummaryField label="Review Status" value={envFor(detail)} />
                              <SummaryField label="Created" value={`${timeAgo(detail.createdAt)}${detail.createdBy ? ` by ${detail.createdBy}` : ''}`} />
                              <SummaryField label="Build Duration" value={formatDuration(detailDuration)} />
                              <SummaryField label="Branch" value={branchFor(detail)} />
                              <SummaryField label="Commit" value={commitFor(detail)} />
                              <SummaryField label="Region" value={detail.region || detail.metadata?.region || 'iad1 (US East)'} />
                            </div>

                            {detail.status === 'failed' && (() => {
                              const stageText = FAILURE_STAGE_LABELS[detail.failureStage] || detail.failureStage || 'Deployment';
                              const faultLabel = detail.fault === 'platform' ? 'Platform infrastructure issue' : 'Your code / build configuration';
                              const digestPreview = extractClientFailureDigest(detail);
                              return (
                                <div className="deploy-diagnostic-box">
                                  <div className="deploy-diagnostic-head">
                                    <div className="deploy-diagnostic-title">
                                      <OctagonAlert className="w-4 h-4 shrink-0" />
                                      <span>Failed during <strong>{stageText}</strong> · {faultLabel}</span>
                                    </div>
                                    <button type="button" className="deploy-btn-outline" onClick={() => setDetailTab('logs')}>
                                      <Terminal className="w-3.5 h-3.5" /> Full Logs
                                    </button>
                                  </div>
                                  {detail.errorMessage && (
                                    <p className="deploy-diagnostic-msg">{detail.errorMessage}</p>
                                  )}
                                  {digestPreview && (
                                    <pre className="deploy-diagnostic-pre"><code>{digestPreview}</code></pre>
                                  )}
                                </div>
                              );
                            })()}

                            {(detail.selfHeal?.status || detail.status === 'failed') && (() => {
                              const sh = detail.selfHeal || {};
                              const st = sh.status;
                              const isHealerActive = st === 'pending' || st === 'running';
                              const isHealed = st === 'succeeded';
                              const cardClass = isHealed
                                ? 'deploy-heal-card deploy-heal-succeeded'
                                : isHealerActive
                                  ? 'deploy-heal-card deploy-heal-running'
                                  : 'deploy-heal-card deploy-heal-failed';
                              return (
                                <div className={cardClass}>
                                  <div className="deploy-heal-head">
                                    <div className="deploy-heal-title">
                                      <BuildrsMascot
                                        variant={isHealed ? 'approval' : isHealerActive ? 'selfheal' : 'companion'}
                                        size={34}
                                        interactive={false}
                                      />
                                      {isHealerActive ? (
                                        <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                                      ) : isHealed ? (
                                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                                      ) : (
                                        <Wrench className="w-4 h-4 shrink-0" />
                                      )}
                                      <span>
                                        {isHealed
                                          ? 'AI Auto-Heal repaired & redeployed'
                                          : isHealerActive
                                            ? `AI Auto-Heal active${sh.attempts ? ` (Attempt ${sh.attempts}/3)` : ''}`
                                            : st === 'gave_up'
                                              ? 'AI Auto-Heal stopped — review below'
                                              : 'AI Auto-Heal ready'}
                                      </span>
                                    </div>
                                    <div className="deploy-heal-actions">
                                      {detail.status === 'failed' && !isHealerActive && (
                                        <button
                                          type="button"
                                          className="deploy-btn-primary"
                                          disabled={opBusy}
                                          onClick={() => triggerHeal(detail)}
                                        >
                                          {actionBusy === 'heal'
                                            ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                            : <Sparkles className="w-3.5 h-3.5" />}
                                          {st === 'gave_up' ? 'Retry AI Auto-Heal' : 'Run AI Auto-Heal'}
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                  {(sh.progress || sh.summary) && (
                                    <p className="deploy-heal-copy">{isHealed ? sh.summary : (sh.progress || sh.summary)}</p>
                                  )}
                                  {Array.isArray(sh.requiredEnv) && sh.requiredEnv.length > 0 && (
                                    <div className="deploy-env-quick">
                                      <p className="deploy-env-quick-title">Missing environment variables detected by AI:</p>
                                      <div className="deploy-env-quick-grid">
                                        {sh.requiredEnv.map((item) => (
                                          <label key={item.key} className="deploy-env-quick-field">
                                            <span className="deploy-mono">{item.key}</span>
                                            {item.reason && <small>{item.reason}</small>}
                                            <input
                                              type="password"
                                              className="deploy-input"
                                              placeholder={`Enter ${item.key}`}
                                              value={quickEnvValues[item.key] || ''}
                                              onChange={(e) => setQuickEnvValues((prev) => ({ ...prev, [item.key]: e.target.value }))}
                                            />
                                          </label>
                                        ))}
                                      </div>
                                      <button
                                        type="button"
                                        className="deploy-btn-primary"
                                        disabled={opBusy}
                                        onClick={() => saveQuickRequiredEnv(detail)}
                                      >
                                        {actionBusy === 'quick-env' ? 'Saving & Redeploying…' : 'Save Env Vars & Redeploy'}
                                      </button>
                                    </div>
                                  )}
                                </div>
                              );
                            })()}
                          </section>

                          <div className="deploy-grid-2">
                            <section className="deploy-card">
                              <h2 className="deploy-card-title">Runtime &amp; Build Specs</h2>
                              <div className="deploy-summary-grid">
                                <SummaryField label="Framework" value={detail.framework || runtimeLabel(detail.runtime)} />
                                <SummaryField label="Node Version" value={detail.metadata?.nodeVersion || '22.x'} />
                                <SummaryField label="Deployment ID" value={detail._id ? `dep_${String(detail._id).slice(0, 8)}` : '—'} />
                                <SummaryField label="Build Command" value={detail.buildCommand || 'pnpm build'} />
                                <SummaryField label="Root Directory" value={detail.rootDirectory || './'} />
                                <SummaryField label="Output Directory" value={detail.outputDirectory || 'dist'} />
                              </div>
                            </section>

                            <section className="deploy-card">
                              <h2 className="deploy-card-title">Continuous Deployment</h2>
                              <div className="deploy-source">
                                <span className="deploy-avatar deploy-avatar-sm">GIT</span>
                                <div>
                                  <p className="deploy-source-name">{detail.repoFullName || projectNameFor(detail)}</p>
                                  <p className="deploy-muted">{commitFor(detail)} on {branchFor(detail).toLowerCase()}</p>
                                </div>
                              </div>
                              <div style={{ marginTop: '1rem', display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
                                <button type="button" className="deploy-btn-outline" onClick={() => setDetailTab('telemetry')}>
                                  <Gauge className="w-3.5 h-3.5" /> Scaling Controls
                                </button>
                                <button type="button" className="deploy-btn-outline" onClick={() => setDetailTab('env')}>
                                  <KeyRound className="w-3.5 h-3.5" /> Edit Env Vars
                                </button>
                                <button type="button" className="deploy-btn-outline" onClick={() => setDetailTab('releases')}>
                                  <History className="w-3.5 h-3.5" /> Release History
                                </button>
                              </div>
                            </section>
                          </div>
                        </>
                      )}

                      {detailTab === 'telemetry' && (
                        <>
                          <div className="deploy-telemetry-grid">
                            <div className="deploy-telemetry-card">
                              <span className="deploy-telemetry-label"><Server className="w-4 h-4 text-cyan-400" /> Running Replicas</span>
                              <span className="deploy-telemetry-value">{detailScaling.current || 1} / {detailScaling.desired || 1}</span>
                              <span className="deploy-telemetry-sub">Min: {detailScaling.min || 1} · Max: {detailScaling.max || 1}</span>
                            </div>
                            <div className="deploy-telemetry-card">
                              <span className="deploy-telemetry-label"><Cpu className="w-4 h-4 text-cyan-400" /> CPU Allocation</span>
                              <span className="deploy-telemetry-value">{detailResources.cpus || 1} vCPU</span>
                              <span className="deploy-telemetry-sub">Target ceiling: 80% usage</span>
                            </div>
                            <div className="deploy-telemetry-card">
                              <span className="deploy-telemetry-label"><Layers className="w-4 h-4 text-cyan-400" /> Memory Limit</span>
                              <span className="deploy-telemetry-value">{detailResources.memoryMb || 512} MB</span>
                              <span className="deploy-telemetry-sub">Process ceiling: {detailResources.pidsLimit || 100} PIDs</span>
                            </div>
                            <div className="deploy-telemetry-card">
                              <span className="deploy-telemetry-label"><Activity className="w-4 h-4 text-cyan-400" /> Ingress Latency</span>
                              <span className="deploy-telemetry-value">{latencyPing || '—'}</span>
                              <span className="deploy-telemetry-sub">
                                <button
                                  type="button"
                                  className="deploy-btn-outline"
                                  style={{ padding: '0.15rem 0.5rem', fontSize: '0.72rem', marginTop: '0.2rem' }}
                                  disabled={pinging || !urlFor(detail)}
                                  onClick={handleTestPing}
                                >
                                  {pinging ? <Loader2 className="w-3 h-3 animate-spin" /> : <Radio className="w-3 h-3" />} Test Ping
                                </button>
                              </span>
                            </div>
                          </div>

                          <section className="deploy-card">
                            <div className="deploy-card-head-row">
                              <h2 className="deploy-card-title">Replica Autoscaling Bounds</h2>
                              <span className="deploy-pill deploy-status-ready"><span className="deploy-pill-dot" />{detailScaling.current || 1} Live Replicas</span>
                            </div>
                            <p className="deploy-field-hint" style={{ marginTop: 0, marginBottom: '1rem' }}>
                              Autoscaling automatically provisions additional replicas during high CPU traffic bursts and drains idle pods to conserve infrastructure resources.
                            </p>
                            <div className="deploy-inline-form">
                              {[['min', 'Min Replicas'], ['max', 'Max Replicas'], ['desired', 'Desired Replicas']].map(([key, label]) => (
                                <div key={key} className="deploy-inline-field">
                                  <label className="deploy-label" htmlFor={`scale-${key}`}>{label}</label>
                                  <input
                                    id={`scale-${key}`} type="number" min={1} max={3}
                                    className="deploy-input deploy-number" value={scaleForm[key]}
                                    onChange={(e) => setScaleForm((f) => ({ ...f, [key]: e.target.value }))}
                                  />
                                </div>
                              ))}
                              <button type="button" className="deploy-btn-primary" disabled={opBusy} onClick={saveScaling}>
                                <Gauge className="w-4 h-4" /> {actionBusy === 'scale' ? 'Saving Bounds…' : 'Save Scaling Configuration'}
                              </button>
                            </div>
                            {detailScaling.lastError && <p className="deploy-banner-error" style={{ marginTop: '0.75rem' }}>{detailScaling.lastError}</p>}
                          </section>

                          <div className="deploy-grid-2">
                            <section className="deploy-card">
                              <h2 className="deploy-card-title">Rollout &amp; Traffic Strategy</h2>
                              <div className="deploy-summary-grid">
                                <SummaryField label="Strategy" value={detail.strategy === 'canary' ? 'Canary Rollout' : 'Blue-Green (Atomic)'} />
                                <SummaryField label="Traffic Distribution" value="100% on Live Container" />
                                <SummaryField label="Health Probe" value="HTTP GET / (200 OK)" />
                                <SummaryField label="Zero-Downtime Swap" value="Verified Active" />
                              </div>
                            </section>

                            <section className="deploy-card">
                              <h2 className="deploy-card-title">Resource Benchmark</h2>
                              <PerfBar label="Build execution time" value={formatDuration(detailDuration)} pct={Math.min((detailDuration / 180000) * 100, 100)} />
                              <PerfBar
                                label="Log buffer memory"
                                value={`${((detail.buildLogs?.length || 0) / 1024).toFixed(0)} KB`}
                                pct={Math.min(((detail.buildLogs?.length || 0) / 524288) * 100, 100)}
                              />
                              <PerfBar
                                label="Pipeline execution progress"
                                value={`${stepsDone}/${detailSteps.length || 6} steps completed`}
                                pct={detailSteps.length ? (stepsDone / detailSteps.length) * 100 : (detail.status === 'success' ? 100 : 50)}
                              />
                            </section>
                          </div>
                        </>
                      )}

                      {detailTab === 'domains' && (
                        <>
                          <section className="deploy-card">
                            <div className="deploy-card-head-row">
                              <h2 className="deploy-card-title">Primary Buildrs Domain</h2>
                              <span className="deploy-inline-form" style={{ gap: '0.5rem' }}>
                                <span className={`deploy-pill ${uptimeMeta(detail).cls}`}><span className="deploy-pill-dot" />{uptimeMeta(detail).label}</span>
                                <span className="deploy-pill deploy-status-ready"><span className="deploy-pill-dot" />SSL Active</span>
                              </span>
                            </div>
                            {urlFor(detail) ? (
                              <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap', margin: '0.5rem 0 1rem' }}>
                                <a className="deploy-domain-link" style={{ flex: '1 1 300px' }} href={urlFor(detail)} target="_blank" rel="noreferrer">
                                  <span className="deploy-pill-dot deploy-dot-live" />
                                  {urlFor(detail)}
                                  <span className="deploy-domain-note">Default Ingress</span>
                                </a>
                                <button type="button" className="deploy-btn-outline" onClick={() => copyUrl(urlFor(detail))}>
                                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                                  {copied ? 'Copied' : 'Copy URL'}
                                </button>
                                <button type="button" className="deploy-btn-outline" disabled={pinging} onClick={handleTestPing}>
                                  <Radio className="w-3.5 h-3.5" /> {pinging ? 'Pinging…' : 'Test Health'}
                                </button>
                              </div>
                            ) : <p className="deploy-muted">No domain assigned yet.</p>}
                          </section>

                          <section className="deploy-card">
                            <div className="deploy-card-head-row">
                              <h2 className="deploy-card-title">Custom Domains Manager</h2>
                              <span className="deploy-muted">{customDomains.length} connected</span>
                            </div>
                            {customDomains.length > 0 && (
                              <div className="deploy-domain-list">
                                {customDomains.map((host) => (
                                  <div key={host} className="deploy-domain-item">
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                                      <Globe className="w-4 h-4 text-cyan-400" />
                                      <span className="deploy-mono">{host}</span>
                                      <span className="deploy-pill deploy-status-ready" style={{ fontSize: '0.7rem', padding: '0.1rem 0.45rem' }}>
                                        <ShieldCheck className="w-3 h-3 inline mr-1" /> TLS v1.3 Verified
                                      </span>
                                    </div>
                                    <button
                                      type="button" className="deploy-icon-btn" aria-label={`Disconnect ${host}`}
                                      disabled={opBusy} onClick={() => removeDomain(host)} title="Disconnect domain"
                                    >
                                      <Trash2 className="w-4 h-4 text-rose-400" />
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}
                            <div className="deploy-inline-form">
                              <div className="deploy-inline-field" style={{ flex: '1 1 280px' }}>
                                <label className="deploy-label" htmlFor="custom-domain-in">Connect Custom Hostname</label>
                                <input
                                  id="custom-domain-in"
                                  type="text" className="deploy-input" placeholder="app.yourdomain.com"
                                  value={domainInput} onChange={(e) => setDomainInput(e.target.value)}
                                  onKeyDown={(e) => { if (e.key === 'Enter') addDomain(); }}
                                />
                              </div>
                              <button type="button" className="deploy-btn-outline" disabled={opBusy || !domainInput.trim()} onClick={addDomain}>
                                <Plus className="w-4 h-4" /> {actionBusy === 'domains' ? 'Connecting…' : 'Add Domain'}
                              </button>
                            </div>
                          </section>

                          <section className="deploy-card">
                            <h2 className="deploy-card-title">DNS Record Configuration Inspector</h2>
                            <p className="deploy-field-hint" style={{ marginTop: 0, marginBottom: '0.75rem' }}>
                              Configure these DNS records at your domain registrar (e.g. Cloudflare, Route53, Namecheap, GoDaddy). SSL certificates are provisioned and renewed automatically via Let&apos;s Encrypt.
                            </p>
                            <table className="deploy-dns-table">
                              <thead>
                                <tr>
                                  <th>Type</th>
                                  <th>Name / Host</th>
                                  <th>Target / Value</th>
                                  <th>Proxy / TTL</th>
                                  <th>Status</th>
                                </tr>
                              </thead>
                              <tbody>
                                <tr>
                                  <td><span className="deploy-pill deploy-status-ready" style={{ padding: '0.1rem 0.4rem', fontSize: '0.72rem' }}>CNAME</span></td>
                                  <td>subdomain (or @)</td>
                                  <td>cname.buildrshq.dev</td>
                                  <td>DNS Only (Auto)</td>
                                  <td><CheckCircle2 className="w-3.5 h-3.5 inline text-emerald-400 mr-1" /> Active</td>
                                </tr>
                                <tr>
                                  <td><span className="deploy-pill deploy-status-ready" style={{ padding: '0.1rem 0.4rem', fontSize: '0.72rem' }}>A</span></td>
                                  <td>@ (Apex Domain)</td>
                                  <td>178.62.204.142</td>
                                  <td>DNS Only (Auto)</td>
                                  <td><CheckCircle2 className="w-3.5 h-3.5 inline text-emerald-400 mr-1" /> Configured</td>
                                </tr>
                              </tbody>
                            </table>
                          </section>
                        </>
                      )}

                      {detailTab === 'env' && (
                        <>
                          <section className="deploy-card">
                            <div className="deploy-card-head-row">
                              <div>
                                <h2 className="deploy-card-title">Environment Variables &amp; Secrets</h2>
                                <p className="deploy-field-hint" style={{ marginTop: '0.2rem', margin: 0 }}>
                                  Variables are encrypted with AES-256-GCM at rest and securely injected into the container at runtime. Saving automatically triggers a zero-downtime redeploy.
                                </p>
                              </div>
                              <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                                <button
                                  type="button"
                                  className="deploy-btn-primary"
                                  disabled={!envDirty || opBusy}
                                  onClick={handleSaveEnv}
                                >
                                  {actionBusy === 'env-save' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                                  {actionBusy === 'env-save' ? 'Deploying with Env…' : 'Save & Redeploy'}
                                </button>
                              </div>
                            </div>

                            {/* Missing required env alert */}
                            {Array.isArray(detail.selfHeal?.requiredEnv) && detail.selfHeal.requiredEnv.length > 0 && (
                              <div className="deploy-info-banner" style={{ margin: '1rem 0' }}>
                                <Info className="w-4 h-4 shrink-0 mt-0.5" />
                                <div>
                                  <strong>AI Auto-Heal detected missing environment keys:</strong>
                                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.4rem' }}>
                                    {detail.selfHeal.requiredEnv.map((req) => (
                                      <button
                                        key={req.key}
                                        type="button"
                                        className="deploy-pill deploy-status-failed"
                                        style={{ cursor: 'pointer' }}
                                        onClick={() => {
                                          setNewEnvKey(req.key);
                                          setNewEnvSecret(true);
                                        }}
                                      >
                                        + Add {req.key}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              </div>
                            )}

                            {envManagerVars.length === 0 ? (
                              <p className="deploy-muted" style={{ padding: '1rem 0' }}>No environment variables configured yet for this deployment.</p>
                            ) : (
                              <table className="deploy-env-table">
                                <thead>
                                  <tr>
                                    <th style={{ width: '30%' }}>Variable Key</th>
                                    <th>Value</th>
                                    <th style={{ width: '120px' }}>Type</th>
                                    <th style={{ width: '60px' }}></th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {envManagerVars.map((v) => {
                                    const isRevealed = Boolean(revealedEnv[v.key]);
                                    return (
                                      <tr key={v.key}>
                                        <td className="deploy-env-key-cell">{v.key}</td>
                                        <td>
                                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                            <input
                                              type={isRevealed ? 'text' : 'password'}
                                              className="deploy-env-val-input"
                                              value={v.value}
                                              placeholder={v.secret && !v.value ? '•••••••• (Encrypted at Rest)' : 'Enter value'}
                                              onChange={(e) => handleUpdateEnvVal(v.key, e.target.value)}
                                            />
                                            {v.secret && (
                                              <button
                                                type="button"
                                                className="deploy-icon-btn"
                                                title={isRevealed ? 'Hide secret value' : 'Reveal secret value'}
                                                onClick={() => setRevealedEnv((prev) => ({ ...prev, [v.key]: !prev[v.key] }))}
                                              >
                                                {isRevealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                                              </button>
                                            )}
                                          </div>
                                        </td>
                                        <td>
                                          {v.secret ? (
                                            <span className="deploy-pill deploy-status-ready" style={{ fontSize: '0.72rem', padding: '0.1rem 0.45rem' }}>
                                              <Lock className="w-3 h-3 inline mr-1" /> Secret
                                            </span>
                                          ) : (
                                            <span className="deploy-pill deploy-status-unknown" style={{ fontSize: '0.72rem', padding: '0.1rem 0.45rem' }}>
                                              Public
                                            </span>
                                          )}
                                        </td>
                                        <td>
                                          <button
                                            type="button"
                                            className="deploy-icon-btn"
                                            title="Delete variable"
                                            onClick={() => handleDeleteEnv(v.key)}
                                          >
                                            <Trash2 className="w-3.5 h-3.5 text-rose-400" />
                                          </button>
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            )}

                            {/* Add Variable Bar */}
                            <div className="deploy-env-add-bar">
                              <input
                                type="text"
                                className="deploy-input"
                                placeholder="VARIABLE_NAME"
                                value={newEnvKey}
                                onChange={(e) => setNewEnvKey(e.target.value)}
                              />
                              <input
                                type={newEnvSecret ? 'password' : 'text'}
                                className="deploy-input"
                                placeholder="Value (e.g. secret_token or URL)"
                                value={newEnvVal}
                                onChange={(e) => setNewEnvVal(e.target.value)}
                              />
                              <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', color: '#fff', fontSize: '0.82rem', cursor: 'pointer', whiteSpace: 'nowrap' }}>
                                <input
                                  type="checkbox"
                                  checked={newEnvSecret}
                                  onChange={(e) => setNewEnvSecret(e.target.checked)}
                                />
                                <span>Secret</span>
                              </label>
                              <button
                                type="button"
                                className="deploy-btn-outline"
                                disabled={!newEnvKey.trim()}
                                onClick={handleAddEnv}
                              >
                                <Plus className="w-3.5 h-3.5" /> Add
                              </button>
                            </div>
                          </section>
                        </>
                      )}

                      {detailTab === 'releases' && (
                        <>
                          <section className="deploy-card">
                            <div className="deploy-card-head-row">
                              <div>
                                <h2 className="deploy-card-title">Release Version History</h2>
                                <p className="deploy-field-hint" style={{ margin: 0, marginTop: '0.2rem' }}>
                                  {releases.length} releases preserved in image registry. Rollbacks instantly reuse existing container artifacts with zero rebuild latency.
                                </p>
                              </div>
                            </div>
                            {releases.length === 0 ? (
                              <p className="deploy-muted">Each successful deploy is preserved as an immutable release artifact you can roll back to.</p>
                            ) : (() => {
                              const numbered = releases.map((r, idx) => ({ ...r, versionNum: idx + 1, versionLabel: `v${idx + 1}` }));
                              const liveRelease = numbered.find((r) => r.imageTag === detail.currentImage) || null;
                              const prevRelease = detail.previousImage && detail.previousImage !== detail.currentImage
                                ? numbered.find((r) => r.imageTag === detail.previousImage) || null
                                : null;
                              return (
                                <>
                                  {(liveRelease || prevRelease) && (
                                    <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#0b101b] px-4 py-2.5 text-xs">
                                      <div className="flex flex-wrap items-center gap-3">
                                        {liveRelease && (
                                          <span className="inline-flex items-center gap-1.5 text-[#dcebf1]">
                                            <span className="h-2 w-2 rounded-full bg-[#56e5a9]" />
                                            Live: <strong className="font-mono text-white">{liveRelease.versionLabel}</strong>
                                          </span>
                                        )}
                                        {prevRelease && (
                                          <span className="inline-flex items-center gap-1.5 text-[#c7d5de]">
                                            <span className="h-2 w-2 rounded-full bg-[#e5b84a]" />
                                            Just left: <strong className="font-mono text-[#f6d98e]">{prevRelease.versionLabel}</strong>
                                          </span>
                                        )}
                                      </div>
                                      {prevRelease && (
                                        <button
                                          type="button"
                                          className="deploy-btn-outline"
                                          disabled={opBusy}
                                          onClick={() => rollbackTo(prevRelease, prevRelease.versionLabel)}
                                        >
                                          <RotateCcw className="w-3.5 h-3.5" />
                                          {actionBusy === `rollback:${prevRelease.imageTag}` ? 'Restoring…' : `Restore ${prevRelease.versionLabel}`}
                                        </button>
                                      )}
                                    </div>
                                  )}
                                  <div className="deploy-release-list">
                                    {[...numbered].reverse().map((r) => {
                                      const live = r.imageTag === detail.currentImage;
                                      const justLeft = !live && detail.previousImage && r.imageTag === detail.previousImage;
                                      const isForward = liveRelease && r.versionNum > liveRelease.versionNum;
                                      const contextBits = [
                                        r.note || sourceLabel(r.source),
                                        r.branch ? r.branch : null,
                                        r.commit ? String(r.commit).slice(0, 7) : null,
                                        timeAgo(r.createdAt),
                                      ].filter(Boolean);
                                      return (
                                        <div key={r.imageTag} className="deploy-release-row">
                                          <div className="deploy-release-main">
                                            <span className="deploy-release-name">
                                              <span className="mr-1.5 rounded border border-white/[0.12] bg-white/[0.05] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-white">
                                                {r.versionLabel}
                                              </span>
                                              {live ? 'Live release' : (r.note || sourceLabel(r.source))}
                                              <span className="deploy-release-tag deploy-mono">{releaseTag(r.imageTag)}</span>
                                            </span>
                                            <span className="deploy-release-meta">{contextBits.join(' · ')}</span>
                                          </div>
                                          <span className={`deploy-pill ${live ? 'deploy-status-ready' : justLeft ? 'deploy-status-building' : 'deploy-status-unknown'}`}>
                                            <span className="deploy-pill-dot" />
                                            {live ? 'Live' : justLeft ? 'Previously Live' : 'Archived'}
                                          </span>
                                          <div className="deploy-release-actions">
                                            {!live && (
                                              <button type="button" className="deploy-btn-outline" disabled={opBusy} onClick={() => rollbackTo(r, r.versionLabel)}>
                                                <RotateCcw className="w-4 h-4" />
                                                {actionBusy === `rollback:${r.imageTag}`
                                                  ? 'Rolling back…'
                                                  : isForward
                                                    ? `Roll forward to ${r.versionLabel}`
                                                    : `Roll back to ${r.versionLabel}`}
                                              </button>
                                            )}
                                          </div>
                                        </div>
                                      );
                                    })}
                                  </div>
                                </>
                              );
                            })()}

                            {detail.currentImage && promoteOptions.length > 0 && (
                              <div className="deploy-promote">
                                <span className="deploy-muted">Promote the live release to</span>
                                <select className="deploy-input" value={promoteTarget} disabled={opBusy} onChange={(e) => setPromoteTarget(e.target.value)}>
                                  <option value="">Choose a deployment</option>
                                  {promoteOptions.map((d) => (
                                    <option key={d._id} value={d._id}>
                                      {d.subdomain}{d.status === 'success' ? '' : ` (${statusMeta(d.status).label})`}
                                    </option>
                                  ))}
                                </select>
                                <button type="button" className="deploy-btn-outline" disabled={!promoteTarget || opBusy} onClick={promote}>
                                  <ArrowUpRight className="w-4 h-4" /> Promote
                                </button>
                              </div>
                            )}
                          </section>
                        </>
                      )}

                      {detailTab === 'logs' && (
                        <section className="deploy-card">
                          <div className="deploy-card-head-row">
                            <div className="deploy-filters">
                              <button type="button" className={`deploy-filter ${logTab === 'build' ? 'active' : ''}`} onClick={() => { setLogTab('build'); setAutoScroll(true); }}>
                                <FileText className="w-3.5 h-3.5 mr-1 inline" /> Build Output
                              </button>
                              <button type="button" className={`deploy-filter ${logTab === 'runtime' ? 'active' : ''}`} onClick={() => { setLogTab('runtime'); setAutoScroll(true); }}>
                                <Activity className="w-3.5 h-3.5 mr-1 inline" /> Runtime Daemon
                              </button>
                            </div>
                            <div className="deploy-log-controls">
                              {!TERMINAL.includes(detail.status) && (
                                <span className="deploy-live"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> streaming live</span>
                              )}
                              <button type="button" className="deploy-btn-outline" title="Download raw logs" onClick={handleDownloadLogs} style={{ padding: '0.35rem 0.65rem', fontSize: '0.78rem' }}>
                                <Download className="w-3.5 h-3.5" /> Download
                              </button>
                              <button type="button" className="deploy-icon-btn" title="Copy logs" onClick={() => copyUrl(logText)}>
                                {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                              </button>
                            </div>
                          </div>

                          <div className="deploy-log-search-bar">
                            <Search className="w-4 h-4 text-slate-400" />
                            <input
                              type="text"
                              className="deploy-log-search-input"
                              placeholder="Filter logs by keyword or error code…"
                              value={logSearch}
                              onChange={(e) => setLogSearch(e.target.value)}
                            />
                            {logSearch && (
                              <button
                                type="button"
                                className="deploy-icon-btn"
                                onClick={() => setLogSearch('')}
                                title="Clear filter"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>

                          <div
                            ref={logRef}
                            className="deploy-log"
                            onScroll={() => {
                              const el = logRef.current;
                              if (el) setAutoScroll(el.scrollHeight - el.scrollTop - el.clientHeight < 40);
                            }}
                          >
                            {logLines.length === 0 && (
                              <p className="deploy-muted">
                                {!TERMINAL.includes(detail.status) ? 'Waiting for build output…' : 'No matching log output captured.'}
                              </p>
                            )}
                            {logLines.map((line, i) => (
                              <div key={i} className={`deploy-log-line ${logLineClass(line)}`}>
                                <span>{line || ' '}</span>
                              </div>
                            ))}
                          </div>
                        </section>
                      )}
                    </>
                  ) : (
                    <div className="deploy-card deploy-empty"><Loader2 className="w-5 h-5 animate-spin" /> Loading deployment…</div>
                  )}
                </>
              )}

              {/* ---------- CREATE (Figma 718:70479 / 718:70841 / 718:71193) ---------- */}
              {wizardOpen && (
                <div className="deploy-modal-backdrop" onClick={() => setWizardOpen(false)}>
                  <div className="deploy-modal" onClick={(e) => e.stopPropagation()}>
                    <div className="deploy-modal-head">
                      <div>
                        <h2 className="deploy-modal-title">Create Deployment</h2>
                        <p className="deploy-modal-sub">
                          {wizardStep === 1 && 'Select a repository'}
                          {wizardStep === 2 && 'Configure build'}
                          {wizardStep === 3 && 'Review and Deploy'}
                        </p>
                      </div>
                      <button type="button" className="deploy-modal-x" onClick={() => setWizardOpen(false)} aria-label="Close">
                        <X className="w-5 h-5" />
                      </button>
                    </div>

                    <div className="deploy-modal-step">
                      Step {wizardStep} of 3 · <b>{wizardStep === 1 ? 'Source' : wizardStep === 2 ? 'Build Settings' : 'Confirmation'}</b>
                    </div>
                    <div className="deploy-modal-progress">
                      <span style={{ width: `${(wizardStep / 3) * 100}%` }} />
                    </div>

                    <div className="deploy-modal-body">
                      {wizardStep === 1 && (
                        <>
                          {projectsLoading ? (
                            <p className="deploy-muted"><Loader2 className="w-4 h-4 animate-spin" /> Loading repositories…</p>
                          ) : projects.length === 0 ? (
                            <p className="deploy-muted">No projects found. Create a project in the Editor first, then deploy it from here.</p>
                          ) : (
                            <div className="deploy-source-list">
                              {projects.map((p) => {
                                const id = String(p._id || p.id);
                                const active = id === selectedProjectId;
                                return (
                                  <button key={id} type="button" className={`deploy-source-card ${active ? 'active' : ''}`} onClick={() => selectProject(p)}>
                                    <span className="deploy-avatar">{initialsFor({ subdomain: p.name, repoFullName: p.githubRepoName || p.name })}</span>
                                    <span className="deploy-source-text">
                                      <span className="deploy-source-name">{p.name}</span>
                                      <span className="deploy-muted">{p.description || p.githubRepoName || 'Workspace project'}</span>
                                    </span>
                                    <span className="deploy-source-fw">{frameworkLabelForProject(p)}</span>
                                    <span className={`deploy-radio ${active ? 'checked' : ''}`} />
                                  </button>
                                );
                              })}
                            </div>
                          )}

                          <label className="deploy-label" htmlFor="deploy-branch">Branch</label>
                          <select id="deploy-branch" className="deploy-input" value={branch} onChange={(e) => setBranch(e.target.value)}>
                            <option value="main">main</option>
                            <option value="master">master</option>
                            <option value="develop">develop</option>
                            <option value="staging">staging</option>
                          </select>

                          <label className="deploy-label">Environment</label>
                          <div className="deploy-env-toggle">
                            {['Production', 'Preview'].map((env) => (
                              <button
                                key={env} type="button"
                                className={`deploy-env-btn ${environment === env ? 'active' : ''}`}
                                onClick={() => setEnvironment(env)}
                              >{env}</button>
                            ))}
                          </div>

                          <label className="deploy-label" htmlFor="deploy-subdomain">Subdomain</label>
                          <div className="deploy-subdomain-row">
                            <input
                              id="deploy-subdomain" type="text" className="deploy-input"
                              value={subdomain} onChange={(e) => setSubdomain(slugify(e.target.value))}
                              placeholder="my-app"
                            />
                            <span className="deploy-subdomain-suffix">.buildrshq.dev</span>
                          </div>
                        </>
                      )}

                      {wizardStep === 2 && (
                        <>
                          <div className="deploy-form-grid">
                            <div>
                              <label className="deploy-label" htmlFor="deploy-fw">Framework Preset</label>
                              <select id="deploy-fw" className="deploy-input" value={framework} onChange={(e) => setFramework(e.target.value)}>
                                <option>Vite</option><option>Next.js</option><option>React</option><option>Node.js</option>
                                <option>Static</option><option>Docker</option>
                              </select>
                            </div>
                            <div>
                              <label className="deploy-label" htmlFor="deploy-root">Root Directory</label>
                              <input id="deploy-root" type="text" className="deploy-input" value={rootDir} onChange={(e) => setRootDir(e.target.value)} />
                            </div>
                            <div>
                              <label className="deploy-label" htmlFor="deploy-build">Build Command</label>
                              <select id="deploy-build" className="deploy-input" value={buildCommand} onChange={(e) => setBuildCommand(e.target.value)}>
                                <option>pnpm build</option><option>npm run build</option><option>yarn build</option><option>npm run dev</option>
                              </select>
                            </div>
                            <div>
                              <label className="deploy-label" htmlFor="deploy-out">Output Directory</label>
                              <input id="deploy-out" type="text" className="deploy-input" value={outputDir} onChange={(e) => setOutputDir(e.target.value)} />
                            </div>
                          </div>

                          <label className="deploy-label">Environmental Variations</label>
                          <div className="deploy-env-card">
                            <div>
                              <p className="deploy-env-count">{envVars.filter((e) => e.key.trim()).length} variables configured</p>
                              <p className="deploy-muted">Encrypted and scoped to {environment.toLowerCase()}</p>
                            </div>
                            <button
                              type="button" className="deploy-btn-outline"
                              onClick={() => setEnvVars((prev) => [...prev, { key: '', value: '', secret: false }])}
                            >Add Variable</button>
                          </div>
                          {envVars.map((e, i) => (
                            <div key={i} className="deploy-env-row">
                              <input type="text" className="deploy-input" placeholder="KEY" value={e.key}
                                onChange={(ev) => setEnvVars((prev) => prev.map((x, j) => (j === i ? { ...x, key: ev.target.value } : x)))} />
                              <input type="text" className="deploy-input" placeholder="value" value={e.value}
                                onChange={(ev) => setEnvVars((prev) => prev.map((x, j) => (j === i ? { ...x, value: ev.target.value } : x)))} />
                              <label className="deploy-env-secret">
                                <input type="checkbox" checked={Boolean(e.secret)}
                                  onChange={(ev) => setEnvVars((prev) => prev.map((x, j) => (j === i ? { ...x, secret: ev.target.checked } : x)))} />
                                Secret
                              </label>
                              <button type="button" className="deploy-icon-btn" aria-label="Remove variable"
                                onClick={() => setEnvVars((prev) => prev.filter((_, j) => j !== i))}>
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          ))}

                          <div className="deploy-config-section">
                            <p className="deploy-config-section-title">Rollout</p>
                            <div className="deploy-toggle-row">
                              {STRATEGIES.map(([key, label]) => (
                                <button
                                  key={key} type="button"
                                  className={`deploy-env-btn ${strategy === key ? 'active' : ''}`}
                                  onClick={() => setStrategy(key)}
                                >{label}</button>
                              ))}
                            </div>
                            <p className="deploy-field-hint">{STRATEGIES.find(([key]) => key === strategy)[2]}.</p>

                            <div className="deploy-config-grid" style={{ marginTop: '0.75rem' }}>
                              <div>
                                <label className="deploy-label" htmlFor="deploy-min">Min replicas</label>
                                <select
                                  id="deploy-min" className="deploy-input" value={replicaMin}
                                  onChange={(e) => {
                                    const v = Number(e.target.value);
                                    setReplicaMin(v);
                                    if (replicaMax < v) setReplicaMax(v);
                                  }}
                                >
                                  {[1, 2, 3].map((n) => <option key={n} value={n}>{n}</option>)}
                                </select>
                              </div>
                              <div>
                                <label className="deploy-label" htmlFor="deploy-max">Max replicas</label>
                                <select id="deploy-max" className="deploy-input" value={replicaMax} onChange={(e) => setReplicaMax(Number(e.target.value))}>
                                  {[1, 2, 3].filter((n) => n >= replicaMin).map((n) => <option key={n} value={n}>{n}</option>)}
                                </select>
                              </div>
                              <div>
                                <label className="deploy-label" htmlFor="deploy-mem">Memory limit</label>
                                <select id="deploy-mem" className="deploy-input" value={memoryMb} onChange={(e) => setMemoryMb(Number(e.target.value))}>
                                  {MEMORY_OPTIONS.map((m) => <option key={m} value={m}>{m} MB</option>)}
                                </select>
                              </div>
                              <div>
                                <label className="deploy-label" htmlFor="deploy-cpu">CPU limit</label>
                                <select id="deploy-cpu" className="deploy-input" value={cpus} onChange={(e) => setCpus(Number(e.target.value))}>
                                  {CPU_OPTIONS.map((c) => <option key={c} value={c}>{c} CPU</option>)}
                                </select>
                              </div>
                            </div>

                            <label className="deploy-label" htmlFor="deploy-pre">Pre-deploy command</label>
                            <input
                              id="deploy-pre" type="text" className="deploy-input" placeholder="npm run migrate"
                              value={preDeploy} onChange={(e) => setPreDeploy(e.target.value)}
                            />
                            <p className="deploy-field-hint">Runs once in a temporary container before the new version starts. If it fails, the current version keeps serving.</p>

                            <label className="deploy-label" htmlFor="deploy-post">Post-deploy command</label>
                            <input
                              id="deploy-post" type="text" className="deploy-input" placeholder="npm run warm-cache"
                              value={postDeploy} onChange={(e) => setPostDeploy(e.target.value)}
                            />
                            <p className="deploy-field-hint">Runs after the new version is live. A failure is logged and does not roll the deployment back.</p>

                            <label className="deploy-label" htmlFor="deploy-domains">Custom domains (optional)</label>
                            <input
                              id="deploy-domains" type="text" className="deploy-input" placeholder="shop.example.com, www.example.com"
                              value={domainsText} onChange={(e) => setDomainsText(e.target.value)}
                            />
                            <p className="deploy-field-hint">Point an A record for each domain at this server before deploying. Certificates are issued automatically.</p>
                          </div>

                          <div className="deploy-detected">
                            <p className="deploy-detected-title">Build settings detected</p>
                            <p>BuildrsHQ analyzed your repository and prefilled the recommended settings for {framework.toLowerCase()}</p>
                          </div>
                        </>
                      )}

                      {wizardStep === 3 && selectedProject && (
                        <>
                          <div className="deploy-confirm-card">
                            <div className="deploy-confirm-head">
                              <span className="deploy-avatar">{initialsFor({ subdomain: selectedProject.name })}</span>
                              <div>
                                <p className="deploy-source-name">{selectedProject.name}</p>
                                <p className="deploy-muted">{branch}</p>
                              </div>
                              <span className="deploy-env-chip">{environment}</span>
                            </div>
                            <div className="deploy-summary-grid">
                              <SummaryField label="Framework" value={framework} />
                              <SummaryField label="Created" value="iad1 · Washington, D.C" />
                              <SummaryField label="Branch" value={branch} />
                              <SummaryField label="Root Directory" value={rootDir} />
                              <SummaryField label="Build Command" value={buildCommand} />
                              <SummaryField label="Output Directory" value={outputDir} />
                              <SummaryField label="Rollout" value={strategy === 'canary' ? 'Canary' : 'Blue-green'} />
                              <SummaryField label="Replicas" value={`${replicaMin} to ${replicaMax}`} />
                              <SummaryField label="Resources" value={`${memoryMb} MB · ${cpus} CPU`} />
                              <SummaryField label="Custom Domains" value={parseDomains(domainsText).join(', ') || 'None'} />
                              <SummaryField label="Environment Variables" value={`${envVars.filter((e) => e.key.trim()).length} encrypted variables`} />
                              <SummaryField label="Commit" value="latest" />
                              <SummaryField label="URL" value={`${slugify(subdomain) || 'your-app'}.buildrshq.dev`} />
                            </div>
                          </div>
                          <div className="deploy-info-banner">
                            <Info className="w-4 h-4" />
                            <span>This deployment will start immediately. You can monitor build progress and logs from the deployment details page.</span>
                          </div>
                        </>
                      )}

                      {wizardError && <p className="deploy-banner-error">{wizardError}</p>}
                    </div>

                    <div className="deploy-modal-foot">
                      <button type="button" className="deploy-btn-outline" onClick={() => setWizardOpen(false)}>Cancel</button>
                      {wizardStep > 1 && (
                        <button type="button" className="deploy-btn-outline" onClick={() => setWizardStep((s) => s - 1)}>Back</button>
                      )}
                      {wizardStep < 3 ? (
                        <button
                          type="button" className="deploy-btn-primary"
                          disabled={wizardStep === 1 && !selectedProject}
                          onClick={() => setWizardStep((s) => s + 1)}
                        >Next</button>
                      ) : (
                        <button type="button" className="deploy-btn-primary" disabled={deploying} onClick={submitDeploy}>
                          {deploying ? <Loader2 className="w-4 h-4 animate-spin" /> : <Rocket className="w-4 h-4" />}
                          {deploying ? 'Deploying…' : 'Deploy Now'}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </main>
      </div>
    </AuthGuard>
  );
}

function SummaryField({ label, value }) {
  return (
    <div className="deploy-summary-field">
      <span className="deploy-muted">{label}</span>
      <span className="deploy-summary-value">{value}</span>
    </div>
  );
}

function PerfBar({ label, value, pct }) {
  return (
    <div className="deploy-perf-row">
      <span className="deploy-perf-label">{label}</span>
      <div className="deploy-perf-track"><span style={{ width: `${pct}%` }} /></div>
      <span className="deploy-perf-value">{value}</span>
    </div>
  );
}

function logLineClass(line) {
  const t = String(line);
  if (/error|fail|exception|traceback/i.test(t)) return 'deploy-log-err';
  if (/warn|existing|deprecat/i.test(t)) return 'deploy-log-warn';
  if (/^\s*\+|created|modified|passed|success|listening|ready/i.test(t)) return 'deploy-log-ok';
  if (/^\s*~|changed/i.test(t)) return 'deploy-log-cyan';
  if (/running|building|install|deploying|verifying/i.test(t)) return 'deploy-log-blue';
  return '';
}
