/**
 * Security regression — PATCH /api/ai-pair/executions mass-assigns metadata.
 *
 * The update replaced `execution.metadata` wholesale with the client's object.
 * Metadata carries server-owned billing/safety decisions that cancel/approve
 * later read back: `creditsCharged` (forged refund), `creditRefunded`,
 * `planOnly` (skips auto-validation at approve), `agentBranch`, `specIds`,
 * `provider`/`model`. A user who PATCHed `metadata.creditsCharged` could then
 * cancel and be refunded far more than they were charged.
 *
 * This pins: server-owned metadata survives a PATCH; only the validated
 * workspaceId may change through metadata; taskTitle/summary still editable.
 */

jest.mock('../middleware/auth', () => ({
  authenticateToken: (req, _res, next) => {
    req.userId = 'a'.repeat(24);
    req.user = { _id: 'a'.repeat(24), userId: 'a'.repeat(24) };
    next();
  },
}));
jest.mock('../middleware/rateLimits', () => ({
  aiChatLimiter: (_req, _res, next) => next(),
}));
jest.mock('../middleware/permissionMatrix', () => ({
  requirePermission: () => (_req, _res, next) => next(),
  checkPermission: jest.fn(async () => ({ allowed: true })),
}));
jest.mock('../utils/aiService', () => ({ getProviderInfo: () => [], chat: jest.fn() }));
jest.mock('../utils/aiRouterService', () => ({
  resolveRequestProvider: jest.fn((provider, local) => ({ provider: provider || 'gemini', localPrivacyMode: Boolean(local) })),
  normalizeModel: jest.fn((provider, model) => model || null),
  validateModel: jest.fn().mockResolvedValue(true),
}));
jest.mock('../utils/localBridge', () => ({ getModels: jest.fn(async () => []) }));
jest.mock('../utils/githubService', () => ({ getFileContent: jest.fn() }));
jest.mock('../utils/creditPoolService', () => ({
  AGENT_JOB_CREDIT_COST: 1,
  deductCredits: jest.fn(async () => ({ success: true })),
  refundCredits: jest.fn(async () => ({ success: true })),
}));
jest.mock('../utils/aiAccess', () => ({
  userCanUseCloud: jest.fn(async () => true),
  UPGRADE_MESSAGE: 'Upgrade required.',
}));
jest.mock('../utils/byomProviders', () => ({
  upsertUserByomProvider: jest.fn(async () => {}),
  getUserByomProviders: jest.fn(async () => []),
}));
jest.mock('../utils/realtimeBus', () => ({ emitProjectUpdate: jest.fn(), emitAgentProgress: jest.fn() }));
jest.mock('../utils/specAccess', () => ({ userCanAccessProject: jest.fn(async () => true) }));
jest.mock('../utils/teamMemoryService', () => ({ getConventionsPrompt: jest.fn() }));
jest.mock('../utils/vectorMemory', () => ({ store: jest.fn(), retrieve: jest.fn(), clear: jest.fn(), getStats: jest.fn() }));

jest.mock('../utils/workspaceAuth', () => ({ assertWorkspaceAccess: jest.fn() }));

const USER_A = 'a'.repeat(24);
const WS_OWN = '7'.repeat(24);
const WS_FOREIGN = '9'.repeat(24);
const EXEC_ID = '5'.repeat(24);

jest.mock('../models/AgentExecution', () => ({ findOne: jest.fn() }));
jest.mock('../models/AIPairSession', () => ({ findOne: jest.fn() }));
jest.mock('../models/ChatMessage', () => ({ find: jest.fn() }));
jest.mock('../models/CodeChange', () => ({ create: jest.fn(), find: jest.fn() }));
jest.mock('../models/Subscription', () => ({ findOne: jest.fn() }));

const express = require('express');
const request = require('supertest');
const AgentExecution = require('../models/AgentExecution');
const { assertWorkspaceAccess } = require('../utils/workspaceAuth');

function serverMetadata() {
  return {
    workspaceId: WS_OWN,
    creditsCharged: 10,
    creditRefunded: false,
    planOnly: false,
    provider: 'openrouter',
    model: 'm-1',
    agentBranch: 'agent/real',
    specIds: ['s1'],
    startedFrom: 'delegate',
  };
}

function makeDoc() {
  const doc = {
    _id: EXEC_ID,
    userId: USER_A,
    taskTitle: 'old title',
    summary: 'old',
    metadata: serverMetadata(),
    save: jest.fn(async () => doc),
  };
  return doc;
}

describe('PATCH /api/ai-pair/executions/:executionId metadata integrity', () => {
  const app = express();
  let doc;

  beforeAll(() => {
    app.use(express.json());
    app.use('/api/ai-pair', require('../routes/ai-pair'));

    assertWorkspaceAccess.mockImplementation(async (id) => {
      if (String(id) === WS_OWN) return { ok: true, workspaceId: WS_OWN };
      return { ok: false, reason: 'Workspace not found or access denied' };
    });
  });

  beforeEach(() => {
    doc = makeDoc();
    AgentExecution.findOne.mockResolvedValue(doc);
  });

  test('forged creditsCharged/planOnly/agentBranch do not survive a PATCH', async () => {
    const res = await request(app)
      .patch(`/api/ai-pair/executions/${EXEC_ID}`)
      .send({
        metadata: {
          workspaceId: WS_OWN,
          creditsCharged: 9999,
          creditRefunded: false,
          planOnly: true,
          agentBranch: 'main',
          provider: 'ollama',
          specIds: [],
          taskTitle: 'should not apply here',
        },
      });

    expect(res.status).toBe(200);
    expect(doc.metadata.creditsCharged).toBe(10);
    expect(doc.metadata.planOnly).toBe(false);
    expect(doc.metadata.agentBranch).toBe('agent/real');
    expect(doc.metadata.provider).toBe('openrouter');
    expect(doc.metadata.workspaceId).toBe(WS_OWN);
    expect(doc.save).toHaveBeenCalled();
  });

  test('a foreign workspace via metadata is still refused', async () => {
    const res = await request(app)
      .patch(`/api/ai-pair/executions/${EXEC_ID}`)
      .send({ metadata: { workspaceId: WS_FOREIGN, creditsCharged: 9999 } });

    expect(res.status).toBe(403);
    expect(doc.metadata.creditsCharged).toBe(10);
    expect(doc.metadata.workspaceId).toBe(WS_OWN);
  });

  test('title/summary remain editable, metadata untouched without a metadata patch', async () => {
    const res = await request(app)
      .patch(`/api/ai-pair/executions/${EXEC_ID}`)
      .send({ taskTitle: 'new title', summary: 'new summary', status: 'completed' });

    expect(res.status).toBe(200);
    expect(doc.taskTitle).toBe('new title');
    expect(doc.summary).toBe('new summary');
    expect(doc.metadata).toEqual(serverMetadata());
  });
});
