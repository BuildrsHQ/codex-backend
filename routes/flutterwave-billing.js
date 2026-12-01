const express = require('express');
const { TRIAL_DAYS } = require('../config/trial');
const { sendInternalError } = require('../utils/httpErrors');
const router = express.Router();
const flw = require('../config/flutterwave');
const { authenticateToken } = require('../middleware/auth');
const Subscription = require('../models/Subscription');
const User = require('../models/User');
const FlutterwaveScheduler = require('../utils/flutterwaveScheduler');
const { requireVerifiedWebhook } = require('../utils/webhookSecurity');
const { processWebhookOnce } = require('../utils/webhookIdempotency');
const crypto = require('crypto');
const {
    PAID_TIERS,
    DEFAULT_TIER,
    SUPPORTED_PROVIDER_CURRENCIES,
    isSupportedInterval,
    isSupportedMode,
    normalizeBillingInterval,
    normalizeCheckoutMode,
    resolveCheckoutPricing,
    trialVerificationChargeMinor,
} = require('../utils/billingPricing');
const {
    checkTrialEligibility,
    activateCheckoutSubscription,
} = require('../utils/subscriptionActivation');
const { notifyPaymentEvent } = require('../utils/notificationTriggers');

function resolveCheckoutPlan(body = {}) {
    const tier = body.plan || DEFAULT_TIER;
    if (!PAID_TIERS.has(tier)) return null;
    if (!isSupportedInterval(body.interval) || !isSupportedMode(body.mode)) return null;
    return resolveCheckoutPricing({
        tier,
        interval: body.interval || 'monthly',
        currency: body.currency || 'USD',
        provider: 'flutterwave',
    });
}

function transactionBelongsToUser(data, userId) {
    const metaUserId = data.meta && data.meta.userId;
    if (metaUserId && String(metaUserId) === String(userId)) return true;
    return Boolean(data.tx_ref) && String(data.tx_ref).endsWith(`_${userId}`);
}

function validateFlutterwaveCharge(data) {
    const meta = data.meta || {};
    const plan = meta.plan;
    if (!PAID_TIERS.has(plan)) return { ok: false, reason: 'no checkout plan' };

    const currency = String(data.currency || '').toUpperCase();
    if (!SUPPORTED_PROVIDER_CURRENCIES.flutterwave.has(currency)) {
        return { ok: false, reason: 'currency mismatch' };
    }
    if (meta.expectedCurrency && String(meta.expectedCurrency).toUpperCase() !== currency) {
        return { ok: false, reason: 'currency mismatch' };
    }

    const interval = normalizeBillingInterval(meta.interval || 'monthly');
    const mode = meta.mode === 'immediate' ? 'immediate' : 'trial';
    const pricing = resolveCheckoutPricing({
        tier: plan,
        interval,
        currency,
        provider: 'flutterwave',
    });
    if (!pricing) return { ok: false, reason: 'invalid pricing' };

    const paidMajor = Number(data.amount);
    if (mode === 'immediate') {
        if (paidMajor !== pricing.amount) {
            return { ok: false, reason: 'amount mismatch' };
        }
        return { ok: true, mode, plan, interval, currency: pricing.currency, paidMinor: pricing.amountMinor };
    }

    // Trial accepts either the nominal card-verification fee (when isVerification is set)
    // or the legacy full-plan authorization charge used by existing clients/tests.
    const verificationMajor = trialVerificationChargeMinor(currency) / 100;
    const isExpectedTrialAmount = meta.isVerification
        ? paidMajor === verificationMajor || paidMajor === pricing.amount
        : paidMajor === pricing.amount;
    if (!isExpectedTrialAmount) {
        return { ok: false, reason: 'amount mismatch' };
    }
    return {
        ok: true,
        mode: 'trial',
        plan,
        interval,
        currency: pricing.currency,
        paidMinor: Math.round(paidMajor * 100),
    };
}

/**
 * Activate a card-backed free trial OR immediate paid subscription for a verified Flutterwave charge.
 * Shared by /verify and /webhook.
 */
async function activateFromFlutterwaveCharge({
    userId,
    user,
    cardToken,
    customerId,
    plan,
    interval,
    currency,
    mode,
    paidMinor,
    reference,
    transactionId,
    paymentMethod,
}) {
    const { subscription } = await activateCheckoutSubscription({
        userId,
        user,
        provider: 'flutterwave',
        plan,
        interval,
        currency,
        mode,
        paidMinor,
        paymentId: cardToken,
        customerId,
        reference,
        transactionId,
        eventId: transactionId ? `flutterwave:${transactionId}` : (reference ? `flutterwave:${reference}` : undefined),
        paymentMethod: paymentMethod || 'card',
        scheduler: FlutterwaveScheduler,
    });
    return subscription;
}

