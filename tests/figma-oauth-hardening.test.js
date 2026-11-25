/**
 * Security regression — M-2 (Figma PKCE), L-1 (debug-token leak), M-3 (revoke on
 * disconnect).
 *
 * Asserts the fixed behaviour:
 *  - /api/integrations/figma/auth issues a PKCE challenge, and the callback
 *    forwards the one-time code_verifier on exchange.
 *  - /api/figma/debug-token no longer exists (no token prefix echo).
 *  - disconnecting deletes the Integration row (and its stored tokens).
 *
 * Real routers + real authenticateToken; models stubbed; axios hard-blocked.
 */

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-automated-testing-32chars';
process.env.FIGMA_CLIENT_ID = 'test-figma-client';
process.env.FIGMA_CLIENT_SECRET = 'test-figma-secret';
process.env.BACKEND_URL = 'http://localhost:3000';
process.env.FRONTEND_URL = 'http://localhost:3000';

const axiosPost = jest.fn(async () => ({
    data: { access_token: 'at_test', refresh_token: 'rt_test', expires_in: 3600 },
}));
jest.doMock('axios', () => ({
    get: async () => { throw new Error('blocked: no outbound network in tests'); },
    post: axiosPost,
}));

jest.doMock('../models/User', () => ({
    exists: async (query) => ({ _id: query._id, tokenVersion: 0 }),
    findById: () => ({ select: () => ({ lean: async () => ({ tokenVersion: 0 }) }) }),
}));

const integrationMock = {
    findOne: jest.fn(async () => null),
    findOneAndUpdate: jest.fn(async () => ({})),
    findOneAndDelete: jest.fn(async () => ({ _id: 'int1', provider: 'figma' })),
};
jest.doMock('../models/Integration', () => integrationMock);

const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const { clearLivenessCache } = require('../middleware/auth');
const { createStateToken } = require('../utils/oauthState');
const pkceStore = require('../utils/pkceStore');

const app = express();
app.use(express.json());
app.use('/api/integrations', require('../routes/integrations'));
app.use('/api/figma', require('../routes/figma-api'));

const USER = '507f1f77bcf86cd799439011';
const token = jwt.sign({ userId: USER, tokenVersion: 0 }, process.env.JWT_SECRET);
const auth = { Authorization: `Bearer ${token}` };

beforeEach(() => {
    jest.clearAllMocks();
    clearLivenessCache();
    if (typeof pkceStore.clear === 'function') pkceStore.clear();
});

describe('M-2 Figma OAuth uses PKCE', () => {
    test('/api/integrations/figma/auth issues a code_challenge', async () => {
        const res = await request(app).get('/api/integrations/figma/auth').set(auth);
        expect(res.status).toBe(200);
        expect(res.body.authUrl).toContain('https://www.figma.com/oauth');
        expect(res.body.authUrl).toContain('code_challenge=');
        expect(res.body.authUrl).toContain('code_challenge_method=S256');
        expect(res.body.authUrl).not.toContain('code_verifier');
    });

    test('callback forwards the one-time code_verifier on token exchange', async () => {
        await pkceStore.set(USER, 'known-verifier-123');
        const state = createStateToken(USER);

        const res = await request(app)
            .get('/api/integrations/figma/callback')
            .query({ code: 'authcode-xyz', state });

        expect(res.status).toBe(302);
        expect(axiosPost).toHaveBeenCalledTimes(1);
        const sentBody = String(axiosPost.mock.calls[0][1]);
        expect(sentBody).toContain('code=authcode-xyz');
        expect(sentBody).toContain('code_verifier=known-verifier-123');
        expect(sentBody).toContain('grant_type=authorization_code');
    });

    test('callback fails closed when no PKCE verifier exists', async () => {
        const state = createStateToken(USER);
        const res = await request(app)
            .get('/api/integrations/figma/callback')
            .query({ code: 'authcode-xyz', state });
        expect(res.status).toBe(400);
        expect(axiosPost).not.toHaveBeenCalled();
    });
});

describe('L-1 debug-token route is gone', () => {
    test('GET /api/figma/debug-token is a 404 and echoes no token', async () => {
        const res = await request(app).get('/api/figma/debug-token').set(auth);
        expect(res.status).toBe(404);
        expect(JSON.stringify(res.body)).not.toMatch(/tokenPreview/);
    });
});

describe('M-3 disconnect deletes the stored integration/tokens', () => {
    test('DELETE /api/figma/disconnect calls findOneAndDelete (not isActive:false)', async () => {
        const res = await request(app).delete('/api/figma/disconnect').set(auth);
        expect(res.status).toBe(200);
        expect(integrationMock.findOneAndDelete).toHaveBeenCalledWith({ userId: USER, provider: 'figma' });
        expect(integrationMock.findOneAndUpdate).not.toHaveBeenCalled();
    });
});
