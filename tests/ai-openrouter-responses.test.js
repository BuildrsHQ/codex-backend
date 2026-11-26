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
    expect(result.finishReason).toBe('length');
    expect(result.reasoningOnly).toBe(true);
    expect(result.error).toMatch(/finish reason length/);
    expect(result.error).toMatch(/reasoning but no answer text/);
  });

  test('reasoning_details without text is also detected as reasoning-only', async () => {
    mockFetchJson({ choices: [{ finish_reason: 'length', message: { content: '', reasoning_details: [{ type: 'reasoning.text', text: 'step 1' }] } }] });
    const result = await aiService.chatOpenRouter([{ role: 'user', content: 'hi' }], { model: 'anthropic/claude-fable-5.2' });
    expect(result.success).toBe(false);
    expect(result.reasoningOnly).toBe(true);
  });

  test('retries the same model with larger max_tokens and low reasoning effort when reasoning exhausts max_tokens', async () => {
    const calls = [];
    global.fetch = jest.fn(async (_url, init) => {
      const body = JSON.parse(init.body);
      calls.push(body);
      const payload = calls.length === 1
        ? { choices: [{ finish_reason: 'length', message: { content: null, reasoning: 'too much thinking' } }] }
        : { choices: [{ finish_reason: 'stop', message: { content: '### file: app.js\n```js\nconsole.log(1);\n```' } }] };
      return {
        ok: true,
        status: 200,
        json: async () => payload,
        text: async () => JSON.stringify(payload),
        headers: { get: () => null },
      };
    });

    const result = await aiService.chat(
      [{ role: 'user', content: 'Implement fix' }],
      { provider: 'openrouter', model: 'anthropic/claude-fable-5.2', allowModelFallback: false }
    );

    expect(result.success).toBe(true);
    expect(result.content).toContain('console.log(1)');
    expect(calls).toHaveLength(2);
    expect(calls[0].max_tokens).toBe(8192);
    expect(calls[1].max_tokens).toBe(16384);
    expect(calls[1].reasoning).toEqual({ effort: 'low' });
  });

  test('streams reasoning, planning, and file markers via onThought when OpenRouter returns SSE', async () => {
    const encoder = new TextEncoder();
    const sseChunks = [
      'data: {"choices":[{"delta":{"reasoning":"Inspecting auth middleware for token validation bug. "}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"## Implementation Plan\\nUpdate session validator.\\n"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"### file: middleware/auth.js\\n```js\\nmodule.exports = {};\\n```"}}],"finish_reason":"stop"}\n\n',
      'data: [DONE]\n\n',
    ];
    let idx = 0;
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => 'text/event-stream' },
      body: {
        getReader: () => ({
          read: async () => (idx < sseChunks.length
            ? { done: false, value: encoder.encode(sseChunks[idx++]) }
            : { done: true, value: undefined }),
        }),
      },
    });

    const thoughts = [];
    const result = await aiService.chatOpenRouter(
      [{ role: 'user', content: 'Fix auth' }],
      { model: 'anthropic/claude-fable-5.2', onThought: (entry) => thoughts.push(entry) }
    );

    expect(result.success).toBe(true);
    expect(result.content).toContain('### file: middleware/auth.js');
    expect(thoughts.some((t) => t.type === 'thinking' && /Inspecting auth middleware/.test(t.message))).toBe(true);
    expect(thoughts.some((t) => t.type === 'planning' && /Implementation Plan/.test(t.message))).toBe(true);
    expect(thoughts.some((t) => t.type === 'writing' && /Drafting middleware\/auth\.js/.test(t.message))).toBe(true);
  });

  test('does not split words mid-token when flushing streamed reasoning deltas', async () => {
    const encoder = new TextEncoder();
    const sseChunks = [
      'data: {"choices":[{"delta":{"reasoning":"I\'m facing a large task, so I want to stay efficient while still produc"}}]}\n\n',
      'data: {"choices":[{"delta":{"reasoning":"ing something coherent across app/page.tsx and globals.css."}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"Done"}}],"finish_reason":"stop"}\n\n',
      'data: [DONE]\n\n',
    ];
    let idx = 0;
    let fakeNow = 10000;
    jest.spyOn(Date, 'now').mockImplementation(() => {
      fakeNow += 700;
      return fakeNow;
    });
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => 'text/event-stream' },
      body: {
        getReader: () => ({
          read: async () => (idx < sseChunks.length
            ? { done: false, value: encoder.encode(sseChunks[idx++]) }
            : { done: true, value: undefined }),
        }),
      },
    });

    const thoughts = [];
    await aiService.chatOpenRouter(
      [{ role: 'user', content: 'Update landing page' }],
      { model: 'anthropic/claude-fable-5.2', onThought: (entry) => thoughts.push(entry) }
    );

    const thinkingText = thoughts.filter((t) => t.type === 'thinking').map((t) => t.message).join(' ');
    expect(thinkingText).toContain('producing something coherent');
    expect(thoughts.some((t) => /\bproduc$/.test(t.message))).toBe(false);
    expect(thoughts.some((t) => /^ing\b/.test(t.message))).toBe(false);
  });

  test('buildSystemPrompt preserves all files sharing a directory with full paths even if an earlier file truncates', () => {
    const prompt = aiService.buildSystemPrompt({
      agentMode: true,
      files: [
        { path: '/app', name: 'layout.tsx', content: 'x'.repeat(25000) },
        { path: '/app', name: 'page.tsx', content: 'export default function Page() { return <main />; }' },
        { path: '/app', name: 'globals.css', content: '@tailwind base;' },
        { path: '/', name: 'package.json', content: '{"name":"demo"}' },
        { path: '/', name: 'tailwind.config.ts', content: 'export default { content: ["./app/**"] };' },
      ],
    });

    expect(prompt).toContain('--- app/layout.tsx ---');
    expect(prompt).toContain('--- app/page.tsx ---');
    expect(prompt).toContain('--- app/globals.css ---');
    expect(prompt).toContain('--- package.json ---');
    expect(prompt).toContain('--- tailwind.config.ts ---');
    expect(prompt).toContain('export default function Page()');
    expect(prompt).toContain('@tailwind base;');
    expect(prompt).toContain('export default { content: ["./app/**"] };');
    expect(prompt).toContain('[File context truncated');
  });
});
