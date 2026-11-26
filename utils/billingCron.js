const cron = require('node-cron');
const mongoose = require('mongoose');
const PaystackScheduler = require('./paystackScheduler');
const StripeBillingScheduler = require('./billingScheduler');
const FlutterwaveScheduler = require('./flutterwaveScheduler');
const { reapStaleAgentExecutions } = require('./agentExecutionReaper');

// Trial lifecycle scan bounds (audit finding: unbounded trial scan).
// Reminders only start 3 days out, so trials ending later need no work this
// minute; the batch cap bounds the worst-case per-tick work. Anything left
// over is picked up by the next minute's run (leader-locked, so ticks never
// scan in parallel). Sorted by trialEndsAt so the most urgent rows go first.
const TRIAL_REMINDER_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;
const TRIAL_LIFECYCLE_BATCH = parseInt(process.env.TRIAL_LIFECYCLE_BATCH, 10) || 200;

/**
 * Billing Cron Jobs
 * Processes scheduled charges every minute
 * 
 * Made resilient so it NEVER disrupts the server:
 * - Waits for MongoDB connection before processing
 * - Skips gracefully when payment providers are not configured
 * - Never throws unhandled errors that could crash the process
 */
class BillingCron {
    static start() {
        // Run every minute to check for due charges; keep reference for stop
        if (this._task) {
            this._task.destroy();
        }

        this._task = cron.schedule('* * * * *', async () => {
            // Single-leader: with N instances only one processes charges per
            // minute (plus atomic per-charge claims as the second line).
            // Without Redis this instance is the leader (current behavior).
            const { withLeadership } = require('./redis');
            const outcome = await withLeadership('billing-cron', 55000, async () => {
            try {
                // Don't run if MongoDB isn't connected yet
                if (mongoose.connection.readyState !== 1) {
                    console.log('⏳ Billing cron: MongoDB not connected yet, skipping this run');
                    return;
                }

                // Process Paystack charges if configured
                if (process.env.PAYSTACK_SECRET_KEY) {
                    console.log('Running billing cron job (Paystack)...');
                    try {
                        const result = await PaystackScheduler.processScheduledCharges();
                        if (result.processed > 0) {
                            console.log(`✓ Processed ${result.processed} Paystack charges`);
                        }
                    } catch (error) {
                        console.error('Paystack cron error (non-fatal):', error.message);
                    }
                }

                // Process Flutterwave charges if configured
                if (process.env.FLUTTERWAVE_SECRET_KEY) {
                    console.log('Running billing cron job (Flutterwave)...');
                    try {
                        const result = await FlutterwaveScheduler.processScheduledCharges();
                        if (result.processed > 0) {
                            console.log(`✓ Processed ${result.processed} Flutterwave charges`);
                        }
                    } catch (error) {
                        console.error('Flutterwave cron error (non-fatal):', error.message);
                    }
                }

                // Process Stripe charges
                if (process.env.STRIPE_SECRET_KEY) {
                    console.log('Processing Stripe billing cron...');
                    try {
                        const stripeResults = await StripeBillingScheduler.processDueCharges();
                        if (stripeResults.length > 0) {
                            console.log(`✓ Processed ${stripeResults.length} Stripe charges`);
                        }
                    } catch (error) {
                        console.error('Stripe cron error (non-fatal):', error.message);
                    }

                    // Reap rows stuck in `processing` (crashed mid-charge). Never
                    // retried blindly — reconciled against the provider first.
                    try {
                        const reaped = await StripeBillingScheduler.reapStuckCharges();
                        if (reaped.scanned > 0) {
                            console.log(
                                `✓ Billing reaper: ${reaped.completed} completed, ${reaped.failed} failed, ${reaped.pending} unresolved`
                            );
                        }
                    } catch (error) {
                        console.error('Billing reaper error (non-fatal):', error.message);
                    }
                }

                try {
                    const reapedExecutions = await reapStaleAgentExecutions();
                    if (reapedExecutions.reaped > 0) {
                        console.log(`✓ Agent execution reaper: ${reapedExecutions.reaped} stalled run(s) marked failed`);
                    }
                } catch (error) {
                    console.error('Agent execution reaper error (non-fatal):', error.message);
                }

                // Trial lifecycle checks: find trials that have expired or are in last day
                try {
                    await this.checkTrialLifecycle();
                } catch (error) {
                    console.error('Trial lifecycle check error (non-fatal):', error.message);
                }
            } catch (error) {
                // Never let the cron job crash the server
                console.error('Billing cron error (non-fatal):', error.message);
            }
            });
            if (outcome && outcome.skipped) {
                console.log('⏭️ Billing cron: another instance holds leadership, skipping this run');
            }
        });

        console.log('✓ Billing cron job started - checking for due charges every minute');
    }

