/**
 * BYOM runtime adapter tests: request shaping for each provider, key usage,
 * and failure handling. Models/axios stubbed; no network.
 */

let currentConfig = null;
jest.doMock('../models/ByomConfig', () => ({
    findOne: () => ({ select: async () => currentConfig }),
}));

const axiosPost = jest.fn();
jest.doMock('axios', () => ({ post: axiosPost, get: jest.fn() }));

const { tryChat } = require('../utils/byomRuntime');

const messages = [
    { role: 'system', content: 'be terse' },
    { role: 'user', content: 'hello' },
];

beforeEach(() => {
    currentConfig = null;
    axiosPost.mockReset();
});

describe('byomRuntime.tryChat', () => {
    test('returns null when the user has no configuration', async () => {
        expect(await tryChat('u1', messages, {})).toBeNull();
    });

    test('OpenAI api_key: posts to OpenAI with the saved key and model', async () => {
        currentConfig = { mode: 'api_key', provider: 'openai', apiKey: 'sk-openai-secret', model: 'gpt-4o-mini' };
        axiosPost.mockResolvedValue({ data: { choices: [{ message: { content: 'hi from openai' } }] } });

        const result = await tryChat('u1', messages, {});

        expect(result).toMatchObject({ success: true, content: 'hi from openai', provider: 'openai', byom: true });
        expect(JSON.stringify(result)).not.toContain('sk-openai-secret');
        const [url, body, config] = axiosPost.mock.calls[0];
        expect(url).toBe('https://api.openai.com/v1/chat/completions');
        expect(body.model).toBe('gpt-4o-mini');
        expect(config.headers.Authorization).toBe('Bearer sk-openai-secret');
    });

    test('Anthropic api_key: splits system out and uses x-api-key', async () => {
        currentConfig = { mode: 'api_key', provider: 'anthropic', apiKey: 'sk-ant-secret', model: null };
        axiosPost.mockResolvedValue({ data: { content: [{ type: 'text', text: 'hi from claude' }] } });

        const result = await tryChat('u1', messages, {});

        expect(result).toMatchObject({ success: true, content: 'hi from claude', provider: 'anthropic' });
        const [url, body, config] = axiosPost.mock.calls[0];
        expect(url).toBe('https://api.anthropic.com/v1/messages');
        expect(config.headers['x-api-key']).toBe('sk-ant-secret');
        expect(body.system).toBe('be terse');
        expect(body.messages).toEqual([{ role: 'user', content: 'hello' }]);
        expect(body.model).toBe('claude-3-5-sonnet-latest');
    });

    test('OpenRouter api_key: posts to OpenRouter with attribution headers', async () => {
        currentConfig = { mode: 'api_key', provider: 'openrouter', apiKey: 'sk-or-secret', model: 'anthropic/claude-sonnet-5' };
        axiosPost.mockResolvedValue({ data: { choices: [{ message: { content: 'hi from router' } }] } });

        const result = await tryChat('u1', messages, {});

        expect(result.success).toBe(true);
        const [url, body, config] = axiosPost.mock.calls[0];
        expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
        expect(body.model).toBe('anthropic/claude-sonnet-5');
        expect(config.headers['X-Title']).toBe('BuildrsHQ');
        expect(config.headers.Authorization).toBe('Bearer sk-or-secret');
    });

    test('Ollama: posts to the saved base URL', async () => {
        currentConfig = { mode: 'ollama', provider: null, baseUrl: 'http://localhost:11434', model: 'llama3' };
        axiosPost.mockResolvedValue({ data: { message: { content: 'hi from ollama' } } });

        const result = await tryChat('u1', messages, {});

        expect(result).toMatchObject({ success: true, content: 'hi from ollama', provider: 'ollama' });
        const [url, body] = axiosPost.mock.calls[0];
        expect(url).toBe('http://localhost:11434/api/chat');
        expect(body.model).toBe('llama3');
    });

    test('a rejected key returns a safe error with no secret', async () => {
        currentConfig = { mode: 'api_key', provider: 'openai', apiKey: 'sk-rejected-secret', model: 'gpt-4o-mini' };
        axiosPost.mockRejectedValue({ response: { status: 401 } });

        const result = await tryChat('u1', messages, {});

        expect(result.success).toBe(false);
        expect(result.error).toMatch(/rejected/i);
        expect(JSON.stringify(result)).not.toContain('sk-rejected-secret');
    });

    test('an empty provider response is a failure, not a fake success', async () => {
        currentConfig = { mode: 'api_key', provider: 'openai', apiKey: 'sk-x', model: 'gpt-4o-mini' };
        axiosPost.mockResolvedValue({ data: { choices: [{ message: { content: '   ' } }] } });

        const result = await tryChat('u1', messages, {});
        expect(result.success).toBe(false);
        expect(result.error).toMatch(/empty/i);
    });
});
