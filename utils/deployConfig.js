/**
 * Deployment configuration: validation and defaults for the settings a
 * deployment carries (resources, scaling, custom domains, lifecycle hooks and
 * rollout strategy). Pure functions only, so the API layer and the deploy
 * pipeline apply the same rules.
 */

const { toEnvObject } = require('./deployEnv');

class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ConfigError';
  }
}

const STRATEGIES = ['bluegreen', 'canary'];
const MAX_CUSTOM_DOMAINS = 5;
const MAX_HOOK_LENGTH = 500;
const HOSTNAME_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const CONTROL_RE = /[\u0000-\u001f\u007f]/;

function envNumber(name, fallback) {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function platformDomain() {
  return (process.env.DEPLOY_DOMAIN || 'buildrshq.dev').toLowerCase();
}

function resourceLimits() {
  return {
    memoryMb: { label: 'Memory', min: 128, max: envNumber('DEPLOY_MAX_MEMORY_MB', 2048), integer: true, unit: 'MB' },
    cpus: { label: 'CPU', min: 0.1, max: envNumber('DEPLOY_MAX_CPUS', 2), integer: false, unit: ' CPUs' },
    pidsLimit: { label: 'Process limit', min: 20, max: envNumber('DEPLOY_MAX_PIDS_LIMIT', 1024), integer: true, unit: '' },
  };
}

function resourceDefaults() {
  return {
    memoryMb: envNumber('DEPLOY_DEFAULT_MEMORY_MB', 512),
    cpus: envNumber('DEPLOY_DEFAULT_CPUS', 1),
    pidsLimit: envNumber('DEPLOY_DEFAULT_PIDS_LIMIT', 100),
  };
}

function maxReplicas() {
  return Math.floor(envNumber('DEPLOY_MAX_REPLICAS', 3));
}

function resolveResources(input, existing, caps = null) {
  const limits = resourceLimits();
  const maxMem = caps?.maxMemoryMb != null ? Math.min(limits.memoryMb.max, caps.maxMemoryMb) : limits.memoryMb.max;
  const maxCpu = caps?.maxCpus != null ? Math.min(limits.cpus.max, caps.maxCpus) : limits.cpus.max;
  const defaults = resourceDefaults();
  const base = {
    ...defaults,
    memoryMb: Math.min(defaults.memoryMb, maxMem),
    cpus: Math.min(defaults.cpus, maxCpu),
    ...(existing || {}),
  };
  if (input === undefined || input === null) {
    return {
      ...base,
      memoryMb: Math.min(base.memoryMb, maxMem),
      cpus: Math.min(base.cpus, maxCpu),
    };
  }
  if (typeof input !== 'object' || Array.isArray(input)) throw new ConfigError('resources must be an object');
  const out = { ...base };
  const effectiveLimits = {
    ...limits,
    memoryMb: { ...limits.memoryMb, max: maxMem },
    cpus: { ...limits.cpus, max: maxCpu },
  };
  for (const key of Object.keys(effectiveLimits)) {
    if (input[key] === undefined) continue;
    const spec = effectiveLimits[key];
    const n = Number(input[key]);
    if (!Number.isFinite(n) || n < spec.min || n > spec.max) {
      throw new ConfigError(`${spec.label} must be between ${spec.min} and ${spec.max}${spec.unit}`);
    }
    out[key] = spec.integer ? Math.round(n) : Math.round(n * 10) / 10;
  }
  return out;
}

function toInt(value, label) {
  const n = Number(value);
  if (!Number.isInteger(n)) throw new ConfigError(`${label} must be a whole number`);
  return n;
}

function resolveScaling(input, existing, caps = null) {
  const serverCap = maxReplicas();
  const cap = caps?.maxReplicas != null ? Math.min(serverCap, caps.maxReplicas) : serverCap;
  const base = { min: 1, max: 1, desired: 1, ...(existing || {}) };
  const src = input === undefined || input === null ? {} : input;
  if (typeof src !== 'object' || Array.isArray(src)) throw new ConfigError('scaling must be an object');
  const min = src.min === undefined ? base.min : toInt(src.min, 'Minimum replicas');
  const max = src.max === undefined ? base.max : toInt(src.max, 'Maximum replicas');
  if (min < 1) throw new ConfigError('Minimum replicas must be at least 1');
  if (max > cap) throw new ConfigError(`Maximum replicas cannot exceed ${cap} on your current plan`);
  if (max < min) throw new ConfigError('Maximum replicas cannot be less than minimum replicas');
  const desiredRaw = src.desired === undefined ? base.desired : toInt(src.desired, 'Desired replicas');
  const desired = Math.min(max, Math.max(min, desiredRaw));
  return { min, max, desired };
}

function resolveCustomDomains(input, existing, caps = null) {
  if (input === undefined || input === null) return Array.isArray(existing) ? [...existing] : [];
  if (!Array.isArray(input)) throw new ConfigError('customDomains must be a list of hostnames');
  const domainCap = caps?.maxCustomDomains != null ? Math.min(MAX_CUSTOM_DOMAINS, caps.maxCustomDomains) : MAX_CUSTOM_DOMAINS;
  if (input.length > domainCap) {
    throw new ConfigError(
      domainCap === 0
        ? 'Custom domains are not available on the Free plan. Upgrade to Pro to add custom domains.'
        : `At most ${domainCap} custom domain${domainCap === 1 ? '' : 's'} allowed on your current plan`
    );
  }
  const platform = platformDomain();
  const out = [];
  for (const raw of input) {
    const host = String(raw || '').trim().toLowerCase().replace(/\.$/, '');
    if (!HOSTNAME_RE.test(host)) throw new ConfigError(`"${raw}" is not a valid domain name`);
    if (host === platform || host.endsWith(`.${platform}`)) {
      throw new ConfigError(`"${host}" is on the BuildrsHQ domain. Use a domain you own.`);
    }
    if (host.startsWith('www.') && out.includes(host.slice(4))) continue;
    if (!out.includes(host)) out.push(host);
  }
  return out;
}

function resolveHook(value, label) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const text = String(value).trim();
  if (!text) return null;
  if (text.length > MAX_HOOK_LENGTH) throw new ConfigError(`${label} command must be ${MAX_HOOK_LENGTH} characters or fewer`);
  if (CONTROL_RE.test(text)) throw new ConfigError(`${label} command cannot contain line breaks or control characters`);
  return text;
}

