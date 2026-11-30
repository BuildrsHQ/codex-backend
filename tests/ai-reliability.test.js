const originalLocalPrivacyMode = process.env.LOCAL_PRIVACY_MODE;
const originalLocalAiProvider = process.env.LOCAL_AI_PROVIDER;
const originalOpenRouterKey = process.env.OPENROUTER_API_KEY;

jest.mock('../utils/githubService', () => ({
  listFiles: jest.fn(),
  listRepositoryFiles: jest.fn(),
  getFileContent: jest.fn(),
  getRepository: jest.fn(),
  getCommits: jest.fn(),
}));

function mockJsonResponse(body) {
  return {
    ok: true,
    status: 200,
    headers: { get: () => 'application/json' },
    text: async () => JSON.stringify(body),
    json: async () => body,
  };
}

describe('AI request reliability', () => {
  let aiService;

  beforeEach(() => {
    jest.resetModules();
    process.env.OPENROUTER_API_KEY = 'test-openrouter-key';
    delete process.env.GEMINI_API_KEY;
    delete process.env.GROQ_API_KEY;
    delete process.env.MISTRAL_API_KEY;
    delete process.env.HUGGINGFACE_API_KEY;
    delete process.env.AI_REQUEST_TIMEOUT_MS;
    delete process.env.LOCAL_PRIVACY_MODE;
    delete process.env.LOCAL_AI_PROVIDER;
    aiService = require('../utils/aiService');
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    if (originalOpenRouterKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = originalOpenRouterKey;
    if (originalLocalPrivacyMode === undefined) delete process.env.LOCAL_PRIVACY_MODE;
    else process.env.LOCAL_PRIVACY_MODE = originalLocalPrivacyMode;
    if (originalLocalAiProvider === undefined) delete process.env.LOCAL_AI_PROVIDER;
    else process.env.LOCAL_AI_PROVIDER = originalLocalAiProvider;
    jest.restoreAllMocks();
  });

  test('constrains OpenRouter agent reasoning responses to json_object format', async () => {
    const originalFetch = global.fetch;
    global.fetch = jest.fn().mockResolvedValue(mockJsonResponse({
      choices: [{
        message: {
          content: '{"thought":"Read package metadata","goalAchieved":false,"action":{"tool":"read_file","parameters":"{\\"path\\":\\"package.json\\"}"}}',
        },
      }],
    }));

    try {
      await aiService.chatOpenRouter([{ role: 'user', content: 'Inspect package.json' }], {
        agentMode: true,
        agentReasoning: true,
        model: 'anthropic/claude-haiku-5.5',
        availableTools: ['read_file', 'list_files'],
      });

      const requestBody = JSON.parse(global.fetch.mock.calls[0][1].body);
      expect(requestBody.response_format).toEqual({ type: 'json_object' });
      expect(requestBody.reasoning).toEqual({ effort: 'low' });
    } finally {
      global.fetch = originalFetch;
    }
  });

  test('reports empty response instead of treating native tool calls without content as agent JSON', async () => {
    const originalFetch = global.fetch;
    global.fetch = jest.fn().mockResolvedValue(mockJsonResponse({
      choices: [{
        finish_reason: 'tool_calls',
        message: {
          content: null,
          tool_calls: [{ type: 'function', function: { name: 'read_file', arguments: '{"path":"package.json"}' } }],
        },
      }],
    }));

    try {
      const result = await aiService.chatOpenRouter([{ role: 'user', content: 'Inspect package metadata' }], {
        agentMode: true,
        agentReasoning: true,
        availableTools: ['read_file'],
      });
      expect(result.success).toBe(false);
      expect(result.emptyResponse).toBe(true);
    } finally {
      global.fetch = originalFetch;
    }
  });

  test('keeps delegated file-change proposals as text instead of ReAct JSON', async () => {
    const originalFetch = global.fetch;
    const proposal = '### file: src/index.js\n```js\nmodule.exports = true;\n```';
    global.fetch = jest.fn().mockResolvedValue(mockJsonResponse({
      choices: [{ message: { content: proposal } }],
    }));

    try {
      const result = await aiService.chatOpenRouter([{ role: 'user', content: 'Implement the task' }], {
        agentMode: true,
        instructions: 'Return a written plan and file-level proposed changes.',
      });

      const requestBody = JSON.parse(global.fetch.mock.calls[0][1].body);
      expect(requestBody.response_format).toBeUndefined();
      expect(result.content).toBe(proposal);
      expect(aiService.buildSystemPrompt({
        agentMode: true,
        instructions: 'Return a written plan and file-level proposed changes.',
      })).toContain('Return the requested plan and file-level changes as message text.');
    } finally {
      global.fetch = originalFetch;
    }
  });

  test('preserves system and assistant roles in OpenRouter provider requests', async () => {
    const originalFetch = global.fetch;
    global.fetch = jest.fn().mockResolvedValue(mockJsonResponse({
      choices: [{ message: { content: 'Answer' } }],
    }));

    try {
      await aiService.chatOpenRouter([
        { role: 'system', content: 'Follow project rules.' },
        { role: 'user', content: 'Question one' },
        { role: 'assistant', content: 'Prior answer' },
        { role: 'user', content: 'Question two' },
      ], {});

      const requestBody = JSON.parse(global.fetch.mock.calls[0][1].body);
      expect(requestBody.messages.map(({ role }) => role)).toEqual([
        'system', 'user', 'assistant', 'user',
      ]);
      expect(requestBody.messages[0].content).toContain('Follow project rules.');
      expect(requestBody.messages[2].content).toBe('Prior answer');
    } finally {
      global.fetch = originalFetch;
    }
  });

  test('keeps all conversation turns and system instructions when called via chat', async () => {
    const originalFetch = global.fetch;
    global.fetch = jest.fn().mockResolvedValue(mockJsonResponse({
      choices: [{ message: { content: 'Answer' } }],
    }));

    try {
      await aiService.chat([
        { role: 'system', content: 'Use the supplied project conventions.' },
        { role: 'user', content: 'First question' },
        { role: 'assistant', content: 'Earlier answer' },
        { role: 'user', content: 'Follow-up question' },
      ], { provider: 'openrouter' });

      const requestBody = JSON.parse(global.fetch.mock.calls[0][1].body);
      expect(requestBody.messages[0].content).toContain('Use the supplied project conventions.');
      expect(requestBody.messages.slice(1)).toEqual([
        { role: 'user', content: 'First question' },
        { role: 'assistant', content: 'Earlier answer' },
        { role: 'user', content: 'Follow-up question' },
      ]);
    } finally {
      global.fetch = originalFetch;
    }
  });

  test('places system messages in the leading system block, not user/assistant history', async () => {
    const originalFetch = global.fetch;
    global.fetch = jest.fn().mockResolvedValue(mockJsonResponse({
      choices: [{ message: { content: 'Answer' } }],
    }));

    try {
      await aiService.chatOpenRouter([
        { role: 'system', content: 'Keep the response grounded in the repository.' },
        { role: 'user', content: 'What does this code do?' },
      ], {});

      const requestBody = JSON.parse(global.fetch.mock.calls[0][1].body);
      expect(requestBody.messages[0]).toEqual({
        role: 'system',
        content: expect.stringContaining('Keep the response grounded in the repository.'),
      });
      expect(requestBody.messages.slice(1)).toEqual([
        { role: 'user', content: 'What does this code do?' },
      ]);
    } finally {
      global.fetch = originalFetch;
    }
  });

  test('rejects malformed or empty conversations with an actionable error', async () => {
    await expect(aiService.chat([], null)).resolves.toEqual({
      success: false,
      error: 'AI request context must be an object.',
    });
    await expect(aiService.chat([])).resolves.toEqual({
      success: false,
      error: 'AI request requires at least one message.',
    });
    await expect(aiService.chat([{ role: 'tool', content: 'result' }])).resolves.toEqual({
      success: false,
      error: 'AI messages must have a supported role and string content.',
    });
    await expect(aiService.chat([{ role: 'assistant', content: 'Only an answer' }])).resolves.toEqual({
      success: false,
      error: 'AI request requires at least one user message.',
    });
  });

  test('local model context includes bounded source file contents', () => {
    const localBridge = require('../utils/localBridge');
    const prompt = localBridge.buildSystemPrompt({
      files: [{ path: 'src/app.js', content: 'export const answer = 42;' }],
    });

    expect(prompt).toContain('--- src/app.js ---');
    expect(prompt).toContain('export const answer = 42;');
    expect(prompt).toContain('running on a local model');
  });

  test('direct AI service calls honor deployment-wide local privacy mode', async () => {
    const localBridge = require('../utils/localBridge');
    const localChat = jest.spyOn(localBridge, 'chat').mockResolvedValue({
      success: true,
      content: 'Kept local',
    });
    process.env.LOCAL_PRIVACY_MODE = 'true';

    const result = await aiService.chat([
      { role: 'user', content: 'Review this code' },
    ], { provider: 'groq', localPrivacyMode: false });

    expect(result.content).toBe('Kept local');
    expect(localChat).toHaveBeenCalledWith(
      [{ role: 'user', content: 'Review this code' }],
      { provider: 'groq', localPrivacyMode: false },
      'ollama'
    );
  });

  test('parses the JSON-encoded tool parameters used by constrained agent responses', () => {
    const orchestrator = require('../utils/agentOrchestrator');
    const result = orchestrator.parseReasoningResponse(
      '{"thought":"Read the manifest","goalAchieved":false,"action":{"tool":"read_file","parameters":"{\\"path\\":\\"package.json\\"}"}}'
    );

    expect(result).toEqual({
      success: true,
      thought: 'Read the manifest',
      goalAchieved: false,
      action: { tool: 'read_file', parameters: { path: 'package.json' } },
    });
  });

  test('passes a bounded deadline signal and includes source contents in agent context', async () => {
    const originalFetch = global.fetch;
    global.fetch = jest.fn().mockResolvedValue(mockJsonResponse({
      choices: [{ message: { content: 'Implemented safely.' } }],
    }));

    try {
      const result = await aiService.chat([
        { role: 'user', content: 'Update the handler' },
      ], {
        provider: 'openrouter',
        timeoutMs: 5000,
        agentMode: true,
        files: [{ path: 'src/handler.js', content: 'function handler() { return "old"; }' }],
      });

      expect(result).toMatchObject({ success: true, content: 'Implemented safely.' });
      const [, init] = global.fetch.mock.calls[0];
      expect(init.signal).toBeInstanceOf(AbortSignal);
      expect(JSON.parse(init.body).messages[0].content).toContain('function handler() { return "old"; }');
    } finally {
      global.fetch = originalFetch;
    }
  });

  test('reports provider failure instead of returning a fabricated success response', async () => {
    const originalFetch = global.fetch;
    global.fetch = jest.fn().mockRejectedValue(new Error('upstream unavailable'));

    try {
      const result = await aiService.chat([
        { role: 'user', content: 'Implement the requested change' },
      ], { provider: 'openrouter', timeoutMs: 1000, allowProviderFallback: false, aiMaxRetries: 0 });

      expect(result).toEqual({ success: false, error: 'upstream unavailable' });
      expect(result.content).toBeUndefined();
    } finally {
      global.fetch = originalFetch;
    }
  });

  test('does not silently fall back after an explicitly pinned provider fails', async () => {
    const originalFetch = global.fetch;
    const orChat = jest.spyOn(aiService, 'chatOpenRouter').mockRejectedValue(new Error('OpenRouter unavailable'));

    try {
      const result = await aiService.chat([
        { role: 'user', content: 'Implement the requested change' },
      ], { provider: 'openrouter', timeoutMs: 1000, allowProviderFallback: false, aiMaxRetries: 0 });

      expect(result).toEqual({ success: false, error: 'OpenRouter unavailable' });
      expect(orChat).toHaveBeenCalledTimes(1);
    } finally {
      global.fetch = originalFetch;
    }
  });

  test('aborts a stalled provider request at the configured deadline', async () => {
    const originalFetch = global.fetch;
    global.fetch = jest.fn((_url, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }));

    try {
      const result = await aiService.chat([
        { role: 'user', content: 'Hello' },
      ], { provider: 'openrouter', timeoutMs: 25, allowProviderFallback: false, aiMaxRetries: 0 });

      expect(result.success).toBe(false);
      expect(global.fetch.mock.calls[0][1].signal.aborted).toBe(true);
    } finally {
      global.fetch = originalFetch;
    }
  }, 15000);

  test('bounds included file context', () => {
    const prompt = aiService.buildSystemPrompt({
      files: [{ path: 'large.js', content: 'x'.repeat(100000) }],
    });

    expect(prompt.length).toBeLessThan(65000);
    expect(prompt).toContain('[File context truncated');
  });

  test('agent reasoning does not turn provider errors into successful completion', async () => {
    const orchestrator = require('../utils/agentOrchestrator');
    jest.spyOn(aiService, 'chat').mockResolvedValue({ success: false, error: 'provider failed' });

    const result = await orchestrator.reason('Make a change', {
      iteration: 1,
      state: {
        relevantMemories: [],
        validationErrors: [],
        workspace: { name: 'test' },
        files: [],
        currentFile: null,
      },
      previousActions: [],
    }, {});

    expect(result).toEqual({ success: false, error: 'provider failed' });
  });

  test('agent loop reports failure when reasoning cannot complete', async () => {
    const orchestrator = require('../utils/agentOrchestrator');
    jest.spyOn(orchestrator, 'observe').mockResolvedValue({ workspace: {}, files: [] });
    jest.spyOn(orchestrator, 'reason').mockResolvedValue({ success: false, error: 'provider failed' });

    const result = await orchestrator.executeAgenticLoop('Make a change', {}, 'session-id');

    expect(result.success).toBe(false);
    expect(result.iterations).toHaveLength(0);
  });

  test('agent completes file-list requests from the successful tool result', async () => {
    const orchestrator = require('../utils/agentOrchestrator');
    const filesResult = {
      success: true,
      truncated: false,
      files: [{ path: '/src/index.js', name: 'index.js', language: 'javascript' }],
    };
    const observe = jest.spyOn(orchestrator, 'observe').mockResolvedValue({
      workspace: { name: 'test' },
      files: [],
    });
    const reason = jest.spyOn(orchestrator, 'reason');
    const act = jest.spyOn(orchestrator, 'act').mockResolvedValue(filesResult);
    jest.spyOn(orchestrator, 'saveIteration').mockResolvedValue({});
    jest.spyOn(orchestrator, 'storeActionPattern').mockResolvedValue();

    const result = await orchestrator.executeAgenticLoop(
      'List the files',
      { userId: 'user-id', workspaceId: 'workspace-id' },
      'session-id'
    );

    expect(result.success).toBe(true);
    expect(act).toHaveBeenCalledTimes(1);
    expect(reason).not.toHaveBeenCalled();
    expect(result.summary.finalThought).toContain('/src/index.js');
    expect(observe).toHaveBeenCalledTimes(1);
  });

  test('agent gathers all requested repository inspection evidence before completing', async () => {
    const orchestrator = require('../utils/agentOrchestrator');
    const listResult = {
      success: true,
      source: 'github',
      files: [{ path: 'src/index.js', name: 'index.js' }],
    };
    const statusResult = {
      success: true,
      repository: { fullName: 'example/sample-repo' },
      branch: 'main',
      latestCommit: { sha: 'abc123', message: 'Initial commit' },
    };
    jest.spyOn(orchestrator, 'observe').mockResolvedValue({
      workspace: { name: 'test' },
      files: [],
    });
    const reason = jest.spyOn(orchestrator, 'reason');
    const act = jest.spyOn(orchestrator, 'act')
      .mockResolvedValueOnce(listResult)
      .mockResolvedValueOnce(statusResult);
    jest.spyOn(orchestrator, 'saveIteration').mockResolvedValue({});
    jest.spyOn(orchestrator, 'storeActionPattern').mockResolvedValue();

    const result = await orchestrator.executeAgenticLoop(
      'List files in this repo and the state of the repo',
      { userId: 'user-id', workspaceId: 'workspace-id' },
      'session-id'
    );

    expect(result.success).toBe(true);
    expect(reason).not.toHaveBeenCalled();
    expect(act.mock.calls.map(([action]) => action.tool)).toEqual([
      'list_files',
      'get_repository_status',
    ]);
    expect(result.summary.finalThought).toContain('src/index.js');
    expect(result.summary.finalThought).toContain('Latest commit: abc123');
  });

  test('list_files reads the connected GitHub repository for AI Pair sessions', async () => {
    const githubService = require('../utils/githubService');
    githubService.listRepositoryFiles.mockResolvedValue({
      branch: 'main',
      truncated: false,
      totalFiles: 1,
      files: [{ name: 'index.js', path: 'src/index.js', type: 'file' }],
    });
    const orchestrator = require('../utils/agentOrchestrator');

    const result = await orchestrator.tools.list_files.execute({}, {
      userId: 'user-id',
      repositoryOwner: 'example',
      repositoryName: 'sample-repo',
      repositoryBranch: 'main',
    });

    expect(githubService.listRepositoryFiles).toHaveBeenCalledWith(
      'user-id',
      'example',
      'sample-repo',
      'main'
    );
    expect(result).toMatchObject({
      success: true,
      source: 'github',
      totalFiles: 1,
      files: [{ path: 'src/index.js' }],
    });
  });

  test('read_file reads a path from the connected GitHub repository', async () => {
    const githubService = require('../utils/githubService');
    githubService.getFileContent.mockResolvedValue({
      path: 'src/index.js',
      content: 'module.exports = true;',
      sha: 'abc123',
    });
    const orchestrator = require('../utils/agentOrchestrator');

    const result = await orchestrator.tools.read_file.execute(
      { path: 'src/index.js' },
      {
        userId: 'user-id',
        repositoryOwner: 'example',
        repositoryName: 'sample-repo',
        repositoryBranch: 'main',
      }
    );

    expect(githubService.getFileContent).toHaveBeenCalledWith(
      'user-id',
      'example',
      'sample-repo',
      'src/index.js',
      'main'
    );
    expect(result).toMatchObject({
      success: true,
      source: 'github',
      path: 'src/index.js',
      language: 'js',
      content: 'module.exports = true;',
    });
  });

  test('repository status reports the latest commit without claiming local git state', async () => {
    const githubService = require('../utils/githubService');
    githubService.getRepository.mockResolvedValue({
      name: 'sample-repo',
      defaultBranch: 'main',
    });
    githubService.getCommits.mockResolvedValue([
      { sha: 'abc123', message: 'Initial commit' },
    ]);
    const orchestrator = require('../utils/agentOrchestrator');

    const result = await orchestrator.tools.get_repository_status.execute({}, {
      userId: 'user-id',
      repositoryOwner: 'example',
      repositoryName: 'sample-repo',
      repositoryBranch: 'main',
    });

    expect(githubService.getCommits).toHaveBeenCalledWith(
      'user-id',
      'example',
      'sample-repo',
      'main',
      null,
      1
    );
    expect(result).toMatchObject({
      success: true,
      branch: 'main',
      latestCommit: { sha: 'abc123' },
    });
    const summary = orchestrator.generateSummary({
      goal: 'Check repository status',
      iterations: [{
        action: { tool: 'get_repository_status' },
        reasoning: { thought: 'Check remote state.' },
        result,
      }],
    });
    expect(summary.finalThought).toContain('Latest commit: abc123 — Initial commit');
    expect(summary.finalThought).toContain('not local uncommitted changes');
  });

  test('agent iteration messages include the required user ID', async () => {
    const orchestrator = require('../utils/agentOrchestrator');
    const ChatMessage = require('../models/ChatMessage');
    const create = jest.spyOn(ChatMessage, 'create').mockResolvedValue({});
    const sessionId = '507f1f77bcf86cd799439011';
    const userId = '507f191e810c19729de860ea';
    const iteration = { iteration: 1, thought: 'Inspect the code' };

    await orchestrator.saveIteration(sessionId, iteration, userId);

    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      sessionId,
      userId,
      role: 'system',
      content: JSON.stringify(iteration),
    }));
  });

  test('agent iteration persistence rejects a missing user ID clearly', async () => {
    const orchestrator = require('../utils/agentOrchestrator');

    await expect(orchestrator.saveIteration('507f1f77bcf86cd799439011', {}))
      .rejects.toThrow('User ID is required to save an agent iteration');
  });

  test('read-only agent tools do not wait for user confirmation on developer tier', () => {
    const HITLGates = require('../utils/hitlGates');
    const gates = new HITLGates();

    for (const tool of [
      'read_file',
      'list_files',
      'search_code',
      'analyze_code',
      'get_repository_status',
    ]) {
      expect(gates.requiresConfirmation(tool, {}, 'developer')).toBe(false);
    }
  });

  test('high-risk agent tools still require confirmation', () => {
    const HITLGates = require('../utils/hitlGates');
    const gates = new HITLGates();

    expect(gates.requiresConfirmation('delete_file', {}, 'developer')).toBe(true);
    expect(gates.requiresConfirmation('execute_code', {}, 'developer')).toBe(true);
    expect(gates.requiresConfirmation('create_multiple_files', {}, 'pro')).toBe(true);
    expect(gates.requiresConfirmation('delete_file', {}, 'enterprise')).toBe(true);
  });

  test('ordinary write tools retain the developer-tier confirmation gate', () => {
    const HITLGates = require('../utils/hitlGates');
    const gates = new HITLGates();

    expect(gates.requiresConfirmation('update_file', {}, 'developer')).toBe(true);
    expect(gates.requiresConfirmation('update_file', {}, 'pro')).toBe(false);
  });
});
