const BillingSchedule = require('../models/BillingSchedule');
const Subscription = require('../models/Subscription');
const flw = require('../config/flutterwave');
const { TRIAL_DAYS } = require('../config/trial');
const { planAmountCents, normalizeBillingInterval, periodEndFrom } = require('./billingPricing');
const { scheduleFirstCharge: createFirstChargeSchedule } = require('./firstChargeSchedule');
const paymentLedger = require('./paymentLedger');

const CURRENCY_COUNTRY = {
    NGN: 'NG',
    ZAR: 'ZA',
    KES: 'KE',
    GHS: 'GH',
    USD: 'US',
};

function countryForCurrency(currency = 'USD') {
    return CURRENCY_COUNTRY[String(currency || 'USD').toUpperCase()] || 'US';
}

function resolveScheduleAmountMinor(tier, options = {}) {
    if (Number.isFinite(Number(options.amountMinor)) && Number(options.amountMinor) > 0) {
        return Number(options.amountMinor);
    }
    return planAmountCents(tier);
}

/**
 * Schedule first charge when the trial ends
 */
async function scheduleFirstCharge(userId, subscriptionId, cardAddedAt, tier = 'pro', options = {}) {
    const firstChargeTime = new Date(cardAddedAt.getTime() + (TRIAL_DAYS * 24 * 60 * 60 * 1000));
    const billingSchedule = await createFirstChargeSchedule({
        userId,
        subscriptionId,
        cardAddedAt,
        tier,
        provider: 'flutterwave',
        currency: options.currency || 'USD',
        interval: options.interval || 'monthly',
        amountMinor: options.amountMinor,
    });

    console.log(`✓ First charge scheduled for user ${userId} at ${firstChargeTime}`);
    return billingSchedule;
}

/**
 * Schedule second charge (one billing period after first charge)
 */
async function scheduleSecondCharge(userId, subscriptionId, firstChargeDate, tier = 'pro', options = {}) {
    const interval = normalizeBillingInterval(options.interval || 'monthly');
    const secondChargeTime = periodEndFrom(firstChargeDate, interval);
    const currency = String(options.currency || 'USD').toUpperCase();

    const billingSchedule = new BillingSchedule({
        userId,
        subscriptionId,
        provider: 'flutterwave',
        chargeType: 'second_charge',
        scheduledFor: secondChargeTime,
        amount: resolveScheduleAmountMinor(tier, options),
        currency,
        interval,
        tier,
        status: 'pending'
    });

    await billingSchedule.save();
    console.log(`✓ Second charge scheduled for user ${userId} at ${secondChargeTime}`);
    return billingSchedule;
}

/**
 * Schedule recurring charge (monthly or yearly)
 */
async function scheduleRecurringCharge(userId, subscriptionId, lastChargeDate, tier = 'pro', options = {}) {
    const interval = normalizeBillingInterval(options.interval || 'monthly');
    const nextChargeTime = periodEndFrom(lastChargeDate, interval);
    const currency = String(options.currency || 'USD').toUpperCase();

    const billingSchedule = new BillingSchedule({
        userId,
        subscriptionId,
        provider: 'flutterwave',
        chargeType: 'recurring',
        scheduledFor: nextChargeTime,
        amount: resolveScheduleAmountMinor(tier, options),
        currency,
        interval,
        tier,
        status: 'pending'
    });

    await billingSchedule.save();
    console.log(`✓ Recurring charge scheduled for user ${userId} at ${nextChargeTime}`);
    return billingSchedule;
}

/**
 * Process a scheduled charge using Flutterwave
 */
