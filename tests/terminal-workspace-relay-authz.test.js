/**
 * Security regression — cross-tenant terminal `workspace:change` relay.
 *
 * The `workspace:change` socket event trusted the client's workspaceId and
 * applied file deltas to every PTY terminal with that workspace, without
 * checking that the socket user belongs to it. Knowing another tenant's
 * workspace id was enough to overwrite/delete files in their live terminal
 * (the fs watcher then persists them). `relayWorkspaceChange` now authorizes
 * and canonicalizes the workspace before relaying.
 */

jest.mock('../utils/workspaceAuth', () => ({
    assertWorkspaceAccess: jest.fn(),
}));

const { assertWorkspaceAccess } = require('../utils/workspaceAuth');
const terminalService = require('../utils/terminalService');

const ATTACKER = '507f1f77bcf86cd799439011';
const VICTIM_WS = '507f1f77bcf86cd799439012';
const OTHER_WS = '507f1f77bcf86cd799439013';

describe('terminal relayWorkspaceChange', () => {
    let applied;

    beforeEach(() => {
        applied = [];
        terminalService.terminals = new Map([
            ['s-victim', { type: 'pty', workspaceId: VICTIM_WS }],
            ['s-other', { type: 'pty', workspaceId: OTHER_WS }],
            ['s-sim', { type: 'simulated', workspaceId: VICTIM_WS }],
        ]);
        terminalService.applyPtyDelta = jest.fn(async (sessionId, event, data) => {
            applied.push({ sessionId, event, data });
        });
        assertWorkspaceAccess.mockReset();
    });

    test('denies a foreign workspace and touches no terminal', async () => {
        assertWorkspaceAccess.mockResolvedValue({ ok: false, reason: 'Workspace not found or access denied' });

        const result = await terminalService.relayWorkspaceChange(ATTACKER, {
            workspaceId: VICTIM_WS,
            event: 'file:deleted',
            data: { path: '/src/index.js' },
        });

        expect(result.ok).toBe(false);
        expect(applied).toEqual([]);
    });

    test('relays only to PTY terminals in the authorized workspace', async () => {
        assertWorkspaceAccess.mockResolvedValue({ ok: true, workspaceId: VICTIM_WS });

        const result = await terminalService.relayWorkspaceChange(ATTACKER, {
            workspaceId: VICTIM_WS,
            event: 'file:updated',
            data: { file: { _id: 'f1', name: 'x.js', path: '/' } },
        });

        expect(result.ok).toBe(true);
        expect(result.applied).toBe(1);
        expect(applied.map((entry) => entry.sessionId)).toEqual(['s-victim']);
    });

    test('uses the canonical workspace id the server resolved', async () => {
        // Caller passes a user-id alias; the resolver maps it to a company id.
        assertWorkspaceAccess.mockResolvedValue({ ok: true, workspaceId: VICTIM_WS });

        const result = await terminalService.relayWorkspaceChange(ATTACKER, {
            workspaceId: ATTACKER,
            event: 'folder:changed',
            data: {},
        });

        expect(result.ok).toBe(true);
        expect(applied.map((entry) => entry.sessionId)).toEqual(['s-victim']);
    });
});
