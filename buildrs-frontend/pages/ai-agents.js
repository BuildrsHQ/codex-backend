import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Head from 'next/head';
import { useRouter } from 'next/router';
import {
  AlertCircle,
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  FileCode2,
  FileText,
  GitBranch,
  GitMerge,
  Loader2,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  Sparkles,
  Terminal,
  Wrench,
  X,
} from 'lucide-react';
import Sidebar from '../components/Sidebar';
import AuthGuard from '../components/AuthGuard';
import BuildrsMascot from '../components/BuildrsMascot';
import { LivePipelineStrip, LiveSignalWave, LiveStatusOrb } from '../components/LiveTelemetry';
import { AgentCoreGlyph, BlueprintRepoGlyph } from '../components/DashboardIcons';
import useAuthStore from '../store/authStore';
import { useCurrentCompany } from '../hooks/useCurrentCompany';
import { agentApi, apiFetch } from '../lib/api';
import useAgentExecutionRealtime from '../lib/useAgentExecutionRealtime';
import { subscribeRealtimeDomain } from '../lib/realtimeClient';
import AgentSessionDetail from '../components/AgentSessionDetail';
import s from '../styles/AiAgents.module.css';

const AGENT_SESSIONS_CACHE_PREFIX = 'buildrs-agent-sessions-lite-v1';

function readAgentSessionsSnapshot(userId) {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(`${AGENT_SESSIONS_CACHE_PREFIX}:${userId || 'anon'}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item) => item?.metadata?.startedFrom !== 'deployment-self-heal')
      : null;
  } catch {
    return null;
  }
}

function writeAgentSessionsSnapshot(userId, sessions) {
  if (typeof window === 'undefined' || !Array.isArray(sessions)) return;
  try {
    window.sessionStorage.setItem(
      `${AGENT_SESSIONS_CACHE_PREFIX}:${userId || 'anon'}`,
      JSON.stringify(sessions.slice(0, 40))
    );
  } catch {
    // storage quota unavailable
  }
}

const MODEL_PREFERENCE_KEY = 'buildrs-ai-model-preference';

const STATUS_META = {
  queued: { label: 'Queued', tone: 'neutral' },
  idle: { label: 'Idle', tone: 'neutral' },
  running: { label: 'Running', tone: 'running' },
  awaiting_review: { label: 'Awaiting review', tone: 'review' },
  awaiting_approval: { label: 'Awaiting review', tone: 'review' },
  approving: { label: 'Merging', tone: 'review' },
  approved: { label: 'Merged', tone: 'merged' },
  completed: { label: 'Merged', tone: 'merged' },
  rejected: { label: 'Rejected', tone: 'rejected' },
  cancelled: { label: 'Stopped', tone: 'rejected' },
  failed: { label: 'Failed', tone: 'rejected' },
};

const TONE_CLASS = {
  running: s.statusRunning,
  review: s.statusReview,
  merged: s.statusMerged,
  rejected: s.statusRejected,
  neutral: s.statusNeutral,
};

const REVIEWABLE = ['awaiting_review', 'awaiting_approval'];
// Runs the server is still working on. Review states wait on the user, so they
// are not "running" for polling or the Running counts.
const IN_PROGRESS = ['queued', 'idle', 'running', 'approving'];

function statusMeta(status) {
  return STATUS_META[status] || { label: status || 'Unknown', tone: 'neutral' };
}

function formatDuration(start, end, nowMs = Date.now()) {
  if (!start) return '—';
  const from = new Date(start).getTime();
  const to = end ? new Date(end).getTime() : nowMs;
  const seconds = Math.max(0, Math.round((to - from) / 1000));
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  if (hours > 0) return `${hours}h ${minutes % 60}m ${seconds % 60}s`;
  return `${minutes}m ${seconds % 60}s`;
}

// Isolated 1s timer so active sessions tick smoothly without re-rendering the
// entire page, session table, or diff viewer every second.
const LiveDuration = memo(function LiveDuration({ startedAt, endedAt, active }) {
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    if (!active || !startedAt || endedAt) return undefined;
    setTick(Date.now());
    const id = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active, startedAt, endedAt]);
  return <>{formatDuration(startedAt, endedAt, tick)}</>;
});

function formatClock(value) {
  if (!value) return '--:--:--';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '--:--:--';
  return date.toLocaleTimeString([], { hour12: false });
}

function formatMessageTime(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function isoDateTime(value) {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function formatWhen(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function endOf(execution) {
  const explicit = execution?.completedAt || execution?.approvedAt || execution?.rejectedAt || null;
  if (explicit) return explicit;
  if (['failed', 'cancelled', 'approved', 'completed', 'rejected'].includes(execution?.status)) {
    return execution?.updatedAt || null;
  }
  return null;
}

function progressOf(execution) {
  const meta = execution?.metadata || {};
  const raw = meta.progress ?? meta.percent ?? meta.completion;
  const value = Number(raw);
  if (Number.isFinite(value)) return Math.max(0, Math.min(100, Math.round(value * 10) / 10));
  const status = execution?.status;
  if (['awaiting_review', 'awaiting_approval', 'approved', 'completed', 'rejected', 'failed'].includes(status)) return 100;
  return null;
}

function filesOf(execution) {
  const byPath = new Map();
  for (const change of execution?.proposedChanges || []) {
    if (!change?.path) continue;
    byPath.set(change.path, {
      path: change.path,
      action: change.action || 'modified',
      content: change.content || '',
      diff: '',
    });
  }
  for (const file of execution?.filesChanged || []) {
    if (!file?.path) continue;
    const current = byPath.get(file.path) || { path: file.path, action: 'modified', content: '', diff: '' };
    byPath.set(file.path, {
      ...current,
      action: file.action || current.action,
      diff: file.diff || current.diff,
    });
  }
  return [...byPath.values()];
}

function normalizeAction(action) {
  const value = String(action || '').toLowerCase();
  if (['created', 'added', 'add', 'new'].includes(value)) return 'created';
  if (['deleted', 'removed', 'delete'].includes(value)) return 'deleted';
  return 'modified';
}

function inlineDiffRows(file) {
  const diff = String(file?.diff || '');
  if (!diff) {
    const type = normalizeAction(file?.action) === 'created'
      ? 'added'
      : normalizeAction(file?.action) === 'deleted'
        ? 'removed'
        : 'context';
    return String(file?.content || '').split(/\r?\n/).map((text) => ({ type, text }));
  }

  return diff.split(/\r?\n/).flatMap((line) => {
    if (
      line.startsWith('@@') ||
      line.startsWith('---') ||
      line.startsWith('+++') ||
      line.startsWith('diff ') ||
      line.startsWith('index ') ||
      line.startsWith('new file') ||
      line.startsWith('deleted file') ||
      line.startsWith('\\ No newline at end of file')
    ) return [];
    if (line.startsWith('+')) return [{ type: 'added', text: line.slice(1) }];
    if (line.startsWith('-')) return [{ type: 'removed', text: line.slice(1) }];
    return [{ type: 'context', text: line.startsWith(' ') ? line.slice(1) : line }];
  });
}

function terminalRows(execution) {
  // terminalLog is the richer stream; logs is the older plain twin. Prefer it
  // when present so worker messages are not printed twice.
  const source = execution?.terminalLog?.length
    ? execution.terminalLog.map((entry) => ({
      timestamp: entry?.timestamp,
      type: entry?.type,
      message: entry?.message || '',
      metadata: entry?.metadata || null,
    }))
    : (execution?.logs || []).map((entry) => ({
      timestamp: entry?.timestamp,
      type: 'log',
      message: entry?.message || '',
      metadata: null,
    }));
  return source
    .filter((entry) => Boolean(entry.message))
    .sort((a, b) => new Date(a.timestamp || 0) - new Date(b.timestamp || 0));
}

function actionPlanSteps(plan) {
  let text = String(plan || '').trim();
  if (!text) return [];

  const fileMarker = /^\s*(?:#{1,6}\s*)?(?:file|path|filename|filepath|target)\s*[:=]/im.exec(text);
  if (fileMarker) text = text.slice(0, fileMarker.index).trim();
  const heading = /(?:^|\n)\s*(?:#{1,4}\s*)?(?:implementation\s+plan|plan)\b\s*:?\s*/i.exec(text);
  if (heading) {
    text = text.slice(heading.index + heading[0].length).trim();
  } else if (fileMarker || text.includes('```') || text.length > 2000) {
    return [];
  }
  if (!text) return [];

  const steps = [];
  for (const line of text.split(/\r?\n/)) {
    const value = line.trim();
    if (!value || /^#{1,6}\s/.test(value)) continue;
    const marker = value.match(/^(?:[-*+]\s+|\d+[.)]\s+)/);
    if (marker) {
      steps.push(value.slice(marker[0].length).trim());
    } else if (steps.length) {
      steps[steps.length - 1] = `${steps[steps.length - 1]} ${value}`;
    }
  }
  if (steps.length) return steps.filter(Boolean).slice(0, 8);

  return text
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.replace(/^#{1,6}\s*/gm, '').trim())
    .filter(Boolean)
    .slice(0, 5);
}

function sessionPrompt(execution) {
  const description = execution?.contextSnapshot?.task?.description;
  return typeof description === 'string' ? description.trim() : '';
}

function sessionActivityState(execution, latestLog) {
  if (REVIEWABLE.includes(execution?.status)) return 'waiting';
  if (!IN_PROGRESS.includes(execution?.status) || execution?.status === 'approving') return '';
  const phase = String(latestLog?.type || '').toLowerCase();
  return ['generation', 'file_change', 'tool_start', 'tool_result', 'verification'].some((value) => phase.includes(value))
    ? 'acting'
    : 'thinking';
}

function terminalTone(type, metadata = null) {
  const value = String(type || '').toLowerCase();
  if (metadata?.outcome === 'failed') return s.terminalError;
  if (metadata?.outcome === 'not_evaluated' || metadata?.outcome === 'plan_only') return s.terminalWarn;
  if (metadata?.outcome === 'passed') return s.terminalSuccess;
  if (value.includes('error') || value.includes('fail')) return s.terminalError;
  if (value.includes('think') || value.includes('research') || value.includes('context')) return s.terminalThought;
  if (value.includes('plan')) return s.terminalPlan;
  if (value.includes('valid') || value.includes('warn') || value.includes('check')) return s.terminalWarn;
  if (value.includes('file_change') || value === 'writing_file') return s.terminalPlan;
  if (value.includes('tool_result')) return s.terminalSuccess;
  if (value.includes('tool_start')) return s.terminalPlan;
  if (value.includes('creat') || value.includes('success') || value.includes('start') || value.includes('batch') || value.includes('complete') || value === 'writing' || value === 'generation') return s.terminalSuccess;
  return '';
}

function terminalTag(type) {
  const value = String(type || '').toLowerCase();
  if (value.includes('file_change')) return 'File change';
  if (value === 'writing_file' || value === 'writing') return 'Writing file';
  if (value.includes('tool_start')) return 'Tool started';
  if (value.includes('tool_result')) return 'Tool result';
  if (value.includes('think')) return 'Thinking';
  if (value.includes('plan')) return 'Plan';
  if (value.includes('research')) return 'Research';
  if (value.includes('context')) return 'Context';
  if (value.includes('generation')) return 'Generating';
  if (value.includes('valid') || value.includes('check')) return 'Validation';
  if (value.includes('complete')) return 'Complete';
  if (value.includes('error') || value.includes('fail')) return 'Issue';
  if (value.includes('start')) return 'Started';
  return value ? value.replace(/[_-]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase()) : 'Update';
}

function canonicalCheckStatus(value) {
  const status = String(value || '').toLowerCase();
  if (status === 'passed' || status === 'pass' || status === 'success') return 'passed';
  if (status === 'failed' || status === 'fail' || status === 'error') return 'failed';
  if (status === 'running') return 'running';
  return 'not_evaluated';
}

function validationRows(result) {
  if (!result) return [];
  const rows = [];
  if (Array.isArray(result.checks)) {
    for (const check of result.checks) {
      const passed = check?.passed ?? check?.ok;
      const status = passed === true ? 'passed' : passed === false ? 'failed' : canonicalCheckStatus(check?.status);
      rows.push({
        label: check?.label || check?.name || 'Check',
        detail: check?.detail || check?.message || '',
        status,
      });
    }
  }
  if (Array.isArray(result.errors)) {
    for (const error of result.errors.slice(0, 8)) {
      rows.push({
        label: error?.file || error?.path || 'Validation error',
        detail: error?.message || String(error),
        status: 'failed',
      });
    }
  }
  if (result.command) {
    rows.push({
      label: 'Command validation',
      detail: result.command.reason || result.command.command || '',
      status: canonicalCheckStatus(result.command.status),
    });
  }
  if (Array.isArray(result.specs)) {
    for (const spec of result.specs) {
      if (spec?.success === false) {
        rows.push({
          label: `Spec: ${spec?.title || 'Specification'}`,
          detail: spec?.error || 'Verification could not run.',
          status: 'not_evaluated',
        });
        continue;
      }
      const requirements = Array.isArray(spec?.requirements) ? spec.requirements : [];
      const legacy = Array.isArray(spec?.results) ? spec.results : [];
      const statuses = requirements.length
        ? requirements.map((item) => canonicalCheckStatus(item?.status))
        : legacy.map((item) => (item?.passed === true ? 'passed' : item?.passed === false ? 'failed' : canonicalCheckStatus(item?.status)));
      const passedCount = statuses.filter((status) => status === 'passed').length;
      const failedCount = statuses.filter((status) => status === 'failed').length;
      const notEvaluatedCount = statuses.filter((status) => status === 'not_evaluated').length;
      const verdict = spec?.verdict || (failedCount ? 'fail' : notEvaluatedCount ? 'not_evaluated' : statuses.length ? 'pass' : 'not_evaluated');
      const status = verdict === 'fail' ? 'failed' : verdict === 'pass' ? 'passed' : 'not_evaluated';
      rows.push({
        label: `Spec: ${spec?.title || spec?.name || spec?.specTitle || 'Specification'}`,
        detail: statuses.length
          ? `${passedCount} passed · ${failedCount} failed · ${notEvaluatedCount} not evaluated`
          : spec?.reason || 'No executable requirements',
        status,
      });
    }
  }
  return rows;
}

function ResultPill({ status }) {
  const value = canonicalCheckStatus(status);
  const label = value === 'passed'
    ? 'Passed'
    : value === 'failed'
      ? 'Failed'
      : value === 'running'
        ? 'Running'
        : 'Not evaluated';
  const className = label === 'Passed'
    ? s.statusMerged
    : label === 'Failed'
      ? s.statusRejected
      : label === 'Running'
        ? s.statusRunning
        : s.statusNeutral;
  return <span className={`${s.statusPill} ${className}`}>{label}</span>;
}

const InlineCodeDiff = memo(function InlineCodeDiff({ file }) {
  const [copyStatus, setCopyStatus] = useState('');
  const rows = useMemo(() => inlineDiffRows(file), [file]);
  const additions = useMemo(() => rows.filter((row) => row.type === 'added').length, [rows]);
  const removals = useMemo(() => rows.filter((row) => row.type === 'removed').length, [rows]);
  const copyText = file.diff || file.content || '';

  const copyChanges = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard access is unavailable');
      await navigator.clipboard.writeText(copyText);
      setCopyStatus('Copied');
    } catch (error) {
      setCopyStatus(error.message || 'Could not copy changes');
    }
  };

  return (
    <div className={s.inlineDiff}>
      <div className={s.inlineDiffHeader}>
        <span className={s.inlineDiffPath}><FileCode2 size={13} /> {file.path}</span>
        <span className={s.inlineDiffStats}>
          <span>+{additions}</span> <span>−{removals}</span>
        </span>
        <button type="button" className={s.inlineDiffCopy} onClick={copyChanges} disabled={!copyText}>
          <Copy size={12} /> Copy
        </button>
        {copyStatus && <span className={s.inlineDiffCopyStatus} role="status">{copyStatus}</span>}
      </div>
      {file.diff && (
        <p className={s.inlineDiffCaption}>Unified diff</p>
      )}
      {!file.diff && file.content && (
        <p className={s.inlineDiffCaption}>Full file content · diff unavailable</p>
      )}
      <div className={s.inlineDiffCode} role="region" aria-label={`Changes in ${file.path}`} tabIndex={0}>
        {rows.length ? rows.map((row, index) => (
          <div
            key={`${index}-${row.type}`}
            className={`${s.inlineDiffRow} ${row.type === 'added' ? s.inlineDiffAdded : row.type === 'removed' ? s.inlineDiffRemoved : ''}`}
          >
            <span className={s.inlineDiffMarker}>{row.type === 'added' ? '+' : row.type === 'removed' ? '−' : ' '}</span>
            <span>{row.text || ' '}</span>
          </div>
        )) : <p className={s.inlineDiffEmpty}>No diff content is available for this file.</p>}
      </div>
    </div>
  );
});

