const { extractPlanText } = require('../utils/agentPlan');

describe('agent implementation plan extraction', () => {
  test('keeps only an explicitly marked plan before generated files', () => {
    const response = [
      '## Implementation Plan',
      '- Inspect the existing pages',
      '- Add the dashboard route',
      '### file: README.md',
      '```md',
      '# Test Portal',
      '```',
    ].join('\n');

    expect(extractPlanText(response)).toBe('- Inspect the existing pages\n- Add the dashboard route');
  });

  test('does not interpret generated README content as a plan', () => {
    const response = [
      'README.md: run instructions',
      '```json',
      '{ "scripts": { "dev": "next dev" } }',
      '```',
      '```tsx',
      'export default function HomePage() { return null; }',
      '```',
    ].join('\n');

    expect(extractPlanText(response)).toBe('');
  });

  test('supports a concise plan-only response', () => {
    expect(extractPlanText('Plan: Refactor the header component.')).toBe('Refactor the header component.');
  });
});
