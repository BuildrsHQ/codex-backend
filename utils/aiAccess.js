/**
 * Who may use cloud AI models. Cloud models are included in paid plans and in
 * a live Pro trial. The Developer (free) tier uses local models only (BYOM).
 */
const Subscription = require('../models/Subscription');
const { isPaidTier } = require('./tierNames');

const UPGRADE_MESSAGE =
  'Cloud AI models are included in Pro. Your free plan can use cloud models after you upgrade to Pro. ' +
  'You can also connect Ollama or LM Studio and choose a local model (BYOM).';

async function userCanUseCloud(userId, now = new Date()) {
  if (!userId) return false;
  // The personal subscription (not a workspace subscription) decides the plan.
  const sub = await Subscription.findOne({ userId, companyId: { $in: [null] } })
    .select('tier status trialEndsAt')
    .lean();
  if (!sub) return false;
  if (sub.status === 'expired') return false;
  if (sub.status === 'trial') {
    // A live trial grants Pro; an elapsed trial is Free.
    return !sub.trialEndsAt || new Date(sub.trialEndsAt) >= now;
  }
  return isPaidTier(sub.tier);
}

module.exports = { userCanUseCloud, UPGRADE_MESSAGE };
