/**
 * Phase 3 — Billing endpoints (multi-rail).
 * POST /api/v1/billing/checkout
 * POST /api/v1/billing/webhook/:provider   (raw body, signature-verified)
 * GET  /api/v1/billing/entitlement          (app reads entitlements ONLY)
 * POST /api/v1/billing/cancel
 */
const express = require('express');
const mongoose = require('mongoose');
const { authenticateToken } = require('../../middleware/auth');
const { routeProvider, getAdapter } = require('../services/billing/paymentRouter');
const entitlementService = require('../services/billing/entitlementService');
const { nearestEdge } = require('../services/billing/edgeRouter');
const { resolvePrice } = require('../../config/regionalPricing');
const paymentLedger = require('../../utils/paymentLedger');

const router = express.Router();

// Server-side pricing (decisions 3.5/3.6): amounts and currencies come from
// docs/regionalPricing.json via resolvePrice — client-supplied `amount` is
// NEVER trusted (pay-$0.01-for-pro), redirect URLs are fixed (client URLs are
// open redirect), and team tiers bill in standard USD.
const MONTHLY_USD = { pro: 20, pro_plus: 60, team_standard: 40, team_premium: 120 };

router.get('/providers', (_req, res) => {
  const { loadTable } = require('../../config/regionalPricing');
  let table = null;
  try {
    table = loadTable();
  } catch {
    table = null;
  }
  const providers = [
    {
      id: 'paystack',
      name: 'Paystack',
      configured: Boolean(process.env.PAYSTACK_SECRET_KEY),
      currency: 'NGN',
      description: 'Card, bank transfer, mobile money (NGN)',
    },
    {
      id: 'flutterwave',
      name: 'Flutterwave',
      configured: Boolean(process.env.FLUTTERWAVE_SECRET_KEY),
      currency: 'USD',
      description: 'International cards, bank, USSD, mobile money (USD)',
    },
  ];
  res.json({
    success: true,
    providers,
    available: providers.filter((p) => p.configured).map((p) => p.id),
    regionalPricing: table
      ? {
          annualMultiple: table.annual_multiple || 10,
          tiers: table.pricing_tiers || {},
        }
      : null,
  });
});

