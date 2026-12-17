const mongoose = require('mongoose');
const Subscription = require('../models/Subscription');
const Entitlement = require('../server/models/EntitlementModel');
const paymentLedger = require('./paymentLedger');
const {
    PAID_TIERS,
    DEFAULT_TIER,
    normalizeBillingInterval,
    periodEndFrom,
    planAmountCents,
    resolveCheckoutPricing,
} = require('./billingPricing');
const { TRIAL_DAYS } = require('../config/trial');

/**
 * Determine if the user is eligible to start the free trial.
 * Only checks DB when connected so unit tests without a DB connection never hang.
 */
async function checkTrialEligibility(userId) {
    if (mongoose.connection.readyState !== 1) {
        return { eligible: true };
    }
    const existing = await Subscription.findOne({ userId });
    if (!existing) return { eligible: true };
    if (existing.tier !== 'developer' && ['active', 'trial', 'past_due'].includes(existing.status)) {
        return {
            eligible: false,
            reason: 'Trial is only available on new subscriptions. Existing paid accounts upgrade immediately.',
        };
    }
    if (existing.trialStartedAt || existing.cardAddedAt) {
        return {
            eligible: false,
            reason: `You have already used your ${TRIAL_DAYS}-day free trial on this account.`,
        };
    }
    return { eligible: true };
}

/**
 * Shared activation helper used by Paystack & Flutterwave /verify and webhook handlers.
 * Handles both `trial` (card check + 14-day trial + first_charge schedule) and
 * `immediate` (instant paid activation + period dates + recurring renewal + Payment ledger).
 */
