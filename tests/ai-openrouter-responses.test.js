/**
 * OpenRouter answers that used to surface as "returned an empty response":
 * content as an array of parts, a 200 body carrying an upstream error, and a
 * reply with no answer text. Each now either yields the text or names its cause.
 */
describe('OpenRouter response handling', () => {
  const saved = { ...process.env };
  let aiService;

  beforeEach(() => {
    process.env.OPENROUTER_API_KEY = 'test-openrouter-key';
    jest.resetModules();
    aiService = require('../utils/aiService');
  });
  afterEach(() => { process.env = { ...saved }; jest.restoreAllMocks(); });

  function mockFetchJson(body) {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => body,
      text: async () => JSON.stringify(body),
      headers: { get: () => null },
    });
  }

  test('content sent as an array of text parts is read as the answer', async () => {
    mockFetchJson({ choices: [{ finish_reason: 'stop', message: { content: [{ type: 'text', text: 'Hello ' }, { type: 'text', text: 'world' }] } }] });
    const result = await aiService.chatOpenRouter([{ role: 'user', content: 'hi' }], { model: 'anthropic/claude-haiku-5.5' });
    expect(result).toMatchObject({ success: true, content: 'Hello world' });
  });

  test('a 200 body carrying an upstream error reports that error', async () => {
    mockFetchJson({ error: { code: 502, message: 'Provider returned error' } });
    await expect(aiService.chatOpenRouter([{ role: 'user', content: 'hi' }], { model: 'x/y' }))
      .rejects.toThrow('OpenRouter: Provider returned error');
  });

  test('no answer text reports the finish reason and is treated as an empty response', async () => {
    mockFetchJson({ choices: [{ finish_reason: 'length', message: { content: null, reasoning: 'thinking…' } }] });
    const result = await aiService.chatOpenRouter([{ role: 'user', content: 'hi' }], { model: 'anthropic/claude-fable-5.2' });
    expect(result.success).toBe(false);
    expect(result.emptyResponse).toBe(true);
    expect(result.error).toMatch(/finish reason length/);
    expect(result.error).toMatch(/reasoning but no answer text/);
  });
});
