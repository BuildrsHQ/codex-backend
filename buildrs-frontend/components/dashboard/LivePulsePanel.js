import { relativeTime } from './DashboardUtils';

export default function LivePulsePanel({ overview, onNavigate }) {
  const activeDev = overview?.activeDevelopment;
  const readiness = overview?.shipReadiness;
  const recent = (overview?.recentActivity || []).slice(0, 6);

  return (
    <div className="lg:col-span-5 divide-y divide-white/[0.06] min-w-0">
      {/* AI Agent Execution */}
      <section className="p-4 sm:p-5">
        <div className="flex items-center justify-between gap-3 mb-3">
          <h2 className="text-[13px] font-semibold tracking-tight text-[#e2e8f0]">AI Agent</h2>
          <button
            type="button"
            onClick={() => onNavigate('/ai-agents')}
            className="text-[12px] text-[#94a3b8] hover:text-white transition"
          >
            Sessions →
          </button>
        </div>

        {activeDev ? (
          <div className="rounded-md border border-[#12dce5]/25 bg-[#090d16] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="h-1.5 w-1.5 rounded-full bg-[#12dce5] animate-pulse shrink-0" />
                <span className="text-[12.5px] font-medium text-[#f1f5f9] truncate">
                  {activeDev.taskTitle || activeDev.taskCode || 'Active session'}
                </span>
              </div>
              <span className="font-mono text-[11.5px] font-semibold text-[#12dce5] tabular-nums shrink-0">
                {activeDev.progressPercent ?? 0}%
              </span>
            </div>

            <div className="h-1 w-full overflow-hidden rounded-full bg-white/[0.06]">
              <div
                className="h-full bg-[#12dce5] transition-all duration-500"
                style={{ width: `${Math.min(100, Math.max(4, activeDev.progressPercent ?? 0))}%` }}
              />
            </div>

            <div className="flex items-center justify-between gap-2 text-[11.5px] text-[#7c8ca1]">
              <span className="truncate">{activeDev.stepText || 'Running…'}</span>
              <button
                type="button"
                onClick={() => onNavigate('/ai-agents')}
                className="font-medium text-[#cbd5e1] hover:text-white shrink-0"
              >
                Inspect →
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-3 rounded-md border border-white/[0.06] bg-[#090d16] px-3.5 py-3">
            <div>
              <p className="text-[12.5px] font-medium text-[#cbd5e1]">Idle</p>
              <p className="text-[11.5px] text-[#64748b]">No agent session running</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('/ai-agents')}
              className="rounded-md border border-white/[0.1] bg-[#111826] px-2.5 py-1 text-[11.5px] font-medium text-[#e2e8f0] hover:border-white/[0.22] hover:text-white transition"
            >
              Launch
            </button>
          </div>
        )}
      </section>

      {/* Ship Readiness */}
      <section className="p-4 sm:p-5">
        <div className="flex items-center justify-between gap-3 mb-2.5">
          <h2 className="text-[13px] font-semibold tracking-tight text-[#e2e8f0]">Ship Readiness</h2>
          <span className="font-mono text-[12px] font-semibold text-[#e2e8f0] tabular-nums">
            {readiness?.percent != null ? `${readiness.percent}%` : '—'}
          </span>
        </div>

        <div className="h-1 w-full overflow-hidden rounded-full bg-white/[0.06] mb-3">
          <div
            className="h-full bg-[#56e5a9] transition-all duration-500"
            style={{ width: `${Math.min(100, Math.max(0, readiness?.percent ?? 0))}%` }}
          />
        </div>

        {Array.isArray(readiness?.checks) && readiness.checks.length > 0 ? (
          <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-[11.5px] text-[#94a3b8]">
            {readiness.checks.slice(0, 4).map((check, idx) => (
              <span key={check.label || idx} className="inline-flex items-center gap-1.5">
                <span className={`h-1.5 w-1.5 rounded-full ${check.passed ? 'bg-[#56e5a9]' : 'bg-[#475569]'}`} />
                {check.label}
              </span>
            ))}
          </div>
        ) : (
          <p className="text-[11.5px] text-[#64748b]">
            Checks update automatically on merge or deploy.
          </p>
        )}
      </section>

      {/* Recent Activity */}
      <section className="p-4 sm:p-5">
        <div className="flex items-center justify-between gap-3 mb-3">
          <h2 className="text-[13px] font-semibold tracking-tight text-[#e2e8f0]">Recent Activity</h2>
          <button
            type="button"
            onClick={() => onNavigate('/deploy')}
            className="text-[12px] text-[#94a3b8] hover:text-white transition"
          >
            Deployments →
          </button>
        </div>

        {recent.length === 0 ? (
          <p className="text-[12px] text-[#64748b]">No recent activity recorded.</p>
        ) : (
          <div className="divide-y divide-white/[0.05]">
            {recent.map((item, idx) => (
              <div
                key={item.id || idx}
                className="flex items-center justify-between gap-3 py-2 text-[12px]"
              >
                <span className="text-[#cbd5e1] truncate">
                  {item.title || item.description}
                </span>
                {(item.timestamp || item.createdAt) && (
                  <span className="font-mono text-[11px] text-[#64748b] tabular-nums shrink-0">
                    {relativeTime(item.timestamp || item.createdAt)}
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
