/**
 * Both trial-sync lookups can fail at once (no DB). Promise.all would leave the
 * second rejection unhandled and abort Node; the implementation uses
 * allSettled. This test fails if that regresses to Promise.all.
 */

jest.doMock('../models/Subscription', () => ({
    findOne: jest.fn(() => ({ lean: async () => { throw new Error('subscriptions down'); } })),
}));
jest.doMock('../models/Notification', () => ({
    // A synchronous throw (as an incomplete test stub would produce) must not
    // orphan the already-created Subscription query.
    findOne: jest.fn(() => { throw new Error('notifications down'); }),
}));
jest.doMock('../utils/realtimeBus', () => ({
    emitNotificationRemoved: jest.fn(),
}));

const { syncTrialNotification } = require('../utils/trialNotification');

test('both lookups failing resolves and produces no unhandled rejection', async () => {
    const unhandled = [];
    const onUnhandled = (reason) => unhandled.push(reason);
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    process.on('unhandledRejection', onUnhandled);
    try {
        await expect(syncTrialNotification('user-1')).resolves.toEqual({
            created: false,
            removed: false,
            notification: null,
        });
        // Let any stray rejection surface before asserting.
        await new Promise((resolve) => setTimeout(resolve, 25));
        expect(unhandled).toHaveLength(0);
    } finally {
        process.off('unhandledRejection', onUnhandled);
        errorSpy.mockRestore();
    }
});
