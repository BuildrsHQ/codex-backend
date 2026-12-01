const express = require('express');
const { sendInternalError } = require('../utils/httpErrors');
const router = express.Router();
const paystack = require('../config/paystack');
const { authenticateToken } = require('../middleware/auth');
const Subscription = require('../models/Subscription');
const User = require('../models/User');
const BillingScheduler = require('../utils/paystackScheduler');
const { notifyPaymentEvent } = require('../utils/notificationTriggers');
const { requireVerifiedWebhook } = require('../utils/webhookSecurity');
const { processWebhookOnce } = require('../utils/webhookIdempotency');
const crypto = require('crypto');
const {
    PAID_TIERS,
    DEFAULT_TIER,
    isSupportedInterval,
    isSupportedMode,
    normalizeBillingInterval,
    normalizeCheckoutMode,
    resolveCheckoutPricing,
    trialVerificationChargeMinor,
    SUPPORTED_PROVIDER_CURRENCIES,
} = require('../utils/billingPricing');
const {
    checkTrialEligibility,
    activateCheckoutSubscription,
} = require('../utils/subscriptionActivation');

function verifyPaystackAmountAndCurrency(data, meta) {
    const dataCurrency = String(data.currency || '').toUpperCase();
    const expectedCurrency = meta.currency ? String(meta.currency).toUpperCase() : dataCurrency;
    if (!SUPPORTED_PROVIDER_CURRENCIES.paystack.has(dataCurrency)) {
        return { ok: false, reason: 'Unsupported currency' };
    }
    if (meta.currency && dataCurrency !== expectedCurrency) {
        return { ok: false, reason: 'Currency mismatch' };
    }

    const mode = meta.mode === 'immediate' ? 'immediate' : 'trial';
    const plan = meta.plan && PAID_TIERS.has(meta.plan) ? meta.plan : DEFAULT_TIER;
    const interval = normalizeBillingInterval(meta.interval || 'monthly');

    if (mode === 'immediate') {
        const pricing = resolveCheckoutPricing({
            tier: plan,
            interval,
            currency: expectedCurrency,
            provider: 'paystack',
        });
        if (!pricing || Number(data.amount) !== pricing.amountMinor) {
            return { ok: false, reason: 'Payment amount mismatch' };
        }
        return { ok: true, mode, plan, interval, currency: pricing.currency, paidMinor: pricing.amountMinor };
    }

    // Card verification charge for the free trial
    const expectedVerification = trialVerificationChargeMinor(dataCurrency);
    if (Number(data.amount) !== expectedVerification) {
        return { ok: false, reason: 'Verification charge amount mismatch' };
    }
    return {
        ok: true,
        mode: 'trial',
        plan,
        interval,
        currency: dataCurrency,
        paidMinor: expectedVerification,
    };
}

/**
 * Activate a card-backed free trial or immediate subscription from a verified Paystack charge.
 * Shared by /verify and the charge.success webhook.
 */
