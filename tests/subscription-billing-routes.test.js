/**
 * Billing transition route tests: cancel, resume, change-plan.
 *
 * The behaviour locked in here is the whole point of the rebuild:
 *   - cancelling a PAID plan keeps entitlements until the period ends;
 *   - cancelling a TRIAL ends it immediately (nothing was paid for);
 *   - downgrades are scheduled for period end, never applied early;
 *   - upgrades are refused here and redirected to checkout, so this endpoint
 *     can never be used to grant a paid tier without payment.
 */

const express = require('express');
const request = require('supertest');

const USER = '507f1f77bcf86cd799439011';
const DAY = 24 * 60 * 60 * 1000;

jest.doMock('../middleware/auth', () => ({
    authenticateToken: (req, res, next) => {
        req.userId = req.headers['x-user-id'] || USER;
        req.user = { _id: req.userId, fullName: 'Ada' };
        next();
    },
}));

jest.mock('../server/models/EntitlementModel', () => ({
    findOne: jest.fn(async () => ({ credits: 5, aiMessagesUsedToday: 1 })),
}));
jest.mock('../models/User', () => ({ findOne: jest.fn() }));
jest.mock('../middleware/trial', () => ({
    getOrCreateSubscription: jest.fn(async () => store.doc),
}));

const Subscription = require('../models/Subscription');
const subscriptionRoutes = require('../routes/subscription');
const { getOrCreateSubscription } = require('../middleware/trial');

const app = express();
app.use(express.json());
app.use('/api/subscription', subscriptionRoutes);

// `store.doc` stands in for the document in the database. It is a real model
// instance so `upgradeTo()` — the method under test — behaves for real; only
// the database round trip is stubbed.
const store = { doc: null };

let saveSpy;
beforeAll(() => {
    saveSpy = jest.spyOn(Subscription.prototype, 'save').mockImplementation(async function save() {
        return this;
    });
});
afterAll(() => saveSpy.mockRestore());

function seed(overrides) {
    store.doc = new Subscription({
        userId: USER,
        tier: 'developer',
        status: 'active',
        ...overrides,
    });
    return store.doc;
}

const post = (path, body) =>
    request(app).post(`/api/subscription${path}`).set('x-user-id', USER).send(body || {});

let findOneSpy;
beforeEach(() => {
    jest.clearAllMocks();
    store.doc = null;
    findOneSpy = jest
        .spyOn(Subscription, 'findOne')
        .mockImplementation(async () => store.doc);
    getOrCreateSubscription.mockImplementation(async () => store.doc);
});

describe('POST /tier-checkout', () => {
    test('returns 410 for the retired multi-rail entitlement checkout', async () => {
        const res = await post('/tier-checkout', { tier: 'pro' });
        expect(res.status).toBe(410);
        expect(res.body.success).toBe(false);
        expect(res.body.message).toMatch(/retired/i);
    });
});

describe('GET /current', () => {
    test('returns a derived state alongside the legacy fields', async () => {
        seed({ tier: 'pro', status: 'active', endDate: new Date(Date.now() + 20 * DAY) });
        const res = await request(app).get('/api/subscription/current').set('x-user-id', USER);
        expect(res.status).toBe(200);
        expect(res.body.state).toBeDefined();
        expect(res.body.state.phase).toBe('active');
        expect(res.body.state.tier).toBe('pro');
        // Legacy shape preserved for the auth store and other consumers.
        expect(res.body.subscription.tier).toBe('pro');
        expect(res.body.subscription.status).toBe('active');
        expect(res.body.subscription.usage.computeHours).toMatchObject({
            overageEnabled: false,
            overageCapMinor: 5000,
        });
    });

    test('exposes a live trial as phase=trial (never "free")', async () => {
        seed({ tier: 'pro', status: 'trial', trialEndsAt: new Date(Date.now() + 5 * DAY) });
        const res = await request(app).get('/api/subscription/current').set('x-user-id', USER);
        expect(res.body.state.phase).toBe('trial');
        expect(res.body.state.isTrialing).toBe(true);
        expect(res.body.state.trialDaysLeft).toBe(5);
        expect(res.body.state.canCancel).toBe(true);
    });

    test('applies a due scheduled change on read', async () => {
        const doc = seed({
            tier: 'pro',
            status: 'active',
            cancelAtPeriodEnd: true,
            changeEffectiveAt: new Date(Date.now() - DAY),
        });
        const res = await request(app).get('/api/subscription/current').set('x-user-id', USER);
        expect(res.body.state.phase).not.toBe('canceling');
        expect(res.body.state.tier).toBe('developer');
        expect(doc.tier).toBe('developer');
    });
});