function resolveHooks(input, existing) {
  const base = { preDeploy: null, postDeploy: null, ...(existing || {}) };
  if (input === undefined || input === null) return base;
  if (typeof input !== 'object' || Array.isArray(input)) throw new ConfigError('hooks must be an object');
  const pre = resolveHook(input.preDeploy, 'Pre-deploy');
  const post = resolveHook(input.postDeploy, 'Post-deploy');
  return {
    preDeploy: pre === undefined ? base.preDeploy : pre,
    postDeploy: post === undefined ? base.postDeploy : post,
  };
}

function resolveStrategy(input, existing) {
  if (input === undefined || input === null || input === '') return existing || 'bluegreen';
  if (!STRATEGIES.includes(input)) throw new ConfigError(`strategy must be one of: ${STRATEGIES.join(', ')}`);
  return input;
}

/** Validate the env entries that will be written to an env file (one per line). */
function assertEnvEntries(entries = []) {
  for (const entry of entries) {
    if (/[\r\n]/.test(String(entry.value || ''))) {
      throw new ConfigError(`Environment variable ${entry.key} cannot contain line breaks`);
    }
  }
}

/** The settings a release operation needs, read from a stored deployment. */
function configFromDeployment(doc = {}) {
  return {
    resources: resolveResources(undefined, doc.resources),
    customDomains: Array.isArray(doc.customDomains) ? [...doc.customDomains] : [],
    hooks: resolveHooks(undefined, doc.hooks),
    strategy: doc.strategy || 'bluegreen',
    scaling: resolveScaling(undefined, doc.scaling),
  };
}

/** Everything a release operation needs to (re)start a stored deployment. */
function releaseSpecFor(doc, imageTag = doc.currentImage) {
  const cfg = configFromDeployment(doc);
  return {
    sanitized: doc.subdomain,
    imageTag,
    exposePort: doc.exposePort || 80,
    env: toEnvObject(doc.env || []),
    resources: cfg.resources,
    customDomains: cfg.customDomains,
    hooks: cfg.hooks,
    strategy: cfg.strategy,
    replicas: cfg.scaling.desired,
  };
}

module.exports = {
  ConfigError,
  releaseSpecFor,
  STRATEGIES,
  MAX_CUSTOM_DOMAINS,
  resourceDefaults,
  resourceLimits,
  resolveResources,
  resolveScaling,
  resolveCustomDomains,
  resolveHooks,
  resolveStrategy,
  assertEnvEntries,
  configFromDeployment,
  platformDomain,
};
