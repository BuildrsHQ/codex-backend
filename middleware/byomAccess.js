/**
 * Tier gate for Bring-Your-Own-Model.
 *
 * BYOM is a Free/Developer feature. `free` and the other legacy names normalise
 * to `developer`, so this covers "Free tier" too. Any paid tier (pro, pro_plus,
 * teams, enterprise) is rejected — those plans use managed AI/credits.
 */
const Subscription = require('../models/Subscription');
const { canonicalTier } = require('../utils/tierNames');

const BYOM_TIERS = new Set(['developer']);

async function requireByomTier(req, res, next) {
    try {
        const subscription = await Subscription.findOne({ userId: req.userId }).lean();
        const tier = canonicalTier(subscription?.tier);
        if (!BYOM_TIERS.has(tier)) {
            return res.status(403).json({
                success: false,
                message: 'Bring Your Own Model is available on the Free/Developer plan.',
                code: 'TIER_RESTRICTION',
                requiresUpgrade: true,
                currentTier: tier,
            });
        }
        req.byomTier = tier;
        req.subscription = subscription || null;
        next();
    } catch (error) {
        next(error);
    }
}

module.exports = { requireByomTier, BYOM_TIERS };
