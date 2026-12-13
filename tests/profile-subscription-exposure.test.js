/**
 * Security regression — GET /api/profile/:userId leaked full subscription.
 *
 * The handler populated the whole subscription and returned the raw user doc:
 * any authenticated user could fetch another account's payment customer id,
 * (encrypted) payment authorization token, subscription metadata, provider
 * customer ids, onboarding invites, phone, etc. This pins a curated shape:
 * others get public fields only; self never receives its own payment secrets.
 */

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-automated-testing-32chars';

const SELF = '507f1f77bcf86cd799439011';
const OTHER = '507f1f77bcf86cd799439012';

const mockVictim = {
    _id: OTHER,
    fullName: 'Victim User',
    email: 'victim@example.com',
    password: 'HASHED',
    googleId: 'g123',
    paystackCustomerId: 'CUS_secret',
    flutterwaveCustomerId: 'FLW_secret',
    phone: '+2348000000000',
    profilePicture: 'p.png',
    bio: 'hello',
    title: 'Eng',
    location: 'Lagos',
    website: 'https://example.com',
    socialLinks: { github: 'v' },
    skills: ['node'],
    status: 'online',
    customStatus: 'busy',
    onboarding: { invites: [{ email: 'invitee@example.com' }] },
    notificationPrefs: { enabled: true },
    subscription: {
        _id: 'sub1',
        tier: 'pro',
        status: 'active',
        paymentId: 'ENCRYPTED_AUTH_CODE',
        customerId: 'cus_secret',
        metadata: { internal: true },
        seats: [OTHER],
    },
    toObject() { return { ...this }; },
};

jest.mock('../models/User', () => ({
    exists: async (query) => ({ _id: query._id, tokenVersion: 0 }),
    findById: jest.fn(),
}));

jest.mock('../utils/profilePictureStorage', () => ({
    saveProfilePicture: jest.fn(),
    deleteProfilePicture: jest.fn(),
}));
jest.mock('../utils/realtimeBus', () => ({ emitProfileUpdate: jest.fn() }));

const User = require('../models/User');
const { clearLivenessCache } = require('../middleware/auth');

const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');

function chain(doc) {
    const obj = {
        select() { return obj; },
        populate() { return obj; },
        then(resolve) { return Promise.resolve(doc).then(resolve); },
    };
    return obj;
}

const app = express();
app.use(express.json());
app.use('/api/profile', require('../routes/profile'));

const token = (userId) => jwt.sign({ userId, tokenVersion: 0 }, process.env.JWT_SECRET);
const as = (userId) => ({ Authorization: `Bearer ${token(userId)}` });

describe('GET /api/profile/:userId', () => {
    beforeEach(() => {
        clearLivenessCache();
        User.findById.mockImplementation((id) => chain({ ...mockVictim, _id: id, subscription: { ...mockVictim.subscription } }));
    });

    test('another user gets public fields only (no subscription/payment secrets)', async () => {
        const res = await request(app).get(`/api/profile/${OTHER}`).set(as(SELF));

        expect(res.status).toBe(200);
        const user = res.body.user;
        expect(user.fullName).toBe('Victim User');
        expect(user.password).toBeUndefined();
        expect(user.subscription).toBeUndefined();
        expect(user.googleId).toBeUndefined();
        expect(user.paystackCustomerId).toBeUndefined();
        expect(user.flutterwaveCustomerId).toBeUndefined();
        expect(user.phone).toBeUndefined();
        expect(user.onboarding).toBeUndefined();
        expect(JSON.stringify(user)).not.toContain('ENCRYPTED_AUTH_CODE');
        expect(JSON.stringify(user)).not.toContain('cus_secret');
    });

    test('self keeps profile+subscription tier but never payment secrets', async () => {
        const res = await request(app).get(`/api/profile`).set(as(OTHER));

        expect(res.status).toBe(200);
        const user = res.body.user;
        expect(user.subscription.tier).toBe('pro');
        expect(user.subscription.paymentId).toBeUndefined();
        expect(user.subscription.customerId).toBeUndefined();
        expect(user.subscription.metadata).toBeUndefined();
        expect(user.paystackCustomerId).toBeUndefined();
        expect(user.flutterwaveCustomerId).toBeUndefined();
        expect(user.password).toBeUndefined();
    });
});
