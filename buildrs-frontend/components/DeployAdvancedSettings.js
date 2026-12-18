import { ChevronDown } from 'lucide-react';
import CustomSelect from './CustomSelect';

/* Advanced deploy options shared by every deploy form in the editor. The
 * fields map 1:1 onto the POST /api/deployments body (see
 * deployAdvancedPayload). Mirrors the Rollout section of the Deployment page. */

export const DEPLOY_ADVANCED_DEFAULTS = {
  strategy: 'bluegreen',
  minReplicas: 1,
  maxReplicas: 1,
  memoryMb: 512,
  cpus: 1,
  preDeploy: '',
  postDeploy: '',
  domains: '',
};

const STRATEGIES = [
  ['bluegreen', 'Blue-green'],
  ['canary', 'Canary'],
];
const MEMORY_OPTIONS = [256, 512, 1024, 2048];
const CPU_OPTIONS = [0.5, 1, 2];
const REPLICA_OPTIONS = [1, 2, 3];

export function parseDomainList(text) {
  return [...new Set(String(text || '')
    .split(/[\s,]+/)
    .map((d) => d.trim().toLowerCase().replace(/\.$/, ''))
    .filter(Boolean))];
}

export function deployAdvancedPayload(v = DEPLOY_ADVANCED_DEFAULTS) {
  const min = Number(v.minReplicas) || 1;
  const max = Math.max(Number(v.maxReplicas) || 1, min);
  return {
    strategy: v.strategy,
    resources: { memoryMb: Number(v.memoryMb), cpus: Number(v.cpus) },
    scaling: { min, max, desired: min },
    hooks: {
      preDeploy: v.preDeploy.trim() || null,
      postDeploy: v.postDeploy.trim() || null,
    },
    customDomains: parseDomainList(v.domains),
  };
}

const labelStyle = { color: '#9aaeba', fontSize: '0.72rem', marginBottom: '0.25rem', display: 'block' };
const hintStyle = { color: '#748194', fontSize: '0.68rem', margin: 0 };
const fieldStyle = {
  fontFamily: 'var(--figma-font-mono)',
  background: '#0a0d15',
  borderColor: 'var(--figma-border-strong)',
};

export default function DeployAdvancedSettings({ value, onChange }) {
  const set = (key) => (e) => onChange({ ...value, [key]: e.target.value });
  const setNum = (key) => (val) => onChange({ ...value, [key]: Number(val) });
  const minReplicas = Number(value.minReplicas);

  return (
    <details className="ed-stat" style={{ color: '#9aaeba' }}>
      <summary style={{ cursor: 'pointer', fontSize: '0.78rem', display: 'flex', alignItems: 'center', gap: '0.35rem', listStyle: 'none' }}>
        <ChevronDown className="w-3.5 h-3.5" /> Advanced settings
      </summary>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', marginTop: '0.7rem' }}>
        <span style={labelStyle}>Rollout</span>
        <div style={{ display: 'flex', gap: '0.4rem' }}>
          {STRATEGIES.map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => onChange({ ...value, strategy: key })}
              className="btn-workspace btn-secondary"
              style={{
                flex: 1,
                borderColor: value.strategy === key ? '#12dce5' : undefined,
                color: value.strategy === key ? '#12dce5' : undefined,
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <p style={hintStyle}>
          {value.strategy === 'canary'
            ? 'One new replica serves traffic and is observed before the rest roll out.'
            : 'Traffic moves to the new version once every replica is healthy.'}
        </p>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
          <div>
            <span style={labelStyle}>Min replicas</span>
            <CustomSelect
              size="sm"
              ariaLabel="Min replicas"
              value={String(value.minReplicas)}
              onChange={setNum('minReplicas')}
              options={REPLICA_OPTIONS.map((n) => ({ value: String(n), label: String(n) }))}
            />
          </div>
          <div>
            <span style={labelStyle}>Max replicas</span>
            <CustomSelect
              size="sm"
              ariaLabel="Max replicas"
              value={String(value.maxReplicas)}
              onChange={setNum('maxReplicas')}
              options={REPLICA_OPTIONS.filter((n) => n >= minReplicas).map((n) => ({ value: String(n), label: String(n) }))}
            />
          </div>
          <div>
            <span style={labelStyle}>Memory limit</span>
            <CustomSelect
              size="sm"
              ariaLabel="Memory limit"
              value={String(value.memoryMb)}
              onChange={setNum('memoryMb')}
              options={MEMORY_OPTIONS.map((m) => ({ value: String(m), label: `${m} MB` }))}
            />
          </div>
          <div>
            <span style={labelStyle}>CPU limit</span>
            <CustomSelect
              size="sm"
              ariaLabel="CPU limit"
              value={String(value.cpus)}
              onChange={setNum('cpus')}
              options={CPU_OPTIONS.map((c) => ({ value: String(c), label: `${c} CPU` }))}
            />
          </div>
        </div>

        <div>
          <span style={labelStyle}>Pre-deploy command</span>
          <input
            type="text" className="ws-input" style={fieldStyle} placeholder="npm run migrate"
            value={value.preDeploy} onChange={set('preDeploy')}
          />
          <p style={hintStyle}>Runs once before the new version starts. If it fails, the current version keeps serving.</p>
        </div>

        <div>
          <span style={labelStyle}>Post-deploy command</span>
          <input
            type="text" className="ws-input" style={fieldStyle} placeholder="npm run warm-cache"
            value={value.postDeploy} onChange={set('postDeploy')}
          />
          <p style={hintStyle}>Runs after the new version is live. A failure is logged and does not roll back.</p>
        </div>

        <div>
          <span style={labelStyle}>Custom domains</span>
          <input
            type="text" className="ws-input" style={fieldStyle} placeholder="shop.example.com, www.example.com"
            value={value.domains} onChange={set('domains')}
          />
          <p style={hintStyle}>Point an A record for each domain at this server first. Certificates are issued automatically.</p>
        </div>
      </div>
    </details>
  );
}
