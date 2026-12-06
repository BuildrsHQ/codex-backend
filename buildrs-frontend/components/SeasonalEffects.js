import { useEffect, useState } from 'react';

// 3 depth-of-field layers (background specks, midground soft orbs, foreground blurred flakes)
// using deterministic pseudo-random spacing so SSR/hydration stays clean and GPU-accelerated.
const SNOWFLAKES = [
  // Background distant specks (22)
  ...Array.from({ length: 22 }, (_, i) => ({
    layer: 'bg',
    left: `${(i * 41 + 7) % 100}%`,
    duration: `${19 + (i % 6) * 1.6}s`,
    delay: `${-((i * 2.7) % 22)}s`,
    size: `${1.5 + (i % 2) * 0.8}px`,
    drift: `${(i % 2 ? 1 : -1) * (18 + (i % 4) * 6)}px`,
    opacity: 0.24 + (i % 3) * 0.06,
  })),
  // Midground crisp glowing orbs (16)
  ...Array.from({ length: 16 }, (_, i) => ({
    layer: 'mid',
    left: `${(i * 37 + 13) % 100}%`,
    duration: `${12 + (i % 5) * 1.4}s`,
    delay: `${-((i * 3.1) % 18)}s`,
    size: `${3 + (i % 3) * 0.8}px`,
    drift: `${(i % 2 ? 1 : -1) * (34 + (i % 3) * 10)}px`,
    opacity: 0.52 + (i % 3) * 0.08,
  })),
  // Foreground soft-blurred depth-of-field flakes (7)
  ...Array.from({ length: 7 }, (_, i) => ({
    layer: 'fg',
    left: `${(i * 53 + 19) % 100}%`,
    duration: `${8 + (i % 4) * 1.1}s`,
    delay: `${-((i * 2.3) % 12)}s`,
    size: `${5.5 + (i % 3) * 1}px`,
    drift: `${(i % 2 ? 1 : -1) * (50 + (i % 3) * 12)}px`,
    opacity: 0.5 + (i % 2) * 0.14,
  })),
];

export default function SeasonalEffects() {
  const [isDecember, setIsDecember] = useState(false);

  useEffect(() => {
    const active = new Date().getMonth() === 11;
    setIsDecember(active);
    if (active) document.documentElement.classList.add('holiday-season');
    return () => document.documentElement.classList.remove('holiday-season');
  }, []);

  if (!isDecember) return null;

  return (
    <div className="seasonal-snowfall" aria-hidden="true">
      {SNOWFLAKES.map((flake, index) => (
        <span
          key={index}
          className={`seasonal-snowflake seasonal-snowflake-${flake.layer}`}
          style={{
            '--snow-left': flake.left,
            '--snow-duration': flake.duration,
            '--snow-delay': flake.delay,
            '--snow-size': flake.size,
            '--snow-drift': flake.drift,
            '--snow-opacity': flake.opacity,
          }}
        />
      ))}
    </div>
  );
}
