/**
 * SSH host key verification
 *
 * Every SSH path used to either pass `StrictHostKeyChecking=no` with
 * `/dev/null` as the known_hosts file, or connect with ssh2 without a
 * `hostVerifier` — i.e. no verification at all, so anything on the network path
 * could impersonate the deploy VPS and receive the private key material.
 *
 * Two mechanisms, both opt-in via env:
 *   - DEPLOY_SSH_FINGERPRINT / TERMINAL_SSH_FINGERPRINT — OpenSSH SHA256
 *     fingerprint ("SHA256:abc…", the prefix is optional). Used as an ssh2
 *     `hostVerifier`.
 *   - DEPLOY_SSH_HOST_KEY — the full public host key line. Written to a
 *     known_hosts file used by the ssh CLI with StrictHostKeyChecking=yes.
 *
 * Without a fingerprint the ssh2 paths warn once and continue (so an existing
 * deployment is not cut off), and the CLI path falls back to
 * StrictHostKeyChecking=accept-new against a real known_hosts file instead of
 * /dev/null (first use is trusted, later key changes are refused).
 */

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

function fingerprintOfHostKey(key) {
    const buf = Buffer.isBuffer(key) ? key : Buffer.from(String(key || ''));
    return `SHA256:${crypto.createHash('sha256').update(buf).digest('base64').replace(/=+$/, '')}`;
}

function normalizeFingerprint(value) {
    if (!value) return null;
    const trimmed = String(value).trim().replace(/^["']|["']$/g, '');
    if (!trimmed) return null;
    return trimmed.startsWith('SHA256:') ? trimmed : `SHA256:${trimmed}`;
}

function expectedFingerprint(prefix = 'DEPLOY_SSH') {
    return normalizeFingerprint(process.env[`${prefix}_FINGERPRINT`]);
}

const warned = new Set();

/**
 * ssh2 hostVerifier for a given env prefix. Returns undefined when no
 * fingerprint is configured (ssh2 then performs no verification, as before).
 */
function hostVerifier(prefix = 'DEPLOY_SSH') {
    const expected = expectedFingerprint(prefix);
    if (!expected) {
        if (!warned.has(prefix)) {
            warned.add(prefix);
            console.warn(`[ssh] ${prefix}_FINGERPRINT is not set — host key is not pinned.`);
        }
        return undefined;
    }
    return (key) => {
        const actual = fingerprintOfHostKey(key);
        if (actual !== expected) {
            console.error(`[ssh] host key mismatch (${prefix}): expected ${expected}, got ${actual}`);
            return false;
        }
        return true;
    };
}

function knownHostsPath() {
    const custom = process.env.DEPLOY_KNOWN_HOSTS_FILE;
    if (custom) return custom;
    const candidates = [
        path.join(os.homedir(), '.ssh', 'codex_known_hosts'),
        path.join(os.tmpdir(), 'codex_known_hosts'),
    ];
    for (const candidate of candidates) {
        try {
            fs.mkdirSync(path.dirname(candidate), { recursive: true, mode: 0o700 });
            return candidate;
        } catch (_) { /* try next */ }
    }
    return candidates[candidates.length - 1];
}

function hostEntry(host, port = 22) {
    return Number(port) === 22 ? String(host) : `[${host}]:${port}`;
}

/**
 * ssh CLI arguments that verify the host key.
 * - With DEPLOY_SSH_HOST_KEY: pin the key in known_hosts and require an exact match.
 * - Without it: accept-new (trust on first use, refuse later changes) instead of /dev/null.
 */
function cliHostKeyArgs(host, port = 22) {
    const file = knownHostsPath();
    const pinnedKey = process.env.DEPLOY_SSH_HOST_KEY;
    if (pinnedKey) {
        const entry = `${hostEntry(host, port)} ${String(pinnedKey).trim()}`;
        try {
            const existing = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
            if (!existing.split('\n').some((line) => line.trim() === entry)) {
                fs.appendFileSync(file, `${existing && !existing.endsWith('\n') ? '\n' : ''}${entry}\n`, { mode: 0o600 });
            }
        } catch (error) {
            console.warn('[ssh] could not write known_hosts:', error.message);
        }
        return ['-o', 'StrictHostKeyChecking=yes', '-o', `UserKnownHostsFile=${file}`];
    }
    return ['-o', 'StrictHostKeyChecking=accept-new', '-o', `UserKnownHostsFile=${file}`];
}

module.exports = {
    fingerprintOfHostKey,
    normalizeFingerprint,
    expectedFingerprint,
    hostVerifier,
    knownHostsPath,
    cliHostKeyArgs,
};