function renderInlineCode(text) {
  const parts = String(text || '').split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return <code key={idx} className={s.inlineCode}>{part.slice(1, -1)}</code>;
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>;
    }
    return part;
  });
}

function parseAgentSummary(raw) {
  const text = String(raw || '').trim();
  if (!text) return { isLong: false, intro: '', sections: [], fileBlocks: [], lineCount: 0, stepCount: 0 };

  const lines = text.split(/\r?\n/);
  const hasPlanHeading = /(?:^|\n)\s*#{1,4}\s*implementation\s+plan\b/im.test(text);
  const hasFileBlocks = /(?:^|\n)\s*#{1,6}\s*(?:file|path|filename|filepath|target)\s*[:=]/im.test(text);
  const hasCodeFence = text.includes('```');
  const isLong = hasPlanHeading || hasFileBlocks || hasCodeFence || lines.length > 8 || text.length > 450;

  if (!isLong) {
    return { isLong: false, intro: text, sections: [], fileBlocks: [], lineCount: lines.length, stepCount: 0 };
  }

  // Extract intro before the first ## Implementation Plan or ### file: marker
  const splitMatch = /(?:^|\n)\s*(?:#{1,4}\s*implementation\s+plan\b|#{1,6}\s*(?:file|path|filename|filepath|target)\s*[:=])/im.exec(text);
  let intro = '';
  let body = text;
  if (splitMatch && splitMatch.index > 0) {
    intro = text.slice(0, splitMatch.index).trim();
    body = text.slice(splitMatch.index).trim();
  }

  // Extract ### file: <path> blocks with their fenced code
  const fileBlocks = [];
  const proseParts = [];
  const fileHeaderRe = /(?:^|\n)\s*#{1,6}\s*(?:file|path|filename|filepath|target)\s*[:=]\s*([^\n]+)\n+```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/gi;
  let lastIdx = 0;
  let match;
  while ((match = fileHeaderRe.exec(body)) !== null) {
    const before = body.slice(lastIdx, match.index).trim();
    if (before) proseParts.push(before);
    fileBlocks.push({
      path: match[1].trim().replace(/^`|`$/g, ''),
      lang: match[2] || '',
      code: match[3].replace(/\n$/, ''),
    });
    lastIdx = match.index + match[0].length;
  }
  const trailing = body.slice(lastIdx).trim();
  if (trailing) proseParts.push(trailing);

  const prose = proseParts.join('\n\n');
  const stepMatches = prose.match(/^\s*(?:\d+[.)]\s+|[-*+]\s+)/gm) || [];

  // Preview line: first non-heading, non-empty line from prose
  const previewLine = prose
    .split(/\r?\n/)
    .map((line) => line.replace(/^#{1,6}\s*/, '').trim())
    .find((line) => line && !/^implementation\s+plan$/i.test(line)) || '';

  return {
    isLong: true,
    hasPlanHeading,
    intro,
    prose,
    fileBlocks,
    previewLine,
    lineCount: lines.length,
    stepCount: stepMatches.length,
  };
}

function CollapsibleFileBlock({ file }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const lines = file.code.split(/\r?\n/).length;

  const copyCode = async (event) => {
    event.stopPropagation();
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(file.code);
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      }
    } catch {
      // clipboard optional
    }
  };

  return (
    <div className={s.planFileCard}>
      <button type="button" className={s.planFileHead} onClick={() => setOpen((prev) => !prev)} aria-expanded={open}>
        <span className={s.planFilePath}>
          <FileCode2 size={13} />
          {file.path}
        </span>
        <span className={s.planFileMeta}>{lines} lines</span>
        <span className={s.planFileActions}>
          <span role="button" tabIndex={0} className={s.inlineDiffCopy} onClick={copyCode} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') copyCode(e); }}>
            <Copy size={12} /> {copied ? 'Copied' : 'Copy'}
          </span>
          <ChevronDown size={14} className={`${s.planChevron} ${open ? s.planChevronOpen : ''}`} />
        </span>
      </button>
      {open && (
        <pre className={s.planFileCode}><code>{file.code}</code></pre>
      )}
    </div>
  );
}

