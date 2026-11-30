const fs = require('fs');
const path = require('path');

const read = (rel) => fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf8');

describe('AI agent view session', () => {
  test('shows the request, live session state, and a readable progress timeline', () => {
    const page = read('buildrs-frontend/pages/ai-agents.js');
    const styles = read('buildrs-frontend/styles/AiAgents.module.css');

    expect(page).toContain('function sessionPrompt(execution)');
    expect(page).toContain('function sessionActivityState(execution, latestLog)');
    expect(page).toContain("'Waiting for review'");
    expect(page).toContain("'Thinking'");
    expect(page).toContain("'Acting'");
    expect(page).toContain('aria-label="Session conversation"');
    expect(page).toContain('Run in Background');
    expect(page).toContain('Review Now');
    expect(page).toContain('Ask agent or type @ to mention a subagent');
    expect(page).toContain('function AgentApproachCard(');
    expect(page).toContain('function AgentResponseCard(');
    expect(page).toContain('function InlineCodeDiff(');
    expect(page).toContain('navigator.clipboard.writeText(copyText)');
    expect(page).toContain('aria-label="Agent response and code changes"');
    expect(page).toContain('function actionPlanSteps(plan)');
    expect(page).toContain('() => actionPlanSteps(execution.plan)');
    expect(page).not.toContain('actionPlanSteps(execution.plan || execution.summary)');
    expect(page).toContain('aria-label="Agent action plan"');
    expect(page).toContain('Current focus');
    expect(page).toContain('Progress &amp; actions');
    expect(page).toContain('private model reasoning is not shown');
    expect(page).toContain('entry.metadata?.tool');
    expect(page).toContain('entry.metadata?.path');
    expect(page).toContain("!String(entry.type || '').toLowerCase().includes('thinking')");
    expect(page).toContain('className={s.activityRow}');
    expect(styles).toContain('.actionPlanCard');
    expect(styles).toContain('.activityRow');
    expect(styles).toContain('.activityDetails');
    expect(styles).toContain('.activityOverview { grid-template-columns: minmax(0, 1fr); }');
  });
});
