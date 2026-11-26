/**
 * Deployment platform: concurrency slots, configuration rules, the release
 * command builder (secrets stay out of argv), health probe parsing, uptime and
 * autoscale decisions, and framework detection regressions.
 */

jest.mock('../models/Deployment', () => ({
    find: jest.fn(),
    updateOne: jest.fn(),
}));
jest.mock('../utils/notificationTriggers', () => ({
    notifyDeploymentEvent: jest.fn(),
}));

const {
    withSlot,
    isSlotError,
    _memoryAcquire,
    _memoryRelease,
    _resetMemory,
} = require('../utils/deployQueue');
const deployConfig = require('../utils/deployConfig');
const {
    buildRunCommand,
    parseProbeOutput,
    routeLabels,
    containerNameFor,
    normalizeRef,
    detectRuntime,
    buildFileRelPath,
} = require('../utils/deploymentService');
const { nextMonitorState, decideScale } = require('../utils/deployMonitor');

const ENV_KEYS = ['DEPLOY_DOMAIN', 'DEPLOY_MAX_REPLICAS', 'DEPLOY_MAX_MEMORY_MB', 'DEPLOY_PUBLIC_IP'];
const saved = {};
beforeEach(() => {
    for (const k of ENV_KEYS) saved[k] = process.env[k];
    _resetMemory();
});
afterEach(() => {
    for (const k of ENV_KEYS) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
    }
});

describe('slot semaphore (in-process)', () => {
    const base = { lease: 60000, max: 1, waitStale: 60000 };

    test('grants up to max holders and refuses the rest without queueing', () => {
        const a = _memoryAcquire('s1', { ...base, now: 1000, token: 'a', queued: false });
        const b = _memoryAcquire('s1', { ...base, now: 1000, token: 'b', queued: false });
        expect(a.acquired).toBe(true);
        expect(b.acquired).toBe(false);
    });

    test('a holder whose lease expired frees the slot', () => {
        _memoryAcquire('s2', { ...base, now: 1000, token: 'crashed', queued: false });
        const next = _memoryAcquire('s2', { ...base, now: 1000 + 60001, token: 'b', queued: false });
        expect(next.acquired).toBe(true);
    });

    test('renewing with the same token keeps the slot', () => {
        _memoryAcquire('s3', { ...base, now: 1000, token: 'a', queued: false });
        expect(_memoryAcquire('s3', { ...base, now: 50000, token: 'a', queued: false }).acquired).toBe(true);
        expect(_memoryAcquire('s3', { ...base, now: 80000, token: 'b', queued: false }).acquired).toBe(false);
    });

    test('queued waiters are served FIFO and report their position', () => {
        const opts = { ...base, max: 1, queued: true, now: 1000 };
        expect(_memoryAcquire('q', { ...opts, token: 'first' }).acquired).toBe(true);
        const second = _memoryAcquire('q', { ...opts, now: 1100, token: 'second' });
        const third = _memoryAcquire('q', { ...opts, now: 1200, token: 'third' });
        expect(second).toEqual({ acquired: false, position: 1 });
        expect(third).toEqual({ acquired: false, position: 2 });

        _memoryRelease('q', 'first');
        expect(_memoryAcquire('q', { ...opts, now: 1300, token: 'third' }).acquired).toBe(false);
        expect(_memoryAcquire('q', { ...opts, now: 1400, token: 'second' }).acquired).toBe(true);
    });
});