async function activateFromPaystackCharge({
    userId,
    user,
    authorizationCode,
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
    const resolvedUser = user || (await User.findById(userId));
    if (!resolvedUser) return null;

    const { subscription } = await activateCheckoutSubscription({
        userId,
        user: resolvedUser,
        provider: 'paystack',
        plan,
        interval,
        currency,
        mode,
        paidMinor,
        paymentId: authorizationCode,
        customerId,
        reference,
        transactionId,
        eventId: transactionId ? `paystack:${transactionId}` : (reference ? `paystack:${reference}` : undefined),
        paymentMethod,
        scheduler: BillingScheduler,
    });
    return subscription;
}

/**
 * @swagger
 * /api/paystack-billing/initialize:
 *   post:
 *     summary: Initialize Paystack payment (get authorization URL)
 *     tags:
 *       - Paystack Billing
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Payment initialized successfully
 *       400:
 *         description: Invalid plan, interval, or mode
 *       404:
 *         description: User not found
 *       401:
 *         description: Unauthorized
 */
router.post('/initialize', authenticateToken, async (req, res) => {
    try {
        const userId = req.userId || req.user.userId || req.user.id;
        const user = await User.findById(userId);

        if (!user) {
            console.error('User not found');
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        const frontendUrl = String(
            process.env.FRONTEND_URL || (process.env.NODE_ENV === 'production' ? '' : 'http://localhost:5500')
        ).replace(/\/+$/, '');
        if (!frontendUrl) {
            return res.status(503).json({ success: false, message: 'Payment provider is not configured yet.' });
        }

        const body = req.body || {};
        const requestedPlan = body.plan || DEFAULT_TIER;
        if (!PAID_TIERS.has(requestedPlan)) {
            return res.status(400).json({ success: false, message: 'Unknown or unsupported plan' });
        }
        if (!isSupportedInterval(body.interval) || !isSupportedMode(body.mode)) {
            return res.status(400).json({ success: false, message: 'Unsupported billing interval or checkout mode' });
        }

        // Preserve card-verification default when legacy callers omit mode/plan/currency
        const mode = body.mode ? normalizeCheckoutMode(body.mode, 'immediate') : 'trial';
        const pricing = resolveCheckoutPricing({
            tier: requestedPlan,
            interval: body.interval || 'monthly',
            // Paystack is used for NGN only (international/USD goes through
            // Flutterwave). Coerce so a client-supplied USD can't trigger
            // Paystack's "Currency not supported by merchant" 403.
            currency: 'NGN',
            provider: 'paystack',
        });

        if (mode === 'trial') {
            const eligibility = await checkTrialEligibility(userId);
            if (!eligibility.eligible) {
                return res.status(400).json({
                    success: false,
                    message: eligibility.reason,
                    code: 'TRIAL_INELIGIBLE',
                });
            }
        }

        const chargeAmountMinor = mode === 'immediate' ? pricing.amountMinor : pricing.verificationMinor;
        const channels = mode === 'immediate'
            ? ['card', 'bank', 'ussd', 'bank_transfer']
            : ['card'];

        const response = await paystack.transaction.initialize({
            email: user.email,
            amount: chargeAmountMinor,
            currency: pricing.currency,
            callback_url: `${frontendUrl}/payment-success?provider=paystack`,
            channels,
            metadata: {
                userId: userId.toString(),
                fullName: user.fullName,
                plan: pricing.tier,
                interval: pricing.interval,
                currency: pricing.currency,
                mode,
                isVerification: mode === 'trial',
                custom_fields: [
                    {
                        display_name: 'User ID',
                        variable_name: 'user_id',
                        value: userId.toString()
                    },
                    {
                        display_name: 'Charge Type',
                        variable_name: 'charge_type',
                        value: mode === 'immediate' ? 'subscription_immediate' : 'verification'
                    }
                ]
            }
        });

        if (response.status) {
            res.json({
                success: true,
                authorizationUrl: response.data.authorization_url,
                reference: response.data.reference,
                accessCode: response.data.access_code,
                amount: chargeAmountMinor / 100,
                currency: pricing.currency,
                mode,
                plan: pricing.tier,
                interval: pricing.interval,
            });
        } else {
            throw new Error(response.message || 'Failed to initialize payment');
        }
    } catch (error) {
        console.error('Initialize payment error:', error);
        return sendInternalError(req, res, error, { message: 'Error initializing payment' });
    }
});

/**
 * @swagger
 * /api/paystack-billing/verify:
 *   post:
 *     summary: Verify Paystack payment and setup subscription
 *     tags:
 *       - Paystack Billing
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               reference:
 *                 type: string
 *                 description: Payment reference from Paystack
 *     responses:
 *       200:
 *         description: Payment verified and subscription created
 *       400:
 *         description: Payment verification failed
 *       404:
 *         description: User not found
 *       401:
 *         description: Unauthorized
 */
router.post('/verify', authenticateToken, async (req, res) => {
    try {
        const { reference } = req.body || {};
        const userId = req.userId || req.user.userId || req.user.id;

        if (!reference) {
            return res.status(400).json({ success: false, message: 'Payment reference required' });
        }

        const response = await paystack.transaction.verify({ reference });
        const data = response.data || {};

        if (!response.status || data.status !== 'success') {
            return res.status(400).json({
                success: false,
                message: 'Payment verification failed'
            });
        }

        const meta = data.metadata || {};
        if (String(meta.userId || '') !== String(userId)) {
            return res.status(403).json({
                success: false,
                message: 'This transaction does not belong to this account'
            });
        }

        const verified = verifyPaystackAmountAndCurrency(data, meta);
        if (!verified.ok) {
            return res.status(400).json({
                success: false,
                message: 'Payment verification failed'
            });
        }

        const authorizationCode = data.authorization && data.authorization.authorization_code;
        if (verified.mode === 'trial' && !authorizationCode) {
            return res.status(400).json({
                success: false,
                message: 'Payment did not return a reusable authorization code'
            });
        }

        const user = await User.findById(userId);
        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        let subscription = await Subscription.findOne({ userId });
        if (subscription && authorizationCode && subscription.paymentId === authorizationCode &&
            ((verified.mode === 'trial' && ['trial', 'active'].includes(subscription.status)) ||
             (verified.mode === 'immediate' && subscription.status === 'active' && subscription.tier === verified.plan && (subscription.pricing?.interval || 'monthly') === verified.interval))) {
            return res.json({
                success: true,
                message: 'Payment already verified',
                subscription: {
                    status: subscription.status,
                    tier: subscription.tier,
                    trialEndsAt: subscription.trialEndsAt,
                    endDate: subscription.endDate,
                    nextBillingDate: subscription.nextBillingDate,
                }
            });
        }

        let customerId = user.paystackCustomerId;
        if (!customerId) {
            const name = String(user.fullName || user.email || 'Customer').trim();
            const parts = name.split(' ').filter(Boolean);
            const customerResponse = await paystack.customer.create({
                email: user.email,
                first_name: parts[0] || 'Customer',
                last_name: parts.slice(1).join(' ') || parts[0] || 'Customer'
            });

            if (customerResponse.status) {
                customerId = customerResponse.data.customer_code;
                user.paystackCustomerId = customerId;
                await user.save();
            }
        }

        subscription = await activateFromPaystackCharge({
            userId,
            user,
            authorizationCode: authorizationCode || `paystack_ref_${reference}`,
            customerId,
            plan: verified.plan,
            interval: verified.interval,
            currency: verified.currency,
            mode: verified.mode,
            paidMinor: verified.paidMinor,
            reference,
            transactionId: data.id,
            paymentMethod: data.channel || 'card',
        });

        if (!subscription) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        res.json({
            success: true,
            message: 'Payment verified successfully',
            subscription: {
                status: subscription.status,
                tier: subscription.tier,
                trialEndsAt: subscription.trialEndsAt,
                firstChargeAt: subscription.trialEndsAt,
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
 * /api/paystack-billing/status:
 *   get:
 *     summary: Get Paystack billing status
 *     tags:
 *       - Paystack Billing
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
        const userId = req.userId || req.user.userId || req.user.id;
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
 * /api/paystack-billing/cancel:
 *   post:
 *     summary: Cancel Paystack subscription
 *     tags:
 *       - Paystack Billing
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
        const userId = req.userId || req.user.userId || req.user.id;
        const subscription = await Subscription.findOne({ userId });

        if (!subscription) {
            return res.status(404).json({ success: false, message: 'No subscription found' });
        }

        await BillingScheduler.cancelUserCharges(userId);

        subscription.upgradeTo('developer');
        subscription.status = 'cancelled';
        subscription.cancelledAt = new Date();
        subscription.isTrialWithCard = false;
        subscription.firstChargeCompleted = false;
        subscription.billingCycle = 0;
        subscription.nextBillingDate = null;

        await subscription.save();

        console.log('Subscription cancelled, downgraded to free tier');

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

/**
 * @swagger
 * /api/paystack-billing/webhook:
 *   post:
 *     summary: Paystack webhook endpoint for payment notifications
 *     tags:
 *       - Paystack Billing
 *     responses:
 *       200:
 *         description: Webhook processed successfully
 *       400:
 *         description: Invalid webhook signature
 */
router.post('/webhook', requireVerifiedWebhook('paystack', async (req, res) => {
    const event = req.verifiedWebhookEvent;
    console.log('Paystack webhook received:', event.event);
    const eventType = String(event.event || 'event');
    const reference = String(
        (event && event.data && (event.data.reference || event.data.id || event.data.subscription_code)) ||
        crypto.createHash('sha256').update(JSON.stringify(event || {})).digest('hex')
    );

    try {
        const outcome = await processWebhookOnce({
            provider: 'paystack',
            eventType,
            reference,
            apply: async () => {
                switch (event.event) {
                    case 'charge.success':
                        await handleChargeSuccess(event.data);
                        break;

                    case 'charge.failed':
                        await handleChargeFailed(event.data);
                        break;

                    case 'subscription.create':
                        console.log('Paystack subscription.create received');
                        break;

                    case 'subscription.disable':
                        await handleSubscriptionDisabled(event.data);
                        break;

                    default:
                        console.log('Unhandled webhook event:', event.event);
                }
            },
        });
        if (!outcome.applied && outcome.reason === 'in_progress') {
            return res.status(409).json({ success: false, message: 'Event is being processed' });
        }
        return res.status(200).json({ success: true, ...outcome });
    } catch (error) {
        return res.status(500).json({ success: false, message: 'Webhook processing failed' });
    }
}));

async function handleChargeSuccess(data) {
    try {
        const reference = data.reference;
        const meta = data.metadata || {};
        const userId = meta.userId;

        if (!userId) {
            console.log('No userId in webhook metadata');
            return;
        }

        console.log('Charge successful');

        if (meta.isVerification || meta.mode === 'trial' || meta.mode === 'immediate') {
            const verified = verifyPaystackAmountAndCurrency(data, meta);
            if (!verified.ok) {
                console.log('Ignoring checkout charge');
                return;
            }
            const authorizationCode = data.authorization && data.authorization.authorization_code;
            if (verified.mode === 'trial' && !authorizationCode) {
                console.log('Verification charge has no reusable authorization code');
                return;
            }
            await activateFromPaystackCharge({
                userId,
                authorizationCode: authorizationCode || `paystack_ref_${reference}`,
                customerId: data.customer && data.customer.customer_code,
                plan: verified.plan,
                interval: verified.interval,
                currency: verified.currency,
                mode: verified.mode,
                paidMinor: verified.paidMinor,
                reference,
                transactionId: data.id,
                paymentMethod: data.channel || 'card',
            });
            if (verified.mode === 'immediate') {
                notifyPaymentEvent({
                    type: 'payment_succeeded',
                    userId,
                    detail: `Payment received (ref ${reference}). Your ${verified.plan} subscription is active.`,
                    data: { reference, provider: 'paystack' },
                });
            }
            return;
        }

        notifyPaymentEvent({
            type: 'payment_succeeded',
            userId,
            detail: `Payment received (ref ${reference}). Your subscription is active.`,
            data: { reference, provider: 'paystack' },
        });

        const subscription = await Subscription.findOne({ userId });
        if (subscription && subscription.status === 'past_due') {
            const expectedAmount = Math.round((subscription.pricing?.amount || 0) * 100);
            const expectedCurrency = String(subscription.pricing?.currency || 'USD').toUpperCase();
            if (Number(data.amount) !== expectedAmount ||
                String(data.currency || '').toUpperCase() !== expectedCurrency) {
                console.log('Ignoring charge that does not match subscription pricing');
                return;
            }
            subscription.status = 'active';
            await subscription.save();
            console.log('Subscription reactivated');
        }
    } catch (error) {
        console.error('Error handling charge success:', error);
    }
}

async function handleChargeFailed(data) {
    try {
        const reference = data.reference;
        const userId = data.metadata?.userId;

        if (!userId) {
            console.log('No userId in webhook metadata');
            return;
        }

        console.log('Charge failed');

        notifyPaymentEvent({
            type: 'payment_failed',
            userId,
            detail: `A charge failed (ref ${reference}). Please update your payment method.`,
            data: { reference, provider: 'paystack' },
        });

        const subscription = await Subscription.findOne({ userId });
        if (subscription && subscription.status !== 'past_due') {
            subscription.status = 'past_due';
            await subscription.save();
            console.log('Payment failed, marked past_due');
        }
    } catch (error) {
        console.error('Error handling charge failed:', error);
    }
}

async function handleSubscriptionDisabled(data) {
    try {
        const subscriptionCode = data.subscription_code;
        console.log('Subscription disabled');

        const subscription = await Subscription.findOne({
            paymentId: subscriptionCode
        });

        if (subscription) {
            subscription.upgradeTo('developer');
            subscription.status = 'cancelled';
            subscription.cancelledAt = new Date();
            subscription.isTrialWithCard = false;
            subscription.firstChargeCompleted = false;
            subscription.billingCycle = 0;
            subscription.nextBillingDate = null;
            await subscription.save();

            console.log('Subscription cancelled, downgraded to free tier');
        }
    } catch (error) {
        console.error('Error handling subscription disabled:', error);
    }
}

module.exports = router;