/**
 * @swagger
 * /api/flutterwave-billing/initialize:
 *   post:
 *     summary: Initialize Flutterwave payment (get payment link)
 *     tags:
 *       - Flutterwave Billing
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Payment initialized successfully
 *       503:
 *         description: Flutterwave not configured
 *       404:
 *         description: User not found
 *       401:
 *         description: Unauthorized
 */
router.post('/initialize', authenticateToken, async (req, res) => {
    try {
        if (!process.env.FLUTTERWAVE_SECRET_KEY) {
            return res.status(503).json({
                success: false,
                message: 'Flutterwave payment service is not configured',
                error: 'Please set FLUTTERWAVE_SECRET_KEY environment variable'
            });
        }

        const userId = req.user.userId;
        const user = await User.findById(userId);

        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        const body = req.body || {};
        const checkout = resolveCheckoutPlan(body);
        if (!checkout) {
            return res.status(400).json({
                success: false,
                message: 'Unknown or unsupported plan, interval, or mode'
            });
        }

        const hasExplicitMode = Boolean(body.mode);
        const mode = hasExplicitMode ? normalizeCheckoutMode(body.mode, 'immediate') : 'trial';

        if (hasExplicitMode && mode === 'trial') {
            const eligibility = await checkTrialEligibility(userId);
            if (!eligibility.eligible) {
                return res.status(400).json({
                    success: false,
                    message: eligibility.reason,
                    code: 'TRIAL_INELIGIBLE',
                });
            }
        }

        const chargeAmount = hasExplicitMode && mode === 'trial'
            ? checkout.verificationMajor
            : checkout.amount;

        const payload = {
            tx_ref: `txref_${Date.now()}_${userId}`,
            amount: chargeAmount,
            currency: checkout.currency,
            redirect_url: `${process.env.FRONTEND_URL || 'http://localhost:5500'}/payment-success?provider=flutterwave`,
            customer: {
                email: user.email,
                name: user.fullName,
            },
            customizations: {
                title: 'BuildrsHQ Subscription',
                description: mode === 'immediate'
                    ? `${checkout.tier} (${checkout.interval}) subscription`
                    : `${TRIAL_DAYS}-day free trial with card`,
                logo: 'https://your-logo-url.com/logo.png',
            },
            payment_options: mode === 'immediate'
                ? 'card,banktransfer,ussd'
                : 'card,banktransfer,ussd',
            meta: {
                userId: String(userId),
                plan: checkout.tier,
                interval: checkout.interval,
                expectedCurrency: checkout.currency,
                ...(hasExplicitMode ? { mode } : {}),
                ...(hasExplicitMode && mode === 'trial' ? { isVerification: true } : {}),
            },
        };

        const response = await flw.Payment.initialize(payload);

        if (response.status === 'success') {
            const link = response.data.link;
            res.json({
                success: true,
                data: { link },
                paymentLink: link,
                reference: payload.tx_ref,
                amount: chargeAmount,
                currency: checkout.currency,
                mode,
                plan: checkout.tier,
                interval: checkout.interval,
            });
        } else {
            throw new Error(response.message || 'Payment initialization failed');
        }
    } catch (error) {
        console.error('Initialize payment error:', error);
        return sendInternalError(req, res, error, { message: 'Error initializing payment' });
    }
});

/**
 * @swagger
 * /api/flutterwave-billing/verify:
 *   post:
 *     summary: Verify Flutterwave payment and setup subscription
 *     tags:
 *       - Flutterwave Billing
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               transaction_id:
 *                 type: string
 *                 description: Flutterwave transaction ID
 *     responses:
 *       200:
 *         description: Payment verified and subscription created
 *       503:
 *         description: Flutterwave not configured
 *       400:
 *         description: Payment verification failed
 *       404:
 *         description: User not found
 *       401:
 *         description: Unauthorized
 */
