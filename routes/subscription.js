const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const Subscription = require('../models/Subscription');
const Entitlement = require('../server/models/EntitlementModel');
const User = require('../models/User');
const { authenticateToken } = require('../middleware/auth');
const { TIERS, canonicalTier } = require('../utils/tierNames');
const { getOrCreateSubscription } = require('../middleware/trial');
const {
    COMPUTE_OVERAGE_RATE_MINOR_PER_HOUR,
    DEFAULT_COMPUTE_OVERAGE_CAP_MINOR,
} = require('../utils/overagePolicy');
const { getStorageUsageBytes } = require('../middleware/tierEnforcement');
const { limitFor } = require('../utils/tierLimits');
const {
    applyPendingChanges,
    describeState,
    currentPeriodEnd,
    planDirection,
    DAY_MS,
    FREE_TIER,
} = require('../utils/subscriptionLifecycle');
const { broadcastAdminSync } = require('../utils/adminRealtime');

// Tiers that can be purchased (everything except the free developer tier)
const PAID_TIERS = TIERS.filter((t) => t !== 'developer');

/**
 * Operator gate for manually granting entitlements without a payment flow.
 *
 * `/upgrade` used to grant any paid tier to any authenticated caller — a free
 * upgrade. Normal users must now buy through checkout (payment verified by the
 * provider webhook / verify route); only an operator holding a shared secret
 * may grant a tier directly (support, sales, migrations). Fails closed when the
 * token is unset.
 */
