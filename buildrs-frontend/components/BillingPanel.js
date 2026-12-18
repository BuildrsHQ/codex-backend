import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import useAuthStore from '../store/authStore';
import { peekApiCache, subscriptionApi } from '../lib/api';
import { subscribeRealtimeDomain } from '../lib/realtimeClient';
import CheckoutModal from './CheckoutModal';
import PaymentSuccessModal from './PaymentSuccessModal';
import { PLANS, FREE_PLAN, planById, planName, planDirection, yearlySavingsPercent } from '../lib/plans';
import {
  statusMeta,
  renewalCopy,
  cancelCopy,
  downgradeCopy,
  trialProgress,
  formatDate,
} from '../lib/billingCopy';
import {
  AlertTriangle,
  ArrowUpRight,
  CalendarDays,
  Check,
  CreditCard,
  Loader2,
  RotateCcw,
  XCircle,
  Zap,
} from 'lucide-react';

const FREE_TIER = 'developer';

const TIER_META = {
  trial: { label: 'Free trial', tone: 'trial' },
  active: { label: 'Active', tone: 'active' },
  canceling: { label: 'Cancels at period end', tone: 'warning' },
  changing: { label: 'Plan change scheduled', tone: 'warning' },
  past_due: { label: 'Payment failed', tone: 'danger' },
  expired: { label: 'Expired', tone: 'danger' },
  free: { label: 'Free', tone: 'neutral' },
};

const PROVIDER_LABELS = {
  paystack: 'Paystack',
  flutterwave: 'Flutterwave',
  manual: 'Manual',
};

const INTERVAL_LABELS = {
  monthly: 'Monthly',
  yearly: 'Yearly',
  custom: 'Custom',
  trial: 'Trial',
};

const PLAN_TAGS = {
  developer: 'Free',
  pro: 'Popular',
  pro_plus: 'Power users',
  team_standard: 'Collaborate',
  team_premium: 'Best value',
  enterprise: 'Custom',
};

const DURATIONS = {
  monthly: '1 month',
  yearly: '1 year',
  custom: 'Custom',
  trial: 'Trial',
};

const CURRENCY_SYMBOLS = {
  USD: '$',
  NGN: '₦',
  GHS: 'GH₵',
  ZAR: 'R',
  KES: 'KSh',
};

const INVOICE_STATUS_NOTES = {
  successful: '',
  failed: ' · Failed',
  refunded: ' · Refunded',
  partially_refunded: ' · Partial refund',
  pending: ' · Pending',
};

function formatMoney(amount, currency = 'USD') {
  if (amount == null) return 'Custom';
  const cur = String(currency || 'USD').toUpperCase();
  const sym = CURRENCY_SYMBOLS[cur] || `${cur} `;
  const num = Number(amount);
  if (cur === 'NGN' || cur === 'KES') {
    return `${sym}${Math.round(num).toLocaleString('en-US')}`;
  }
  return `${sym}${Number.isInteger(num) ? num.toLocaleString('en-US') : num.toFixed(2)}`;
}

function providerLabel(id) {
  return PROVIDER_LABELS[id] || id || 'Unknown provider';
}

function intervalLabel(interval) {
  return INTERVAL_LABELS[interval] || 'Monthly';
}

function planTitle(id) {
  // The catalog calls the free tier "Free" for checkout, but the billing
  // page has always shown the workspace tier name.
  return id === FREE_TIER ? 'Developer' : planName(id);
}

/**
 * Confirmation dialog for anything destructive about money. Replaces the old
 * `window.confirm`, which could not state consequences: the tab used to promise
 * "you'll lose access at the end of the billing period" while /cancel revoked
 * access immediately.
 */
