/**
 * Fail-fast boot config validation (rec 9).
 *
 * Misconfiguration used to surface as cryptic runtime failures (or worse:
 * silently insecure operation). validateBootConfig() returns fatal problems
 * that must abort startup plus non-fatal warnings. Pure function of
 * process.env — safe to unit test without booting the server.
 */
function validateBootConfig({ includeJwtSecret = true } = {}) {
    const fatals = [];
    const warnings = [];

    if (includeJwtSecret) {
        if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
            fatals.push('JWT_SECRET must be set to at least 32 characters before the server can listen.');
        }
    }

    if (!process.env.MONGODB_URI) {
        fatals.push('MONGODB_URI is not set — the server cannot serve without a database.');
    }

    const sek = process.env.SECRET_ENCRYPTION_KEY;
    if (sek && !/^[0-9a-fA-F]{64}$/.test(sek)) {
        fatals.push(
            'SECRET_ENCRYPTION_KEY must be 64 hex characters (32 bytes). ' +
            "Generate one with: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\" " +
            'or unset it to derive the key from JWT_SECRET.'
        );
    }

    const isProd = process.env.NODE_ENV === 'production';

    // --- Hosting contract (P0-2) ---
    // Production must not derive the secret-encryption key from JWT_SECRET:
    // rotating the auth secret would make stored integration/BYOM secrets
    // permanently undecryptable.
    if (isProd && !sek) {
        fatals.push('SECRET_ENCRYPTION_KEY must be set in production (64 hex characters).');
    }
    if (isProd && !process.env.REDIS_URL) {
        fatals.push('REDIS_URL must be set in production (sessions, rate limits, socket fan-out).');
    }
    if (isProd) {
        const r2Required = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET', 'R2_PUBLIC_URL'];
        const r2Missing = r2Required.filter((key) => !process.env[key]);
        if (r2Missing.length) {
            fatals.push(`Cloudflare R2 must be configured in production; missing: ${r2Missing.join(', ')}.`);
        }
        if (!process.env.SENTRY_DSN) {
            warnings.push('SENTRY_DSN is not set — production error tracking is disabled.');
        }
        if (!process.env.OTP_PEPPER) {
            warnings.push('OTP_PEPPER is not set — OTP hashing falls back to JWT_SECRET.');
        }
        if (!process.env.STUN_URL) {
            warnings.push('STUN_URL is not set — using the public default STUN server.');
        }
    }

    // Feature flags are strict booleans; a typo must not silently enable a
    // dangerous surface.
    const parseBool = (name) => {
        const raw = process.env[name];
        if (raw === undefined || raw === '') return null;
        const value = String(raw).toLowerCase();
        if (!['true', 'false', '1', '0'].includes(value)) {
            fatals.push(`${name} must be true or false.`);
            return null;
        }
        return value === 'true' || value === '1';
    };
    const deploymentsEnabled = parseBool('FEATURE_DEPLOYMENTS');
    const previewsEnabled = parseBool('FEATURE_SANDBOX_PREVIEWS');
    if (deploymentsEnabled === true && !process.env.DEPLOY_SSH_HOST && !process.env.RUNNER_URL) {
        fatals.push('FEATURE_DEPLOYMENTS=true requires DEPLOY_SSH_HOST or RUNNER_URL.');
    }
    if (previewsEnabled === true && !process.env.SANDBOX_PUBLIC_URL) {
        warnings.push('FEATURE_SANDBOX_PREVIEWS=true but SANDBOX_PUBLIC_URL is not set.');
    }

    // Mongo / execution knobs.
    const pool = process.env.MONGODB_MAX_POOL_SIZE;
    if (pool && (!/^\d+$/.test(pool) || Number(pool) < 1 || Number(pool) > 200)) {
        fatals.push('MONGODB_MAX_POOL_SIZE must be an integer between 1 and 200.');
    }
    const tlsRaw = String(process.env.MONGODB_TLS || '').toLowerCase();
    if (tlsRaw && !['true', 'false', '1', '0'].includes(tlsRaw)) {
        fatals.push('MONGODB_TLS must be true or false.');
    }
    if (isProd && /^mongodb:\/\//i.test(process.env.MONGODB_URI || '') && !['true', '1'].includes(tlsRaw)) {
        warnings.push('MONGODB_URI is a plain mongodb:// URI and MONGODB_TLS is not true — Atlas requires TLS.');
    }
    if (process.env.IDE_EXEC_STRATEGY && !['vps', 'docker', 'host'].includes(process.env.IDE_EXEC_STRATEGY)) {
        warnings.push('IDE_EXEC_STRATEGY should be one of vps|docker|host.');
    }

    // SSH host-key verification is mandatory in production. An unpinned ssh2
    // connection verifies nothing, so anything on the network path could
    // impersonate the host and receive the private key or user commands.
    if (isProd && process.env.TERMINAL_SSH_HOST) {
        const sharesDeployHost = process.env.DEPLOY_SSH_HOST
            && process.env.TERMINAL_SSH_HOST === process.env.DEPLOY_SSH_HOST;
        if (!process.env.TERMINAL_SSH_FINGERPRINT
            && !(sharesDeployHost && (process.env.DEPLOY_SSH_FINGERPRINT || process.env.DEPLOY_SSH_HOST_KEY))) {
            fatals.push('TERMINAL_SSH_FINGERPRINT must be set in production when TERMINAL_SSH_HOST is configured.');
        }
    }
    if (isProd && deploymentsEnabled === true && process.env.DEPLOY_SSH_HOST
        && !process.env.DEPLOY_SSH_FINGERPRINT && !process.env.DEPLOY_SSH_HOST_KEY) {
        fatals.push('DEPLOY_SSH_FINGERPRINT or DEPLOY_SSH_HOST_KEY must be set in production when deployments are enabled.');
    }

    if (process.env.TURN_STATIC_SECRET && !process.env.TURN_URL) {
        warnings.push('TURN_STATIC_SECRET is set but TURN_URL is not — no TURN credentials will be issued.');
    }
    if (process.env.TURN_URL && !process.env.TURN_STATIC_SECRET) {
        warnings.push('TURN_URL is set but TURN_STATIC_SECRET is not — only STUN will be served to WebRTC clients.');
    }

    if (!process.env.ADMIN_API_KEY) {
        warnings.push(
            'ADMIN_API_KEY is not set — platform admin endpoints (ban/unban) are disabled.'
        );
    }
    if (process.env.NODE_ENV === 'production' && process.env.IDE_ALLOW_HOST_EXEC === 'true') {
        warnings.push(
            'IDE_ALLOW_HOST_EXEC=true in production: the Run button executes user code ' +
            'on the application host. Only for locked-down dev machines.'
        );
    }
    const hostTerminalOptIn = process.env.TERMINAL_ALLOW_HOST_EXEC === 'true';
    if (process.env.NODE_ENV === 'production' && hostTerminalOptIn) {
        warnings.push(
            'TERMINAL_ALLOW_HOST_EXEC=true in production: terminal shells run on the application host. ' +
            'Only for locked-down machines; prefer VPS transport.'
        );
    }
    if (
        process.env.NODE_ENV === 'production' &&
        !hostTerminalOptIn &&
        String(process.env.TERMINAL_EXEC_MODE || 'auto').toLowerCase() !== 'container' &&
        !process.env.TERMINAL_SSH_HOST &&
        !process.env.DEPLOY_SSH_HOST
    ) {
        warnings.push(
            'Terminal sessions will fail closed in production: no VPS transport is configured ' +
            'and local PTY shells are disabled. Set TERMINAL_SSH_HOST or DEPLOY_SSH_HOST.'
        );
    }
    if (process.env.TERMINAL_SSH_HOST && !process.env.TERMINAL_SSH_KEY && !process.env.TERMINAL_SSH_KEY_FILE) {
        warnings.push(
            'TERMINAL_SSH_HOST is set without a key (TERMINAL_SSH_KEY or TERMINAL_SSH_KEY_FILE) — ' +
            'dedicated terminal VPS is half-configured; shells fall back to the deploy VPS or host PTY.'
        );
    }
    if (!process.env.FRONTEND_URL) {
        const message = 'FRONTEND_URL is not set — checkout callback URLs will contain "undefined" ' +
            'and emailed links will be broken. Set it to the public frontend origin.';
        if (process.env.NODE_ENV === 'production') fatals.push(message);
        else warnings.push(message);
    } else {
        try {
            const url = new URL(process.env.FRONTEND_URL);
            if (!['http:', 'https:'].includes(url.protocol)) throw new Error('unsupported protocol');
        } catch {
            fatals.push('FRONTEND_URL must be a valid http(s) URL.');
        }
    }
    if ((process.env.NEXT_PUBLIC_TURN_CREDENTIAL || process.env.NEXT_PUBLIC_TURN_USERNAME) && !process.env.TURN_STATIC_SECRET) {
        warnings.push(
            'NEXT_PUBLIC_TURN_* credentials ship in the JS bundle — move to TURN_URL + TURN_STATIC_SECRET ' +
            'and let clients fetch short-lived credentials from /api/rtc/ice-servers.'
        );
    }

    return { fatals, warnings };
}

module.exports = { validateBootConfig };
