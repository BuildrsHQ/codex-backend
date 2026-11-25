/**
 * ByomConfig storage guarantees: the API key is encrypted at rest with
 * AES-256-GCM (never hashed — it must be replayable), a fresh IV is used per
 * write, and it is never serialised.
 */

process.env.SECRET_ENCRYPTION_KEY = 'a'.repeat(64);

const mongoose = require('mongoose');
const { clearKeyCache } = require('../utils/secretCrypto');
const ByomConfig = require('../models/ByomConfig');

describe('ByomConfig apiKey at rest', () => {
    beforeEach(() => clearKeyCache());

    function newDoc(apiKey) {
        return new ByomConfig({
            userId: new mongoose.Types.ObjectId(),
            mode: 'api_key',
            provider: 'openai',
            apiKey,
        });
    }

    test('stores v1 AES-GCM ciphertext, not plaintext', () => {
        const doc = newDoc('sk-live-SUPERSECRET');
        const raw = doc.toObject({ getters: false }).apiKey;

        expect(typeof raw).toBe('string');
        expect(raw).toMatch(/^v1:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/);
        expect(raw).not.toContain('sk-live-SUPERSECRET');
        // The getter decrypts for legitimate server-side use.
        expect(doc.apiKey).toBe('sk-live-SUPERSECRET');
    });

    test('never serialises apiKey through toJSON', () => {
        const doc = newDoc('sk-live-SUPERSECRET');
        expect(doc.toJSON().apiKey).toBeUndefined();
        expect(JSON.stringify(doc)).not.toContain('sk-live-SUPERSECRET');
    });

    test('uses a fresh IV per write (same key -> different ciphertext)', () => {
        const a = newDoc('same-key-value');
        const b = newDoc('same-key-value');
        expect(a.toObject({ getters: false }).apiKey).not.toBe(b.toObject({ getters: false }).apiKey);
    });
});
