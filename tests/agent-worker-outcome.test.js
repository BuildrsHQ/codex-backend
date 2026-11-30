/**
 * The worker's outcome for a run: a model answer with no applicable file change
 * is a failed run (with the plan kept), never a silent "awaiting review".
 * Everything outside the outcome logic is stubbed.
 */
const posted = [];

jest.mock('worker_threads', () => ({
  parentPort: { postMessage: (msg) => posted.push(msg) },
  workerData: { executionId: 'exec-1', taskId: null, workspaceId: null, projectId: null, specIds: [], provider: null, model: null, localPrivacyMode: false },
}));

const mockRequestChangeSet = jest.fn();
jest.mock('../utils/agentRunner', () => ({
  buildAgentContext: () => ({
    messages: [{ role: 'user', content: 'do it' }],
    codeContext: { files: [], fileManifest: { paths: [], total: 0 } },
    contextFiles: [],
    manifest: { paths: [], total: 0 },
  }),
  requestChangeSet: (...args) => mockRequestChangeSet(...args),
  describeAttempts: () => '',
}));
jest.mock('../utils/agentWorkerDatabase', () => ({ connectWorkerDatabase: jest.fn().mockResolvedValue(true) }));
jest.mock('../utils/sddVerificationService', () => ({ verifySpecSnapshots: jest.fn().mockResolvedValue([]) }));
jest.mock('../utils/agentChangeSet', () => ({
  ensureExecutionWorktree: jest.fn().mockResolvedValue({ success: true }),
  stageChanges: jest.fn().mockResolvedValue({ success: true }),
  buildChangeset: jest.fn(() => []),
  mergePendingChanges: (_execution, changes) => changes,
  applyChangesToFileList: (_changes, files) => files,
  summarize: jest.fn(() => ({ filesChanged: [], diffSummary: { filesChanged: 0, insertions: 0, deletions: 0 } })),
  filesWithPendingChanges: (_e, files) => files,
}));
jest.mock('../utils/gitService', () => ({}));
jest.mock('../utils/specVerificationRunner', () => ({ summarizeCommandResults: () => ({ status: 'skipped' }) }));

const saved = { doc: null };
jest.mock('../models/AgentExecution', () => ({
  findById: jest.fn(async () => saved.doc),
}));
jest.mock('../models/LocalProject', () => ({ findById: jest.fn(() => ({ lean: async () => null })) }));
jest.mock('../models/LocalTask', () => ({ findById: jest.fn(() => ({ lean: async () => null })) }));
jest.mock('../models/CodeFile', () => ({ find: jest.fn(() => ({ select: () => ({ lean: async () => [{ path: 'index.js', name: 'index.js', language: 'javascript', content: 'x' }] }) })) }));
jest.mock('../models/SpecModel', () => ({ find: jest.fn(() => ({ lean: async () => [] })) }));

function freshExecution() {
  const doc = {
    _id: 'exec-1',
    taskTitle: 'Original task',
    status: 'running',
    logs: [],
    terminalLog: [],
    metadata: new Map(),
    contextSnapshot: { codebaseSnapshot: { files: [{ path: 'index.js', name: 'index.js', language: 'javascript', content: 'x' }] } },
    save: jest.fn(async () => doc),
  };
  return doc;
}

async function runOnce() {
  posted.length = 0;
  jest.resetModules();
  require('../utils/agentWorker');
  for (let i = 0; i < 200 && !posted.some((m) => m.type === 'complete' || m.type === 'error'); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

beforeEach(() => {
  mockRequestChangeSet.mockReset();
  saved.doc = freshExecution();
});

test('a model answer with no applicable file change fails the run and keeps the plan', async () => {
  mockRequestChangeSet.mockResolvedValue({
    success: true, changes: [], content: 'Plan: update the header.', planOnly: true, exhausted: true, attemptsUsed: 5, attempts: [],
  });
  await runOnce();

  expect(saved.doc.status).toBe('failed');
  expect(saved.doc.summary).toMatch(/no applicable file changes after 5 attempt/);
  expect(saved.doc.plan).toMatch(/update the header/);
  expect(posted.find((m) => m.type === 'error')).toBeTruthy();
  expect(posted.find((m) => m.type === 'complete')).toBeUndefined();
});

test('a run with a failed model call is an error, not a completed run', async () => {
  mockRequestChangeSet.mockResolvedValue({ success: false, error: 'OpenRouter returned no answer text' });
  await runOnce();
  expect(posted.find((m) => m.type === 'error')?.error).toMatch(/no answer text/);
  expect(posted.find((m) => m.type === 'complete')).toBeUndefined();
});

test('progress lists proposed file changes and never forwards private model reasoning', async () => {
  mockRequestChangeSet.mockImplementation(async ({ onThought }) => {
    onThought({ type: 'thinking', message: 'private chain of thought must not be shown' });
    return {
      success: true,
      planOnly: false,
      changes: [{ path: 'app/page.tsx', action: 'update', content: 'export default function Page() {}' }],
      content: '## Implementation Plan\n- Update the page',
      attemptsUsed: 1,
      attempts: [],
    };
  });
  await runOnce();

  const progress = posted.filter((message) => message.type === 'progress').map((message) => message.payload);
  expect(progress).toEqual(expect.arrayContaining([
    expect.objectContaining({
      phase: 'file_change',
      message: 'Prepared file update: app/page.tsx',
      metadata: expect.objectContaining({ path: 'app/page.tsx', action: 'update' }),
    }),
    expect.objectContaining({
      phase: 'tool_start',
      metadata: expect.objectContaining({ tool: 'AI code generation' }),
    }),
  ]));
  expect(JSON.stringify(progress)).not.toContain('private chain of thought');
});
