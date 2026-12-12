/**
 * Security regression — MCP server URL validation on update.
 *
 * `POST /api/mcp` ran `validateOutboundUrl` before storing a server URL, but
 * `PUT /api/mcp/:id` assigned `serverUrl` unvalidated. The stored URL is later
 * fetched by the probe (and by runners), so an update is another SSRF ingress.
 * Creation and update must apply the same gate.
 */

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-automated-testing-32chars';

const MEMBER = '507f1f77bcf86cd799439011';
const COMPANY = '507f1f77bcf86cd799439012';
const SERVER_ID = '507f1f77bcf86cd799439013';

jest.mock('../models/User', () => ({
    exists: async (query) => ({ _id: query._id, tokenVersion: 0 }),
    findById: () => ({ select: () => ({ lean: async () => ({ tokenVersion: 0 }) }) }),
}));

jest.mock('../models/Company', () => ({
    findById: async (id) => (String(id) === COMPANY
        ? { _id: COMPANY, owner: MEMBER, members: [{ user: MEMBER, role: 'owner' }] }
        : null),
}));

const mockServers = new Map();

jest.mock('../models/McpServer', () => ({
    findById: async (id) => mockServers.get(id) || null,
    find: () => ({ sort: async () => [] }),
}));

jest.mock('../utils/urlSafety', () => ({
    validateOutboundUrl: jest.fn(),
}));

jest.mock('../utils/auditLogService', () => ({ addAuditLog: () => {} }));
jest.mock('../utils/realtimeBus', () => ({ emitProjectUpdate: () => {} }));

const { validateOutboundUrl } = require('../utils/urlSafety');

const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const { clearLivenessCache } = require('../middleware/auth');

const app = express();
app.use(express.json());
app.use('/api/mcp', require('../routes/mcp'));

const token = jwt.sign({ userId: MEMBER, tokenVersion: 0 }, process.env.JWT_SECRET);
const as = { Authorization: `Bearer ${token}` };

function seedServer() {
    const doc = {
        _id: SERVER_ID,
        company: COMPANY,
        createdBy: MEMBER,
        name: 'probe',
        transport: 'sse',
        serverUrl: 'https://old.example.com/sse',
        command: '',
        args: [],
        env: {},
        headers: {},
        enabled: true,
        save: jest.fn(async () => doc),
    };
    mockServers.set(SERVER_ID, doc);
    return doc;
}

describe('PUT /api/mcp/:id serverUrl validation', () => {
    beforeEach(() => {
        mockServers.clear();
        clearLivenessCache();
        validateOutboundUrl.mockReset();
    });

    test('rejects a new internal URL instead of storing it', async () => {
        const doc = seedServer();
        validateOutboundUrl.mockResolvedValue({ ok: false, reason: 'Private or loopback addresses are not allowed' });

        const res = await request(app)
            .put(`/api/mcp/${SERVER_ID}`)
            .set(as)
            .send({ serverUrl: 'http://169.254.169.254/latest/meta-data/' });

        expect(res.status).toBe(400);
        expect(doc.serverUrl).toBe('https://old.example.com/sse');
        expect(doc.save).not.toHaveBeenCalled();
        expect(validateOutboundUrl).toHaveBeenCalledWith('http://169.254.169.254/latest/meta-data/');
    });

    test('accepts a public URL after validation', async () => {
        const doc = seedServer();
        validateOutboundUrl.mockResolvedValue({ ok: true });

        const res = await request(app)
            .put(`/api/mcp/${SERVER_ID}`)
            .set(as)
            .send({ serverUrl: 'https://new.example.com/sse' });

        expect(res.status).toBe(200);
        expect(doc.serverUrl).toBe('https://new.example.com/sse');
    });

    test('leaves the URL untouched when it is omitted', async () => {
        const doc = seedServer();

        const res = await request(app).put(`/api/mcp/${SERVER_ID}`).set(as).send({ name: 'renamed' });

        expect(res.status).toBe(200);
        expect(validateOutboundUrl).not.toHaveBeenCalled();
        expect(doc.serverUrl).toBe('https://old.example.com/sse');
        expect(doc.name).toBe('renamed');
    });
});
