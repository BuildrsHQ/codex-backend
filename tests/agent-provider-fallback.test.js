/**
 * A run with no stored provider (older executions, tweak follow-ups) must not
 * fail with "Unknown provider: gemini". Legacy provider names are served by
 * OpenRouter, exactly as the router maps them.
 */
describe('legacy provider names reach OpenRouter', () => {
  const saved = { ...process.env };
  afterEach(() => { process.env = { ...saved }; jest.resetModules(); });

  test.each(['gemini', 'groq', 'mistral', 'huggingface'])('callProvider(%s) is served by OpenRouter', async (provider) => {
    process.env.OPENROUTER_API_KEY = 'test-openrouter-key';
    jest.resetModules();
    const aiService = require('../utils/aiService');
    const spy = jest.spyOn(aiService, 'chatOpenRouter').mockResolvedValue({ content: 'ok' });
    await expect(aiService.callProvider(provider, [{ role: 'user', content: 'hi' }], {})).resolves.toEqual({ content: 'ok' });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  test('a genuinely unknown provider is still rejected', async () => {
    process.env.OPENROUTER_API_KEY = 'test-openrouter-key';
    jest.resetModules();
    const aiService = require('../utils/aiService');
    await expect(aiService.callProvider('nonexistent', [], {})).rejects.toThrow('Unknown provider: nonexistent');
  });
});
