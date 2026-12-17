const BillingSchedule = require('../models/BillingSchedule');
const { planAmountCents, normalizeBillingInterval } = require('./billingPricing');
const { TRIAL_DAYS } = require('../config/trial');

async function scheduleFirstCharge({
  userId,
  subscriptionId,
  cardAddedAt,
  tier,
  provider,
  currency = 'USD',
  interval = 'monthly',
  amountMinor,
}) {
  const existing = await BillingSchedule.findOne({
    subscriptionId,
    chargeType: 'first_charge',
  });
  if (existing) return existing;

  const scheduledFor = new Date(cardAddedAt.getTime() + (TRIAL_DAYS * 24 * 60 * 60 * 1000));
  const idempotencyKey = `first_charge:${subscriptionId}`;
  const resolvedAmount = Number.isFinite(Number(amountMinor)) && Number(amountMinor) > 0
    ? Number(amountMinor)
    : planAmountCents(tier);
  const fields = {
    userId,
    subscriptionId,
    provider,
    chargeType: 'first_charge',
    scheduledFor,
    amount: resolvedAmount,
    currency: String(currency || 'USD').toUpperCase(),
    interval: normalizeBillingInterval(interval),
    tier: tier || 'pro',
    status: 'pending',
    idempotencyKey,
  };

  try {
    return await BillingSchedule.findOneAndUpdate(
      { idempotencyKey },
      { $setOnInsert: fields },
      { returnDocument: 'after', upsert: true, setDefaultsOnInsert: true }
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
    const winner = await BillingSchedule.findOne({ idempotencyKey });
    if (!winner) throw error;
    return winner;
  }
}

module.exports = { scheduleFirstCharge };
