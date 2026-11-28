import BrandIcon from './BrandIcon';

/**
 * Architectural & technical SVG icons tailored to the BuildrsHQ Figma palette.
 * Keeps dashboard surfaces crisp and cohesive without generic icon bubbles.
 */

export function WorkspaceCubeGlyph({ className = 'w-5 h-5' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path
        d="M12 2.75L20.25 7.5V16.5L12 21.25L3.75 16.5V7.5L12 2.75Z"
        fill="#12dce5"
        fillOpacity="0.1"
        stroke="#12dce5"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M3.75 7.5L12 12.25M12 12.25L20.25 7.5M12 12.25V21.25"
        stroke="#a4edf0"
        strokeOpacity="0.75"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="12.25" r="1.6" fill="#12dce5" />
    </svg>
  );
}

export function BlueprintRepoGlyph({ className = 'w-4 h-4' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path
        d="M4.25 6.5C4.25 5.26 5.26 4.25 6.5 4.25H9.6L11.35 6.25H17.5C18.74 6.25 19.75 7.26 19.75 8.5V17.5C19.75 18.74 18.74 19.75 17.5 19.75H6.5C5.26 19.75 4.25 18.74 4.25 17.5V6.5Z"
        fill="#12dce5"
        fillOpacity="0.09"
        stroke="#12dce5"
        strokeWidth="1.45"
        strokeLinejoin="round"
      />
      <path
        d="M8.5 13L10.75 15.25L8.5 17.5M12.5 17.5H15.5"
        stroke="#a4edf0"
        strokeWidth="1.45"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function ProjectConfigGlyph({ className = 'w-4 h-4' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <rect
        x="3.75"
        y="4.25"
        width="16.5"
        height="15.5"
        rx="3"
        fill="#12dce5"
        fillOpacity="0.08"
        stroke="#12dce5"
        strokeOpacity="0.65"
        strokeWidth="1.4"
      />
      <path d="M8 9.25H16M8 12.25H13.5M8 15.25H15" stroke="#c7d2dd" strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="15.5" cy="12.25" r="1.1" fill="#12dce5" />
    </svg>
  );
}

export function SpecContractGlyph({ className = 'w-4 h-4' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <rect
        x="4.5"
        y="3.5"
        width="15"
        height="17"
        rx="2.8"
        fill="#9a4ff8"
        fillOpacity="0.1"
        stroke="#c795e8"
        strokeOpacity="0.78"
        strokeWidth="1.45"
      />
      <path d="M8.5 8.5L10 10L12.75 7.25" stroke="#56e5a9" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M14.25 8.75H16.25M8.5 13H16M8.5 16.25H13.75" stroke="#c7d2dd" strokeOpacity="0.85" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

export function PrioritySignalGlyph({ priority = 'medium', className = 'w-3.5 h-3.5' }) {
  const key = String(priority || 'medium').toLowerCase();
  const activeBars = key === 'critical' || key === 'urgent' ? 3 : key === 'high' ? 3 : key === 'low' ? 1 : 2;
  const activeColor = key === 'critical' || key === 'urgent'
    ? '#ec8f8f'
    : key === 'high'
      ? '#e5b84a'
      : key === 'low'
        ? '#9aaeba'
        : '#12dce5';

  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <rect x="2.2" y="9.5" width="2.6" height="4.2" rx="0.9" fill={activeBars >= 1 ? activeColor : 'rgba(255,255,255,0.14)'} />
      <rect x="6.7" y="6.2" width="2.6" height="7.5" rx="0.9" fill={activeBars >= 2 ? activeColor : 'rgba(255,255,255,0.14)'} />
      <rect x="11.2" y="2.8" width="2.6" height="10.9" rx="0.9" fill={activeBars >= 3 ? activeColor : 'rgba(255,255,255,0.14)'} />
    </svg>
  );
}

export function ProjectMarkGlyph({ sourceType, githubRepoName, size = 'md' }) {
  const isGithub = sourceType === 'github' || Boolean(githubRepoName);
  const frameClass = size === 'lg'
    ? 'h-11 w-11 rounded-xl'
    : 'h-9 w-9 rounded-lg';
  const iconClass = size === 'lg' ? 'h-5 w-5' : 'h-4 w-4';

  if (isGithub) {
    return (
      <div className={`flex ${frameClass} shrink-0 items-center justify-center border border-white/[0.11] bg-[#1d263b]/80`}>
        <BrandIcon platform="github" className={`${iconClass} text-[#dee2f6]`} />
      </div>
    );
  }

  return (
    <div className={`flex ${frameClass} shrink-0 items-center justify-center border border-[#12dce5]/25 bg-[#12dce5]/[0.08]`}>
      <BlueprintRepoGlyph className={iconClass} />
    </div>
  );
}

export function AgentCoreGlyph({ className = 'w-4 h-4' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <rect
        x="6.5"
        y="6.5"
        width="11"
        height="11"
        rx="2.5"
        fill="#12dce5"
        fillOpacity="0.12"
        stroke="#12dce5"
        strokeWidth="1.5"
      />
      <rect x="10" y="10" width="4" height="4" rx="1" fill="#68f7ff" />
      <path
        d="M12 2.5V6.5M12 17.5V21.5M2.5 12H6.5M17.5 12H21.5M8.5 3.5V6.5M15.5 3.5V6.5M8.5 17.5V20.5M15.5 17.5V20.5"
        stroke="#a4edf0"
        strokeOpacity="0.7"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function ValidationGateGlyph({ className = 'w-4 h-4' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path
        d="M12 2.75L19.25 5.85V11.6C19.25 16.25 16.15 19.95 12 21.45C7.85 19.95 4.75 16.25 4.75 11.6V5.85L12 2.75Z"
        fill="#ec8f8f"
        fillOpacity="0.12"
        stroke="#ec8f8f"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M12 8.25V12.5M12 15.6H12.01"
        stroke="#ec8f8f"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function DeployPipelineGlyph({ className = 'w-4 h-4' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <circle cx="6.5" cy="17.5" r="2.5" stroke="#e5b84a" strokeWidth="1.5" fill="#e5b84a" fillOpacity="0.14" />
      <circle cx="17.5" cy="6.5" r="2.5" stroke="#56e5a9" strokeWidth="1.5" fill="#56e5a9" fillOpacity="0.14" />
      <path
        d="M8.5 15.5L15.5 8.5M13.25 6.5H7.5C5.85 6.5 4.5 7.85 4.5 9.5V12.5M19.5 11.5V14.5C19.5 16.15 18.15 17.5 16.5 17.5H11.5"
        stroke="#c7d2dd"
        strokeOpacity="0.75"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function McpProtocolGlyph({ className = 'w-4 h-4' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <circle cx="12" cy="5.5" r="2.25" stroke="#9a4ff8" strokeWidth="1.5" fill="#9a4ff8" fillOpacity="0.16" />
      <circle cx="5.75" cy="17" r="2.25" stroke="#c795e8" strokeWidth="1.5" fill="#9a4ff8" fillOpacity="0.12" />
      <circle cx="18.25" cy="17" r="2.25" stroke="#c795e8" strokeWidth="1.5" fill="#9a4ff8" fillOpacity="0.12" />
      <path
        d="M10.8 7.5L6.9 14.9M13.2 7.5L17.1 14.9M8.1 17H15.9"
        stroke="#c795e8"
        strokeOpacity="0.7"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function TerminalWindowGlyph({ className = 'w-4 h-4' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <rect
        x="3"
        y="4.5"
        width="18"
        height="15"
        rx="3"
        fill="#101d2c"
        stroke="#12dce5"
        strokeOpacity="0.65"
        strokeWidth="1.4"
      />
      <path d="M3 8.5H21" stroke="white" strokeOpacity="0.12" strokeWidth="1.2" />
      <path
        d="M7.5 12.25L10.25 14.5L7.5 16.75M12 16.75H16"
        stroke="#12dce5"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function DebugStreamGlyph({ className = 'w-4 h-4' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <rect
        x="3.5"
        y="4"
        width="17"
        height="16"
        rx="3"
        fill="#56e5a9"
        fillOpacity="0.08"
        stroke="#56e5a9"
        strokeOpacity="0.65"
        strokeWidth="1.4"
      />
      <path
        d="M6.5 12H9.25L11 8.5L13.25 15.5L15 12H17.5"
        stroke="#56e5a9"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function ReadinessGaugeSvg({ percent = 0, size = 64 }) {
  const clamped = Math.max(0, Math.min(100, Number(percent) || 0));
  const strokeWidth = 5;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (clamped / 100) * circumference;
  const strokeColor = clamped >= 80 ? '#56e5a9' : clamped >= 50 ? '#12dce5' : '#e5b84a';

  return (
    <div className="relative inline-flex items-center justify-center shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden="true">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="rgba(255,255,255,0.08)"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={strokeColor}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          style={{ transition: 'stroke-dashoffset 0.5s ease' }}
        />
      </svg>
      <span className="absolute font-mono text-[13px] font-bold tabular-nums text-white">
        {clamped}%
      </span>
    </div>
  );
}

/**
 * Renders an authentic vector mark for workspace connections (GitHub, Figma,
 * Slack, Discord, Notion, VS Code, MCP, Deploy) in a uniform surface tile.
 */
const BRAND_COLORS = {
  github: 'text-[#dee2f6]',
  figma: 'text-[#a4edf0]',
  slack: 'text-[#e5b84a]',
  discord: 'text-[#b0c6ff]',
  notion: 'text-[#dee2f6]',
  vscode: 'text-[#54a4f2]',
};

export function ConnectionMark({ provider }) {
  const key = String(provider || '').toLowerCase();
  if (BRAND_COLORS[key]) {
    return (
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.09] bg-[#1d263b]/70">
        <BrandIcon platform={key} className={`h-4 w-4 ${BRAND_COLORS[key]}`} />
      </div>
    );
  }
  if (key === 'mcp') {
    return (
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#9a4ff8]/25 bg-[#9a4ff8]/10">
        <McpProtocolGlyph className="h-4 w-4" />
      </div>
    );
  }
  return (
    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#56e5a9]/25 bg-[#56e5a9]/10">
      <DeployPipelineGlyph className="h-4 w-4" />
    </div>
  );
}

/**
 * Architectural empty-state illustrations: calm hairline schematics rather than
 * repeating generic icon circles across cards.
 */
export function EmptySchematic({ variant = 'workspace', className = 'w-11 h-11' }) {
  if (variant === 'sprint') {
    return (
      <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
        <rect x="6" y="10" width="10" height="28" rx="2.5" stroke="#748194" strokeOpacity="0.45" strokeWidth="1.3" />
        <rect x="19" y="10" width="10" height="20" rx="2.5" stroke="#12dce5" strokeOpacity="0.55" strokeWidth="1.3" fill="#12dce5" fillOpacity="0.06" />
        <rect x="32" y="10" width="10" height="24" rx="2.5" stroke="#748194" strokeOpacity="0.45" strokeWidth="1.3" />
        <path d="M9 16H13M22 16H26M22 21H25M35 16H39" stroke="#909cad" strokeOpacity="0.65" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    );
  }
  if (variant === 'terminal') {
    return (
      <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
        <rect x="6" y="9" width="36" height="30" rx="4" stroke="#748194" strokeOpacity="0.45" strokeWidth="1.3" fill="#0f131c" />
        <path d="M6 16H42" stroke="white" strokeOpacity="0.08" strokeWidth="1.2" />
        <circle cx="11" cy="12.5" r="1.1" fill="#748194" fillOpacity="0.6" />
        <circle cx="15" cy="12.5" r="1.1" fill="#748194" fillOpacity="0.6" />
        <path d="M13 23L17.5 26.5L13 30" stroke="#12dce5" strokeOpacity="0.75" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M21 30H29" stroke="#909cad" strokeOpacity="0.6" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    );
  }
  if (variant === 'debug') {
    return (
      <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
        <circle cx="24" cy="24" r="15" stroke="#748194" strokeOpacity="0.28" strokeDasharray="3 3" strokeWidth="1.2" />
        <circle cx="24" cy="24" r="9" stroke="#56e5a9" strokeOpacity="0.45" strokeWidth="1.3" fill="#56e5a9" fillOpacity="0.05" />
        <path d="M14 24H18.5L21 19L24.5 29L27.5 24H34" stroke="#56e5a9" strokeOpacity="0.85" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (variant === 'connections') {
    return (
      <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
        <rect x="7" y="17" width="12" height="14" rx="3" stroke="#748194" strokeOpacity="0.5" strokeWidth="1.3" />
        <rect x="29" y="17" width="12" height="14" rx="3" stroke="#12dce5" strokeOpacity="0.6" strokeWidth="1.3" fill="#12dce5" fillOpacity="0.06" />
        <path d="M19 24H29" stroke="#a4edf0" strokeOpacity="0.7" strokeWidth="1.4" strokeDasharray="2.5 2.5" strokeLinecap="round" />
        <circle cx="24" cy="24" r="2" fill="#12dce5" />
      </svg>
    );
  }
  if (variant === 'projects') {
    return (
      <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
        <rect x="8" y="14" width="22" height="22" rx="4" stroke="#748194" strokeOpacity="0.4" strokeWidth="1.3" />
        <rect x="16" y="10" width="24" height="24" rx="4" fill="#0f131c" stroke="#12dce5" strokeOpacity="0.6" strokeWidth="1.35" />
        <path d="M22 18.5L25.25 21.5L22 24.5M27.5 24.5H33.5" stroke="#a4edf0" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="35" cy="29.5" r="1.5" fill="#12dce5" />
      </svg>
    );
  }
  if (variant === 'tasks') {
    return (
      <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
        <rect x="6" y="9" width="36" height="30" rx="4" fill="#0f131c" stroke="#748194" strokeOpacity="0.38" strokeWidth="1.3" />
        <path d="M6 16.5H42" stroke="white" strokeOpacity="0.08" strokeWidth="1.2" />
        <rect x="10.5" y="21" width="10.5" height="13" rx="2.2" fill="#101d2c" stroke="#12dce5" strokeOpacity="0.55" strokeWidth="1.2" />
        <rect x="24" y="21" width="13.5" height="5.5" rx="1.8" fill="#1d263b" stroke="#56e5a9" strokeOpacity="0.5" strokeWidth="1.2" />
        <rect x="24" y="28.5" width="13.5" height="5.5" rx="1.8" stroke="#748194" strokeOpacity="0.45" strokeWidth="1.2" />
        <path d="M13 25.5L15 27.5L18.5 24" stroke="#56e5a9" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="11" cy="12.75" r="1.2" fill="#12dce5" />
        <circle cx="15.2" cy="12.75" r="1.2" fill="#e5b84a" />
      </svg>
    );
  }
  if (variant === 'specs') {
    return (
      <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
        <rect x="10" y="7" width="28" height="34" rx="4" fill="#0f131c" stroke="#c795e8" strokeOpacity="0.55" strokeWidth="1.35" />
        <path d="M16 15.5L18.2 17.7L22.2 13.7" stroke="#56e5a9" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M25.5 16H32.5" stroke="#c7d2dd" strokeOpacity="0.7" strokeWidth="1.4" strokeLinecap="round" />
        <path d="M16 23.5H32.5M16 29.5H27.5M16 35H24" stroke="#909cad" strokeOpacity="0.55" strokeWidth="1.4" strokeLinecap="round" />
        <circle cx="32.5" cy="34.5" r="2.2" fill="#12dce5" fillOpacity="0.8" />
      </svg>
    );
  }
  if (variant === 'readiness') {
    return (
      <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
        <circle cx="24" cy="24" r="14" stroke="#748194" strokeOpacity="0.35" strokeWidth="2.5" />
        <path d="M24 10A14 14 0 0 1 38 24" stroke="#12dce5" strokeOpacity="0.65" strokeWidth="2.5" strokeLinecap="round" />
        <path d="M19 24.5L22.5 28L30 20.5" stroke="#56e5a9" strokeOpacity="0.7" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
      <path
        d="M24 7L39 15.5V32.5L24 41L9 32.5V15.5L24 7Z"
        fill="#12dce5"
        fillOpacity="0.07"
        stroke="#12dce5"
        strokeOpacity="0.55"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <path d="M9 15.5L24 24M24 24L39 15.5M24 24V41" stroke="#a4edf0" strokeOpacity="0.45" strokeWidth="1.3" strokeLinecap="round" />
      <circle cx="24" cy="24" r="2.2" fill="#12dce5" />
    </svg>
  );
}