function CollapsiblePlanSection({ parsed }) {
  const [expanded, setExpanded] = useState(false);

  const metaParts = [];
  if (parsed.stepCount > 0) metaParts.push(`${parsed.stepCount} steps`);
  if (parsed.fileBlocks.length > 0) metaParts.push(`${parsed.fileBlocks.length} files`);
  if (!metaParts.length) metaParts.push(`${parsed.lineCount} lines`);

  return (
    <div className={s.collapsiblePlan}>
      <button
        type="button"
        className={s.collapsiblePlanHead}
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
      >
        <span className={s.collapsiblePlanTitle}>
          <FileText size={14} />
          <span>{parsed.hasPlanHeading ? 'Implementation Plan' : 'Detailed Response'}</span>
          <span className={s.collapsiblePlanBadge}>{metaParts.join(' · ')}</span>
        </span>
        <span className={s.collapsiblePlanToggle}>
          <span>{expanded ? 'Hide plan' : 'Show plan'}</span>
          <ChevronDown size={15} className={`${s.planChevron} ${expanded ? s.planChevronOpen : ''}`} />
        </span>
      </button>

      {!expanded && parsed.previewLine && (
        <p className={s.collapsiblePlanPreview}>{renderInlineCode(parsed.previewLine)}</p>
      )}

      {expanded && (
        <div className={s.collapsiblePlanBody}>
          {parsed.prose && (
            <div className={s.collapsiblePlanProse}>
              {parsed.prose.split(/\r?\n/).map((line, idx) => {
                const trimmed = line.trim();
                if (!trimmed) return <div key={idx} style={{ height: 8 }} />;
                if (/^#{1,4}\s+/.test(trimmed)) {
                  return <h4 key={idx} className={s.planHeading}>{trimmed.replace(/^#{1,4}\s+/, '')}</h4>;
                }
                return <p key={idx} className={s.planParagraph}>{renderInlineCode(trimmed)}</p>;
              })}
            </div>
          )}
          {parsed.fileBlocks.length > 0 && (
            <div className={s.planFileList}>
              {parsed.fileBlocks.map((file, idx) => (
                <CollapsibleFileBlock key={`${file.path}-${idx}`} file={file} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function AgentApproachCard({ prompt, planSteps, latestLogMessage, time }) {
  return (
    <section className={s.agentApproachCard} aria-label="Agent approach summary">
      <div className={s.sessionMessageHead}>
        <h2 className={s.agentApproachTitle}><Sparkles size={15} /> Agent Reasoning <span>· Why</span></h2>
        {time && <time dateTime={isoDateTime(time)}>{formatMessageTime(time)}</time>}
      </div>
      <dl className={s.agentApproachList}>
        {prompt && (
          <div className={s.agentApproachRow}>
            <dt className={s.badgeGoal}>Goal</dt>
            <dd>{prompt}</dd>
          </div>
        )}
        {planSteps.length > 0 && (
          <div className={s.agentApproachRow}>
            <dt className={s.badgeApproach}>Approach</dt>
            <dd>{planSteps.join(' · ')}</dd>
          </div>
        )}
        {latestLogMessage && (
          <div className={s.agentApproachRow}>
            <dt className={s.badgeThought}>Final Thought</dt>
            <dd>{latestLogMessage}</dd>
          </div>
        )}
      </dl>
    </section>
  );
}

const AgentResponseCard = memo(function AgentResponseCard({ execution, files, running }) {
  const responseTime = execution.completedAt || execution.updatedAt;
  const fallbackText = running
    ? 'The agent is working on your request. Its response and code changes will appear here.'
    : 'No response summary was recorded for this session.';
  const parsed = useMemo(() => parseAgentSummary(execution.summary), [execution.summary]);

  return (
    <article className={s.sessionAgentMessage}>
      <div className={s.sessionMessageHead}>
        <div className={s.agentResponseIdentity}>
          <Sparkles size={14} className={s.agentResponseIcon} />
          <span>AI Agent</span>
          {execution.model && <span>{execution.model}</span>}
          {(execution.startedAt || execution.createdAt) && (
            <span>
              <LiveDuration
                startedAt={execution.startedAt || execution.createdAt}
                endedAt={endOf(execution)}
                active={running}
              />
            </span>
          )}
        </div>
        {formatMessageTime(responseTime) && (
          <time dateTime={isoDateTime(responseTime)}>{formatMessageTime(responseTime)}</time>
        )}
      </div>
      {!execution.summary ? (
        <p>{fallbackText}</p>
      ) : parsed.isLong ? (
        <>
          {parsed.intro && <p>{renderInlineCode(parsed.intro)}</p>}
          <CollapsiblePlanSection parsed={parsed} />
        </>
      ) : (
        <p>{renderInlineCode(parsed.intro)}</p>
      )}
      {files.map((file) => <InlineCodeDiff key={file.path} file={file} />)}
    </article>
  );
});

const SessionRow = memo(function SessionRow({ execution, onOpen }) {
  const meta = statusMeta(execution.status);
  const progress = progressOf(execution);
  const running = IN_PROGRESS.includes(execution.status);
  return (
    <button type="button" className={s.sessionRow} onClick={() => onOpen(execution._id)}>
      <div>
        <p className={s.sessionName}>{execution.taskTitle || 'Untitled session'}</p>
        <p className={s.sessionBranch}>{execution.branch || 'Branch pending'}</p>
      </div>
      <div>
        <span className={`${s.statusPill} ${TONE_CLASS[meta.tone]} inline-flex items-center gap-1.5`}>
          {running && <LiveStatusOrb color="#12dce5" size={9} />}
          {meta.label}
        </span>
      </div>
      <div className={s.progressWrap}>
        <span className={s.progressText}>{progress === null ? '—' : `${progress}%`}</span>
        <span className={s.progressTrack}>
          {progress === null ? (
            <span className={s.progressIndeterminate} />
          ) : (
            <span
              className={`${s.progressFill} ${running ? s.progressFillRunning : ''} ${meta.tone === 'merged' ? s.progressFillMerged : ''}`}
              style={{ width: `${progress}%` }}
            />
          )}
        </span>
      </div>
      <span className={`${s.muted} inline-flex items-center gap-1.5`}>
        {running && <LiveSignalWave className="h-3.5 w-3.5 shrink-0" />}
        <LiveDuration
          startedAt={execution.startedAt || execution.createdAt}
          endedAt={endOf(execution)}
          active={running}
        />
      </span>
      <ChevronRight size={16} className={s.chevron} />
    </button>
  );
});

export function formatModelName(modelId) {
  if (!modelId) return 'Claude Sonnet 3.5';
  if (
    modelId.includes('claude-sonnet-5.5') ||
    modelId.includes('claude-3-5-sonnet') ||
    modelId.includes('claude-sonnet-5')
  ) {
    return 'Claude Sonnet 3.5';
  }
  if (
    modelId.includes('claude-haiku-5.5') ||
    modelId.includes('claude-3-5-haiku') ||
    modelId.includes('claude-haiku')
  ) {
    return 'Claude Haiku 3.5';
  }
  if (
    modelId.includes('claude-3-opus') ||
    modelId.includes('claude-fable') ||
    modelId.includes('opus')
  ) {
    return 'Claude Opus 3';
  }
  if (modelId.includes('llama')) return 'Llama 3.3 70B';
  if (modelId.includes('deepseek')) return 'DeepSeek V3';
  if (modelId.includes('gemini')) return 'Gemini 2.0 Flash';
  const parts = modelId.split('/');
  const name = parts[parts.length - 1];
  return name.replace(/[-_]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export function getModelRoleDescription(modelId) {
  if (!modelId) return 'Balanced coding and multi-file reasoning engine.';
  if (modelId.includes('sonnet')) return 'Recommended · Optimal balance of precision, architecture, and coding synthesis.';
  if (modelId.includes('haiku')) return 'Ultra-fast inference · Best for quick diffs, linting checks, and AST tweaks.';
  if (modelId.includes('opus') || modelId.includes('fable')) return 'Deep reasoning · Complex structural refactors and large multi-repo analysis.';
  if (modelId.includes('ollama') || modelId.includes('lm-studio')) return 'Local BYOM · 100% private, on-device execution with zero external data transfer.';
  return 'General purpose reasoning and code generation model.';
}

export function getModelRoleBadge(modelId) {
  if (!modelId) return { label: 'Recommended', color: 'bg-cyan-500/15 text-cyan-400 border-cyan-500/30' };
  if (modelId.includes('sonnet')) return { label: 'Recommended', color: 'bg-cyan-500/15 text-cyan-400 border-cyan-500/30' };
  if (modelId.includes('haiku')) return { label: 'Fast & Efficient', color: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' };
  if (modelId.includes('opus') || modelId.includes('fable')) return { label: 'Deep Reasoning', color: 'bg-purple-500/15 text-purple-400 border-purple-500/30' };
  return { label: 'Standard', color: 'bg-slate-700/30 text-slate-300 border-slate-600/30' };
}

function ModelPicker({ current, onClose, onSave }) {
  const [providers, setProviders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState(current);
  const [activeCategory, setActiveCategory] = useState('all');

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const data = await Promise.race([
          apiFetch('/api/ai-pair/providers', { forceRefresh: true }),
          new Promise((_, reject) => setTimeout(() => reject(new Error('Provider request timed out')), 25000)),
        ]);
        if (!active) return;
        // Purge any groq provider or models completely
        const cleanProviders = (data.providers || [])
          .filter((p) => p.key !== 'groq')
          .map((p) => ({
            ...p,
            models: (p.models || [p.model])
              .filter(Boolean)
              .filter((m) => !m.toLowerCase().includes('groq')),
          }))
          .filter((p) => p.models.length > 0);

        setProviders(cleanProviders);

        // Sanitize draft if stale or groq
        const firstValid = cleanProviders[0]?.models[0]
          ? { provider: cleanProviders[0].key, model: cleanProviders[0].models[0] }
          : null;
        if (!draft || draft.provider === 'groq' || draft.model?.toLowerCase().includes('groq')) {
          setDraft(firstValid);
        }
      } catch (err) {
        if (active) setError(err.message || 'Could not load AI models');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

  const hasLocal = providers.some((p) => p.type === 'local');

  const filteredProviders = useMemo(() => {
    if (activeCategory === 'cloud') return providers.filter((p) => p.type === 'cloud' || !p.type);
    if (activeCategory === 'local') return providers.filter((p) => p.type === 'local');
    return providers;
  }, [providers, activeCategory]);

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
      role="presentation"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        className="relative flex flex-col w-full max-w-2xl max-h-[85vh] rounded-2xl border border-[#1b2b3e] bg-[#080d16] text-[#e8f3f7] shadow-[0_16px_50px_rgba(0,0,0,0.85)] overflow-hidden"
        role="dialog"
        aria-modal="true"
        aria-labelledby="model-picker-title"
      >
        {/* Modal Header */}
        <div className="flex items-start justify-between border-b border-white/[0.08] px-6 py-5 bg-[#0a111c]">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="font-mono text-[10.5px] uppercase tracking-[0.16em] text-[#12dce5] font-semibold">
                AI MODEL REGISTRY
              </span>
            </div>
            <h2 id="model-picker-title" className="text-xl font-bold text-white tracking-tight">
              Change AI Model
            </h2>
            <p className="text-[13px] text-slate-400 mt-1">
              Select the active LLM engine for agent planning, code writing, and automated task execution.
            </p>
          </div>
          <button
            type="button"
            className="flex items-center justify-center w-8 h-8 rounded-lg border border-slate-700/50 bg-slate-800/40 text-slate-400 hover:text-white hover:border-slate-600 transition cursor-pointer"
            onClick={onClose}
            aria-label="Close model picker"
          >
            <X size={16} />
          </button>
        </div>

        {/* Filter Pills */}
        <div className="flex items-center gap-2 px-6 py-3 border-b border-white/[0.05] bg-[#070c14]">
          <button
            type="button"
            className={`px-3 py-1 rounded-md text-xs font-medium transition cursor-pointer ${
              activeCategory === 'all'
                ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/40'
                : 'text-slate-400 hover:text-white border border-transparent'
            }`}
            onClick={() => setActiveCategory('all')}
          >
            All Available Models
          </button>
          <button
            type="button"
            className={`px-3 py-1 rounded-md text-xs font-medium transition cursor-pointer ${
              activeCategory === 'cloud'
                ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/40'
                : 'text-slate-400 hover:text-white border border-transparent'
            }`}
            onClick={() => setActiveCategory('cloud')}
          >
            Cloud Models
          </button>
          {hasLocal && (
            <button
              type="button"
              className={`px-3 py-1 rounded-md text-xs font-medium transition cursor-pointer ${
                activeCategory === 'local'
                  ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/40'
                  : 'text-slate-400 hover:text-white border border-transparent'
              }`}
              onClick={() => setActiveCategory('local')}
            >
              Local Models (BYOM)
            </button>
          )}
        </div>

        {/* Error Alert */}
        {error && (
          <div className="mx-6 mt-4 p-3 rounded-lg border border-red-500/30 bg-red-950/20 text-red-400 text-xs flex items-center gap-2">
            <AlertCircle size={15} />
            <span>{error}</span>
          </div>
        )}

        {/* Model Cards List */}
        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-5">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-16 gap-3 text-slate-400">
              <Loader2 size={24} className="animate-spin text-cyan-400" />
              <p className="text-xs">Fetching verified models from provider registry…</p>
            </div>
          ) : filteredProviders.length === 0 ? (
            <div className="py-12 text-center text-slate-400 text-sm">
              No matching AI models found.
            </div>
          ) : (
            filteredProviders.map((provider) => {
              const models = provider.models || [provider.model];
              const isLocal = provider.type === 'local';
              return (
                <div key={provider.key} className="space-y-2.5">
                  <div className="flex items-center justify-between pb-1 border-b border-white/[0.04]">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        {provider.name || provider.key}
                      </span>
                      <span className={`text-[10px] font-medium px-2 py-0.5 rounded-full border ${
                        isLocal
                          ? 'border-emerald-500/30 bg-emerald-950/30 text-emerald-400'
                          : 'border-cyan-500/30 bg-cyan-950/30 text-cyan-400'
                      }`}>
                        {isLocal ? 'Local / Private' : 'Cloud'}
                      </span>
                      {provider.byom && (
                        <span className="font-mono text-[9.5px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded border border-cyan-500/30 bg-cyan-500/10 text-cyan-300">
                          BYOM
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="space-y-2">
                    {models.filter(Boolean).map((model) => {
                      const isSelected = draft?.provider === provider.key && draft?.model === model;
                      const badge = getModelRoleBadge(model);
                      const friendlyName = formatModelName(model);
                      const desc = getModelRoleDescription(model);

                      return (
                        <div
                          key={`${provider.key}-${model}`}
                          className={`relative flex items-start gap-3.5 p-3.5 rounded-xl border cursor-pointer transition-all ${
                            isSelected
                              ? 'border-cyan-400/60 bg-[#091b29] shadow-[0_0_20px_rgba(18,220,229,0.12)]'
                              : 'border-[#141f2d] bg-[#070c14] hover:border-slate-700 hover:bg-[#09111b]'
                          }`}
                          onClick={() => setDraft({ provider: provider.key, model })}
                        >
                          {/* Radio Selector */}
                          <div className="mt-0.5 flex-shrink-0">
                            <span
                              className={`flex items-center justify-center w-4 h-4 rounded-full border transition ${
                                isSelected
                                  ? 'border-cyan-400 bg-cyan-400 text-slate-950'
                                  : 'border-slate-600 bg-transparent'
                              }`}
                            >
                              {isSelected && <span className="w-1.5 h-1.5 rounded-full bg-slate-950" />}
                            </span>
                          </div>

                          {/* Content */}
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <div className="flex items-center gap-2">
                                <h3 className="text-sm font-semibold text-white tracking-tight">
                                  {friendlyName}
                                </h3>
                                <code className="text-[10.5px] font-mono text-cyan-400/90 bg-cyan-950/30 px-1.5 py-0.5 rounded border border-cyan-800/30 truncate max-w-[200px] sm:max-w-none">
                                  {model}
                                </code>
                              </div>
                              <span className={`text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-md border ${badge.color}`}>
                                {badge.label}
                              </span>
                            </div>
                            <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                              {desc}
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Modal Footer */}
        <div className="flex items-center justify-between border-t border-white/[0.08] px-6 py-4 bg-[#0a111c]">
          <div className="min-w-0">
            {draft ? (
              <p className="text-xs text-slate-300 truncate">
                <span className="text-slate-500">Selected: </span>
                <span className="font-semibold text-white">{formatModelName(draft.model)}</span>
                <span className="text-slate-500 font-mono text-[11px] ml-1.5">({draft.model})</span>
              </p>
            ) : (
              <p className="text-xs text-slate-500">No model chosen</p>
            )}
          </div>
          <div className="flex items-center gap-2.5 flex-shrink-0">
            <button
              type="button"
              className="px-4 py-2 rounded-lg border border-slate-700/60 bg-transparent text-slate-300 hover:text-white hover:border-slate-600 text-xs font-semibold transition cursor-pointer"
              onClick={onClose}
            >
              Cancel
            </button>
            <button
              type="button"
              className="px-4 py-2 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-slate-950 text-xs font-bold transition shadow-[0_0_15px_rgba(18,220,229,0.3)] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              disabled={!draft}
              onClick={() => draft && onSave(draft)}
            >
              Apply Model
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function SessionDetail({ execution, liveStream = null, tab, onTab, onBack, onTweak, onRefresh, onSubmitTweak, onOpenModelPicker, selectedModel, busy, notice, error, onApprove, onReject, onCancel, onRetry }) {
  const [confirmReject, setConfirmReject] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [instruction, setInstruction] = useState('');
  const terminalListRef = useRef(null);
  const liveStreamPreRef = useRef(null);
  const meta = statusMeta(execution.status);
  const reviewable = REVIEWABLE.includes(execution.status);
  const running = IN_PROGRESS.includes(execution.status);
  const prompt = sessionPrompt(execution);
  // Stop is not offered while a merge is in flight (`approving`): cancelling
  // then would race the branch cleanup against the merge.
  const stoppable = ['queued', 'running'].includes(execution.status);
  const merged = ['approved', 'completed'].includes(execution.status);
  const rejected = execution.status === 'rejected';
  const cancelled = execution.status === 'cancelled';
  const files = useMemo(() => filesOf(execution), [execution]);
  const logs = useMemo(() => terminalRows(execution), [execution]);
  const latestLogMessage = logs.length ? logs[logs.length - 1].message : '';
  const planSteps = useMemo(
    () => actionPlanSteps(execution.plan),
    [execution.plan]
  );
  const latestLog = logs.length ? logs[logs.length - 1] : null;
  const activityState = sessionActivityState(execution, latestLog);
  const activityLabel = activityState === 'waiting'
    ? 'Waiting for review'
    : activityState === 'thinking'
      ? 'Thinking'
      : activityState === 'acting'
        ? 'Acting'
        : meta.label;
  const sessionTime = formatMessageTime(execution.createdAt || execution.startedAt);
  const followUps = (execution.tweaks || []).filter((tweak) => tweak?.instruction);

  useEffect(() => {
    if (tab === 'terminal' && running && terminalListRef.current) {
      terminalListRef.current.scrollTop = terminalListRef.current.scrollHeight;
    }
  }, [tab, running, logs.length]);

  useEffect(() => {
    if (running && liveStreamPreRef.current) {
      liveStreamPreRef.current.scrollTop = liveStreamPreRef.current.scrollHeight;
    }
  }, [running, liveStream?.preview, liveStream?.chars]);
  const checks = useMemo(() => validationRows(execution.validationResult), [execution.validationResult]);
  const failedChecks = checks.filter((check) => String(check.status).toLowerCase() === 'failed').length;
  const passedChecks = checks.filter((check) => ['passed', 'success'].includes(String(check.status).toLowerCase())).length;
  const notEvaluatedChecks = checks.filter((check) => String(check.status).toLowerCase() === 'not_evaluated').length;
  const validationLabel = running
    ? 'In progress'
    : failedChecks
      ? 'Blocked'
      : !checks.length
        ? 'Pending'
        : notEvaluatedChecks
          ? 'Needs evaluation'
          : 'All checks passed';
  const fileCount = files.length || execution.diffSummary?.filesChanged || 0;
  const submitInstruction = async (event) => {
    event.preventDefault();
    const value = instruction.trim();
    if (!value || running || busy || (!reviewable && execution.status !== 'failed')) return;
    if (await onSubmitTweak(value)) setInstruction('');
  };

  return (
    <>
      <button type="button" className={s.backLink} onClick={onBack}>
        <ArrowLeft size={18} /> Back to sessions
      </button>

      <div className={s.detailHead}>
        <div className={s.sessionHeading}>
          <div className={s.sessionTitleRow}>
            <h1 className={s.detailTitle}>{execution.taskTitle || 'Untitled session'}</h1>
            <span className={`${s.sessionStatus} ${activityState ? s[`sessionStatus_${activityState}`] : TONE_CLASS[meta.tone] || ''}`} aria-live="polite">
              <span className={s.sessionStatusDot} />
              {activityLabel}
            </span>
          </div>
          <p className={s.detailSub}>
            {execution.taskId ? `${String(execution.taskId).slice(-8).toUpperCase()} · ` : ''}
            {execution.branch || 'Branch pending'}
          </p>
        </div>
        <div className={s.detailActions}>
          {reviewable && tab !== 'diff' && <button type="button" className={s.buttonPrimary} onClick={() => onTab('diff')}><FileCode2 size={16} /> Review Now</button>}
          {reviewable && tab === 'diff' && (
            <>
              <button type="button" className={s.buttonPrimary} onClick={onApprove} disabled={busy}>
                {busy ? <Loader2 size={16} className={s.spinner} /> : <GitMerge size={16} />} Approve &amp; Merge
              </button>
              <button type="button" className={s.button} onClick={onTweak} disabled={busy}><Wrench size={15} /> Tweak</button>
              <button type="button" className={s.buttonDanger} onClick={() => setConfirmReject(true)} disabled={busy}>Reject</button>
            </>
          )}
          {running && <button type="button" className={s.buttonPrimary} onClick={onBack}>Run in Background</button>}
          {stoppable && (
            <button type="button" className={s.buttonDanger} onClick={() => setConfirmCancel(true)} disabled={busy}>
              <X size={15} /> Stop Session
            </button>
          )}
          {execution.status === 'failed' && (
            <button type="button" className={s.buttonPrimary} onClick={onRetry} disabled={busy}>
              {busy ? <Loader2 size={16} className={s.spinner} /> : <RefreshCw size={15} />} Retry
            </button>
          )}
          {!running && !reviewable && !merged && !rejected && !cancelled && execution.status !== 'failed' && (
            <button type="button" className={s.button} onClick={onRefresh} disabled={busy}>
              <RefreshCw size={15} /> Refresh
            </button>
          )}
        </div>
      </div>

      {running && (
        <div className="mb-4 rounded-xl border border-[#12dce5]/20 bg-[#0a0f1a]/90 px-4 py-3">
          <LivePipelineStrip
            stages={['Spec', 'Branch', 'Patch', 'Checks', 'Gate']}
            activeIndex={Math.min(4, Math.floor(((progressOf(execution) || 20) / 100) * 5))}
            progressPercent={progressOf(execution) || 25}
            stepText={liveStream?.message || latestLogMessage || 'Executing on isolated branch…'}
          />
        </div>
      )}

      {confirmCancel && (
        <div className={`${s.alertInfo} ${s.savedNote}`} style={{ marginTop: 18 }}>
          <strong style={{ display: 'block', marginBottom: 8 }}>Stop this session?</strong>
          Work in progress is discarded and the agent branch is cleaned up. This cannot be undone.
          <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
            <button type="button" className={s.button} onClick={() => setConfirmCancel(false)} disabled={busy}>Keep running</button>
            <button
              type="button"
              className={s.buttonDanger}
              disabled={busy}
              onClick={async () => {
                setConfirmCancel(false);
                await onCancel();
              }}
            >
              Stop session
            </button>
          </div>
        </div>
      )}

      {cancelled && (
        <div className={`${s.alertInfo} ${s.savedNote}`} style={{ marginTop: 18 }}>
          <strong style={{ display: 'block', marginBottom: 4 }}>Session stopped</strong>
          The agent is no longer working on this session.
        </div>
      )}

      {confirmReject && (
        <div className={`${s.alertInfo} ${s.savedNote}`} style={{ marginTop: 18 }}>
          <strong style={{ display: 'block', marginBottom: 8 }}>Reject this session?</strong>
          The agent branch is discarded and the task is rolled back. This cannot be undone.
          <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
            <button type="button" className={s.button} onClick={() => setConfirmReject(false)} disabled={busy}>Cancel</button>
            <button
              type="button"
              className={s.buttonDanger}
              disabled={busy}
              onClick={async () => {
                setConfirmReject(false);
                await onReject();
              }}
            >
              Reject session
            </button>
          </div>
        </div>
      )}

      {notice && <p className={s.alertSuccess}>{notice}</p>}
      {error && <p className={s.alert}>{error}</p>}

      {rejected && (
        <>
          <div className={s.rejectedBanner}>
            <h2>Session Rejected</h2>
            <p>These changes were not merged. Your main branch is unchanged.</p>
            <p>The session remains available for reference.</p>
          </div>
          <section className={s.panelFlat}>
            <h2 className={s.terminalTitle} style={{ fontSize: 22, marginBottom: 12 }}>What happens next</h2>
            {[
              ['Changes rolled back', 'The proposed changes were discarded and the agent branch cleaned up.'],
              ['Session closed', 'The agent is no longer working on this session.'],
              ['Start again when ready', 'Create a new session with updated instructions or a different approach.'],
            ].map(([title, text]) => (
              <div key={title} className={s.nextRow}>
                <p className={s.nextTitle}>{title}</p>
                <p className={s.nextText}>{text}</p>
              </div>
            ))}
          </section>
        </>
      )}

      {!rejected && (
      <>
      <div className={s.tabs} role="tablist" aria-label="Session views">
        <button type="button" role="tab" aria-selected={tab === 'terminal'} className={`${s.tab} ${tab === 'terminal' ? s.tabActive : ''}`} onClick={() => onTab('terminal')}>
          Conversation
        </button>
        <button type="button" role="tab" aria-selected={tab === 'diff'} className={`${s.tab} ${tab === 'diff' ? s.tabActive : ''}`} onClick={() => onTab('diff')}>
          Changes {fileCount ? fileCount : ''}
        </button>
        <button type="button" role="tab" aria-selected={tab === 'validation'} className={`${s.tab} ${tab === 'validation' ? s.tabActive : ''}`} onClick={() => onTab('validation')}>
          Validation
        </button>
      </div>

      {tab === 'terminal' && (
        <>
        <section className={s.sessionMessages} aria-label="Session conversation">
          {prompt ? (
            <article className={s.sessionUserMessage}>
              <div className={s.sessionMessageHead}>
                <span>You</span>
                {sessionTime && <time dateTime={isoDateTime(execution.createdAt || execution.startedAt)}>{sessionTime}</time>}
              </div>
              <p>{prompt}</p>
            </article>
          ) : (
            <article className={s.sessionUserMessage}>
              <div className={s.sessionMessageHead}><span>You</span></div>
              <p>No task description was saved for this session.</p>
            </article>
          )}

          {followUps.map((followUp, index) => (
            <article className={s.sessionUserMessage} key={`${followUp.addedAt || 'follow-up'}-${index}`}>
              <div className={s.sessionMessageHead}>
                <span>You</span>
                {formatMessageTime(followUp.addedAt) && <time dateTime={isoDateTime(followUp.addedAt)}>{formatMessageTime(followUp.addedAt)}</time>}
              </div>
              <p>{followUp.instruction}</p>
            </article>
          ))}

          {(running || latestLogMessage || liveStream) && (
            <article className={s.sessionActivityCard} aria-live="polite">
              <div className={s.sessionMessageHead}>
                <span className={s.sessionActivityTitle}>
                  <Loader2 size={15} className={running ? s.spinner : ''} />
                  Ephemeral Thought
                  {(execution.startedAt || execution.createdAt) && (
                    <span className={s.sessionActivityDuration}>
                      <LiveDuration
                        startedAt={execution.startedAt || execution.createdAt}
                        endedAt={endOf(execution)}
                        active={running}
                      />
                    </span>
                  )}
                </span>
                {(liveStream?.updatedAt || latestLog?.timestamp) && (
                  <time dateTime={isoDateTime(liveStream?.updatedAt || latestLog?.timestamp)}>
                    {formatMessageTime(liveStream?.updatedAt || latestLog?.timestamp)}
                  </time>
                )}
              </div>
              <p>{(running && liveStream?.message) || latestLogMessage || 'The agent is preparing the first progress update.'}</p>
              {running && liveStream && (liveStream.path || liveStream.chars > 0) && (
                <div className={s.liveStreamMeta}>
                  {liveStream.path && (
                    <span className={s.liveStreamFile}>
                      <FileCode2 size={12} />
                      {liveStream.path}
                    </span>
                  )}
                  {liveStream.chars > 0 && (
                    <span className={s.liveStreamChars}>
                      {liveStream.chars.toLocaleString()} chars streamed
                    </span>
                  )}
                </div>
              )}
              {running && liveStream?.preview && (
                <pre ref={liveStreamPreRef} className={s.liveStreamPreview}>
                  <code>{liveStream.preview}</code>
                  <span className={s.streamCursor} aria-hidden="true" />
                </pre>
              )}
            </article>
          )}

          {(prompt || planSteps.length > 0 || latestLogMessage) && (
            <AgentApproachCard
              prompt={prompt}
              planSteps={planSteps}
              latestLogMessage={latestLogMessage}
              time={execution.completedAt || execution.updatedAt || latestLog?.timestamp}
            />
          )}

          {(execution.summary || files.length > 0 || running) && (
            <AgentResponseCard execution={execution} files={files} running={running} />
          )}

          {planSteps.length > 0 && (
            <details className={s.sessionPlanDetails}>
              <summary>Show action plan ({planSteps.length} steps)</summary>
              <ol className={s.actionPlanList}>
                {planSteps.map((step, index) => <li className={s.actionPlanItem} key={`${index}-${step}`}><span className={s.actionPlanNumber}>{String(index + 1).padStart(2, '0')}</span><span className={s.actionPlanText}>{step}</span></li>)}
              </ol>
            </details>
          )}

          {reviewable && (
            <div className={s.sessionReviewActions}>
              <button type="button" className={s.buttonPrimary} onClick={onApprove} disabled={busy}>
                {busy ? <Loader2 size={16} className={s.spinner} /> : <GitMerge size={16} />} Approve &amp; Merge
              </button>
              <button type="button" className={s.button} onClick={onTweak} disabled={busy}><Wrench size={15} /> Open tweak form</button>
              <button type="button" className={s.buttonDanger} onClick={() => setConfirmReject(true)} disabled={busy}>Reject</button>
            </div>
          )}
        </section>

        <details className={s.sessionActivityDetails}>
          <summary>Detailed activity · {logs.length} updates</summary>
        <section className={s.panelFlat}>
          <div className={s.terminalHead}>
            <div>
              <h2 className={s.terminalTitle}>Agent activity</h2>
              <p className={s.activitySubtitle}>A timeline of progress, file changes, and checks performed.</p>
            </div>
            {running && <span className={s.liveBadge}>Live</span>}
          </div>
          <div className={s.activityOverview}>
            <section className={s.actionPlanCard} aria-label="Agent action plan">
              <div className={s.activityCardHead}>
                <div>
                  <span className={s.activityEyebrow}>Execution roadmap</span>
                  <h3 className={s.activityCardTitle}>Action plan</h3>
                </div>
                {planSteps.length > 0 && (
                  <span className={s.planCount}>{planSteps.length} steps</span>
                )}
              </div>
              {planSteps.length ? (
                <ol className={s.actionPlanList}>
                  {planSteps.map((step, index) => (
                    <li key={`${index}-${step}`} className={s.actionPlanItem}>
                      <span className={s.actionPlanNumber}>{String(index + 1).padStart(2, '0')}</span>
                      <span className={s.actionPlanText}>{step}</span>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className={s.planEmpty}>
                  {running
                    ? 'The agent is reviewing the request. A step-by-step plan will appear when available.'
                    : 'No detailed action plan was recorded for this session.'}
                </p>
              )}
            </section>
            <section className={s.currentFocusCard} aria-label="Latest session activity">
              <div className={s.activityCardHead}>
                <div>
                  <span className={s.activityEyebrow}>Latest update</span>
                  <h3 className={s.activityCardTitle}>Current focus</h3>
                </div>
                <span className={`${s.activityTag} ${terminalTone(latestLog?.type, latestLog?.metadata)}`}>
                  {latestLog ? terminalTag(latestLog.type) : meta.label}
                </span>
              </div>
              <p className={s.currentFocusText}>
                {latestLogMessage || (running
                  ? 'The agent is preparing the first progress update.'
                  : 'There are no recorded activity updates for this session.')}
              </p>
              {latestLog?.timestamp && (
                <time className={s.currentFocusTime} dateTime={isoDateTime(latestLog.timestamp)}>
                  Updated {formatClock(latestLog.timestamp)}
                </time>
              )}
            </section>
          </div>
          <div className={s.activityStreamHead}>
            <div>
              <h3 className={s.activityStreamTitle}>Progress &amp; actions</h3>
              <p className={s.activitySubtitle}>User-facing updates; private model reasoning is not shown.</p>
            </div>
            <span className={s.planCount}>{logs.length} updates</span>
          </div>
          <div ref={terminalListRef} className={s.terminalList}>
            {logs.length ? (
              logs.map((entry, index) => {
                return (
                  <div key={`${entry.timestamp}-${index}`} className={s.activityRow}>
                    <time className={s.terminalTime} dateTime={isoDateTime(entry.timestamp)}>
                      {formatClock(entry.timestamp)}
                    </time>
                    <div className={s.activityEntry}>
                      <span className={`${s.activityTag} ${terminalTone(entry.type, entry.metadata)}`}>{terminalTag(entry.type)}</span>
                      <p className={`${s.terminalMessage} ${terminalTone(entry.type, entry.metadata)}`}>{entry.message}</p>
                      {entry.metadata?.path && (
                        <span className={s.activityDetails}>File: {entry.metadata.path}</span>
                      )}
                      {entry.metadata?.tool && (
                        <span className={s.activityDetails}>Tool: {entry.metadata.tool}</span>
                      )}
                      {(entry.metadata?.provider || entry.metadata?.model) && (
                        <span className={s.activityDetails}>
                          Model: {[entry.metadata.provider, entry.metadata.model].filter(Boolean).join(' / ')}
                        </span>
                      )}
                      {entry.metadata?.specTitle && (
                        <span className={s.activityDetails}>Spec: {entry.metadata.specTitle}</span>
                      )}
                      {entry.metadata?.branch && (
                        <span className={s.activityDetails}>Branch: {entry.metadata.branch}</span>
                      )}
                      {entry.metadata?.outcome && (
                        <span className={s.activityDetails}>Result: {entry.metadata.outcome.replace(/_/g, ' ')}</span>
                      )}
                      {Number.isFinite(entry.metadata?.exitCode) && (
                        <span className={s.activityDetails}>Exit code: {entry.metadata.exitCode}</span>
                      )}
                    </div>
                  </div>
                );
              })
            ) : (
              <p className={s.muted} style={{ padding: '10px 2px' }}>
                {running
                  ? 'Connecting to the agent worker; thoughts and steps will stream here as it runs.'
                  : 'No terminal output was recorded for this session.'}
              </p>
            )}
          </div>
          <div className={s.terminalFooter}>
            <span className={`${s.statusPill} ${TONE_CLASS[meta.tone]}`}>{meta.label}</span>
            <span>
              {reviewable
                ? 'Review the changes, then approve, tweak, or reject.'
                : running
                  ? (latestLogMessage || 'The agent is thinking and preparing changes. Stop the session if you no longer need it.')
                  : cancelled
                    ? 'Session stopped by user. Start a new session to try again.'
                    : meta.label === 'Merged'
                      ? 'Changes were merged into the base branch.'
                      : execution.status === 'failed'
                        ? 'The run failed. Check the output above, then retry. The agent will reload the latest project files and run the original task again.'
                        : 'No further action is available for this session.'}
            </span>
          </div>
        </section>
        </details>

        <div className={s.sessionComposerArea}>
          <div className={s.sessionComposerMeta}>
            {reviewable && (
              <div className={s.sessionSuggestions}>
                <button type="button" className={s.sessionSuggestion} onClick={() => setInstruction('Run the test suite')} disabled={busy}>Run the test suite</button>
                <button type="button" className={s.sessionSuggestion} onClick={() => setInstruction('Explain the changes')} disabled={busy}>Explain the changes</button>
              </div>
            )}
            {(execution.model || selectedModel?.model) && (
              <button
                type="button"
                className={s.sessionModel}
                onClick={onOpenModelPicker}
                aria-label="Session model"
              >
                <span>{selectedModel?.model || execution.model}</span>
                <ChevronDown size={13} />
              </button>
            )}
          </div>
          <form className={s.sessionComposer} onSubmit={submitInstruction}>
            <textarea
              value={instruction}
              onChange={(event) => setInstruction(event.target.value)}
              placeholder={
                running
                  ? 'The agent is working…'
                  : reviewable
                    ? 'Ask agent or type @ to mention a subagent'
                    : merged
                      ? 'Session merged and complete.'
                      : cancelled
                        ? 'Session stopped.'
                        : rejected
                          ? 'Session rejected.'
                          : execution.status === 'failed'
                            ? 'Describe the fix you want and retry…'
                            : 'Ask agent or type @ to mention a subagent'
              }
              aria-label="Message the agent"
              maxLength={4000}
              disabled={busy}
              rows={1}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  submitInstruction(e);
                }
              }}
            />
            {(reviewable || execution.status === 'failed') ? (
              <button
                type="submit"
                className={s.buttonPrimary}
                disabled={!instruction.trim() || running || busy}
              >
                {busy ? <Loader2 size={15} className={s.spinner} /> : 'Execute'}
                {!busy && <span aria-hidden="true">↑</span>}
              </button>
            ) : null}
          </form>
        </div>
        </>
      )}

      {tab === 'diff' && (
        <section className={s.sessionChangesView} aria-label="Agent response and code changes">
          {files.length ? (
            <AgentResponseCard execution={execution} files={files} running={running} />
          ) : (
            <div className={s.stateBlock}>
              <FileCode2 size={26} />
              <div>
                <p style={{ margin: 0, color: '#dcebf1', fontWeight: 600 }}>
                  {running ? 'Agent is still writing code…' : 'No file changes to review'}
                </p>
                <p style={{ margin: '6px 0 0' }}>
                  {running ? 'Diff will appear as files are written.' : 'This session produced a plan or finished without edits.'}
                </p>
              </div>
            </div>
          )}
        </section>
      )}

      {tab === 'validation' && (
        <section className={s.panelFlat}>
          <div className={s.terminalHead}>
            <div>
              <h2 className={s.terminalTitle}>Validation results</h2>
              <p className={s.muted}>Approval blocks only on failed blocking checks. Not-evaluated checks are neutral and never count as failures.</p>
            </div>
            <span className={`${s.statusPill} ${running ? s.statusRunning : failedChecks ? s.statusRejected : checks.length && !notEvaluatedChecks ? s.statusMerged : s.statusNeutral}`}>
              {validationLabel}
            </span>
          </div>
          {merged && (
            <div className={s.mergedBanner}>
              <CheckCircle2 size={18} />
              <div>
                <strong>Session merged successfully</strong>
                <span>Changes are now in {execution.baseBranch || 'main'}. No further action is needed.</span>
              </div>
            </div>
          )}
          <div className={s.validationGrid}>
            <div className={s.validationTile}>
              <p className={s.validationTileLabel}>Checks passed</p>
              <p className={s.validationTileValue} style={{ color: '#12dce5' }}>{checks.length ? `${passedChecks}/${checks.length}` : '—'}</p>
            </div>
            <div className={s.validationTile}>
              <p className={s.validationTileLabel}>Failed</p>
              <p className={s.validationTileValue} style={{ color: failedChecks ? '#ff8189' : '#9ab0ba' }}>{failedChecks}</p>
            </div>
            <div className={s.validationTile}>
              <p className={s.validationTileLabel}>Not evaluated</p>
              <p className={s.validationTileValue} style={{ color: notEvaluatedChecks ? '#e5b84a' : '#9ab0ba' }}>{notEvaluatedChecks}</p>
            </div>
            <div className={s.validationTile}>
              <p className={s.validationTileLabel}>Ran at</p>
              <p className={s.validationTileValue} style={{ fontSize: 12 }}>{formatWhen(execution.validationResult?.ranAt)}</p>
            </div>
          </div>
          {checks.length ? (
            <div className={s.checkList}>
              <div className={s.checkHead}><span>Checks</span><span>Result</span></div>
              {checks.map((check, index) => (
                <div key={`${check.label}-${index}`} className={s.checkRow}>
                  <div>
                    <p className={s.checkLabel}>{check.label}</p>
                    {check.detail && <p className={s.checkDetail}>{check.detail}</p>}
                  </div>
                  <ResultPill status={check.status} />
                </div>
              ))}
            </div>
          ) : (
            <div className={s.stateBlock}>
              <AlertCircle size={24} />
              <div>
                <p style={{ margin: 0, color: '#dcebf1', fontWeight: 600 }}>
                  {running ? 'Validation runs after execution completes' : 'No validation results yet'}
                </p>
                <p style={{ margin: '6px 0 0' }}>
                  {running ? 'Review changes once the agent finishes. Approval blocks only on failed blocking checks.' : 'Start a validated session or add a spec to this workspace.'}
                </p>
              </div>
            </div>
          )}
        </section>
      )}
      </>
      )}
    </>
  );
}

function TweakSession({ execution, onBack, onSubmit, busy, error }) {
  const [instruction, setInstruction] = useState('');
  const reviewable = REVIEWABLE.includes(execution.status);
  const meta = statusMeta(execution.status);

  return (
    <>
      <button type="button" className={s.backLink} onClick={onBack}>
        <ArrowLeft size={18} /> Back to Review
      </button>
      <h1 className={s.detailTitle}>Tweak</h1>
      <p className={s.subtitle}>Make changes to agent result</p>

      <div className={s.tweakHeader}>
        <div className={s.tweakTitleRow}>
          <div>
            <h2 className={s.tweakName}>{execution.taskTitle || 'Untitled session'}</h2>
            <p className={s.branchText}>{execution.branch || 'Branch pending'}</p>
          </div>
          <span className={`${s.statusPill} ${TONE_CLASS[meta.tone]}`}>{meta.label}</span>
        </div>
      </div>

      <div className={s.formCard}>
        <h2 className={s.formTitle}>Request a tweak</h2>
        <p className={s.formSub}>Tell the agent what to change before you approve this session.</p>

        {reviewable ? (
          <div className={s.savedNote}>
            Your current changes are saved on {execution.branch || 'the agent branch'}.
            <span>The agent will update this branch and run validation again.</span>
          </div>
        ) : (
          <p className={s.alertInfo}>
            This session is {meta.label.toLowerCase()}. Tweaks can only be requested while it is awaiting review.
          </p>
        )}

        {error && <p className={s.alert}>{error}</p>}

        <label className={s.field}>
          <span className={s.fieldLabel}>What should the agent adjust?</span>
          <textarea
            className={s.textarea}
            value={instruction}
            maxLength={2000}
            onChange={(event) => setInstruction(event.target.value)}
            placeholder="Describe the changes you want, including any requirements or edge cases..."
            disabled={!reviewable || busy}
          />
          <p className={s.hint}>Be specific so the agent can make a focused update.</p>
        </label>

        <div className={s.formActions}>
          <button type="button" className={s.button} onClick={onBack} disabled={busy}>Cancel</button>
          <button
            type="button"
            className={s.buttonPrimary}
            disabled={!reviewable || busy || !instruction.trim()}
            onClick={() => onSubmit(instruction.trim())}
          >
            {busy ? <Loader2 size={16} className={s.spinner} /> : null}
            {busy ? 'Submitting…' : 'Submit'}
          </button>
        </div>
      </div>
    </>
  );
}

function AiAgentOverviewSkeleton() {
  return (
    <div className="flex min-h-[calc(100vh-4rem)] flex-col gap-5 p-6 lg:p-7" role="status" aria-label="Loading AI Agent overview">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div className="space-y-2.5">
          <div className="h-3 w-28 animate-pulse rounded bg-white/[0.07]" />
          <div className="h-8 w-56 animate-pulse rounded bg-white/[0.09]" />
          <div className="h-3.5 w-80 max-w-full animate-pulse rounded bg-white/[0.05]" />
        </div>
        <div className="flex flex-wrap gap-2.5">
          <div className="h-9 w-20 animate-pulse rounded-lg bg-[#101d2c]" />
          <div className="h-9 w-36 animate-pulse rounded-lg bg-[#101d2c]" />
          <div className="h-9 w-40 animate-pulse rounded-lg bg-[#12dce5]/25" />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((item) => (
          <div key={item} className="rounded-xl border border-white/[0.08] bg-[#101d2c]/85 px-4 py-3.5">
            <div className="flex items-center justify-between">
              <div className="h-3 w-24 animate-pulse rounded bg-white/[0.07]" />
              <div className="h-4 w-16 animate-pulse rounded-full bg-white/[0.06]" />
            </div>
            <div className="mt-3 h-6 w-12 animate-pulse rounded bg-white/[0.09]" />
            <div className="mt-2.5 h-2.5 w-28 animate-pulse rounded bg-white/[0.05]" />
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="rounded-xl border border-white/[0.08] bg-[#101d2c]/85 p-5 lg:col-span-7 space-y-4">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 animate-pulse rounded-xl bg-[#12dce5]/15" />
            <div className="space-y-2 flex-1">
              <div className="h-4 w-48 animate-pulse rounded bg-white/[0.09]" />
              <div className="h-3 w-72 max-w-full animate-pulse rounded bg-white/[0.05]" />
            </div>
          </div>
          <div className="h-20 animate-pulse rounded-lg border border-white/[0.06] bg-[#0a0d15]" />
          <div className="h-14 animate-pulse rounded-lg border border-white/[0.06] bg-[#0a0d15]" />
        </div>
        <div className="rounded-xl border border-white/[0.08] bg-[#101d2c]/85 p-5 lg:col-span-5 space-y-4">
          <div className="h-4 w-36 animate-pulse rounded bg-white/[0.08]" />
          <div className="h-28 animate-pulse rounded-lg border border-white/[0.06] bg-[#0a0d15]" />
          <div className="h-9 animate-pulse rounded-lg border border-white/[0.06] bg-[#0a0d15]" />
        </div>
      </div>

      <div className="h-48 animate-pulse rounded-xl border border-white/[0.08] bg-[#101d2c]/70" />
    </div>
  );
}

function mergeSessionRecord(existing, incoming, { isLite = false } = {}) {
  if (!existing) return incoming;
  if (!incoming) return existing;
  const existingLogs = Array.isArray(existing.terminalLog) ? existing.terminalLog : [];
  const incomingLogs = Array.isArray(incoming.terminalLog) ? incoming.terminalLog : [];
  const mergedLogs = incomingLogs.length >= existingLogs.length
    ? incomingLogs
    : existingLogs;

  const preserveFullFiles = isLite
    && Array.isArray(existing.proposedChanges)
    && existing.proposedChanges.some((item) => item && (item.diff || item.content || item.originalContent))
    && Array.isArray(incoming.proposedChanges)
    && !incoming.proposedChanges.some((item) => item && (item.diff || item.content || item.originalContent));

  return {
    ...existing,
    ...incoming,
    ...(preserveFullFiles ? { proposedChanges: existing.proposedChanges } : {}),
    terminalLog: mergedLogs,
  };
}

function AiAgentsPage() {
  const router = useRouter();
  const user = useAuthStore((state) => state.user);
  const subscription = useAuthStore((state) => state.subscription);
  const { selectedCompany, companies } = useCurrentCompany();
  const userId = user?._id || user?.id || user?.userId || null;

  const view = router.query.view;
  const sessionId = router.query.session || router.query.executionId || router.query.id;

  const [hasHydrated, setHasHydrated] = useState(false);
  const [tab, setTab] = useState('');
  const activeTab = ['terminal', 'diff', 'validation'].includes(tab) ? tab : '';
  const [tweakOpen, setTweakOpen] = useState(false);

  const cachedSessions = readAgentSessionsSnapshot(userId);
  const [sessions, setSessions] = useState(() => (Array.isArray(cachedSessions) ? cachedSessions : []));
  const [loadingSessions, setLoadingSessions] = useState(() => !Array.isArray(cachedSessions));
  const hasLoadedSessionsRef = useRef(Array.isArray(cachedSessions));
  const [liveStreamById, setLiveStreamById] = useState({});
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');

  useEffect(() => {
    setHasHydrated(true);
  }, []);

  const mergeLiteSessions = useCallback((incomingList) => {
    const filtered = (incomingList || []).filter((item) => item?.metadata?.startedFrom !== 'deployment-self-heal');
    writeAgentSessionsSnapshot(userId, filtered);
    setSessions((prev) => {
      const prevById = new Map(prev.map((item) => [String(item._id), item]));
      return filtered.map((item) => mergeSessionRecord(prevById.get(String(item._id)), item, { isLite: true }));
    });
  }, [userId]);

  const loadSessionDetail = useCallback(async (targetId, { forceRefresh = true } = {}) => {
    if (!targetId) return null;
    try {
      const data = await agentApi.session(targetId, forceRefresh ? { forceRefresh: true } : undefined);
      if (data?.execution) {
        setSessions((prev) => {
          const exists = prev.some((item) => String(item._id) === String(data.execution._id));
          if (!exists) return [data.execution, ...prev];
          return prev.map((item) => (
            String(item._id) === String(data.execution._id)
              ? mergeSessionRecord(item, data.execution, { isLite: false })
              : item
          ));
        });
        return data.execution;
      }
    } catch {
      // keep existing session snapshot on transient error
    }
    return null;
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const data = await agentApi.sessions({ lite: true, timeoutMs: 30000 });
        if (!active) return;
        if (data.success && Array.isArray(data.sessions)) {
          hasLoadedSessionsRef.current = true;
          mergeLiteSessions(data.sessions);
        } else if (!hasLoadedSessionsRef.current) {
          setSessions([]);
        }
      } catch (err) {
        if (!active) return;
        console.warn('Failed to load agent sessions:', err.message);
        if (!hasLoadedSessionsRef.current) {
          setLoadError(err.message || 'Could not load agent sessions. Please try refreshing.');
          setSessions([]);
        }
      } finally {
        if (active) setLoadingSessions(false);
      }
    })();
    return () => { active = false; };
  }, [mergeLiteSessions]);

  useEffect(() => {
    if (!sessionId) return;
    loadSessionDetail(sessionId, { forceRefresh: true });
  }, [sessionId, loadSessionDetail]);

  const refreshSessions = useCallback(async () => {
    try {
      const data = await agentApi.sessions({ lite: true, forceRefresh: true, timeoutMs: 30000 });
      if (data.success && Array.isArray(data.sessions)) {
        hasLoadedSessionsRef.current = true;
        mergeLiteSessions(data.sessions);
        setLoadError('');
      }
      if (sessionId) {
        loadSessionDetail(sessionId, { forceRefresh: true });
      }
    } catch {
      // keep previous data on error
    }
  }, [mergeLiteSessions, sessionId, loadSessionDetail]);

  const syncSessions = useCallback(async () => {
    setRefreshing(true);
    try {
      await refreshSessions();
    } finally {
      setRefreshing(false);
    }
  }, [refreshSessions]);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [model, setModel] = useState(null);
  const [showModelPicker, setShowModelPicker] = useState(false);

  // Live status arrives instantaneously via WebSocket. Individual timers tick
  // inside LiveDuration; background poll stays only as a low-frequency safety net.
  const hasWorkingSession = sessions.some((session) => IN_PROGRESS.includes(session.status));
  const hasWaitingSession = sessions.some((session) => REVIEWABLE.includes(session.status));

  useEffect(() => {
    if (!hasWorkingSession && !hasWaitingSession) return undefined;
    const interval = setInterval(() => refreshSessions(), hasWorkingSession ? 20000 : 45000);
    return () => clearInterval(interval);
  }, [refreshSessions, hasWorkingSession, hasWaitingSession]);

  useEffect(() => {
    return subscribeRealtimeDomain(['agents'], () => {
      refreshSessions();
    }, { debounceMs: 600 });
  }, [refreshSessions]);

  useAgentExecutionRealtime(
    useCallback((update) => {
      const id = String(update.executionId);
      setSessions((prev) => prev.map((item) => (
        String(item._id) === id
          ? {
              ...item,
              status: update.status,
              ...(update.completedAt ? { completedAt: update.completedAt } : {}),
              ...(update.summary ? { summary: update.summary } : {}),
            }
          : item
      )));
      if (!IN_PROGRESS.includes(update.status)) {
        setLiveStreamById((prev) => {
          if (!prev[id]) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        });
        if (String(sessionId) === id) {
          loadSessionDetail(id, { forceRefresh: true });
        }
      }
    }, [sessionId, loadSessionDetail]),
    useCallback((progress) => {
      const id = String(progress.executionId);
      const message = progress.message || progress.status;
      if (!message) return;
      const meta = progress.metadata || null;
      const ts = progress.timestamp || new Date().toISOString();

      if (progress.phase === 'stream' || ['writing_file', 'planning', 'generation', 'thinking', 'research'].includes(progress.phase)) {
        setLiveStreamById((prev) => {
          const prior = prev[id] || {};
          return {
            ...prev,
            [id]: {
              message,
              path: meta?.path !== undefined ? meta.path : prior.path,
              preview: typeof meta?.preview === 'string' ? meta.preview : prior.preview,
              chars: typeof meta?.chars === 'number' ? meta.chars : prior.chars,
              kind: meta?.kind || progress.phase,
              updatedAt: ts,
            },
          };
        });
      }

      if (progress.ephemeral || progress.phase === 'stream') return;

      setSessions((prev) => prev.map((item) => {
        if (String(item._id) !== id) return item;
        const entry = {
          timestamp: ts,
          type: progress.phase || 'progress',
          message,
          metadata: meta,
        };
        const existing = Array.isArray(item.terminalLog) ? item.terminalLog : [];
        if (
          existing.length
          && existing[existing.length - 1]?.message === message
          && existing[existing.length - 1]?.type === entry.type
          && existing[existing.length - 1]?.timestamp === entry.timestamp
        ) return item;
        return { ...item, terminalLog: [...existing, entry] };
      }));
    }, [])
  );

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(MODEL_PREFERENCE_KEY) || 'null');
      if (
        saved?.provider &&
        saved?.model &&
        saved.provider !== 'groq' &&
        !saved.model.toLowerCase().includes('groq') &&
        saved.model !== 'openai/gpt-oss-120b'
      ) {
        setModel(saved);
      } else {
        localStorage.removeItem(MODEL_PREFERENCE_KEY);
      }
    } catch {
      localStorage.removeItem(MODEL_PREFERENCE_KEY);
    }
  }, []);

  useEffect(() => {
    apiFetch('/api/ai-pair/providers')
      .then((data) => {
        const clean = (data?.providers || [])
          .filter((p) => p.key !== 'groq')
          .flatMap((p) => (p.models || [p.model]).map((m) => ({ provider: p.key, model: m })))
          .filter((item) => item.model && !item.model.toLowerCase().includes('groq'));
        if (clean.length) {
          setModel((prev) => {
            if (
              !prev ||
              prev.provider === 'groq' ||
              prev.model?.toLowerCase().includes('groq') ||
              prev.model === 'openai/gpt-oss-120b'
            ) {
              return clean[0];
            }
            return prev;
          });
        }
      })
      .catch(() => {});
  }, []);

  // Deep links such as /ai-agents?session=ID&tab=diff must open that tab, not
  // silently fall back to Terminal.
  useEffect(() => {
    const queryTab = router.query.tab;
    if (typeof queryTab === 'string' && ['terminal', 'diff', 'validation'].includes(queryTab)) {
      setTab(queryTab);
    }
  }, [router.query.tab]);

  const session = useMemo(
    () => sessions.find((item) => String(item._id) === String(sessionId)) || null,
    [sessions, sessionId]
  );

  const stats = useMemo(() => {
    const active = sessions.filter((item) => IN_PROGRESS.includes(item.status)).length;
    const awaiting = sessions.filter((item) => REVIEWABLE.includes(item.status)).length;
    const merged = sessions.filter((item) => ['approved', 'completed'].includes(item.status)).length;
    return { total: sessions.length, active, awaiting, merged };
  }, [sessions]);

  const totalFilesTouched = useMemo(
    () => sessions.reduce((total, item) => total + (filesOf(item).length || item.diffSummary?.filesChanged || 0), 0),
    [sessions]
  );

  const spotlightSession = useMemo(() => {
    if (!sessions.length) return null;
    return (
      sessions.find((item) => IN_PROGRESS.includes(item.status)) ||
      sessions.find((item) => REVIEWABLE.includes(item.status)) ||
      sessions[0]
    );
  }, [sessions]);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return sessions;
    return sessions.filter((item) =>
      `${item.taskTitle || ''} ${item.branch || ''}`.toLowerCase().includes(needle)
    );
  }, [sessions, search]);

  const openSession = useCallback((id, nextTab) => {
    setActionError('');
    setNotice('');
    setTab(nextTab || 'terminal');
    router.push({ pathname: '/ai-agents', query: { session: id, ...(nextTab ? { tab: nextTab } : {}) } });
  }, [router]);

  const approve = useCallback(async () => {
    if (!session) return;
    setBusy(true);
    setActionError('');
    setNotice('');
    try {
      const res = await agentApi.approve(session._id, session.taskId);
      setNotice(
        res?.autoDeploy?.triggered && res?.autoDeploy?.subdomain
          ? `Session approved and merged — auto-deploying ${res.autoDeploy.subdomain}.buildrshq.dev.`
          : res?.autoDeploy?.triggered
          ? 'Session approved and merged — auto-deploying project.'
          : 'Session approved and merged.'
      );
      await refreshSessions();
    } catch (err) {
      const requestId = err?.requestId || err?.data?.requestId;
      console.error('[ai-agent] approve and merge failed', {
        executionId: String(session._id),
        taskId: session.taskId ? String(session.taskId) : null,
        status: err?.status || null,
        code: err?.code || err?.data?.code || null,
        requestId: requestId || null,
        message: err?.message || 'Unknown error',
      });
      const message = err?.message || 'The session could not be approved.';
      setActionError(requestId ? `${message} (Request ID: ${requestId})` : message);
    } finally {
      setBusy(false);
    }
  }, [session, refreshSessions]);

  const reject = useCallback(async () => {
    if (!session) return;
    setBusy(true);
    setActionError('');
    setNotice('');
    try {
      await agentApi.reject(session._id, session.taskId);
      setNotice('Session rejected and the task rolled back.');
      await refreshSessions();
    } catch (err) {
      setActionError(err.message || 'The session could not be rejected.');
    } finally {
      setBusy(false);
    }
  }, [session, refreshSessions]);

  const cancelRun = useCallback(async () => {
    if (!session) return;
    setBusy(true);
    setActionError('');
    setNotice('');
    try {
      await agentApi.cancel(session._id);
      await refreshSessions();
    } catch (err) {
      setActionError(err.message || 'The session could not be stopped.');
    } finally {
      setBusy(false);
    }
  }, [session, refreshSessions]);

  const retrySession = useCallback(async () => {
    if (!session) return;
    setBusy(true);
    setActionError('');
    try {
      await agentApi.retry(session._id);
      setNotice('Retry started. The agent is loading the latest project files.');
      await refreshSessions();
    } catch (err) {
      setActionError(err.message || 'The retry could not be started.');
    } finally {
      setBusy(false);
    }
  }, [session, refreshSessions]);

  const submitTweak = useCallback(async (instruction) => {
    if (!session) return false;
    setBusy(true);
    setActionError('');
    try {
      await agentApi.tweak(session._id, session.taskId, instruction);
      setNotice('Tweak submitted. The agent will update this branch.');
      await refreshSessions();
      router.push({ pathname: '/ai-agents', query: { session: session._id } });
      return true;
    } catch (err) {
      setActionError(err.message || 'The tweak could not be submitted.');
      return false;
    } finally {
      setBusy(false);
    }
  }, [session, refreshSessions, router]);

  const saveModel = useCallback((next) => {
    setModel(next);
    try {
      localStorage.setItem(MODEL_PREFERENCE_KEY, JSON.stringify(next));
    } catch {
      // preference is optional
    }
    setShowModelPicker(false);
  }, []);

  const currentModelLabel = model?.model || 'Provider default';
  const isSessionView = Boolean(sessionId);

  useEffect(() => {
    if (router.query.view === 'start') {
      router.replace('/ai-agents');
    }
  }, [router.query.view, router]);

  if (!hasHydrated && !isSessionView) {
    return (
      <div className="min-h-screen bg-[#0f131c] p-6 lg:p-7 text-white">
        <div className="mx-auto max-w-[1600px]">
          <AiAgentOverviewSkeleton />
        </div>
      </div>
    );
  }

  const body = (() => {
    if (sessionId) {
      if (!session && loadingSessions) {
        return (
          <div className={s.page}>
            <div className={s.stateBlock}><Loader2 size={22} className={s.spinner} /> Loading session…</div>
          </div>
        );
      }
      if (!session) {
        return (
          <div className={s.page}>
            <button type="button" className={s.backLink} onClick={() => router.push('/ai-agents')}>
              <ArrowLeft size={18} /> Back to sessions
            </button>
            <div className={s.stateBlock}>
              <AlertCircle size={24} />
              <div>
                <p style={{ margin: 0, color: '#dcebf1', fontWeight: 600 }}>Session not found</p>
                <p style={{ margin: '6px 0 0' }}>It may belong to another workspace or no longer exist.</p>
              </div>
            </div>
            {loadError && <p className={s.alert}>{loadError}</p>}
          </div>
        );
      }
      return (
        <AgentSessionDetail
          execution={session}
          liveStream={liveStreamById[String(session._id)] || null}
          tab={activeTab}
          onTab={(next) => {
            setTab(next);
            router.replace({ pathname: '/ai-agents', query: { session: session._id, tab: next } }, undefined, { shallow: true });
          }}
          onBack={() => {
            setTweakOpen(false);
            router.push('/ai-agents');
          }}
          onRefresh={() => refreshSessions()}
          onRetry={retrySession}
          onSubmitTweak={submitTweak}
          onOpenModelPicker={() => setShowModelPicker(true)}
          selectedModel={model}
          busy={busy}
          notice={notice}
          error={actionError}
          onApprove={approve}
          onReject={reject}
          onCancel={cancelRun}
          tweakOpen={tweakOpen || view === 'tweak'}
          onOpenTweak={() => setTweakOpen(true)}
          onCloseTweak={() => {
            setTweakOpen(false);
            if (view === 'tweak') {
              router.replace({ pathname: '/ai-agents', query: { session: session._id } }, undefined, { shallow: true });
            }
          }}
          helpers={{
            statusMeta,
            LiveDuration,
            formatClock,
            formatMessageTime,
            isoDateTime,
            formatWhen,
            endOf,
            progressOf,
            filesOf,
            terminalRows,
            actionPlanSteps,
            sessionPrompt,
            sessionActivityState,
            terminalTag,
            validationRows,
            ResultPill,
            InlineCodeDiff,
            parseAgentSummary,
            renderInlineCode,
            REVIEWABLE,
            IN_PROGRESS,
          }}
        />
      );
    }

    if (loadingSessions && !sessions.length) {
      return <AiAgentOverviewSkeleton />;
    }

    const spotlightMeta = spotlightSession ? statusMeta(spotlightSession.status) : null;
    const spotlightProgress = spotlightSession ? progressOf(spotlightSession) : null;
    const spotlightRunning = spotlightSession ? IN_PROGRESS.includes(spotlightSession.status) : false;
    const spotlightReview = spotlightSession ? REVIEWABLE.includes(spotlightSession.status) : false;

    const statusLine = stats.active > 0
      ? { dot: 'bg-[#12dce5] animate-pulse', text: `${stats.active} active agent run${stats.active === 1 ? '' : 's'} executing on isolated branches.` }
      : stats.awaiting > 0
        ? { dot: 'bg-[#e5b84a]', text: `${stats.awaiting} completed run${stats.awaiting === 1 ? '' : 's'} awaiting your review and merge approval.` }
        : { dot: 'bg-[#56e5a9]', text: 'Agent runtime ready. Tasks run on isolated branches and never auto-merge.' };

    const kpis = [
      {
        label: 'Total Sessions',
        status: sessions.length ? 'Live sync' : 'Ready',
        dot: 'bg-[#12dce5]',
        statusClass: 'border-[#12dce5]/25 bg-[#12dce5]/10 text-[#a4edf0]',
        value: stats.total,
        hint: 'Across this workspace',
      },
      {
        label: 'Active Now',
        status: stats.active > 0 ? 'Executing' : 'Idle',
        dot: stats.active > 0 ? 'bg-[#e5b84a] animate-pulse' : 'bg-[#909cad]',
        statusClass: stats.active > 0
          ? 'border-[#e5b84a]/25 bg-[#e5b84a]/10 text-[#e5b84a]'
          : 'border-white/[0.1] bg-white/[0.04] text-[#9aaeba]',
        value: stats.active,
        hint: 'Isolated branch workers',
      },
      {
        label: 'Awaiting Review',
        status: stats.awaiting > 0 ? 'Action needed' : 'Clear',
        dot: stats.awaiting > 0 ? 'bg-[#12dce5]' : 'bg-[#56e5a9]',
        statusClass: stats.awaiting > 0
          ? 'border-[#12dce5]/25 bg-[#12dce5]/10 text-[#a4edf0]'
          : 'border-[#56e5a9]/25 bg-[#56e5a9]/10 text-[#56e5a9]',
        value: stats.awaiting,
        hint: 'Ready for diff & merge',
      },
      {
        label: 'Merged Sessions',
        status: 'Delivered',
        dot: 'bg-[#56e5a9]',
        statusClass: 'border-[#56e5a9]/25 bg-[#56e5a9]/10 text-[#56e5a9]',
        value: stats.merged,
        hint: 'Approved into base branch',
      },
    ];

    const creditInfo = subscription?.usage?.credits || null;
    const creditLimit = creditInfo?.limit;
    const creditUsed = Number(creditInfo?.used || 0);
    const creditRemaining = creditLimit === null || creditLimit === undefined
      ? null
      : Math.max(0, Number((creditInfo?.remaining ?? (creditLimit - creditUsed)).toFixed(2)));

    return (
      <div className="flex min-h-[calc(100vh-4rem)] flex-col gap-5 p-6 lg:p-7">
        {/* Header */}
        <header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <p className="mb-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-[#12dce5]">
              Build / AI Agent
            </p>
            <h1 className="text-[28px] sm:text-[32px] font-bold tracking-[-0.025em] leading-[1.15] text-white">
              AI Agent Overview
            </h1>
            <p className="mt-1.5 flex items-center gap-2 text-[13px] text-[#9aaeba]">
              <span className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${statusLine.dot}`} aria-hidden="true" />
              <span>{statusLine.text}</span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {creditInfo && (
              <button
                type="button"
                onClick={() => router.push('/billing')}
                title="View monthly AI credit usage and billing"
                className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 font-mono text-[11px] font-semibold transition ${
                  creditLimit === 0 || (creditLimit > 0 && creditRemaining <= 0)
                    ? 'border-[#ff8189]/35 bg-[#ff8189]/10 text-[#ffb3b8] hover:bg-[#ff8189]/20'
                    : creditLimit > 0 && creditRemaining <= Math.max(1, creditLimit * 0.2)
                      ? 'border-[#e5b84a]/35 bg-[#e5b84a]/10 text-[#f6d98e] hover:bg-[#e5b84a]/20'
                      : 'border-[#12dce5]/30 bg-[#12dce5]/10 text-[#a4edf0] hover:bg-[#12dce5]/20'
                }`}
              >
                <span>
                  {creditLimit === null
                    ? 'Credits: Unlimited'
                    : creditLimit === 0
                      ? '0 credits · BYOM'
                      : `${creditRemaining}/${creditLimit} credits left`}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={syncSessions}
              disabled={refreshing}
              title="Refresh agent sessions"
              className="ov-btn-outline inline-flex items-center gap-2"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin text-[#12dce5]' : ''}`} />
              <span>{refreshing ? 'Syncing' : 'Sync'}</span>
            </button>
            <button
              type="button"
              className="ov-btn-outline"
              onClick={() => setShowModelPicker(true)}
            >
              <Settings2 className="h-3.5 w-3.5 text-[#a4edf0]" />
              <span>Change AI Model</span>
            </button>
          </div>
        </header>

        {loadError && (
          <div role="alert" className="rounded-xl border border-[#ec1414]/25 bg-[#101d2c]/90 px-4 py-3 text-[13px] text-[#ec8f8f]">
            {loadError}
          </div>
        )}
        {actionError && !sessionId && (
          <div role="alert" className="rounded-xl border border-[#ec1414]/25 bg-[#101d2c]/90 px-4 py-3 text-[13px] text-[#ec8f8f]">
            {actionError}
          </div>
        )}

        {creditInfo && (creditLimit === 0 || (creditLimit > 0 && creditRemaining <= 0)) && (
          <div className="flex flex-col justify-between gap-3 rounded-2xl border border-[#e5b84a]/30 bg-[#e5b84a]/[0.07] px-5 py-3.5 sm:flex-row sm:items-center">
            <div className="text-xs">
              <p className="font-semibold text-[#f6d98e]">
                {creditLimit === 0
                  ? 'Free plan includes 0 hosted AI credits'
                  : `All ${creditLimit} monthly hosted AI credits used`}
              </p>
              <p className="mt-0.5 text-[#c7d5de]">
                Connect your own API key (BYOM) to keep running AI agents, or upgrade your plan for hosted credits.
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => setShowModelPicker(true)}
                className="rounded-xl border border-white/[0.15] bg-white/[0.06] px-3.5 py-2 text-xs font-medium text-white transition hover:bg-white/[0.12]"
              >
                Use BYOM Key
              </button>
              <button
                type="button"
                onClick={() => router.push('/billing')}
                className="rounded-xl bg-[#12dce5] px-3.5 py-2 text-xs font-semibold text-[#06131a] transition hover:bg-[#3ee7ef]"
              >
                Upgrade Plan
              </button>
            </div>
          </div>
        )}

        {/* Overview KPI Strip */}
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="AI Agent metrics">
          {kpis.map((stat) => (
            <article
              key={stat.label}
              className="rounded-xl border border-white/[0.08] bg-[#101d2c]/90 px-4 py-3.5 shadow-[0_14px_34px_rgba(0,0,0,0.16)]"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[12px] font-medium text-[#9aaeba]">{stat.label}</h2>
                <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium ${stat.statusClass}`}>
                  <span className={`h-1.5 w-1.5 rounded-full ${stat.dot}`} aria-hidden="true" />
                  {stat.status}
                </span>
              </div>
              <p className="mt-2 font-mono text-[22px] font-bold leading-none tabular-nums text-white">
                {stat.value}
              </p>
              <p className="mt-2 text-[11px] text-[#909cad]">{stat.hint}</p>
            </article>
          ))}
        </section>

        {/* Agent Command Deck */}
        <section className="grid grid-cols-1 gap-4 lg:grid-cols-12" aria-label="Agent configuration and status">
          {/* Left: Runtime & Execution Pipeline */}
          <article className="flex flex-col justify-between rounded-xl border border-white/[0.08] bg-[#101d2c]/90 p-5 shadow-[0_14px_34px_rgba(0,0,0,0.16)] lg:col-span-7">
            <div>
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#12dce5]/25 bg-[#12dce5]/[0.08]">
                    <AgentCoreGlyph className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-[15px] font-semibold tracking-tight text-white">
                      Autonomous Engineering Agent
                    </h2>
                    <p className="mt-0.5 text-[12px] text-[#9aaeba]">
                      Plans edits, writes code in isolation, runs validation checks, and opens diffs for approval.
                    </p>
                  </div>
                </div>
                <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                  stats.active > 0
                    ? 'border-[#12dce5]/30 bg-[#12dce5]/10 text-[#12dce5]'
                    : 'border-[#56e5a9]/25 bg-[#56e5a9]/10 text-[#56e5a9]'
                }`}>
                  <span className={`h-1.5 w-1.5 rounded-full ${stats.active > 0 ? 'bg-[#12dce5] animate-pulse' : 'bg-[#56e5a9]'}`} aria-hidden="true" />
                  {stats.active > 0 ? 'Executing' : 'Active'}
                </span>
              </div>

              {spotlightSession ? (
                <div className="mt-4 rounded-lg border border-white/[0.07] bg-[#0a0d15] p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#12dce5]">
                      {spotlightRunning ? 'Live execution' : spotlightReview ? 'Ready for your review' : 'Latest session'}
                    </span>
                    <span className="font-mono text-[11px] text-[#748194]">
                      {spotlightMeta?.label}
                    </span>
                  </div>
                  <div className="mt-2 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-semibold text-white">
                        {spotlightSession.taskTitle || 'Untitled session'}
                      </p>
                      <p className="mt-0.5 inline-flex max-w-full items-center gap-1.5 truncate font-mono text-[11px] text-[#909cad]">
                        <GitBranch className="h-3 w-3 shrink-0 text-[#12dce5]" />
                        <span className="truncate">{spotlightSession.branch || 'Branch pending'}</span>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => openSession(spotlightSession._id)}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#101d2c] px-3 py-1.5 text-[12px] font-medium text-[#a4edf0] transition hover:border-[#12dce5]/40 hover:text-white"
                    >
                      <span>{spotlightReview ? 'Review diff' : 'Inspect session'}</span>
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="mt-3 flex items-center gap-3">
                    <div className="h-1 flex-1 overflow-hidden rounded-full bg-white/[0.06]">
                      {spotlightProgress === null ? (
                        <div className="h-full w-2/5 animate-pulse rounded-full bg-[#12dce5]" />
                      ) : (
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            spotlightRunning ? 'bg-[#e5b84a]' : spotlightMeta?.tone === 'merged' ? 'bg-[#56e5a9]' : 'bg-[#12dce5]'
                          }`}
                          style={{ width: `${spotlightProgress}%` }}
                        />
                      )}
                    </div>
                    <span className="font-mono text-[11px] tabular-nums text-[#9aaeba]">
                      {spotlightProgress === null ? 'Running' : `${spotlightProgress}%`}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {[
                    { step: '01', title: 'Plan & Scope', detail: 'Reads repo & linked specs' },
                    { step: '02', title: 'Isolated Branch', detail: 'Edits code safely off main' },
                    { step: '03', title: 'Diff & Spec Gate', detail: 'Validates before merge' },
                  ].map((stage) => (
                    <div
                      key={stage.step}
                      className="rounded-lg border border-white/[0.06] bg-[#0a0d15] px-3 py-2.5"
                    >
                      <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#12dce5]">
                        Step {stage.step}
                      </span>
                      <p className="mt-1 text-[12px] font-semibold text-white">{stage.title}</p>
                      <p className="mt-0.5 text-[11px] text-[#909cad]">{stage.detail}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="mt-4 grid grid-cols-1 divide-y divide-white/[0.06] overflow-hidden rounded-lg border border-white/[0.07] bg-[#0a0d15] sm:grid-cols-3 sm:divide-x sm:divide-y-0">
              <div className="px-3.5 py-2.5">
                <p className="text-[10px] font-medium uppercase tracking-[0.08em] text-[#748194]">Workspace</p>
                <p className="mt-1 flex items-center gap-1.5 truncate text-[12px] font-medium text-white">
                  <BlueprintRepoGlyph className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{selectedCompany?.name || 'Personal workspace'}</span>
                </p>
              </div>
              <div className="px-3.5 py-2.5">
                <p className="text-[10px] font-medium uppercase tracking-[0.08em] text-[#748194]">Files Changed</p>
                <p className="mt-1 flex items-center gap-1.5 font-mono text-[12px] font-medium tabular-nums text-white">
                  <FileCode2 className="h-3.5 w-3.5 shrink-0 text-[#54a4f2]" />
                  <span>{totalFilesTouched} total</span>
                </p>
              </div>
              <div className="px-3.5 py-2.5">
                <p className="text-[10px] font-medium uppercase tracking-[0.08em] text-[#748194]">Merge Policy</p>
                <p className="mt-1 flex items-center gap-1.5 text-[12px] font-medium text-[#56e5a9]">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                  <span>Manual approval</span>
                </p>
              </div>
            </div>
          </article>

          {/* Right: AI Model & Connected Workflow */}
          <article className="flex flex-col justify-between rounded-xl border border-white/[0.08] bg-[#101d2c]/90 p-5 shadow-[0_14px_34px_rgba(0,0,0,0.16)] lg:col-span-5">
            <div>
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-[15px] font-semibold tracking-tight text-white">Current AI Model</h2>
                  <p className="mt-0.5 text-[12px] text-[#9aaeba]">Active engine for new sessions.</p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowModelPicker(true)}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/[0.1] bg-[#0a0d15] px-2.5 py-1 text-[11px] font-medium text-[#a4edf0] transition hover:border-[#12dce5]/40 hover:text-white"
                >
                  <Settings2 className="h-3 w-3" />
                  <span>Switch</span>
                </button>
              </div>

              <div className="mt-4 rounded-lg border border-white/[0.07] bg-[#0a0d15] p-4">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#12dce5]">
                  {model?.provider ? `${model.provider} provider` : 'Default engine'}
                </span>
                <p className="mt-1.5 truncate text-[19px] font-semibold tracking-tight text-white">
                  {currentModelLabel}
                </p>
                <p className="mt-1 text-[12px] leading-relaxed text-[#909cad]">
                  Used for planning, code generation, and validation on isolated session branches.
                </p>
                <div className="mt-3.5 flex flex-wrap gap-1.5">
                  {['Code generation', 'Multi-file diffs', 'Spec checks'].map((tag) => (
                    <span
                      key={tag}
                      className="rounded-md border border-white/[0.08] bg-[#101d2c] px-2 py-0.5 font-mono text-[10.5px] text-[#a4edf0]"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            <div className="mt-4 border-t border-white/[0.06] pt-3.5">
              <p className="mb-2 text-[10px] font-medium uppercase tracking-[0.12em] text-[#748194]">
                Connected tools
              </p>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { label: 'Specs', href: '/specs' },
                  { label: 'Tasks', href: '/tasks' },
                  { label: 'Editor', href: '/editor' },
                ].map((link) => (
                  <button
                    key={link.href}
                    type="button"
                    onClick={() => router.push(link.href)}
                    className="inline-flex items-center justify-between rounded-lg border border-white/[0.08] bg-[#0a0d15] px-2.5 py-2 text-[12px] font-medium text-[#c7d2dd] transition hover:border-[#12dce5]/35 hover:text-white"
                  >
                    <span>{link.label}</span>
                    <ArrowUpRight className="h-3 w-3 text-[#748194]" />
                  </button>
                ))}
              </div>
            </div>
          </article>
        </section>

        {/* AI Agent Sessions — existing session designs preserved */}
        <section aria-label="AI Agent Sessions">
          {sessions.length > 0 ? (
            <>
              <div className={s.sectionHead}>
                <div>
                  <h2 className={s.sectionTitle}>AI Agent Sessions</h2>
                  <p className={s.sectionCount}>{sessions.length} session{sessions.length === 1 ? '' : 's'}</p>
                </div>
                <label className={s.searchBox}>
                  <Search size={15} />
                  <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search session" aria-label="Search sessions" />
                </label>
              </div>

              <div className={s.sessionTable}>
                <div className={s.sessionTableHead}>
                  <span>Session / Branch</span>
                  <span>Status</span>
                  <span>Progress</span>
                  <span>Duration</span>
                  <span />
                </div>
                {filtered.length ? (
                  filtered.map((item) => (
                    <SessionRow key={item._id} execution={item} onOpen={openSession} />
                  ))
                ) : (
                  <div className={s.stateBlock}>No sessions match “{search}”.</div>
                )}
              </div>
            </>
          ) : (
            <>
              <div className={s.sectionHead}>
                <div>
                  <h2 className={s.sectionTitle}>AI Agent Sessions</h2>
                  <p className={s.sectionCount}>Sessions appear here when tasks are delegated to AI agents.</p>
                </div>
              </div>

              <div className={s.emptyCard}>
                <div className="mb-3 flex justify-center">
                  <BuildrsMascot
                    variant="approval"
                    size={88}
                    showSpeech
                    speechText="Staged on branch — ready for your sign-off ✓"
                  />
                </div>
                <h2 className={s.emptyTitle}>No Active Agent Sessions</h2>
                <p className={s.emptyText}>
                  AI agent sessions are automatically created when you delegate tasks from the Tasks board.
                  Delegate a task to have an agent plan, write code, and run checks.
                </p>
                <button type="button" className={s.buttonPrimary} onClick={() => router.push('/tasks')}>
                  Go to Tasks
                </button>
              </div>
            </>
          )}
        </section>
      </div>
    );
  })();

  return (
    <AuthGuard>
      <Head><title>AI Agent - BuildrsHQ</title><link rel="icon" href="/buildrs.png" /></Head>
      <div className="workspace-container min-h-screen bg-[#0f131c] text-white">
        <Sidebar user={user} subscription={subscription} headerBranch="main" />
        <main className="workspace-main min-w-0 bg-[#0f131c]">{body}</main>
      </div>
      {showModelPicker && (
        <ModelPicker current={model} onClose={() => setShowModelPicker(false)} onSave={saveModel} />
      )}
    </AuthGuard>
  );
}

export default AiAgentsPage;
