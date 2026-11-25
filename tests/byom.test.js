/**
 * Bring-Your-Own-Model route tests.
 *
 * Real router + real authenticateToken + real tier middleware, models and axios
 * stubbed. Covers: valid key saved, invalid key rejected (and not saved), valid
 * Ollama endpoint saved, SSRF metadata target rejected, and tier gating.
 */

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-automated-testing-32chars';

const store = new Map();
let currentTier = 'developer';

jest.doMock('../models/User', () => ({
    exists: async (query) => ({ _id: query._id, tokenVersion: 0 }),
    findById: () => ({ select: () => ({ lean: async () => ({ tokenVersion: 0 }) }) }),
}));

jest.doMock('../models/Subscription', () => ({
    findOne: () => ({ lean: async () => ({ tier: currentTier }) }),
}));

class FakeByomConfig {
    constructor(obj) {
        Object.assign(this, obj);
    }

    async save() {
        store.set(String(this.userId), { ...this });
        return this;
    }

    static async findOne(query) {
        const doc = store.get(String(query.userId));
        return doc ? Object.assign(new FakeByomConfig(doc.userId), doc) : null;
    }

    static async findOneAndDelete(query) {
        return store.delete(String(query.userId)) ? {} : null;
    }

    static async updateOne(query, update) {
        const doc = store.get(String(query.userId));
        if (doc && update && update.$unset && update.$unset.apiKey) delete doc.apiKey;
        return { acknowledged: true };
    }
}

jest.doMock('../models/ByomConfig', () => FakeByomConfig);

const axiosGet = jest.fn();
jest.doMock('axios', () => ({ get: axiosGet, post: jest.fn() }));

const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const { clearLivenessCache } = require('../middleware/auth');

const app = express();
app.use(express.json());
app.use('/api/byom', require('../routes/byom'));

const USER = '507f1f77bcf86cd799439011';
const token = jwt.sign({ userId: USER, tokenVersion: 0 }, process.env.JWT_SECRET);
const auth = { Authorization: `Bearer ${token}` };

beforeEach(() => {
    store.clear();
    currentTier = 'developer';
    clearLivenessCache();
    axiosGet.mockReset();
    axiosGet.mockResolvedValue({ status: 200, data: { models: [{ name: 'llama3' }] } });
});

describe('POST /api/byom/api-key', () => {
    test('saves a valid API key and never returns the secret', async () => {
        const res = await request(app)
            .post('/api/byom/api-key')
            .set(auth)
            .send({ provider: 'openai', apiKey: 'sk-test-super-secret', model: 'gpt-4o-mini' });

        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(res.body.config.hasApiKey).toBe(true);
        expect(res.body.config.provider).toBe('openai');
        expect(res.body.config.model).toBe('gpt-4o-mini');
        // The secret must never be echoed.
        expect(JSON.stringify(res.body)).not.toContain('sk-test-super-secret');
        expect(res.body.config.apiKey).toBeUndefined();
        // Validated against the right provider before saving.
        expect(axiosGet).toHaveBeenCalledTimes(1);
        expect(axiosGet.mock.calls[0][0]).toContain('api.openai.com');
        expect(store.get(USER).mode).toBe('api_key');
    });

    test('rejects an invalid API key and does not persist it', async () => {
        axiosGet.mockRejectedValueOnce({ response: { status: 401 } });
        const res = await request(app)
            .post('/api/byom/api-key')
            .set(auth)
            .send({ provider: 'anthropic', apiKey: 'bad-key' });

        expect(res.status).toBe(400);
        expect(res.body.success).toBe(false);
        expect(res.body.message).toMatch(/rejected/i);
        expect(store.size).toBe(0);
    });

    test('rejects an unsupported provider', async () => {
        const res = await request(app)
            .post('/api/byom/api-key')
            .set(auth)
            .send({ provider: 'nope', apiKey: 'x' });
        expect(res.status).toBe(400);
        expect(axiosGet).not.toHaveBeenCalled();
    });
});

