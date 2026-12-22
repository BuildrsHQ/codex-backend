import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  FileCode2,
  Loader2,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';

const MAX_LEN = 2000;

export default function AgentTweakDrawer({
  open,
  execution,
  files = [],
  checks = [],
  busy = false,
  error = '',
  onClose,
  onSubmit,
}) {
  const [instruction, setInstruction] = useState('');
  const [showPrior, setShowPrior] = useState(false);
  const textareaRef = useRef(null);

  const reviewable = ['awaiting_approval', 'awaiting_review', 'review_ready'].includes(execution?.status)
    || execution?.status === 'failed';
  const followUps = (execution?.tweaks || []).filter((t) => t?.instruction);
  const failedChecks = checks.filter((c) => String(c.status).toLowerCase() === 'failed');
  const roundNumber = followUps.length + 1;

  useEffect(() => {
    if (!open) return undefined;
    const timer = setTimeout(() => textareaRef.current?.focus(), 60);
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !busy) onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, busy, onClose]);

  if (!open || !execution) return null;

  const appendSnippet = (snippet) => {
    setInstruction((prev) => {
      const trimmed = prev.trimEnd();
      if (!trimmed) return snippet;
      if (trimmed.includes(snippet)) return prev;
      return `${trimmed}\n${snippet}`;
    });
    textareaRef.current?.focus();
  };

  const handleAttachFailingCheck = () => {
    const summary = failedChecks
      .map((c) => `- ${c.label}${c.detail ? `: ${c.detail}` : ''}`)
      .join('\n');
    appendSnippet(`Fix the failing validation check(s):\n${summary}`);
  };

  const handleSubmit = async (e) => {
    if (e) e.preventDefault();
    const value = instruction.trim();
    if (!value || busy || !reviewable) return;
    const ok = await onSubmit?.(value);
    if (ok) {
      setInstruction('');
      onClose?.();
    }
  };

  const quickStarters = [
    ...(failedChecks.length ? [{ label: 'Fix failing checks', action: handleAttachFailingCheck }] : []),
    { label: 'Add edge-case tests', action: () => appendSnippet('Add unit tests covering edge cases and error handling.') },
    { label: 'Simplify changes', action: () => appendSnippet('Simplify the implementation and remove any unnecessary complexity.') },
  ];

  return (
    <div className="fixed inset-0 z-[9999] flex justify-end" role="dialog" aria-modal="true" aria-labelledby="tweak-drawer-title">
      <div
        className="fixed inset-0 bg-black/60 backdrop-blur-[2px] transition-opacity"
        onClick={() => { if (!busy) onClose?.(); }}
        aria-hidden="true"
      />

      <aside className="relative z-10 flex h-full w-full max-w-lg flex-col border-l border-white/[0.09] bg-[#0e1420] text-white shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-white/[0.08] px-6 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Wrench size={14} className="text-[#12dce5]" />
              <h2 id="tweak-drawer-title" className="text-[15px] font-semibold tracking-tight text-[#f8fafc]">
                Request a Tweak
              </h2>
              <span className="rounded border border-white/[0.1] bg-[#080c13] px-2 py-0.5 font-mono text-[10.5px] font-medium text-[#94a3b8]">
                Round {roundNumber}
              </span>
            </div>
            <p className="mt-1 truncate text-xs text-[#7c8ca1]">
              {execution.branch || 'Isolated branch'} · {execution.taskTitle || 'Untitled session'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => { if (!busy) onClose?.(); }}
            disabled={busy}
            aria-label="Close tweak drawer"
            className="rounded-md p-1.5 text-[#7c8ca1] transition hover:bg-white/[0.06] hover:text-white disabled:opacity-40"
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="flex flex-1 flex-col overflow-y-auto px-6 py-5">
          <div className="flex-1 space-y-5">
            {!reviewable && (
              <div className="rounded-md border border-[#e5b84a]/30 bg-[#e5b84a]/10 px-4 py-3 text-xs text-[#f6d98e]">
                Tweaks can only be requested while a session is awaiting review or failed.
              </div>
            )}

            {failedChecks.length > 0 && (
              <div className="rounded-md border border-[#ff8189]/30 bg-[#ff8189]/[0.07] p-3.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle size={15} className="mt-0.5 shrink-0 text-[#ff8189]" />
                    <div className="text-xs">
                      <p className="font-semibold text-[#ffb3b8]">
                        {failedChecks.length} validation check{failedChecks.length === 1 ? '' : 's'} failed
                      </p>
                      <p className="mt-0.5 text-[#d7a7ab]">
                        {failedChecks.map((c) => c.label).join(', ')}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleAttachFailingCheck}
                    disabled={!reviewable || busy}
                    className="shrink-0 rounded border border-[#ff8189]/35 bg-[#ff8189]/15 px-2.5 py-1 text-[11px] font-medium text-[#ffd0d3] transition hover:bg-[#ff8189]/25 disabled:opacity-40"
                  >
                    + Attach details
                  </button>
                </div>
              </div>
            )}

            {followUps.length > 0 && (
              <div className="rounded-md border border-white/[0.08] bg-[#080c13]">
                <button
                  type="button"
                  onClick={() => setShowPrior((v) => !v)}
                  className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-medium text-[#b9cad5] transition hover:text-white"
                >
                  <span>Previous tweaks ({followUps.length})</span>
                  {showPrior ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                </button>
                {showPrior && (
                  <div className="space-y-2 border-t border-white/[0.06] px-3.5 py-3">
                    {followUps.map((item, idx) => (
                      <div key={`${item.addedAt || idx}-${idx}`} className="rounded-lg bg-white/[0.03] px-3 py-2 text-xs text-[#c7d5de]">
                        <span className="mr-1.5 font-mono text-[10px] text-[#748896]">#{idx + 1}</span>
                        {item.instruction}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {files.length > 0 && (
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#7f93a1]">
                    Scope to files (optional)
                  </span>
                  <span className="text-[11px] text-[#6d808d]">Click to reference</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {files.slice(0, 10).map((file) => {
                    const filePath = file.path || file.filePath || file.name;
                    if (!filePath) return null;
                    const shortName = filePath.split('/').pop();
                    return (
                      <button
                        key={filePath}
                        type="button"
                        disabled={!reviewable || busy}
                        onClick={() => appendSnippet(`In \`${filePath}\`: `)}
                        title={filePath}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.09] bg-white/[0.03] px-2.5 py-1 text-xs text-[#c7d5de] transition hover:border-[#12dce5]/40 hover:bg-[#12dce5]/10 hover:text-white disabled:opacity-40"
                      >
                        <FileCode2 size={12} className="text-[#12dce5]" />
                        <span>+ {shortName}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div>
              <label htmlFor="tweak-instruction" className="mb-2 block text-[11px] font-semibold uppercase tracking-wider text-[#7f93a1]">
                What should the agent change?
              </label>
              <textarea
                id="tweak-instruction"
                ref={textareaRef}
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
                maxLength={MAX_LEN}
                rows={6}
                disabled={!reviewable || busy}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                    e.preventDefault();
                    handleSubmit();
                  }
                }}
                placeholder="Describe the exact adjustment, edge case, or fix you want on this branch..."
                className="w-full resize-y rounded-md border border-white/[0.1] bg-[#080c13] px-3.5 py-3 text-[13px] leading-relaxed text-[#f8fafc] placeholder-[#64748b] outline-none transition focus:border-[#12dce5]/60 disabled:opacity-50"
              />
              <div className="mt-2 flex items-center justify-between gap-2">
                {!instruction.trim() ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {quickStarters.map((starter) => (
                      <button
                        key={starter.label}
                        type="button"
                        disabled={!reviewable || busy}
                        onClick={starter.action}
                        className="inline-flex items-center gap-1 rounded border border-white/[0.08] bg-[#080c13] px-2 py-1 text-[11px] text-[#94a3b8] transition hover:border-white/[0.18] hover:text-white disabled:opacity-40"
                      >
                        <Sparkles size={10} className="text-[#12dce5]" />
                        {starter.label}
                      </button>
                    ))}
                  </div>
                ) : (
                  <span className="text-[11px] text-[#64748b]">⌘ + Enter to submit</span>
                )}
                <span className="ml-auto shrink-0 font-mono text-[11px] text-[#64748b] tabular-nums">
                  {instruction.length} / {MAX_LEN}
                </span>
              </div>
            </div>

            {error && (
              <div className="rounded-md border border-[#ff8189]/35 bg-[#ff8189]/10 px-3.5 py-2.5 text-xs text-[#ffb3b8]">
                {error}
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="mt-6 border-t border-white/[0.08] pt-4">
            <p className="mb-3 text-[11.5px] text-[#7c8ca1]">
              Updates <code className="rounded bg-[#080c13] border border-white/[0.08] px-1.5 py-0.5 text-[#cbd5e1]">{execution.branch || 'the agent branch'}</code> in place and re-runs validation checks.
            </p>
            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => { if (!busy) onClose?.(); }}
                disabled={busy}
                className="btn-workspace btn-secondary disabled:opacity-40"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!reviewable || busy || !instruction.trim()}
                className="btn-workspace btn-primary disabled:cursor-not-allowed disabled:opacity-40"
              >
                {busy ? <Loader2 size={14} className="animate-spin" /> : <Wrench size={14} />}
                {busy ? 'Submitting…' : 'Run Tweak'}
              </button>
            </div>
          </div>
        </form>
      </aside>
    </div>
  );
}