describe('withSlot', () => {
    test('runs fn while holding the slot and releases it afterwards', async () => {
        const result = await withSlot('w1', { max: 1, leaseMs: 60000 }, async () => 'done');
        expect(result).toBe('done');
        // Released: a second non-queued caller can take it.
        await expect(withSlot('w1', { max: 1, leaseMs: 60000 }, async () => 'again')).resolves.toBe('again');
    });

    test('non-queued callers fail fast with SLOT_BUSY', async () => {
        let inside;
        const holder = withSlot('w2', { max: 1, leaseMs: 60000 }, () => new Promise(resolve => { inside = resolve; }));
        await expect(withSlot('w2', { max: 1, leaseMs: 60000 }, async () => 'x')).rejects.toMatchObject({ code: 'SLOT_BUSY' });
        inside('ok');
        await holder;
    });

    test('queued callers wait for a free slot and report their queue position', async () => {
        const positions = [];
        let release;
        const first = withSlot('w3', { max: 1, leaseMs: 60000, queue: true, waitMs: 5000, pollMs: 10 }, () => new Promise(r => { release = r; }));
        const second = withSlot('w3', {
            max: 1, leaseMs: 60000, queue: true, waitMs: 5000, pollMs: 10,
            onQueued: p => positions.push(p),
        }, async () => 'second ran');
        await new Promise(r => setTimeout(r, 40));
        expect(positions).toEqual([1]);
        release('first done');
        await expect(second).resolves.toBe('second ran');
        await first;
    });

    test('a queued caller that never gets a slot times out', async () => {
        let release;
        const holder = withSlot('w4', { max: 1, leaseMs: 60000 }, () => new Promise(r => { release = r; }));
        const err = await withSlot('w4', { max: 1, queue: true, waitMs: 60, pollMs: 10, leaseMs: 60000 }, async () => 'never')
            .catch(e => e);
        expect(isSlotError(err)).toBe(true);
        expect(err.code).toBe('SLOT_TIMEOUT');
        release();
        await holder;
    });
});

describe('deployConfig', () => {
    test('resources default to env-tunable values and are bounded', () => {
        expect(deployConfig.resolveResources()).toMatchObject({ memoryMb: 512, cpus: 1, pidsLimit: 100 });
        expect(deployConfig.resolveResources({ memoryMb: 1024 })).toMatchObject({ memoryMb: 1024 });
        expect(() => deployConfig.resolveResources({ memoryMb: 64 })).toThrow(deployConfig.ConfigError);
        process.env.DEPLOY_MAX_MEMORY_MB = '1024';
        expect(() => deployConfig.resolveResources({ memoryMb: 2048 })).toThrow(/between 128 and 1024/);
    });

    test('custom domains: lowercased, deduped, our own zone is rejected', () => {
        process.env.DEPLOY_DOMAIN = 'buildrshq.dev';
        expect(deployConfig.resolveCustomDomains(['Shop.Example.com', 'shop.example.com'])).toEqual(['shop.example.com']);
        expect(() => deployConfig.resolveCustomDomains(['my-app.buildrshq.dev'])).toThrow(/BuildrsHQ domain/);
        expect(() => deployConfig.resolveCustomDomains(['not a domain'])).toThrow(deployConfig.ConfigError);
        expect(() => deployConfig.resolveCustomDomains(['a.com', 'b.com', 'c.com', 'd.com', 'e.com', 'f.com'])).toThrow(/At most/);
    });

    test('hooks reject line breaks and overly long commands', () => {
        expect(deployConfig.resolveHooks({ preDeploy: 'npm run migrate', postDeploy: '' })).toEqual({
            preDeploy: 'npm run migrate',
            postDeploy: null,
        });
        expect(() => deployConfig.resolveHooks({ preDeploy: 'a\nb' })).toThrow(/line breaks/);
        expect(() => deployConfig.resolveHooks({ postDeploy: 'x'.repeat(501) })).toThrow(/500/);
    });

    test('scaling bounds: min <= desired <= max and max capped per server', () => {
        process.env.DEPLOY_MAX_REPLICAS = '3';
        expect(deployConfig.resolveScaling({ min: 1, max: 3, desired: 2 })).toEqual({ min: 1, max: 3, desired: 2 });
        expect(deployConfig.resolveScaling({ min: 1, max: 3, desired: 9 }).desired).toBe(3);
        expect(() => deployConfig.resolveScaling({ min: 3, max: 2 })).toThrow(/less than minimum/);
        expect(() => deployConfig.resolveScaling({ min: 1, max: 4 })).toThrow(/cannot exceed 3/);
        expect(() => deployConfig.resolveScaling({ min: 0, max: 1 })).toThrow(/at least 1/);
    });

    test('strategy must be a known rollout', () => {
        expect(deployConfig.resolveStrategy('canary')).toBe('canary');
        expect(deployConfig.resolveStrategy(undefined, 'canary')).toBe('canary');
        expect(() => deployConfig.resolveStrategy('big-bang')).toThrow(deployConfig.ConfigError);
    });

    test('env values with line breaks are rejected (env files are line based)', () => {
        expect(() => deployConfig.assertEnvEntries([{ key: 'A', value: 'x\ny' }])).toThrow(/line breaks/);
        expect(() => deployConfig.assertEnvEntries([{ key: 'A', value: 'x y' }])).not.toThrow();
    });
});

