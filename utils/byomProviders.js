/**
 * Provider validation for Bring-Your-Own-Model.
 *
 * Central registry of the cloud providers a user can paste a key for, plus the
 * Ollama reachability check. Keeping the provider endpoints here (rather than
 * accepting an arbitrary base URL for API-key mode) means the only user-supplied
 * outbound URL in this feature is the Ollama base URL, which is validated
 * separately below.
 *
 * Validation calls the provider once with the supplied key. The key is never
 * logged and never echoed back in an error.
 */

const axios = require('axios');

const PROVIDERS = Object.freeze({
    openai: {
        label: 'OpenAI',
        async validate(apiKey) {
            await axios.get('https://api.openai.com/v1/models', {
                headers: { Authorization: `Bearer ${apiKey}` },
                timeout: 10000,
                maxRedirects: 0,
            });
        },
    },
    anthropic: {
        label: 'Anthropic',
        async validate(apiKey) {
            await axios.get('https://api.anthropic.com/v1/models', {
                headers: {
                    'x-api-key': apiKey,
                    'anthropic-version': '2023-06-01',
                },
                timeout: 10000,
                maxRedirects: 0,
            });
        },
    },
    openrouter: {
        label: 'OpenRouter',
        async validate(apiKey) {
            await axios.get('https://openrouter.ai/api/v1/key', {
                headers: { Authorization: `Bearer ${apiKey}` },
                timeout: 10000,
                maxRedirects: 0,
            });
        },
    },
});

// Even though Ollama must be allowed to target private/loopback hosts (that is
// the whole point), cloud metadata endpoints are never legitimate and are the
// highest-value SSRF target. Block them explicitly.
const BLOCKED_HOSTNAMES = new Set([
    'metadata',
    'metadata.google.internal',
    'instance-data',
]);
const BLOCKED_IPS = new Set([
    '169.254.169.254',
    '100.100.100.200',
    'fd00:ec2::254',
]);

function providerList() {
    return Object.keys(PROVIDERS);
}

function providerLabel(provider) {
    return PROVIDERS[provider]?.label || provider;
}

async function validateApiKey(provider, apiKey) {
    const entry = PROVIDERS[provider];
    if (!entry) return { ok: false, reason: 'Choose a supported provider.' };
    if (typeof apiKey !== 'string') return { ok: false, reason: 'API key is required.' };
    const key = apiKey.trim();
    if (!key) return { ok: false, reason: 'API key is required.' };
    if (key.length > 4096) return { ok: false, reason: 'API key is too long.' };

    try {
        await entry.validate(key);
        return { ok: true };
    } catch (error) {
        const status = error?.response?.status;
        if (status === 401 || status === 403) {
            return { ok: false, reason: `${entry.label} rejected this API key.` };
        }
        return {
            ok: false,
            reason: `Could not verify the key with ${entry.label}. Check the key and try again.`,
        };
    }
}

/**
 * Parse and constrain an Ollama base URL.
 * Accepts bare host:port (defaults to http://) and returns a normalised origin.
 * Rejects credentials, non-http(s), paths, and cloud metadata targets.
 */
function normalizeOllamaBaseUrl(raw) {
    if (typeof raw !== 'string' || !raw.trim()) {
        return { ok: false, reason: 'A base URL is required.' };
    }
    let value = raw.trim();
    if (value.length > 2048) return { ok: false, reason: 'Base URL is too long.' };
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = `http://${value}`;

    let url;
    try {
        url = new URL(value);
    } catch (_) {
        return { ok: false, reason: 'Enter a valid URL, e.g. http://localhost:11434.' };
    }

    if (!['http:', 'https:'].includes(url.protocol)) {
        return { ok: false, reason: 'Ollama base URL must use http or https.' };
    }
    if (url.username || url.password) {
        return { ok: false, reason: 'Base URL must not include credentials.' };
    }
    if (url.pathname && url.pathname !== '/') {
        return { ok: false, reason: 'Enter the base URL only (no path), e.g. http://localhost:11434.' };
    }

    const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (!hostname) return { ok: false, reason: 'Base URL is missing a host.' };
    if (BLOCKED_HOSTNAMES.has(hostname) || hostname.endsWith('.internal')) {
        return { ok: false, reason: 'That host is not allowed.' };
    }
    if (BLOCKED_IPS.has(url.hostname.replace(/^\[|\]$/g, '').toLowerCase())) {
        return { ok: false, reason: 'That address is not allowed.' };
    }
    if (url.port && (Number(url.port) < 1 || Number(url.port) > 65535)) {
        return { ok: false, reason: 'Invalid port.' };
    }

    return { ok: true, origin: `${url.protocol}//${url.host}` };
}

async function validateOllama(rawBaseUrl) {
    const normalized = normalizeOllamaBaseUrl(rawBaseUrl);
    if (!normalized.ok) return normalized;

    try {
        // Only the tags endpoint is hit, redirects are disabled, the timeout is
        // short, and the response body is reduced to model names — never echoed
        // raw. That keeps the SSRF surface as narrow as the feature allows.
        const response = await axios.get(`${normalized.origin}/api/tags`, {
            timeout: 5000,
            maxRedirects: 0,
            headers: { Accept: 'application/json' },
        });
        const models = Array.isArray(response?.data?.models)
            ? response.data.models
                .map((model) => (typeof model === 'string' ? model : model?.name))
                .filter((name) => typeof name === 'string' && name.trim())
                .slice(0, 100)
            : [];
        return { ok: true, origin: normalized.origin, models };
    } catch (_) {
        return {
            ok: false,
            reason: 'Could not reach an Ollama server at that URL. Check that Ollama is running and the URL is correct.',
        };
    }
}

/**
 * Safe, client-facing projection. Never includes apiKey.
 */
function publicConfig(doc) {
    if (!doc) {
        return {
            configured: false,
            mode: null,
            provider: null,
            baseUrl: null,
            model: null,
            hasApiKey: false,
            lastValidatedAt: null,
        };
    }
    return {
        configured: true,
        mode: doc.mode || null,
        provider: doc.provider || null,
        baseUrl: doc.baseUrl || null,
        model: doc.model || null,
        hasApiKey: doc.mode === 'api_key',
        lastValidatedAt: doc.lastValidatedAt || null,
    };
}

module.exports = {
    PROVIDERS,
    providerList,
    providerLabel,
    validateApiKey,
    normalizeOllamaBaseUrl,
    validateOllama,
    publicConfig,
};
