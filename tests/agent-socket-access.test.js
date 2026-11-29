/**
 * Tenant-isolation tests for utils/agentSocket.js (audit rec 7).
 *
 * Locks the ownership contract added in the rec-7 pass:
 *  - JWT required on /agent
 *  - client-supplied taskId / specId / workspaceId must belong to the caller
 *    (delegate created executions and mutated LocalTasks before validating)
 *  - handleVerifySpec previously ran sddVerificationService.verifySpec on ANY
 *    specId with no access check — that helper loads AND saves the spec and
 *    can write to the task, so it is now gated by userCanAccessSpec.
 *  - handleApprove referenced `error` outside its catch scope (ReferenceError
 *    on every approve); covered by the approve happy-path test below.
 *
 * Models and services mocked; real socket.io server + real clients on /agent.
 */
const http = require('http');
const path = require('path');
const jwt = require('jsonwebtoken');
const { Server } = require('socket.io');
const { io: ioClient } = require(path.resolve(__dirname, '../buildrs-frontend/node_modules/socket.io-client'));

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-automated-testing-32chars';

jest.mock('../models/AgentExecution', () => ({ create: jest.fn(), findById: jest.fn(), findOne: jest.fn(), findOneAndUpdate: jest.fn(), updateOne: jest.fn() }));
jest.mock('../models/LocalTask', () => ({ findOne: jest.fn(), findById: jest.fn(), findOneAndUpdate: jest.fn(), findByIdAndUpdate: jest.fn() }));
jest.mock('../models/LocalProject', () => ({ findById: jest.fn() }));
jest.mock('../models/SpecModel', () => ({ findById: jest.fn(), findByIdAndUpdate: jest.fn() }));
jest.mock('../models/CodeFile', () => ({ find: jest.fn(), findOne: jest.fn(), create: jest.fn() }));
jest.mock('../utils/specAccess', () => ({ userCanAccessProject: jest.fn(), userCanAccessSpec: jest.fn(), userCanAccessWorkspace: jest.fn() }));
jest.mock('../utils/workspaceAuth', () => ({ assertWorkspaceAccess: jest.fn() }));
jest.mock('../utils/aiRouterService', () => ({
  routeChat: jest.fn(),
  resolveRequestProvider: jest.fn((provider, localPrivacyMode) => ({
    provider: provider || 'gemini',
    localPrivacyMode: Boolean(localPrivacyMode),
  })),
  normalizeModel: jest.fn((provider, model) => (model && model !== provider ? model : null)),
  validateModel: jest.fn().mockResolvedValue(true),
}));
jest.mock('../utils/sddVerificationService', () => ({ verifySpec: jest.fn() }));
jest.mock('../utils/containerWorker', () => ({ provisionWorker: jest.fn(), teardownWorker: jest.fn() }));
jest.mock('../utils/gitService', () => ({
  merge: jest.fn(),
  reset: jest.fn(),
  init: jest.fn(),
  ensureBaseCommit: jest.fn(),
  createBranch: jest.fn(),
  createAgentWorktree: jest.fn(),
  ensureAgentWorktree: jest.fn(),
  removeAgentWorktree: jest.fn(),
  writeWorkingTree: jest.fn(),
  commitWorkingTree: jest.fn(),
}));
jest.mock('../utils/notificationTriggers', () => ({ notifyAgentEvent: jest.fn() }));
jest.mock('../utils/realtimeBus', () => ({ emitAgentProgress: jest.fn() }));
jest.mock('../utils/terminalService', () => ({}));
jest.mock('../utils/creditPoolService', () => ({
  AGENT_JOB_CREDIT_COST: 1,
  deductCredits: jest.fn(),
  refundCredits: jest.fn(),
}));