describe('release command builder', () => {
    const resources = { memoryMb: 512, cpus: 1, pidsLimit: 100 };

    test('secrets are never on the command line: only the env-file path is passed', () => {
        const cmd = buildRunCommand({
            name: 'deploy-app',
            imageTag: 'deploy-app:1',
            resources,
            envFile: '/home/deployer/deployments/.runenv/x.env',
        });
        expect(cmd).toContain("--env-file '/home/deployer/deployments/.runenv/x.env'");
        expect(cmd).not.toMatch(/--env /);
        expect(cmd).toContain('--memory 512m --memory-swap 512m');
        expect(cmd).toContain('--cpus 1');
        expect(cmd).toContain('--pids-limit 100');
        expect(cmd).toContain('--cap-drop ALL');
    });

    test('one-off hook containers override the image entrypoint and do not restart', () => {
        const cmd = buildRunCommand({
            name: 'deploy-app.hook-1',
            imageTag: 'deploy-app:1',
            resources,
            envFile: '/tmp/e.env',
            oneOff: true,
            command: 'npm run migrate',
        });
        expect(cmd).toContain('--rm --entrypoint sh');
        expect(cmd).not.toContain('--restart');
        expect(cmd.endsWith("'deploy-app:1' -c 'npm run migrate'")).toBe(true);
    });

    test('routing labels cover the subdomain, www and custom domains', () => {
        process.env.DEPLOY_DOMAIN = 'buildrshq.dev';
        const labels = routeLabels({
            sanitized: 'shop',
            exposePort: 3000,
            customDomains: ['shop.example.com'],
        });
        const rule = labels.find(l => l.includes('.rule=')).split('=').slice(1).join('=');
        expect(rule).toBe('Host(`shop.buildrshq.dev`) || Host(`www.shop.buildrshq.dev`) || Host(`shop.example.com`)');
        expect(labels).toContain('traefik.http.services.shop.loadbalancer.server.port=3000');
        expect(labels).toContain('traefik.http.routers.shop.tls.certresolver=letsencrypt');
    });

    test('replica container names cannot collide across subdomains', () => {
        expect(containerNameFor('app')).toBe('deploy-app');
        expect(containerNameFor('app', 2)).toBe('deploy-app.r2');
        // Subdomains cannot contain dots, so "app.r2" can never be a subdomain.
        expect(containerNameFor('app-r2')).not.toBe(containerNameFor('app', 2));
    });

    test('normalizeRef strips the implicit docker.io host used by docker images', () => {
        expect(normalizeRef('docker.io/ns/deploy-app:1')).toBe('ns/deploy-app:1');
        expect(normalizeRef('ns/deploy-app:1')).toBe('ns/deploy-app:1');
    });
});

describe('health probe output', () => {
    test('reads container state and the first healthy answer', () => {
        const parsed = parseProbeOutput([
            'STATE true false 0',
            'OK / 200',
        ].join('\n'));
        expect(parsed.state).toEqual({ running: true, restarting: false, restarts: 0 });
        expect(parsed.ok).toEqual({ path: '/', code: 200 });
    });

    test('no OK line means not healthy yet; crash-loop counters are parsed', () => {
        const parsed = parseProbeOutput('STATE false true 4\nCODE /health 000\n');
        expect(parsed.ok).toBeNull();
        expect(parsed.state.restarts).toBe(4);
        expect(parsed.state.restarting).toBe(true);
    });
});

