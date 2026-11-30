const BillingSchedule = require('../models/BillingSchedule');
const Subscription = require('../models/Subscription');
const paystack = require('../config/paystack');
const flutterwave = require('../config/flutterwave');

// A charge row left in `processing` longer than this crashed (or lost its
// worker) between the atomic claim and the completion write. The reaper
// reconciles those rows against the rail that created them instead of blindly
// retrying them.
const STUCK_PROCESSING_MS = parseInt(process.env.BILLING_STUCK_PROCESSING_MS, 10) || 30 * 60 * 1000;
const STUCK_REAP_BATCH = parseInt(process.env.BILLING_STUCK_REAP_BATCH, 10) || 100;
const PAYSTACK_PENDING_STATUSES = new Set(['pending', 'ongoing', 'processing', 'queued']);
const FLUTTERWAVE_PENDING_STATUSES = new Set(['pending', 'processing', 'new', 'ongoing', 'queued']);
const FLUTTERWAVE_SUCCESS_STATUSES = new Set(['successful', 'success', 'completed']);
const KNOWN_PROVIDERS = new Set(['paystack', 'flutterwave']);

/**
 * Shared stuck-charge reaper and cancellation helper for active payment rails
 * (Paystack and Flutterwave).
 */
class BillingScheduler {
    /**
     * Reap charges stuck in `processing` — a crash between the atomic claim
     * and the status write leaves a row there forever, silently blocking the
     * subscription it belongs to. Blindly re-running it could double-charge,
     * so each row is reconciled against the provider that created it:
     *
     * Paystack:
     * - verify by stored reference (or deterministic `bs-<scheduleId>`) -> success/pending/failed
     * - no reference can be verified -> failed + ops note
     *
     * Flutterwave:
     * - verify by stored transaction id -> successful/pending/failed
     * - transaction id was never persisted -> failed + ops note
     *
     * No provider is ever charged from this path, so a reap cannot double-charge.
     */
    static async reapStuckCharges(options = {}) {
        const stuckMs = options.stuckMs ?? STUCK_PROCESSING_MS;
        const limit = options.limit ?? STUCK_REAP_BATCH;

        const stuck = await BillingSchedule.find({
            status: 'processing',
            lastAttempt: { $lt: new Date(Date.now() - stuckMs) }
        }).limit(limit);

        const summary = { scanned: stuck.length, completed: 0, failed: 0, pending: 0 };

        for (const schedule of stuck) {
            try {
                const outcome = await this.reconcileStuckCharge(schedule);
                summary[outcome] += 1;
            } catch (error) {
                summary.pending += 1;
                console.error(
                    `Billing reaper: reconciliation failed for schedule ${schedule._id}:`,
                    error.message
                );
            }
        }

        if (summary.scanned > 0) {
            console.log(
                `Billing reaper: scanned ${summary.scanned}, completed ${summary.completed}, failed ${summary.failed}, still pending ${summary.pending}`
            );
        }

        return summary;
    }

    static paystackReferenceFor(schedule) {
        return schedule.paystackReference || `bs-${String(schedule._id)}`;
    }

    static flutterwaveTxRefFor(schedule) {
        return `charge_${String(schedule._id)}`;
    }

    static providerForSchedule(schedule) {
        if (schedule.provider && KNOWN_PROVIDERS.has(String(schedule.provider).toLowerCase())) {
            return String(schedule.provider).toLowerCase();
        }
        if (schedule.paystackReference) return 'paystack';
        if (schedule.flutterwaveTransactionId) return 'flutterwave';
        return 'paystack';
    }

    static async resolveProviderForSchedule(schedule) {
        const inferred = this.providerForSchedule(schedule);
        const ambiguous =
            !schedule.provider &&
            !schedule.paystackReference &&
            !schedule.flutterwaveTransactionId;

        if (ambiguous && schedule.subscriptionId) {
            try {
                const query = Subscription.findById(schedule.subscriptionId);
                const subscription =
                    query && typeof query.select === 'function'
                        ? await query.select('paymentProvider')
                        : await query;
                const subscriptionProvider =
                    subscription && subscription.paymentProvider
                        ? String(subscription.paymentProvider).toLowerCase()
                        : null;
                if (subscriptionProvider && KNOWN_PROVIDERS.has(subscriptionProvider)) {
                    return subscriptionProvider;
                }
            } catch (error) {
                console.warn(
                    `Billing reaper: could not resolve provider for schedule ${schedule._id} from its subscription:`,
                    error.message
                );
            }
        }

        return inferred;
    }

    static async reconcileStuckCharge(schedule) {
        if (schedule.status && schedule.status !== 'processing') {
            if (schedule.status === 'completed') return 'completed';
            if (schedule.status === 'failed') return 'failed';
            return 'pending';
        }

        const provider = await this.resolveProviderForSchedule(schedule);

        if (provider === 'flutterwave') return this.reconcileFlutterwaveCharge(schedule);
        return this.reconcilePaystackCharge(schedule);
    }

