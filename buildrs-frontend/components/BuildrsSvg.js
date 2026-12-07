import { useId } from 'react';

/**
 * BuildrsHQ Bespoke SVG System
 * ----------------------------
 * Architectural, chamfered/stepped-block vector icons and isometric artworks
 * crafted specifically for BuildrsHQ's dark editorial aesthetic (#0f131c + #12dce5).
 */

/* ── 1. Precision 24×24 Domain Icons (Sidebar, Headers, Cards) ─────────── */

export function BuildrsIcon({ name, className = 'w-4 h-4', active = false }) {
  const accent = '#12dce5';
  const stroke = active ? '#ffffff' : 'currentColor';
  const subStroke = active ? '#12dce5' : '#6e8299';

  switch (name) {
    case 'dashboard':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path d="M3.5 5.5L5.5 3.5H11V11H3.5V5.5Z" stroke={stroke} strokeWidth="1.5" strokeLinejoin="round" />
          <path d="M13 3.5H20.5V9.5L18.5 11.5H13V3.5Z" stroke={accent} strokeWidth="1.5" strokeLinejoin="round" fill={accent} fillOpacity="0.1" />
          <path d="M3.5 13H11V20.5H5.5L3.5 18.5V13Z" stroke={subStroke} strokeWidth="1.5" strokeLinejoin="round" />
          <path d="M13 13.5H20.5V18.5L18.5 20.5H13V13.5Z" stroke={stroke} strokeWidth="1.5" strokeLinejoin="round" />
          <rect x="6.25" y="6.25" width="2" height="2" fill={accent} />
        </svg>
      );

    case 'projects':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path d="M3.5 6.5L5.5 4.5H10L11.8 6.5H20.5V17.5L18.5 19.5H3.5V6.5Z" stroke={stroke} strokeWidth="1.5" strokeLinejoin="round" />
          <path d="M7.5 11.5H16.5M7.5 15H13" stroke={accent} strokeWidth="1.5" strokeLinecap="round" />
          <rect x="15" y="14" width="2" height="2" fill={accent} />
        </svg>
      );

    case 'tasks':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path d="M4 5.5L5.5 4H18.5L20 5.5V18.5L18.5 20H5.5L4 18.5V5.5Z" stroke={stroke} strokeWidth="1.5" strokeLinejoin="round" />
          <path d="M7.5 9.5L9.5 11.5L13 8" stroke={accent} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M14.5 9.5H16.5M7.5 15H16.5" stroke={subStroke} strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );

    case 'specs':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path d="M5 3.5H15.5L19 7V20.5H5V3.5Z" stroke={stroke} strokeWidth="1.5" strokeLinejoin="round" />
          <path d="M15 3.5V7.5H19" stroke={accent} strokeWidth="1.5" strokeLinejoin="round" />
          <path d="M8.5 11.5L10.5 13.5L15 9" stroke={accent} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M8.5 16.5H15.5" stroke={subStroke} strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );

    case 'agents':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path d="M6.5 6.5H15.5L19.5 10.5V15.5L17.5 17.5H6.5C4.84 17.5 3.5 16.16 3.5 14.5V9.5C3.5 7.84 4.84 6.5 6.5 6.5Z" stroke={stroke} strokeWidth="1.5" strokeLinejoin="round" />
          <rect x="6.5" y="9.5" width="9" height="5" rx="2.5" stroke={accent} strokeWidth="1.3" fill={accent} fillOpacity="0.12" />
          <circle cx="9.2" cy="12" r="1" fill={accent} />
          <circle cx="12.8" cy="12" r="1" fill={accent} />
          <path d="M12 3.5V6.5" stroke={accent} strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );

    case 'editor':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path d="M3.5 5.5L5.5 4H18.5L20.5 5.5V18.5L18.5 20H5.5L3.5 18.5V5.5Z" stroke={stroke} strokeWidth="1.5" strokeLinejoin="round" />
          <path d="M9.5 9.5L6.8 12L9.5 14.5M14.5 9.5L17.2 12L14.5 14.5" stroke={accent} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M12.8 8.5L11.2 15.5" stroke={subStroke} strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      );

    case 'deploy':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path d="M12 3L19.5 7.2V16.8L12 21L4.5 16.8V7.2L12 3Z" stroke={stroke} strokeWidth="1.5" strokeLinejoin="round" />
          <path d="M12 7.5V14.5M9 10.5L12 7.5L15 10.5" stroke={accent} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M8.5 16.5H15.5" stroke={subStroke} strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );

    case 'debug':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path d="M4 5.5L5.5 4H18.5L20 5.5V18.5L18.5 20H5.5L4 18.5V5.5Z" stroke={stroke} strokeWidth="1.5" strokeLinejoin="round" />
          <path d="M6.5 12H9L10.8 8.2L13.2 15.8L15 12H17.5" stroke={accent} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );

    case 'meetings':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <rect x="3.5" y="6" width="12.5" height="12" rx="2.5" stroke={stroke} strokeWidth="1.5" />
          <path d="M16 10L20.5 7.5V16.5L16 14V10Z" stroke={accent} strokeWidth="1.5" strokeLinejoin="round" fill={accent} fillOpacity="0.1" />
          <circle cx="9.75" cy="12" r="2" fill={accent} />
        </svg>
      );

    case 'messaging':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path d="M4 5.5H20V16.5H10.5L6.5 20V16.5H4V5.5Z" stroke={stroke} strokeWidth="1.5" strokeLinejoin="round" />
          <path d="M8 9.5H16M8 12.8H13" stroke={accent} strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );

    case 'standup':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <circle cx="12" cy="12" r="8.5" stroke={stroke} strokeWidth="1.5" />
          <path d="M12 7.5V12L15.2 14" stroke={accent} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="12" cy="12" r="1.4" fill={accent} />
        </svg>
      );

    case 'integrations':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <rect x="4" y="4" width="6.5" height="6.5" rx="1.5" stroke={stroke} strokeWidth="1.5" />
          <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" stroke={accent} strokeWidth="1.5" fill={accent} fillOpacity="0.12" />
          <path d="M10.5 7.25H16.75V13.5M13.5 16.75H7.25V10.5" stroke={subStroke} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );

    case 'figma':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path d="M8.5 4H12V9H8.5C7.12 9 6 7.88 6 6.5C6 5.12 7.12 4 8.5 4Z" stroke={stroke} strokeWidth="1.5" />
          <path d="M12 4H15.5C16.88 4 18 5.12 18 6.5C18 7.88 16.88 9 15.5 9H12V4Z" stroke={stroke} strokeWidth="1.5" />
          <path d="M8.5 9H12V14H8.5C7.12 14 6 12.88 6 11.5C6 10.12 7.12 9 8.5 9Z" stroke={stroke} strokeWidth="1.5" />
          <circle cx="14.5" cy="11.5" r="2.5" stroke={accent} strokeWidth="1.5" fill={accent} fillOpacity="0.14" />
          <path d="M8.5 14H12V17.5C12 18.88 10.88 20 9.5 20C8.12 20 7 18.88 7 17.5C7 16.12 7.62 14 8.5 14Z" stroke={subStroke} strokeWidth="1.5" />
        </svg>
      );

    case 'teams':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <circle cx="9" cy="8.5" r="3" stroke={stroke} strokeWidth="1.5" />
          <path d="M3.8 18.5C4.3 15.6 6.4 14 9 14C11.6 14 13.7 15.6 14.2 18.5" stroke={stroke} strokeWidth="1.5" strokeLinecap="round" />
          <circle cx="16.5" cy="9.5" r="2.2" stroke={accent} strokeWidth="1.4" />
          <path d="M16.5 14.2C18.5 14.4 20 15.8 20.4 18.2" stroke={accent} strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      );

    case 'audit':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path d="M12 3L19 6V11.8C19 16.2 16 19.8 12 21.2C8 19.8 5 16.2 5 11.8V6L12 3Z" stroke={stroke} strokeWidth="1.5" strokeLinejoin="round" />
          <path d="M9 12L11 14L15.2 9.8" stroke={accent} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );

    case 'billing':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <rect x="3.5" y="5.5" width="17" height="13" rx="2.5" stroke={stroke} strokeWidth="1.5" />
          <path d="M3.5 9.5H20.5" stroke={accent} strokeWidth="1.5" />
          <path d="M7.5 14.5H12" stroke={subStroke} strokeWidth="1.5" strokeLinecap="round" />
          <rect x="15" y="13.5" width="2.5" height="2" rx="0.5" fill={accent} />
        </svg>
      );

    case 'settings':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path d="M12 3.5L19.4 7.75V16.25L12 20.5L4.6 16.25V7.75L12 3.5Z" stroke={stroke} strokeWidth="1.5" strokeLinejoin="round" />
          <circle cx="12" cy="12" r="2.75" stroke={accent} strokeWidth="1.5" fill={accent} fillOpacity="0.12" />
        </svg>
      );

    case 'support':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <circle cx="12" cy="12" r="8.5" stroke={stroke} strokeWidth="1.5" />
          <circle cx="12" cy="12" r="3.5" stroke={accent} strokeWidth="1.5" />
          <path d="M6.2 6.2L9.5 9.5M17.8 6.2L14.5 9.5M6.2 17.8L9.5 14.5M17.8 17.8L14.5 14.5" stroke={subStroke} strokeWidth="1.4" />
        </svg>
      );

    case 'notifications':
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path d="M6.5 10.5C6.5 7.46 8.96 5 12 5C15.04 5 17.5 7.46 17.5 10.5V14.5L19.5 17H4.5L6.5 14.5V10.5Z" stroke={stroke} strokeWidth="1.5" strokeLinejoin="round" />
          <path d="M10 17.5C10.35 18.65 11.1 19.5 12 19.5C12.9 19.5 13.65 18.65 14 17.5" stroke={accent} strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );

    case 'workspace':
    default:
      return (
        <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
          <path d="M12 3L20 7.5V16.5L12 21L4 16.5V7.5L12 3Z" stroke={stroke} strokeWidth="1.5" strokeLinejoin="round" />
          <path d="M4 7.5L12 12L20 7.5M12 12V21" stroke={subStroke} strokeWidth="1.4" strokeLinejoin="round" />
          <circle cx="12" cy="12" r="1.8" fill={accent} />
        </svg>
      );
  }
}

