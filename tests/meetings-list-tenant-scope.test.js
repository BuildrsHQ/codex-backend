/**
 * Security regression — cross-tenant meetings listing.
 *
 * `GET /api/meetings` used to build `{ company: companyId }` even when the
 * caller omitted `companyId`. Mongoose strips undefined, so the filter became
 * `{}` and every authenticated user received EVERY tenant's meetings
 * (titles, descriptions, populated host/participant emails, roomIds and
 * settings). This suite pins the scoped behaviour: with no companyId the list
 * must be limited to meetings the caller hosts, is invited to, or shares a
 * workspace with.
 *
 * Runs the real router + real authenticateToken over supertest with models
 * stubbed (no DB, no network).
 */

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-automated-testing-32chars';

const VIEWER = '507f1f77bcf86cd799439011';
const HOST = '507f1f77bcf86cd799439012';
const FOREIGN = '507f1f77bcf86cd799439013';
const OWN_COMPANY = '507f1f77bcf86cd799439014';
const FOREIGN_COMPANY = '507f1f77bcf86cd799439015';

jest.mock('../models/User', () => ({
    exists: async (query) => ({ _id: query._id, tokenVersion: 0 }),
    findById: () => ({ select: () => ({ lean: async () => ({ tokenVersion: 0 }) }) }),
}));

// The viewer belongs to OWN_COMPANY only.
jest.mock('../models/Company', () => ({
    find: () => ({ select: () => ({ lean: async () => [{ _id: OWN_COMPANY }] }) }),
    findById: (id) => ({
        select: async () => (String(id) === OWN_COMPANY
            ? { members: [{ user: VIEWER }], owner: HOST }
            : null),
    }),
}));

const mockMeetings = [
    { _id: 'm-hosted', title: 'Mine hosted', host: VIEWER, company: FOREIGN_COMPANY, participants: [] },
    { _id: 'm-invited', title: 'Mine invited', host: HOST, company: FOREIGN_COMPANY, participants: [{ user: VIEWER }] },
    { _id: 'm-workspace', title: 'Same workspace', host: HOST, company: OWN_COMPANY, participants: [] },
    { _id: 'm-foreign', title: 'Someone else', host: HOST, company: FOREIGN_COMPANY, participants: [] },
];

const mockCapturedFilters = [];
const mockCapturedLimits = [];

function mockMatches(filter, meeting) {
    if (filter.company !== undefined && String(filter.company) !== String(meeting.company)) return false;
    if (Array.isArray(filter.$or)) {
        return filter.$or.some((clause) => {
            if (clause.host) return String(clause.host) === String(meeting.host);
            if (clause['participants.user']) {
                return (meeting.participants || []).some((p) => String(p.user) === String(clause['participants.user']));
            }
            if (clause.company && Array.isArray(clause.company.$in)) {
                return clause.company.$in.map(String).includes(String(meeting.company));
            }
            return false;
        });
    }
    return true;
}

function mockChain(list) {
    const state = {};
    const obj = {
        populate() { return obj; },
        sort() { return obj; },
        limit(n) { state.limit = n; mockCapturedLimits.push(n); return obj; },
        skip(n) { state.skip = n; return obj; },
        then(resolve) {
            let out = list;
            if (state.skip) out = out.slice(state.skip);
            if (state.limit) out = out.slice(0, state.limit);
            return Promise.resolve(out).then(resolve);
        },
    };
    return obj;
}

jest.mock('../models/MeetingRoom', () => ({
    find: (filter) => {
        mockCapturedFilters.push(filter);
        return mockChain(mockMeetings.filter((meeting) => mockMatches(filter, meeting)));
    },
}));

const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const { clearLivenessCache } = require('../middleware/auth');

const app = express();
app.use(express.json());
app.use('/api/meetings', require('../routes/meetings'));

const token = (userId) => jwt.sign({ userId, tokenVersion: 0 }, process.env.JWT_SECRET);
const as = (userId) => ({ Authorization: `Bearer ${token(userId)}` });

describe('GET /api/meetings tenant scope', () => {
    beforeEach(() => {
        mockCapturedFilters.length = 0;
        mockCapturedLimits.length = 0;
        clearLivenessCache();
    });

    test('an explicit companyId scopes to that company', async () => {
        const res = await request(app).get(`/api/meetings?companyId=${OWN_COMPANY}`).set(as(VIEWER));
        expect(res.status).toBe(200);
        expect(res.body.meetings.map((m) => m._id)).toEqual(['m-workspace']);
    });

    test('list page size is bounded (default 100, hard cap 500)', async () => {
        const capped = await request(app).get('/api/meetings?limit=99999').set(as(VIEWER));
        expect(capped.status).toBe(200);
        expect(mockCapturedLimits[mockCapturedLimits.length - 1]).toBe(500);

        const page = await request(app).get('/api/meetings?limit=1').set(as(VIEWER));
        expect(page.status).toBe(200);
        expect(page.body.meetings).toHaveLength(1);
        expect(page.body.limit).toBe(1);
    });

    test('without companyId the filter is not empty and stays within the caller scope', async () => {
        const res = await request(app).get('/api/meetings').set(as(VIEWER));
        expect(res.status).toBe(200);

        const filter = mockCapturedFilters[0];
        expect(filter).toBeTruthy();
        // The old bug: `{ company: undefined }` -> matches everything.
        expect(Object.keys(filter).length).toBeGreaterThan(0);

        const ids = res.body.meetings.map((m) => m._id).sort();
        expect(ids).toEqual(['m-hosted', 'm-invited', 'm-workspace'].sort());
        expect(ids).not.toContain('m-foreign');
    });
});
