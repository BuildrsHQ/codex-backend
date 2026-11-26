const AI_ENV_KEYS = [
  'AI_PROVIDER',
  'OPENROUTER_API_KEY',
  'GEMINI_API_KEY',
  'MISTRAL_API_KEY',
  'GROQ_API_KEY',
  'HUGGINGFACE_API_KEY',
  'LOCAL_PRIVACY_MODE',
  'LOCAL_AI_PROVIDER',
];

describe('AI provider selection', () => {
  let originalEnv;
  let aiRouterService;
  let aiService;

  beforeEach(() => {
    originalEnv = Object.fromEntries(AI_ENV_KEYS.map((key) => [key, process.env[key]]));
    for (const key of AI_ENV_KEYS) delete process.env[key];
    jest.resetModules();
  });

  afterEach(() => {
    for (const key of AI_ENV_KEYS) {
      if (originalEnv[key] === undefined) delete process.env[key];
      else process.env[key] = originalEnv[key];
    }
    jest.restoreAllMocks();
    jest.resetModules();
  });

  function loadServices() {
    aiRouterService = require('../utils/aiRouterService');
    aiService = require('../utils/aiService');
  }

  test('uses OpenRouter automatically when configured', () => {
    process.env.OPENROUTER_API_KEY = 'test-openrouter-key';
    loadServices();

    expect(aiRouterService.resolveProviderName().provider).toBe('openrouter');
    expect(aiService.resolveProvider()).toBe('openrouter');
    expect(aiRouterService.getAvailableProviders().map(({ key }) => key)).toContain('openrouter');
  });

  test('maps legacy provider keys to openrouter when OPENROUTER_API_KEY is configured', () => {
    process.env.AI_PROVIDER = 'groq';
    process.env.OPENROUTER_API_KEY = 'test-openrouter-key';
    loadServices();

    expect(aiRouterService.resolveProviderName().provider).toBe('openrouter');
    expect(aiService.resolveProvider()).toBe('openrouter');
  });

  test('per-request provider overrides AI_PROVIDER', () => {
    process.env.AI_PROVIDER = 'gemini';
    process.env.OPENROUTER_API_KEY = 'test-openrouter-key';
    loadServices();

    expect(aiRouterService.resolveProviderName('openrouter').provider).toBe('openrouter');
    expect(aiService.resolveProvider('openrouter')).toBe('openrouter');
  });

  test('does not fall back when allowProviderFallback is explicitly false', async () => {
    process.env.AI_PROVIDER = 'openrouter';
    process.env.OPENROUTER_API_KEY = 'test-openrouter-key';
    loadServices();
    const orChat = jest.spyOn(aiService, 'chatOpenRouter').mockRejectedValue(new Error('OpenRouter unavailable'));

    const result = await aiService.chat([
      { role: 'user', content: 'hello' },
    ], { provider: 'openrouter', allowProviderFallback: false, aiMaxRetries: 0 });

    expect(result).toEqual({ success: false, error: 'OpenRouter unavailable' });
    expect(orChat).toHaveBeenCalledTimes(1);
  });

  test('normalizes stale or provider-shaped model preferences to null or configured model', async () => {
    process.env.OPENROUTER_API_KEY = 'test-openrouter-key';
    loadServices();

    const configured = aiRouterService.providers.openrouter.model;
    expect(aiRouterService.normalizeModel('openrouter', 'openrouter')).toBeNull();
    expect(aiRouterService.normalizeModel('openrouter', 'retired-model')).toBeNull();
    expect(aiRouterService.normalizeModel('openrouter', configured)).toBe(configured);
    await expect(aiRouterService.validateModel('openrouter', 'retired-model')).resolves.toBe(true);
  });

  test('rejects an unavailable requested provider instead of substituting', () => {
    loadServices();

    expect(() => aiRouterService.resolveProviderName('mistral'))
      .toThrow(/provider "mistral" is selected but not configured/i);
    expect(() => aiService.resolveProvider('mistral'))
      .toThrow(/provider "mistral" is selected but not configured/i);
  });

  test('fails with a configuration error when no cloud provider is available', () => {
    loadServices();

    expect(() => aiRouterService.resolveProviderName())
      .toThrow(/no ai provider configured/i);
    expect(() => aiService.resolveProvider())
      .toThrow(/no ai provider configured/i);
  });

  test('local privacy mode routes locally without a cloud API key', async () => {
    process.env.LOCAL_PRIVACY_MODE = 'true';
    loadServices();
    const routeLocal = jest.spyOn(aiRouterService, 'routeLocal').mockResolvedValue({ success: true });

    await aiRouterService.routeChat([{ role: 'user', content: 'hello' }]);

    expect(routeLocal).toHaveBeenCalledWith(
      [{ role: 'user', content: 'hello' }],
      {},
      'ollama'
    );
  });
});
