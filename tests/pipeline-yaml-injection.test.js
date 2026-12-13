/**
 * Security regression — pipeline YAML export injection.
 *
 * `GET /api/pipelines/:id/yaml` spliced pipeline name, branch and stage
 * name/command straight into the document. A crafted newline in any of them
 * could inject extra top-level keys/jobs into the exported buildrs.yml that a
 * teammate later commits to CI. Values must round-trip as inert scalars.
 */

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-automated-testing-32chars';

const MEMBER = '507f1f77bcf86cd799439011';
const COMPANY = '507f1f77bcf86cd799439012';
const PIPELINE_ID = '507f1f77bcf86cd799439013';

const EVIL_NAME = 'CI\n  injected: true';
const EVIL_BRANCH = 'main';
const EVIL_STAGE_NAME = 'Build\n  hacked: yes';
const EVIL_COMMAND = 'npm test';

jest.mock('../models/User', () => ({
    exists: async (query) => ({ _id: query._id, tokenVersion: 0 }),
    findById: () => ({ select: () => ({ lean: async () => ({ tokenVersion: 0 }) }) }),
}));

jest.mock('../models/Company', () => ({
    findById: () => ({
        select: () => ({
            lean: async () => ({ owner: MEMBER, members: [{ user: MEMBER }] }),
        }),
    }),
}));

const mockPipeline = {
    _id: PIPELINE_ID,
    company: COMPANY,
    name: EVIL_NAME,
    repo: { branch: EVIL_BRANCH },
    stages: [{ name: EVIL_STAGE_NAME, command: EVIL_COMMAND }],
};

jest.mock('../models/Pipeline', () => ({
    findById: async (id) => (String(id) === PIPELINE_ID ? mockPipeline : null),
    find: () => ({ sort: async () => [] }),
}));

jest.mock('../models/PipelineRun', () => ({ find: jest.fn(), deleteMany: jest.fn() }));
jest.mock('../utils/auditLogService', () => ({ addAuditLog: () => {} }));

const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const yaml = require('js-yaml');
const { clearLivenessCache } = require('../middleware/auth');

const app = express();
app.use(express.json());
app.use('/api/pipelines', require('../routes/pipelines'));

const token = jwt.sign({ userId: MEMBER, tokenVersion: 0 }, process.env.JWT_SECRET);

describe('GET /api/pipelines/:id/yaml quoting', () => {
    beforeEach(() => clearLivenessCache());

    test('crafted newlines cannot inject extra YAML structure', async () => {
        const res = await request(app)
            .get(`/api/pipelines/${PIPELINE_ID}/yaml`)
            .set({ Authorization: `Bearer ${token}` });

        expect(res.status).toBe(200);
        expect(res.text).not.toMatch(/^ {2}injected:/m);
        expect(res.text).not.toMatch(/^ {2}hacked:/m);

        const parsed = yaml.load(res.text);
        expect(Object.keys(parsed).sort()).toEqual(['jobs', 'name', 'on']);
        expect(parsed.name).toBe(EVIL_NAME);
        const steps = parsed.jobs.build.steps;
        expect(steps[0].name).toBe(EVIL_STAGE_NAME);
        expect(steps[0].run).toBe(EVIL_COMMAND);
    });
});