/* ── 2. Bespoke Segmented Telemetry Dial (Ship Readiness) ──────────────── */

export function ReadinessTelemetryDial({ percent = 0, size = 76 }) {
  const uid = useId().replace(/:/g, '');
  const clamped = Math.max(0, Math.min(100, Number(percent) || 0));
  const strokeWidth = 4.5;
  const center = size / 2;
  const radius = center - strokeWidth - 2.5;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (clamped / 100) * circumference;
  const tone = clamped >= 80 ? '#56e5a9' : clamped >= 50 ? '#12dce5' : '#e5b84a';
  const pctFontSize = Math.max(11, Math.round(size * 0.17));
  const subFontSize = Math.max(7, Math.round(size * 0.095));

  return (
    <div className="relative inline-flex shrink-0 items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <defs>
          <linearGradient id={`${uid}-arc`} x1="0" y1="0" x2={size} y2={size} gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#12dce5" />
            <stop offset="100%" stopColor={tone} />
          </linearGradient>
        </defs>
        {/* Outer precision tick ring */}
        <circle
          cx={center}
          cy={center}
          r={radius + 4}
          fill="none"
          stroke="rgba(18,220,229,0.22)"
          strokeWidth="1.2"
          strokeDasharray="1.5 4.5"
        />
        {/* Track */}
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke="rgba(255,255,255,0.07)"
          strokeWidth={strokeWidth}
        />
        {/* Active telemetry arc */}
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke={`url(#${uid}-arc)`}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          transform={`rotate(-90 ${center} ${center})`}
          style={{ transition: 'stroke-dashoffset 0.6s cubic-bezier(0.22, 1, 0.36, 1)' }}
        />
      </svg>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center leading-none">
        <span
          className="font-mono font-bold tabular-nums text-white"
          style={{ fontSize: `${pctFontSize}px` }}
        >
          {clamped}%
        </span>
        <span
          className="mt-0.5 font-mono uppercase tracking-[0.1em] text-[#7a8fa6]"
          style={{ fontSize: `${subFontSize}px` }}
        >
          ready
        </span>
      </div>
    </div>
  );
}