// Checkout needs auth; webhook must NOT (providers call it without a JWT).
router.post('/checkout', authenticateToken, async (req, res) => {
  try {
    const { plan = 'pro', interval = 'monthly', country, currency, provider: hint, email: bodyEmail, lat, lng } = req.body || {};
    if (hint && !['paystack', 'flutterwave', 'flutterwave_global'].includes(hint)) {
      return res.status(400).json({ success: false, message: 'Unsupported payment provider; use paystack or flutterwave' });
    }
    // Email is required by the providers. Prefer the request, then the
    // authenticated user's account email — never fail just because a client
    // omitted it.
    let email = bodyEmail || req.user?.email || null;
    if (!email && req.userId && mongoose.connection.readyState === 1) {
      try {
        const User = require('../../models/User');
        const account = await User.findById(req.userId).select('email').lean();
        email = account?.email || null;
      } catch { /* fall through */ }
    }
    const provider = hint || routeProvider({ country, currency });
    const adapter = getAdapter(provider);
    const FRONTEND = process.env.FRONTEND_URL || 'http://localhost:5500';
    const priced = resolvePrice(plan, currency);
    if (interval !== 'monthly' && interval !== 'yearly') {
      return res.status(400).json({ success: false, message: 'Unknown billing interval' });
    }
    let amount = priced.amount != null ? priced.amount : MONTHLY_USD[plan];
    if (!amount) {
      return res.status(400).json({ success: false, message: 'Unknown plan (enterprise is custom pricing)' });
    }
    if (interval === 'yearly') {
      const { loadTable } = require('../../config/regionalPricing');
      amount = amount * (loadTable().annual_multiple || 10);
    }
    const params = {
      userId: req.userId,
      email,
      plan,
      interval,
      amount,
      currency: priced.currency,
      successUrl: `${FRONTEND}/payment-success?provider=${provider}`,
      cancelUrl: `${FRONTEND}/pricing`,
      callbackUrl: `${FRONTEND}/payment-success?provider=${provider}`,
      redirectUrl: `${FRONTEND}/payment-success?provider=${provider}`,
    };
    const result = await adapter.createCheckout(params);
    res.json({ success: true, data: { provider, ...result, edge: nearestEdge({ country, currency, lat, lng }) } });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// NOTE: req.rawBody is captured by the express.json verify hook in server.js
// for this path, so signature verification sees the exact provider bytes.
router.post('/webhook/:provider', async (req, res) => {
  try {
    const provider = req.params.provider;
    const adapter = getAdapter(provider);
    const rawBody = req.rawBody || Buffer.from(JSON.stringify(req.body || {}));
    const signature =
      req.headers['x-paystack-signature'] || req.headers['verif-hash'] || req.headers['flw-signature'];
    const normalized = await adapter.verifyWebhook({ rawBody, signature, headers: req.headers });
    normalized.provider = provider;
    // Ledger first: a verified charge is money received even if the
    // entitlement step later rejects it (e.g. amount mismatch). Never fatal.
    try {
      await paymentLedger.recordFromWebhook(normalized);
    } catch (ledgerError) {
      console.error('[billing] ledger write failed:', ledgerError.message);
    }
    const outcome = await entitlementService.applyWebhookEvent(normalized);
    if (!outcome.applied) {
      // Idempotent replay or unmapped type: answer 200 with current state.
      // Providers retry non-2xx, so neither 409 nor a fake success is right.
      return res.json({
        success: true,
        data: {
          eventId: normalized.eventId,
          status: outcome.entitlement?.status,
          plan: outcome.entitlement?.plan,
          applied: false,
          reason: outcome.reason,
        },
      });
    }
    const { entitlement } = outcome;
    res.json({ success: true, data: { eventId: normalized.eventId, status: entitlement.status, plan: entitlement.plan } });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

router.get('/entitlement', authenticateToken, async (req, res) => {
  try {
    const e = await entitlementService.getEntitlement(req.userId);
    res.json({
      success: true,
      data: {
        plan: e.plan,
        status: e.status,
        provider: e.provider,
        currency: e.currency,
        currentPeriodEnd: e.currentPeriodEnd,
        cancelAtPeriodEnd: e.cancelAtPeriodEnd,
        active: e.isActive(),
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.post('/cancel', authenticateToken, async (req, res) => {
  try {
    const e = await entitlementService.getEntitlement(req.userId);
    // User-initiated cancellation is always period-end. Immediate revocation
    // is reserved for abuse/refund handling and must not be selectable here.
    let providerRevoked = false;
    let providerNote = null;
    if (e.provider && e.providerSubscriptionId) {
      try {
        const adapter = getAdapter(e.provider);
        const result = await adapter.cancelSubscription({
          subscriptionId: e.providerSubscriptionId,
          customerId: e.providerCustomerId,
          emailToken: e.providerEmailToken,
          atPeriodEnd: true,
        });
        providerRevoked = result?.providerRevoked === true;
        providerNote = result?.note || null;
        if (!providerRevoked) {
          console.warn(`[billing] local cancel only; provider ${e.provider} not revoked: ${providerNote || 'unsupported'}`);
        }
      } catch (err) {
        // Provider cancel failure must not block local entitlement update.
        providerNote = err.message;
        console.error('provider cancel failed:', err.message);
      }
    }
    const updated = await entitlementService.markCancelled(req.userId, { atPeriodEnd: true });

    // Cancellation must stop every future charge, including any already-scheduled
    // recurring row created by the recurring plumbing.
    let pendingChargesCancelled = 0;
    try {
      const BillingSchedule = require('../../models/BillingSchedule');
      const result = await BillingSchedule.updateMany(
        { userId: req.userId, status: 'pending' },
        { $set: { status: 'cancelled', cancelledAt: new Date() } }
      );
      pendingChargesCancelled = result.modifiedCount || 0;
    } catch (err) {
      console.error('cancel pending charges failed:', err.message);
    }

    res.json({
      success: true,
      data: {
        status: updated.status,
        cancelAtPeriodEnd: updated.cancelAtPeriodEnd,
        providerRevoked,
        providerNote,
        pendingChargesCancelled,
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
