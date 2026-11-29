/**
 * Regression tests for the AI agent execution flow fixes:
 *  - worker progress persists via updateOne and emits to the owning userId
 *  - completed/errored workers are terminated so threads/DB pools do not leak
 *  - concurrent /tweak calls refund and return 409 when the claim loses
 *  - personal workspace fileWorkspaceId flows to the worker
 *  - worker does not overwrite an externally cancelled/failed execution
 *  - frontend apiFetch never serves stale agent sessions and preserves error request ids
 */
const express = require('express');
const request = require('supertest');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-automated-testing-32chars';

const USER_A = 'a'.repeat(24);
const WORKSPACE_A = '7'.repeat(24);
const EXEC_A = '5'.repeat(24);

describe('agent-v1 worker progress, termination, and concurrency guards', () => {
  let app;
  let AgentExecution;
  let CreditPoolService;
  let realtimeBus;
  let lastWorker;
  let lastWorkerData;
  let workerListeners;

  beforeEach(() => {
    jest.resetModules();
    workerListeners = [];
    lastWorker = null;
    lastWorkerData = null;

    jest.doMock('../middleware/auth', () => ({
      authenticateToken: (req, _res, next) => {
        req.userId = USER_A;
        req.user = { _id: USER_A, userId: USER_A };
        next();
      },
    }));
    jest.doMock('../middleware/rateLimits', () => ({
      agentDelegateLimiter: (_req, _res, next) => next(),
      agentSubagentLimiter: (_req, _res, next) => next(),
    }));
    jest.doMock('../middleware/tierEnforcement', () => ({
      enforceConcurrentJobs: () => (req, _res, next) => {
        req.subscription = { tier: 'pro' };
        next();
      },
      enforceTaskTimeout: () => (_req, _res, next) => next(),
      enforceCreditPool: () => (_req, _res, next) => next(),
      enforceCloudComputeLimit: () => (_req, _res, next) => next(),
    }));
    jest.doMock('../models/AgentExecution', () => Object.assign(
      jest.fn(function AgentExecution() { this._id = EXEC_A; }),
      {
        create: jest.fn(),
        findOne: jest.fn(),
        findOneAndUpdate: jest.fn(),
        updateOne: jest.fn().mockResolvedValue({ acknowledged: true, modifiedCount: 1 }),
        findById: jest.fn(() => ({ select: () => ({ lean: async () => ({ status: 'running' }) }) })),
        findByIdAndUpdate: jest.fn(),
        deleteOne: jest.fn(),
      }
    ));
    jest.doMock('../models/LocalTask', () => ({
      findOne: jest.fn(),
      findOneAndUpdate: jest.fn(),
      findByIdAndUpdate: jest.fn().mockResolvedValue({}),
      countDocuments: jest.fn().mockResolvedValue(0),
    }));
    jest.doMock('../models/LocalProject', () => ({ findById: jest.fn() }));
    jest.doMock('../models/SpecModel', () => ({ findById: jest.fn() }));
    jest.doMock('../models/CodeFile', () => ({
      find: jest.fn(() => ({ select: () => ({ lean: async () => [] }) })),
    }));
    jest.doMock('../utils/personalWorkspace', () => ({
      ensurePersonalWorkspace: jest.fn().mockResolvedValue({ _id: WORKSPACE_A }),
    }));
    jest.doMock('../utils/workspaceAuth', () => ({
      assertWorkspaceAccess: jest.fn().mockResolvedValue({
        ok: true,
        workspace: { _id: WORKSPACE_A },
        workspaceId: WORKSPACE_A,
        personal: true,
      }),
    }));
    jest.doMock('../utils/specAccess', () => ({
      userCanAccessProject: jest.fn().mockResolvedValue(true),
      userCanAccessSpec: jest.fn().mockResolvedValue(true),
      resolveAccessibleSpecs: jest.fn().mockResolvedValue({ ok: true, specs: [] }),
    }));
    jest.doMock('../utils/gitService', () => ({
      createAgentWorktree: jest.fn().mockResolvedValue({ success: true }),
      removeAgentWorktree: jest.fn().mockResolvedValue({ success: true }),
    }));
    jest.doMock('../utils/agentContextService', () => ({
      buildBundle: jest.fn().mockResolvedValue(null),
    }));
    jest.doMock('../utils/creditPoolService', () => ({
      AGENT_JOB_CREDIT_COST: 1,
      deductCredits: jest.fn().mockResolvedValue({ success: true, remaining: 9 }),
      refundCredits: jest.fn().mockResolvedValue({ success: true }),
    }));
    jest.doMock('../utils/realtimeBus', () => ({
      emitAgentProgress: jest.fn(),
    }));
    jest.doMock('../utils/aiRouterService', () => ({
      resolveRequestProvider: jest.fn(() => ({ provider: 'openrouter', localPrivacyMode: false })),
      normalizeModel: jest.fn((_p, m) => m || null),
      validateModel: jest.fn().mockResolvedValue(true),
      isLocalProvider: jest.fn(() => false),
    }));
    jest.doMock('worker_threads', () => {
      const { EventEmitter } = require('events');
      return {
        Worker: jest.fn((_path, opts) => {
          const worker = new EventEmitter();
          worker.terminate = jest.fn().mockResolvedValue(0);
          lastWorker = worker;
          lastWorkerData = opts?.workerData;
          workerListeners.push(worker);
          return worker;
        }),
      };
    });

    AgentExecution = require('../models/AgentExecution');
    CreditPoolService = require('../utils/creditPoolService');
    realtimeBus = require('../utils/realtimeBus');

    AgentExecution.create.mockImplementation(async (doc) => ({
      ...doc,
      _id: EXEC_A,
      logs: doc.logs || [],
      terminalLog: [],
      metadata: doc.metadata || {},
      save: jest.fn(async function () { return this; }),
    }));

    const router = require('../routes/agent-v1');
    app = express();
    app.use(express.json());
    app.use('/api/v1/agent', router);
  });

  test('worker progress updates use updateOne and emit to userId, and completion terminates the worker', async () => {
    const res = await request(app)
      .post('/api/v1/agent/delegate')
      .send({ taskTitle: 'Fix endless run', summary: 'Check progress' });

    expect(res.status).toBe(202);
    expect(lastWorkerData.fileWorkspaceId).toBe(USER_A);
    expect(lastWorkerData.workspaceId).toBe(WORKSPACE_A);

    AgentExecution.updateOne.mockClear();
    realtimeBus.emitAgentProgress.mockClear();

    lastWorker.emit('message', {
      type: 'progress',
      payload: {
        executionId: EXEC_A,
        phase: 'tool_result',
        message: 'Test command completed',
        metadata: { tool: 'test runner', outcome: 'passed' },
      },
    });

    expect(realtimeBus.emitAgentProgress).toHaveBeenCalledWith(
      USER_A,
      expect.objectContaining({
        executionId: EXEC_A,
        phase: 'tool_result',
        metadata: { tool: 'test runner', outcome: 'passed' },
      })
    );
    expect(AgentExecution.findByIdAndUpdate).not.toHaveBeenCalled();
    expect(AgentExecution.updateOne).toHaveBeenCalledWith(
      { _id: EXEC_A, status: { $in: ['queued', 'running', 'approving'] } },
      expect.objectContaining({
        $set: expect.objectContaining({ updatedAt: expect.any(Date) }),
        $push: expect.objectContaining({
          terminalLog: expect.objectContaining({
            $each: expect.arrayContaining([
              expect.objectContaining({
                type: 'tool_result',
                message: 'Test command completed',
                metadata: { tool: 'test runner', outcome: 'passed' },
              }),
            ]),
            $slice: expect.any(Number),
          }),
        }),
      })
    );

    lastWorker.emit('message', { type: 'complete', result: { success: true } });
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(lastWorker.terminate).toHaveBeenCalled();
  });

  test('concurrent /tweak that loses the atomic state claim refunds credits and returns 409', async () => {
    AgentExecution.findOne.mockResolvedValue({
      _id: EXEC_A,
      userId: USER_A,
      status: 'failed',
      tweaks: [],
      retryCount: 0,
      metadata: { workspaceId: WORKSPACE_A },
    });
    AgentExecution.updateOne.mockResolvedValue({ acknowledged: true, modifiedCount: 0 });

    const res = await request(app)
      .post('/api/v1/agent/tweak')
      .send({ executionId: EXEC_A });

    expect(res.status).toBe(409);
    expect(CreditPoolService.refundCredits).toHaveBeenCalledWith(USER_A, 1);
    expect(workerListeners).toHaveLength(0);
  });
});

