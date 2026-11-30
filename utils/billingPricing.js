// Canonical self-serve pricing, derived from Subscription.tierConfigs and
// docs/regionalPricing.json so checkout routes and schedulers stay in sync.
const Subscription = require('../models/Subscription');
const { loadTable, resolvePrice } = require('../config/regionalPricing');

const PAID_TIERS = new Set(['pro', 'pro_plus', 'team_standard', 'team_premium']);
const DEFAULT_TIER = 'pro';

const SUPPORTED_PROVIDER_CURRENCIES = {
    paystack: new Set(['NGN', 'USD', 'GHS', 'ZAR', 'KES']),
    flutterwave: new Set(['USD', 'ZAR', 'KES', 'GHS']),
};

const DEFAULT_PROVIDER_CURRENCY = {
    paystack: 'NGN',
    flutterwave: 'USD',
};

const TRIAL_VERIFICATION_MINOR = {
    NGN: 10000, // ₦100 refundable/verification card check
    USD: 100,   // $1.00 card check (Flutterwave rejects amounts under 1)
    GHS: 100,   // GH₵1 card check
    ZAR: 1000,  // R10 card check
    KES: 10000, // KSh100 card check
};

function planAmount(tier) {
    const config = Subscription.tierConfigs[tier] || Subscription.tierConfigs[DEFAULT_TIER];
    return config.amount;
}

function planAmountCents(tier) {
    return Math.round(planAmount(tier) * 100);
}

function isSupportedInterval(interval) {
    if (interval == null || interval === '') return true;
    const norm = String(interval).toLowerCase();
    return ['monthly', 'month', 'yearly', 'year', 'annual'].includes(norm);
}

function normalizeBillingInterval(interval) {
    const norm = String(interval || 'monthly').toLowerCase();
    if (norm === 'yearly' || norm === 'year' || norm === 'annual') return 'yearly';
    return 'monthly';
}

function isSupportedMode(mode) {
    if (mode == null || mode === '') return true;
    const norm = String(mode).toLowerCase();
    return norm === 'immediate' || norm === 'trial';
}

function normalizeCheckoutMode(mode, fallback = 'immediate') {
    if (mode == null || mode === '') return fallback;
    return String(mode).toLowerCase() === 'trial' ? 'trial' : 'immediate';
}

function trialVerificationChargeMinor(currency = 'USD') {
    const cur = String(currency || 'USD').toUpperCase();
    return TRIAL_VERIFICATION_MINOR[cur] || TRIAL_VERIFICATION_MINOR.USD;
}

function periodEndFrom(startDate = new Date(), interval = 'monthly') {
    const end = new Date(startDate);
    if (normalizeBillingInterval(interval) === 'yearly') {
        end.setFullYear(end.getFullYear() + 1);
    } else {
        end.setMonth(end.getMonth() + 1);
    }
    return end;
}

/**
 * Resolve server-side amount & currency for a checkout request.
 * Never trusts client-supplied amounts.
 */
function resolveCheckoutPricing({ tier = DEFAULT_TIER, interval = 'monthly', currency, provider = 'flutterwave' } = {}) {
    if (!PAID_TIERS.has(tier)) return null;
    if (!isSupportedInterval(interval)) return null;
    const normalizedInterval = normalizeBillingInterval(interval);
    const prov = String(provider || 'flutterwave').toLowerCase();
    const allowed = SUPPORTED_PROVIDER_CURRENCIES[prov] || SUPPORTED_PROVIDER_CURRENCIES.flutterwave;
    const defaultCur = DEFAULT_PROVIDER_CURRENCY[prov] || 'USD';
    const requestedCur = currency ? String(currency).toUpperCase() : defaultCur;
    const targetCurrency = allowed.has(requestedCur) ? requestedCur : defaultCur;

    let priced = null;
    try {
        priced = resolvePrice(tier, targetCurrency);
    } catch {
        priced = null;
    }

    const monthlyAmount = priced && priced.amount != null ? priced.amount : planAmount(tier);
    const resolvedCurrency = priced && priced.amount != null ? priced.currency : 'USD';

    let amount = monthlyAmount;
    if (normalizedInterval === 'yearly') {
        if (resolvedCurrency === 'USD') {
            // Matches buildrs-frontend/lib/plans.js 20% annual savings ($192/$576/$384/$1152)
            amount = Math.round(monthlyAmount * 12 * 0.8);
        } else {
            let annualMultiple = 10;
            try {
                annualMultiple = loadTable().annual_multiple || 10;
            } catch {
                annualMultiple = 10;
            }
            amount = Math.round(monthlyAmount * annualMultiple);
        }
    }

    const verificationMinor = trialVerificationChargeMinor(resolvedCurrency);
    return {
        tier,
        interval: normalizedInterval,
        currency: resolvedCurrency,
        monthlyAmount,
        amount,
        amountMinor: Math.round(amount * 100),
        verificationMinor,
        verificationMajor: verificationMinor / 100,
    };
}

module.exports = {
    PAID_TIERS,
    DEFAULT_TIER,
    SUPPORTED_PROVIDER_CURRENCIES,
    DEFAULT_PROVIDER_CURRENCY,
    planAmount,
    planAmountCents,
    isSupportedInterval,
    normalizeBillingInterval,
    isSupportedMode,
    normalizeCheckoutMode,
    trialVerificationChargeMinor,
    periodEndFrom,
    resolveCheckoutPricing,
};
