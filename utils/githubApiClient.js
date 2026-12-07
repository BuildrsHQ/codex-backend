const crypto = require('crypto');
const axios = require('axios');
const Integration = require('../models/Integration');
const { throttledLog } = require('./logThrottle');
const { getRedisClients } = require('./redis');

const RECONNECT_COOLDOWN_MS = (() => {
    const n = parseInt(process.env.GITHUB_RECONNECT_COOLDOWN_MS, 10);
    return Number.isFinite(n) && n > 0 ? n : 15 * 60 * 1000;
})();

// Hashed token -> cooldown expiry. In-process (single API instance). The token
// itself is never stored; a 401 stops us from hammering GitHub/logs for a while.
const reconnectCooldown = new Map();

function tokenKey(accessToken) {
    return crypto.createHash('sha256').update(String(accessToken || '')).digest('hex').slice(0, 16);
}

function reconnectRequiredError() {
    const error = new Error('GitHub connection needs to be reconnected (token rejected).');
    error.code = 'GITHUB_RECONNECT_REQUIRED';
    error.reconnectRequired = true;
    return error;
}

function activeCooldown(key) {
    const until = reconnectCooldown.get(key);
    if (!until) return 0;
    if (until <= Date.now()) {
        reconnectCooldown.delete(key);
        return 0;
    }
    return until;
}

function pruneCooldown() {
    if (reconnectCooldown.size <= 5000) return;
    const now = Date.now();
    for (const [key, until] of reconnectCooldown) {
        if (until <= now) reconnectCooldown.delete(key);
    }
}

async function getGitHubIntegration(userId) {
    const integration = await Integration.findOne({
        userId,
        provider: 'github',
        isActive: true
    });

    if (!integration) {
        const error = new Error('GitHub not connected');
        error.code = 'GITHUB_NOT_CONNECTED';
        throw error;
    }

    return integration;
}

const COOLDOWN_KEY_PREFIX = 'github:reconnect:';

async function cooldownActive(key) {
    if (activeCooldown(key)) return true;
    try {
        const redis = await getRedisClients();
        if (!redis) return false;
        const until = Number(await redis.pub.get(COOLDOWN_KEY_PREFIX + key));
        return Number.isFinite(until) && until > Date.now();
    } catch {
        return false;
    }
}

async function markCooldown(key) {
    reconnectCooldown.set(key, Date.now() + RECONNECT_COOLDOWN_MS);
    pruneCooldown();
    try {
        const redis = await getRedisClients();
        if (redis) {
            await redis.pub.set(COOLDOWN_KEY_PREFIX + key, String(Date.now() + RECONNECT_COOLDOWN_MS), 'PX', RECONNECT_COOLDOWN_MS);
        }
    } catch { /* memory fallback already set */ }
}

async function githubAPI(accessToken, endpoint, method = 'GET', data = null, options = {}) {
    const key = tokenKey(accessToken);
    if (await cooldownActive(key)) {
        // A recent 401 already established the token is dead; don't call GitHub
        // or log again until the cooldown expires (shared across instances).
        throw reconnectRequiredError();
    }

    try {
        const response = await axios({
            method,
            url: `https://api.github.com${endpoint}`,
            headers: {
                Authorization: `Bearer ${accessToken}`,
                Accept: 'application/vnd.github.v3+json',
                'User-Agent': 'CODEX-INC-App'
            },
            data,
            timeout: options.timeout || 20000
        });
        return response.data;
    } catch (error) {
        const status = error.response?.status;
        const body = error.response?.data ? JSON.stringify(error.response.data) : '';

        if (status === 401 || (status === 403 && /bad credentials|requires authentication/i.test(body))) {
            await markCooldown(key);
            throttledLog(
                `github-401:${key}`,
                `GitHub API ${status} (reconnect required); suppressing repeats for ${Math.round(RECONNECT_COOLDOWN_MS / 60000)}m`,
                { level: 'warn' }
            );
            throw reconnectRequiredError();
        }

        if (status === 403 && String(error.response?.headers?.['x-ratelimit-remaining']) === '0') {
            throttledLog(`github-ratelimit:${key}`, 'GitHub API rate limit reached; backing off', { level: 'warn' });
            throw error;
        }

        if (status) {
            throttledLog(`github-error:${status}`, `GitHub API error: ${status}`, { level: 'error' });
        } else {
            throttledLog('github-error:network', `GitHub API network error: ${error.message}`, { level: 'error' });
        }
        throw error;
    }
}

module.exports = {
    getGitHubIntegration,
    githubAPI,
    RECONNECT_COOLDOWN_MS,
    _resetCooldownForTests: () => reconnectCooldown.clear()
};
