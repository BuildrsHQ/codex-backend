/**
 * Agent time budgets. One model call (generation for a run) gets AGENT_AI_TIMEOUT_MS;
 * a run as a whole gets AGENT_RUN_TIMEOUT_MS, which must exceed the repair attempts
 * it can make. A call that hangs for the whole run budget is what made runs look
 * endless, so both paths read these values.
 */
const DEFAULT_AI_CALL_MS = 300000; // 5 minutes per model call
const DEFAULT_RUN_MS = 1800000; // 30 minutes per run

function positiveMs(name, fallback) {
  const configured = Number(process.env[name]);
  return Number.isFinite(configured) && configured > 0 ? configured : fallback;
}

function agentAiCallTimeoutMs() {
  return positiveMs('AGENT_AI_TIMEOUT_MS', DEFAULT_AI_CALL_MS);
}

function agentRunTimeoutMs() {
  return positiveMs('AGENT_RUN_TIMEOUT_MS', DEFAULT_RUN_MS);
}

module.exports = { agentAiCallTimeoutMs, agentRunTimeoutMs, DEFAULT_AI_CALL_MS, DEFAULT_RUN_MS };
