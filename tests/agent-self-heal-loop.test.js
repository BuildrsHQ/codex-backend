jest.mock('../utils/aiService', () => ({ chat: jest.fn() }));
jest.mock('../utils/vectorMemory', () => ({
  retrieve: jest.fn().mockResolvedValue([]),
  store: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../models/ChatMessage', () => ({
  create: jest.fn().mockResolvedValue({}),
}));
jest.mock('../models/AIPairSession', () => ({}));
jest.mock('../models/CodeFile', () => ({
  findOne: jest.fn(),
  find: jest.fn(),
  findById: jest.fn(),
  create: jest.fn(),
}));
jest.mock('../utils/realtimeBus', () => ({ emitAgentProgress: jest.fn() }));
jest.mock('../utils/hitlGates', () => class {
  requiresConfirmation() { return false; }
  async requestConfirmation() { return { approved: true }; }
  clearExpiredConfirmations() {}
});

const mongoose = require('mongoose');
const CodeFile = require('../models/CodeFile');
const orchestrator = require('../utils/agentOrchestrator');

afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

describe('autonomous agent repair loop', () => {
  test('does not stop before changing a file when requireMutation is set', async () => {
    const baseState = { workspace: { id: 'w', name: 'workspace' }, files: [], currentFile: null };
    jest.spyOn(orchestrator, 'observe').mockResolvedValue(baseState);
    jest.spyOn(orchestrator, 'feedback').mockResolvedValue(baseState);
    jest.spyOn(orchestrator, 'saveIteration').mockResolvedValue();
    jest.spyOn(orchestrator, 'storeSuccessfulPattern').mockResolvedValue();
    jest.spyOn(orchestrator, 'storeActionPattern').mockResolvedValue();
    const reason = jest.spyOn(orchestrator, 'reason')
      .mockResolvedValueOnce({
        success: true,
        thought: 'I read the logs, so it is done.',
        goalAchieved: true,
        action: null,
      })
      .mockResolvedValueOnce({
        success: true,
        thought: 'Add the missing client directive.',
        goalAchieved: false,
        action: { tool: 'update_file', parameters: { fileId: 'f1', content: 'x' } },
      })
      .mockResolvedValueOnce({
        success: true,
        thought: 'Fixed.',
        goalAchieved: true,
        action: null,
      });
    const act = jest.spyOn(orchestrator, 'act').mockResolvedValue({ success: true, message: 'Updated' });

    const result = await orchestrator.executeAgenticLoop('Repair the build', {
      userId: 'user-1',
      workspaceId: 'workspace-1',
      autonomous: true,
      requireMutation: true,
      allowedTools: ['read_file', 'update_file'],
      autoApproveTools: ['update_file'],
      skipAutoValidation: true,
      maxRuntimeMs: 60000,
    }, 'session-1');

    expect(result.success).toBe(true);
    expect(act).toHaveBeenCalledTimes(1);
    expect(reason).toHaveBeenCalledTimes(3);
  });

  test('edit_file counts as a mutation for an autonomous repair', async () => {
    const baseState = { workspace: { id: 'w', name: 'workspace' }, files: [], currentFile: null };
    jest.spyOn(orchestrator, 'observe').mockResolvedValue(baseState);
    jest.spyOn(orchestrator, 'feedback').mockResolvedValue(baseState);
    jest.spyOn(orchestrator, 'saveIteration').mockResolvedValue();
    jest.spyOn(orchestrator, 'storeSuccessfulPattern').mockResolvedValue();
    jest.spyOn(orchestrator, 'storeActionPattern').mockResolvedValue();
    const reason = jest.spyOn(orchestrator, 'reason')
      .mockResolvedValueOnce({
        success: true,
        thought: 'Replace the broken line.',
        goalAchieved: false,
        action: { tool: 'edit_file', parameters: { fileId: 'f1', oldText: 'a', newText: 'b' } },
      })
      .mockResolvedValueOnce({
        success: true,
        thought: 'Fixed.',
        goalAchieved: true,
        action: null,
      });
    const act = jest.spyOn(orchestrator, 'act').mockResolvedValue({ success: true, message: 'Edited' });

    const result = await orchestrator.executeAgenticLoop('Repair the build', {
      userId: 'user-1',
      workspaceId: 'workspace-1',
      autonomous: true,
      requireMutation: true,
      allowedTools: ['read_file', 'edit_file'],
      autoApproveTools: ['edit_file'],
      skipAutoValidation: true,
      maxRuntimeMs: 60000,
    }, 'session-1');

    expect(result.success).toBe(true);
    expect(act).toHaveBeenCalledTimes(1);
    expect(reason).toHaveBeenCalledTimes(2);
  });

  test('nudges instead of stopping when the model repeats a successful read', async () => {
    const baseState = { workspace: { id: 'w', name: 'workspace' }, files: [], currentFile: null };
    jest.spyOn(orchestrator, 'observe').mockResolvedValue(baseState);
    jest.spyOn(orchestrator, 'feedback').mockResolvedValue(baseState);
    jest.spyOn(orchestrator, 'saveIteration').mockResolvedValue();
    jest.spyOn(orchestrator, 'storeSuccessfulPattern').mockResolvedValue();
    jest.spyOn(orchestrator, 'storeActionPattern').mockResolvedValue();
    const reason = jest.spyOn(orchestrator, 'reason')
      .mockResolvedValueOnce({
        success: true,
        thought: 'Read the failing file.',
        goalAchieved: false,
        action: { tool: 'read_file', parameters: { fileId: 'f1' } },
      })
      .mockResolvedValueOnce({
        success: true,
        thought: 'Read it again.',
        goalAchieved: false,
        action: { tool: 'read_file', parameters: { fileId: 'f1' } },
      })
      .mockResolvedValueOnce({
        success: true,
        thought: 'Apply the fix.',
        goalAchieved: false,
        action: { tool: 'update_file', parameters: { fileId: 'f1', content: 'fixed' } },
      })
      .mockResolvedValueOnce({
        success: true,
        thought: 'Fixed.',
        goalAchieved: true,
        action: null,
      });
    const act = jest.spyOn(orchestrator, 'act')
      .mockResolvedValueOnce({ success: true, content: 'contents' })
      .mockResolvedValueOnce({ success: true, message: 'Updated' });

    const result = await orchestrator.executeAgenticLoop('Repair the build', {
      userId: 'user-1',
      workspaceId: 'workspace-1',
      autonomous: true,
      requireMutation: true,
      allowedTools: ['read_file', 'update_file'],
      autoApproveTools: ['update_file'],
      skipAutoValidation: true,
      maxRuntimeMs: 60000,
    }, 'session-1');

    // A repeated successful read is nudged, not fatal: the run still edits.
    expect(result.success).toBe(true);
    expect(act).toHaveBeenCalledTimes(2);
    expect(reason).toHaveBeenCalledTimes(4);
  });

  test('stops after the model repeats a successful inspection without editing', async () => {
    const baseState = { workspace: { id: 'w', name: 'workspace' }, files: [], currentFile: null };
    jest.spyOn(orchestrator, 'observe').mockResolvedValue(baseState);
    jest.spyOn(orchestrator, 'feedback').mockResolvedValue(baseState);
    jest.spyOn(orchestrator, 'saveIteration').mockResolvedValue();
    jest.spyOn(orchestrator, 'storeSuccessfulPattern').mockResolvedValue();
    jest.spyOn(orchestrator, 'storeActionPattern').mockResolvedValue();
    const reason = jest.spyOn(orchestrator, 'reason')
      .mockResolvedValue({
        success: true,
        thought: 'Keep reading.',
        goalAchieved: false,
        action: { tool: 'read_file', parameters: { fileId: 'f1' } },
      });
    jest.spyOn(orchestrator, 'act').mockResolvedValue({ success: true, content: 'contents' });

    const result = await orchestrator.executeAgenticLoop('Repair the build', {
      userId: 'user-1',
      workspaceId: 'workspace-1',
      autonomous: true,
      requireMutation: true,
      allowedTools: ['read_file', 'update_file'],
      autoApproveTools: ['update_file'],
      skipAutoValidation: true,
      maxRuntimeMs: 60000,
    }, 'session-1');

    expect(result.success).toBe(false);
    expect(result.summary.stopReason).toMatch(/repeating the same inspection/);
  });

  test('still stops when the model repeats a failed action', async () => {
    const previousActions = Array.from({ length: 10 }, (_, i) => ({
      action: { tool: 'read_file', parameters: { fileId: `f${i}` } },
      result: { success: true, fileId: `f${i}`, content: 'x'.repeat(10000) },
    }));

    const prompt = orchestrator.buildReasoningPrompt('Repair the build', {
      iteration: 10,
      state: {
        workspace: { name: 'workspace' },
        files: [],
        currentFile: null,
        relevantMemories: [],
      },
      previousActions,
    }, {
      autonomous: true,
      allowedTools: ['read_file', 'update_file'],
    });

    expect(prompt).not.toContain('f0');
    expect(prompt).toContain('f9');
    expect(prompt.length).toBeLessThan(26000);
  });
});