/* ── 3. Bespoke Isometric & Blueprint Artwork (Empty States & Headers) ── */

export function BuildrsArtwork({ variant = 'workspace', className = 'w-16 h-16' }) {
  const uid = useId().replace(/:/g, '');

  return (
    <svg viewBox="0 0 96 96" fill="none" className={className} aria-hidden="true">
      <defs>
        <radialGradient id={`${uid}-aura`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#12dce5" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#12dce5" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${uid}-panel`} x1="18" y1="18" x2="78" y2="78" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#152338" />
          <stop offset="100%" stopColor="#0b1220" />
        </linearGradient>
      </defs>

      {/* Architectural blueprint backdrop */}
      <circle cx="48" cy="48" r="42" fill={`url(#${uid}-aura)`} />
      <path d="M14 28H82M14 48H82M14 68H82M28 14V82M48 14V82M68 14V82" stroke="#12dce5" strokeOpacity="0.08" strokeWidth="1" />

      {variant === 'specs' || variant === 'readiness' ? (
        <g>
          <path d="M24 22H58L70 34V74H24V22Z" fill={`url(#${uid}-panel)`} stroke="#12dce5" strokeOpacity="0.45" strokeWidth="1.5" strokeLinejoin="round" />
          <path d="M58 22V34H70" stroke="#12dce5" strokeWidth="1.5" strokeLinejoin="round" />
          <path d="M33 44L38 49L49 38" stroke="#12dce5" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M33 58H61M33 65H52" stroke="#6e8299" strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="66" cy="64" r="10" fill="#0d1828" stroke="#12dce5" strokeWidth="1.6" />
          <path d="M62 64L64.8 66.8L70 61.5" stroke="#12dce5" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      ) : variant === 'terminal' || variant === 'debug' ? (
        <g>
          <rect x="16" y="22" width="64" height="52" rx="8" fill={`url(#${uid}-panel)`} stroke="#12dce5" strokeOpacity="0.45" strokeWidth="1.5" />
          <path d="M16 34H80" stroke="white" strokeOpacity="0.1" strokeWidth="1.2" />
          <circle cx="24" cy="28" r="2" fill="#6e8299" />
          <circle cx="31" cy="28" r="2" fill="#6e8299" />
          <circle cx="38" cy="28" r="2" fill="#12dce5" />
          {variant === 'debug' ? (
            <path d="M26 53H35L41 42L48 63L55 48L60 53H70" stroke="#12dce5" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          ) : (
            <g>
              <path d="M26 46L33 51.5L26 57" stroke="#12dce5" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M38 57H54" stroke="#e2e8f0" strokeWidth="2" strokeLinecap="round" />
              <rect x="57" y="47" width="6" height="11" rx="1" fill="#12dce5" fillOpacity="0.65" />
            </g>
          )}
        </g>
      ) : variant === 'connections' ? (
        <g>
          <rect x="18" y="22" width="24" height="24" rx="6" fill={`url(#${uid}-panel)`} stroke="#12dce5" strokeOpacity="0.45" strokeWidth="1.5" />
          <rect x="54" y="50" width="24" height="24" rx="6" fill={`url(#${uid}-panel)`} stroke="#12dce5" strokeWidth="1.5" />
          <path d="M42 34H66V50M54 62H30V46" stroke="#12dce5" strokeOpacity="0.65" strokeWidth="1.6" strokeDasharray="3 3" strokeLinecap="round" />
          <circle cx="30" cy="34" r="3.5" fill="#12dce5" />
          <circle cx="66" cy="62" r="3.5" fill="#12dce5" />
        </g>
      ) : variant === 'sprint' || variant === 'tasks' ? (
        <g>
          <rect x="18" y="24" width="60" height="48" rx="8" fill={`url(#${uid}-panel)`} stroke="#12dce5" strokeOpacity="0.4" strokeWidth="1.5" />
          <rect x="25" y="33" width="13" height="28" rx="3" fill="#12dce5" fillOpacity="0.12" stroke="#12dce5" strokeOpacity="0.55" strokeWidth="1.3" />
          <rect x="42" y="33" width="13" height="20" rx="3" fill="#0d1828" stroke="#6e8299" strokeOpacity="0.55" strokeWidth="1.3" />
          <rect x="59" y="33" width="13" height="24" rx="3" fill="#0d1828" stroke="#6e8299" strokeOpacity="0.55" strokeWidth="1.3" />
          <circle cx="31.5" cy="40" r="2" fill="#12dce5" />
        </g>
      ) : (
        /* Isometric Buildrs Workspace Cube */
        <g>
          <path d="M48 16L76 32V64L48 80L20 64V32L48 16Z" fill={`url(#${uid}-panel)`} stroke="#12dce5" strokeOpacity="0.55" strokeWidth="1.6" strokeLinejoin="round" />
          <path d="M20 32L48 48L76 32M48 48V80" stroke="#12dce5" strokeOpacity="0.45" strokeWidth="1.4" strokeLinejoin="round" />
          <circle cx="48" cy="48" r="4.5" fill="#12dce5" />
          <circle cx="48" cy="48" r="9" stroke="#12dce5" strokeOpacity="0.35" strokeWidth="1.2" strokeDasharray="2 3" />
        </g>
      )}
    </svg>
  );
}
