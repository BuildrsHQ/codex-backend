const { agentAiCallTimeoutMs, agentRunTimeoutMs, DEFAULT_AI_CALL_MS, DEFAULT_RUN_MS } = require('../utils/agentTimeouts');

describe('agent time budgets', () => {
  const saved = { ...process.env };
  afterEach(() => { process.env = { ...saved }; });

  test('a model call is capped at five minutes by default, a run at thirty', () => {
    delete process.env.AGENT_AI_TIMEOUT_MS;
    delete process.env.AGENT_RUN_TIMEOUT_MS;
    expect(agentAiCallTimeoutMs()).toBe(DEFAULT_AI_CALL_MS);
    expect(agentRunTimeoutMs()).toBe(DEFAULT_RUN_MS);
    expect(DEFAULT_AI_CALL_MS).toBe(300000);
    expect(DEFAULT_RUN_MS).toBe(1800000);
  });

  test('the run budget always covers several model calls', () => {
    expect(agentRunTimeoutMs()).toBeGreaterThanOrEqual(agentAiCallTimeoutMs() * 5);
  });

  test('both budgets are configurable and ignore nonsense values', () => {
    process.env.AGENT_AI_TIMEOUT_MS = '120000';
    process.env.AGENT_RUN_TIMEOUT_MS = 'soon';
    expect(agentAiCallTimeoutMs()).toBe(120000);
    expect(agentRunTimeoutMs()).toBe(DEFAULT_RUN_MS);
  });
});
