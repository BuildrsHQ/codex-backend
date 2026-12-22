const AgentExecution = require('../models/AgentExecution');
const LocalTask = require('../models/LocalTask');
const { terminateWorker } = require('./agentWorkerRegistry');
const CreditPoolService = require('./creditPoolService');

// Delegate runs get a hard 30-minute worker timeout (routes/agent-v1.js), and the
// socket path bounds each model call, so anything shorter would reap live runs.
// One hour is past every legitimate run and still frees concurrency slots quickly.
const DEFAULT_STALE_AFTER_MS = 60 * 60 * 1000;
// Worker runs have a hard 30-minute timeout; reap shortly after it so a lost
// callback does not hold a concurrency slot for hours.
const WORKER_STALE_AFTER_MS = 40 * 60 * 1000;
const DEFAULT_BATCH_SIZE = 100;
const STALE_SUMMARY = 'Execution stalled and was marked failed by the stale-run reaper.';
const ACTIVE_STATUSES = ['queued', 'running'];

function configuredStaleAfterMs() {
    const configured = Number.parseInt(process.env.AGENT_EXECUTION_STALE_MS, 10);
    return Number.isFinite(configured) && configured > 0 ? configured : DEFAULT_STALE_AFTER_MS;
}

function staleExecutionFilter(now, staleAfterMs, hasExplicitStaleAfterMs) {
    const cutoff = new Date(now.getTime() - staleAfterMs);
    if (hasExplicitStaleAfterMs) {
        return {
            status: { $in: ACTIVE_STATUSES },
            updatedAt: { $lt: cutoff },
        };
    }
    const workerCutoff = new Date(now.getTime() - Math.min(staleAfterMs, WORKER_STALE_AFTER_MS));
    return {
        status: { $in: ACTIVE_STATUSES },
        $or: [
            { 'metadata.executionKind': { $ne: 'socket' }, updatedAt: { $lt: workerCutoff } },
            { 'metadata.executionKind': 'socket', updatedAt: { $lt: cutoff } },
        ],
    };
}

async function reapStaleAgentExecutions(options = {}) {
    const now = options.now instanceof Date ? options.now : new Date();
    const hasExplicitStaleAfterMs = Number.isFinite(options.staleAfterMs) && options.staleAfterMs > 0;
    const staleAfterMs = hasExplicitStaleAfterMs
        ? options.staleAfterMs
        : configuredStaleAfterMs();
    const batchSize = Number.isFinite(options.batchSize) && options.batchSize > 0
        ? Math.floor(options.batchSize)
        : DEFAULT_BATCH_SIZE;
    const filter = staleExecutionFilter(now, staleAfterMs, hasExplicitStaleAfterMs);

    const stale = await AgentExecution.find(filter)
        .select('_id taskId userId metadata')
        .limit(batchSize)
        .lean();

    let reaped = 0;
    for (const execution of stale) {
        const result = await AgentExecution.updateOne(
            { _id: execution._id, ...filter },
            {
                $set: {
                    status: 'failed',
                    completedAt: now,
                    updatedAt: now,
                    summary: STALE_SUMMARY,
                },
                $push: {
                    logs: { timestamp: now, message: STALE_SUMMARY },
                    terminalLog: { timestamp: now, type: 'error', message: STALE_SUMMARY },
                },
            }
        );
        if (!result?.modifiedCount) continue;

        reaped += 1;
        const meta = execution?.metadata;
        const startedFrom = typeof meta?.get === 'function' ? meta.get('startedFrom') : meta?.startedFrom;
        const billingExempt = (typeof meta?.get === 'function' ? meta.get('billingExempt') : meta?.billingExempt) === true;
        const creditsCharged = Number((typeof meta?.get === 'function' ? meta.get('creditsCharged') : meta?.creditsCharged) || 0);
        const creditRefunded = Boolean(typeof meta?.get === 'function' ? meta.get('creditRefunded') : meta?.creditRefunded);
        if (!billingExempt && startedFrom !== 'deployment-self-heal' && !creditRefunded && creditsCharged > 0 && execution?.userId) {
          const refund = await CreditPoolService.refundCredits(execution.userId, creditsCharged).catch((err) => {
            console.error('[agent-reaper] credit refund error:', err.message);
            return null;
          });
          if (refund?.success) {
            await AgentExecution.updateOne({ _id: execution._id }, { $set: { 'metadata.creditRefunded': true } }).catch(() => {});
          }
        }
        // Marking the row failed is not enough: a worker owned by this process
        // may still be making model calls. Stop it before leaving the row as
        // failed. Remote instances' callbacks already check the stored status.
        await terminateWorker(execution._id);
        if (!execution.taskId) continue;

        try {
            await LocalTask.updateOne(
                { _id: execution.taskId, 'agentExecution.status': { $in: ACTIVE_STATUSES } },
                {
                    $set: {
                        'agentExecution.status': 'failed',
                        'agentExecution.error': STALE_SUMMARY,
                        updatedAt: now,
                    },
                    $push: {
                        'agentExecution.logs': { timestamp: now, message: STALE_SUMMARY },
                    },
                }
            );
        } catch (error) {
            console.error('[agent-reaper] failed to mirror task state:', error.message);
        }
    }

    return { scanned: stale.length, reaped };
}

module.exports = {
    DEFAULT_STALE_AFTER_MS,
    WORKER_STALE_AFTER_MS,
    STALE_SUMMARY,
    configuredStaleAfterMs,
    reapStaleAgentExecutions,
};