describe('uptime state transitions', () => {
    const now = new Date('2026-11-25T10:00:00Z');

    test('a single failure does not flip a healthy deployment to down', () => {
        const { next, transition } = nextMonitorState({ status: 'up' }, { ok: false, statusCode: null }, { downAfter: 3, now });
        expect(next.status).toBe('up');
        expect(next.consecutiveFailures).toBe(1);
        expect(transition).toBeNull();
    });

    test('the Nth consecutive failure marks it down exactly once', () => {
        let state = { status: 'up', consecutiveFailures: 2 };
        const down = nextMonitorState(state, { ok: false, statusCode: 502 }, { downAfter: 3, now });
        expect(down.transition).toBe('down');
        expect(down.next.status).toBe('down');
        const stillDown = nextMonitorState({ ...down.next }, { ok: false }, { downAfter: 3, now });
        expect(stillDown.transition).toBeNull();
    });

    test('recovery notifies once and records the time', () => {
        const recovered = nextMonitorState({ status: 'down', consecutiveFailures: 5 }, { ok: true, statusCode: 200, responseTimeMs: 120 }, { now });
        expect(recovered.transition).toBe('recovered');
        expect(recovered.next).toMatchObject({ status: 'up', consecutiveFailures: 0, responseTimeMs: 120 });
        expect(recovered.next.lastUpAt).toEqual(now);
    });

    test('first ever successful check does not announce a recovery', () => {
        expect(nextMonitorState({}, { ok: true, statusCode: 200 }, { now }).transition).toBeNull();
    });
});

describe('autoscale decisions', () => {
    const cfg = { upThreshold: 70, downThreshold: 15, downTicks: 3, cooldownMs: 120000 };
    const base = { min: 1, max: 3, desired: 1, lastScaledAt: null, lowTicks: 0 };
    const now = Date.parse('2026-11-25T10:00:00Z');

    test('sustained high utilisation adds a replica up to max', () => {
        expect(decideScale(base, 85, now, cfg)).toMatchObject({ action: 'up', desired: 2 });
        expect(decideScale({ ...base, desired: 3, max: 3 }, 95, now, cfg)).toMatchObject({ action: 'none', desired: 3 });
    });

    test('scale-down needs several consecutive low samples and respects min', () => {
        const d = { ...base, desired: 2 };
        expect(decideScale(d, 5, now, cfg)).toMatchObject({ action: 'none', lowTicks: 1 });
        expect(decideScale({ ...d, lowTicks: 2 }, 5, now, cfg)).toMatchObject({ action: 'down', desired: 1 });
        expect(decideScale({ ...base, desired: 1, lowTicks: 9 }, 1, now, cfg)).toMatchObject({ action: 'none', desired: 1 });
    });

    test('a change inside the cooldown is ignored', () => {
        const recent = { ...base, desired: 1, lastScaledAt: new Date(now - 30000) };
        expect(decideScale(recent, 95, now, cfg)).toMatchObject({ action: 'none' });
    });

    test('mid-range utilisation resets the low-sample counter', () => {
        expect(decideScale({ ...base, desired: 2, lowTicks: 2 }, 40, now, cfg)).toMatchObject({ action: 'none', lowTicks: 0 });
    });
});

describe('framework detection regressions', () => {
    test('a Next.js project is detected as a frontend build (was a ReferenceError)', () => {
        const detected = detectRuntime([
            { name: 'package.json', path: '/', content: JSON.stringify({ scripts: { build: 'next build' }, dependencies: { next: '14' } }) },
            { name: 'next.config.js', path: '/', content: 'module.exports = {};' },
            { name: 'index.js', path: '/pages/', content: 'export default () => null;' },
        ]);
        expect(detected.runtime).toBe('frontend');
        expect(detected.dockerfile).toContain('RUN npm run build');
        expect(detected.dockerfile).toContain('next", "start"');
    });

    test('a TypeScript server with index.ts is not mistaken for a frontend', () => {
        const detected = detectRuntime([
            { name: 'tsconfig.json', path: '/', content: '{}' },
            { name: 'package.json', path: '/', content: '{}' },
            { name: 'index.ts', path: '/', content: 'console.log("ts");\n' },
        ]);
        expect(detected.runtime).toBe('typescript');
    });

    test('file paths keep their original case for the build context', () => {
        expect(buildFileRelPath({ name: 'Index.HTML', path: '/Site/' })).toBe('Site/Index.HTML');
    });
});