router.post('/verify', authenticateToken, async (req, res) => {
    try {
        if (!process.env.FLUTTERWAVE_SECRET_KEY) {
            return res.status(503).json({
                success: false,
                message: 'Flutterwave payment service is not configured',
                error: 'Please set FLUTTERWAVE_SECRET_KEY environment variable'
            });
        }

        const { transaction_id } = req.body || {};
        const userId = req.user.userId;

        if (!transaction_id) {
            return res.status(400).json({ success: false, message: 'Transaction ID required' });
        }

        const response = await flw.Transaction.verify({ id: transaction_id });
        const data = response.data || {};

        if (data.status !== 'successful') {
            return res.status(400).json({
                success: false,
                message: 'Payment verification failed'
            });
        }

        if (!transactionBelongsToUser(data, userId)) {
            return res.status(403).json({
                success: false,
                message: 'This transaction does not belong to this account'
            });
        }

        const check = validateFlutterwaveCharge(data);
        if (!check.ok) {
            return res.status(400).json({
                success: false,
                message: 'Payment verification failed'
            });
        }

        const user = await User.findById(userId);
        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        const cardToken = data.card && data.card.token;
        if (check.mode === 'trial' && !cardToken) {
            return res.status(400).json({
                success: false,
                message: 'Payment did not return a reusable card token'
            });
        }
        const customerId = data.customer && data.customer.id;

        const existing = await Subscription.findOne({ userId });
        if (existing && cardToken && existing.paymentId === cardToken &&
            ((check.mode === 'trial' && ['trial', 'active'].includes(existing.status)) ||
             (check.mode === 'immediate' && existing.status === 'active' && existing.tier === check.plan && (existing.pricing?.interval || 'monthly') === check.interval))) {
            return res.json({
                success: true,
                message: 'Payment already verified',
                subscription: {
                    status: existing.status,
                    tier: existing.tier,
                    trialEndsAt: existing.trialEndsAt,
                    endDate: existing.endDate,
                    nextBillingDate: existing.nextBillingDate,
                }
            });
        }

        const subscription = await activateFromFlutterwaveCharge({
            userId,
            user,
            cardToken: cardToken || null,
            customerId,
            plan: check.plan,
            interval: check.interval,
            currency: check.currency,
            mode: check.mode,
            paidMinor: check.paidMinor,
            reference: data.tx_ref,
            transactionId: data.id || transaction_id,
            paymentMethod: data.payment_type || 'card',
        });

        res.json({
            success: true,
            message: 'Payment verified successfully',
            subscription: {
                status: subscription.status,
                tier: subscription.tier,
                trialEndsAt: subscription.trialEndsAt,
                endDate: subscription.endDate,
                nextBillingDate: subscription.nextBillingDate,
                pricing: subscription.pricing,
            }
        });
    } catch (error) {
        console.error('Verify payment error:', error);
        return sendInternalError(req, res, error, { message: 'Error verifying payment' });
    }
});

/**
 * @swagger
 * /api/flutterwave-billing/webhook:
 *   post:
 *     summary: Flutterwave server-to-server webhook (verif-hash verified)
 *     tags:
 *       - Flutterwave Billing
 *     responses:
 *       200:
 *         description: Event acknowledged
 *       400:
 *         description: Invalid signature
 */
router.post('/webhook', requireVerifiedWebhook('flutterwave', async (req, res) => {
    const event = req.body || {};
    const data = event.data || {};

    if (data.status !== 'successful') {
        return res.json({ success: true, ignored: true, reason: `status:${data.status || 'unknown'}` });
    }

    let userId = data.meta && data.meta.userId;
    if (!userId && data.tx_ref) {
        const parts = String(data.tx_ref).split('_');
        userId = parts[2];
    }
    if (!userId) {
        return res.json({ success: true, ignored: true, reason: 'no user reference' });
    }

    const user = await User.findById(userId);
    if (!user) {
        return res.json({ success: true, ignored: true, reason: 'user not found' });
    }

    const check = validateFlutterwaveCharge(data);
    if (!check.ok) {
        return res.json({ success: true, ignored: true, reason: check.reason });
    }

    const cardToken = data.card && data.card.token;
    const customerId = (data.customer && data.customer.id) || user.flutterwaveCustomerId;

    const existing = await Subscription.findOne({ userId });
    if (existing && cardToken && existing.paymentId === cardToken &&
        ((check.mode === 'trial' && ['active', 'trial'].includes(existing.status)) ||
         (check.mode === 'immediate' && existing.status === 'active' && existing.tier === check.plan && (existing.pricing?.interval || 'monthly') === check.interval))) {
        return res.json({ success: true, message: 'Already processed' });
    }

    const eventType = String(event.event || data.event || 'charge.completed');
    const reference = String(data.id || data.tx_ref || crypto.createHash('sha256').update(JSON.stringify(req.body || {})).digest('hex'));

    try {
        const outcome = await processWebhookOnce({
            provider: 'flutterwave',
            eventType,
            reference,
            apply: async () => {
                await activateFromFlutterwaveCharge({
                    userId,
                    user,
                    cardToken: cardToken || null,
                    customerId,
                    plan: check.plan,
                    interval: check.interval,
                    currency: check.currency,
                    mode: check.mode,
                    paidMinor: check.paidMinor,
                    reference: data.tx_ref,
                    transactionId: data.id,
                    paymentMethod: data.payment_type || 'card',
                });

                if (check.mode === 'immediate') {
                    notifyPaymentEvent({
                        type: 'payment_succeeded',
                        userId,
                        detail: `Payment received (ref ${data.tx_ref}). Your ${check.plan} subscription is active.`,
                        data: { reference: data.tx_ref, provider: 'flutterwave' },
                    });
                }
            },
        });
        if (!outcome.applied && outcome.reason === 'in_progress') {
            return res.status(409).json({ success: false, message: 'Event is being processed' });
        }
        return res.json({ success: true, message: 'Webhook processed', ...outcome });
    } catch (error) {
        return res.status(500).json({ success: false, message: 'Webhook processing failed' });
    }
}));

