import { useState, useEffect, useMemo } from 'react';
import { X, CreditCard, Loader2, Zap, ShieldCheck, Calendar, CheckCircle2 } from 'lucide-react';
import { apiFetch, billingApi } from '../lib/api';
import { PLANS, planById } from '../lib/plans';

const PAYMENT_PROVIDERS = [
  {
    id: 'paystack',
    name: 'Paystack',
    currency: 'NGN',
    desc: 'Card, bank transfer, USSD & mobile money (NGN)',
    icon: Zap,
  },
  {
    id: 'flutterwave',
    name: 'Flutterwave',
    currency: 'USD',
    desc: 'International cards, bank, USSD & mobile money (USD / ZAR / KES / GHS)',
    icon: CreditCard,
  },
];

const PROVIDER_LABELS = {
  paystack: 'Paystack',
  flutterwave: 'Flutterwave',
};

const PROVIDER_NAMES = {
  paystack: 'Paystack',
  flutterwave: 'Flutterwave',
};

const CURRENCY_SYMBOLS = {
  USD: '$',
  NGN: '₦',
  GHS: 'GH₵',
  ZAR: 'R',
  KES: 'KSh',
};

const DEFAULT_REGIONAL_PRICING = {
  annualMultiple: 10,
  tiers: {
    pro: { base_usd: 20, regional_rates: { NGN: { amount: 21500 }, ZAR: { amount: 265 }, KES: { amount: 2100 }, GHS: { amount: 190 } } },
    pro_plus: { base_usd: 60, regional_rates: { NGN: { amount: 64000 }, ZAR: { amount: 795 }, KES: { amount: 6250 }, GHS: { amount: 565 } } },
  },
};

const TRIAL_VERIFICATION_FEES = {
  NGN: 100,
  USD: 0.5,
  GHS: 1,
  ZAR: 10,
  KES: 100,
};

function formatCurrency(amount, currency = 'USD') {
  if (amount == null) return 'Custom';
  const cur = String(currency || 'USD').toUpperCase();
  const sym = CURRENCY_SYMBOLS[cur] || `${cur} `;
  const num = Number(amount);
  if (cur === 'NGN' || cur === 'KES') {
    return `${sym}${Math.round(num).toLocaleString('en-US')}`;
  }
  return `${sym}${Number.isInteger(num) ? num.toLocaleString('en-US') : num.toFixed(2)}`;
}

function resolveGatewayPricing(plan, interval, provider, regionalPricing) {
  if (!plan || plan.contactSales || plan.id === 'enterprise') {
    return { amount: null, monthlyEquivalent: null, currency: 'USD', verificationFee: null };
  }
  const table = regionalPricing || DEFAULT_REGIONAL_PRICING;
  const targetCurrency = provider === 'paystack' ? 'NGN' : 'USD';
  const tierRow = table.tiers?.[plan.id];
  const regionalRate = tierRow?.regional_rates?.[targetCurrency];

  if (regionalRate && typeof regionalRate.amount === 'number') {
    const monthly = regionalRate.amount;
    const annualMultiple = table.annualMultiple || 10;
    const total = interval === 'yearly' ? Math.round(monthly * annualMultiple) : monthly;
    return {
      amount: total,
      monthlyEquivalent: interval === 'yearly' ? Math.round(total / 12) : monthly,
      currency: targetCurrency,
      verificationFee: TRIAL_VERIFICATION_FEES[targetCurrency] ?? 1,
    };
  }

  // Team tiers or tiers without regional rate bill in USD
  const total = interval === 'yearly' ? plan.yearlyPrice : plan.monthlyPrice;
  return {
    amount: total,
    monthlyEquivalent: interval === 'yearly' ? Math.round(plan.yearlyPrice / 12) : plan.monthlyPrice,
    currency: 'USD',
    verificationFee: TRIAL_VERIFICATION_FEES.USD,
  };
}

/**
 * In-page checkout supporting Paystack and Flutterwave, immediate purchase
 * or 14-day card-backed free trial (when eligible), and single-gateway auto-selection.
 */
