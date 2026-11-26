/**
 * P0-2 hosting boot-config checks.
 *
 * Verifies the fail-fast contract for the low-cost deployment:
 *  - production requires an explicit SECRET_ENCRYPTION_KEY, REDIS_URL, R2
 *  - feature flags are strict booleans and enabling one requires its target
 *  - Mongo pool/TLS and IDE strategy are validated
 *
 * Pure function of process.env; no DB/network.
 */

const { validateBootConfig } = require('../utils/bootConfig');

const KEYS = [
    'NODE_ENV', 'JWT_SECRET', 'MONGODB_URI', 'FRONTEND_URL', 'SECRET_ENCRYPTION_KEY',
    'REDIS_URL', 'R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET',
    'R2_PUBLIC_URL', 'SENTRY_DSN', 'OTP_PEPPER', 'STUN_URL', 'ADMIN_API_KEY',
    'FEATURE_DEPLOYMENTS', 'FEATURE_SANDBOX_PREVIEWS', 'DEPLOY_SSH_HOST', 'RUNNER_URL',
    'SANDBOX_PUBLIC_URL', 'MONGODB_MAX_POOL_SIZE', 'MONGODB_TLS', 'IDE_EXEC_STRATEGY',
    'TERMINAL_SSH_HOST', 'TERMINAL_SSH_KEY', 'TERMINAL_SSH_KEY_FILE', 'TERMINAL_EXEC_MODE',
    'TERMINAL_ALLOW_HOST_EXEC', 'IDE_ALLOW_HOST_EXEC', 'TURN_URL', 'TURN_STATIC_SECRET',
];

const saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));

function resetEnv() {
    for (const key of KEYS) delete process.env[key];
}

function productionEnv() {
    resetEnv();
    Object.assign(process.env, {
        NODE_ENV: 'production',
        JWT_SECRET: 'x'.repeat(32),
        MONGODB_URI: ['mongodb', '+srv://user:pass@cluster.example.net/db'].join(''),
        FRONTEND_URL: 'https://app.example.com',
        SECRET_ENCRYPTION_KEY: 'a'.repeat(64),
        REDIS_URL: 'redis://:password@redis:6379/0',
        R2_ACCOUNT_ID: 'account',
        R2_ACCESS_KEY_ID: 'key',
        R2_SECRET_ACCESS_KEY: 'secret',
        R2_BUCKET: 'bucket',
        R2_PUBLIC_URL: 'https://cdn.example.com',
        SENTRY_DSN: 'https://public@sentry.example.com/1',
        OTP_PEPPER: 'pepper',
        STUN_URL: 'stun:stun.example.com:3478',
        ADMIN_API_KEY: 'admin-key',
        FEATURE_DEPLOYMENTS: 'false',
        FEATURE_SANDBOX_PREVIEWS: 'false',
        TERMINAL_EXEC_MODE: 'container',
    });
}

beforeEach(resetEnv);
afterAll(() => {
    for (const key of KEYS) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
    }
});

describe('production hosting requirements', () => {
    test('complete production config has no fatals', () => {
        productionEnv();
        const { fatals } = validateBootConfig();
        expect(fatals).toEqual([]);
    });

    test('missing SECRET_ENCRYPTION_KEY is fatal in production', () => {
        productionEnv();
        delete process.env.SECRET_ENCRYPTION_KEY;
        expect(validateBootConfig().fatals.join(' ')).toMatch(/SECRET_ENCRYPTION_KEY/);
    });

    test('missing REDIS_URL is fatal in production', () => {
        productionEnv();
        delete process.env.REDIS_URL;
        expect(validateBootConfig().fatals.join(' ')).toMatch(/REDIS_URL/);
    });

    test('missing R2 configuration is fatal in production', () => {
        productionEnv();
        delete process.env.R2_BUCKET;
        expect(validateBootConfig().fatals.join(' ')).toMatch(/R2/);
    });

    test('missing SENTRY_DSN warns but is not fatal', () => {
        productionEnv();
        delete process.env.SENTRY_DSN;
        const { fatals, warnings } = validateBootConfig();
        expect(fatals).toEqual([]);
        expect(warnings.join(' ')).toMatch(/SENTRY_DSN/);
    });

    test('plain mongodb:// without TLS warns in production', () => {
        productionEnv();
        process.env.MONGODB_URI = 'mongodb://user:pass@host:27017/db';
        const { warnings } = validateBootConfig();
        expect(warnings.join(' ')).toMatch(/TLS/);
    });
});

describe('feature flags', () => {
    test('non-boolean flag value is fatal', () => {
        productionEnv();
        process.env.FEATURE_DEPLOYMENTS = 'maybe';
        expect(validateBootConfig().fatals.join(' ')).toMatch(/FEATURE_DEPLOYMENTS/);
    });

    test('enabling deployments without a transport is fatal', () => {
        productionEnv();
        process.env.FEATURE_DEPLOYMENTS = 'true';
        delete process.env.DEPLOY_SSH_HOST;
        delete process.env.RUNNER_URL;
        expect(validateBootConfig().fatals.join(' ')).toMatch(/DEPLOY_SSH_HOST or RUNNER_URL/);
    });

    test('enabling previews without a public URL warns', () => {
        productionEnv();
        process.env.FEATURE_SANDBOX_PREVIEWS = 'true';
        delete process.env.SANDBOX_PUBLIC_URL;
        const { warnings } = validateBootConfig();
        expect(warnings.join(' ')).toMatch(/SANDBOX_PUBLIC_URL/);
    });

    test('flags default off and do not block boot', () => {
        productionEnv();
        delete process.env.FEATURE_DEPLOYMENTS;
        delete process.env.FEATURE_SANDBOX_PREVIEWS;
        expect(validateBootConfig().fatals).toEqual([]);
    });
});

describe('mongo / execution knobs', () => {
    test('invalid pool size is fatal', () => {
        productionEnv();
        process.env.MONGODB_MAX_POOL_SIZE = '0';
        expect(validateBootConfig().fatals.join(' ')).toMatch(/MONGODB_MAX_POOL_SIZE/);
    });

    test('non-numeric pool size is fatal', () => {
        productionEnv();
        process.env.MONGODB_MAX_POOL_SIZE = 'many';
        expect(validateBootConfig().fatals.join(' ')).toMatch(/MONGODB_MAX_POOL_SIZE/);
    });

    test('invalid MONGODB_TLS is fatal', () => {
        productionEnv();
        process.env.MONGODB_TLS = 'sometimes';
        expect(validateBootConfig().fatals.join(' ')).toMatch(/MONGODB_TLS/);
    });

    test('unknown IDE_EXEC_STRATEGY warns', () => {
        productionEnv();
        process.env.IDE_EXEC_STRATEGY = 'teleport';
        const { warnings } = validateBootConfig();
        expect(warnings.join(' ')).toMatch(/IDE_EXEC_STRATEGY/);
    });
});

describe('non-production is permissive', () => {
    test('test env does not require R2/Redis/encryption key', () => {
        resetEnv();
        Object.assign(process.env, {
            NODE_ENV: 'test',
            JWT_SECRET: 'x'.repeat(32),
            MONGODB_URI: 'mongodb://localhost:27017/test',
        });
        expect(validateBootConfig().fatals).toEqual([]);
    });
});
