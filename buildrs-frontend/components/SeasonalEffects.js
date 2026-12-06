import { useEffect, useState } from 'react';

const SNOWFLAKES = Array.from({ length: 18 }, (_, index) => ({
  left: `${(index * 37) % 100}%`,
  duration: `${12 + (index % 7) * 2}s`,
  delay: `${-((index * 3) % 20)}s`,
  size: `${10 + (index % 4) * 3}px`,
  drift: `${index % 2 ? 42 : -42}px`,
}));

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
          className="seasonal-snowflake"
          style={{
            '--snow-left': flake.left,
            '--snow-duration': flake.duration,
            '--snow-delay': flake.delay,
            '--snow-size': flake.size,
            '--snow-drift': flake.drift,
          }}
        >
          ❄
        </span>
      ))}
    </div>
  );
}
