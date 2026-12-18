export default function DashboardSkeleton() {
  return (
    <div className="space-y-4 animate-pulse" aria-busy="true" aria-label="Loading dashboard">
      {/* Telemetry bar skeleton */}
      <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-white/[0.06] rounded-lg border border-white/[0.07] bg-[#0c111b]">
        {Array.from({ length: 4 }).map((_, idx) => (
          <div key={idx} className="px-4 py-3.5 space-y-2">
            <div className="h-3 w-16 rounded bg-white/[0.05]" />
            <div className="h-5 w-12 rounded bg-white/[0.08]" />
          </div>
        ))}
      </div>

      {/* Unified split-pane skeleton */}
      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-white/[0.06] rounded-lg border border-white/[0.07] bg-[#0c111b]">
        <div className="lg:col-span-7 divide-y divide-white/[0.06]">
          <div className="p-4 space-y-3">
            <div className="h-3.5 w-24 rounded bg-white/[0.07]" />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-px bg-white/[0.06] rounded-md overflow-hidden border border-white/[0.06]">
              {Array.from({ length: 4 }).map((_, idx) => (
                <div key={idx} className="bg-[#090d16] p-3.5 space-y-2">
                  <div className="h-3.5 w-28 rounded bg-white/[0.08]" />
                  <div className="h-3 w-36 rounded bg-white/[0.04]" />
                </div>
              ))}
            </div>
          </div>
          <div className="p-4 space-y-2.5">
            <div className="h-3.5 w-28 rounded bg-white/[0.07]" />
            {Array.from({ length: 4 }).map((_, idx) => (
              <div key={idx} className="h-8 rounded bg-white/[0.03]" />
            ))}
          </div>
        </div>

        <div className="lg:col-span-5 divide-y divide-white/[0.06]">
          <div className="p-4 space-y-3">
            <div className="h-3.5 w-24 rounded bg-white/[0.07]" />
            <div className="h-16 rounded bg-white/[0.04]" />
          </div>
          <div className="p-4 space-y-3">
            <div className="h-3.5 w-28 rounded bg-white/[0.07]" />
            <div className="h-2 w-full rounded bg-white/[0.05]" />
          </div>
          <div className="p-4 space-y-2">
            <div className="h-3.5 w-24 rounded bg-white/[0.07]" />
            {Array.from({ length: 4 }).map((_, idx) => (
              <div key={idx} className="h-6 rounded bg-white/[0.03]" />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
