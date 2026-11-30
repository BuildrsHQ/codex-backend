jest.mock('../models/BillingSchedule', () => ({ find: jest.fn() }));
jest.mock('../config/paystack', () => ({
    transaction: { verify: jest.fn(), charge: jest.fn() }
}));
jest.mock('../config/flutterwave', () => ({
    Transaction: { verify: jest.fn() },
    Tokenized: { charge: jest.fn() }
}));

const BillingSchedule = require('../models/BillingSchedule');
const BillingScheduler = require('../utils/billingScheduler');
const paystack = require('../config/paystack');
const flutterwave = require('../config/flutterwave');

function makeRow(overrides = {}) {
    return {
        _id: 'sched-1',
        chargeType: 'first_charge',
        status: 'processing',
        save: jest.fn(async () => {}),
        ...overrides
    };
}

let limitMock;

beforeEach(() => {
    jest.clearAllMocks();
    limitMock = jest.fn().mockResolvedValue([]);
    BillingSchedule.find.mockReturnValue({ limit: limitMock });
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
    jest.restoreAllMocks();
});

describe('reapStuckCharges scan', () => {
    test('only picks up processing rows older than the stuck threshold', async () => {
        const before = Date.now();
        await BillingScheduler.reapStuckCharges();

        const filter = BillingSchedule.find.mock.calls[0][0];
        expect(filter.status).toBe('processing');
        const cutoff = filter.lastAttempt.$lt.getTime();
        const thirtyMinutes = 30 * 60 * 1000;
        expect(cutoff).toBeGreaterThanOrEqual(before - thirtyMinutes - 5000);
        expect(cutoff).toBeLessThanOrEqual(Date.now() - thirtyMinutes + 5000);
        expect(limitMock).toHaveBeenCalledWith(100);
    });

    test('hands nothing to reconcile when no rows are stuck', async () => {
        const summary = await BillingScheduler.reapStuckCharges();

        expect(summary).toEqual({ scanned: 0, completed: 0, failed: 0, pending: 0 });
        expect(paystack.transaction.verify).not.toHaveBeenCalled();
        expect(flutterwave.Transaction.verify).not.toHaveBeenCalled();
    });

    test('fails a stuck Flutterwave row without a transaction id instead of retrying blindly', async () => {
        const row = makeRow({ provider: 'flutterwave' });
        limitMock.mockResolvedValue([row]);

        const summary = await BillingScheduler.reapStuckCharges();

        expect(row.status).toBe('failed');
        expect(summary.failed).toBe(1);
    });
});
