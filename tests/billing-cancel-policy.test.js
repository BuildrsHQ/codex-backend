const { PaystackAdapter } = require('../server/services/billing/adapters/paystack');
const { FlutterwaveAdapter } = require('../server/services/billing/adapters/flutterwave');

describe('Paystack and Flutterwave cancellation policy', () => {
  test('PaystackAdapter.cancelSubscription returns cancelled without external call', async () => {
    const result = await new PaystackAdapter().cancelSubscription({ subscriptionId: 'sub_ps_1' });
    expect(result).toMatchObject({ provider: 'paystack', status: 'cancelled', providerRevoked: false });
    expect(result.note).toMatch(/dashboard/i);
  });

  test('FlutterwaveAdapter.cancelSubscription returns cancelled without external call', async () => {
    const result = await new FlutterwaveAdapter().cancelSubscription({ subscriptionId: 'sub_flw_1' });
    expect(result).toMatchObject({ provider: 'flutterwave', status: 'cancelled', providerRevoked: false });
    expect(result.note).toMatch(/dashboard/i);
  });
});
