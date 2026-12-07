'use strict';

jest.mock('axios');
const axios = require('axios');
const { PaystackAdapter } = require('../server/services/billing/adapters/paystack');
const { FlutterwaveAdapter } = require('../server/services/billing/adapters/flutterwave');

beforeEach(() => {
  axios.mockReset();
  process.env.PAYSTACK_SECRET_KEY = 'sk_test_x';
});
afterEach(() => { delete process.env.PAYSTACK_SECRET_KEY; });

test('paystack cancel is honest when no subscription token is stored', async () => {
  const result = await new PaystackAdapter().cancelSubscription({ subscriptionId: 'SUB_x' });
  expect(result.providerRevoked).toBe(false);
  expect(axios.post).not.toHaveBeenCalled();
});

test('paystack cancel disables at the provider when code + token exist', async () => {
  axios.post.mockResolvedValue({ data: { status: true } });
  const result = await new PaystackAdapter().cancelSubscription({ subscriptionId: 'SUB_x', emailToken: 'tok' });
  expect(result.providerRevoked).toBe(true);
  expect(axios.post).toHaveBeenCalledWith(
    'https://api.paystack.co/subscription/disable',
    { code: 'SUB_x', token: 'tok' },
    expect.any(Object)
  );
});

test('flutterwave cancel does not claim provider revocation', async () => {
  const result = await new FlutterwaveAdapter().cancelSubscription({});
  expect(result.providerRevoked).toBe(false);
  expect(result.note).toMatch(/dashboard/i);
});
