/**
 * PUT /api/projects/tasks/:taskId/criteria — tick one acceptance criterion.
 *
 * Criteria live on the linked spec, so the endpoint must only accept ids that
 * the spec actually has and that the caller can reach. Covers:
 *  - ticking and unticking persist the same `<specId>:<requirementId>` key
 *  - a spec that is not linked to the task is rejected
 *  - an unknown requirement id is rejected
 *  - owner scoping (a foreign task is a 404, never a write)
 *  - malformed body and missing token are rejected
 */
const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-automated-testing-32chars';

jest.mock('../models/LocalTask', () => ({ find: jest.fn(), findOne: jest.fn() }));
jest.mock('../models/LocalProject', () => ({ find: jest.fn(), findOne: jest.fn(), findById: jest.fn() }));
jest.mock('../models/CodeFile', () => ({ find: jest.fn(), findOne: jest.fn() }));
jest.mock('../models/User', () => ({ exists: jest.fn(), findById: jest.fn() }));
jest.mock('../models/SpecModel', () => ({ find: jest.fn(), findOne: jest.fn() }));

const LocalTask = require('../models/LocalTask');
const LocalProject = require('../models/LocalProject');
const SpecModel = require('../models/SpecModel');
const User = require('../models/User');
const { clearLivenessCache } = require('../middleware/auth');

const app = express();
app.use(express.json());
app.use('/api/projects', require('../routes/projects'));

const OWNER = 'userA';
const OTHER = 'userB';
const TASK_ID = new mongoose.Types.ObjectId().toString();
const PROJECT_ID = new mongoose.Types.ObjectId().toString();
const SPEC_ID = new mongoose.Types.ObjectId().toString();

const tokenFor = (userId) => jwt.sign({ userId }, process.env.JWT_SECRET);
const auth = (userId) => ({ Authorization: `Bearer ${tokenFor(userId)}` });

const taskDoc = (overrides = {}) => ({
    _id: TASK_ID,
    userId: OWNER,
    title: 'Ship the thing',
    description: 'desc',
    status: 'in_progress',
    priority: 'high',
    taskType: 'local',
    projectId: PROJECT_ID,
    companyId: null,
    specIds: [SPEC_ID],
    figmaNodeId: null,
    blockedBy: [],
    branch: null,
    pullRequestId: null,
    agentSessionId: null,
    agentExecution: { status: 'idle' },
    dueDate: null,
    labels: [],
    checkedCriteria: [],
    assignee: null,
    assigneeName: null,
    githubIssueUrl: null,
    githubIssueNumber: null,
    githubRepoName: null,
    isPushedToGit: false,
    completedAt: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-02T00:00:00Z'),
    save: jest.fn().mockResolvedValue(undefined),
    ...overrides,
});

const specDoc = () => ({
    _id: SPEC_ID,
    projectId: PROJECT_ID,
    title: 'Project overview improvements',
    requirements: [
        { id: 'AC-1', text: 'Progress stays valid with no tasks.', status: 'not_evaluated' },
        { id: 'AC-2', text: 'Health is visible on the overview.', status: 'pass' },
    ],
});

const cite = (taskId, body) => request(app)
    .put(`/api/projects/tasks/${taskId}/criteria`)
    .set(auth(OWNER))
    .send(body);

beforeEach(() => {
    jest.clearAllMocks();
    clearLivenessCache();
    User.exists.mockResolvedValue({ _id: OWNER });
    LocalProject.findById.mockReturnValue({
        select: jest.fn().mockReturnValue({
            lean: jest.fn().mockResolvedValue({ _id: PROJECT_ID, userId: OWNER, members: [] }),
        }),
    });
    SpecModel.find.mockResolvedValue([specDoc()]);
});

