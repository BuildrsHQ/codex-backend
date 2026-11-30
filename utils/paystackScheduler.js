const BillingSchedule = require('../models/BillingSchedule');
const Subscription = require('../models/Subscription');
const paystack = require('../config/paystack');
const { TRIAL_DAYS } = require('../config/trial');
const { planAmountCents, normalizeBillingInterval, periodEndFrom } = require('./billingPricing');
const { scheduleFirstCharge } = require('./firstChargeSchedule');
const paymentLedger = require('./paymentLedger');

function resolveScheduleAmountMinor(subscription, tier, options = {}) {
    if (Number.isFinite(Number(options.amountMinor)) && Number(options.amountMinor) > 0) {
        return Number(options.amountMinor);
    }
    if (subscription?.pricing?.amount > 0) {
        return Math.round(subscription.pricing.amount * 100);
    }
    return planAmountCents(tier);
}

class PaystackScheduler {
    /**
     * Schedule first charge (TRIAL_DAYS after card added - when trial ends)
     */
    static async scheduleFirstCharge(userId, subscriptionId, cardAddedAt, tier = 'pro', options = {}) {
        const scheduledFor = new Date(cardAddedAt.getTime() + (TRIAL_DAYS * 24 * 60 * 60 * 1000));
        const billingSchedule = await scheduleFirstCharge({
            userId,
            subscriptionId,
            cardAddedAt,
            tier,
            provider: 'paystack',
            currency: options.currency || 'USD',
            interval: options.interval || 'monthly',
            amountMinor: options.amountMinor,
        });

        console.log(`✓ First charge scheduled for user ${userId} at ${scheduledFor}`);
        return billingSchedule;
    }

    /**
     * Schedule second charge (one billing period after first charge)
     */
    static async scheduleSecondCharge(userId, subscriptionId, firstChargeDate, tier = 'pro', options = {}) {
        const interval = normalizeBillingInterval(options.interval || 'monthly');
        const scheduledFor = periodEndFrom(firstChargeDate, interval);
        const amount = resolveScheduleAmountMinor(null, tier, options);
        const currency = String(options.currency || 'USD').toUpperCase();

        const billingSchedule = new BillingSchedule({
            userId,
            subscriptionId,
            provider: 'paystack',
            chargeType: 'second_charge',
            scheduledFor,
            amount,
            currency,
            interval,
            tier,
            status: 'pending'
        });

        await billingSchedule.save();
        console.log(`✓ Second charge scheduled for user ${userId} at ${scheduledFor}`);
        return billingSchedule;
    }

    /**
     * Schedule recurring charge (monthly or yearly)
     */
    static async scheduleRecurringCharge(userId, subscriptionId, lastChargeDate, tier = 'pro', options = {}) {
        const interval = normalizeBillingInterval(options.interval || 'monthly');
        const scheduledFor = periodEndFrom(lastChargeDate, interval);
        const amount = resolveScheduleAmountMinor(null, tier, options);
        const currency = String(options.currency || 'USD').toUpperCase();

        const billingSchedule = new BillingSchedule({
            userId,
            subscriptionId,
            provider: 'paystack',
            chargeType: 'recurring',
            scheduledFor,
            amount,
            currency,
            interval,
            tier,
            status: 'pending'
        });

        await billingSchedule.save();
        console.log(`✓ Recurring charge scheduled for user ${userId} at ${scheduledFor}`);
        return billingSchedule;
    }