    /**
     * Check trial lifecycle: send reminders, auto-downgrade expired trials
     */
    static async checkTrialLifecycle() {
        const Subscription = require('../models/Subscription');
        const emailService = require('./emailServiceResend');

        // Only trials that can need action this tick: expired, or inside the
        // 3-day reminder window. Unbounded status-only scans loaded every
        // active trial into memory here once a minute.
        const activeTrials = await Subscription.find({
            status: 'trial',
            trialEndsAt: { $lte: new Date(Date.now() + TRIAL_REMINDER_WINDOW_MS) }
        })
            .populate('userId', 'email fullName')
            .sort({ trialEndsAt: 1 })
            .limit(TRIAL_LIFECYCLE_BATCH);

        if (activeTrials.length === TRIAL_LIFECYCLE_BATCH) {
            console.warn(
                `Trial lifecycle scan hit its ${TRIAL_LIFECYCLE_BATCH}-row batch cap; remaining trials will be handled next tick`
            );
        }

        for (const subscription of activeTrials) {
            try {
                const user = subscription.userId;
                if (!user) continue;

                const daysLeft = subscription.getTrialDaysLeft();
                const isExpired = subscription.isTrialExpired();

                // Handle expired trials - auto downgrade
                if (isExpired) {
                    subscription.status = 'expired';
                    subscription.upgradeTo('developer');
                    await subscription.save();

                    // Send trial expired email
                    try {
                        await emailService.sendTrialExpiredEmail(user.email, user.fullName);
                        console.log(`Trial expired email sent to ${user.email}`);
                    } catch (emailError) {
                        console.error('Trial expired email error:', emailError);
                    }

                    console.log(`Auto-downgraded user ${user.email} from trial to developer tier (trial expired)`);
                    continue;
                }

                // Send reminder on last day (once)
                const reminderKey = `trialReminder_${daysLeft}`;
                if (daysLeft <= 3 && !subscription.metadata?.[reminderKey]) {
                    try {
                        await emailService.sendTrialReminderEmail(user.email, user.fullName, daysLeft);
                        subscription.metadata = { ...subscription.metadata, [reminderKey]: true };
                        await subscription.save();
                        console.log(`Trial reminder (${daysLeft} days left) sent to ${user.email}`);
                    } catch (emailError) {
                        console.error('Trial reminder email error:', emailError);
                    }
                }
            } catch (error) {
                console.error(`Trial check error for subscription ${subscription._id}:`, error.message);
            }
        }
    }

    /**
     * Process charges immediately (for testing)
     */
    static async processNow() {
        console.log('Processing charges immediately...');
        
        const results = [];
        
        // Process Paystack
        if (process.env.PAYSTACK_SECRET_KEY) {
            console.log('Processing Paystack charges...');
            const paystackResult = await PaystackScheduler.processScheduledCharges();
            results.push({ provider: 'paystack', ...paystackResult });
        }
        
        // Process Flutterwave
        if (process.env.FLUTTERWAVE_SECRET_KEY) {
            console.log('Processing Flutterwave charges...');
            const flutterwaveResult = await FlutterwaveScheduler.processScheduledCharges();
            results.push({ provider: 'flutterwave', ...flutterwaveResult });
        }
        
        // Process Stripe
        console.log('Processing Stripe charges...');
        const stripeResult = await StripeBillingScheduler.processDueCharges();
        results.push({ provider: 'stripe', processed: stripeResult.length, results: stripeResult });
        
        return results;
    }

    static stop() {
        if (this._task) {
            try {
                this._task.destroy();
            } catch (e) {
                // ignore
            }
            this._task = null;
        }
    }
}

module.exports = BillingCron;