describe('POST /api/byom/ollama', () => {
    test('saves a reachable Ollama endpoint and returns models', async () => {
        axiosGet.mockResolvedValueOnce({ status: 200, data: { models: [{ name: 'llama3' }, { name: 'mistral' }] } });
        const res = await request(app)
            .post('/api/byom/ollama')
            .set(auth)
            .send({ baseUrl: '127.0.0.1:11434', model: 'llama3' });

        expect(res.status).toBe(200);
        expect(res.body.config.mode).toBe('ollama');
        expect(res.body.config.baseUrl).toBe('http://127.0.0.1:11434');
        expect(res.body.config.hasApiKey).toBe(false);
        expect(res.body.models).toEqual(['llama3', 'mistral']);
        expect(axiosGet.mock.calls[0][0]).toBe('http://127.0.0.1:11434/api/tags');
    });

    test('rejects an unreachable Ollama endpoint', async () => {
        axiosGet.mockRejectedValueOnce(new Error('ECONNREFUSED'));
        const res = await request(app)
            .post('/api/byom/ollama')
            .set(auth)
            .send({ baseUrl: 'http://localhost:11434' });
        expect(res.status).toBe(400);
        expect(store.size).toBe(0);
    });

    test('blocks cloud metadata SSRF targets without calling them', async () => {
        const res = await request(app)
            .post('/api/byom/ollama')
            .set(auth)
            .send({ baseUrl: 'http://169.254.169.254' });
        expect(res.status).toBe(400);
        expect(axiosGet).not.toHaveBeenCalled();
    });

    test('switching to Ollama removes a previously stored API key', async () => {
        await request(app)
            .post('/api/byom/api-key')
            .set(auth)
            .send({ provider: 'openai', apiKey: 'sk-old-key' });
        expect(store.get(USER).apiKey).toBe('sk-old-key');

        await request(app)
            .post('/api/byom/ollama')
            .set(auth)
            .send({ baseUrl: 'http://localhost:11434' });

        expect(store.get(USER).apiKey).toBeUndefined();
        expect(store.get(USER).mode).toBe('ollama');
    });
});

describe('tier gating', () => {
    test('a paid tier cannot read the configuration', async () => {
        currentTier = 'pro';
        const res = await request(app).get('/api/byom').set(auth);
        expect(res.status).toBe(403);
        expect(res.body.code).toBe('TIER_RESTRICTION');
        expect(res.body.requiresUpgrade).toBe(true);
    });

    test('a paid tier cannot save a model', async () => {
        currentTier = 'team_standard';
        const res = await request(app)
            .post('/api/byom/api-key')
            .set(auth)
            .send({ provider: 'openai', apiKey: 'sk-test' });
        expect(res.status).toBe(403);
        expect(axiosGet).not.toHaveBeenCalled();
        expect(store.size).toBe(0);
    });

    test('legacy "free" normalises to developer and is allowed', async () => {
        currentTier = 'free';
        const res = await request(app).get('/api/byom').set(auth);
        expect(res.status).toBe(200);
    });
});

describe('auth + lifecycle', () => {
    test('requires authentication', async () => {
        const res = await request(app).get('/api/byom');
        expect(res.status).toBe(401);
    });

    test('GET returns the saved config without the key; DELETE removes it', async () => {
        await request(app)
            .post('/api/byom/api-key')
            .set(auth)
            .send({ provider: 'openrouter', apiKey: 'sk-or-secret' });

        const got = await request(app).get('/api/byom').set(auth);
        expect(got.status).toBe(200);
        expect(got.body.config.hasApiKey).toBe(true);
        expect(JSON.stringify(got.body)).not.toContain('sk-or-secret');

        const del = await request(app).delete('/api/byom').set(auth);
        expect(del.status).toBe(200);
        expect(store.size).toBe(0);
    });
});
