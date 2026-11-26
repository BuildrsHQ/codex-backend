/**
 * AI provider registry (audit 2026-10-19).
 *
 * The router used to advertise claude-sonnet/gpt-4o/ollama/lm-studio while
 * utils/aiService only implements gemini/mistral/groq/huggingface. Client
 * payloads (agent sockets, agent-v1) can carry a provider name, so picking a
 * "Claude" option was silently served by Gemini with no error anywhere.
 * These tests pin: only implemented providers are listed, and unsupported
 * names are rejected rather than silently substituted.
 */
process.env.OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY || 'test-openrouter-key';

const aiRouterService = require('../utils/aiRouterService');
const aiService = require('../utils/aiService');
const { implementedProviderNames, isImplementedProvider } = require('../config/aiProviders');

const LEGACY = ['claude-sonnet', 'gpt-4o', 'ollama', 'lm-studio'];
const IMPLEMENTED = ['openrouter', 'gemini', 'groq', 'mistral'];

describe('AI provider registry', () => {
    afterEach(() => jest.restoreAllMocks());

    test('router lists only providers aiService can serve', () => {
        expect(Object.keys(aiRouterService.providers).sort()).toEqual([...IMPLEMENTED].sort());
        for (const legacy of LEGACY) {
            expect(aiRouterService.providers[legacy]).toBeUndefined();
        }
    });

    test('router and implementation consume the same registry (#4)', () => {
        const expected = implementedProviderNames().sort();
        expect(Object.keys(aiRouterService.providers).sort()).toEqual(expected);
        expect(Object.keys(aiService.providers).sort()).toEqual(expected);
        for (const name of Object.keys(aiRouterService.providers)) {
            expect(aiRouterService.getProvider(name).implemented).toBe(true);
            expect(isImplementedProvider(name)).toBe(true);
        }
    });

    test('getAvailableProviders hides unconfigured providers', () => {
        const providers = aiRouterService.getAvailableProviders();
        expect(providers.length).toBeGreaterThan(0);
        for (const p of providers) {
            expect(IMPLEMENTED).toContain(p.key);
        }
        const saved = process.env.OPENROUTER_API_KEY;
        delete process.env.OPENROUTER_API_KEY;
        jest.resetModules();
        try {
            const unconfiguredRouter = require('../utils/aiRouterService');
            expect(unconfiguredRouter.getAvailableProviders()).toEqual([]);
        } finally {
            if (saved !== undefined) process.env.OPENROUTER_API_KEY = saved;
            jest.resetModules();
        }
    });

    test('legacy provider names are rejected instead of rerouted', () => {
        expect(() => aiRouterService.resolveProviderName('claude-sonnet'))
            .toThrow(/provider "claude-sonnet" is not supported/i);
    });

    test('implemented provider names pass through or map cleanly to openrouter', () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        const direct = aiRouterService.resolveProviderName('openrouter');
        expect(direct.provider).toBe('openrouter');
        expect(direct.substitutedFrom).toBeNull();
        const mapped = aiRouterService.resolveProviderName('gemini');
        expect(mapped.provider).toBe('openrouter');
        expect(warn).not.toHaveBeenCalled();
    });

    test('aiService rejects unsupported providers instead of substituting', () => {
        expect(() => aiService.resolveProvider('gpt-4o'))
            .toThrow(/provider "gpt-4o" is not supported/i);
    });

    test('primary openrouter provider has fallback models that are not its primary', () => {
        const definitions = require('../config/aiProviders').providerDefinitions();
        const openrouter = definitions.openrouter;
        expect(Array.isArray(openrouter.fallbackModels)).toBe(true);
        expect(openrouter.fallbackModels).not.toContain(openrouter.model);
        expect(openrouter.fallbackModels.length).toBeGreaterThan(0);
    });

    test('fallback models are configurable for openrouter', () => {
        const { providerDefinitions } = require('../config/aiProviders');
        const previous = process.env.OPENROUTER_FALLBACK_MODELS;
        process.env.OPENROUTER_FALLBACK_MODELS = 'anthropic/claude-sonnet-5,anthropic/claude-sonnet-5.5';
        try {
            const openrouter = providerDefinitions().openrouter;
            // The primary is removed from its own fallback list.
            expect(openrouter.fallbackModels).toEqual(['anthropic/claude-sonnet-5']);
        } finally {
            if (previous === undefined) delete process.env.OPENROUTER_FALLBACK_MODELS;
            else process.env.OPENROUTER_FALLBACK_MODELS = previous;
        }
    });
});
