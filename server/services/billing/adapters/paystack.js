const crypto = require('crypto');
const { PaymentAdapter } = require('../adapter');

/**
 * Paystack adapter (African markets: NGN/GHS/KES/ZAR).
 * Docs: https://paystack.com/docs/payments/webhooks
 */
class PaystackAdapter extends PaymentAdapter {
  get name() {
    return 'paystack';
  }

  _secret() {
    const s = process.env.PAYSTACK_SECRET_KEY;
    if (!s) throw new Error('Paystack not configured');
    return s;
  }

  async createCheckout({ userId, email, plan = 'pro', interval = 'monthly', amount, currency = 'NGN', callbackUrl, planCode = null }) {
    const axios = require('axios');
    const res = await axios.post(
      'https://api.paystack.co/transaction/initialize',
      {
        email,
        amount: Math.round(Number(amount) * 100), // kobo
        currency,
        callback_url: callbackUrl,
        ...(planCode ? { plan: planCode } : {}),
        metadata: { userId: String(userId), plan, interval },
      },
      { headers: { Authorization: `Bearer ${this._secret()}` }, timeout: 15000 }
    );
    const data = res.data?.data || {};
    return { provider: 'paystack', sessionId: data.reference, url: data.authorization_url };
  }

  async verifyWebhook({ rawBody, signature }) {
    const secret = this._secret();
    const hash = crypto.createHmac('sha512', secret).update(rawBody).digest('hex');
    // Constant-time compare: `!==` leaks how much of the signature matched.
    const a = Buffer.from(hash, 'utf8');
    const b = Buffer.from(String(signature || ''), 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new Error('Invalid Paystack signature');
    const event = JSON.parse(rawBody.toString());
    const d = event.data || {};
    // Money-back-out events deactivate via the dunning state (recoverable;
    // exact policy wording is a team decision — see 3.2).
    const refunded = event.event === 'refund.processed' || event.event === 'refund.failed';
    const disputed = event.event === 'charge.dispute.create' || event.event === 'charge.dispute.reminder';
    const amountMinor = d.amount == null ? null : Math.round(Number(d.amount));
    const auth = d.authorization || {};
    const isSubscriptionCreate = event.event === 'subscription.create';
    return {
      eventId: `paystack:${event.id || d.reference}`,
      type: event.event,
      userId: d.metadata?.userId || null,
      plan: d.metadata?.plan || null,
      interval: d.metadata?.interval || null,
      status: isSubscriptionCreate ? null : (event.event === 'charge.success' ? 'active' : (refunded || disputed ? 'past_due' : null)),
      customerId: d.customer?.customer_code || d.customer?.email || null,
      subscriptionId: isSubscriptionCreate ? (d.subscription_code || null) : (d.reference || null),
      authorizationCode: auth.authorization_code || null,
      authorizationReusable: auth.reusable === true,
      emailToken: isSubscriptionCreate ? (d.email_token || null) : null,
      currency: d.currency ? String(d.currency).toUpperCase() : null,
      amountMinor: Number.isFinite(amountMinor) ? amountMinor : null,
      amount: Number.isFinite(amountMinor) ? amountMinor / 100 : null,
      // Payment-ledger facts (utils/paymentLedger). Not read by entitlements.
      ledger: {
        objectId: d.id != null ? String(d.id) : null,
        chargeId: d.transaction_reference || d.transaction?.reference || d.reference || null,
        grossMinor: Number.isFinite(amountMinor) ? amountMinor : null,
        paymentMethod: d.channel || d.authorization?.channel || '',
        customerEmail: d.customer?.email || null,
        customerName: [d.customer?.first_name, d.customer?.last_name].filter(Boolean).join(' ') || null,
        failureReason: d.gateway_response && event.event !== 'charge.success' ? String(d.gateway_response) : '',
      },
    };
  }

  async cancelSubscription({ subscriptionId, emailToken } = {}) {
    // Honest: only claim provider revocation when the provider actually did it.
    if (!subscriptionId || !emailToken) {
      return {
        provider: 'paystack',
        status: 'cancelled',
        providerRevoked: false,
        note: 'Paystack subscription code/email token unavailable; cancel in the Paystack dashboard.',
      };
    }
    const axios = require('axios');
    const res = await axios.post(
      'https://api.paystack.co/subscription/disable',
      { code: subscriptionId, token: emailToken },
      { headers: { Authorization: `Bearer ${this._secret()}` }, timeout: 15000 }
    );
    if (res.data && res.data.status === true) {
      return { provider: 'paystack', status: 'cancelled', providerRevoked: true };
    }
    throw new Error((res.data && res.data.message) || 'Paystack subscription disable failed');
  }

  async getCustomerPortal() {
    return { provider: 'paystack', url: null, note: 'Paystack has no hosted portal; manage in dashboard.' };
  }
}

module.exports = { PaystackAdapter };
