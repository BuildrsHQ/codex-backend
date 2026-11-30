import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  X, CheckCircle2, Circle, Loader2, XCircle, ExternalLink,
  AlertTriangle, ServerCrash, RefreshCw, RotateCcw, Sparkles,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import useDeploymentRealtime, { applyDeploymentPatch } from '../lib/useDeploymentRealtime';

const POLL_MS = 2000;
const TERMINAL = ['success', 'failed', 'stopped'];
const STAGE_LABELS = {
  validation: 'File validation',
  prepare: 'Preparing files',
  build: 'Building image',
  deploy: 'Starting container',
  start: 'App failed to start',
  verify: 'Health check',
  platform: 'BuildrsHQ infrastructure',
};

function failureBlurb(deployment) {
  const stage = deployment.failureStage;
  if (deployment.fault === 'user') {
    switch (stage) {
      case 'validation':
        return 'A file in your project was rejected before we could build it. See the message below for the exact rule that failed.';
      case 'prepare':
        return 'We could not read your source files (repository or project fetch failed). Check the repository connection.';
      case 'build':
        return "Your build failed — your code, dependencies, or Dockerfile produced an error. That's not a BuildrsHQ problem: fix the error shown in the build log below.";
      case 'start':
      case 'verify':
        return 'Your app built fine but crashed or exited right after starting. See the runtime logs below for the crash output.';
      default:
        return 'The deployment failed because of something in your project. See the logs below.';
    }
  }
  if (deployment.fault === 'platform') {
    return 'This failure happened inside BuildrsHQ infrastructure — not your code. Please retry; if it keeps happening, contact support.';
  }
  return 'The deployment failed. See the logs below for details.';
}

function stepDuration(step) {
  if (!step.startedAt) return null;
  const end = step.finishedAt ? new Date(step.finishedAt).getTime() : Date.now();
  const secs = (end - new Date(step.startedAt).getTime()) / 1000;
  if (secs < 0) return null;
  return secs < 60 ? `${secs.toFixed(1)}s` : `${Math.floor(secs / 60)}m ${Math.round(secs % 60)}s`;
}

function StepTimeline({ steps }) {
  if (!steps || !steps.length) return null;
  return (
    <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', padding: '0.6rem 0.9rem' }}>
      {steps.map((s, i) => {
        const icon = s.status === 'running'
          ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
          : s.status === 'done'
            ? <CheckCircle2 className="w-3.5 h-3.5" />
            : s.status === 'failed'
              ? <XCircle className="w-3.5 h-3.5" />
              : <Circle className="w-3.5 h-3.5" />;
        const color = s.status === 'running' ? '#e5b84a'
          : s.status === 'done' ? '#28c840'
            : s.status === 'failed' ? '#ec1414' : '#748194';
        const dur = stepDuration(s);
        return (
          <span
            key={s.name}
            title={s.detail || undefined}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: '0.35rem',
              padding: '0.2rem 0.6rem', borderRadius: '999px', fontSize: '0.7rem',
              color, background: `${color}1f`, border: `1px solid ${color}44`,
              maxWidth: '14rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
            }}
          >
            {icon}
            <span style={{ textTransform: 'capitalize' }}>{s.name}</span>
            {dur && <span style={{ color: '#9aaeba' }}>{dur}</span>}
            {i < steps.length - 1 && <span style={{ color: '#4a4a4a', marginLeft: '0.15rem' }}>→</span>}
          </span>
        );
      })}
    </div>
  );
}