describe('PUT /api/projects/tasks/:taskId/criteria', () => {
    test('ticks a criterion and persists the task-scoped key', async () => {
        const task = taskDoc();
        LocalTask.findOne.mockResolvedValue(task);

        const res = await cite(TASK_ID, { specId: SPEC_ID, requirementId: 'AC-1', checked: true });

        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(task.checkedCriteria).toEqual([`${SPEC_ID}:AC-1`]);
        expect(task.save).toHaveBeenCalled();
        expect(res.body.task.checkedCriteria).toEqual([`${SPEC_ID}:AC-1`]);
    });

    test('unticking removes only that key', async () => {
        const task = taskDoc({ checkedCriteria: [`${SPEC_ID}:AC-1`, `${SPEC_ID}:AC-2`] });
        LocalTask.findOne.mockResolvedValue(task);

        const res = await cite(TASK_ID, { specId: SPEC_ID, requirementId: 'AC-1', checked: false });

        expect(res.status).toBe(200);
        expect(task.checkedCriteria).toEqual([`${SPEC_ID}:AC-2`]);
        expect(task.save).toHaveBeenCalled();
    });

    test('unticking an unchecked criterion is a no-op, not an error', async () => {
        const task = taskDoc();
        LocalTask.findOne.mockResolvedValue(task);

        const res = await cite(TASK_ID, { specId: SPEC_ID, requirementId: 'AC-2', checked: false });

        expect(res.status).toBe(200);
        expect(task.checkedCriteria).toEqual([]);
    });

    test('rejects a spec that is not linked to the task', async () => {
        const task = taskDoc({ specIds: [] });
        LocalTask.findOne.mockResolvedValue(task);

        const res = await cite(TASK_ID, { specId: SPEC_ID, requirementId: 'AC-1', checked: true });

        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/not linked/i);
        expect(task.save).not.toHaveBeenCalled();
        expect(SpecModel.find).not.toHaveBeenCalled();
    });

    test('rejects a requirement id the spec does not have', async () => {
        const task = taskDoc();
        LocalTask.findOne.mockResolvedValue(task);

        const res = await cite(TASK_ID, { specId: SPEC_ID, requirementId: 'AC-999', checked: true });

        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/criterion not found/i);
        expect(task.save).not.toHaveBeenCalled();
    });

    test('scopes the lookup to the caller', async () => {
        LocalTask.findOne.mockResolvedValue(taskDoc());

        await cite(TASK_ID, { specId: SPEC_ID, requirementId: 'AC-1', checked: true });

        expect(LocalTask.findOne).toHaveBeenCalledWith({ _id: TASK_ID, userId: OWNER });
    });

    test('another user cannot write to the task', async () => {
        LocalTask.findOne.mockResolvedValue(null);

        const res = await request(app)
            .put(`/api/projects/tasks/${TASK_ID}/criteria`)
            .set(auth(OTHER))
            .send({ specId: SPEC_ID, requirementId: 'AC-1', checked: true });

        expect(res.status).toBe(404);
        expect(res.body).toEqual({ success: false, message: 'Task not found' });
    });

    test('rejects a body without a boolean checked', async () => {
        const task = taskDoc();
        LocalTask.findOne.mockResolvedValue(task);

        const res = await cite(TASK_ID, { specId: SPEC_ID, requirementId: 'AC-1', checked: 'yes' });

        expect(res.status).toBe(400);
        expect(LocalTask.findOne).not.toHaveBeenCalled();
    });

    test('malformed task id returns 404 rather than a cast error', async () => {
        const res = await cite('not-an-object-id', { specId: SPEC_ID, requirementId: 'AC-1', checked: true });

        expect(res.status).toBe(404);
        expect(LocalTask.findOne).not.toHaveBeenCalled();
    });

    test('requires a token', async () => {
        const res = await request(app)
            .put(`/api/projects/tasks/${TASK_ID}/criteria`)
            .send({ specId: SPEC_ID, requirementId: 'AC-1', checked: true });

        expect(res.status).toBe(401);
        expect(LocalTask.findOne).not.toHaveBeenCalled();
    });
});