describe('GET /entitlement', () => {
  test('returns credit pool and compute usage without erroring', async () => {
    seed({ tier: 'pro', status: 'active' });
    store.doc.creditPool.usedThisMonth = 5;
    store.doc.cloudComputeHours.usedThisMonth = 2;

    const res = await request(app).get('/api/subscription/entitlement').set('x-user-id', USER);

    expect(res.status).toBe(200);
    expect(res.body.tier).toBe('pro');
    expect(res.body.creditPool).toMatchObject({ tier: 'pro', limit: 20, used: 5, remaining: 15 });
    expect(res.body.compute).toMatchObject({ limit: 10, used: 2, remaining: 8 });
    expect(res.body.maxConcurrentJobs).toBe(1);
    expect(res.body.specEngineLevel).toBe('full_sdd');
    expect(res.body.webrtcEnabled).toBe(true);
  });

  test('reports unlimited credits/compute as null for enterprise', async () => {
    seed({ tier: 'enterprise', status: 'active' });
    const res = await request(app).get('/api/subscription/entitlement').set('x-user-id', USER);
    expect(res.status).toBe(200);
    expect(res.body.creditPool.remaining).toBeNull();
    expect(res.body.compute.remaining).toBeNull();
  });

  test('404s when there is no subscription', async () => {
    const res = await request(app).get('/api/subscription/entitlement').set('x-user-id', USER);
    expect(res.status).toBe(404);
  });
});

describe('POST /overage', () => {
    test('requires a boolean preference', async () => {
        seed({ tier: 'pro', status: 'active' });
        const res = await post('/overage', { enabled: 'yes' });
        expect(res.status).toBe(400);
    });

    test('enables overage with the default cap', async () => {
        const doc = seed({ tier: 'pro', status: 'active' });
        const res = await post('/overage', { enabled: true });
        expect(res.status).toBe(200);
        expect(doc.cloudComputeHours.overageEnabled).toBe(true);
        expect(doc.cloudComputeHours.overageCapMinor).toBe(5000);
        expect(res.body.compute).toMatchObject({ overageEnabled: true, overageCapMinor: 5000 });
    });

    test('disables overage without clearing recorded usage', async () => {
        const doc = seed({ tier: 'pro', status: 'active' });
        doc.cloudComputeHours.overageEnabled = true;
        doc.cloudComputeHours.overageHoursThisMonth = 2;
        doc.cloudComputeHours.overageAmountMinor = 200;

        const res = await post('/overage', { enabled: false });

        expect(res.status).toBe(200);
        expect(doc.cloudComputeHours.overageEnabled).toBe(false);
        expect(doc.cloudComputeHours.overageHoursThisMonth).toBe(2);
        expect(doc.cloudComputeHours.overageAmountMinor).toBe(200);
    });

    test('rejects tiers without a compute allowance', async () => {
        seed({ tier: 'developer', status: 'active' });
        const res = await post('/overage', { enabled: true });
        expect(res.status).toBe(400);
        expect(res.body.code).toBe('NO_COMPUTE_ALLOWANCE');
    });

    test('rejects unlimited enterprise compute', async () => {
        seed({ tier: 'enterprise', status: 'active' });
        const res = await post('/overage', { enabled: true });
        expect(res.status).toBe(400);
        expect(res.body.code).toBe('UNLIMITED_COMPUTE');
    });
});

describe('POST /cancel', () => {
  test('schedules a paid cancellation instead of revoking access', async () => {
    const endDate = new Date(Date.now() + 20 * DAY);
    seed({ tier: 'pro', status: 'active', endDate });

    const res = await post('/cancel');

        expect(res.status).toBe(200);
        expect(res.body.state.phase).toBe('canceling');
        expect(res.body.state.hasPendingChange).toBe(true);
        // The user keeps what they paid for.
        expect(res.body.state.tier).toBe('pro');
        expect(res.body.state.hasEntitlement).toBe(true);
        expect(store.doc.cancelAtPeriodEnd).toBe(true);
        expect(store.doc.changeEffectiveAt).toEqual(endDate);
    });

    test('records cancelledAt, which the model previously dropped', async () => {
        seed({ tier: 'pro', status: 'active', endDate: new Date(Date.now() + 20 * DAY) });
        await post('/cancel');
        expect(store.doc.cancelledAt).toBeInstanceOf(Date);
    });

    test('ends a trial immediately, because nothing was paid', async () => {
        seed({ tier: 'pro', status: 'trial', trialEndsAt: new Date(Date.now() + 8 * DAY) });
        const res = await post('/cancel');
        expect(res.status).toBe(200);
        expect(res.body.state.cancelIsImmediate).toBe(true);
        expect(res.body.state.tier).toBe('developer');
        expect(res.body.state.status).toBe('cancelled');
        expect(store.doc.cancelAtPeriodEnd).toBeFalsy();
    });

    test('mode=immediate revokes a paid plan right away', async () => {
        seed({ tier: 'pro', status: 'active', endDate: new Date(Date.now() + 20 * DAY) });
        const res = await post('/cancel', { mode: 'immediate' });
        expect(res.body.state.tier).toBe('developer');
        expect(res.body.state.hasPendingChange).toBe(false);
    });

    test('cancelling an already-free plan is harmless', async () => {
        seed({ tier: 'developer', status: 'active' });
        const res = await post('/cancel');
        expect(res.status).toBe(200);
        expect(res.body.state.tier).toBe('developer');
    });

    test('404s when there is no subscription', async () => {
        const res = await post('/cancel');
        expect(res.status).toBe(404);
    });
});

