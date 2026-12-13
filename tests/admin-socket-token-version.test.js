/**
 * Security regression — admin socket ignored token revocation.
 *
 * The /admin namespace verified the JWT signature and platformRole, but never
 * compared the token's `tokenVersion` to the account's current version. A
 * password change / logout-all / ban bump does not revoke an existing admin
 * socket credential, so a stolen pre-bump token kept receiving live admin
 * broadcasts (and could reconnect) after revocation.
 */

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-automated-testing-32chars';

const ADMIN = '507f1f77bcf86cd799439011';

const mockUser = { _id: ADMIN, platformRole: 'admin', tokenVersion: 1, isBanned: false, email: 'a@x.dev', fullName: 'Admin' };

jest.mock('../models/User', () => ({
    findById: jest.fn(),
}));

const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { authenticateAdminSocketToken } = require('../utils/adminRealtime');

const sign = (payload) => jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: '1h' });
const socketWith = (token) => ({ handshake: { auth: { token }, headers: {} } });

describe('authenticateAdminSocketToken', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        User.findById.mockImplementation(() => ({
            select: () => ({ lean: async () => mockUser }),
        }));
    });

    test('accepts a current-version admin credential', async () => {
        const out = await authenticateAdminSocketToken(socketWith(sign({ userId: ADMIN, tokenVersion: 1, scope: 'admin' })));
        expect(out.userId).toBe(ADMIN);
        expect(out.admin.role).toBe('admin');
    });

    test('rejects a stale tokenVersion (revoked session)', async () => {
        await expect(
            authenticateAdminSocketToken(socketWith(sign({ userId: ADMIN, tokenVersion: 0, scope: 'admin' })))
        ).rejects.toThrow(/revoked|invalid/i);
    });

    test('rejects non-admins and banned accounts', async () => {
        User.findById.mockImplementation(() => ({
            select: () => ({ lean: async () => ({ ...mockUser, platformRole: undefined }) }),
        }));
        await expect(
            authenticateAdminSocketToken(socketWith(sign({ userId: ADMIN, tokenVersion: 1 })))
        ).rejects.toThrow(/admin privileges/i);

        User.findById.mockImplementation(() => ({
            select: () => ({ lean: async () => ({ ...mockUser, isBanned: true }) }),
        }));
        await expect(
            authenticateAdminSocketToken(socketWith(sign({ userId: ADMIN, tokenVersion: 1 })))
        ).rejects.toThrow(/inactive/i);
    });
});