    /**
     * Process a scheduled charge using Paystack
     */
    static async processCharge(billingSchedule) {
        let subscription = null;
        try {
            subscription = await Subscription.findById(billingSchedule.subscriptionId);
            if (!subscription) {
                throw new Error('Subscription not found');
            }

            if (!subscription.paymentId) {
                throw new Error('No authorization code found');
            }

            const User = require('../models/User');
            const user = await User.findById(subscription.userId);
            if (!user) {
                throw new Error('User not found');
            }

            const currency = String(
                billingSchedule.currency || subscription.pricing?.currency || 'USD'
            ).toUpperCase();
            const interval = normalizeBillingInterval(
                billingSchedule.interval || subscription.pricing?.interval || 'monthly'
            );
            const tier = billingSchedule.tier || subscription.tier || 'pro';
            const reference =
                billingSchedule.paystackReference || `bs-${String(billingSchedule._id)}`;

            const response = await paystack.transaction.charge({
                email: user.email,
                amount: billingSchedule.amount,
                authorization_code: subscription.paymentId,
                currency,
                reference,
                metadata: {
                    userId: subscription.userId.toString(),
                    subscriptionId: subscription._id.toString(),
                    scheduleId: billingSchedule._id.toString(),
                    chargeType: billingSchedule.chargeType,
                    plan: tier,
                    interval,
                }
            });

            if (response.status && response.data.status === 'success') {
                const now = new Date();
                const nextPeriodEnd = periodEndFrom(now, interval);

                billingSchedule.provider = 'paystack';
                billingSchedule.status = 'completed';
                billingSchedule.completedAt = now;
                billingSchedule.paystackReference = response.data.reference || reference;
                billingSchedule.providerStatus = response.data.status;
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

                    await this.scheduleSecondCharge(
                        subscription.userId,
                        subscription._id,
                        now,
                        tier,
                        { currency, interval, amountMinor: billingSchedule.amount }
                    );
                } else {
                    subscription.billingCycle = (subscription.billingCycle || 0) + 1;
                    subscription.status = 'active';
                    await subscription.save();

                    await this.scheduleRecurringCharge(
                        subscription.userId,
                        subscription._id,
                        now,
                        tier,
                        { currency, interval, amountMinor: billingSchedule.amount }
                    );
                }

                await paymentLedger.recordFromWebhook({
                    eventId: `paystack:${response.data.id || billingSchedule.paystackReference || reference}`,
                    type: 'charge.success',
                    provider: 'paystack',
                    userId: String(subscription.userId),
                    plan: tier,
                    interval,
                    status: 'active',
                    customerId: subscription.customerId || null,
                    subscriptionId: billingSchedule.paystackReference || reference,
                    currency,
                    amountMinor: billingSchedule.amount,
                    ledger: {
                        chargeId: billingSchedule.paystackReference || reference,
                        grossMinor: billingSchedule.amount,
                        paymentMethod: 'card',
                        customerEmail: user.email,
                        customerName: user.fullName || '',
                    },
                });

                console.log(`✓ Successfully processed ${billingSchedule.chargeType} for user ${subscription.userId}`);
                return { success: true, reference: response.data.reference };
            }

            billingSchedule.provider = 'paystack';
            billingSchedule.providerStatus = (response.data && response.data.status) || null;
            throw new Error(response.message || 'Charge failed');
        } catch (error) {
            console.error(`✗ Charge failed for billing schedule ${billingSchedule._id}:`, error.message);

            billingSchedule.provider = 'paystack';
            billingSchedule.status = 'failed';
            billingSchedule.attempts += 1;
            billingSchedule.error = error.message;
            await billingSchedule.save();

            const sub = subscription || await Subscription.findById(billingSchedule.subscriptionId);
            if (sub && sub.status !== 'past_due') {
                sub.status = 'past_due';
                await sub.save();
                console.log(`✗ Payment failed for user ${sub.userId}, marked past_due`);
            }

            if (sub) {
                await paymentLedger.recordFromWebhook({
                    eventId: `paystack:fail:${billingSchedule._id}:${billingSchedule.attempts}`,
                    type: 'charge.failed',
                    provider: 'paystack',
                    userId: String(sub.userId),
                    plan: billingSchedule.tier || sub.tier || 'pro',
                    interval: billingSchedule.interval || sub.pricing?.interval || 'monthly',
                    status: 'past_due',
                    customerId: sub.customerId || null,
                    subscriptionId: billingSchedule.paystackReference || `bs-${String(billingSchedule._id)}`,
                    currency: String(billingSchedule.currency || sub.pricing?.currency || 'USD').toUpperCase(),
                    amountMinor: billingSchedule.amount,
                    ledger: {
                        chargeId: billingSchedule.paystackReference || `bs-${String(billingSchedule._id)}`,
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
    static async processScheduledCharges() {
        try {
            const now = new Date();
            const dueCharges = await BillingSchedule.find({
                status: 'pending',
                provider: 'paystack',
                scheduledFor: { $lte: new Date(now.getTime() + (60 * 1000)) }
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

                await this.processCharge(claimed);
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
    static async cancelUserCharges(userId) {
        await BillingSchedule.updateMany(
            { userId, status: 'pending' },
            { status: 'cancelled', cancelledAt: new Date() }
        );
        console.log(`✓ Canceled all pending charges for user ${userId}`);
    }
}

module.exports = PaystackScheduler;
