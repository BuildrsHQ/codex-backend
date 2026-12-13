/**
 * Security regression — handoff/from-chat debug-session IDOR.
 *
 * `POST /api/collaboration/handoff/from-chat` read the debug session with
 * `debugAdapter.getSession(id)` (no owner), copying its variables, call stack
 * and ENV SNAPSHOT into the new handoff. Debug session ids are guessable
 * (`debug_<counter>_<timestamp>`), so a foreign session leaks its runtime
 * state. `POST /handoff` already used the owned lookup.
 */

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-automated-testing-32chars';

const USER = '507f1f77bcf86cd799439011';
const FOREIGN_SESSION = 'debug_123_1700000000000';

jest.mock('../models/User', () => ({
    exists: async (query) => ({ _id: query._id, tokenVersion: 0 }),
    findById: () => ({ select: () => ({ lean: async () => ({ tokenVersion: 0 }) }) }),
}));

jest.mock('../models/CodeFile', () => ({ findById: async () => null, findOne: async () => null }));
jest.mock('../models/Company', () => ({ findById: async () => null }));
jest.mock('../models/EphemeralSandbox', () => ({ findOne: async () => null }));

let mockCreated = null;
jest.mock('../models/DebugHandoff', () => ({
    create: async (doc) => {
        mockCreated = doc;
        return { ...doc, _id: 'h1' };
    },
    findOne: async () => null,
    findById: async () => null,
}));

const mockForeignState = {
    state: { variables: { API_KEY: 'fake-secret-value' }, callStack: ['main'], env: { TOKEN: 'abc' }, error: null },
};
jest.mock('../utils/debugAdapter', () => ({
    getSession: () => mockForeignState,
    getOwnedSession: jest.fn(),
}));

jest.mock('../utils/sandboxProvisioner', () => ({
    provision: async () => ({ sandboxKey: 'sb_1', status: 'ready', previewUrl: 'x' }),
}));

const debugAdapter = require('../utils/debugAdapter');

const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const { clearLivenessCache } = require('../middleware/auth');

const app = express();
app.use(express.json());
app.use('/api/collaboration', require('../routes/debug-handoff'));

const token = jwt.sign({ userId: USER, tokenVersion: 0 }, process.env.JWT_SECRET);
const as = { Authorization: `Bearer ${token}` };

describe('handoff/from-chat debug session ownership', () => {
    beforeEach(() => {
        mockCreated = null;
        debugAdapter.getOwnedSession.mockReset();
        clearLivenessCache();
    });

    test('does not attach a foreign debug session', async () => {
        debugAdapter.getOwnedSession.mockReturnValue(null);
        const res = await request(app)
            .post('/api/collaboration/handoff/from-chat')
            .set(as)
            .send({ title: 'bug', debugSessionId: FOREIGN_SESSION });

        expect(res.status).toBe(201);
        expect(debugAdapter.getOwnedSession).toHaveBeenCalledWith(FOREIGN_SESSION, USER);
        expect(mockCreated.runtimeState).toBeNull();
    });

    test('attaches an owned debug session', async () => {
        debugAdapter.getOwnedSession.mockReturnValue(mockForeignState);
        const res = await request(app)
            .post('/api/collaboration/handoff/from-chat')
            .set(as)
            .send({ title: 'bug', debugSessionId: FOREIGN_SESSION });

        expect(res.status).toBe(201);
        expect(mockCreated.runtimeState.variables).toEqual({ API_KEY: 'fake-secret-value' });
    });
});
