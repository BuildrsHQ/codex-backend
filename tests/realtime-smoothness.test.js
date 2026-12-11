const fs = require('fs');
const path = require('path');

const read = (rel) => fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf8');

describe('Global realtime smoothness and AI live streaming contracts', () => {
  test('aiService streams public file markers and safe thinking pulses without leaking private reasoning', async () => {
    const prevKey = process.env.OPENROUTER_API_KEY;
    process.env.OPENROUTER_API_KEY = 'or-test-key';
    jest.resetModules();
    const aiService = require('../utils/aiService');

    const encoder = new TextEncoder();
    const sseChunks = [
      'data: {"choices":[{"delta":{"reasoning":"SECRET_PRIVATE_CHAIN_OF_THOUGHT_MUST_STAY_HIDDEN "}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"{\\"changes\\":[{\\"path\\":\\"components/Nav.jsx\\",\\n"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"\\"content\\":\\"export function Nav() { return null; }\\"}]}"}}],"finish_reason":"stop"}\n\n',
      'data: [DONE]\n\n',
    ];
    let idx = 0;
    let fakeNow = 50000;
    jest.spyOn(Date, 'now').mockImplementation(() => {
      fakeNow += 300;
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

    const events = [];
    const result = await aiService.chatOpenRouter(
      [{ role: 'user', content: 'Create Nav' }],
      { model: 'anthropic/claude-fable-5.2', onThought: (entry) => events.push(entry) }
    );
    jest.restoreAllMocks();
    if (prevKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = prevKey;

    expect(result.success).toBe(true);
    expect(events.some((e) => e.type === 'writing' && /components\/Nav\.jsx/.test(e.message))).toBe(true);
    const streams = events.filter((e) => e.type === 'stream');
    expect(streams.length).toBeGreaterThan(0);
    expect(streams.some((e) => e.kind === 'thinking_pulse')).toBe(true);
    expect(streams.some((e) => e.kind === 'content' && e.path === 'components/Nav.jsx')).toBe(true);
    expect(JSON.stringify(streams)).not.toContain('SECRET_PRIVATE_CHAIN_OF_THOUGHT');
  });

  test('frontend hooks use singleton realtimeClient and preserve cached views during background refresh', () => {
    const realtimeClient = read('buildrs-frontend/lib/realtimeClient.js');
    const cachedHook = read('buildrs-frontend/hooks/useCachedData.js');
    const api = read('buildrs-frontend/lib/api.js');
    const aiAgents = read('buildrs-frontend/pages/ai-agents.js');
    const agentRoute = read('routes/agent-v1.js');

    expect(realtimeClient).toContain('subscribeCollabEvent');
    expect(realtimeClient).toContain('subscribeRealtimeDomain');
    expect(cachedHook).toContain('if (!hasDataRef.current) setLoading(true)');
    expect(api).toContain('export function peekApiCache(');
    expect(api).toContain('inFlightGets');
    expect(aiAgents).toContain('liveStreamById');
    // Live durations tick in an isolated component (LiveDuration) so the page
    // does not re-render every second.
    expect(aiAgents).toContain('formatDuration(startedAt, endedAt, tick)');
    expect(aiAgents).toContain('endedAt={endOf(execution)}');
    expect(agentRoute).toContain('if (msg.payload?.ephemeral) return;');
    expect(agentRoute).toContain("router.get('/sessions/:executionId'");

    const dashboardHook = read('buildrs-frontend/hooks/useDashboard.js');
    const dashboardOverview = read('utils/dashboardOverview.js');
    expect(dashboardHook).toContain("subscribeCollabEvent('agent:progress'");
    expect(dashboardHook).toContain("subscribeCollabEvent('agent:execution-status'");
    expect(dashboardOverview).toContain("'members.user': userId");
    expect(dashboardOverview).toContain('visibleLogsForExecution(runningAgent');
  });
});