const AgentExecution = require('../models/AgentExecution');
const LocalTask = require('../models/LocalTask');
const LocalProject = require('../models/LocalProject');
const SpecModel = require('../models/SpecModel');
const CodeFile = require('../models/CodeFile');
const specAccess = require('../utils/specAccess');
const workspaceAuth = require('../utils/workspaceAuth');
const aiRouterService = require('../utils/aiRouterService');
const sddVerificationService = require('../utils/sddVerificationService');
const gitService = require('../utils/gitService');
const realtimeBus = require('../utils/realtimeBus');
const CreditPoolService = require('../utils/creditPoolService');
const AgentSocketHandler = require('../utils/agentSocket');
const User = require('../models/User');
const { clearLivenessCache } = require('../middleware/auth');

const USER_A = 'a'.repeat(24);
const USER_B = 'b'.repeat(24);
const TASK_A = '1'.repeat(24);
const TASK_B = '2'.repeat(24);
const SPEC_A = '3'.repeat(24);
const SPEC_B = '4'.repeat(24);
const EXEC_A = '5'.repeat(24);
const EXEC_B = '6'.repeat(24);
const WORKSPACE_A = '7'.repeat(24);

let server;
let io;
let port;
let sockets;

const execFixture = (userId, over = {}) => ({
  _id: EXEC_A,
  userId,
  status: 'awaiting_approval',
  approvalRequired: true,
  logs: [],
  metadata: { ...over.metadata },
  save: jest.fn(async function () { return this; }),
  ...over,
});

const connect = (userId) =>
  new Promise((resolve, reject) => {
    const token = userId === null
      ? undefined
      : jwt.sign({ userId }, process.env.JWT_SECRET);
    const socket = ioClient(`http://localhost:${port}/agent`, {
      auth: { token },
      transports: ['websocket'],
      forceNew: true,
    });
    sockets.push(socket);
    socket.on('connect', () => resolve(socket));
    socket.on('connect_error', reject);
  });

