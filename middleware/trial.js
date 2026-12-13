const Subscription = require('../models/Subscription');
const Company = require('../models/Company');
const Entitlement = require('../server/models/EntitlementModel');
const jwt = require('jsonwebtoken');
const emailService = require('../utils/emailServiceResend');
const User = require('../models/User');
const { isUserSessionValid } = require('./auth');
const teamBillingService = require('../utils/teamBillingService');

// The tier a free trial grants. Trialing users get the Pro feature set, so the
// tier recorded on the subscription must be Pro for the whole trial — a
// trial recorded as 'developer' is what makes the UI report "Free" while the
// backend is actually gating on trial entitlements.
const TRIAL_TIER = 'pro';
const { TRIAL_DAYS } = require('../config/trial');

function applyProTrial(subscription, startedAt = new Date()) {
    const trialEndsAt = new Date(startedAt.getTime() + TRIAL_DAYS * 24 * 60 * 60 * 1000);
    subscription.upgradeTo(TRIAL_TIER);
    subscription.status = 'trial';
    subscription.trialStartedAt = startedAt;
    subscription.trialEndsAt = trialEndsAt;
    subscription.pricing.amount = 0;
    subscription.pricing.interval = 'trial';
    return subscription;
}

function createTrialSubscription(userId, startedAt = new Date()) {
    return applyProTrial(new Subscription({
        userId,
        pricing: { amount: 0, currency: 'USD', interval: 'trial' },
    }), startedAt);
}

function isTrialExpired(subscription, now = new Date()) {
    if (!subscription?.trialEndsAt) return true;
    return subscription.trialEndsAt.getTime() < now.getTime();
}

function downgradeExpiredTrial(subscription, now = new Date()) {
    if (subscription.status !== 'trial' || !isTrialExpired(subscription, now)) {
        return false;
    }
    subscription.status = 'expired';
    subscription.demotedAt = subscription.demotedAt || now;
    subscription.upgradeTo('developer');
    return true;
}

/**
 * Repair a subscription whose recorded tier disagrees with its trial state.
 *
 * Older rows were written as developer+trial (or had their tier reset by the
 * tier-name migration), so the user was treated as Free while still holding an
 * active trial. A live trial is restored to the tier it grants; an elapsed one
 * is expired. Returns true when something changed.
 */
function repairTrialTier(subscription, now = new Date()) {
    if (subscription.status !== 'trial') return false;
    if (!subscription.trialEndsAt) {
        const startedAt = subscription.trialStartedAt || subscription.createdAt || now;
        subscription.trialStartedAt = subscription.trialStartedAt || startedAt;
        subscription.trialEndsAt = new Date(startedAt.getTime() + TRIAL_DAYS * 24 * 60 * 60 * 1000);
    }
    if (isTrialExpired(subscription, now)) {
        return downgradeExpiredTrial(subscription, now);
    }
    if (subscription.tier === TRIAL_TIER) return false;
    // Keep the original trial window, just restore the tier it grants.
    subscription.upgradeTo(TRIAL_TIER);
    subscription.pricing.amount = 0;
    subscription.pricing.interval = 'trial';
    return true;
}

async function notifyTrialExpired(subscription, userId) {
    const user = await User.findById(userId).select('email fullName');
    if (!user) return;
    try {
        await emailService.sendTrialExpiredEmail(user.email, user.fullName);
    } catch (emailError) {
        console.error('Trial expired email error:', emailError);
    }
}

/**
 * Get or create a subscription for a user.
 *
 * Missing subscriptions start with the standard Pro trial (see config/trial.js). Existing rows
 * are repaired rather than trusted: an active trial must be on the tier it
 * grants, an elapsed trial must be expired, and a free user with no billing
 * history gets the standard trial.
 */
async function getOrCreateSubscription(userId) {
    let subscription = await Subscription.findOne({ userId });
    if (!subscription) {
        subscription = createTrialSubscription(userId);
        try {
            await subscription.save();
        } catch (saveErr) {
            if (saveErr.code === 11000) {
                subscription = await Subscription.findOne({ userId });
            } else {
                throw saveErr;
            }
        }
    }
    const wasRepaired = repairTrialTier(subscription);
    if (!wasRepaired && subscription.tier === 'developer' && subscription.status === 'active' && !subscription.paymentId && !subscription.firstChargeCompleted) {
        applyProTrial(subscription);
        await subscription.save();
    }
    if (downgradeExpiredTrial(subscription)) {
        await subscription.save();
        await notifyTrialExpired(subscription, userId);
        console.log(`User ${userId} trial expired and was downgraded to developer`);
    } else if (wasRepaired) {
        await subscription.save();
        console.log(`User ${userId} subscription repaired: tier=${subscription.tier} status=${subscription.status}`);
    }
    await User.updateOne({ _id: userId, subscription: { $ne: subscription._id } }, { $set: { subscription: subscription._id } });
    return subscription;
}

/**
 * Trial Enforcement Middleware
 * 
 * Checks:
 * 1. Is the user currently on a free trial?
 * 2. How many days left?
 * 3. Is this the last day? → send email notification
 * 4. Is the trial expired? → auto-downgrade to developer (free) + notify via email
 * 5. Are the correct features enabled for the user's tier?
 */
