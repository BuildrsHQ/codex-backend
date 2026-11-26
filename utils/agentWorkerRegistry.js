/**
 * Process-local worker registry. The worker route owns workers and this module
 * lets the stale-run reaper ask for termination without importing the router.
 * Other API instances can still mark a stale row failed; they cannot terminate
 * a worker owned by another instance, but that worker's callbacks check status.
 */
const active = new Map();

function registerWorker(executionId, worker) {
  active.set(String(executionId), worker);
}

function unregisterWorker(executionId, worker) {
  const key = String(executionId);
  if (active.get(key) === worker) active.delete(key);
}

async function terminateWorker(executionId) {
  const worker = active.get(String(executionId));
  if (!worker) return false;
  try {
    await worker.terminate();
    return true;
  } catch (error) {
    console.warn(`[agent-worker] termination failed for ${executionId}:`, error.message);
    return false;
  } finally {
    unregisterWorker(executionId, worker);
  }
}

module.exports = { registerWorker, unregisterWorker, terminateWorker };