function isBillingOperator(req) {
    const configured = process.env.BILLING_ADMIN_TOKEN;
    if (!configured) return false;
    const provided = req.headers['x-billing-admin-token'];
    if (!provided) return false;
    const a = Buffer.from(String(provided));
    const b = Buffer.from(String(configured));
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Load a user's subscription, applying any due scheduled change first.
 *
 * Every billing endpoint goes through here so a cancellation or downgrade
 * scheduled for "end of period" takes effect the moment the period ends,
 * without needing a background job to run on time.
 */
async function loadSubscription(userId) {
    let subscription = await Subscription.findOne({ userId });
    if (!subscription) return null;
    if (applyPendingChanges(subscription)) {
        await subscription.save();
    }
    return subscription;
}

/**
 * @swagger
 * /api/subscription/current:
 *   get:
 *     summary: Get user's current subscription
 *     tags:
 *       - Subscription & Billing
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Current subscription details
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 subscription:
 *                   $ref: '#/components/schemas/Subscription'
 *       401:
 *         description: Unauthorized
 */
// Get current subscription
router.get('/current', authenticateToken, async (req, res) => {
    try {
        const subscription = await getOrCreateSubscription(req.userId);
        if (applyPendingChanges(subscription)) await subscription.save();

        // Convert features object to array of enabled features
        const enabledFeatures = [];
        if (subscription.features) {
            Object.keys(subscription.features).forEach(key => {
                if (subscription.features[key] === true) {
                    enabledFeatures.push(key);
                }
            });
        }

        const usedStorageBytes = await getStorageUsageBytes({ userId: req.userId });
        const usedStorageMB = Math.round((usedStorageBytes / (1024 * 1024)) * 100) / 100;
        const limitStorageMB = limitFor(subscription.tier, 'maxStorageMB');

        res.json({
            success: true,
            // `state` is the shape the billing UI renders. The legacy fields
            // below are kept so existing consumers (auth store, dashboard)
            // keep working during the transition.
            state: describeState(subscription),
            subscription: {
                tier: subscription.tier,
                status: subscription.status,
                features: enabledFeatures, // Return as array
                featuresObj: subscription.features, // Also return object for compatibility
                pricing: `${subscription.pricing?.currency === 'NGN' ? '₦' : '$'}${subscription.pricing.amount}/${subscription.pricing.interval}`,
                pricingDetails: subscription.pricing,
                startDate: subscription.startDate,
                endDate: currentPeriodEnd(subscription),
                trialEndsAt: subscription.trialEndsAt,
                cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
                pendingTier: subscription.pendingTier,
                changeEffectiveAt: subscription.changeEffectiveAt,
                cancelledAt: subscription.cancelledAt,
                paymentProvider: subscription.paymentProvider,
                // Usage meters for the settings billing tab (additive).
                usage: {
                    credits: {
                        used: subscription.creditPool?.usedThisMonth || 0,
                        limit: subscription.getMonthlyCreditLimit(),
                        remaining: subscription.getRemainingCredits().remaining,
                        resetAt: subscription.creditPool?.resetAt || null,
                    },
                    storage: {
                        usedMB: usedStorageMB,
                        limitMB: limitStorageMB,
                    },
                    computeHours: {
                        used: subscription.cloudComputeHours?.usedThisMonth || 0,
                        limit: subscription.getCloudComputeHours(),
                        overageHours: subscription.cloudComputeHours?.overageHoursThisMonth || 0,
                        overageAmountMinor: subscription.cloudComputeHours?.overageAmountMinor || 0,
                        overageEnabled: subscription.cloudComputeHours?.overageEnabled === true,
                        overageCapMinor: subscription.cloudComputeHours?.overageCapMinor ?? DEFAULT_COMPUTE_OVERAGE_CAP_MINOR,
                        overageRateMinorPerHour: COMPUTE_OVERAGE_RATE_MINOR_PER_HOUR,
                    },
                },
            }
        });
    } catch (error) {
        console.error('Get subscription error:', error);
        res.status(500).json({
            success: false,
            message: 'Error fetching subscription'
        });
    }
});

/**
 * GET /api/subscription/invoices (mounted also at /api/v1/billing/subscription/invoices)
 * Return verified Payment ledger entries belonging to the authenticated user.
 */
router.get('/invoices', authenticateToken, async (req, res) => {
    try {
        const Payment = require('../models/Payment');
        const requestedLimit = parseInt(req.query.limit, 10);
        const limit = Number.isFinite(requestedLimit) && requestedLimit > 0
            ? Math.min(requestedLimit, 50)
            : 25;

        const rows = await Payment.find({ userId: req.userId })
            .select('reference invoiceNumber provider providerReference type plan interval amountMinor refundedMinor currency status paymentMethod paidAt createdAt')
            .sort({ createdAt: -1 })
            .limit(limit)
            .lean();

        const usedStorageBytes = await getStorageUsageBytes({ userId: req.userId });
        const usedStorageMB = Math.round((usedStorageBytes / (1024 * 1024)) * 100) / 100;
        const limitStorageMB = limitFor(subscription.tier, 'maxStorageMB');

        res.json({
            success: true,
            invoices: rows,
        });
    } catch (error) {
        console.error('Get billing invoices error:', error);
        res.status(500).json({
            success: false,
            message: 'Error fetching payment history'
        });
    }
});

/**
 * @swagger
 * /api/subscription/tier-checkout:
 *   post:
 *     summary: Retired multi-rail entitlement checkout
 *     deprecated: true
 *     tags:
 *       - Subscription & Billing
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       410:
 *         description: Legacy checkout retired; use a provider-specific billing route
 */
// Retired: this route created Entitlement rows through utils/paymentRouter, but
// providerRef was never written and no webhook ever called processWebhook, so
// no checkout could complete. Use /api/paystack-billing, /api/flutterwave-billing,
// or /api/trial-billing instead. Kept as an explicit 410 for any old client.
router.post('/tier-checkout', authenticateToken, (req, res) => {
    res.status(410).json({
        success: false,
        message: 'Legacy tier checkout has been retired. Use the provider-specific billing endpoints.'
    });
});

/**
 * @swagger
 * /api/subscription/entitlement:
 *   get:
 *     summary: Get user's current entitlement and credit usage
 *     tags:
 *       - Subscription & Billing
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Entitlement details
 *       401:
 *         description: Unauthorized
 */
// Get entitlement with credit usage
router.get('/entitlement', authenticateToken, async (req, res) => {
    try {
        const entitlement = await Entitlement.findOne({ userId: req.userId });
        const subscription = await loadSubscription(req.userId);
        if (!subscription) {
            return res.status(404).json({ success: false, message: 'No subscription found' });
        }
        const creditPool = await subscription.getRemainingCredits();
        const compute = await subscription.getRemainingCompute();
        const usedStorageBytes = await getStorageUsageBytes({ userId: req.userId });
        const usedStorageMB = Math.round((usedStorageBytes / (1024 * 1024)) * 100) / 100;
        const limitStorageMB = limitFor(subscription.tier, 'maxStorageMB');

        res.json({
            success: true,
            tier: subscription.tier,
            entitlement: entitlement ? {
                plan: entitlement.plan,
                provider: entitlement.provider,
                status: entitlement.status,
                currentPeriodEnd: entitlement.currentPeriodEnd,
                creditsRemaining: entitlement.creditsRemaining,
                lastEventId: entitlement.lastEventId
            } : null,
            creditPool,
            compute,
            maxConcurrentJobs: subscription.getMaxConcurrentAgentJobs(),
            maxDebugRooms: subscription.getMaxDebugHostRooms(),
            maxDeployments: subscription.getMaxActiveDeployments(),
            specEngineLevel: subscription.getSpecEngineLevel(),
            webrtcEnabled: subscription.isWebRTCEnabled()
        });
    } catch (error) {
        console.error('Entitlement error:', error);
        res.status(500).json({ success: false, message: 'Error fetching entitlement' });
    }
});

/**
 * Opt in to (or out of) billable compute overage.
 *
 * Overage hours are always recorded, but amount accrual and any later charge
 * require explicit consent. The cap is a monthly ceiling; it defaults to $50
 * and is enforced by creditPoolService.
 */
router.post('/overage', authenticateToken, async (req, res) => {
    try {
        const enabled = req.body?.enabled;
        if (typeof enabled !== 'boolean') {
            return res.status(400).json({ success: false, message: '`enabled` must be a boolean' });
        }

        const subscription = await getOrCreateSubscription(req.userId);
        if (!subscription) {
            return res.status(404).json({ success: false, message: 'No subscription found' });
        }

        const limit = subscription.getCloudComputeHours();
        if (limit === null || limit === undefined) {
            return res.status(400).json({
                success: false,
                code: 'UNLIMITED_COMPUTE',
                message: 'This plan includes unlimited compute; overage does not apply.'
            });
        }
        if (limit <= 0) {
            return res.status(400).json({
                success: false,
                code: 'NO_COMPUTE_ALLOWANCE',
                message: 'Cloud compute is not included on this tier.'
            });
        }

        if (!Number.isFinite(Number(subscription.cloudComputeHours.overageCapMinor)) ||
            Number(subscription.cloudComputeHours.overageCapMinor) <= 0) {
            subscription.cloudComputeHours.overageCapMinor = DEFAULT_COMPUTE_OVERAGE_CAP_MINOR;
        }
        subscription.cloudComputeHours.overageEnabled = enabled;
        await subscription.save();

        const usedStorageBytes = await getStorageUsageBytes({ userId: req.userId });
        const usedStorageMB = Math.round((usedStorageBytes / (1024 * 1024)) * 100) / 100;
        const limitStorageMB = limitFor(subscription.tier, 'maxStorageMB');

        res.json({
            success: true,
            message: enabled
                ? `Overage enabled, capped at ${subscription.cloudComputeHours.overageCapMinor} minor units per month.`
                : 'Overage disabled. New jobs will stop at the included compute limit.',
            compute: subscription.getRemainingCompute(),
        });
    } catch (error) {
        console.error('Overage opt-in error:', error);
        res.status(500).json({ success: false, message: 'Error updating overage preference' });
    }
});

/**
 * @swagger
 * /api/subscription/upgrade:
 *   post:
 *     summary: Upgrade subscription tier
 *     description: >
 *       Grants a paid tier. Requires the internal `x-billing-admin-token`
 *       (operator-only) because a paid tier must be backed by a verified
 *       payment; normal users are redirected to checkout (402).
 *     tags:
 *       - Subscription & Billing
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - tier
 *             properties:
 *               tier:
 *                 type: string
 *                 enum: [professional, enterprise]
 *               paymentProvider:
 *                 type: string
 *                 example: paystack
 *               paymentId:
 *                 type: string
 *               customerId:
 *                 type: string
 *               metadata:
 *                 type: object
 *     responses:
 *       200:
 *         description: Subscription upgraded successfully
 *       400:
 *         description: Invalid tier
 *       401:
 *         description: Unauthorized
 */
// Upgrade subscription (manual or after payment)
router.post('/upgrade', authenticateToken, async (req, res) => {
    try {
        const { tier, paymentProvider, paymentId, customerId, metadata } = req.body;

        if (!PAID_TIERS.includes(tier)) {
            return res.status(400).json({
                success: false,
                message: `Invalid tier. Must be one of: ${PAID_TIERS.join(', ')}`
            });
        }

        // A paid tier must be backed by a verified payment. Without the operator
        // token this endpoint refuses and tells the client to check out.
        if (!isBillingOperator(req)) {
            return res.status(402).json({
                success: false,
                requiresCheckout: true,
                tier,
                message: 'Upgrades require a completed payment. Continue to checkout.'
            });
        }

        let subscription = await Subscription.findOne({ userId: req.userId });
        
        if (!subscription) {
            subscription = new Subscription({ userId: req.userId });
        }

        // Upgrade to new tier
        subscription.upgradeTo(tier);
        subscription.status = 'active';
        subscription.paymentProvider = paymentProvider || 'manual';
        subscription.paymentId = paymentId;
        subscription.customerId = customerId;
        
        if (metadata) {
            subscription.metadata = { ...subscription.metadata, ...metadata };
        }

        // Set end date (30 days from now for paid tiers; enterprise is custom)
        if (tier !== 'enterprise') {
            subscription.endDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
        }

        await subscription.save();

        const usedStorageBytes = await getStorageUsageBytes({ userId: req.userId });
        const usedStorageMB = Math.round((usedStorageBytes / (1024 * 1024)) * 100) / 100;
        const limitStorageMB = limitFor(subscription.tier, 'maxStorageMB');

        res.json({
            success: true,
            message: `Successfully upgraded to ${tier} tier`,
            subscription: {
                tier: subscription.tier,
                status: subscription.status,
                features: subscription.features,
                pricing: subscription.pricing
            }
        });
    } catch (error) {
        console.error('Upgrade error:', error);
        res.status(500).json({
            success: false,
            message: 'Error upgrading subscription'
        });
    }
});

/**
 * @swagger
 * /api/subscription/cancel:
 *   post:
 *     summary: Cancel current subscription
 *     description: >
 *       Defaults to a graceful period-end cancellation for paid plans: the user
 *       keeps their entitlements until `changeEffectiveAt`, then drops to the
 *       free developer tier automatically. Trialing and already-expired plans
 *       are cancelled immediately, since there is no paid period to protect.
 *       Pass `mode=immediate` to revoke access straight away.
 *     tags:
 *       - Subscription & Billing
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               mode:
 *                 type: string
 *                 enum: [period_end, immediate]
 *     responses:
 *       200:
 *         description: Cancellation scheduled or applied
 *       401:
 *         description: Unauthorized
 *       404:
 *         description: No subscription found
 */
// Cancel subscription
router.post('/cancel', authenticateToken, async (req, res) => {
    try {
        const subscription = await loadSubscription(req.userId);

        if (!subscription) {
            return res.status(404).json({
                success: false,
                message: 'No subscription found'
            });
        }

        const state = describeState(subscription);
        const requestedMode = req.body && req.body.mode;

        if (requestedMode === 'immediate') {
            // Drop to Free right now and stop all future billing.
            subscription.cancelAtPeriodEnd = false;
            subscription.pendingTier = undefined;
            subscription.changeEffectiveAt = undefined;
            subscription.cancelledAt = new Date();
            if (subscription.tier !== FREE_TIER) subscription.upgradeTo(FREE_TIER);
            subscription.status = 'cancelled';
        } else {
            subscription.cancelledAt = new Date();
            // Already on Free (or a trial that has ended): there is nothing to
            // keep alive, so cancellation is immediate regardless of request.
            if (state.cancelIsImmediate) {
                subscription.cancelAtPeriodEnd = false;
                subscription.pendingTier = undefined;
                subscription.changeEffectiveAt = undefined;
                if (subscription.tier !== FREE_TIER) subscription.upgradeTo(FREE_TIER);
                subscription.status = 'cancelled';
            } else {
                // Keep paying-for entitlements until the period runs out.
                subscription.cancelAtPeriodEnd = true;
                subscription.pendingTier = undefined;
                subscription.changeEffectiveAt = currentPeriodEnd(subscription);
                subscription.status = 'active';
            }
        }

        await subscription.save();
        broadcastAdminSync('billing', { action: 'cancel', userId: req.userId });
        broadcastAdminSync('users', { id: req.userId });
        broadcastAdminSync('overview', { action: 'subscription.cancel' });

        const next = describeState(subscription);
        const usedStorageBytes = await getStorageUsageBytes({ userId: req.userId });
        const usedStorageMB = Math.round((usedStorageBytes / (1024 * 1024)) * 100) / 100;
        const limitStorageMB = limitFor(subscription.tier, 'maxStorageMB');

        res.json({
            success: true,
            message: next.hasPendingChange
                ? `Subscription will end on ${next.changeEffectiveAt.toISOString().slice(0, 10)}`
                : 'Subscription cancelled',
            state: next,
            subscription: {
                tier: subscription.tier,
                status: subscription.status,
                cancelledAt: subscription.cancelledAt,
                cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
                changeEffectiveAt: subscription.changeEffectiveAt
            }
        });
    } catch (error) {
        console.error('Cancel subscription error:', error);
        res.status(500).json({
            success: false,
            message: 'Error cancelling subscription'
        });
    }
});

/**
 * @swagger
 * /api/subscription/resume:
 *   post:
 *     summary: Undo a scheduled cancellation or downgrade
 *     description: >
 *       Clears `cancelAtPeriodEnd` and `pendingTier`, keeping the current plan
 *       and its renewal date. No-op if nothing is scheduled.
 *     tags:
 *       - Subscription & Billing
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Scheduled change cleared
 *       404:
 *         description: No subscription found
 */
router.post('/resume', authenticateToken, async (req, res) => {
    try {
        const subscription = await loadSubscription(req.userId);
        if (!subscription) {
            return res.status(404).json({ success: false, message: 'No subscription found' });
        }

        const hadPending = Boolean(subscription.cancelAtPeriodEnd || subscription.pendingTier);
        if (hadPending) {
            subscription.cancelAtPeriodEnd = false;
            subscription.pendingTier = undefined;
            subscription.changeEffectiveAt = undefined;
            // A cancelled-but-not-yet-ended plan resumes as a normal active plan.
            if (subscription.status === 'cancelled' && subscription.tier !== FREE_TIER) {
                subscription.status = 'active';
            }
            await subscription.save();

            try {
                const entitlementService = require('../server/services/billing/entitlementService');
                const ent = await entitlementService.getOrCreateEntitlement(req.userId);
                if (ent && ent.cancelAtPeriodEnd) {
                    ent.cancelAtPeriodEnd = false;
                    await ent.save();
                }
            } catch (entErr) {
                console.warn('Could not mirror resume to entitlement:', entErr.message);
            }
        }

        if (hadPending) {
            broadcastAdminSync('billing', { action: 'resume', userId: req.userId });
            broadcastAdminSync('users', { id: req.userId });
            broadcastAdminSync('overview', { action: 'subscription.resume' });
        }

        const usedStorageBytes = await getStorageUsageBytes({ userId: req.userId });
        const usedStorageMB = Math.round((usedStorageBytes / (1024 * 1024)) * 100) / 100;
        const limitStorageMB = limitFor(subscription.tier, 'maxStorageMB');

        res.json({
            success: true,
            message: hadPending ? 'Your plan will continue as scheduled' : 'Nothing to resume',
            state: describeState(subscription),
        });
    } catch (error) {
        console.error('Resume subscription error:', error);
        res.status(500).json({ success: false, message: 'Error resuming subscription' });
    }
});

/**
 * @swagger
 * /api/subscription/change-plan:
 *   post:
 *     summary: Schedule a plan change
 *     description: >
 *       Upgrades are not applied here — they require payment and are redirected
 *       to checkout. This endpoint handles downgrades and switching to the free
 *       plan, which take effect at the end of the paid period so the user keeps
 *       what they already paid for. Trialing users are downgraded immediately.
 *     tags:
 *       - Subscription & Billing
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [tier]
 *             properties:
 *               tier:
 *                 type: string
 *                 enum: [developer, pro, pro_plus, team_standard, team_premium]
 *               timing:
 *                 type: string
 *                 enum: [now, period_end]
 *     responses:
 *       200:
 *         description: Plan change applied or scheduled
 *       400:
 *         description: Invalid tier or not a downgrade
 *       404:
 *         description: No subscription found
 */
router.post('/change-plan', authenticateToken, async (req, res) => {
    try {
        const subscription = await loadSubscription(req.userId);
        if (!subscription) {
            return res.status(404).json({ success: false, message: 'No subscription found' });
        }

        const requestedTier = canonicalTier(req.body && req.body.tier);
        if (!TIERS.includes(requestedTier)) {
            return res.status(400).json({ success: false, message: 'Invalid tier' });
        }
        if (requestedTier === 'enterprise') {
            return res.status(400).json({
                success: false,
                message: 'Enterprise plans are handled by sales',
            });
        }

        const direction = planDirection(subscription.tier, requestedTier);
        if (direction === 'current') {
            return res.status(400).json({ success: false, message: 'You are already on this plan' });
        }
        if (direction === 'upgrade') {
            // Never grant a paid tier here — that route would be a free upgrade.
            return res.status(400).json({
                success: false,
                requiresCheckout: true,
                message: 'Upgrades require payment. Continue to checkout.',
                tier: requestedTier,
            });
        }

        const state = describeState(subscription);
        const timing = (req.body && req.body.timing) || 'period_end';
        // A trial or an expired plan has no paid period left to protect, so the
        // switch happens now. Anyone mid-period waits until the period ends.
        const applyNow = timing === 'now' || state.cancelIsImmediate;

        if (applyNow) {
            subscription.upgradeTo(requestedTier);
            subscription.cancelAtPeriodEnd = false;
            subscription.pendingTier = undefined;
            subscription.changeEffectiveAt = undefined;
            subscription.cancelledAt = undefined;
            subscription.status = 'active';
        } else {
            subscription.pendingTier = requestedTier;
            subscription.changeEffectiveAt = currentPeriodEnd(subscription);
            // Choosing a replacement plan supersedes a pending cancellation.
            subscription.cancelAtPeriodEnd = false;
            if (!subscription.cancelledAt) subscription.cancelledAt = new Date();
        }

        await subscription.save();
        broadcastAdminSync('billing', { action: 'change-plan', userId: req.userId });
        broadcastAdminSync('users', { id: req.userId });
        broadcastAdminSync('overview', { action: 'subscription.change-plan' });

        const next = describeState(subscription);
        const usedStorageBytes = await getStorageUsageBytes({ userId: req.userId });
        const usedStorageMB = Math.round((usedStorageBytes / (1024 * 1024)) * 100) / 100;
        const limitStorageMB = limitFor(subscription.tier, 'maxStorageMB');

        res.json({
            success: true,
            message: next.hasPendingChange
                ? `Plan changes to ${next.pendingTier} on ${next.changeEffectiveAt.toISOString().slice(0, 10)}`
                : `Plan changed to ${next.tier}`,
            state: next,
        });
    } catch (error) {
        console.error('Change plan error:', error);
        res.status(500).json({ success: false, message: 'Error changing plan' });
    }
});

// Retired. This handler activated a subscription by customer code alone and
// ignored the charge amount, currency, and metadata. The canonical
// /api/v1/billing/paystack/webhook verifies the user and charge before mutating
// any subscription state.
router.post('/payment/paystack', (req, res) => {
    res.status(410).json({
        success: false,
        message: 'This webhook is retired. Use /api/v1/billing/paystack/webhook.'
    });
});

module.exports = router;