async function activateCheckoutSubscription({
    userId,
    user,
    provider,
    plan = DEFAULT_TIER,
    interval = 'monthly',
    currency = 'USD',
    mode = 'trial',
    paidMinor,
    paymentId,
    customerId,
    reference,
    transactionId,
    eventId,
    paymentMethod = 'card',
    scheduler,
}) {
    const tier = PAID_TIERS.has(plan) ? plan : DEFAULT_TIER;
    const normalizedInterval = normalizeBillingInterval(interval);
    const resolvedCurrency = String(currency || 'USD').toUpperCase();
    const resolvedPricing = resolveCheckoutPricing({
        tier,
        interval: normalizedInterval,
        currency: resolvedCurrency,
        provider,
    });
    const fullAmountMinor = resolvedPricing ? resolvedPricing.amountMinor : planAmountCents(tier);
    const fullAmountMajor = fullAmountMinor / 100;
    const now = new Date();
    const resolvedEventId =
        eventId || (transactionId || reference ? `${provider}:${transactionId || reference}` : null);

    let subscription = await Subscription.findOne({ userId });

    // Prevent double-activation / double-billingCycle increment when both redirect /verify
    // and asynchronous webhooks deliver the exact same transaction (including bank transfer / USSD).
    if (mongoose.connection.readyState === 1 && subscription && (resolvedEventId || reference)) {
        const Payment = require('../models/Payment');
        const or = [];
        if (resolvedEventId) or.push({ providerEventId: resolvedEventId });
        if (reference) or.push({ provider, providerReference: String(reference), status: 'successful' });
        if (transactionId) or.push({ provider, providerReference: String(transactionId), status: 'successful' });
        if (or.length > 0 && await Payment.exists({ $or: or })) {
            return { subscription, idempotent: true };
        }
    }

    if (subscription && paymentId && subscription.paymentId === paymentId) {
        const sameTier = subscription.tier === tier;
        const sameInterval = (subscription.pricing?.interval || 'monthly') === normalizedInterval;
        const alreadyLive =
            (mode === 'trial' && ['trial', 'active'].includes(subscription.status)) ||
            (mode === 'immediate' && subscription.status === 'active' && sameTier && sameInterval);
        if (alreadyLive) {
            return { subscription, idempotent: true };
        }
    }

    if (!subscription) {
        subscription = new Subscription({
            userId,
            tier,
            status: mode === 'immediate' ? 'active' : 'trial',
            customerId,
            paymentId,
            paymentProvider: provider,
            email: user?.email,
        });
    }

    // Apply tier feature flags and limits first; upgradeTo resets pricing to USD monthly,
    // so apply resolved pricing and dates immediately afterwards.
    if (typeof subscription.upgradeTo === 'function') {
        subscription.upgradeTo(tier);
    } else {
        subscription.tier = tier;
    }

    subscription.paymentProvider = provider;
    if (paymentId) subscription.paymentId = paymentId;
    if (customerId) subscription.customerId = customerId;
    if (user?.email) subscription.email = user.email;
    subscription.cancelAtPeriodEnd = false;
    subscription.pendingTier = undefined;
    subscription.changeEffectiveAt = undefined;
    subscription.pricing = {
        amount: fullAmountMajor,
        currency: resolvedCurrency,
        interval: normalizedInterval,
    };

    if (mode === 'immediate') {
        const periodEnd = periodEndFrom(now, normalizedInterval);
        subscription.status = 'active';
        subscription.isTrialWithCard = false;
        subscription.startDate = subscription.startDate || now;
        subscription.endDate = periodEnd;
        subscription.nextBillingDate = periodEnd;
        subscription.firstChargeCompleted = true;
        subscription.billingCycle = (subscription.billingCycle || 0) + 1;

        await subscription.save();

        if (mongoose.connection.readyState === 1) {
            await Entitlement.findOneAndUpdate(
                { userId },
                {
                    plan: tier,
                    status: 'active',
                    provider,
                    currency: resolvedCurrency,
                    amountMinor: paidMinor ?? fullAmountMinor,
                    currentPeriodEnd: periodEnd,
                    cancelAtPeriodEnd: false,
                    providerCustomerId: customerId ? String(customerId) : null,
                    providerSubscriptionId: reference || (transactionId ? String(transactionId) : null),
                },
                { returnDocument: 'after', upsert: true, setDefaultsOnInsert: true }
            ).catch((err) => {
                console.error('Entitlement upsert failed during activation:', err.message);
            });
        }

        if (paymentId && scheduler && typeof scheduler.scheduleRecurringCharge === 'function') {
            await scheduler.scheduleRecurringCharge(
                userId,
                subscription._id,
                now,
                tier,
                { currency: resolvedCurrency, interval: normalizedInterval, amountMinor: fullAmountMinor }
            );
        }

        await paymentLedger.recordFromWebhook({
            eventId: resolvedEventId || `${provider}:${transactionId || reference || `${userId}:${Date.now()}`}`,
            type: provider === 'paystack' ? 'charge.success' : 'charge.completed',
            provider,
            userId: String(userId),
            plan: tier,
            interval: normalizedInterval,
            status: 'active',
            customerId: customerId ? String(customerId) : null,
            subscriptionId: reference || (transactionId ? String(transactionId) : null),
            currency: resolvedCurrency,
            amountMinor: paidMinor ?? fullAmountMinor,
            ledger: {
                type: 'subscription_payment',
                objectId: transactionId ? String(transactionId) : null,
                chargeId: reference || (transactionId ? String(transactionId) : null),
                grossMinor: paidMinor ?? fullAmountMinor,
                paymentMethod: paymentMethod || 'card',
                customerEmail: user?.email || null,
                customerName: user?.fullName || null,
            },
        });

        await paymentLedger.recordFromWebhook({
        eventId: resolvedEventId || `${provider}:trial:${transactionId || reference || `${userId}:${Date.now()}`}`,
        type: provider === 'paystack' ? 'charge.success' : 'charge.completed',
        provider,
        userId: String(userId),
        plan: tier,
        interval: normalizedInterval,
        status: 'active',
        customerId: customerId ? String(customerId) : null,
        subscriptionId: reference || (transactionId ? String(transactionId) : null),
        currency: resolvedCurrency,
        amountMinor: paidMinor ?? 0,
        ledger: {
            type: 'one_time',
            objectId: transactionId ? String(transactionId) : null,
            chargeId: reference || (transactionId ? String(transactionId) : null),
            grossMinor: paidMinor ?? 0,
            paymentMethod: paymentMethod || 'card',
            customerEmail: user?.email || null,
            customerName: user?.fullName || null,
        },
    });

    return { subscription, idempotent: false };
    }

    // Card-backed trial (length from config/trial.js)
    const trialEndsAt = new Date(now.getTime() + TRIAL_DAYS * 24 * 60 * 60 * 1000);
    subscription.status = 'trial';
    subscription.isTrialWithCard = true;
    subscription.cardAddedAt = now;
    subscription.trialStartedAt = subscription.trialStartedAt || now;
    subscription.trialEndsAt = trialEndsAt;
    subscription.firstChargeCompleted = false;

    await subscription.save();

    if (mongoose.connection.readyState === 1) {
        await Entitlement.findOneAndUpdate(
            { userId },
            {
                plan: tier,
                status: 'trial',
                provider,
                currency: resolvedCurrency,
                amountMinor: fullAmountMinor,
                currentPeriodEnd: trialEndsAt,
                cancelAtPeriodEnd: false,
                providerCustomerId: customerId ? String(customerId) : null,
                providerSubscriptionId: reference || (transactionId ? String(transactionId) : null),
            },
            { returnDocument: 'after', upsert: true, setDefaultsOnInsert: true }
        ).catch((err) => {
            console.error('Entitlement upsert failed during trial activation:', err.message);
        });
    }

    if (scheduler && typeof scheduler.scheduleFirstCharge === 'function') {
        const useLegacyArgs =
            resolvedCurrency === 'USD' &&
            normalizedInterval === 'monthly' &&
            fullAmountMinor === planAmountCents(tier);
        if (useLegacyArgs) {
            await scheduler.scheduleFirstCharge(userId, subscription._id, now, tier);
        } else {
            await scheduler.scheduleFirstCharge(userId, subscription._id, now, tier, {
                currency: resolvedCurrency,
                interval: normalizedInterval,
                amountMinor: fullAmountMinor,
            });
        }
    }

    await paymentLedger.recordFromWebhook({
        eventId: resolvedEventId || `${provider}:trial:${transactionId || reference || `${userId}:${Date.now()}`}`,
        type: provider === 'paystack' ? 'charge.success' : 'charge.completed',
        provider,
        userId: String(userId),
        plan: tier,
        interval: normalizedInterval,
        status: 'active',
        customerId: customerId ? String(customerId) : null,
        subscriptionId: reference || (transactionId ? String(transactionId) : null),
        currency: resolvedCurrency,
        amountMinor: paidMinor ?? 0,
        ledger: {
            type: 'one_time',
            objectId: transactionId ? String(transactionId) : null,
            chargeId: reference || (transactionId ? String(transactionId) : null),
            grossMinor: paidMinor ?? 0,
            paymentMethod: paymentMethod || 'card',
            customerEmail: user?.email || null,
            customerName: user?.fullName || null,
        },
    });

    return { subscription, idempotent: false };
}

module.exports = {
    checkTrialEligibility,
    activateCheckoutSubscription,
};