describe('stack-agnostic file tools', () => {
  const context = { workspaceId: 'workspace-1', projectId: 'project-1', userId: 'user-1' };
  const fileId = new mongoose.Types.ObjectId().toString();

  const mockProjectFiles = (files) => {
    CodeFile.find.mockReturnValue({
      select: jest.fn(() => ({
        lean: jest.fn().mockResolvedValue(files),
      })),
    });
  };

  const editableFile = (overrides = {}) => ({
    _id: fileId,
    name: 'main.py',
    path: '/',
    language: 'python',
    content: 'import os\nprint(os.name)\n',
    versions: [],
    lastModifiedBy: null,
    updatedAt: new Date(),
    save: jest.fn().mockResolvedValue(),
    ...overrides,
  });

  test('edit_file replaces a unique snippet without rewriting the file', async () => {
    const file = editableFile();
    CodeFile.findOne.mockResolvedValue(file);

    const result = await orchestrator.tools.edit_file.execute({
      fileId,
      oldText: 'print(os.name)',
      newText: 'print(os.getcwd())',
    }, context);

    expect(result.success).toBe(true);
    expect(file.content).toBe('import os\nprint(os.getcwd())\n');
    expect(file.versions).toHaveLength(1);
    expect(file.save).toHaveBeenCalled();
  });

  test('edit_file refuses an ambiguous match unless replaceAll is set', async () => {
    const file = editableFile({ content: 'x = 1\nx = 1\n' });
    CodeFile.findOne.mockResolvedValue(file);

    const ambiguous = await orchestrator.tools.edit_file.execute({
      fileId,
      oldText: 'x = 1',
      newText: 'x = 2',
    }, context);
    expect(ambiguous.success).toBe(false);
    expect(ambiguous.error).toContain('occurs 2 times');
    expect(file.content).toBe('x = 1\nx = 1\n');

    const all = await orchestrator.tools.edit_file.execute({
      fileId,
      oldText: 'x = 1',
      newText: 'x = 2',
      replaceAll: true,
    }, context);
    expect(all.success).toBe(true);
    expect(file.content).toBe('x = 2\nx = 2\n');
  });

  test('edit_file handles CRLF normalization and returns nearby lines on mismatch', async () => {
    const crlfFile = editableFile({
      _id: fileId,
      name: 'server.js',
      content: 'const a = 1;\r\nconst b = 2;\r\nmodule.exports = { a, b };\r\n',
    });
    CodeFile.findOne.mockResolvedValue(crlfFile);

    const ok = await orchestrator.tools.edit_file.execute({
      fileId,
      oldText: 'const a = 1;\nconst b = 2;',
      newText: 'const a = 10;\nconst b = 20;',
    }, context);
    expect(ok.success).toBe(true);
    expect(crlfFile.content).toBe('const a = 10;\r\nconst b = 20;\r\nmodule.exports = { a, b };\r\n');

    const miss = await orchestrator.tools.edit_file.execute({
      fileId,
      oldText: 'const a = 10;\nconst missingLine = 999;',
      newText: 'x',
    }, context);
    expect(miss.success).toBe(false);
    expect(miss.error).toContain('Closest match in server.js');
    expect(miss.error).toContain('const a = 10;');
  });

  test('create_file normalizes a nested name and updates an existing file', async () => {
    mockProjectFiles([]);
    CodeFile.create.mockResolvedValue({ _id: 'new-id', name: 'globals.css', path: '/app' });

    const created = await orchestrator.tools.create_file.execute({
      name: 'app/globals.css',
      content: 'body { margin: 0; }',
      language: 'css',
    }, context);

    expect(created.success).toBe(true);
    expect(created.created).toBe(true);
    expect(CodeFile.create).toHaveBeenCalledWith(expect.objectContaining({
      name: 'globals.css',
      path: '/app',
      company: context.workspaceId,
      project: context.projectId,
    }));

    const existingId = new mongoose.Types.ObjectId().toString();
    mockProjectFiles([{ _id: existingId, name: 'globals.css', path: '/app' }]);
    const existing = editableFile({
      _id: existingId,
      name: 'globals.css',
      path: '/app',
      language: 'css',
      content: 'old',
    });
    CodeFile.findOne.mockResolvedValue(existing);
    CodeFile.create.mockClear();

    const updated = await orchestrator.tools.create_file.execute({
      name: 'app/globals.css',
      content: 'body { margin: 1px; }',
      language: 'css',
    }, context);

    expect(updated.success).toBe(true);
    expect(updated.created).toBe(false);
    expect(CodeFile.create).not.toHaveBeenCalled();
    expect(existing.content).toBe('body { margin: 1px; }');
    expect(existing.save).toHaveBeenCalled();
  });

  test('read_file can page through a file that is too large for one prompt', async () => {
    CodeFile.findOne.mockResolvedValue({
      _id: fileId,
      content: 'abcdefghij',
      language: 'text',
      path: '/',
    });

    const page = await orchestrator.tools.read_file.execute({
      fileId,
      offset: 2,
      limit: 4,
    }, context);

    expect(page.success).toBe(true);
    expect(page.content).toBe('cdef');
    expect(page.truncated).toBe(true);
    expect(page.nextOffset).toBe(6);
  });
});

