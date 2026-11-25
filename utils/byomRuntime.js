/**
 * Bring-Your-Own-Model runtime.
 *
 * When a caller opts in (`codeContext.useByom` + `codeContext.userId`) and the
 * user has a saved configuration, `aiService.chat` routes the request through
 * this module instead of the deployment's managed provider.
 *
 * The stored API key is decrypted by the ByomConfig getter only in memory, is
 * attached to the outbound request, and is never logged or returned.
 */

const axios = require('axios');
const ByomConfig = require('../models/ByomConfig');

const DEFAULTS = Object.freeze({
    openai: {
        endpoint: 'https://api.openai.com/v1/chat/completions',
        model: 'gpt-4o-mini',
    },
    openrouter: {
        endpoint: 'https://openrouter.ai/api/v1/chat/completions',
        model: 'openai/gpt-4o-mini',
    },
    anthropic: {
        endpoint: 'https://api.anthropic.com/v1/messages',
        model: 'claude-3-5-sonnet-latest',
        version: '2023-06-01',
    },
});

function maxTokens() {
    return parseInt(process.env.BYOM_MAX_TOKENS, 10)
        || parseInt(process.env.AI_MAX_TOKENS, 10)
        || 4096;
}

function toOpenAiMessages(messages) {
    return messages.map((message) => ({ role: message.role, content: message.content }));
}

function splitForAnthropic(messages) {
    const system = messages
        .filter((message) => message.role === 'system')
        .map((message) => message.content)
        .join('\n\n')
        .trim();
    const conversation = messages
        .filter((message) => message.role !== 'system')
        .map((message) => ({
            role: message.role === 'assistant' ? 'assistant' : 'user',
            content: String(message.content ?? ''),
        }));
    if (!conversation.length) conversation.push({ role: 'user', content: '' });
    return { system: system || undefined, messages: conversation };
}

async function loadConfig(userId) {
    if (!userId) return null;
    // Do NOT .lean(): the apiKey getter (decryption) only runs on a document.
    return ByomConfig.findOne({ userId }).select('+apiKey');
}

async function chatOllama(config, messages, timeoutMs) {
    const base = String(config.baseUrl || '').replace(/\/+$/, '');
    if (!base) {
        return { success: false, error: 'Your Ollama base URL is missing. Reconnect it on the Bring Your Own Model page.' };
    }
    const model = config.model || 'llama3';
    const response = await axios.post(`${base}/api/chat`, {
        model,
        messages: toOpenAiMessages(messages),
        stream: false,
        options: {
            temperature: parseFloat(process.env.AI_TEMPERATURE) || 0.7,
            num_predict: maxTokens(),
        },
    }, {
        timeout: timeoutMs,
        headers: { 'Content-Type': 'application/json' },
    });

    const content = response?.data?.message?.content || response?.data?.response || '';
    if (typeof content !== 'string' || !content.trim()) {
        return { success: false, error: 'Your Ollama model returned an empty response.' };
    }
    return { success: true, content, provider: 'ollama', model, byom: true };
}

async function chatApiKey(config, messages, timeoutMs) {
    const provider = config.provider;
    const defaults = DEFAULTS[provider];
    if (!defaults) {
        return { success: false, error: 'Your saved model provider is not supported. Reconnect it on the Bring Your Own Model page.' };
    }

    const apiKey = config.apiKey; // decrypted by the model getter, in memory only
    if (!apiKey) {
        return { success: false, error: 'Your saved API key is missing. Reconnect it on the Bring Your Own Model page.' };
    }
    const model = config.model || defaults.model;

    if (provider === 'anthropic') {
        const { system, messages: conversation } = splitForAnthropic(messages);
        const response = await axios.post(defaults.endpoint, {
            model,
            max_tokens: maxTokens(),
            ...(system ? { system } : {}),
            messages: conversation,
        }, {
            timeout: timeoutMs,
            headers: {
                'x-api-key': apiKey,
                'anthropic-version': defaults.version,
                'Content-Type': 'application/json',
            },
        });
        const content = Array.isArray(response?.data?.content)
            ? response.data.content
                .filter((block) => block && block.type === 'text')
                .map((block) => block.text)
                .join('\n')
            : '';
        if (!content.trim()) {
            return { success: false, error: 'Anthropic returned an empty response.' };
        }
        return { success: true, content, provider, model, byom: true };
    }

    const headers = {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
    };
    if (provider === 'openrouter') {
        headers['HTTP-Referer'] = process.env.FRONTEND_URL || 'https://buildrshq.dev';
        headers['X-Title'] = 'BuildrsHQ';
    }

    const response = await axios.post(defaults.endpoint, {
        model,
        messages: toOpenAiMessages(messages),
        max_tokens: maxTokens(),
        temperature: parseFloat(process.env.AI_TEMPERATURE) || 0.7,
    }, { timeout: timeoutMs, headers });

    const content = response?.data?.choices?.[0]?.message?.content || '';
    if (typeof content !== 'string' || !content.trim()) {
        return { success: false, error: `${provider} returned an empty response.` };
    }
    return { success: true, content, provider, model, byom: true };
}

/**
 * Run a chat through the user's saved model.
 * Returns null when the user has no configuration (caller falls back to the
 * managed provider); otherwise returns a result envelope.
 */
async function tryChat(userId, messages, codeContext = {}) {
    let config;
    try {
        config = await loadConfig(userId);
    } catch (error) {
        console.error('[byom] config lookup failed:', error.message);
        return { success: false, error: 'Could not load your Bring Your Own Model settings.' };
    }
    if (!config || !config.mode) return null;

    const timeoutMs = Number(codeContext.timeoutMs) > 0 ? Number(codeContext.timeoutMs) : 60000;

    try {
        if (config.mode === 'ollama') return await chatOllama(config, messages, timeoutMs);
        if (config.mode === 'api_key') return await chatApiKey(config, messages, timeoutMs);
        return { success: false, error: 'Your model configuration is incomplete. Reconnect it on the Bring Your Own Model page.' };
    } catch (error) {
        const status = error?.response?.status;
        const detail = status === 401 || status === 403
            ? 'The provider rejected your saved API key. Reconnect it on the Bring Your Own Model page.'
            : error?.response?.data?.error?.message || error?.message || 'request failed';
        return { success: false, error: `Your model request failed: ${detail}` };
    }
}

module.exports = { tryChat, DEFAULTS };