export default function CheckoutModal({ planId, interval: initialInterval, state, user, onClose, toast }) {
  const trialEligible = Boolean(
    state?.isFree && !state?.isTrialing && !state?.hasUsedTrial && !state?.trialStartedAt && !state?.cardAddedAt
  );

  const [selectedPlan, setSelectedPlan] = useState(planId || 'pro');
  const [interval, setInterval] = useState(initialInterval === 'yearly' ? 'yearly' : 'monthly');
  const [mode, setMode] = useState('immediate');
  const [provider, setProvider] = useState('paystack');
  const [availableIds, setAvailableIds] = useState(null);
  const [regionalPricing, setRegionalPricing] = useState(DEFAULT_REGIONAL_PRICING);
  const [loadingProviders, setLoadingProviders] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setSelectedPlan(planId || 'pro');
  }, [planId]);

  useEffect(() => {
    if (initialInterval) setInterval(initialInterval === 'yearly' ? 'yearly' : 'monthly');
  }, [initialInterval]);

  useEffect(() => {
    if (!trialEligible && mode === 'trial') {
      setMode('immediate');
    }
  }, [trialEligible, mode]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await billingApi.getProviders();
        if (cancelled) return;
        const available = Array.isArray(res?.available) ? res.available : [];
        if (res?.regionalPricing) {
          setRegionalPricing(res.regionalPricing);
        }
        setAvailableIds(available);
        if (available.length > 0) {
          setProvider((curr) => (available.includes(curr) ? curr : available[0]));
        }
      } catch {
        if (!cancelled) {
          // Fallback cleanly if providers metadata call fails
          setAvailableIds(['paystack', 'flutterwave']);
        }
      } finally {
        if (!cancelled) setLoadingProviders(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const onKey = (event) => {
      if (event.key === 'Escape' && !busy) onClose();
    };
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [busy, onClose]);

  const visibleProviders = useMemo(() => {
    if (!availableIds) return PAYMENT_PROVIDERS;
    return PAYMENT_PROVIDERS.filter((p) => availableIds.includes(p.id));
  }, [availableIds]);

  const noGatewayConfigured = availableIds !== null && visibleProviders.length === 0;
  const singleProvider = visibleProviders.length === 1 ? visibleProviders[0] : null;
  const activeProvider = singleProvider ? singleProvider.id : provider;

  const plan = planById(selectedPlan) || PLANS[0];
  const isEnterprise = selectedPlan === 'enterprise';
  const perSeat = Boolean(plan.perSeat);

  const gatewayPrice = resolveGatewayPricing(plan, interval, activeProvider, regionalPricing);
  const total = gatewayPrice.amount;
  const monthlyEquivalent = gatewayPrice.monthlyEquivalent;
  const activeCurrency = gatewayPrice.currency;
  const verificationFee = gatewayPrice.verificationFee;
  const isTrialMode = mode === 'trial' && trialEligible && !isEnterprise;
  const dueToday = isEnterprise ? null : isTrialMode ? verificationFee : total;

  const startCheckout = async () => {
    if (isEnterprise) {
      window.location.href = '/contact?topic=enterprise-billing';
      return;
    }
    if (noGatewayConfigured) {
      toast.error('No payment gateway is configured on the server yet.');
      return;
    }

    setBusy(true);
    try {
      try {
        sessionStorage.setItem(
          'buildrs:checkout-intent',
          JSON.stringify({
            fromTier: state?.tier || 'developer',
            planId: selectedPlan,
            interval,
            mode: isTrialMode ? 'trial' : 'immediate',
            provider: activeProvider,
          })
        );
      } catch {
        // Ignore storage restrictions
      }

      if (activeProvider === 'paystack') {
        const data = await apiFetch('/api/v1/billing/paystack/initialize', {
          method: 'POST',
          body: JSON.stringify({
            email: user?.email,
            plan: selectedPlan,
            interval,
            mode: isTrialMode ? 'trial' : 'immediate',
            currency: activeCurrency,
          }),
        });
        const url = data.authorization_url || data.authorizationUrl || data.data?.authorization_url;
        if (url) {
          window.location.href = url;
          return;
        }
        toast.error(data.message || 'Could not start Paystack checkout');
      } else {
        const data = await apiFetch('/api/v1/billing/flutterwave/initialize', {
          method: 'POST',
          body: JSON.stringify({
            email: user?.email,
            plan: selectedPlan,
            interval,
            mode: isTrialMode ? 'trial' : 'immediate',
            currency: activeCurrency,
          }),
        });
        const url = data?.data?.link || data?.paymentLink;
        if (url) {
          window.location.href = url;
          return;
        }
        toast.error(data.message || 'Could not start Flutterwave checkout');
      }
    } catch (err) {
      toast.error(err.message || 'Checkout failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="chk-backdrop" role="presentation" onClick={busy ? undefined : onClose}>
      <div
        className="chk-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="chk-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="chk-head">
          <div>
            <h2 id="chk-title" className="chk-title">Upgrade Plan</h2>
            <p className="chk-sub">Select a membership</p>
          </div>
          <button
            type="button"
            className="chk-close"
            onClick={onClose}
            disabled={busy}
            aria-label="Close checkout"
          >
            <X className="chk-close-icon" aria-hidden="true" />
          </button>
        </header>

        {/* Current plan */}
        <div className="chk-current">
          <p className="chk-eyebrow">Current plan</p>
          <div className="chk-current-row">
            <span className="chk-current-name">{planById(state?.tier)?.name || 'Free'}</span>
            <span className="chk-current-price">
              {formatCurrency(
                state?.pricing?.amount != null
                  ? state.pricing.amount
                  : planById(state?.tier)?.monthlyPrice ?? 0,
                state?.pricing?.currency || 'USD'
              )}
              <span className="chk-muted">
                {state?.pricing?.interval === 'yearly' ? '/yr' : '/mo'}
              </span>
            </span>
          </div>
          <div className="chk-current-row chk-muted">
            <span>
              {state?.nextBillingDate || state?.endDate
                ? `Next billing: ${new Date(state.nextBillingDate || state.endDate).toLocaleDateString('en-GB', {
                    day: '2-digit',
                    month: 'short',
                    year: 'numeric',
                  })}`
                : state?.isFree
                ? 'Free forever'
                : 'No renewal scheduled'}
            </span>
            <span>
              {state?.paymentProvider
                ? `Paid via ${PROVIDER_LABELS[state.paymentProvider] || state.paymentProvider}`
                : 'No card on file'}
            </span>
          </div>
        </div>

        {/* Plan + duration + payment option */}
        <section className="chk-section">
          <h3 className="chk-section-title">Choose Plan</h3>
          <p className="chk-sub">Choose your preferred plan and billing option</p>

          <div className="chk-field">
            <label className="chk-label" htmlFor="chk-plan">Choose Plan</label>
            <select
              id="chk-plan"
              className="chk-select"
              value={selectedPlan}
              onChange={(e) => setSelectedPlan(e.target.value)}
              disabled={busy}
            >
              {PLANS.map((option) => {
                const optPrice = resolveGatewayPricing(option, interval, activeProvider, regionalPricing);
                return (
                  <option key={option.id} value={option.id}>
                    {option.name}
                    {option.contactSales
                      ? ' — Custom'
                      : ` — ${formatCurrency(optPrice.amount, optPrice.currency)}${
                          option.perSeat ? '/seat' : ''
                        }/${interval === 'yearly' ? 'yr' : 'mo'}`}
                  </option>
                );
              })}
            </select>
          </div>

          <div className="chk-field">
            <label className="chk-label" htmlFor="chk-duration">Duration</label>
            <select
              id="chk-duration"
              className="chk-select"
              value={interval}
              onChange={(e) => setInterval(e.target.value)}
              disabled={busy}
            >
              <option value="monthly">1 month</option>
              <option value="yearly">1 year</option>
            </select>
          </div>

          {!isEnterprise && (
            <div className="chk-field">
              <span className="chk-label">Payment option</span>
              <div className="chk-providers" role="radiogroup" aria-label="Billing option">
                <button
                  type="button"
                  role="radio"
                  aria-checked={!isTrialMode}
                  className={`chk-provider ${!isTrialMode ? 'is-active' : ''}`}
                  onClick={() => setMode('immediate')}
                  disabled={busy}
                >
                  <span className="chk-provider-icon">
                    <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  </span>
                  <span className="chk-provider-copy">
                    <span className="chk-provider-name">Pay immediately</span>
                    <span className="chk-provider-desc">
                      Activate {plan.name} right away ({formatCurrency(total, activeCurrency)} now)
                    </span>
                  </span>
                  <span className={`chk-radio ${!isTrialMode ? 'is-active' : ''}`} aria-hidden="true">
                    {!isTrialMode && <span className="chk-radio-dot" />}
                  </span>
                </button>

                {trialEligible && (
                  <button
                    type="button"
                    role="radio"
                    aria-checked={isTrialMode}
                    className={`chk-provider ${isTrialMode ? 'is-active' : ''}`}
                    onClick={() => setMode('trial')}
                    disabled={busy}
                  >
                    <span className="chk-provider-icon">
                      <Calendar className="w-4 h-4" aria-hidden="true" />
                    </span>
                    <span className="chk-provider-copy">
                      <span className="chk-provider-name">14-day free trial</span>
                      <span className="chk-provider-desc">
                        Card check ({formatCurrency(verificationFee, activeCurrency)}) now, then {formatCurrency(total, activeCurrency)} in 14 days
                      </span>
                    </span>
                    <span className={`chk-radio ${isTrialMode ? 'is-active' : ''}`} aria-hidden="true">
                      {isTrialMode && <span className="chk-radio-dot" />}
                    </span>
                  </button>
                )}
              </div>
            </div>
          )}
        </section>

        {/* Payment method */}
        <section className="chk-section">
          <h3 className="chk-section-title">Payment Gateway</h3>
          <p className="chk-sub">
            {singleProvider
              ? `Payments are processed securely via ${singleProvider.name}`
              : 'Choose a preferred payment gateway and proceed'}
          </p>

          {loadingProviders ? (
            <p className="chk-sub">Checking available payment gateways…</p>
          ) : noGatewayConfigured ? (
            <p className="chk-sub">No payment gateway is configured on the server right now.</p>
          ) : (
            <div className="chk-providers" role="radiogroup" aria-label="Payment gateway">
              {visibleProviders.map(({ id, name, desc, icon: Icon }) => {
                const active = activeProvider === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`chk-provider ${active ? 'is-active' : ''}`}
                    onClick={() => setProvider(id)}
                    disabled={busy || Boolean(singleProvider)}
                  >
                    <span className="chk-provider-icon">
                      <Icon className="w-4 h-4" aria-hidden="true" />
                    </span>
                    <span className="chk-provider-copy">
                      <span className="chk-provider-name">{name}</span>
                      <span className="chk-provider-desc">{desc}</span>
                    </span>
                    <span className={`chk-radio ${active ? 'is-active' : ''}`} aria-hidden="true">
                      {active && <span className="chk-radio-dot" />}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Summary */}
        <section className="chk-section chk-section-last">
          <h3 className="chk-section-title">Confirm and Checkout</h3>
          <p className="chk-sub">Review your subscription details before confirming your purchase</p>

          <dl className="chk-summary">
            <div>
              <dt>Plan type</dt>
              <dd>{plan.name}</dd>
            </div>
            <div>
              <dt>Amount per month</dt>
              <dd>
                {isEnterprise ? 'Custom' : `${formatCurrency(monthlyEquivalent, activeCurrency)}${perSeat ? '/seat' : ''}`}
              </dd>
            </div>
            <div>
              <dt>Payment duration</dt>
              <dd>
                {isEnterprise
                  ? '—'
                  : interval === 'yearly'
                  ? `1 year · ${formatCurrency(total, activeCurrency)} total`
                  : `1 month · ${formatCurrency(total, activeCurrency)} total`}
              </dd>
            </div>
            <div>
              <dt>Billing option</dt>
              <dd>{isEnterprise ? 'Custom' : isTrialMode ? '14-day free trial' : 'Pay immediately'}</dd>
            </div>
            <div>
              <dt>Payment gateway</dt>
              <dd>{noGatewayConfigured ? 'Unavailable' : PROVIDER_LABELS[activeProvider]}</dd>
            </div>
            <div className="chk-summary-total">
              <dt>{isTrialMode ? 'Card verification today' : 'Due today'}</dt>
              <dd>{isEnterprise ? 'Custom' : formatCurrency(dueToday, activeCurrency)}</dd>
            </div>
          </dl>

          <p className="chk-note">
            <ShieldCheck className="chk-note-icon" aria-hidden="true" />
            {isEnterprise
              ? 'Enterprise plans are quoted by our sales team.'
              : isTrialMode
              ? `You'll be redirected to ${PROVIDER_NAMES[activeProvider]} to authorize your card for ${formatCurrency(verificationFee, activeCurrency)}. Your full ${formatCurrency(total, activeCurrency)} charge runs after 14 days unless cancelled.`
              : `You'll be redirected to ${PROVIDER_NAMES[activeProvider]} to complete payment securely.`}
          </p>

          <div className="chk-actions">
            <button type="button" className="btn-workspace btn-secondary" onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button
              type="button"
              className="btn-workspace btn-primary chk-proceed"
              onClick={startCheckout}
              disabled={busy || (!isEnterprise && (noGatewayConfigured || loadingProviders))}
            >
              {busy && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
              {isEnterprise
                ? 'Talk to Sales'
                : busy
                ? 'Starting checkout…'
                : isTrialMode
                ? `Start trial (${formatCurrency(dueToday, activeCurrency)})`
                : `Pay ${formatCurrency(dueToday, activeCurrency)}`}
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
