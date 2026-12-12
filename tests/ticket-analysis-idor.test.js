/**
 * Security regression — support ticket analysis IDOR.
 *
 * `POST /api/ai-context/tickets/:ticketId/analyze` (and `/fix`) looked the
 * ticket up by `_id` only, so any authenticated user could point the AI at a
 * foreign ticket and read its subject/body back through the returned
 * `extractedContext` (and create an analysis row for it). This suite pins
 * owner-only access, while keeping guest tickets (no owner) usable by their
 * capability id.
 *
 * Real router + authenticateToken over supertest, models mocked.
 */

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-automated-testing-32chars';

const OWNER = '507f1f77bcf86cd799439011';
const ATTACKER = '507f1f77bcf86cd799439012';
const OWNER_TICKET = '507f1f77bcf86cd799439021';
const ATTACKER_TICKET = '507f1f77bcf86cd799439022';
const GUEST_TICKET = '507f1f77bcf86cd799439023';

const mockTickets = {
    [OWNER_TICKET]: { _id: OWNER_TICKET, userId: OWNER, subject: 'Owner billing bug', messages: [{ message: 'secret body' }] },
    [ATTACKER_TICKET]: { _id: ATTACKER_TICKET, userId: ATTACKER, subject: 'Attacker bug', messages: [{ message: 'mine' }] },
    [GUEST_TICKET]: { _id: GUEST_TICKET, userId: null, subject: 'Guest bug', messages: [{ message: 'guest body' }] },
};

const mockAnalyses = new Map(); // `${ticketId}:${userId}` -> analysis

jest.mock('../models/User', () => ({
    exists: async (query) => ({ _id: query._id, tokenVersion: 0 }),
    findById: () => ({ select: () => ({ lean: async () => ({ tokenVersion: 0 }) }) }),
}));

jest.mock('../models/SupportTicket', () => ({
    findById: async (id) => mockTickets[id] || null,
}));

jest.mock('../models/TicketAnalysis', () => ({
    findOne: async (query) => mockAnalyses.get(`${query.ticketId}:${query.userId}`) || null,
    create: async (doc) => {
        const analysis = { ...doc, save: async () => analysis };
        mockAnalyses.set(`${doc.ticketId}:${doc.userId}`, analysis);
        return analysis;
    },
    findOneAndUpdate: async (query, update) => {
        const key = `${query.ticketId}:${query.userId}`;
        const analysis = { ...(mockAnalyses.get(key) || {}), ...update };
        mockAnalyses.set(key, analysis);
        return analysis;
    },
}));

jest.mock('../models/LocalProject', () => ({
    find: () => ({ limit: async () => [] }),
}));

// Avoid pulling the ESM @octokit build through githubService; the ticket
// analysis path only needs the module to load.
jest.mock('../utils/githubService', () => ({
    getFileContent: async () => ({ content: '', sha: '' }),
}));

jest.mock('../utils/aiService', () => ({
    chat: async () => ({
        success: true,
        content: JSON.stringify({
            errorType: 'billing',
            affectedComponent: 'checkout',
            probableFile: 'src/checkout.js',
            summary: 'Payment fails',
            keywords: ['charge'],
        }),
    }),
}));

const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const { clearLivenessCache } = require('../middleware/auth');

const app = express();
app.use(express.json());
app.use('/api/ai-context', require('../routes/ticket-bridge'));

const token = (userId) => jwt.sign({ userId, tokenVersion: 0 }, process.env.JWT_SECRET);
const as = (userId) => ({ Authorization: `Bearer ${token(userId)}` });

describe('support ticket analysis ownership', () => {
    beforeEach(() => {
        mockAnalyses.clear();
        clearLivenessCache();
    });

    test('the owner can analyze their ticket', async () => {
        const res = await request(app).post(`/api/ai-context/tickets/${OWNER_TICKET}/analyze`).set(as(OWNER));
        expect(res.status).toBe(200);
        expect(res.body.analysis.extractedContext.errorType).toBe('billing');
    });

    test('a foreign authenticated user gets 403 (no ticket-body leak)', async () => {
        const res = await request(app).post(`/api/ai-context/tickets/${OWNER_TICKET}/analyze`).set(as(ATTACKER));
        expect(res.status).toBe(403);
        expect(res.body.success).toBe(false);
    });

    test('guest tickets stay usable by their capability id', async () => {
        const res = await request(app).post(`/api/ai-context/tickets/${GUEST_TICKET}/analyze`).set(as(ATTACKER));
        expect(res.status).toBe(200);
    });

    test('fix generation from a foreign analysis is refused', async () => {
        mockAnalyses.set(`${OWNER_TICKET}:${ATTACKER}`, {
            ticketId: OWNER_TICKET,
            userId: ATTACKER,
            analysisStatus: 'completed',
            extractedContext: { summary: 'leaked' },
            save: async () => {},
        });
        const res = await request(app).post(`/api/ai-context/tickets/${OWNER_TICKET}/fix`).set(as(ATTACKER));
        expect(res.status).toBe(403);
    });

    test('the owner can generate a fix', async () => {
        await request(app).post(`/api/ai-context/tickets/${OWNER_TICKET}/analyze`).set(as(OWNER));
        const res = await request(app).post(`/api/ai-context/tickets/${OWNER_TICKET}/fix`).set(as(OWNER));
        expect(res.status).toBe(200);
    });
});
