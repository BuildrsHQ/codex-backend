const mongoose = require('mongoose');

const agentExecutionSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  sessionId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'AIPairSession',
    default: null,
  },
  taskId: { type: mongoose.Schema.Types.ObjectId, ref: 'LocalTask', default: null },
  projectId: { type: mongoose.Schema.Types.ObjectId, ref: 'LocalProject', default: null },
  taskTitle: {
    type: String,
    required: true,
  },
  summary: {
    type: String,
    default: '',
  },
  status: {
    type: String,
    enum: ['queued', 'idle', 'running', 'awaiting_review', 'awaiting_approval', 'approving', 'rejecting', 'approved', 'rejected', 'cancelled', 'completed', 'failed'],
    default: 'idle',
  },
  model: { type: String, default: '' },
  branch: { type: String, default: '' },
  baseBranch: { type: String, default: 'main' },
  contextSnapshot: { type: mongoose.Schema.Types.Mixed, default: null },
  plan: { type: String, default: '' },
  terminalLog: [{ timestamp: Date, type: { type: String }, message: String, metadata: mongoose.Schema.Types.Mixed }],
  // Plain execution history. Every writer (agentSocket, agent-v1, agentWorker)
  // uses `logs`, which was missing from the schema — strict mode silently
  // dropped it on save while in-memory pushes kept working, so history never
  // persisted. (terminalLog is the richer twin; unify on a quiet day.)
  logs: [{ timestamp: Date, message: String }],
  specRef: { type: String, default: null },
  filesChanged: [{ path: String, action: String, diff: String }],
  // Full proposed file bodies, staged on the agent branch. Applied to the VFS
  // (CodeFile) only when a human approves the execution.
  proposedChanges: [{ path: String, action: String, language: String, content: String }],
  validationResult: { type: mongoose.Schema.Types.Mixed, default: null },
  tweaks: [{ instruction: String, addedAt: Date, resultingDiff: String }],
  approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  approvedAt: { type: Date, default: null },
  // Set when an approval claims the execution. A claim older than the reclaim
  // window is treated as a crashed attempt and may be retried.
  approvalStartedAt: { type: Date, default: null },
  rejectedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  rejectedAt: { type: Date, default: null },
  rejectionReason: { type: String, default: '' },
  retryCount: { type: Number, default: 0 },
  startedAt: { type: Date, default: null },
  completedAt: { type: Date, default: null },
  // Cloud compute metering. Pricing/cost-per-hour is intentionally not
  // encoded here yet; we record hours and the claim timestamp so a future
  // pricing decision can bill without re-running executions.
  computeHours: { type: Number, default: 0, min: 0 },
  // Slice pre-charged by the compute preflight so the meter does not double
  // count it (or can release an unused remainder).
  computeReservationHours: { type: Number, default: 0, min: 0 },
  computeHoursMeteredAt: { type: Date, default: null },
  approvalRequired: {
    type: Boolean,
    default: false,
  },
  iterations: {
    type: Number,
    default: 0,
  },
  diffSummary: {
    filesChanged: { type: Number, default: 0 },
    insertions: { type: Number, default: 0 },
    deletions: { type: Number, default: 0 },
  },
  metadata: {
    type: Map,
    of: mongoose.Schema.Types.Mixed,
    default: {},
  },
  createdAt: {
    type: Date,
    default: Date.now,
  },
  updatedAt: {
    type: Date,
    default: Date.now,
  },
});

agentExecutionSchema.index({ userId: 1, sessionId: 1, status: 1 });
agentExecutionSchema.index({ createdAt: -1 });
// Stale-run reaper scans running executions by age once a minute.
agentExecutionSchema.index({ status: 1, updatedAt: 1 });
// Project list aggregates runs by project and by task (newest first). Without
// these the $or is a collection scan once executions accumulate.
agentExecutionSchema.index({ projectId: 1, createdAt: -1 });
agentExecutionSchema.index({ taskId: 1, createdAt: -1 });

// Every status change is pushed to the owner's live sessions. Covers saves,
// findOneAndUpdate and updateOne, so no call site has to remember to emit.
const realtimeBus = require('../utils/realtimeBus');
function broadcastStatus(userId, executionId, status) {
  if (!userId || !executionId || !status) return;
  realtimeBus.emitAgentExecutionStatus(String(userId), { executionId: String(executionId), status });
}
agentExecutionSchema.pre('save', function () {
  this.$locals.statusChanged = this.isNew || this.isModified('status');
});
agentExecutionSchema.post('save', function (doc) {
  if (doc.$locals && doc.$locals.statusChanged) broadcastStatus(doc.userId, doc._id, doc.status);
});
agentExecutionSchema.post('findOneAndUpdate', function (doc) {
  if (!doc) return;
  const update = this.getUpdate() || {};
  const status = update.status ?? (update.$set && update.$set.status);
  if (status) broadcastStatus(doc.userId, doc._id, status);
});
agentExecutionSchema.post('updateOne', function () {
  const update = this.getUpdate() || {};
  const status = update.status ?? (update.$set && update.$set.status);
  const id = this.getFilter()._id;
  // Only a single execution id; bulk filters (reaper sweeps) skip the push.
  const isSingleId = id instanceof mongoose.Types.ObjectId || (typeof id === 'string' && /^[a-f\d]{24}$/i.test(id));
  if (!status || !isSingleId) return;
  this.model.findById(id).select('userId').lean()
    .then((doc) => doc && broadcastStatus(doc.userId, id, status))
    .catch(() => {});
});

agentExecutionSchema.post('save', function (doc) {
  const terminalStatuses = ['awaiting_review', 'awaiting_approval', 'approved', 'rejected', 'completed', 'failed'];
  if (!terminalStatuses.includes(doc.status)) return;
  if (!doc.startedAt || !doc.completedAt || doc.computeHoursMeteredAt) return;
  if (process.env.NODE_ENV === 'test') return;
  if (mongoose.connection.readyState !== 1) return;
  setImmediate(() => {
    require('../utils/computeMeter').meterExecution(doc._id).catch((error) => {
      console.error('Compute metering failed:', error.message);
    });
  });
});
// Status polling filters on the metadata copy (agent-v1 + agentSocket).
agentExecutionSchema.index({ 'metadata.taskId': 1 });

module.exports = mongoose.model('AgentExecution', agentExecutionSchema);