describe('POST /resume', () => {
    test('clears a scheduled cancellation and keeps the plan', async () => {
        const endDate = new Date(Date.now() + 20 * DAY);
        seed({ tier: 'pro', status: 'active', endDate, cancelAtPeriodEnd: true, changeEffectiveAt: endDate });

        const res = await post('/resume');

        expect(res.status).toBe(200);
        expect(res.body.state.phase).toBe('active');
        expect(res.body.state.tier).toBe('pro');
        expect(res.body.state.hasPendingChange).toBe(false);
        expect(store.doc.cancelAtPeriodEnd).toBe(false);
    });

    test('clears a scheduled downgrade', async () => {
        seed({
            tier: 'team_premium',
            status: 'active',
            endDate: new Date(Date.now() + 20 * DAY),
            pendingTier: 'pro',
            changeEffectiveAt: new Date(Date.now() + 20 * DAY),
        });
        const res = await post('/resume');
        expect(res.body.state.pendingTier).toBeNull();
        expect(res.body.state.tier).toBe('team_premium');
    });

    test('reactivates a plan that was cancelled but not yet ended', async () => {
        seed({
            tier: 'pro',
            status: 'cancelled',
            endDate: new Date(Date.now() + 10 * DAY),
            cancelAtPeriodEnd: true,
            changeEffectiveAt: new Date(Date.now() + 10 * DAY),
        });
        const res = await post('/resume');
        expect(res.body.state.status).toBe('active');
    });

    test('is a no-op when nothing is scheduled', async () => {
        seed({ tier: 'pro', status: 'active' });
        const res = await post('/resume');
        expect(res.status).toBe(200);
        expect(res.body.state.tier).toBe('pro');
    });
});

describe('POST /upgrade (self-serve grant hole)', () => {
  afterEach(() => {
    delete process.env.BILLING_ADMIN_TOKEN;
  });

  test('refuses to grant a paid tier to a normal user', async () => {
    seed({ tier: 'developer', status: 'active' });
    const res = await post('/upgrade', { tier: 'pro' });
    expect(res.status).toBe(402);
    expect(res.body.requiresCheckout).toBe(true);
    expect(res.body.tier).toBe('pro');
    // The tier must not have been applied.
    expect(store.doc.tier).toBe('developer');
  });

  test('fails closed when no operator token is configured', async () => {
    delete process.env.BILLING_ADMIN_TOKEN;
    seed({ tier: 'developer', status: 'active' });
    const res = await request(app)
      .post('/api/subscription/upgrade')
      .set('x-user-id', USER)
      .set('x-billing-admin-token', 'anything')
      .send({ tier: 'pro' });
    expect(res.status).toBe(402);
    expect(store.doc.tier).toBe('developer');
  });

  test('allows an operator holding the billing token to grant a tier', async () => {
    process.env.BILLING_ADMIN_TOKEN = 'operator-secret';
    seed({ tier: 'developer', status: 'active' });
    const res = await request(app)
      .post('/api/subscription/upgrade')
      .set('x-user-id', USER)
      .set('x-billing-admin-token', 'operator-secret')
      .send({ tier: 'pro' });
    expect(res.status).toBe(200);
    expect(store.doc.tier).toBe('pro');
  });

  test('rejects an invalid tier before the operator check', async () => {
    seed({ tier: 'developer', status: 'active' });
    const res = await post('/upgrade', { tier: 'not-a-tier' });
    expect(res.status).toBe(400);
  });
});