describe('agentWorker status guard and fileWorkspaceId', () => {
  test('does not overwrite an execution that was cancelled or failed while running', async () => {
    const posted = [];
    const mockSave = jest.fn();
    jest.resetModules();

    jest.doMock('worker_threads', () => ({
      parentPort: { postMessage: (msg) => posted.push(msg) },
      workerData: {
        executionId: EXEC_A,
        taskId: null,
        workspaceId: WORKSPACE_A,
        fileWorkspaceId: USER_A,
        projectId: null,
        specIds: [],
        provider: null,
        model: null,
        localPrivacyMode: false,
      },
    }));
    jest.doMock('../utils/agentWorkerDatabase', () => ({
      connectWorkerDatabase: jest.fn().mockResolvedValue(true),
    }));
    jest.doMock('../utils/agentRunner', () => ({
      buildAgentContext: () => ({
        messages: [{ role: 'user', content: 'x' }],
        codeContext: { files: [], fileManifest: { paths: [], total: 0 } },
      }),
      requestChangeSet: jest.fn().mockResolvedValue({
        success: true,
        planOnly: false,
        attemptsUsed: 1,
        attempts: [],
        content: 'done',
        changes: [{ path: 'a.js', action: 'update', language: 'javascript', content: '1' }],
      }),
      describeAttempts: () => '',
    }));
    jest.doMock('../utils/agentChangeSet', () => ({
      ensureExecutionWorktree: jest.fn().mockResolvedValue({ success: true }),
      filesWithPendingChanges: (_e, files) => files,
      mergePendingChanges: (_e, c) => c,
      summarize: () => ({ filesChanged: [{ path: 'a.js', action: 'update' }], diffSummary: { filesChanged: 1, insertions: 1, deletions: 0 } }),
      stageChanges: jest.fn().mockResolvedValue({ success: true, committed: true }),
      applyChangesToFileList: (_c, f) => f,
    }));
    jest.doMock('../utils/gitService', () => ({ agentWorktreePath: () => '/tmp/wt' }));
    jest.doMock('../utils/sddVerificationService', () => ({ verifySpecSnapshots: jest.fn().mockResolvedValue([]) }));
    jest.doMock('../utils/specVerificationRunner', () => ({ summarizeCommandResults: () => null }));
    jest.doMock('../models/LocalProject', () => ({ findById: jest.fn(() => ({ lean: async () => null })) }));
    jest.doMock('../models/LocalTask', () => ({ findById: jest.fn(() => ({ lean: async () => null })) }));
    jest.doMock('../models/SpecModel', () => ({ find: jest.fn(() => ({ lean: async () => [] })) }));
    const codeFileFind = jest.fn(() => ({
      select: () => ({ lean: async () => [{ path: '/', name: 'a.js', language: 'javascript', content: '0' }] }),
    }));
    jest.doMock('../models/CodeFile', () => ({ find: codeFileFind }));
    jest.doMock('../models/AgentExecution', () => ({
      findById: jest.fn().mockResolvedValue({
        _id: EXEC_A,
        taskTitle: 't',
        status: 'running',
        logs: [],
        terminalLog: [],
        metadata: new Map(),
        contextSnapshot: {},
        save: mockSave,
      }),
      findOne: jest.fn(() => ({ select: () => ({ lean: async () => null }) })),
      updateOne: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
    }));

    require('../utils/agentWorker');
    await new Promise((resolve) => setTimeout(resolve, 60));

    expect(codeFileFind).toHaveBeenCalledWith(expect.objectContaining({
      project: null,
      $or: [
        { company: USER_A },
        { company: null, createdBy: USER_A },
      ],
    }));
    expect(mockSave).not.toHaveBeenCalled();
    expect(posted.find((m) => m.type === 'complete')).toBeUndefined();
  });
});