const checkTrialStatus = async (req, res, next) => {
    try {
        const token = req.headers.authorization?.split(' ')[1];
        
        if (!token) {
            return res.status(401).json({
                success: false,
                message: 'Authentication required'
            });
        }

        const decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
        const userId = decoded.userId || decoded.id;

        if (!(await isUserSessionValid(userId, decoded.tokenVersion))) {
            return res.status(401).json({ success: false, message: 'Invalid or expired token' });
        }
        
        const subscription = await getOrCreateSubscription(userId);

        const user = await User.findById(userId);
        if (!user) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        // If on trial, check status
        if (subscription.status === 'trial') {
            const daysLeft = subscription.getTrialDaysLeft();
            const isLastDay = subscription.isLastTrialDay();

            // Last day - send reminder email (once per day)
            if (isLastDay && !subscription.metadata?.trialEndReminderSent) {
                try {
                    await emailService.sendTrialReminderEmail(user.email, user.fullName, daysLeft);
                    subscription.metadata = { ...subscription.metadata, trialEndReminderSent: true };
                    await subscription.save();
                } catch (emailError) {
                    console.error('Trial reminder email error:', emailError);
                }
            }

        }

        req.trial = {
            isOnTrial: subscription.status === 'trial',
            daysLeft: subscription.status === 'trial' ? subscription.getTrialDaysLeft() : 0,
            isLastDay: subscription.status === 'trial' ? subscription.isLastTrialDay() : false,
            trialEndsAt: subscription.status === 'trial' ? subscription.trialEndsAt : null,
            tier: subscription.tier,
        };

        // Attach subscription to request
        req.subscription = subscription;
        req.userId = userId;
        req.user = { ...(decoded || {}), id: userId, userId };

        next();
    } catch (error) {
        if (error.name === 'JsonWebTokenError') {
            return res.status(401).json({
                success: false,
                message: 'Invalid or expired token'
            });
        }
        console.error('Trial check error:', error);
        res.status(500).json({
            success: false,
            message: 'Error checking trial status'
        });
    }
};

// Middleware to enforce project limits based on tier
const enforceProjectLimit = async (req, res, next) => {
    try {
        const token = req.headers.authorization?.split(' ')[1];
        if (!token) {
            return res.status(401).json({ success: false, message: 'Authentication required' });
        }

        const decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
        const userId = decoded.userId || decoded.id;

        if (!(await isUserSessionValid(userId, decoded.tokenVersion))) {
            return res.status(401).json({ success: false, message: 'Invalid or expired token' });
        }
        
        const subscription = await getOrCreateSubscription(userId);

        const maxProjects = subscription.features?.maxProjects ?? 0; // 0 = unlimited
        if (maxProjects === 0 || subscription.features?.unlimitedProjects) {
            return next();
        }

        // Count user's local projects
        const LocalProject = require('../models/LocalProject');
        const projectCount = await LocalProject.countDocuments({ userId, isArchived: false });

        if (projectCount >= maxProjects) {
            return res.status(403).json({
                success: false,
                message: `You have reached your project limit of ${maxProjects} projects. Please upgrade to continue.`,
                code: 'PROJECT_LIMIT_REACHED',
                requiresUpgrade: true,
                currentCount: projectCount,
                maxProjects
            });
        }

        next();
    } catch (error) {
        console.error('Project limit check error:', error);
        res.status(500).json({ success: false, message: 'Error checking project limit' });
    }
};

// Middleware to enforce AI access based on tier
const enforceAIAccess = async (req, res, next) => {
    try {
        const token = req.headers.authorization?.split(' ')[1];
        if (!token) {
            return res.status(401).json({ success: false, message: 'Authentication required' });
        }

        const decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
        const userId = decoded.userId || decoded.id;

        if (!(await isUserSessionValid(userId, decoded.tokenVersion))) {
            return res.status(401).json({ success: false, message: 'Invalid or expired token' });
        }
        
        const subscription = await getOrCreateSubscription(userId);

        // Check if user has basic or advanced AI assistance
        const hasAIAccess = subscription.features?.basicAiAssistance || subscription.features?.advancedAiAssistance;

        if (!hasAIAccess) {
            return res.status(403).json({
                success: false,
                message: 'AI assistance is not available on your current plan',
                code: 'AI_ACCESS_DENIED',
                requiresUpgrade: true
            });
        }

        next();
    } catch (error) {
        console.error('AI access check error:', error);
        res.status(500).json({ success: false, message: 'Error checking AI access' });
    }
};



/**
 * Get or create a team subscription for a company.
 * Only the company owner can create/upgrade one via the billing route.
 * This function ensures a developer-tier team subscription exists so the
 * team has a record to upgrade from.
 */
async function getOrCreateTeamSubscription(companyId, adminUserId) {
    let subscription = await Subscription.findOne({ companyId, type: 'team' });
    if (!subscription) {
        subscription = new Subscription({
            type: 'team',
            companyId,
            userId: adminUserId,
            tier: 'developer',
            status: 'active',
            teamSize: 1,
            seats: [adminUserId],
            teamPooledCredits: 0,
            pricing: { amount: 0, currency: 'USD', interval: 'monthly' }
        });
        await subscription.save();

        const company = await Company.findById(companyId);
        if (company) {
            company.subscription.tier = 'developer';
            company.subscription.memberLimit = 1;
            await company.save();
        }
    }
    return subscription;
}

module.exports = {
    checkTrialStatus,
    enforceProjectLimit,
    enforceAIAccess,
    applyProTrial,
    createTrialSubscription,
    downgradeExpiredTrial,
    repairTrialTier,
    getOrCreateSubscription,
    getOrCreateTeamSubscription,
    TRIAL_TIER,
};