/**
 * @swagger
 * /api/flutterwave-billing/status:
 *   get:
 *     summary: Get Flutterwave billing status
 *     tags:
 *       - Flutterwave Billing
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Billing status information
 *       401:
 *         description: Unauthorized
 */
router.get('/status', authenticateToken, async (req, res) => {
    try {
        const userId = req.user.userId;
        const subscription = await Subscription.findOne({ userId });

        if (!subscription) {
            return res.json({
                success: true,
                hasSubscription: false
            });
        }

        const BillingSchedule = require('../models/BillingSchedule');
        const pendingCharges = await BillingSchedule.find({
            userId,
            status: 'pending'
        }).sort({ scheduledFor: 1 });

        const completedCharges = await BillingSchedule.find({
            userId,
            status: 'completed'
        }).sort({ completedAt: -1 }).limit(5);

        res.json({
            success: true,
            hasSubscription: true,
            subscription: {
                tier: subscription.tier,
                status: subscription.status,
                isTrialWithCard: subscription.isTrialWithCard,
                trialEndsAt: subscription.trialEndsAt,
                cardAddedAt: subscription.cardAddedAt,
                firstChargeAt: subscription.firstChargeAt,
                firstChargeCompleted: subscription.firstChargeCompleted,
                nextBillingDate: subscription.nextBillingDate,
                billingCycle: subscription.billingCycle,
                amount: subscription.pricing.amount,
                currency: subscription.pricing.currency,
                interval: subscription.pricing.interval,
            },
            pendingCharges: pendingCharges.map(c => ({
                type: c.chargeType,
                scheduledFor: c.scheduledFor,
                amount: c.amount / 100,
                currency: c.currency || subscription.pricing?.currency || 'USD',
            })),
            recentCharges: completedCharges.map(c => ({
                type: c.chargeType,
                completedAt: c.completedAt,
                amount: c.amount / 100,
                currency: c.currency || subscription.pricing?.currency || 'USD',
            }))
        });
    } catch (error) {
        console.error('Get billing status error:', error);
        return sendInternalError(req, res, error, { message: 'Error fetching billing status' });
    }
});

/**
 * @swagger
 * /api/flutterwave-billing/cancel:
 *   post:
 *     summary: Cancel Flutterwave subscription
 *     tags:
 *       - Flutterwave Billing
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Subscription cancelled successfully
 *       404:
 *         description: No subscription found
 *       401:
 *         description: Unauthorized
 */
router.post('/cancel', authenticateToken, async (req, res) => {
    try {
        const userId = req.user.userId;
        const subscription = await Subscription.findOne({ userId });

        if (!subscription) {
            return res.status(404).json({ success: false, message: 'No subscription found' });
        }

        await FlutterwaveScheduler.cancelUserCharges(userId);

        subscription.upgradeTo('developer');
        subscription.status = 'cancelled';
        subscription.cancelledAt = new Date();
        subscription.isTrialWithCard = false;
        subscription.firstChargeCompleted = false;
        subscription.billingCycle = 0;
        subscription.nextBillingDate = null;

        await subscription.save();

        res.json({
            success: true,
            message: 'Subscription cancelled successfully. You have been downgraded to the Free tier.',
            subscription: {
                tier: subscription.tier,
                status: subscription.status,
                cancelledAt: subscription.cancelledAt
            }
        });
    } catch (error) {
        console.error('Cancel subscription error:', error);
        return sendInternalError(req, res, error, { message: 'Error canceling subscription' });
    }
});

module.exports = router;
