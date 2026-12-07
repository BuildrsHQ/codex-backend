import BrandIcon from './BrandIcon';
import { BuildrsIcon, BuildrsArtwork, ReadinessTelemetryDial } from './BuildrsSvg';

/**
 * Unified BuildrsHQ SVG exports backed by BuildrsSvg (chamfered/stepped-block
 * architectural icons, segmented telemetry dial, and isometric artwork).
 */

export function WorkspaceCubeGlyph({ className = 'w-5 h-5' }) {
  return <BuildrsIcon name="workspace" className={className} />;
}

export function BlueprintRepoGlyph({ className = 'w-4 h-4' }) {
  return <BuildrsIcon name="projects" className={className} />;
}

export function ProjectConfigGlyph({ className = 'w-4 h-4' }) {
  return <BuildrsIcon name="settings" className={className} />;
}

export function SpecContractGlyph({ className = 'w-4 h-4' }) {
  return <BuildrsIcon name="specs" className={className} />;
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
      <rect x="2.2" y="9.5" width="2.6" height="4.2" rx="0.6" fill={activeBars >= 1 ? activeColor : 'rgba(255,255,255,0.14)'} />
      <rect x="6.7" y="6.2" width="2.6" height="7.5" rx="0.6" fill={activeBars >= 2 ? activeColor : 'rgba(255,255,255,0.14)'} />
      <rect x="11.2" y="2.8" width="2.6" height="10.9" rx="0.6" fill={activeBars >= 3 ? activeColor : 'rgba(255,255,255,0.14)'} />
    </svg>
  );
}

export function ProjectMarkGlyph({ sourceType, githubRepoName, size = 'md' }) {
  const isGithub = sourceType === 'github' || Boolean(githubRepoName);
  const frameClass = size === 'lg'
    ? 'h-11 w-11 rounded-xl'
    : 'h-9 w-9 rounded-lg';

  return (
    <div className={`flex shrink-0 items-center justify-center border border-white/[0.1] bg-[#131d2d] ${frameClass}`}>
      {isGithub ? (
        <BrandIcon platform="github" className={size === 'lg' ? 'h-5 w-5 text-[#dee2f6]' : 'h-4 w-4 text-[#dee2f6]'} />
      ) : (
        <BuildrsIcon name="workspace" className={size === 'lg' ? 'h-5 w-5 text-[#12dce5]' : 'h-4 w-4 text-[#12dce5]'} />
      )}
    </div>
  );
}

export function AgentCoreGlyph({ className = 'w-4 h-4' }) {
  return <BuildrsIcon name="agents" className={className} />;
}

export function ValidationGateGlyph({ className = 'w-4 h-4' }) {
  return <BuildrsIcon name="audit" className={className} />;
}

export function DeployPipelineGlyph({ className = 'w-4 h-4' }) {
  return <BuildrsIcon name="deploy" className={className} />;
}

export function McpProtocolGlyph({ className = 'w-4 h-4' }) {
  return <BuildrsIcon name="integrations" className={className} />;
}

export function TerminalWindowGlyph({ className = 'w-4 h-4' }) {
  return <BuildrsIcon name="editor" className={className} />;
}

export function DebugStreamGlyph({ className = 'w-4 h-4' }) {
  return <BuildrsIcon name="debug" className={className} />;
}

export function ReadinessGaugeSvg({ percent = 0, size = 76 }) {
  return <ReadinessTelemetryDial percent={percent} size={size} />;
}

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
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.09] bg-[#131d2d]">
        <BrandIcon platform={key} className={`h-4 w-4 ${BRAND_COLORS[key]}`} />
      </div>
    );
  }
  return (
    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.09] bg-[#131d2d] text-[#12dce5]">
      <BuildrsIcon name={key.includes('deploy') ? 'deploy' : 'integrations'} className="h-4 w-4" />
    </div>
  );
}

export function EmptySchematic({ variant = 'workspace', className = 'w-14 h-14' }) {
  return <BuildrsArtwork variant={variant} className={className} />;
}
