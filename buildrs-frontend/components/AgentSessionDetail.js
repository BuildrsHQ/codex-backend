import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileCode2,
  GitBranch,
  GitMerge,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Terminal,
  Wrench,
  X,
} from 'lucide-react';
import { LivePipelineStrip } from './LiveTelemetry';
import AgentTweakDrawer from './AgentTweakDrawer';

function ConfirmModal({ open, title, body, confirmLabel, cancelLabel = 'Cancel', busy, onConfirm, onCancel }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !busy) onCancel?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, busy, onCancel]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
      <div className="fixed inset-0 bg-black/65 backdrop-blur-[2px]" onClick={() => { if (!busy) onCancel?.(); }} aria-hidden="true" />
      <div className="relative z-10 w-full max-w-md rounded-2xl border border-white/[0.1] bg-[#131926] p-6 text-white shadow-2xl">
        <h3 className="text-base font-semibold text-white">{title}</h3>
        <p className="mt-2 text-sm leading-relaxed text-[#9aaeba]">{body}</p>
        <div className="mt-5 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="rounded-xl border border-white/[0.1] bg-white/[0.04] px-4 py-2 text-xs font-medium text-[#c7d5de] transition hover:bg-white/[0.08] hover:text-white disabled:opacity-40"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#ff5d6c] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#ff7481] disabled:opacity-40"
          >
            {busy && <Loader2 size={13} className="animate-spin" />}
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

const STATUS_BADGE_STYLES = {
  running: 'border-[#12dce5]/30 bg-[#12dce5]/10 text-[#a4edf0]',
  thinking: 'border-[#12dce5]/30 bg-[#12dce5]/10 text-[#a4edf0]',
  acting: 'border-[#12dce5]/30 bg-[#12dce5]/10 text-[#a4edf0]',
  waiting: 'border-[#e5b84a]/35 bg-[#e5b84a]/10 text-[#f6d98e]',
  review: 'border-[#e5b84a]/35 bg-[#e5b84a]/10 text-[#f6d98e]',
  merged: 'border-[#56e5a9]/30 bg-[#56e5a9]/10 text-[#8ff0c7]',
  success: 'border-[#56e5a9]/30 bg-[#56e5a9]/10 text-[#8ff0c7]',
  failed: 'border-[#ff8189]/35 bg-[#ff8189]/10 text-[#ffb3b8]',
  rejected: 'border-[#ff8189]/35 bg-[#ff8189]/10 text-[#ffb3b8]',
  neutral: 'border-white/[0.12] bg-white/[0.04] text-[#9aaeba]',
};

const DOT_STYLES = {
  running: 'bg-[#12dce5] animate-pulse',
  thinking: 'bg-[#12dce5] animate-pulse',
  acting: 'bg-[#12dce5] animate-pulse',
  waiting: 'bg-[#e5b84a]',
  review: 'bg-[#e5b84a]',
  merged: 'bg-[#56e5a9]',
  success: 'bg-[#56e5a9]',
  failed: 'bg-[#ff8189]',
  rejected: 'bg-[#ff8189]',
  neutral: 'bg-[#909cad]',
};

function logTagClass(type) {
  const t = String(type || '').toLowerCase();
  if (t.includes('error') || t.includes('fail')) return 'border-[#ff8189]/30 bg-[#ff8189]/10 text-[#ffb3b8]';
  if (t.includes('pass') || t.includes('complete') || t.includes('success')) return 'border-[#56e5a9]/30 bg-[#56e5a9]/10 text-[#8ff0c7]';
  if (t.includes('writ') || t.includes('patch') || t.includes('edit')) return 'border-[#12dce5]/30 bg-[#12dce5]/10 text-[#a4edf0]';
  return 'border-white/[0.1] bg-white/[0.04] text-[#9aaeba]';
}

function renderFormattedInline(text, depth = 0) {
  const input = String(text || '');
  if (!input || depth > 4) return input;

  // Match inline code (`...`), bold (**...**), or italic (*...*) without eating unmatched asterisks like `--s*`.
  const tokenRe = /(`[^`]+`|\*\*[^*]+?\*\*|\*(?!\s)[^*\n]+?(?<!\s)\*)/g;
  const nodes = [];
  let lastIndex = 0;
  let match;
  let key = 0;

  while ((match = tokenRe.exec(input)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(input.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('`') && token.endsWith('`') && token.length > 2) {
      nodes.push(
        <code
          key={`c-${depth}-${key++}`}
          className="rounded bg-white/[0.08] px-1.5 py-0.5 font-mono text-[0.85em] text-[#a4edf0]"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
      nodes.push(
        <strong key={`b-${depth}-${key++}`} className="font-semibold text-white">
          {renderFormattedInline(token.slice(2, -2), depth + 1)}
        </strong>
      );
    } else if (token.startsWith('*') && token.endsWith('*') && token.length > 2) {
      nodes.push(
        <em key={`i-${depth}-${key++}`} className="italic text-[#d4e1e8]">
          {renderFormattedInline(token.slice(1, -1), depth + 1)}
        </em>
      );
    } else {
      nodes.push(token);
    }
    lastIndex = tokenRe.lastIndex;
  }

  if (lastIndex < input.length) {
    nodes.push(input.slice(lastIndex));
  }
  return nodes.length ? nodes : input;
}

function FormattedAgentText({ text }) {
  const raw = String(text || '').trim();
  if (!raw) return null;

  const lines = raw.split(/\r?\n/);
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const codeLines = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1; // skip closing fence
      blocks.push(
        <pre
          key={`pre-${blocks.length}`}
          className="overflow-x-auto rounded-xl border border-white/[0.08] bg-[#0a0e17] p-3 font-mono text-xs leading-relaxed text-[#a4edf0]"
        >
          <code>{codeLines.join('\n')}</code>
        </pre>
      );
      continue;
    }

    // Heading (### ...)
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      blocks.push(
        <h4 key={`h-${blocks.length}`} className="pt-1 text-xs font-semibold uppercase tracking-wider text-[#a4edf0]">
          {renderFormattedInline(headingMatch[2])}
        </h4>
      );
      i += 1;
      continue;
    }

    // Bullet list (- item or * item)
    if (/^[-*+]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*+]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${blocks.length}`} className="space-y-1.5 pl-4 text-sm leading-relaxed text-[#d4e1e8] list-disc marker:text-[#12dce5]/70">
          {items.map((item, idx) => (
            <li key={idx}>{renderFormattedInline(item)}</li>
          ))}
        </ul>
      );
      continue;
    }

    // Numbered list (1. item)
    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+[.)]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ol key={`ol-${blocks.length}`} className="space-y-1.5 pl-4 text-sm leading-relaxed text-[#d4e1e8] list-decimal marker:text-[#12dce5]/80">
          {items.map((item, idx) => (
            <li key={idx}>{renderFormattedInline(item)}</li>
          ))}
        </ol>
      );
      continue;
    }

    // Regular paragraph (collect consecutive non-special lines)
    const paraLines = [];
    while (
      i < lines.length
      && lines[i].trim()
      && !lines[i].trim().startsWith('```')
      && !/^(#{1,4})\s+/.test(lines[i].trim())
      && !/^[-*+]\s+/.test(lines[i].trim())
      && !/^\d+[.)]\s+/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    blocks.push(
      <p key={`p-${blocks.length}`} className="text-sm leading-relaxed text-[#dcebf1]">
        {renderFormattedInline(paraLines.join(' '))}
      </p>
    );
  }

  return <div className="space-y-2.5">{blocks}</div>;
}

