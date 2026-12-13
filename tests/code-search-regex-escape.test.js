/**
 * Security regression — codeSearchService.searchByName fed the raw query into
 * Mongo `$regex`. A crafted pattern (e.g. `(a+)+$`) backtracks catastrophically
 * on the server. The vfs route uses the in-memory substring search, but this
 * service path must escape the term (substring semantics) and cap its length.
 */

const mockCaptured = { filter: null };

jest.mock('../models/CodeFile', () => ({
    find: jest.fn((filter) => {
        mockCaptured.filter = filter;
        const chain = {
            select: () => chain,
            limit: () => chain,
            lean: () => chain,
            exec: async () => [],
        };
        return chain;
    }),
    collection: { createIndex: jest.fn(async () => {}) },
}));

jest.mock('meilisearch', () => ({ MeiliSearch: jest.fn() }));

const CodeFile = require('../models/CodeFile');
const { searchByName } = require('../utils/codeSearchService');

describe('codeSearchService.searchByName regex handling', () => {
    beforeEach(() => {
        CodeFile.find.mockClear();
        mockCaptured.filter = null;
    });

    test('escapes regex metacharacters (substring semantics)', async () => {
        await searchByName('(a+)+$', 'ws1');
        const pattern = mockCaptured.filter.name.$regex;
        expect(pattern).toBe('\\(a\\+\\)\\+\\$');
        // The escaped pattern matches the literal text only.
        expect(new RegExp(pattern).test('(a+)+$')).toBe(true);
        expect(new RegExp(pattern).test('aaaaaaaaaaaaaaaaaaaaaaaaaaaaab')).toBe(false);
    });

    test('caps an oversized query', async () => {
        await searchByName('x'.repeat(5000), 'ws1');
        expect(mockCaptured.filter.name.$regex.length).toBeLessThanOrEqual(200);
    });

    test('still scopes by workspace', async () => {
        await searchByName('app', 'ws9');
        expect(mockCaptured.filter.company).toBe('ws9');
    });
});
