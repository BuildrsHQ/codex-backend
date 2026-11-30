const mongoose = require('mongoose');
const { MAX_COMPANY_MEMBERS } = require('../utils/companyLimits');

const companySchema = new mongoose.Schema({
    name: {
        type: String,
        required: true,
        trim: true
    },
    slug: {
        type: String,
        required: true,
        unique: true,
        lowercase: true
    },
    description: {
        type: String,
        default: ''
    },
    logo: {
        type: String,
        default: ''
    },
    owner: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },
    members: {
        type: [{
            user: {
                type: mongoose.Schema.Types.ObjectId,
                ref: 'User'
            },
            role: {
                type: String,
                enum: ['owner', 'admin', 'member', 'viewer'],
                default: 'member'
            },
            joinedAt: {
                type: Date,
                default: Date.now
            },
            invitedBy: {
                type: mongoose.Schema.Types.ObjectId,
                ref: 'User'
            }
        }],
        validate: {
            validator: (members) => !Array.isArray(members) || members.length <= MAX_COMPANY_MEMBERS,
            message: `A company cannot have more than ${MAX_COMPANY_MEMBERS} members`
        }
    },
    settings: {
        allowMemberInvites: {
            type: Boolean,
            default: false
        },
        requireApproval: {
            type: Boolean,
            default: true
        },
        // Render-style auto-deploy: save republishes. Off unless a workspace
        // explicitly opts in, so a save cannot deploy code without consent.
        autoDeploy: {
            type: Boolean,
            default: false
        },
        // Explicit agent merge/approval auto-redeploy. ON by default so merging
        // agent changes publishes automatically unless opted out.
        autoDeployOnMerge: {
            type: Boolean,
            default: true
        },
        // Background agent repairs failed deployments. ON by default; a
        // workspace can opt out without disabling deploys themselves.
        selfHeal: {
            type: Boolean,
            default: true
        },
        defaultRole: {
            type: String,
            enum: ['member', 'viewer'],
            default: 'member'
        }
    },
    subscription: {
        tier: {
            type: String,
            enum: ['developer', 'pro', 'pro_plus', 'team_standard', 'team_premium', 'enterprise'],
            default: 'developer'
        },
        memberLimit: {
            type: Number,
            default: 1  // Developer (free): 1 member only (owner)
        }
    },
    stats: {
        totalProjects: { type: Number, default: 0 },
        totalTasks: { type: Number, default: 0 },
        completedTasks: { type: Number, default: 0 },
        totalMeetings: { type: Number, default: 0 }
    },
    isActive: {
        type: Boolean,
        default: true
    }
}, {
    timestamps: true
});

// Index for faster queries
companySchema.index({ owner: 1 });
companySchema.index({ 'members.user': 1 });


module.exports = mongoose.model('Company', companySchema);
