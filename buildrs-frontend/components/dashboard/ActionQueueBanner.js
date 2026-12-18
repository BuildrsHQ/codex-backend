import { ArrowRight } from 'lucide-react';
import { attentionMeta, relativeTime } from './DashboardUtils';

export default function ActionQueueBanner({ items = [], onNavigate }) {
  if (!items.length) return null;

  return (
    <section
      aria-label="Action queue"
      className="rounded-lg border border-white/[0.08] bg-[#0c111b] divide-y divide-white/[0.06] overflow-hidden"
    >
      {items.slice(0, 3).map((item) => {
        const meta = attentionMeta(item);
        return (
          <div
            key={item.id}
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-2.5 transition hover:bg-white/[0.02]"
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${meta.dot}`} />
              <span className="font-mono text-[10.5px] uppercase tracking-wider text-[#94a3b8] shrink-0">
                {meta.label}
              </span>
              <span className="text-[13px] font-medium text-[#f1f5f9] truncate">
                {item.title}
              </span>
              {item.subtitle && (
                <span className="hidden md:inline text-[12px] text-[#64748b] truncate">
                  — {item.subtitle}
                </span>
              )}
              {item.createdAt && (
                <span className="font-mono text-[11px] text-[#64748b] tabular-nums shrink-0">
                  {relativeTime(item.createdAt)}
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => onNavigate(item.href || '/ai-agents')}
              className="inline-flex items-center gap-1.5 self-start sm:self-center shrink-0 rounded-md border border-white/[0.1] bg-[#111826] px-2.5 py-1 text-[11.5px] font-medium text-[#e2e8f0] transition hover:border-white/[0.22] hover:text-white"
            >
              {meta.actionLabel}
              <ArrowRight className="h-3 w-3 text-[#94a3b8]" />
            </button>
          </div>
        );
      })}
    </section>
  );
}