describe('frontend apiFetch live agent endpoints bypass GET cache', () => {
  test('GET /api/v1/agent/sessions and status always hit network, never stale running cache', async () => {
    const apiSource = fs.readFileSync(path.join(__dirname, '../buildrs-frontend/lib/api.js'), 'utf8');
    const transformed = apiSource
      .replace(/import .*?;\n/g, '')
      .replace(/export function /g, 'function ')
      .replace(/export async function /g, 'async function ')
      .replace(/export const /g, 'const ')
      .replace(/export \{[^}]+\};/g, '');

    let calls = 0;
    const fetchMock = jest.fn(async () => {
      calls += 1;
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => ({
          success: true,
          sessions: [{ _id: EXEC_A, status: calls === 1 ? 'running' : 'awaiting_review' }],
        }),
      };
    });

    const storage = new Map();
    const storageApi = {
      get length() { return storage.size; },
      key: (i) => Array.from(storage.keys())[i] || null,
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    };

    const sandbox = {
      process: { env: {} },
      window: { sessionStorage: storageApi, location: { href: '' } },
      localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      sessionStorage: storageApi,
      fetch: fetchMock,
      AbortController,
      isTokenExpired: () => false,
      rateLimit: () => ({ allowed: true }),
      sanitizeInput: (x) => x,
      getDemoApiResponse: () => ({}),
      isDemoTourActive: () => false,
      FormData: undefined,
      URLSearchParams,
      Map,
      Set,
      Date,
      JSON,
      console,
      setTimeout,
      clearTimeout,
      Promise,
    };
    vm.runInNewContext(`${transformed}\nthis.__exports = { apiFetch, agentApi };`, sandbox);

    const { apiFetch, agentApi } = sandbox.__exports;
    const first = await apiFetch('/api/v1/agent/sessions');
    const second = await apiFetch('/api/v1/agent/sessions');
    const third = await agentApi.sessions();

    expect(first.sessions[0].status).toBe('running');
    expect(second.sessions[0].status).toBe('awaiting_review');
    expect(third.sessions[0].status).toBe('awaiting_review');
    expect(fetchMock).toHaveBeenCalledTimes(3);

    fetchMock.mockImplementationOnce(async () => ({
      ok: false,
      status: 500,
      headers: { get: (name) => (name.toLowerCase() === 'x-request-id' ? 'approve-req-123' : null) },
      json: async () => ({
        success: false,
        message: 'Something went wrong. Please try again.',
        code: 'INTERNAL_ERROR',
      }),
    }));

    await expect(agentApi.approve(EXEC_A)).rejects.toMatchObject({
      message: 'Something went wrong. Please try again.',
      status: 500,
      code: 'INTERNAL_ERROR',
      requestId: 'approve-req-123',
    });
  });
});