export function DeploymentLogsModal({ deploymentId, onClose, onUpdate }) {
  const [deployment, setDeployment] = useState(null);
  const [fetchError, setFetchError] = useState(null);
  const [tab, setTab] = useState('build');
  const [autoScroll, setAutoScroll] = useState(true);
  const logRef = useRef(null);
  const statusRef = useRef(null);
  const healStatusRef = useRef(null);
  const [rollingBack, setRollingBack] = useState(false);
  const [healing, setHealing] = useState(false);
  const [actionError, setActionError] = useState(null);
  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;

  const fetchDetail = useCallback(async () => {
    if (!deploymentId) return false;
    try {
      const data = await apiFetch(`/api/deployments/${deploymentId}`, { noCache: true });
      if (data?.deployment) {
        statusRef.current = data.deployment.status;
        healStatusRef.current = data.deployment.selfHeal?.status || null;
        setDeployment((prev) => {
          // Streamed chunks are ahead of the debounced DB write; a poll must
          // not drop the tail that is already visible.
          if (prev && (prev.buildLogs || '').length > (data.deployment.buildLogs || '').length) {
            return { ...data.deployment, buildLogs: prev.buildLogs, runtimeLogs: prev.runtimeLogs };
          }
          return data.deployment;
        });
        setFetchError(null);
        onUpdateRef.current?.(data.deployment);
      }
      return true;
    } catch (err) {
      setFetchError(err.message || 'Failed to load deployment');
      return false;
    }
  }, [deploymentId]);

  // Poll while the deploy or self-heal is in flight; stop once both settle
  // or after repeated fetch failures (e.g. deleted deployment).
  useEffect(() => {
    let cancelled = false;
    let timer = null;
    let consecutiveErrors = 0;
    const tick = async () => {
      const ok = await fetchDetail();
      consecutiveErrors = ok ? 0 : consecutiveErrors + 1;
      const healActive = ['pending', 'running'].includes(healStatusRef.current);
      if (cancelled || (TERMINAL.includes(statusRef.current) && !healActive) || consecutiveErrors >= 5) return;
      timer = setTimeout(tick, POLL_MS);
    };
    tick();
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, [fetchDetail, deployment?.status, deployment?.selfHeal?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  // Live stream: status, steps, self-heal and log chunks arrive immediately; polling
  // above is only the fallback.
  useDeploymentRealtime(useCallback((update) => {
    if (String(update.deploymentId) !== String(deploymentId)) return;
    if (update.deployment?.status) statusRef.current = update.deployment.status;
    if (update.deployment?.selfHeal?.status !== undefined) {
      healStatusRef.current = update.deployment.selfHeal?.status || null;
    }
    setDeployment((prev) => applyDeploymentPatch(prev || { _id: deploymentId }, update));
  }, [deploymentId]));

  // Auto-scroll the log view while new output arrives (if pinned to bottom).
  const logText = tab === 'build' ? (deployment?.buildLogs || '') : (deployment?.runtimeLogs || '');
  useEffect(() => {
    const el = logRef.current;
    if (el && autoScroll) el.scrollTop = el.scrollHeight;
  }, [logText, tab, autoScroll]);

  const onLogScroll = () => {
    const el = logRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    setAutoScroll(nearBottom);
  };

  async function rollback() {
    const target = [...(deployment?.releases || [])].reverse().find((r) => r.imageTag !== deployment?.currentImage);
    if (!target) return;
    if (!window.confirm(`Roll ${deployment.subdomain}.buildrshq.dev back to the previous release? The current version keeps serving until the rollback is healthy.`)) return;
    setRollingBack(true);
    setActionError(null);
    try {
      const data = await apiFetch(`/api/deployments/${deploymentId}/rollback`, {
        method: 'POST',
        noCache: true,
        body: JSON.stringify({ imageTag: target.imageTag }),
      });
      if (data?.deployment) {
        setDeployment((prev) => (prev ? { ...prev, status: 'deploying', steps: data.deployment.steps || prev.steps } : prev));
        statusRef.current = 'deploying';
      }
    } catch (err) {
      setActionError(err?.data?.error || err?.message || 'Rollback failed');
    } finally {
      setRollingBack(false);
    }
  }

  async function triggerHeal() {
    if (!deploymentId || healing) return;
    setHealing(true);
    setActionError(null);
    try {
      const data = await apiFetch(`/api/deployments/${deploymentId}/heal`, {
        method: 'POST',
        noCache: true,
      });
      if (data?.deployment) {
        healStatusRef.current = data.deployment.selfHeal?.status || 'pending';
        setDeployment((prev) => (prev ? { ...prev, ...data.deployment } : data.deployment));
      } else {
        await fetchDetail();
      }
    } catch (err) {
      setActionError(err?.data?.error || err?.message || 'Failed to trigger AI auto-heal');
    } finally {
      setHealing(false);
    }
  }

  if (!deploymentId) return null;

  const status = deployment?.status || 'pending';
  const previousRelease = [...(deployment?.releases || [])]
    .reverse()
    .find((r) => r.imageTag !== deployment?.currentImage);
  const canRollback = status === 'success' && Boolean(previousRelease);
  const isOpen = deployment?.status === 'success' && deployment?.deployedUrl;
  const isFailed = status === 'failed';
  const inFlight = !TERMINAL.includes(status);
  const runningStep = (deployment?.steps || []).find(s => s.status === 'running');
  const selfHeal = deployment?.selfHeal || null;
  const healStatus = selfHeal?.status || 'idle';
  const healActive = healStatus === 'pending' || healStatus === 'running';
  const healDone = healStatus === 'succeeded';
  const healNeedsEnv = healStatus === 'needs_env';
  const healFailed = healStatus === 'gave_up';
  const canTriggerHeal = isFailed && !healActive && (deployment?.project || deployment?.sourceType === 'github');

  return (
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" />
      <div
        className="relative bg-navy-light border border-gray-700 rounded-xl w-full max-w-3xl shadow-2xl flex flex-col"
        style={{ maxHeight: '85vh' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '0.9rem 1.1rem', borderBottom: '1px solid var(--figma-border-strong)' }}>
          <span
            className="pill pill-mono"
            style={
              status === 'success' ? { background: 'rgba(3,186,3,0.12)', color: '#56e5a9' } :
              status === 'failed' ? { background: 'rgba(236,20,20,0.12)', color: '#ec1414' } :
              inFlight ? { background: 'rgba(229,184,74,0.12)', color: '#e5b84a' } :
              { background: 'rgba(255,255,255,0.06)', color: '#9aaeba' }
            }
          >
            {status}
          </span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ color: '#c7d2dd', fontSize: '0.85rem', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {deployment?.subdomain ? `${deployment.subdomain}.buildrshq.dev` : 'Deployment'}
            </div>
            <div style={{ color: '#748194', fontSize: '0.68rem' }}>
              {deployment?.runtime && deployment.runtime !== 'unknown' ? deployment.runtime : ''}
              {deployment?.metadata?.contextDir ? ` · context ${deployment.metadata.contextDir}` : ''}
              {inFlight && runningStep ? ` · ${runningStep.name} running…` : ''}
            </div>
          </div>
          {canRollback && (
            <button
              type="button"
              className="btn-workspace btn-secondary"
              disabled={rollingBack}
              onClick={rollback}
              title={`Return to the release from ${new Date(previousRelease.createdAt).toLocaleString()}`}
            >
              <RotateCcw className="w-3.5 h-3.5" /> {rollingBack ? 'Rolling back…' : 'Roll back'}
            </button>
          )}
          {isOpen && (
            <a href={deployment.deployedUrl} target="_blank" rel="noreferrer" className="btn-workspace btn-secondary" style={{ textDecoration: 'none' }}>
              <ExternalLink className="w-3.5 h-3.5" /> Open app
            </a>
          )}
          <Link href={`/deploy?deployment=${encodeURIComponent(deploymentId)}`} className="btn-workspace btn-secondary" style={{ textDecoration: 'none' }}>
            Full details
          </Link>
          <button type="button" onClick={onClose} className="text-gray-400 hover:text-white p-1">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Attribution & root-cause banner */}
        {(isFailed || healActive || healDone || healNeedsEnv || healFailed) && deployment && (
          <div
            style={{
              display: 'flex', flexDirection: 'column', gap: '0.55rem',
              padding: '0.75rem 1.1rem',
              background: healDone
                ? 'rgba(3,186,3,0.07)'
                : deployment.fault === 'platform'
                  ? 'rgba(229,184,74,0.08)'
                  : 'rgba(236,20,20,0.08)',
              borderBottom: '1px solid var(--figma-border-strong)',
            }}
          >
            {isFailed && (
              <div style={{ display: 'flex', gap: '0.6rem', alignItems: 'flex-start' }}>
                {deployment.fault === 'platform'
                  ? <ServerCrash className="w-4 h-4" style={{ color: '#e5b84a', flexShrink: 0, marginTop: 2 }} />
                  : <AlertTriangle className="w-4 h-4" style={{ color: '#ec1414', flexShrink: 0, marginTop: 2 }} />}
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                    <div style={{ fontSize: '0.78rem', fontWeight: 600, color: deployment.fault === 'platform' ? '#e5b84a' : '#ec1414' }}>
                      {deployment.fault === 'platform'
                        ? 'BuildrsHQ infrastructure issue — not your code'
                        : `Failed in ${STAGE_LABELS[deployment.failureStage] || deployment.failureStage || 'deployment'}`}
                    </div>
                    {canTriggerHeal && (
                      <button
                        type="button"
                        onClick={triggerHeal}
                        disabled={healing}
                        className="btn-workspace btn-primary"
                        style={{ padding: '0.25rem 0.65rem', fontSize: '0.72rem' }}
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        {healing ? 'Starting Auto-Heal…' : healFailed ? 'Retry AI Auto-Heal' : 'Run AI Auto-Heal'}
                      </button>
                    )}
                  </div>
                  <div style={{ fontSize: '0.72rem', color: '#9aaeba', marginTop: 2 }}>{failureBlurb(deployment)}</div>
                  {(deployment.failureDigest || deployment.errorMessage) && (
                    <pre style={{
                      marginTop: 6, fontSize: '0.69rem', color: '#f3b4b4', whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word', maxHeight: '7.5rem', overflow: 'auto', background: '#0a0d15',
                      border: '1px solid rgba(236,20,20,0.22)', padding: '0.45rem 0.6rem', borderRadius: 6,
                    }}>
                      {deployment.failureDigest || deployment.errorMessage}
                    </pre>
                  )}
                  {deployment.failureDigest && deployment.errorMessage && deployment.errorMessage !== deployment.failureDigest && (
                    <details style={{ marginTop: 4 }}>
                      <summary style={{ fontSize: '0.68rem', color: '#9aaeba', cursor: 'pointer' }}>Raw error summary</summary>
                      <pre style={{
                        marginTop: 4, fontSize: '0.66rem', color: '#e09292', whiteSpace: 'pre-wrap',
                        wordBreak: 'break-word', maxHeight: '6rem', overflow: 'auto', background: '#0a0d15',
                        padding: '0.4rem', borderRadius: 6,
                      }}>{deployment.errorMessage}</pre>
                    </details>
                  )}
                </div>
              </div>
            )}

            {(healActive || healDone || healNeedsEnv || healFailed) && (
              <div style={{
                display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between',
                gap: '0.5rem', padding: '0.45rem 0.65rem', borderRadius: 6,
                background: 'rgba(10,13,21,0.65)', border: '1px solid var(--figma-border-strong)',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', minWidth: 0, flex: 1 }}>
                  {healActive && <RefreshCw className="w-3.5 h-3.5 animate-spin" style={{ color: '#e5b84a', flexShrink: 0 }} />}
                  {healDone && <CheckCircle2 className="w-3.5 h-3.5" style={{ color: '#56e5a9', flexShrink: 0 }} />}
                  {(healNeedsEnv || healFailed) && <AlertTriangle className="w-3.5 h-3.5" style={{ color: '#e5b84a', flexShrink: 0 }} />}
                  <span style={{ fontSize: '0.73rem', color: '#d7e2ec' }}>
                    {healActive && `AI Auto-Heal ${healStatus === 'running' ? 'analyzing & fixing' : 'queued'} (attempt ${Math.max(1, selfHeal?.attempts || 1)}/${selfHeal?.maxAttempts || 3})`}
                    {healDone && `AI Auto-Heal fixed & redeployed (${selfHeal?.attempts || 1} attempt${(selfHeal?.attempts || 1) === 1 ? '' : 's'})`}
                    {healNeedsEnv && `Needs env var${(selfHeal?.requiredEnv || []).length === 1 ? '' : 's'}: ${(selfHeal?.requiredEnv || []).map((e) => e.name).join(', ')}`}
                    {healFailed && `Auto-heal stopped: ${selfHeal?.lastError || 'manual inspection required'}`}
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  {selfHeal?.agentExecutionId && (
                    <Link
                      href={`/ai-agents?session=${encodeURIComponent(selfHeal.agentExecutionId)}`}
                      className="text-xs"
                      style={{ color: '#12dce5', textDecoration: 'underline', whiteSpace: 'nowrap' }}
                    >
                      {healActive ? 'Watch AI Session' : 'View AI Session'}
                    </Link>
                  )}
                  {healNeedsEnv && (
                    <Link
                      href={`/deploy?deployment=${encodeURIComponent(deploymentId)}`}
                      className="btn-workspace btn-primary"
                      style={{ padding: '0.2rem 0.55rem', fontSize: '0.7rem', textDecoration: 'none' }}
                    >
                      Add Env Vars
                    </Link>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {actionError && (
          <div style={{ padding: '0.5rem 1.1rem', fontSize: '0.72rem', color: '#e09292', borderBottom: '1px solid var(--figma-border-strong)' }}>
            {actionError}
          </div>
        )}

        {/* Step timeline */}
        <StepTimeline steps={deployment?.steps} />

        {/* Tabs */}
        <div style={{ display: 'flex', gap: '0.4rem', padding: '0 0.9rem 0.5rem' }}>
          {[['build', 'Build log'], ['runtime', 'Runtime logs']].map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => { setTab(key); setAutoScroll(true); }}
              style={{
                padding: '0.3rem 0.8rem', fontSize: '0.72rem', borderRadius: 6, border: '1px solid',
                borderColor: tab === key ? '#12dce5' : 'var(--figma-border-strong)',
                background: tab === key ? 'rgba(18,220,229,0.08)' : 'transparent',
                color: tab === key ? '#12dce5' : '#9aaeba',
                cursor: 'pointer',
              }}
            >
              {label}
              {key === 'runtime' && deployment?.runtimeLogs ? ' ●' : ''}
            </button>
          ))}
          {inFlight && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, marginLeft: 'auto', fontSize: '0.7rem', color: '#748194' }}>
              <RefreshCw className="w-3 h-3 animate-spin" /> live
            </span>
          )}
        </div>

        {/* Log body */}
        <div style={{ flex: 1, minHeight: '14rem', padding: '0 0.9rem 0.9rem', display: 'flex' }}>
          <div ref={logRef} onScroll={onLogScroll} style={{
            flex: 1, background: '#0a0d15', border: '1px solid var(--figma-border-strong)', borderRadius: 8,
            padding: '0.7rem 0.85rem', overflow: 'auto', maxHeight: '46vh',
            fontFamily: 'var(--figma-font-mono)',
            fontSize: '0.7rem', lineHeight: 1.55, color: '#c7d2dd', whiteSpace: 'pre-wrap', wordBreak: 'break-word',
          }}>
            {!deployment && (fetchError ? `Error: ${fetchError}` : 'Loading deployment…')}
            {deployment && !logText && tab === 'build' && (
              inFlight ? 'Waiting for build output…' : 'No build output was captured for this deployment.'
            )}
            {deployment && !logText && tab === 'runtime' && (
              status === 'success'
                ? 'No runtime output yet — the app may still be starting up, or it logs nothing to stdout.'
                : 'No runtime logs — the container never started.'
            )}
            {logText}
          </div>
        </div>
      </div>
    </div>
  );
}

export default DeploymentLogsModal;