const once = (socket, event, timeout = 4000) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out waiting for ${event}`)), timeout);
    socket.once(event, (payload) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });

beforeAll(async () => {
  server = http.createServer();
  io = new Server(server, { cors: { origin: '*' } });
  new AgentSocketHandler(io); // eslint-disable-line no-new
  await new Promise((resolve) => server.listen(0, resolve));
  port = server.address().port;
});

afterAll(async () => {
  await new Promise((resolve) => io.close(resolve));
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  jest.clearAllMocks();
  clearLivenessCache();
  sockets = [];
  // Socket liveness: accounts resolve as live unless a test says otherwise.
  jest.spyOn(User, 'exists').mockResolvedValue({ _id: 'live' });
  aiRouterService.routeChat.mockResolvedValue({ success: false, error: 'disabled in tests' });
  sddVerificationService.verifySpec.mockResolvedValue({ success: true, passed: true });
  LocalTask.findOne.mockResolvedValue(null);
  LocalProject.findById.mockReturnValue({ select: () => ({ lean: async () => null }) });
  SpecModel.findById.mockResolvedValue(null);
  specAccess.userCanAccessProject.mockResolvedValue(true);
  specAccess.userCanAccessSpec.mockResolvedValue(false);
  workspaceAuth.assertWorkspaceAccess.mockImplementation(async (workspaceId) => ({
    ok: true,
    workspaceId: String(workspaceId),
  }));
  AgentExecution.create.mockResolvedValue(execFixture(USER_A, { metadata: {} }));
  AgentExecution.findOneAndUpdate.mockImplementation(async (query) => AgentExecution.findById(query._id));
  AgentExecution.updateOne.mockResolvedValue({});
  CreditPoolService.deductCredits.mockResolvedValue({ success: true, remaining: 19 });
  CreditPoolService.refundCredits.mockResolvedValue({ success: true, amountRefunded: 1 });
  CodeFile.find.mockResolvedValue([]);
  gitService.init.mockResolvedValue({ success: true });
  gitService.ensureBaseCommit.mockResolvedValue({ success: true });
  gitService.createBranch.mockResolvedValue({ success: true });
  gitService.createAgentWorktree.mockResolvedValue({ success: true });
  gitService.ensureAgentWorktree.mockResolvedValue({ success: true, recreated: false, branchCreated: false });
  gitService.removeAgentWorktree.mockResolvedValue({ success: true });
});

afterEach(() => {
  sockets.forEach((s) => s.disconnect(true));
});

describe('auth', () => {
  test('connection without a token is rejected', async () => {
    await expect(connect(null)).rejects.toThrow(/Authentication/);
  });

  test('deleted/banned account cannot connect', async () => {
    clearLivenessCache();
    User.exists.mockResolvedValueOnce(null);
    await expect(connect('c'.repeat(24))).rejects.toThrow(/no longer active/i);
  });
});

describe('agent:delegate ownership', () => {
  test('foreign taskId is rejected before any execution is created', async () => {
    LocalTask.findOne.mockResolvedValue(null); // not the caller's task
    const s = await connect(USER_A);
    const err = once(s, 'agent:error');
    s.emit('agent:delegate', { taskId: TASK_B, taskTitle: 'x' });
    expect((await err).message).toMatch(/task not found/i);
    expect(AgentExecution.create).not.toHaveBeenCalled();
    expect(LocalTask.findOneAndUpdate).not.toHaveBeenCalled();
    s.disconnect();
  });

  test('foreign specId is rejected before any execution is created', async () => {
    SpecModel.findById.mockResolvedValue({ _id: SPEC_B, projectId: 'p' });
    specAccess.userCanAccessSpec.mockResolvedValue(false);
    const s = await connect(USER_A);
    const err = once(s, 'agent:error');
    s.emit('agent:delegate', { specId: SPEC_B });
    expect((await err).message).toMatch(/spec not found|access denied/i);
    expect(AgentExecution.create).not.toHaveBeenCalled();
    s.disconnect();
  });

  test('foreign workspaceId is rejected', async () => {
    workspaceAuth.assertWorkspaceAccess.mockResolvedValue({ ok: false, reason: 'Workspace not found or access denied' });
    const s = await connect(USER_A);
    const err = once(s, 'agent:error');
    s.emit('agent:delegate', { workspaceId: 'company-not-yours' });
    expect((await err).message).toMatch(/access denied/i);
    expect(AgentExecution.create).not.toHaveBeenCalled();
    s.disconnect();
  });

  test('client-supplied userId cannot override the socket identity', async () => {
    const s = await connect(USER_A);
    const result = once(s, 'agent:delegate-result');
    s.emit('agent:delegate', { taskTitle: 'spoofed', userId: USER_B });
    await result;
    expect(AgentExecution.create).toHaveBeenCalledWith(expect.objectContaining({ userId: USER_A }));
    s.disconnect();
  });

  test('task linked to a foreign project is rejected', async () => {
    LocalTask.findOne.mockResolvedValue({ _id: TASK_A, userId: USER_A, projectId: 'project-a' });
    LocalProject.findById.mockReturnValue({
      select: () => ({ lean: async () => ({ workspaceId: '8'.repeat(24) }) }),
    });
    const s = await connect(USER_A);
    const err = once(s, 'agent:error');
    s.emit('agent:delegate', { taskId: TASK_A, workspaceId: WORKSPACE_A });
    expect((await err).message).toMatch(/project does not belong/i);
    expect(AgentExecution.create).not.toHaveBeenCalled();
    s.disconnect();
  });

  test('exhausted credit pool rejects before creating an execution', async () => {
    CreditPoolService.deductCredits.mockResolvedValue({
      success: false,
      message: 'Insufficient credits. 20/20 used this month.',
      remaining: 0,
    });
    const s = await connect(USER_A);
    const err = once(s, 'agent:error');
    s.emit('agent:delegate', { taskTitle: 'too expensive' });
    const payload = await err;
    expect(payload.code).toBe('CREDIT_LIMIT_REACHED');
    expect(payload.message).toMatch(/insufficient credits/i);
    expect(AgentExecution.create).not.toHaveBeenCalled();
    s.disconnect();
  });

  test('a failed execution refunds the charged credit', async () => {
    aiRouterService.routeChat.mockResolvedValue({ success: false, error: 'provider down' });
    const s = await connect(USER_A);
    const result = once(s, 'agent:delegate-result');
    const failure = once(s, 'agent:execution-error');
    s.emit('agent:delegate', { taskTitle: 'will fail' });
    await result;
    expect((await failure).error).toMatch(/provider down/i);
    expect(CreditPoolService.refundCredits).toHaveBeenCalledWith(USER_A, 1);
    s.disconnect();
  });

  test('own task delegates successfully', async () => {
    LocalTask.findOne.mockResolvedValue({ _id: TASK_A, userId: USER_A });
    LocalTask.findOneAndUpdate.mockResolvedValue({});
    const s = await connect(USER_A);
    const result = once(s, 'agent:delegate-result');
    s.emit('agent:delegate', { taskId: TASK_A, taskTitle: 'mine' });
    const payload = await result;
    expect(payload.success).toBe(true);
    expect(AgentExecution.create).toHaveBeenCalledWith(expect.objectContaining({ userId: USER_A }));
    expect(LocalTask.findOneAndUpdate).toHaveBeenCalledWith({ _id: TASK_A, userId: USER_A }, expect.anything());
    s.disconnect();
  });

  test('workspace delegate seeds a base commit and creates an isolated branch', async () => {
    const s = await connect(USER_A);
    const result = once(s, 'agent:delegate-result');
    s.emit('agent:delegate', { workspaceId: WORKSPACE_A, taskTitle: 'branch me' });
    const payload = await result;
    expect(payload.success).toBe(true);
    expect(gitService.init).toHaveBeenCalledWith(WORKSPACE_A, {}, null);
    expect(gitService.createAgentWorktree).toHaveBeenCalledWith(
      WORKSPACE_A,
      expect.stringMatching(/^feature\//),
      'main',
      null,
      EXEC_A
    );
    s.disconnect();
  });
});

describe('approve / reject ownership', () => {
  test('foreign execution is rejected', async () => {
    AgentExecution.findById.mockResolvedValue(execFixture(USER_B, { _id: EXEC_B }));
    const s = await connect(USER_A);
    const err = once(s, 'agent:error');
    s.emit('agent:approve', { executionId: EXEC_B });
    expect((await err).message).toMatch(/execution not found/i);
    s.disconnect();
  });

  test('approve with foreign taskId rejects before mutating anything', async () => {
    const execution = execFixture(USER_A);
    AgentExecution.findById.mockResolvedValue(execution);
    LocalTask.findOne.mockResolvedValue(null);
    const s = await connect(USER_A);
    const err = once(s, 'agent:error');
    s.emit('agent:approve', { executionId: EXEC_A, taskId: TASK_B });
    expect((await err).message).toMatch(/task not found/i);
    expect(LocalTask.findOneAndUpdate).not.toHaveBeenCalled();
    expect(execution.save).not.toHaveBeenCalled();
    s.disconnect();
  });

  test('approve happy path completes (regression: catch-scope bug)', async () => {
    const execution = execFixture(USER_A, { metadata: {} });
    AgentExecution.findById.mockResolvedValue(execution);
    LocalTask.findOne.mockResolvedValue({ _id: TASK_A, userId: USER_A });
    LocalTask.findOneAndUpdate.mockResolvedValue({});
    const s = await connect(USER_A);
    const done = once(s, 'agent:approved');
    s.emit('agent:approve', { executionId: EXEC_A, taskId: TASK_A });
    const payload = await done;
    expect(payload.message).toMatch(/approved/i);
    expect(execution.status).toBe('completed');
    s.disconnect();
  });

  test('ObjectId execution owner matches the string socket userId', async () => {
    const mongoose = require('mongoose');
    const execution = execFixture(new mongoose.Types.ObjectId(USER_A), { metadata: {} });
    AgentExecution.findById.mockResolvedValue(execution);
    const s = await connect(USER_A);
    const done = once(s, 'agent:approved');
    s.emit('agent:approve', { executionId: EXEC_A });
    const payload = await done;
    expect(payload.message).toMatch(/approved/i);
    expect(execution.status).toBe('completed');
    s.disconnect();
  });

  test('approve re-checks workspace access before applying changes', async () => {
    const execution = execFixture(USER_A, {
      metadata: { workspaceId: WORKSPACE_A },
      proposedChanges: [{ path: 'src/a.js', action: 'update', language: 'javascript', content: 'new body' }],
    });
    AgentExecution.findById.mockResolvedValue(execution);
    workspaceAuth.assertWorkspaceAccess.mockResolvedValue({ ok: false, reason: 'Workspace not found or access denied' });
    const s = await connect(USER_A);
    const err = once(s, 'agent:error');
    s.emit('agent:approve', { executionId: EXEC_A });
    expect((await err).message).toMatch(/access denied/i);
    expect(CodeFile.find).not.toHaveBeenCalled();
    expect(execution.save).not.toHaveBeenCalled();
    s.disconnect();
  });

  test('approve applies proposed changes to the workspace files', async () => {
    const execution = execFixture(USER_A, {
      metadata: { workspaceId: WORKSPACE_A },
      proposedChanges: [{ path: 'src/a.js', action: 'update', language: 'javascript', content: 'new body' }],
    });
    AgentExecution.findById.mockResolvedValue(execution);
    const doc = { _id: 'f1', name: 'a.js', path: '/src', content: 'old', save: jest.fn(async function () { return this; }) };
    CodeFile.find.mockResolvedValue([doc]);
    const s = await connect(USER_A);
    const done = once(s, 'agent:approved');
    s.emit('agent:approve', { executionId: EXEC_A });
    const payload = await done;
    expect(payload.message).toMatch(/approved/i);
    expect(CodeFile.find).toHaveBeenCalledWith({
      company: WORKSPACE_A,
      project: null,
      $or: [{ name: 'a.js', path: '/src' }],
    });
    expect(doc.save).toHaveBeenCalled();
    expect(doc.content).toBe('new body');
    s.disconnect();
  });

  test('reject with foreign taskId rejects before mutating', async () => {
    const execution = execFixture(USER_A);
    AgentExecution.findById.mockResolvedValue(execution);
    LocalTask.findOne.mockResolvedValue(null);
    const s = await connect(USER_A);
    const err = once(s, 'agent:error');
    s.emit('agent:reject', { executionId: EXEC_A, taskId: TASK_B });
    expect((await err).message).toMatch(/task not found/i);
    expect(execution.save).not.toHaveBeenCalled();
    s.disconnect();
  });
});

describe('agent:verify-spec (was completely ungated)', () => {
  test('foreign specId never reaches verifySpec', async () => {
    SpecModel.findById.mockResolvedValue({ _id: SPEC_B });
    specAccess.userCanAccessSpec.mockResolvedValue(false);
    const s = await connect(USER_A);
    const err = once(s, 'agent:error');
    s.emit('agent:verify-spec', { specId: SPEC_B });
    expect((await err).message).toMatch(/spec not found|access denied/i);
    expect(sddVerificationService.verifySpec).not.toHaveBeenCalled();
    s.disconnect();
  });

  test('foreign taskId never reaches verifySpec (helper writes to the task)', async () => {
    SpecModel.findById.mockResolvedValue({ _id: SPEC_A });
    specAccess.userCanAccessSpec.mockResolvedValue(true);
    LocalTask.findOne.mockResolvedValue(null);
    const s = await connect(USER_A);
    const err = once(s, 'agent:error');
    s.emit('agent:verify-spec', { specId: SPEC_A, taskId: TASK_B });
    expect((await err).message).toMatch(/task not found/i);
    expect(sddVerificationService.verifySpec).not.toHaveBeenCalled();
    s.disconnect();
  });

  test('accessible spec verifies and responds', async () => {
    SpecModel.findById.mockResolvedValue({ _id: SPEC_A });
    specAccess.userCanAccessSpec.mockResolvedValue(true);
    const s = await connect(USER_A);
    const done = once(s, 'agent:spec-verification');
    s.emit('agent:verify-spec', { specId: SPEC_A });
    await done;
    expect(sddVerificationService.verifySpec).toHaveBeenCalledWith(SPEC_A, undefined);
    s.disconnect();
  });
});