export default function AgentSessionDetail({
  execution,
  liveStream = null,
  tab = 'diff',
  onTab,
  onBack,
  onRefresh,
  onSubmitTweak,
  onOpenModelPicker,
  selectedModel,
  busy = false,
  notice = '',
  error = '',
  onApprove,
  onReject,
  onCancel,
  onRetry,
  tweakOpen = false,
  onOpenTweak,
  onCloseTweak,
  helpers,
}) {
  const {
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
    REVIEWABLE,
    IN_PROGRESS,
  } = helpers;

  const [confirmReject, setConfirmReject] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [selectedFilePath, setSelectedFilePath] = useState(null);
  const [planExpanded, setPlanExpanded] = useState(true);
  const terminalListRef = useRef(null);
  const liveStreamPreRef = useRef(null);

  const meta = statusMeta(execution.status);
  const reviewable = REVIEWABLE.includes(execution.status);
  const running = IN_PROGRESS.includes(execution.status);
  const stoppable = ['queued', 'running'].includes(execution.status);
  const merged = ['approved', 'completed'].includes(execution.status);
  const rejected = execution.status === 'rejected';
  const cancelled = execution.status === 'cancelled';
  const failed = execution.status === 'failed';

  const prompt = sessionPrompt(execution);
  const files = useMemo(() => filesOf(execution), [execution, filesOf]);
  const logs = useMemo(() => terminalRows(execution), [execution, terminalRows]);
  const planSteps = useMemo(() => actionPlanSteps(execution.plan), [execution.plan, actionPlanSteps]);
  const checks = useMemo(() => validationRows(execution.validationResult), [execution.validationResult, validationRows]);
  const parsedSummary = useMemo(() => parseAgentSummary(execution.summary), [execution.summary, parseAgentSummary]);

  const summaryBody = useMemo(() => {
    const parts = [parsedSummary?.intro, parsedSummary?.prose].filter(Boolean);
    if (parts.length) return parts.join('\n\n');
    return execution.summary ? String(execution.summary).trim() : '';
  }, [parsedSummary, execution.summary]);

  const latestLog = logs.length ? logs[logs.length - 1] : null;
  const latestLogMessage = latestLog ? latestLog.message : '';
  const activityState = sessionActivityState(execution, latestLog);
  const activityLabel = activityState === 'waiting'
    ? 'Waiting for review'
    : activityState === 'thinking'
      ? 'Thinking'
      : activityState === 'acting'
        ? 'Working'
        : meta.label;

  const badgeToneKey = activityState || meta.tone || 'neutral';
  const sessionTime = formatMessageTime(execution.createdAt || execution.startedAt);
  const followUps = (execution.tweaks || []).filter((tweak) => tweak?.instruction);

  const failedChecks = checks.filter((c) => String(c.status).toLowerCase() === 'failed').length;
  const passedChecks = checks.filter((c) => ['passed', 'success'].includes(String(c.status).toLowerCase())).length;
  const notEvaluatedChecks = checks.filter((c) => String(c.status).toLowerCase() === 'not_evaluated').length;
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
  const totalAdded = files.reduce((acc, f) => acc + (Number(f.addedLines ?? f.additions) || 0), 0);
  const totalRemoved = files.reduce((acc, f) => acc + (Number(f.removedLines ?? f.deletions) || 0), 0);

  // Default inspector tab: Changes when files exist or reviewable, Logs when running with no files yet.
  const inspectorTab = ['diff', 'validation', 'terminal'].includes(tab)
    ? tab
    : (running && files.length === 0 ? 'terminal' : 'diff');

  useEffect(() => {
    if (inspectorTab === 'terminal' && running && terminalListRef.current) {
      terminalListRef.current.scrollTop = terminalListRef.current.scrollHeight;
    }
  }, [inspectorTab, running, logs.length]);

  useEffect(() => {
    if (running && liveStreamPreRef.current) {
      liveStreamPreRef.current.scrollTop = liveStreamPreRef.current.scrollHeight;
    }
  }, [running, liveStream?.preview, liveStream?.chars]);

  useEffect(() => {
    if (!running && planSteps.length > 4) {
      setPlanExpanded(false);
    } else {
      setPlanExpanded(true);
    }
  }, [running, planSteps.length, execution._id]);

  const handleFileJump = (filePath) => {
    setSelectedFilePath(filePath);
    onTab?.('diff');
  };

  const visibleFiles = selectedFilePath
    ? files.filter((f) => (f.path || f.filePath || f.name) === selectedFilePath)
    : files;

  return (
    <div className="mx-auto flex max-w-[1600px] flex-col gap-5 px-4 py-6 sm:px-6 lg:px-7">
      {/* Top Navigation & Session Header */}
      <div className="flex flex-col gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex w-fit items-center gap-1.5 text-xs font-medium text-[#8fa3b0] transition hover:text-white"
        >
          <ArrowLeft size={15} />
          Back to sessions
        </button>

        <div className="flex flex-col justify-between gap-4 rounded-2xl border border-white/[0.08] bg-[#131926]/90 px-5 py-4 lg:flex-row lg:items-center">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="truncate text-lg font-semibold tracking-tight text-white sm:text-xl">
                {execution.taskTitle || 'Untitled session'}
              </h1>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${STATUS_BADGE_STYLES[badgeToneKey] || STATUS_BADGE_STYLES.neutral}`}
                aria-live="polite"
              >
                <span className={`h-1.5 w-1.5 rounded-full ${DOT_STYLES[badgeToneKey] || DOT_STYLES.neutral}`} />
                {activityLabel}
              </span>
              {(execution.startedAt || execution.createdAt) && (
                <span className="rounded-md border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 font-mono text-[11px] text-[#9aaeba]">
                  <LiveDuration
                    startedAt={execution.startedAt || execution.createdAt}
                    endedAt={endOf(execution)}
                    active={running}
                  />
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#8fa3b0]">
              {execution.taskId && (
                <span className="font-mono text-[11px] text-[#6d808d]">
                  #{String(execution.taskId).slice(-8).toUpperCase()}
                </span>
              )}
              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[#b9cad5]">
                <GitBranch size={12} className="text-[#12dce5]" />
                {execution.branch || 'Branch pending'}
                {execution.baseBranch ? ` → ${execution.baseBranch}` : ''}
              </span>
              {(execution.model || selectedModel?.model) && (
                <button
                  type="button"
                  onClick={onOpenModelPicker}
                  className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 text-[11px] text-[#b9cad5] transition hover:border-white/[0.18] hover:text-white"
                >
                  <span>{selectedModel?.model || execution.model}</span>
                  <ChevronDown size={11} />
                </button>
              )}
              {Number.isFinite(Number(execution.creditsCharged)) && Number(execution.creditsCharged) > 0 && (
                <span className="rounded-md border border-[#12dce5]/25 bg-[#12dce5]/10 px-2 py-0.5 font-mono text-[11px] text-[#a4edf0]">
                  {Number(execution.creditsCharged)} credit{Number(execution.creditsCharged) === 1 ? '' : 's'} burned
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {running && (
              <button
                type="button"
                onClick={onBack}
                className="rounded-xl border border-white/[0.1] bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-[#d4e1e8] transition hover:bg-white/[0.08] hover:text-white"
              >
                Run in Background
              </button>
            )}
            {stoppable && (
              <button
                type="button"
                onClick={() => setConfirmCancel(true)}
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#ff8189]/35 bg-[#ff8189]/10 px-3.5 py-2 text-xs font-medium text-[#ffb3b8] transition hover:bg-[#ff8189]/20 disabled:opacity-40"
              >
                <X size={14} /> Stop Session
              </button>
            )}
            {failed && (
              <>
                <button
                  type="button"
                  onClick={onOpenTweak}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.12] bg-white/[0.05] px-3.5 py-2 text-xs font-medium text-white transition hover:bg-white/[0.1] disabled:opacity-40"
                >
                  <Wrench size={14} /> Tweak &amp; Fix
                </button>
                <button
                  type="button"
                  onClick={onRetry}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#12dce5] px-4 py-2 text-xs font-semibold text-[#06131a] transition hover:bg-[#3ee7ef] disabled:opacity-40"
                >
                  {busy ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
                  Retry Run
                </button>
              </>
            )}
            {!running && !reviewable && !merged && !rejected && !cancelled && !failed && (
              <button
                type="button"
                onClick={onRefresh}
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-[#d4e1e8] transition hover:bg-white/[0.08]"
              >
                <RefreshCw size={14} /> Refresh
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Live Pipeline Strip while running */}
      {running && (
        <div className="rounded-xl border border-[#12dce5]/20 bg-[#0a0f1a]/90 px-4 py-3">
          <LivePipelineStrip
            stages={['Spec', 'Branch', 'Patch', 'Checks', 'Gate']}
            activeIndex={Math.min(4, Math.floor(((progressOf(execution) || 20) / 100) * 5))}
            progressPercent={progressOf(execution) || 25}
            stepText={String(liveStream?.message || latestLogMessage || 'Executing on isolated branch…').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1')}
          />
        </div>
      )}

      {/* Sticky Review Decision Bar when awaiting review */}
      {reviewable && (
        <div className="flex flex-col justify-between gap-3 rounded-2xl border border-[#12dce5]/30 bg-gradient-to-r from-[#12dce5]/[0.08] via-[#131926] to-[#131926] px-5 py-3.5 sm:flex-row sm:items-center">
          <div className="flex items-center gap-3 text-xs">
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#12dce5]/15 text-[#12dce5]">
              <ShieldCheck size={16} />
            </span>
            <div>
              <p className="font-semibold text-white">
                Ready for review
                {fileCount > 0 && (
                  <span className="ml-2 font-normal text-[#b9cad5]">
                    · {fileCount} file{fileCount === 1 ? '' : 's'}
                    {(totalAdded > 0 || totalRemoved > 0) && (
                      <span className="ml-1.5 font-mono text-[11px]">
                        <span className="text-[#56e5a9]">+{totalAdded}</span>{' '}
                        <span className="text-[#ff8189]">-{totalRemoved}</span>
                      </span>
                    )}
                  </span>
                )}
              </p>
              <p className="mt-0.5 text-[#8fa3b0]">
                {failedChecks > 0
                  ? `${failedChecks} validation check${failedChecks === 1 ? '' : 's'} failed — tweak or review before merging.`
                  : checks.length > 0
                    ? `${passedChecks}/${checks.length} validation checks passed · Target: ${execution.baseBranch || 'main'}`
                    : `Target branch: ${execution.baseBranch || 'main'}`}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setConfirmReject(true)}
              disabled={busy}
              className="rounded-xl border border-[#ff8189]/35 bg-[#ff8189]/10 px-3.5 py-2 text-xs font-medium text-[#ffb3b8] transition hover:bg-[#ff8189]/20 disabled:opacity-40"
            >
              Reject
            </button>
            <button
              type="button"
              onClick={onOpenTweak}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.15] bg-white/[0.06] px-3.5 py-2 text-xs font-medium text-white transition hover:bg-white/[0.12] disabled:opacity-40"
            >
              <Wrench size={14} /> Tweak
            </button>
            <button
              type="button"
              onClick={onApprove}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#12dce5] px-4 py-2 text-xs font-semibold text-[#06131a] transition hover:bg-[#3ee7ef] disabled:opacity-40"
            >
              {busy ? <Loader2 size={14} className="animate-spin" /> : <GitMerge size={14} />}
              Approve &amp; Merge
            </button>
          </div>
        </div>
      )}

      {/* Terminal outcome banners */}
      {merged && (
        <div className="flex items-center gap-3 rounded-xl border border-[#56e5a9]/30 bg-[#56e5a9]/10 px-4 py-3 text-xs text-[#b8f7dc]">
          <CheckCircle2 size={17} className="shrink-0 text-[#56e5a9]" />
          <div>
            <strong className="font-semibold text-white">Session merged into {execution.baseBranch || 'main'}.</strong>{' '}
            <span>All approved changes are now on the base branch.</span>
          </div>
        </div>
      )}

      {cancelled && (
        <div className="rounded-xl border border-white/[0.1] bg-white/[0.03] px-4 py-3 text-xs text-[#9aaeba]">
          <strong className="font-semibold text-white">Session stopped.</strong> The agent is no longer working on this branch.
        </div>
      )}

      {rejected && (
        <div className="rounded-xl border border-[#ff8189]/30 bg-[#ff8189]/10 px-4 py-3 text-xs text-[#ffc5c9]">
          <strong className="font-semibold text-white">Session rejected.</strong> Proposed changes were discarded and{' '}
          <code className="rounded bg-black/25 px-1 py-0.5">{execution.baseBranch || 'main'}</code> remains unchanged.
        </div>
      )}

      {notice && (
        <div className="rounded-xl border border-[#56e5a9]/30 bg-[#56e5a9]/10 px-4 py-2.5 text-xs text-[#9ff3cf]">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-[#ff8189]/35 bg-[#ff8189]/10 px-4 py-2.5 text-xs text-[#ffb3b8]">
          {error}
        </div>
      )}

      {/* 2-Pane Agent Workbench */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
        {/* LEFT PANE: Read-only Narrative & Timeline (NO chat composer) */}
        <section className="space-y-4 lg:col-span-5" aria-label="Run summary and timeline">
          {/* Task Brief */}
          <div className="rounded-2xl border border-white/[0.08] bg-[#131926] p-5">
            <div className="mb-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[#7f93a1]">
              <span>Task Brief</span>
              {sessionTime && (
                <time className="font-normal normal-case text-[#6d808d]" dateTime={isoDateTime(execution.createdAt || execution.startedAt)}>
                  {sessionTime}
                </time>
              )}
            </div>
            <p className="whitespace-pre-wrap text-sm leading-relaxed text-[#dcebf1]">
              {prompt || 'No task description was saved for this session.'}
            </p>
          </div>

          {/* Past Tweaks (read-only history) */}
          {followUps.length > 0 && (
            <div className="rounded-2xl border border-white/[0.08] bg-[#131926] p-5">
              <div className="mb-3 flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#7f93a1]">
                  Tweak Requests ({followUps.length})
                </span>
              </div>
              <div className="space-y-2.5">
                {followUps.map((followUp, index) => (
                  <div
                    key={`${followUp.addedAt || 'tweak'}-${index}`}
                    className="rounded-xl border border-white/[0.06] bg-white/[0.025] px-3.5 py-2.5"
                  >
                    <div className="mb-1 flex items-center justify-between text-[11px] text-[#7f93a1]">
                      <span className="font-mono text-[#12dce5]">Round {index + 1}</span>
                      {formatMessageTime(followUp.addedAt) && (
                        <time dateTime={isoDateTime(followUp.addedAt)}>{formatMessageTime(followUp.addedAt)}</time>
                      )}
                    </div>
                    <p className="text-xs leading-relaxed text-[#d4e1e8]">{followUp.instruction}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Live Status Card (only while running) */}
          {running && (
            <div className="rounded-2xl border border-[#12dce5]/25 bg-[#0f1824] p-5" aria-live="polite">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#a4edf0]">
                  <Loader2 size={14} className="animate-spin text-[#12dce5]" />
                  <span>Agent in progress</span>
                </div>
                {(liveStream?.updatedAt || latestLog?.timestamp) && (
                  <time className="text-[11px] text-[#7f93a1]" dateTime={isoDateTime(liveStream?.updatedAt || latestLog?.timestamp)}>
                    {formatMessageTime(liveStream?.updatedAt || latestLog?.timestamp)}
                  </time>
                )}
              </div>
              <p className="mt-2 text-sm text-[#dcebf1]">
                {renderFormattedInline(liveStream?.message || latestLogMessage || 'Preparing next step on isolated branch…')}
              </p>
              {liveStream?.path && (
                <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 font-mono text-[11px] text-[#12dce5]">
                  <FileCode2 size={12} />
                  {liveStream.path}
                </div>
              )}
              {liveStream?.preview && (
                <pre
                  ref={liveStreamPreRef}
                  className="mt-3 max-h-40 overflow-auto rounded-xl border border-white/[0.07] bg-[#0a0e17] p-3 font-mono text-[11px] leading-relaxed text-[#9fd7df]"
                >
                  <code>{liveStream.preview}</code>
                </pre>
              )}
            </div>
          )}

          {/* Canonical Action Plan (rendered once) */}
          {planSteps.length > 0 && (
            <div className="rounded-2xl border border-white/[0.08] bg-[#131926] p-5">
              <button
                type="button"
                onClick={() => setPlanExpanded((v) => !v)}
                className="flex w-full items-center justify-between text-left"
              >
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#7f93a1]">
                  Action Plan · {planSteps.length} step{planSteps.length === 1 ? '' : 's'}
                </span>
                {planExpanded ? <ChevronDown size={15} className="text-[#7f93a1]" /> : <ChevronRight size={15} className="text-[#7f93a1]" />}
              </button>
              {planExpanded && (
                <ol className="mt-3 space-y-2">
                  {planSteps.map((step, index) => (
                    <li key={`${index}-${step}`} className="flex items-start gap-2.5 text-xs leading-relaxed text-[#c7d5de]">
                      <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-white/[0.08] bg-white/[0.04] font-mono text-[10px] text-[#12dce5]">
                        {String(index + 1).padStart(2, '0')}
                      </span>
                      <span>{renderFormattedInline(step)}</span>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          )}

          {/* Agent Summary (prose + clickable file pills that focus the right pane) */}
          {(execution.summary || files.length > 0) && (
            <div className="rounded-2xl border border-white/[0.08] bg-[#131926] p-5">
              <div className="mb-2.5 flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#7f93a1]">
                  Agent Summary
                </span>
                {execution.completedAt && (
                  <span className="text-[11px] text-[#6d808d]">{formatWhen(execution.completedAt)}</span>
                )}
              </div>

              {summaryBody ? (
                <FormattedAgentText text={summaryBody} />
              ) : (
                <p className="text-sm text-[#8fa3b0]">
                  {running
                    ? 'A summary will appear once the agent finishes this run.'
                    : `Modified ${fileCount} file${fileCount === 1 ? '' : 's'} on ${execution.branch || 'the agent branch'}.`}
                </p>
              )}

              {files.length > 0 && (
                <div className="mt-4 border-t border-white/[0.06] pt-3">
                  <p className="mb-2 text-[11px] font-medium text-[#7f93a1]">Touched files (click to inspect)</p>
                  <div className="flex flex-wrap gap-1.5">
                    {files.map((file) => {
                      const filePath = file.path || file.filePath || file.name;
                      if (!filePath) return null;
                      const active = selectedFilePath === filePath && inspectorTab === 'diff';
                      return (
                        <button
                          key={filePath}
                          type="button"
                          onClick={() => handleFileJump(filePath)}
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-[11px] transition ${
                            active
                              ? 'border-[#12dce5]/50 bg-[#12dce5]/15 text-white'
                              : 'border-white/[0.08] bg-white/[0.03] text-[#b9cad5] hover:border-white/[0.18] hover:text-white'
                          }`}
                        >
                          <FileCode2 size={11} className="text-[#12dce5]" />
                          {filePath.split('/').pop()}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        {/* RIGHT PANE: Artifact & Verification Inspector */}
        <section className="rounded-2xl border border-white/[0.08] bg-[#131926] lg:col-span-7" aria-label="Session inspector">
          {/* Inspector Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] px-4 py-3 sm:px-5">
            <div className="flex items-center gap-1.5" role="tablist" aria-label="Inspector views">
              <button
                type="button"
                role="tab"
                aria-selected={inspectorTab === 'diff'}
                onClick={() => onTab?.('diff')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  inspectorTab === 'diff'
                    ? 'bg-[#12dce5]/15 text-[#a4edf0] border border-[#12dce5]/30'
                    : 'text-[#8fa3b0] hover:bg-white/[0.04] hover:text-white border border-transparent'
                }`}
              >
                <FileCode2 size={14} />
                Changes
                {fileCount > 0 && (
                  <span className="rounded-md bg-white/[0.08] px-1.5 py-0.2 font-mono text-[10px] text-white">
                    {fileCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={inspectorTab === 'validation'}
                onClick={() => onTab?.('validation')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  inspectorTab === 'validation'
                    ? 'bg-[#12dce5]/15 text-[#a4edf0] border border-[#12dce5]/30'
                    : 'text-[#8fa3b0] hover:bg-white/[0.04] hover:text-white border border-transparent'
                }`}
              >
                <ShieldCheck size={14} />
                Checks
                {checks.length > 0 && (
                  <span
                    className={`rounded-md px-1.5 py-0.2 font-mono text-[10px] ${
                      failedChecks > 0 ? 'bg-[#ff8189]/20 text-[#ffb3b8]' : 'bg-[#56e5a9]/20 text-[#8ff0c7]'
                    }`}
                  >
                    {passedChecks}/{checks.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={inspectorTab === 'terminal'}
                onClick={() => onTab?.('terminal')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  inspectorTab === 'terminal'
                    ? 'bg-[#12dce5]/15 text-[#a4edf0] border border-[#12dce5]/30'
                    : 'text-[#8fa3b0] hover:bg-white/[0.04] hover:text-white border border-transparent'
                }`}
              >
                <Terminal size={14} />
                Logs
                {logs.length > 0 && (
                  <span className="rounded-md bg-white/[0.08] px-1.5 py-0.2 font-mono text-[10px] text-[#c7d5de]">
                    {logs.length}
                  </span>
                )}
              </button>
            </div>

            {inspectorTab === 'diff' && selectedFilePath && (
              <button
                type="button"
                onClick={() => setSelectedFilePath(null)}
                className="text-[11px] font-medium text-[#12dce5] hover:underline"
              >
                Show all {files.length} files
              </button>
            )}
          </div>

          {/* Inspector Body */}
          <div className="p-4 sm:p-5">
            {inspectorTab === 'diff' && (
              <div className="space-y-4">
                {visibleFiles.length > 0 ? (
                  visibleFiles.map((file, idx) => (
                    <InlineCodeDiff key={file.path || file.filePath || idx} file={file} />
                  ))
                ) : (
                  <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-white/[0.08] bg-white/[0.015] px-6 py-12 text-center">
                    <FileCode2 size={28} className="mb-3 text-[#6d808d]" />
                    <p className="text-sm font-semibold text-[#dcebf1]">
                      {running ? 'Agent is still writing code…' : 'No file changes to review'}
                    </p>
                    <p className="mt-1 max-w-sm text-xs text-[#8fa3b0]">
                      {running
                        ? 'Modified files and diffs will appear here as soon as patches are written.'
                        : 'This session produced a plan or completed without file edits.'}
                    </p>
                  </div>
                )}
              </div>
            )}

            {inspectorTab === 'validation' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-white">Validation results</h2>
                    <p className="mt-0.5 text-xs text-[#8fa3b0]">
                      Approval blocks only on failed blocking checks.
                    </p>
                  </div>
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                      running
                        ? STATUS_BADGE_STYLES.running
                        : failedChecks
                          ? STATUS_BADGE_STYLES.failed
                          : checks.length && !notEvaluatedChecks
                            ? STATUS_BADGE_STYLES.merged
                            : STATUS_BADGE_STYLES.neutral
                    }`}
                  >
                    {validationLabel}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
                    <p className="text-[11px] text-[#7f93a1]">Passed</p>
                    <p className="mt-1 font-mono text-lg font-semibold text-[#12dce5]">
                      {checks.length ? `${passedChecks}/${checks.length}` : '—'}
                    </p>
                  </div>
                  <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
                    <p className="text-[11px] text-[#7f93a1]">Failed</p>
                    <p className={`mt-1 font-mono text-lg font-semibold ${failedChecks ? 'text-[#ff8189]' : 'text-[#9aaeba]'}`}>
                      {failedChecks}
                    </p>
                  </div>
                  <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
                    <p className="text-[11px] text-[#7f93a1]">Not evaluated</p>
                    <p className={`mt-1 font-mono text-lg font-semibold ${notEvaluatedChecks ? 'text-[#e5b84a]' : 'text-[#9aaeba]'}`}>
                      {notEvaluatedChecks}
                    </p>
                  </div>
                  <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
                    <p className="text-[11px] text-[#7f93a1]">Ran at</p>
                    <p className="mt-1.5 text-xs font-medium text-[#d4e1e8]">
                      {formatWhen(execution.validationResult?.ranAt)}
                    </p>
                  </div>
                </div>

                {checks.length > 0 ? (
                  <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] bg-white/[0.02]">
                    {checks.map((check, index) => (
                      <div key={`${check.label}-${index}`} className="flex items-start justify-between gap-3 px-4 py-3">
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-[#dcebf1]">{check.label}</p>
                          {check.detail && <p className="mt-0.5 text-xs text-[#8fa3b0]">{check.detail}</p>}
                        </div>
                        <ResultPill status={check.status} />
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-white/[0.08] bg-white/[0.015] px-6 py-10 text-center">
                    <AlertCircle size={24} className="mb-2.5 text-[#6d808d]" />
                    <p className="text-sm font-semibold text-[#dcebf1]">
                      {running ? 'Validation runs after execution completes' : 'No validation results yet'}
                    </p>
                    <p className="mt-1 max-w-sm text-xs text-[#8fa3b0]">
                      {running
                        ? 'Checks will populate automatically once the patch is ready.'
                        : 'Start a validated session or add a spec to this workspace.'}
                    </p>
                  </div>
                )}
              </div>
            )}

            {inspectorTab === 'terminal' && (
              <div>
                <div className="mb-3 flex items-center justify-between">
                  <p className="text-xs text-[#8fa3b0]">
                    Chronological progress, file operations, and check outputs.
                  </p>
                  {running && (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-[#12dce5]/30 bg-[#12dce5]/10 px-2 py-0.5 text-[11px] font-medium text-[#a4edf0]">
                      <span className="h-1.5 w-1.5 rounded-full bg-[#12dce5] animate-pulse" />
                      Live
                    </span>
                  )}
                </div>

                <div
                  ref={terminalListRef}
                  className="max-h-[540px] space-y-2 overflow-y-auto rounded-xl border border-white/[0.07] bg-[#0b0f18] p-3"
                >
                  {logs.length > 0 ? (
                    logs.map((entry, index) => (
                      <div key={`${entry.timestamp}-${index}`} className="flex items-start gap-2.5 rounded-lg px-2 py-1.5 text-xs hover:bg-white/[0.02]">
                        <time className="mt-0.5 shrink-0 font-mono text-[10px] text-[#6d808d]" dateTime={isoDateTime(entry.timestamp)}>
                          {formatClock(entry.timestamp)}
                        </time>
                        <span className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] ${logTagClass(entry.type)}`}>
                          {terminalTag(entry.type)}
                        </span>
                        <div className="min-w-0 flex-1 space-y-1">
                          <p className="text-[#dcebf1]">{renderFormattedInline(entry.message)}</p>
                          {(entry.metadata?.path || entry.metadata?.tool || Number.isFinite(entry.metadata?.exitCode)) && (
                            <div className="flex flex-wrap gap-2 font-mono text-[10px] text-[#7f93a1]">
                              {entry.metadata?.path && <span>file: {entry.metadata.path}</span>}
                              {entry.metadata?.tool && <span>tool: {entry.metadata.tool}</span>}
                              {Number.isFinite(entry.metadata?.exitCode) && <span>exit: {entry.metadata.exitCode}</span>}
                            </div>
                          )}
                        </div>
                      </div>
                    ))
                  ) : (
                    <p className="py-8 text-center text-xs text-[#6d808d]">
                      {running ? 'Connecting to agent worker…' : 'No execution logs recorded.'}
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Confirmation Modals */}
      <ConfirmModal
        open={confirmCancel}
        title="Stop this session?"
        body="Work in progress will be discarded and the isolated agent branch will be cleaned up. This cannot be undone."
        confirmLabel="Stop session"
        cancelLabel="Keep running"
        busy={busy}
        onCancel={() => setConfirmCancel(false)}
        onConfirm={async () => {
          setConfirmCancel(false);
          await onCancel?.();
        }}
      />

      <ConfirmModal
        open={confirmReject}
        title="Reject this session?"
        body="The agent branch will be discarded and your base branch will remain untouched. This cannot be undone."
        confirmLabel="Reject session"
        busy={busy}
        onCancel={() => setConfirmReject(false)}
        onConfirm={async () => {
          setConfirmReject(false);
          await onReject?.();
        }}
      />

      {/* Slide-over Tweak Drawer (sole follow-up input) */}
      <AgentTweakDrawer
        open={tweakOpen}
        execution={execution}
        files={files}
        checks={checks}
        busy={busy}
        error={error}
        onClose={onCloseTweak}
        onSubmit={onSubmitTweak}
      />
    </div>
  );
}
