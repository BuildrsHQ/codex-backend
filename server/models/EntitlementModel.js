const mongoose = require('mongoose');
const { encryptSecret, decryptSecret } = require('../../utils/secretCrypto');

const entitlementSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    teamId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', default: null },
    plan: {
      type: String,
      enum: ['developer', 'pro', 'pro_plus', 'team_standard', 'team_premium', 'enterprise'],
      default: 'developer',
    },
    status: {
      type: String,
      enum: ['active', 'trial', 'past_due', 'cancelled', 'expired'],
      default: 'active',
    },
    provider: {
      type: String,
      enum: ['paystack', 'flutterwave', 'manual'],
      default: 'paystack',
    },
    providerRef: String,
    // Written by applyWebhookEvent (cancel flow reads providerSubscriptionId
    // to cancel at the provider). Missing these, strict mode silently dropped
    // them and provider-cancel could never fire.
    providerCustomerId: { type: String, default: null },
    providerSubscriptionId: { type: String, default: null },
    // Paystack recurring: authorization code to charge + email token to disable.
    providerAuthorizationCode: { type: String, default: null, set: encryptSecret, get: decryptSecret },
    providerEmailToken: { type: String, default: null, set: encryptSecret, get: decryptSecret },
    cancelAtPeriodEnd: { type: Boolean, default: false },
    currency: { type: String, default: 'USD' },
    country: { type: String, default: '' },
    currentPeriodEnd: { type: Date, default: null },
    // Manual enterprise provisioning stores the contracted amount in minor
    // units plus a signature over the identity/amount/status/period fields.
    amountMinor: { type: Number, default: null, min: 0 },
    entitlementSignature: { type: String, default: null },
    lastEventId: { type: String, default: null },
    creditsRemaining: { type: Number, default: 0 },
    computeHoursRemaining: { type: Number, default: 0 },
    seatCount: { type: Number, default: 1 },
    allowOverage: { type: Boolean, default: false },
    overageRatePerToken: { type: Number, default: 0 },
    teamPooledCredits: { type: Number, default: 0 },
    teamMemberCreditsUsed: [{
      userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      creditsUsed: { type: Number, default: 0 },
      computeUsed: { type: Number, default: 0 },
    }],
    failedPayments: { type: Number, default: 0 },
    gracePeriodEndsAt: { type: Date, default: null },
    appliedEventIds: { type: [String], default: [] },
    tierPricing: {
      monthlyCreditLimit: { type: Number, default: 0 },
      cloudComputeHours: { type: Number, default: 0 },
      maxConcurrentJobs: { type: Number, default: 0 },
      taskTimeoutMinutes: { type: Number, default: 5 },
      maxDebugHostRooms: { type: Number, default: 0 },
      maxDebugParticipants: { type: Number, default: 0 },
      maxDeployments: { type: Number, default: 1 },
      specEngineLevel: { type: String, enum: ['read_only', 'full_sdd', 'realtime_drift', 'team_library', 'cross_repo', 'custom'], default: 'read_only' },
      webrtcEnabled: { type: Boolean, default: false },
    },
  },
  { timestamps: true }
);

entitlementSchema.index({ status: 1 });
entitlementSchema.index({ teamId: 1 });
entitlementSchema.index({ userId: 1, status: 1 });

entitlementSchema.methods.isActive = function () {
  return this.status === 'active' || this.status === 'trial';
};

module.exports = mongoose.model('Entitlement', entitlementSchema);
