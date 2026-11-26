/**
 * A run's outcome is written as a conditional update on its current state. The
 * worker saves the run too; a save of a stale copy used to fail with a version
 * error and drop the outcome. Opt-in against MongoDB:
 *   TEST_MONGO_URL=mongodb://127.0.0.1:27018/agent_transitions npx jest tests/agent-run-transitions.test.js
 */
const mongoose = require('mongoose');

const URL = process.env.TEST_MONGO_URL;
const describeIf = URL ? describe : describe.skip;

describeIf('agent run outcomes are conditional writes', () => {
  let AgentExecution;
  const userId = new mongoose.Types.ObjectId();

  beforeAll(async () => {
    await mongoose.connect(URL);
    await mongoose.connection.db.dropDatabase();
    AgentExecution = require('../models/AgentExecution');
    await AgentExecution.init();
  });
  afterAll(async () => {
    await mongoose.connection.db.dropDatabase().catch(() => {});
    await mongoose.disconnect();
  });

  const success = (id) => AgentExecution.updateOne(
    { _id: id, status: { $in: ['queued', 'idle', 'running'] } },
    { $set: { status: 'awaiting_review', completedAt: new Date() }, $push: { logs: { timestamp: new Date(), message: 'done' } } }
  );
  const failure = (id) => AgentExecution.updateOne(
    { _id: id, status: { $in: ['queued', 'idle', 'running'] } },
    { $set: { status: 'failed', completedAt: new Date(), summary: 'boom' } }
  );

  test('a run the worker already finished keeps the worker status; the write does not throw', async () => {
    const run = await AgentExecution.create({ userId, taskTitle: 't', status: 'running' });
    // The worker saves its own copy first.
    await AgentExecution.updateOne({ _id: run._id }, { $set: { status: 'awaiting_approval' } });
    await expect(success(run._id)).resolves.toMatchObject({ acknowledged: true });
    const after = await AgentExecution.findById(run._id).lean();
    expect(after.status).toBe('awaiting_approval');
  });

  test('a running run moves to review on success and the outcome is recorded', async () => {
    const run = await AgentExecution.create({ userId, taskTitle: 't', status: 'running' });
    await success(run._id);
    const after = await AgentExecution.findById(run._id).lean();
    expect(after.status).toBe('awaiting_review');
    expect(after.completedAt).toBeTruthy();
    expect(after.logs.map((l) => l.message)).toContain('done');
  });

  test('a late failure does not overwrite a run that reached review', async () => {
    const run = await AgentExecution.create({ userId, taskTitle: 't', status: 'awaiting_approval' });
    await failure(run._id);
    expect((await AgentExecution.findById(run._id).lean()).status).toBe('awaiting_approval');
  });

  test('a cancelled run is never overwritten by a late outcome', async () => {
    const run = await AgentExecution.create({ userId, taskTitle: 't', status: 'cancelled' });
    await success(run._id);
    await failure(run._id);
    expect((await AgentExecution.findById(run._id).lean()).status).toBe('cancelled');
  });
});
