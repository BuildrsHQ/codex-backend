const mongoose = require('mongoose');

const localTaskSchema = new mongoose.Schema({
    userId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
        index: true
    },
    projectId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'LocalProject',
        default: null
    },
    companyId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Company',
        default: null
    },
    title: {
        type: String,
        required: true,
        trim: true
    },
    description: {
        type: String,
        default: ''
    },
    status: {
        type: String,
        enum: ['backlog', 'in_progress', 'in_review', 'blocked', 'done', 'pending', 'in-progress', 'completed', 'archived'],
        default: 'pending'
    },
    specIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Spec' }],
    figmaNodeId: { type: String, default: null },
    // Figma file the node belongs to; required for the agent to fetch the
    // design. Names are display-only caches.
    figmaFileKey: { type: String, default: null },
    figmaFileName: { type: String, default: null },
    figmaNodeName: { type: String, default: null },
    blockedBy: [{ type: mongoose.Schema.Types.ObjectId, ref: 'LocalTask' }],
    branch: { type: String, default: null },
    pullRequestId: { type: String, default: null },
    agentSessionId: { type: mongoose.Schema.Types.ObjectId, ref: 'AgentExecution', default: null },
    agentExecution: {
        status: {
            type: String,
            enum: ['idle', 'running', 'awaiting_approval', 'completed', 'failed', 'rejected'],
            default: 'idle'
        },
        error: { type: String, default: '' },
        agentBranch: String,
        specRef: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Spec'
        },
        logs: [{
            timestamp: Date,
            message: String
        }],
        diffSummary: {
            filesChanged: Number,
            insertions: Number,
            deletions: Number
        }
    },
    priority: {
        type: String,
        enum: ['critical', 'high', 'medium', 'low', 'urgent'],
        default: 'medium'
    },
    // Task types: local or linked to GitHub issue
    taskType: {
        type: String,
        enum: ['local', 'github', 'gitlab'],
        default: 'local'
    },
    // GitHub issue link (if taskType === 'github')
    githubIssueUrl: String,
    githubIssueNumber: Number,
    githubRepoName: String,
    // Assignee
    assignee: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        default: null
    },
    assigneeName: String,
    labels: [String],
    // Acceptance criteria the user confirmed on this task, keyed
    // `<specId>:<requirementId>`. The requirement text and its verification
    // status stay on the spec; this only records the manual tick.
    checkedCriteria: [{ type: String }],
    dueDate: Date,
    completedAt: Date,
    // For local tasks with Git
    isPushedToGit: {
        type: Boolean,
        default: false
    },
    createdAt: {
        type: Date,
        default: Date.now
    },
    updatedAt: {
        type: Date,
        default: Date.now
    }
});

// Update timestamp on save
localTaskSchema.pre('save', function(next) {
    this.updatedAt = Date.now();
    next();
});

// Index for faster queries
localTaskSchema.index({ userId: 1, status: 1 });
localTaskSchema.index({ userId: 1, completedAt: 1 });
localTaskSchema.index({ projectId: 1, status: 1 });
localTaskSchema.index({ userId: 1, companyId: 1, assignee: 1, status: 1 });
localTaskSchema.index({ assignee: 1, updatedAt: -1 });

module.exports = mongoose.model('LocalTask', localTaskSchema);