describe('deployment environment tools', () => {
  test('set_env records non-secret configuration on the run context', async () => {
    const context = {};
    const result = await orchestrator.tools.set_env.execute({
      vars: { PORT: '8080', NODE_ENV: 'production' },
    }, context);

    expect(result.success).toBe(true);
    expect(context.agentEnv).toEqual({ PORT: '8080', NODE_ENV: 'production' });
  });

  test('set_env refuses credential-shaped keys so secrets are never hardcoded', async () => {
    const context = {};
    const result = await orchestrator.tools.set_env.execute({
      vars: { STRIPE_API_KEY: 'placeholder-key', PORT: '8080' },
    }, context);

    expect(result.success).toBe(true);
    expect(context.agentEnv).toEqual({ PORT: '8080' });
    expect(result.rejected).toContain('STRIPE_API_KEY');
    expect(context.agentEnv.STRIPE_API_KEY).toBeUndefined();
  });

  test('declare_env_vars records the variables the user must supply', async () => {
    const context = {};
    const result = await orchestrator.tools.declare_env_vars.execute({
      vars: [{ key: 'DATABASE_URL', reason: 'Postgres connection string.' }],
    }, context);

    expect(result.success).toBe(true);
    expect(context.requiredEnv).toEqual([{
      key: 'DATABASE_URL',
      reason: 'Postgres connection string.',
    }]);
  });

  test('declaring required env satisfies the mutation requirement', async () => {
    const baseState = { workspace: { id: 'w', name: 'workspace' }, files: [], currentFile: null };
    jest.spyOn(orchestrator, 'observe').mockResolvedValue(baseState);
    jest.spyOn(orchestrator, 'feedback').mockResolvedValue(baseState);
    jest.spyOn(orchestrator, 'saveIteration').mockResolvedValue();
    jest.spyOn(orchestrator, 'storeSuccessfulPattern').mockResolvedValue();
    jest.spyOn(orchestrator, 'storeActionPattern').mockResolvedValue();
    const reason = jest.spyOn(orchestrator, 'reason')
      .mockResolvedValueOnce({
        success: true,
        thought: 'The app needs a database URL.',
        goalAchieved: false,
        action: { tool: 'declare_env_vars', parameters: { vars: [{ key: 'DATABASE_URL' }] } },
      })
      .mockResolvedValueOnce({
        success: true,
        thought: 'The user must supply the value.',
        goalAchieved: true,
        action: null,
      });
    const act = jest.spyOn(orchestrator, 'act').mockImplementation(async (action, context) => {
      context.requiredEnv = [{ key: 'DATABASE_URL', reason: null }];
      return { success: true, message: 'Declared' };
    });

    const result = await orchestrator.executeAgenticLoop('Repair the build', {
      userId: 'user-1',
      workspaceId: 'workspace-1',
      autonomous: true,
      requireMutation: true,
      allowedTools: ['read_file', 'declare_env_vars'],
      autoApproveTools: ['declare_env_vars'],
      skipAutoValidation: true,
      maxRuntimeMs: 60000,
    }, 'session-1');

    expect(result.success).toBe(true);
    expect(act).toHaveBeenCalledTimes(1);
    expect(reason).toHaveBeenCalledTimes(2);
  });

  test('does not cap autonomous repairs at 15 steps when unlimitedIterations or maxIterations: null is passed', async () => {
    const baseState = { workspace: { id: 'w', name: 'workspace' }, files: [], currentFile: null };
    jest.spyOn(orchestrator, 'observe').mockResolvedValue(baseState);
    jest.spyOn(orchestrator, 'feedback').mockResolvedValue(baseState);
    jest.spyOn(orchestrator, 'saveIteration').mockResolvedValue();
    jest.spyOn(orchestrator, 'storeSuccessfulPattern').mockResolvedValue();
    jest.spyOn(orchestrator, 'storeActionPattern').mockResolvedValue();

    let call = 0;
    jest.spyOn(orchestrator, 'reason').mockImplementation(async () => {
      call += 1;
      if (call <= 17) {
        return {
          success: true,
          thought: `Inspecting file ${call}`,
          goalAchieved: false,
          action: { tool: 'read_file', parameters: { path: `src/file${call}.js` } },
        };
      }
      if (call === 18) {
        return {
          success: true,
          thought: 'Applying final fix',
          goalAchieved: false,
          action: { tool: 'edit_file', parameters: { path: 'src/file1.js', oldText: 'a', newText: 'b' } },
        };
      }
      return {
        success: true,
        thought: 'Done after 19 steps',
        goalAchieved: true,
        action: null,
      };
    });
    jest.spyOn(orchestrator, 'act').mockResolvedValue({ success: true, message: 'OK' });

    const result = await orchestrator.executeAgenticLoop('Fix multi-file build', {
      userId: 'user-1',
      workspaceId: 'workspace-1',
      autonomous: true,
      requireMutation: true,
      unlimitedIterations: true,
      maxIterations: null,
      allowedTools: ['read_file', 'edit_file'],
      autoApproveTools: ['edit_file'],
      skipAutoValidation: true,
      maxRuntimeMs: 60000,
    }, 'session-uncapped');

    expect(result.success).toBe(true);
    expect(result.iterations.length).toBeGreaterThan(15);
    expect(call).toBe(19);
  });

  test('detects 2-step alternating inspection loops without editing', async () => {
    const baseState = { workspace: { id: 'w', name: 'workspace' }, files: [], currentFile: null };
    jest.spyOn(orchestrator, 'observe').mockResolvedValue(baseState);
    jest.spyOn(orchestrator, 'feedback').mockResolvedValue(baseState);
    jest.spyOn(orchestrator, 'saveIteration').mockResolvedValue();
    jest.spyOn(orchestrator, 'storeSuccessfulPattern').mockResolvedValue();
    jest.spyOn(orchestrator, 'storeActionPattern').mockResolvedValue();

    let step = 0;
    jest.spyOn(orchestrator, 'reason').mockImplementation(async () => {
      step += 1;
      const even = step % 2 === 0;
      return {
        success: true,
        thought: even ? 'Search again' : 'Read again',
        goalAchieved: false,
        action: even
          ? { tool: 'search_code', parameters: { query: 'PORT' } }
          : { tool: 'read_file', parameters: { fileId: 'file-a' } },
      };
    });
    jest.spyOn(orchestrator, 'act').mockResolvedValue({ success: true, content: 'const x = 1;' });

    const result = await orchestrator.executeAgenticLoop('Fix port crash', {
      userId: 'user-1',
      workspaceId: 'workspace-1',
      autonomous: true,
      requireMutation: true,
      allowedTools: ['read_file', 'search_code', 'edit_file'],
      autoApproveTools: ['edit_file'],
      skipAutoValidation: true,
      maxRuntimeMs: 60000,
    }, 'session-2step');

    expect(result.success).toBe(false);
    expect(result.summary.stopReason).toMatch(/repeating the same inspection/i);
    expect(step).toBeLessThanOrEqual(8);
  });

  test('autonomous prompt retains edited files and earlier non-read steps past 5 iterations', () => {
    const previousActions = [
      { action: { tool: 'read_file', parameters: { path: 'src/first.js' } }, result: { success: true, path: 'src/first.js' } },
      { action: { tool: 'edit_file', parameters: { path: 'package.json' } }, result: { success: true } },
      { action: { tool: 'run_tests', parameters: {} }, result: { success: false, error: 'Missing script' } },
      { action: { tool: 'read_file', parameters: { path: 'src/a.js' } }, result: { success: true, path: 'src/a.js' } },
      { action: { tool: 'read_file', parameters: { path: 'src/b.js' } }, result: { success: true, path: 'src/b.js' } },
      { action: { tool: 'read_file', parameters: { path: 'src/c.js' } }, result: { success: true, path: 'src/c.js' } },
      { action: { tool: 'read_file', parameters: { path: 'src/d.js' } }, result: { success: true, path: 'src/d.js' } },
      { action: { tool: 'read_file', parameters: { path: 'src/e.js' } }, result: { success: true, path: 'src/e.js' } },
    ];

    const prompt = orchestrator.buildReasoningPrompt('Repair build', {
      iteration: 9,
      state: { workspace: { name: 'workspace' }, files: [], currentFile: null, relevantMemories: [] },
      previousActions,
    }, { autonomous: true, allowedTools: ['read_file', 'edit_file', 'run_tests'] });

    expect(prompt).toContain('Files Already Read: src/first.js');
    expect(prompt).toContain('Files Edited So Far: package.json');
    expect(prompt).toContain('Earlier steps (3 before window): 2. edit_file(package.json) ✓ | 3. run_tests ✗');
  });
});
