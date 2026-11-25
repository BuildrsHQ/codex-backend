/**
 * Security regression — H-1 design-sync IDOR.
 *
 * The design-sync REST routes used to look up a session by `sessionId` alone, so
 * any authenticated user who knew/leaked an id could read it and overwrite its
 * parity. These tests assert the fixed behaviour: a foreign session is a 404,
 * the creator still has access, and a session cannot be stamped with a foreign
 * companyId.
 *
 * Runs the REAL router + REAL authenticateToken over supertest with models
 * stubbed (no DB, no network).
 */

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-automated-testing-32chars';

const VICTIM_A = '507f1f77bcf86cd799439011';
const ATTACKER_B = '507f1f77bcf86cd799439012';
const COMPANY = '507f1f77bcf86cd799439013';

const sessions = new Map();

jest.doMock('../models/User', () => ({
    exists: async (query) => ({ _id: query._id, tokenVersion: 0 }),
    findById: () => ({ select: () => ({ lean: async () => ({ tokenVersion: 0 }) }) }),
}));

jest.doMock('../models/DesignSyncSession', () => ({
    create: async (doc) => {
        const session = { ...doc, figmaNodeName: null, parity: { score: 0, items: [] }, status: 'active' };
        session.save = async () => session;
        sessions.set(session.sessionId, session);
        return session;
    },
    findOne: async (query) => sessions.get(query.sessionId) || null,
}));

jest.doMock('../models/Integration', () => ({ findOne: async () => null }));

// Only the victim belongs to the company; every other caller is foreign.
jest.doMock('../middleware/workspaceAccess', () => ({
    userIsCompanyMember: async (companyId, userId) => String(userId) === VICTIM_A,
    assertFileAccess: async (file, userId, res) => {
        if (String(userId) === VICTIM_A) return true;
        res.status(403).json({ success: false, message: 'Access denied' });
        return false;
    },
}));

const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const { clearLivenessCache } = require('../middleware/auth');

const app = express();
app.use(express.json());
app.use('/api/collaboration/design-sync', require('../routes/design-sync'));

const token = (userId) => jwt.sign({ userId, tokenVersion: 0 }, process.env.JWT_SECRET);
const as = (userId) => ({ Authorization: `Bearer ${token(userId)}` });

async function createVictimSession() {
    const res = await request(app)
        .post('/api/collaboration/design-sync')
        .set(as(VICTIM_A))
        .send({ figmaFileKey: 'A_PRIVATE_FIGMA_KEY', nodeId: '12:34', codeFileId: null, codeLanguage: 'css' });
    expect(res.status).toBe(201);
    return res.body.session.sessionId;
}

describe('H-1 design-sync ownership', () => {
    beforeEach(() => {
        sessions.clear();
        clearLivenessCache();
    });

    test('creator can read their own session', async () => {
        const sid = await createVictimSession();
        const res = await request(app).get(`/api/collaboration/design-sync/${sid}`).set(as(VICTIM_A));
        expect(res.status).toBe(200);
        expect(res.body.session.figmaFileKey).toBe('A_PRIVATE_FIGMA_KEY');
    });

    test('a different user gets 404 on someone else\'s session (no IDOR)', async () => {
        const sid = await createVictimSession();
        const res = await request(app).get(`/api/collaboration/design-sync/${sid}`).set(as(ATTACKER_B));
        expect(res.status).toBe(404);
        expect(res.body.success).toBe(false);
    });

    test('a different user cannot overwrite parity (no IDOR write)', async () => {
        const sid = await createVictimSession();
        const res = await request(app)
            .post(`/api/collaboration/design-sync/${sid}/parity`)
            .set(as(ATTACKER_B))
            .send({ code: 'body{color:#ff0000}', figmaNode: { name: 'x' } });
        expect(res.status).toBe(404);
        expect(sessions.get(sid).parity.score).toBe(0);
    });

    test('parity read is also owner-scoped', async () => {
        const sid = await createVictimSession();
        const res = await request(app).get(`/api/collaboration/design-sync/${sid}/parity`).set(as(ATTACKER_B));
        expect(res.status).toBe(404);
    });

    test('cannot bind a session to a company the caller is not in', async () => {
        const res = await request(app)
            .post('/api/collaboration/design-sync')
            .set(as(ATTACKER_B))
            .send({ companyId: COMPANY, figmaFileKey: 'f', nodeId: '1', codeLanguage: 'css' });
        expect(res.status).toBe(403);
    });

    test('unauthenticated requests are rejected', async () => {
        const sid = await createVictimSession();
        const res = await request(app).get(`/api/collaboration/design-sync/${sid}`);
        expect(res.status).toBe(401);
    });
});
