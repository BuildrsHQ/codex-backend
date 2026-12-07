import { motion } from 'framer-motion';

/**
 * Kinetic 4-bar equalizer waveform for live AI streaming, audio, and active builds.
 */
export function LiveSignalWave({ color = '#12dce5', className = 'w-4 h-4' }) {
  return (
    <svg viewBox="0 0 18 16" fill="none" className={className} aria-hidden="true">
      {[
        { x: 2, h1: 5, h2: 13, dur: 0.7 },
        { x: 6.2, h1: 12, h2: 4, dur: 0.55 },
        { x: 10.4, h1: 6, h2: 14, dur: 0.65 },
        { x: 14.6, h1: 10, h2: 5, dur: 0.8 },
      ].map((bar, idx) => (
        <motion.rect
          key={idx}
          x={bar.x}
          width="2.2"
          rx="1.1"
          fill={color}
          animate={{
            height: [bar.h1, bar.h2, bar.h1],
            y: [8 - bar.h1 / 2, 8 - bar.h2 / 2, 8 - bar.h1 / 2],
          }}
          transition={{
            repeat: Infinity,
            duration: bar.dur,
            ease: 'easeInOut',
          }}
        />
      ))}
    </svg>
  );
}

/**
 * Dual-ring SVG telemetry beacon replacing generic animate-pulse dots.
 */
export function LiveStatusOrb({ color = '#12dce5', size = 10 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 12 12" fill="none" className="shrink-0" aria-hidden="true">
      <motion.circle
        cx="6"
        cy="6"
        r="4.5"
        stroke={color}
        strokeWidth="1.2"
        animate={{ scale: [0.75, 1.35], opacity: [0.8, 0] }}
        transition={{ repeat: Infinity, duration: 1.5, ease: 'easeOut' }}
        style={{ transformOrigin: '6px 6px' }}
      />
      <circle cx="6" cy="6" r="2.5" fill={color} />
    </svg>
  );
}

/**
 * Flowing SVG pipeline strip for active agent runs and deployments.
 * Stages: e.g. ['Spec', 'Branch', 'Patch', 'Checks', 'Gate']
 */
export function LivePipelineStrip({
  stages = ['Spec', 'Branch', 'Patch', 'Checks', 'Gate'],
  activeIndex = 2,
  progressPercent = 50,
  stepText = '',
}) {
  const clampedIdx = Math.max(0, Math.min(stages.length - 1, activeIndex));
  const clampedPct = Math.max(4, Math.min(100, Number(progressPercent) || 0));

  return (
    <div className="space-y-2.5">
      {/* Stage node pipeline with flowing SVG connector */}
      <div className="flex items-center justify-between gap-1.5">
        {stages.map((label, idx) => {
          const isDone = idx < clampedIdx;
          const isCurrent = idx === clampedIdx;
          return (
            <div key={label} className="flex min-w-0 flex-1 items-center gap-1.5">
              <div className="flex items-center gap-1.5 shrink-0">
                {isCurrent ? (
                  <LiveStatusOrb color="#12dce5" size={10} />
                ) : (
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{
                      background: isDone ? '#56e5a9' : 'rgba(255,255,255,0.14)',
                    }}
                  />
                )}
                <span
                  className={`font-mono text-[10px] uppercase tracking-[0.1em] ${
                    isCurrent
                      ? 'font-semibold text-[#12dce5]'
                      : isDone
                        ? 'text-[#c7d2dd]'
                        : 'text-[#6e8299]'
                  }`}
                >
                  {label}
                </span>
              </div>
              {idx < stages.length - 1 && (
                <svg className="h-2 w-full min-w-[12px] flex-1" viewBox="0 0 40 4" preserveAspectRatio="none" aria-hidden="true">
                  <line
                    x1="0"
                    y1="2"
                    x2="40"
                    y2="2"
                    stroke={isDone ? '#56e5a9' : isCurrent ? '#12dce5' : 'rgba(255,255,255,0.1)'}
                    strokeOpacity={isDone ? 0.55 : isCurrent ? 0.7 : 1}
                    strokeWidth="1.5"
                    strokeDasharray={isCurrent ? '4 4' : undefined}
                  >
                    {isCurrent && (
                      <animate
                        attributeName="stroke-dashoffset"
                        from="16"
                        to="0"
                        dur="0.8s"
                        repeatCount="indefinite"
                      />
                    )}
                  </line>
                </svg>
              )}
            </div>
          );
        })}
      </div>

      {/* 2px precision hairline beam progress track */}
      <div className="flex items-center justify-between gap-3 text-[11.5px]">
        <span className="flex min-w-0 items-center gap-2 truncate text-[#c7d2dd]">
          <LiveSignalWave className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{stepText || 'Executing step…'}</span>
        </span>
        <span className="shrink-0 font-mono text-[11px] font-semibold tabular-nums text-[#12dce5]">
          {clampedPct}%
        </span>
      </div>

      <div className="relative h-[2px] w-full overflow-hidden rounded-full bg-white/[0.08]">
        <div
          className="relative h-full rounded-full bg-gradient-to-r from-[#0ea5c6] via-[#12dce5] to-[#56e5a9] transition-all duration-500"
          style={{ width: `${clampedPct}%` }}
        >
          <span
            className="absolute right-0 top-1/2 h-2 w-2 -translate-y-1/2 rounded-full bg-[#2afaf0] shadow-[0_0_8px_#12dce5]"
          />
        </div>
      </div>
    </div>
  );
}
