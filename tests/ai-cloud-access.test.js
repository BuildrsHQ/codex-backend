/**
 * Cloud AI access: who may use cloud models, and that every model the picker
 * offers is accepted by the router (the bug that surfaced as "not available").
 */
jest.mock('../models/Subscription', () => ({ findOne: jest.fn() }));

const Subscription = require('../models/Subscription');
const { userCanUseCloud } = require('../utils/aiAccess');

const DAY = 24 * 60 * 60 * 1000;

function subscriptionFor(doc) {
  return { select: () => ({ lean: async () => doc }) };
}

beforeEach(() => jest.clearAllMocks());

describe('userCanUseCloud', () => {
  test('a live Pro trial may use cloud models', async () => {
    Subscription.findOne.mockReturnValue(subscriptionFor({
      tier: 'pro', status: 'trial', trialEndsAt: new Date(Date.now() + 10 * DAY),
    }));
    await expect(userCanUseCloud('u1')).resolves.toBe(true);
  });

  test('an elapsed trial is Free again', async () => {
    Subscription.findOne.mockReturnValue(subscriptionFor({
      tier: 'pro', status: 'trial', trialEndsAt: new Date(Date.now() - DAY),
    }));
    await expect(userCanUseCloud('u1')).resolves.toBe(false);
  });

  test.each(['pro', 'pro_plus', 'team_standard', 'team_premium', 'enterprise'])('paid tier %s may use cloud models', async (tier) => {
    Subscription.findOne.mockReturnValue(subscriptionFor({ tier, status: 'active' }));
    await expect(userCanUseCloud('u1')).resolves.toBe(true);
  });

  test('the Developer (free) tier may not use cloud models', async () => {
    Subscription.findOne.mockReturnValue(subscriptionFor({ tier: 'developer', status: 'active' }));
    await expect(userCanUseCloud('u1')).resolves.toBe(false);
  });

  test('an expired subscription is not paid even if the tier name says Pro', async () => {
    Subscription.findOne.mockReturnValue(subscriptionFor({ tier: 'pro', status: 'expired' }));
    await expect(userCanUseCloud('u1')).resolves.toBe(false);
  });

  test('no subscription means Free', async () => {
    Subscription.findOne.mockReturnValue(subscriptionFor(null));
    await expect(userCanUseCloud('u1')).resolves.toBe(false);
  });

  test('the personal subscription decides the plan (workspace subscriptions are ignored)', async () => {
    Subscription.findOne.mockReturnValue(subscriptionFor(null));
    await userCanUseCloud('u1');
    expect(Subscription.findOne).toHaveBeenCalledWith({ userId: 'u1', companyId: { $in: [null] } });
  });
});

describe('cloud model catalog (router)', () => {
  const saved = { ...process.env };

  function loadRouter(env) {
    jest.resetModules();
    process.env = { ...saved, ...env };
    return require('../utils/aiRouterService');
  }

  afterEach(() => { process.env = { ...saved }; });

  test('every model the picker offers validates, under the provider key the picker sends', async () => {
    const router = loadRouter({ OPENROUTER_API_KEY: 'test-openrouter-key', AI_PROVIDER: '' });
    const offered = [...router.cloudModelCatalog()];
    expect(offered.length).toBeGreaterThan(1);

    for (const key of ['openrouter', 'groq', 'gemini', 'mistral']) {
      const { provider } = router.resolveRequestProvider(key);
      for (const model of offered) {
        const normalized = router.normalizeModel(provider, model);
        expect(normalized).toBe(model);
        await expect(router.validateModel(provider, normalized)).resolves.toBe(true);
      }
    }
  });

  test('a Haiku choice under the groq key (the reported case) is accepted', async () => {
    const router = loadRouter({ OPENROUTER_API_KEY: 'test-openrouter-key', AI_PROVIDER: '' });
    const { provider } = router.resolveRequestProvider('groq');
    await expect(router.validateModel(provider, 'anthropic/claude-haiku-5.5')).resolves.toBe(true);
  });

  test('a stale model name still falls back to the provider default instead of failing', async () => {
    const router = loadRouter({ OPENROUTER_API_KEY: 'test-openrouter-key', AI_PROVIDER: '' });
    expect(router.normalizeModel('openrouter', 'retired/model-x')).toBeNull();
    await expect(router.validateModel('openrouter', 'retired/model-x')).resolves.toBe(true);
  });
});