describe('POST /change-plan', () => {
  test('schedules a downgrade for the end of the paid period', async () => {
        const endDate = new Date(Date.now() + 20 * DAY);
        seed({ tier: 'team_premium', status: 'active', endDate });

        const res = await post('/change-plan', { tier: 'pro' });

        expect(res.status).toBe(200);
        expect(res.body.state.phase).toBe('changing');
        expect(res.body.state.pendingTier).toBe('pro');
        // Not applied early — the user keeps Team Premium until they paid period ends.
        expect(res.body.state.tier).toBe('team_premium');
        expect(store.doc.pendingTier).toBe('pro');
        expect(store.doc.changeEffectiveAt).toEqual(endDate);
    });

    test('moving to the free plan is a downgrade and is scheduled', async () => {
        seed({ tier: 'pro', status: 'active', endDate: new Date(Date.now() + 20 * DAY) });
        const res = await post('/change-plan', { tier: 'developer' });
        expect(res.status).toBe(200);
        expect(res.body.state.pendingTier).toBe('developer');
        expect(res.body.state.tier).toBe('pro');
    });

    test('applies instantly for a trialing user, who has paid nothing', async () => {
        seed({ tier: 'pro', status: 'trial', trialEndsAt: new Date(Date.now() + 6 * DAY) });
        const res = await post('/change-plan', { tier: 'developer' });
        expect(res.status).toBe(200);
        expect(res.body.state.tier).toBe('developer');
        expect(res.body.state.hasPendingChange).toBe(false);
    });

    test('honours timing=now for a paid plan', async () => {
        seed({ tier: 'team_premium', status: 'active', endDate: new Date(Date.now() + 20 * DAY) });
        const res = await post('/change-plan', { tier: 'pro', timing: 'now' });
        expect(res.body.state.tier).toBe('pro');
        expect(res.body.state.hasPendingChange).toBe(false);
    });

    // Critical: this endpoint must never grant a paid tier without payment.
    test('refuses upgrades and sends them to checkout', async () => {
        seed({ tier: 'pro', status: 'active', endDate: new Date(Date.now() + 20 * DAY) });
        const res = await post('/change-plan', { tier: 'pro_plus' });
        expect(res.status).toBe(400);
        expect(res.body.requiresCheckout).toBe(true);
        expect(res.body.tier).toBe('pro_plus');
        expect(store.doc.tier).toBe('pro');
    });

    test('refuses enterprise, which is handled by sales', async () => {
        seed({ tier: 'pro', status: 'active', endDate: new Date(Date.now() + 20 * DAY) });
        const res = await post('/change-plan', { tier: 'enterprise' });
        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/sales/i);
    });

    test('rejects a no-op change', async () => {
        seed({ tier: 'pro', status: 'active', endDate: new Date(Date.now() + 20 * DAY) });
        const res = await post('/change-plan', { tier: 'pro' });
        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/already/i);
    });

    test('scheduling a replacement plan supersedes a pending cancellation', async () => {
        const endDate = new Date(Date.now() + 20 * DAY);
        seed({ tier: 'pro', status: 'active', endDate, cancelAtPeriodEnd: true, changeEffectiveAt: endDate });
        const res = await post('/change-plan', { tier: 'developer' });
        expect(res.status).toBe(200);
        expect(store.doc.cancelAtPeriodEnd).toBe(false);
        expect(res.body.state.phase).toBe('changing');
    });
});

describe('GET /invoices', () => {
    test('returns historical Payment ledger rows scoped to req.userId', async () => {
        const Payment = require('../models/Payment');
        const rows = [
            { invoiceNumber: 'INV-10002', reference: 'TXN-10002', amountMinor: 2150000, currency: 'NGN', status: 'successful' },
            { invoiceNumber: 'INV-10001', reference: 'TXN-10001', amountMinor: 10000, currency: 'NGN', status: 'successful' },
        ];
        const queryChain = {
            select: jest.fn().mockReturnThis(),
            sort: jest.fn().mockReturnThis(),
            limit: jest.fn().mockReturnThis(),
            lean: jest.fn().mockResolvedValue(rows),
        };
        const findSpy = jest.spyOn(Payment, 'find').mockReturnValue(queryChain);

        const res = await request(app).get('/api/subscription/invoices').set('x-user-id', USER);

        expect(res.status).toBe(200);
        expect(findSpy).toHaveBeenCalledWith({ userId: USER });
        expect(queryChain.sort).toHaveBeenCalledWith({ createdAt: -1 });
        expect(queryChain.limit).toHaveBeenCalledWith(25);
        expect(res.body.invoices).toEqual(rows);
    });
});