    static async reconcilePaystackCharge(schedule) {
        schedule.provider = 'paystack';
        const reference = this.paystackReferenceFor(schedule);
        if (!reference) {
            return this.failStuckSchedule(
                schedule,
                'no Paystack reference available to verify',
                'paystack'
            );
        }

        let response;
        try {
            response = await paystack.transaction.verify({ reference });
        } catch (error) {
            if (this.isNonRetryableProviderError(error)) {
                return this.failStuckSchedule(
                    schedule,
                    `Paystack could not verify reference ${reference}: ${error.message}`,
                    'paystack'
                );
            }
            throw error;
        }

        const data = (response && response.data) || {};
        const status = data.status ? String(data.status).toLowerCase() : null;
        const actualReference = data.reference || reference;

        schedule.providerStatus = status || 'unknown';
        schedule.paystackReference = actualReference;

        if (status === 'success') {
            return this.completeReconciledSchedule(
                schedule,
                'paystack',
                `Paystack reference ${actualReference}`
            );
        }

        if (PAYSTACK_PENDING_STATUSES.has(status)) {
            return 'pending';
        }

        if (!status) {
            const detail = response && response.message ? `: ${response.message}` : '';
            return this.failStuckSchedule(
                schedule,
                `Paystack verify returned no transaction status for reference ${reference}${detail}`,
                'paystack'
            );
        }

        return this.failStuckSchedule(
            schedule,
            `Paystack transaction ${actualReference} is ${status}`,
            'paystack'
        );
    }

    static async reconcileFlutterwaveCharge(schedule) {
        schedule.provider = 'flutterwave';
        const transactionId = schedule.flutterwaveTransactionId || null;

        if (!transactionId) {
            return this.failStuckSchedule(
                schedule,
                `Flutterwave transaction id was not persisted (expected tx_ref ${this.flutterwaveTxRefFor(schedule)}); the configured client can only verify by id`,
                'flutterwave'
            );
        }

        let response;
        try {
            response = await flutterwave.Transaction.verify({ id: transactionId });
        } catch (error) {
            if (this.isNonRetryableProviderError(error)) {
                return this.failStuckSchedule(
                    schedule,
                    `Flutterwave could not verify transaction ${transactionId}: ${error.message}`,
                    'flutterwave'
                );
            }
            throw error;
        }

        const data = (response && response.data) || {};
        const status = data.status ? String(data.status).toLowerCase() : null;
        const actualId = data.id != null ? String(data.id) : String(transactionId);

        schedule.providerStatus = status || 'unknown';
        schedule.flutterwaveTransactionId = actualId;

        if (status && FLUTTERWAVE_SUCCESS_STATUSES.has(status)) {
            return this.completeReconciledSchedule(
                schedule,
                'flutterwave',
                `Flutterwave transaction ${actualId}`
            );
        }

        if (FLUTTERWAVE_PENDING_STATUSES.has(status)) {
            return 'pending';
        }

        if (!status) {
            const detail = response && response.message ? `: ${response.message}` : '';
            return this.failStuckSchedule(
                schedule,
                `Flutterwave verify returned no transaction status for id ${transactionId}${detail}`,
                'flutterwave'
            );
        }

        return this.failStuckSchedule(
            schedule,
            `Flutterwave transaction ${actualId} is ${status}`,
            'flutterwave'
        );
    }

    static async completeReconciledSchedule(schedule, provider, detail) {
        schedule.provider = provider;
        schedule.status = 'completed';
        schedule.completedAt = schedule.completedAt || new Date();
        schedule.reconciledAt = new Date();
        await schedule.save();

        console.warn(
            `Billing reaper: schedule ${schedule._id} was actually charged (${detail}) but never completed — marked completed; verify the subscription state manually.`
        );
        return 'completed';
    }

    static isNonRetryableProviderError(error) {
        if (!error) return false;
        if (/not configured/i.test(error.message || '')) return true;
        const status = error.response && error.response.status;
        return status === 400 || status === 401 || status === 403 || status === 404;
    }

    static async failStuckSchedule(
        schedule,
        reason = 'no successful charge confirmed',
        provider = this.providerForSchedule(schedule)
    ) {
        schedule.provider = provider;
        schedule.status = 'failed';
        schedule.error = `Stuck in processing; ${reason} (reaped for manual review)`;
        schedule.reconciledAt = new Date();
        await schedule.save();

        console.warn(
            `Billing reaper: ${provider} schedule ${schedule._id} could not be confirmed as charged (${reason}) — marked failed for manual review; it will not be retried automatically.`
        );
        return 'failed';
    }

    /**
     * Cancel all pending charges for a user
     */
    static async cancelUserCharges(userId) {
        const result = await BillingSchedule.updateMany(
            { userId, status: 'pending' },
            { status: 'cancelled', cancelledAt: new Date() }
        );

        console.log(`Canceled ${result.modifiedCount} pending charges for user ${userId}`);
        return result;
    }
}

module.exports = BillingScheduler;
