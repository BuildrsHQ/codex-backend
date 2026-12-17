/**
 * Agent run status is pushed to the owner on every change, whichever method
 * saved it. Runs against a real MongoDB; opt-in:
 *   TEST_MONGO_URL=mongodb://127.0.0.1:27018/agent_rt npx jest tests/agent-realtime-status.test.js
 */
const mongoose = require('mongoose');

const URL = process.env.TEST_MONGO_URL;
const describeIf = URL ? describe : describe.skip;

describeIf('agent execution status is pushed on every transition', () => {
  let AgentExecution;
  let realtimeBus;
  let emit;
  const userId = new mongoose.Types.ObjectId();

  beforeAll(async () => {
    await mongoose.connect(URL);
    await mongoose.connection.db.dropDatabase();
    realtimeBus = require('../utils/realtimeBus');
    emit = jest.spyOn(realtimeBus, 'emitAgentExecutionStatus').mockImplementation(() => {});
    AgentExecution = require('../models/AgentExecution');
    await AgentExecution.init();
  });

  afterAll(async () => {
    emit.mockRestore();
    await mongoose.connection.db.dropDatabase().catch(() => {});
    await mongoose.disconnect();
  });

  beforeEach(() => emit.mockClear());

  test('creating a run announces its status', async () => {
    const run = await AgentExecution.create({ userId, status: 'queued', taskTitle: 'x' });
    expect(emit).toHaveBeenCalledWith(String(userId), { executionId: String(run._id), status: 'queued' });
  });

  test('a save that changes status announces it; a save that does not, stays quiet', async () => {
    const run = await AgentExecution.create({ userId, status: 'running', taskTitle: 'x' });
    emit.mockClear();
    run.status = 'awaiting_review';
    await run.save();
    expect(emit).toHaveBeenCalledWith(String(userId), { executionId: String(run._id), status: 'awaiting_review' });

    emit.mockClear();
    run.summary = 'more detail';
    await run.save();
    expect(emit).not.toHaveBeenCalled();
  });

  test('findOneAndUpdate with a status announces it (the approval path)', async () => {
    const run = await AgentExecution.create({ userId, status: 'awaiting_approval', taskTitle: 'x' });
    emit.mockClear();
    await AgentExecution.findOneAndUpdate({ _id: run._id, userId }, { $set: { status: 'approved' } }, { returnDocument: 'after' });
    expect(emit).toHaveBeenCalledWith(String(userId), { executionId: String(run._id), status: 'approved' });
  });

  test('updateOne on a single run announces the owner and status (the reaper path)', async () => {
    const run = await AgentExecution.create({ userId, status: 'running', taskTitle: 'x' });
    emit.mockClear();
    await AgentExecution.updateOne({ _id: run._id }, { $set: { status: 'failed' } });
    // The owner lookup is asynchronous; wait for it rather than a fixed delay.
    for (let i = 0; i < 50 && emit.mock.calls.length === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(emit).toHaveBeenCalledWith(String(userId), { executionId: String(run._id), status: 'failed' });
  });

  test('bulk updates are not pushed one by one', async () => {
    await AgentExecution.create({ userId, status: 'running', taskTitle: 'x' });
    emit.mockClear();
    await AgentExecution.updateMany({ userId }, { $set: { status: 'cancelled' } });
    expect(emit).not.toHaveBeenCalled();
  });
});