async function processCharge(billingSchedule) {
    let subscription = null;
    try {
        console.log(`Processing ${billingSchedule.chargeType} for user ${billingSchedule.userId}...`);

        subscription = await Subscription.findById(billingSchedule.subscriptionId);
        if (!subscription) {
            throw new Error('Subscription not found');
        }

        const customerId = subscription.customerId;
        const paymentToken = subscription.paymentId;

        if (!customerId || !paymentToken) {
            throw new Error('Customer ID or payment token not found');
        }

        const currency = String(
            billingSchedule.currency || subscription.pricing?.currency || 'USD'
        ).toUpperCase();
        const interval = normalizeBillingInterval(
            billingSchedule.interval || subscription.pricing?.interval || 'monthly'
        );
        const tier = billingSchedule.tier || subscription.tier || 'pro';
        const txRef = `charge_${billingSchedule._id}`;

        const payload = {
            token: paymentToken,
            currency,
            country: countryForCurrency(currency),
            amount: billingSchedule.amount / 100,
            email: subscription.email || 'customer@buildershq.com',
            tx_ref: txRef,
            narration: `BuildrsHQ ${billingSchedule.chargeType.replace('_', ' ')}`,
        };

        const response = await flw.Tokenized.charge(payload);

        if (response.status === 'success') {
            const now = new Date();
            const nextPeriodEnd = periodEndFrom(now, interval);

            billingSchedule.provider = 'flutterwave';
            billingSchedule.status = 'completed';
            billingSchedule.flutterwaveTransactionId = response.data.id;
            billingSchedule.providerStatus = response.data.status || null;
            billingSchedule.completedAt = now;
            await billingSchedule.save();

            subscription.startDate = subscription.startDate || now;
            subscription.endDate = nextPeriodEnd;
            subscription.nextBillingDate = nextPeriodEnd;
            if (typeof subscription.upgradeTo === 'function') {
                subscription.upgradeTo(tier);
            }

            if (billingSchedule.chargeType === 'first_charge') {
                subscription.firstChargeAt = now;
                subscription.firstChargeCompleted = true;
                subscription.billingCycle = 1;
                subscription.status = 'active';
                await subscription.save();

                await scheduleSecondCharge(
                    billingSchedule.userId,
                    billingSchedule.subscriptionId,
                    now,
                    tier,
                    { currency, interval, amountMinor: billingSchedule.amount }
                );
            } else {
                subscription.billingCycle = (subscription.billingCycle || 0) + 1;
                subscription.status = 'active';
                await subscription.save();

                await scheduleRecurringCharge(
                    billingSchedule.userId,
                    billingSchedule.subscriptionId,
                    now,
                    tier,
                    { currency, interval, amountMinor: billingSchedule.amount }
                );
            }

            await paymentLedger.recordFromWebhook({
                eventId: `flutterwave:${response.data.id || txRef}`,
                type: 'charge.completed',
                provider: 'flutterwave',
                userId: String(billingSchedule.userId),
                plan: tier,
                interval,
                status: 'active',
                customerId: subscription.customerId || null,
                subscriptionId: txRef,
                currency,
                amountMinor: billingSchedule.amount,
                ledger: {
                    chargeId: response.data.id ? String(response.data.id) : txRef,
                    grossMinor: billingSchedule.amount,
                    paymentMethod: 'card',
                    customerEmail: subscription.email || null,
                },
            });

            console.log(`✓ Successfully processed ${billingSchedule.chargeType} for user ${billingSchedule.userId}`);
            return { success: true, data: response.data };
        }

        billingSchedule.provider = 'flutterwave';
        billingSchedule.providerStatus = (response.data && response.data.status) || null;
        throw new Error(response.message || 'Charge failed');
    } catch (error) {
        console.error(`✗ Charge failed for user ${billingSchedule.userId}:`, error.message);

        billingSchedule.provider = 'flutterwave';
        billingSchedule.status = 'failed';
        billingSchedule.error = error.message;
        billingSchedule.attempts += 1;
        await billingSchedule.save();

        const sub = subscription || await Subscription.findById(billingSchedule.subscriptionId);
        if (sub) {
            sub.status = 'past_due';
            await sub.save();

            await paymentLedger.recordFromWebhook({
                eventId: `flutterwave:fail:${billingSchedule._id}:${billingSchedule.attempts}`,
                type: 'charge.completed',
                provider: 'flutterwave',
                userId: String(sub.userId || billingSchedule.userId),
                plan: billingSchedule.tier || sub.tier || 'pro',
                interval: billingSchedule.interval || sub.pricing?.interval || 'monthly',
                status: 'past_due',
                customerId: sub.customerId || null,
                subscriptionId: `charge_${billingSchedule._id}`,
                currency: String(billingSchedule.currency || sub.pricing?.currency || 'USD').toUpperCase(),
                amountMinor: billingSchedule.amount,
                ledger: {
                    chargeId: `charge_${billingSchedule._id}`,
                    grossMinor: billingSchedule.amount,
                    paymentMethod: 'card',
                    failureReason: error.message,
                },
            });
        }

        return { success: false, error: error.message };
    }
}

/**
 * Process all scheduled charges that are due
 */
async function processScheduledCharges() {
    try {
        const now = new Date();
        const oneMinuteFromNow = new Date(now.getTime() + (60 * 1000));

        const dueCharges = await BillingSchedule.find({
            status: 'pending',
            provider: 'flutterwave',
            scheduledFor: { $lte: oneMinuteFromNow }
        });

        console.log(`Found ${dueCharges.length} charges to process`);

        let claimedCount = 0;
        for (const charge of dueCharges) {
            const claimed = await BillingSchedule.findOneAndUpdate(
                { _id: charge._id, status: 'pending' },
                { status: 'processing', lastAttempt: new Date() },
                { new: true }
            );
            if (!claimed) continue;
            claimedCount += 1;
            await processCharge(claimed);
        }

        return { processed: claimedCount };
    } catch (error) {
        console.error('Error processing scheduled charges:', error);
        throw error;
    }
}

/**
 * Cancel all pending charges for a user
 */
async function cancelUserCharges(userId) {
    try {
        const result = await BillingSchedule.updateMany(
            { userId, status: 'pending' },
            { status: 'cancelled' }
        );

        console.log(`✓ Canceled ${result.modifiedCount} pending charges for user ${userId}`);
        return result;
    } catch (error) {
        console.error('Error canceling charges:', error);
        throw error;
    }
}

module.exports = {
    scheduleFirstCharge,
    scheduleSecondCharge,
    scheduleRecurringCharge,
    processCharge,
    processScheduledCharges,
    cancelUserCharges
};