function BillingConfirmDialog({ copy, busy, onCancel, onConfirm }) {
  if (!copy) return null;
  return (
    <div className="bill-modal-backdrop" role="presentation" onClick={busy ? undefined : onCancel}>
      <div
        className="bill-modal"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="bill-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 id="bill-modal-title" className="bill-modal-title">{copy.title}</h3>
        <p className="bill-modal-body">{copy.body}</p>

        {copy.losses && copy.losses.length > 0 && (
          <ul className="bill-loss-list">
            {copy.losses.map((loss) => (
              <li key={loss.label} className="bill-loss-item">
                <AlertTriangle className="bill-loss-icon" aria-hidden="true" />
                <span className="bill-loss-label">{loss.label}</span>
                <span className="bill-loss-delta">
                  {loss.from} <span aria-hidden="true">&rarr;</span> {loss.to}
                </span>
              </li>
            ))}
          </ul>
        )}

        {copy.effectiveLine && (
          <p className="bill-effective">
            <CalendarDays className="bill-effective-icon" aria-hidden="true" />
            {copy.effectiveLine}
          </p>
        )}

        <div className="bill-modal-actions">
          <button type="button" className="btn-workspace btn-secondary" onClick={onCancel} disabled={busy}>
            Keep my plan
          </button>
          <button
            type="button"
            className={`btn-workspace ${copy.destructive === false ? 'btn-primary' : 'btn-danger'}`}
            onClick={onConfirm}
            disabled={busy}
          >
            {busy && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
            {busy ? 'Working…' : copy.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function BillingPanel({ router, toast }) {
  const subscription = useAuthStore((s) => s.subscription);
  const user = useAuthStore((s) => s.user);
  const setSubscription = useAuthStore((s) => s.setSubscription);

  const cachedSub = peekApiCache('/api/v1/billing/subscription/current');
  const cachedInv = peekApiCache('/api/v1/billing/subscription/invoices')?.invoices;
  const [state, setState] = useState(() => cachedSub?.state || null);
  const [invoices, setInvoices] = useState(() => (Array.isArray(cachedInv) ? cachedInv : []));
  const [loading, setLoading] = useState(() => !cachedSub);
  const hasLoadedRef = useRef(Boolean(cachedSub));
  const [loadError, setLoadError] = useState(null);
  const [busy, setBusy] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [interval, setInterval] = useState('monthly');
  const [checkout, setCheckout] = useState(null);
  const [paymentResult, setPaymentResult] = useState(null);

  const load = useCallback(async ({ forceRefresh = false } = {}) => {
    setLoadError(null);
    if (!hasLoadedRef.current) setLoading(true);
    try {
      const [currentRes, invoicesRes] = await Promise.allSettled([
        forceRefresh ? subscriptionApi.getCurrent({ forceRefresh: true }) : subscriptionApi.getCurrent(),
        forceRefresh ? subscriptionApi.getInvoices({ forceRefresh: true }) : subscriptionApi.getInvoices(),
      ]);
      if (currentRes.status !== 'fulfilled') {
        throw currentRes.reason;
      }
      const data = currentRes.value;
      if (data.subscription) setSubscription(data.subscription);
      // `state` is derived server-side so this view never re-derives billing
      // rules, and can never disagree with them the way the old tab did.
      hasLoadedRef.current = true;
      setState(data.state || null);

      if (invoicesRes.status === 'fulfilled' && Array.isArray(invoicesRes.value?.invoices)) {
        setInvoices(invoicesRes.value.invoices);
      }
    } catch (err) {
      if (!hasLoadedRef.current) setLoadError(err.message || 'Could not load your billing details');
    } finally {
      setLoading(false);
    }
  }, [setSubscription]);

  useEffect(() => {
    load();
    return subscribeRealtimeDomain(['billing', 'subscription', 'notifications'], () => {
      load({ forceRefresh: true });
    });
  }, [load]);

  // Deep link: /billing?upgrade=pro&interval=yearly opens the checkout modal,
  // so pricing CTAs can land on billing instead of the legacy /checkout page.
  useEffect(() => {
    const query = router.query || {};
    if (typeof query.upgrade === 'string' && PLANS.some((p) => p.id === query.upgrade)) {
      setCheckout({
        planId: query.upgrade,
        interval: query.interval === 'yearly' ? 'yearly' : 'monthly',
      });
    }
  }, [router.query]);

  // Provider callbacks land on /payment-success, which verifies the reference
  // and forwards here with ?payment=success|failed|cancelled.
  const clearPaymentQuery = useCallback(() => {
    const { payment, provider, ...rest } = router.query || {};
    router.replace({ pathname: router.pathname, query: rest }, undefined, { shallow: true });
  }, [router]);

  const reportedFailure = useRef(false);
  const reportedCancel = useRef(false);
  const shownResult = useRef(false);
  useEffect(() => {
    const query = router.query || {};
    if (query.payment === 'success' && !shownResult.current) {
      shownResult.current = true;
      let variant = 'payment';
      try {
        const intent = JSON.parse(sessionStorage.getItem('buildrs:checkout-intent') || 'null');
        if (intent && intent.fromTier && intent.fromTier !== 'developer') variant = 'upgrade';
        sessionStorage.removeItem('buildrs:checkout-intent');
      } catch (err) {
        // sessionStorage unavailable (private mode) — the generic variant is fine.
      }
      setPaymentResult({ variant });
    } else if (query.payment === 'failed' && !reportedFailure.current) {
      reportedFailure.current = true;
      toast.error('We could not confirm that payment. Your plan has not changed.');
      clearPaymentQuery();
    } else if (query.payment === 'cancelled' && !reportedCancel.current) {
      reportedCancel.current = true;
      if (typeof toast.info === 'function') {
        toast.info('Payment cancelled. Your plan has not changed.');
      } else {
        toast.error('Payment cancelled. Your plan has not changed.');
      }
      clearPaymentQuery();
    }
  }, [router.query, toast, clearPaymentQuery]);

  // Dropping the query flag keeps a refresh from re-opening the dialog.
  const dismissPaymentResult = () => {
    setPaymentResult(null);
    shownResult.current = false;
    clearPaymentQuery();
  };

  const runAction = async (key, fn, successMessage) => {
    setBusy(key);
    try {
      const result = await fn();
      setDialog(null);
      if (result && result.state) setState(result.state);
      else await load();
      toast.success((result && result.message) || successMessage);
    } catch (err) {
      toast.error(err.message || 'Something went wrong');
    } finally {
      setBusy(null);
    }
  };

  const confirmCancel = () => runAction('cancel', () => subscriptionApi.cancel(), 'Subscription cancelled');
  const confirmDowngrade = () =>
    runAction('downgrade', () => subscriptionApi.changePlan(dialog.tier), 'Plan change scheduled');
  const resume = () => runAction('resume', () => subscriptionApi.resume(), 'Your plan will continue');

  // Checkout happens in a modal on this page — the billing page never routes
  // to /checkout. The hosted provider page is the only hand-off.
  const openCheckout = (tier) => setCheckout({ planId: tier, interval });
  const toggleOverage = (enabled) =>
    runAction(
      'overage',
      () => subscriptionApi.setOverage(enabled),
      enabled ? 'Overage enabled' : 'Overage disabled'
    );

  const compute = subscription?.usage?.computeHours || null;
  const storageUsage = subscription?.usage?.storage || null;
  const storageUsedMB = Number(storageUsage?.usedMB || 0);
  const storageLimitMB = storageUsage?.limitMB;
  const storageUsedPct = storageLimitMB > 0 ? Math.min(100, Math.round((storageUsedMB / storageLimitMB) * 100)) : 0;
  const creditsUsage = subscription?.usage?.credits || null;
  const creditLimit = creditsUsage?.limit;
  const creditUsed = Number(creditsUsage?.used || 0);
  const creditRemaining = creditLimit === null || creditLimit === undefined
    ? null
    : Math.max(0, Number((creditsUsage?.remaining ?? (creditLimit - creditUsed)).toFixed(2)));
  const creditUsedPct = creditLimit > 0 ? Math.min(100, Math.round((creditUsed / creditLimit) * 100)) : 0;
  const overageEnabled = compute?.overageEnabled === true;
  const overageCapMinor = compute?.overageCapMinor || 0;
  const overageRateMinor = compute?.overageRateMinorPerHour || 100;

  /**
   * Real historical invoices from the backend Payment ledger, with graceful
   * fallback to the active subscription period when no ledger rows exist yet.
   */
  const transactions = useMemo(() => {
    if (Array.isArray(invoices) && invoices.length > 0) {
      return invoices.map((inv) => {
        const cur = inv.currency || state?.pricing?.currency || 'USD';
        const major = (Number(inv.amountMinor) || 0) / 100;
        const statusNote = INVOICE_STATUS_NOTES[inv.status] ?? '';
        const isOneTimeCheck = inv.type === 'one_time';
        return {
          key: inv._id || inv.invoiceNumber || inv.reference,
          invoice: inv.invoiceNumber || inv.reference,
          plan: planTitle(inv.plan || state?.tier || FREE_TIER),
          duration: isOneTimeCheck ? 'Card check' : DURATIONS[inv.interval] || 'Custom',
          amount: formatMoney(major, cur),
          amountNote: isOneTimeCheck
            ? ` Verification${statusNote}`
            : `${inv.interval === 'yearly' ? '/yr' : '/mo'}${statusNote}`,
          start: inv.paidAt || inv.createdAt,
          end: inv.paidAt && state?.endDate && inv.plan === state?.tier ? state.endDate : null,
          method: providerLabel(inv.provider),
        };
      });
    }

    if (!state || state.isFree || state.isTrialing) return [];
    const pricing = state.pricing;
    if (!pricing || !pricing.amount) return [];
    const start = state.startDate || state.cancelledAt;
    const end = state.endDate;
    if (!start) return [];
    const started = new Date(start);
    return [
      {
        key: `${state.tier}-${started.getTime()}`,
        invoice: `INV-${started.getFullYear()}${String(started.getMonth() + 1).padStart(2, '0')}`,
        plan: planTitle(state.tier),
        duration: DURATIONS[pricing.interval] || 'Custom',
        amount: formatMoney(pricing.amount, pricing.currency || 'USD'),
        amountNote: pricing.interval === 'yearly' ? '/yr' : pricing.interval === 'monthly' ? '/mo' : '',
        start,
        end,
        method: providerLabel(state.paymentProvider),
      },
    ];
  }, [invoices, state]);

  if (loading) {
    return (
      <div className="bill-loading" role="status" aria-live="polite">
        <Loader2 className="bill-spinner" aria-hidden="true" />
        <span>Loading your billing details…</span>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="bill-error" role="alert">
        <AlertTriangle className="bill-error-icon" aria-hidden="true" />
        <div className="bill-error-text">
          <p className="bill-error-title">Billing details unavailable</p>
          <p className="bill-error-body">{loadError}</p>
        </div>
        <button
          type="button"
          className="btn-workspace btn-secondary"
          onClick={() => {
            setLoading(true);
            load();
          }}
        >
          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          Retry
        </button>
      </div>
    );
  }

  if (!state) return null;

  const meta = TIER_META[state.phase] || TIER_META.free;
  const plan = planById(state.tier) || FREE_PLAN;
  const statusCopy = statusMeta(state);
  const summary = renewalCopy(state);
  const cancel = cancelCopy(state);
  const isBusy = (key) => busy === key;

  const amountLabel = state.isFree
    ? '$0'
    : state.pricing && state.pricing.amount != null
    ? formatMoney(state.pricing.amount, state.pricing.currency || 'USD')
    : plan.monthlyPrice != null
    ? formatMoney(plan.monthlyPrice, 'USD')
    : 'Custom';
  const amountNote = state.isFree
    ? '/month'
    : state.pricing?.interval === 'yearly'
    ? '/year'
    : plan.perSeat
    ? '/seat/mo'
    : '/month';
  const nextBillingDate = state.nextBillingDate || state.endDate || state.trialEndsAt || null;
  const plans = [FREE_PLAN, ...PLANS];

  return (
    <div className="blp">
      <BillingConfirmDialog
        copy={dialog && dialog.copy}
        busy={isBusy('cancel') || isBusy('downgrade')}
        onCancel={() => setDialog(null)}
        onConfirm={dialog && dialog.kind === 'cancel' ? confirmCancel : confirmDowngrade}
      />

      {checkout && (
        <CheckoutModal
          planId={checkout.planId}
          interval={checkout.interval}
          state={state}
          user={user}
          onClose={() => setCheckout(null)}
          toast={toast}
        />
      )}

      {paymentResult && state && (
        <PaymentSuccessModal
          state={state}
          user={user}
          variant={paymentResult.variant}
          onClose={dismissPaymentResult}
        />
      )}

      {/* Current plan */}
      <section className="blp-current" aria-label="Current plan">
        <div className="blp-current-main">
          <p className="blp-eyebrow">Current plan</p>
          <div className="blp-current-title-row">
            <h2 className="blp-current-title">{planTitle(state.tier)}</h2>
            <span className={`bill-pill bill-pill-${meta.tone}`}>{statusCopy.label}</span>
          </div>
          <p className="blp-muted">
            {state.isFree
              ? 'Free forever · no renewal scheduled'
              : nextBillingDate
              ? `Next billing: ${formatDate(nextBillingDate)}`
              : summary}
          </p>
        </div>

        <div className="blp-current-side">
          <p className="blp-current-price">
            {amountLabel}
            <span>{amountNote}</span>
          </p>
          <p className="blp-muted">
            {state.paymentProvider ? `Paid via ${providerLabel(state.paymentProvider)}` : 'No payment method on file'}
          </p>
          <button
            type="button"
            className="btn-workspace btn-secondary blp-current-cta"
            onClick={() => {
              if (state.tier === 'enterprise') router.push('/contact?topic=enterprise-billing');
              else openCheckout(state.isFree ? 'pro' : state.tier);
            }}
            title={
              state.tier === 'enterprise'
                ? 'Enterprise plans are managed via custom contract — contact sales to change payment details'
                : undefined
            }
          >
            <CreditCard className="w-4 h-4" aria-hidden="true" />
            {state.tier === 'enterprise' ? 'Contact sales' : state.paymentProvider ? 'Update payment' : 'Add payment method'}
          </button>
        </div>
      </section>

      {state.phase === 'trial' && (
        <div className="bill-trial blp-notice">
          <div className="bill-trial-head">
            <Zap className="bill-trial-icon" aria-hidden="true" />
            <span>
              <strong>{state.trialDaysLeft}</strong> day{state.trialDaysLeft === 1 ? '' : 's'} of {planTitle(state.tier)} left
            </span>
          </div>
          <div
            className="bill-trial-bar"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(trialProgress(state) * 100)}
            aria-label="Trial used"
          >
            <span className="bill-trial-fill" style={{ width: `${Math.round(trialProgress(state) * 100)}%` }} />
          </div>
          <p className="bill-trial-note">
            On {formatDate(state.trialEndsAt)} your workspace drops to the Free plan unless you upgrade.
          </p>
        </div>
      )}

      {(state.phase === 'canceling' || state.phase === 'changing') && (
        <div className="bill-pending blp-notice" role="status">
          <CalendarDays className="bill-pending-icon" aria-hidden="true" />
          <div>
            <p className="bill-pending-title">
              {state.phase === 'canceling'
                ? `Ends ${formatDate(state.changeEffectiveAt)}`
                : `Switches to ${planTitle(state.pendingTier)} on ${formatDate(state.changeEffectiveAt)}`}
            </p>
            <p className="bill-pending-body">You keep {planTitle(state.tier)} until then — nothing is lost early.</p>
          </div>
          {state.canResume && (
            <button type="button" className="btn-workspace btn-primary bill-pending-cta" onClick={resume} disabled={isBusy('resume')}>
              {isBusy('resume') && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
              Keep my plan
            </button>
          )}
        </div>
      )}

      {state.phase === 'past_due' && (
        <div className="bill-pending bill-pending-danger blp-notice" role="alert">
          <AlertTriangle className="bill-pending-icon" aria-hidden="true" />
          <div>
            <p className="bill-pending-title">We could not charge your payment method</p>
            <p className="bill-pending-body">Update it to keep your {planTitle(state.tier)} access.</p>
          </div>
          <button
            type="button"
            className="btn-workspace btn-primary bill-pending-cta"
            onClick={() => openCheckout(state.tier)}
          >
            Update payment
          </button>
        </div>
      )}

      {/* Monthly AI Credits & Burn */}
      {creditsUsage && (
        <section className="rounded-lg border border-white/[0.08] bg-[#0f1521] p-4" aria-label="Monthly AI credit usage">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="blp-eyebrow">Monthly AI Credits</p>
              <h2 className="mt-1 text-[15px] font-semibold tracking-tight text-[#f8fafc] tabular-nums">
                {creditLimit === null
                  ? 'Unlimited AI Credits'
                  : creditLimit === 0
                    ? '0 Cloud Credits (Free / BYOM)'
                    : `${creditRemaining} of ${creditLimit} credits remaining`}
              </h2>
              <p className="mt-1 text-[12px] text-[#7c8ca1] tabular-nums">
                {creditLimit === null
                  ? `Burned this month: ${creditUsed} credits`
                  : creditLimit === 0
                    ? 'Connect your own API key (BYOM) or upgrade to Pro for hosted cloud AI credits.'
                    : `Burned this month: ${creditUsed} credits (${creditUsedPct}%)${creditsUsage.resetAt ? ` · Resets ${formatDate(creditsUsage.resetAt)}` : ''}`}
              </p>
            </div>
            {creditLimit !== null && creditLimit > 0 && creditRemaining <= 0 && (
              <span className="rounded border border-[#ff8189]/35 bg-[#ff8189]/10 px-2.5 py-1 font-mono text-[11px] font-medium text-[#ffb3b8]">
                Quota exhausted — upgrade or use BYOM
              </span>
            )}
          </div>
          {creditLimit !== null && creditLimit > 0 && (
            <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.07]">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  creditRemaining <= 0 ? 'bg-[#ff8189]' : creditRemaining <= creditLimit * 0.2 ? 'bg-[#e5b84a]' : 'bg-[#12dce5]'
                }`}
                style={{ width: `${Math.max(0, 100 - creditUsedPct)}%` }}
              />
            </div>
          )}
        </section>
      )}

      {/* Storage Usage */}
      {storageUsage && (
        <section className="rounded-lg border border-white/[0.08] bg-[#0f1521] p-4" aria-label="Workspace storage usage">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="blp-eyebrow">Workspace Storage</p>
              <h2 className="mt-1 text-[15px] font-semibold tracking-tight text-[#f8fafc] tabular-nums">
                {storageLimitMB === null || storageLimitMB === undefined
                  ? `${storageUsedMB} MB used · Unlimited`
                  : `${storageUsedMB} MB / ${storageLimitMB} MB used`}
              </h2>
              <p className="mt-1 text-[12px] text-[#7c8ca1] tabular-nums">
                {storageLimitMB === null || storageLimitMB === undefined
                  ? 'Unlimited workspace file and deployment storage on your plan.'
                  : `${Math.max(0, Number((storageLimitMB - storageUsedMB).toFixed(2)))} MB remaining (${storageUsedPct}% used)`}
              </p>
            </div>
            {storageLimitMB > 0 && storageUsedMB >= storageLimitMB && (
              <span className="rounded border border-[#ff8189]/35 bg-[#ff8189]/10 px-2.5 py-1 font-mono text-[11px] font-medium text-[#ffb3b8]">
                Storage full — upgrade plan
              </span>
            )}
          </div>
          {storageLimitMB > 0 && (
            <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.07]">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  storageUsedPct >= 95 ? 'bg-[#ff8189]' : storageUsedPct >= 80 ? 'bg-[#e5b84a]' : 'bg-[#56e5a9]'
                }`}
                style={{ width: `${storageUsedPct}%` }}
              />
            </div>
          )}
        </section>
      )}

      {/* Platform plans */}
      <section aria-labelledby="blp-plans-title">
        <header className="blp-section-head">
          <div>
            <h2 id="blp-plans-title" className="blp-section-title">Platform Plans</h2>
            <p className="blp-muted">All accessible subscription options</p>
          </div>
          <div className="bill-interval" role="group" aria-label="Billing interval">
            <button
              type="button"
              className={`bill-interval-btn ${interval === 'monthly' ? 'is-active' : ''}`}
              onClick={() => setInterval('monthly')}
              aria-pressed={interval === 'monthly'}
            >
              Monthly
            </button>
            <button
              type="button"
              className={`bill-interval-btn ${interval === 'yearly' ? 'is-active' : ''}`}
              onClick={() => setInterval('yearly')}
              aria-pressed={interval === 'yearly'}
            >
              Yearly
              <span className="bill-interval-save">-{yearlySavingsPercent('pro')}%</span>
            </button>
          </div>
        </header>

        <ul className="blp-plans">
          {plans.map((option) => {
            const direction = planDirection(state.tier, option.id);
            const isCurrent = direction === 'current';
            const price = option.contactSales
              ? null
              : interval === 'yearly'
              ? option.yearlyPrice
              : option.monthlyPrice;
            const tag = isCurrent ? 'Current' : PLAN_TAGS[option.id];

            let ctaLabel;
            if (isCurrent) ctaLabel = 'Your current plan';
            else if (option.contactSales) ctaLabel = 'Talk to Sales';
            else if (direction === 'upgrade') ctaLabel = `Upgrade to ${planTitle(option.id)}`;
            else ctaLabel = 'Choose Plan';

            return (
              <li
                key={option.id}
                className={`blp-plan ${isCurrent ? 'is-current' : ''} ${option.featured ? 'is-featured' : ''}`}
                aria-current={isCurrent ? 'true' : undefined}
              >
                <div className="blp-plan-head">
                  <h3 className="blp-plan-name">{planTitle(option.id)}</h3>
                  {tag && <span className={`blp-tag ${isCurrent ? 'blp-tag-current' : ''}`}>{tag}</span>}
                </div>

                <p className="blp-plan-blurb">{option.blurb}</p>

                {option.contactSales ? (
                  <p className="blp-plan-price">Custom</p>
                ) : (
                  <p className="blp-plan-price">
                    ${price}
                    <span>
                      {option.perSeat ? '/seat' : ''}/{interval === 'yearly' ? 'year' : 'month'}
                    </span>
                  </p>
                )}

                <ul className="blp-features">
                  {option.features.map((feature) => (
                    <li key={feature}>
                      <Check className="blp-check" aria-hidden="true" />
                      {feature}
                    </li>
                  ))}
                </ul>

                <button
                  type="button"
                  className={`btn-workspace ${
                    !isCurrent && !option.contactSales && option.featured ? 'btn-primary' : 'btn-secondary'
                  } blp-plan-cta`}
                  disabled={isCurrent || isBusy('downgrade')}
                  onClick={() => {
                    if (isCurrent) return;
                    if (option.contactSales) router.push('/contact?topic=enterprise-billing');
                    else if (direction === 'upgrade') openCheckout(option.id);
                    else setDialog({ kind: 'downgrade', tier: option.id, copy: downgradeCopy(state, option.id) });
                  }}
                >
                  {ctaLabel}
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      {/* Transaction history */}
      <section aria-labelledby="blp-history-title">
        <header className="blp-section-head">
          <div>
            <h2 id="blp-history-title" className="blp-section-title">Transaction History</h2>
            <p className="blp-muted">All subscription transactions made</p>
          </div>
        </header>

        {transactions.length > 0 ? (
          <div className="blp-table" role="table" aria-label="Transaction history">
            <div className="blp-table-head" role="row">
              <span role="columnheader">Invoice</span>
              <span role="columnheader">Plan</span>
              <span role="columnheader">Duration</span>
              <span role="columnheader">Amount</span>
              <span role="columnheader">Subscription date</span>
              <span role="columnheader">Expires on</span>
              <span role="columnheader" className="blp-table-method">Payment method</span>
            </div>
            {transactions.map((tx) => (
              <div className="blp-table-row" role="row" key={tx.key}>
                <span className="blp-table-invoice" role="cell">{tx.invoice}</span>
                <span role="cell">{tx.plan}</span>
                <span role="cell">{tx.duration}</span>
                <span role="cell">
                  {tx.amount}
                  <span className="blp-muted">{tx.amountNote}</span>
                </span>
                <span role="cell">{formatDate(tx.start)}</span>
                <span role="cell">{tx.end ? formatDate(tx.end) : '—'}</span>
                <span className="blp-table-method" role="cell">{tx.method}</span>
              </div>
            ))}
          </div>
        ) : (
          <div className="blp-empty">
            <CreditCard className="blp-empty-icon" aria-hidden="true" />
            <p className="blp-empty-title">No transactions yet</p>
            <p className="blp-muted">
              {state.isTrialing
                ? 'Your first invoice is issued when the trial converts to a paid plan.'
                : 'Invoices appear here after your first successful payment.'}
            </p>
          </div>
        )}
      </section>

      {/* Subscription controls that the plan cards don't cover. */}
      <section className="blp-manage" aria-labelledby="blp-manage-title">
        <header className="blp-section-head">
          <div>
            <h2 id="blp-manage-title" className="blp-section-title">Subscription settings</h2>
            <p className="blp-muted">Billing cycle, overage and cancellation</p>
          </div>
          <span className={`bill-pill bill-pill-${meta.tone}`}>{meta.label}</span>
        </header>

        <dl className="blp-details">
          <div>
            <dt>Billing cycle</dt>
            <dd>{state.isFree ? 'Free forever' : intervalLabel(state.pricing?.interval)}</dd>
          </div>
          <div>
            <dt>Next billing</dt>
            <dd>{nextBillingDate ? formatDate(nextBillingDate) : '—'}</dd>
          </div>
          <div>
            <dt>Payment method</dt>
            <dd>{state.paymentProvider ? providerLabel(state.paymentProvider) : 'Not set'}</dd>
          </div>
        </dl>

        {compute && compute.limit > 0 && (
          <div className="bill-overage blp-overage">
            <div className="bill-overage-copy">
              <p className="bill-overage-title">
                <Zap className="bill-overage-icon" aria-hidden="true" />
                Compute overage
              </p>
              <p className="bill-overage-body">
                {overageEnabled
                  ? `Jobs can run past your ${compute.limit}h allowance at $${(overageRateMinor / 100).toFixed(2)}/hour, up to $${(overageCapMinor / 100).toFixed(2)} per month.`
                  : `Jobs stop at your ${compute.limit}h allowance. Enable overage to keep long jobs running.`}
              </p>
              {compute.overageHours > 0 && (
                <p className="bill-overage-usage">
                  This month: {compute.overageHours.toFixed(2)}h overage
                  {overageEnabled ? ` · $${(compute.overageAmountMinor / 100).toFixed(2)}` : ' · not billed'}
                </p>
              )}
            </div>
            <button
              type="button"
              className={`btn-workspace ${overageEnabled ? 'btn-secondary' : 'btn-primary'}`}
              onClick={() => toggleOverage(!overageEnabled)}
              disabled={isBusy('overage')}
            >
              {isBusy('overage') ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <Zap className="w-4 h-4" aria-hidden="true" />
              )}
              {overageEnabled ? 'Disable overage' : 'Enable overage'}
            </button>
          </div>
        )}

        <div className="blp-manage-actions">
          {state.canResume ? (
            <button type="button" className="btn-workspace btn-primary" onClick={resume} disabled={isBusy('resume')}>
              {isBusy('resume') ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <RotateCcw className="w-4 h-4" aria-hidden="true" />
              )}
              Keep my {planTitle(state.tier)} plan
            </button>
          ) : (
            <>
              {state.canCancel && (
                <button
                  type="button"
                  className="btn-workspace btn-secondary btn-danger"
                  onClick={() => setDialog({ kind: 'cancel', copy: cancel })}
                  disabled={isBusy('cancel')}
                >
                  <XCircle className="w-4 h-4" aria-hidden="true" />
                  {state.phase === 'trial' ? 'End trial' : 'Cancel plan'}
                </button>
              )}
              {state.tier === 'enterprise' && (
                <button
                  type="button"
                  className="btn-workspace btn-secondary"
                  onClick={() => router.push('/contact?topic=enterprise-billing')}
                >
                  <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
                  Contact sales
                </button>
              )}
            </>
          )}
        </div>
      </section>
    </div>
  );
}
