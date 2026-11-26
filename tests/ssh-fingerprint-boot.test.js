/**
 * Production SSH pinning contract.
 *
 * An unpinned ssh2 connection verifies nothing, so in production any SSH path
 * that carries credentials or user commands must have a host-key fingerprint.
 * Deployments are only checked while deployments are enabled.
 */

const { validateBootConfig } = require('../utils/bootConfig');

const KEYS = [
    'NODE_ENV', 'JWT_SECRET', 'MONGODB_URI', 'FRONTEND_URL', 'SECRET_ENCRYPTION_KEY',
    'TERMINAL_SSH_HOST', 'TERMINAL_SSH_FINGERPRINT', 'TERMINAL_SSH_KEY', 'TERMINAL_EXEC_MODE',
    'DEPLOY_SSH_HOST', 'DEPLOY_SSH_FINGERPRINT', 'DEPLOY_SSH_HOST_KEY', 'DEPLOY_SSH_KEY',
    'FEATURE_DEPLOYMENTS', 'FEATURE_SANDBOX_PREVIEWS', 'ADMIN_API_KEY', 'TURN_URL', 'TURN_STATIC_SECRET',
    'NEXT_PUBLIC_TURN_CREDENTIAL', 'NEXT_PUBLIC_TURN_USERNAME',
    'REDIS_URL', 'R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET', 'R2_PUBLIC_URL',
    'SENTRY_DSN', 'OTP_PEPPER', 'STUN_URL', 'MONGODB_MAX_POOL_SIZE', 'MONGODB_TLS',
    'IDE_EXEC_STRATEGY', 'SANDBOX_PUBLIC_URL', 'RUNNER_URL',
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
        ADMIN_API_KEY: 'admin-key',
        TERMINAL_EXEC_MODE: 'container',
        // Satisfy the merged #76 production contract so only SSH pinning is
        // under test here.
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
        FEATURE_DEPLOYMENTS: 'false',
        FEATURE_SANDBOX_PREVIEWS: 'false',
    });
}

beforeEach(resetEnv);
afterAll(() => {
    for (const key of KEYS) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
    }
});

describe('terminal SSH pinning', () => {
    test('TERMINAL_SSH_HOST without a fingerprint is fatal in production', () => {
        productionEnv();
        process.env.TERMINAL_SSH_HOST = 'terminal.example.com';
        expect(validateBootConfig().fatals.join(' ')).toMatch(/TERMINAL_SSH_FINGERPRINT/);
    });

    test('a terminal fingerprint satisfies the requirement', () => {
        productionEnv();
        process.env.TERMINAL_SSH_HOST = 'terminal.example.com';
        process.env.TERMINAL_SSH_FINGERPRINT = 'SHA256:abc123';
        expect(validateBootConfig().fatals.join(' ')).not.toMatch(/TERMINAL_SSH_FINGERPRINT/);
    });

    test('a terminal on the deploy host may use the deploy fingerprint', () => {
        productionEnv();
        process.env.TERMINAL_SSH_HOST = 'shared.example.com';
        process.env.DEPLOY_SSH_HOST = 'shared.example.com';
        process.env.DEPLOY_SSH_FINGERPRINT = 'SHA256:deploy';
        expect(validateBootConfig().fatals.join(' ')).not.toMatch(/TERMINAL_SSH_FINGERPRINT/);
    });
});

describe('deploy SSH pinning', () => {
    test('DEPLOY_SSH_HOST without a fingerprint or host key is fatal in production', () => {
        productionEnv();
        process.env.FEATURE_DEPLOYMENTS = 'true';
        process.env.DEPLOY_SSH_HOST = 'deploy.example.com';
        expect(validateBootConfig().fatals.join(' ')).toMatch(/DEPLOY_SSH_FINGERPRINT/);
    });

    test('FEATURE_DEPLOYMENTS=false skips the deploy fingerprint requirement', () => {
        productionEnv();
        process.env.DEPLOY_SSH_HOST = 'deploy.example.com';
        process.env.FEATURE_DEPLOYMENTS = 'false';
        expect(validateBootConfig().fatals.join(' ')).not.toMatch(/DEPLOY_SSH_FINGERPRINT/);
    });

    test('a pinned public host key satisfies the requirement', () => {
        productionEnv();
        process.env.FEATURE_DEPLOYMENTS = 'true';
        process.env.DEPLOY_SSH_HOST = 'deploy.example.com';
        process.env.DEPLOY_SSH_HOST_KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAexample';
        expect(validateBootConfig().fatals.join(' ')).not.toMatch(/DEPLOY_SSH_FINGERPRINT/);
    });
});

test('non-production does not require SSH fingerprints', () => {
    resetEnv();
    Object.assign(process.env, {
        NODE_ENV: 'test',
        JWT_SECRET: 'x'.repeat(32),
        MONGODB_URI: 'mongodb://localhost:27017/test',
        TERMINAL_SSH_HOST: 'terminal.example.com',
        DEPLOY_SSH_HOST: 'deploy.example.com',
    });
    const { fatals } = validateBootConfig();
    expect(fatals.join(' ')).not.toMatch(/FINGERPRINT/);
});
