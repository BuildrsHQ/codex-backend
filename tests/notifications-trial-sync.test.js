/**
 * The notification route must never turn a failed trial sync into a 500 or an
 * unhandled rejection. `runTrialSync` catches and logs; this test fails if the
 * catch is removed (the promise would reject).
 */

const syncMock = jest.fn();

jest.doMock('../utils/trialNotification', () => ({
    syncTrialNotification: (...args) => syncMock(...args),
}));

const { runTrialSync } = require('../routes/notifications');

beforeEach(() => {
    syncMock.mockReset();
});

test('a rejected trial sync is caught and logged', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    syncMock.mockRejectedValueOnce(new Error('mongo down'));

    await expect(runTrialSync('user-1')).resolves.toBeUndefined();

    expect(errorSpy).toHaveBeenCalledWith('[notifications] trial sync failed:', 'mongo down');
    errorSpy.mockRestore();
});

test('a synchronous throw is caught and logged', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    syncMock.mockImplementationOnce(() => { throw new Error('sync boom'); });

    await expect(runTrialSync('user-1')).resolves.toBeUndefined();

    expect(errorSpy).toHaveBeenCalledWith('[notifications] trial sync failed:', 'sync boom');
    errorSpy.mockRestore();
});
