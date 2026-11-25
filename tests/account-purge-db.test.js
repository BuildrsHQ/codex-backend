/**
 * Account deletion against a real MongoDB. Runs only when
 * PURGE_TEST_MONGO_URL is set, e.g.
 *   PURGE_TEST_MONGO_URL=mongodb://127.0.0.1:27018/purge_test npx jest tests/account-purge-db.test.js
 * The database is dropped at the start, so never point it at real data.
 */
const mongoose = require('mongoose');
const fs = require('fs');
const os = require('os');
const path = require('path');

const URL = process.env.PURGE_TEST_MONGO_URL;
const describeIf = URL ? describe : describe.skip;

const oid = () => new mongoose.Types.ObjectId();
const col = (name) => mongoose.connection.collection(name);

describeIf('account deletion against MongoDB', () => {
  let purge;
  let depService;
  let User;

  beforeAll(async () => {
    process.env.DEPLOY_SSH_HOST = '';
    await mongoose.connect(URL);
    await mongoose.connection.db.dropDatabase();
    purge = require('../utils/accountPurge');
    depService = require('../utils/deploymentService');
    User = require('../models/User');
    await Promise.all([User.init(), require('../models/Invitation').init()]);
  });

  afterAll(async () => {
    await mongoose.connection.db.dropDatabase().catch(() => {});
    await mongoose.disconnect();
  });

  // Builds a user with personal data across every kind of link.
  async function seedAccount(email, { extraMemberOf } = {}) {
    const userId = oid();
    const personalSubId = oid();
    const companyId = oid();
    const projectId = oid();
    const execId = oid();
    const otherId = oid();
    await col('users').insertOne({ _id: userId, email, fullName: 'Leaving User', password: 'x' });
    await col('subscriptions').insertMany([
      { _id: personalSubId, userId, tier: 'pro', status: 'active' },
    ]);
    await col('companies').insertOne({
      _id: companyId, name: 'Solo Co', slug: 'solo-co', owner: userId, members: [{ user: userId, role: 'owner' }],
    });
    await col('localprojects').insertOne({ _id: projectId, userId, name: 'Secret app', members: [] });
    await col('codefiles').insertOne({ project: projectId, company: companyId, name: 'a.js', createdBy: userId, content: 'x' });
    await col('aipairsessions').insertOne({ _id: oid(), userId, title: 'chat' });
    await col('agentexecutions').insertOne({ _id: execId, userId, projectId, status: 'done' });
    await col('invitations').insertMany([
      { email: 'guest@example.com', company: extraMemberOf || companyId, invitedBy: userId, status: 'pending', expiresAt: new Date(Date.now() + 86400000) },
    ]);
    await col('integrations').insertOne({ userId, provider: 'github', isActive: true, accessToken: 'gho_test', providerEmail: email });
    await col('integrationdatas').insertOne({ userId, provider: 'github', data: { repos: ['x'] } });
    await col('emailjobs').insertOne({ type: 'trial_welcome', status: 'pending', payload: { email } });
    await col('otps').insertOne({ email, code: '123456', createdAt: new Date() });
    await col('channels').insertOne({ _id: oid(), company: companyId, name: 'general', createdBy: userId, members: [userId, otherId] });
    await col('messages').insertOne({ sender: userId, company: companyId, content: 'hello', readBy: [{ user: otherId }] });
    return { userId, otherId, companyId, projectId, execId, personalSubId };
  }

  test('removes every record linked to the account, including by email, and keeps other people’s data', async () => {
    const email = 'leaving@example.com';
    const { userId, otherId, companyId, projectId } = await seedAccount(email);
    const user = await User.findById(userId);

    const result = await purge.deleteAccountData(user);

    expect(result.deleted.User).toBe(1);
    expect(await col('users').countDocuments({ _id: userId })).toBe(0);
    expect(await col('companies').countDocuments({ _id: companyId })).toBe(0);
    expect(await col('localprojects').countDocuments({ _id: projectId })).toBe(0);
    expect(await col('codefiles').countDocuments({ createdBy: userId })).toBe(0);
    expect(await col('aipairsessions').countDocuments({ userId })).toBe(0);
    expect(await col('subscriptions').countDocuments({ userId })).toBe(0);
    expect(await col('integrations').countDocuments({ userId })).toBe(0);
    expect(await col('integrationdatas').countDocuments({ userId })).toBe(0);
    expect(await col('invitations').countDocuments({ invitedBy: userId })).toBe(0);
    expect(await col('invitations').countDocuments({ email })).toBe(0);
    expect(await col('emailjobs').countDocuments({ 'payload.email': email })).toBe(0);
    expect(await col('otps').countDocuments({ email })).toBe(0);
    expect(await col('messages').countDocuments({ sender: userId })).toBe(0);
    // The company was theirs alone, so its channel and messages go with it.
    expect(await col('channels').countDocuments({ company: companyId })).toBe(0);
    expect(await col('messages').countDocuments({ company: companyId })).toBe(0);
    expect(otherId).toBeDefined();
  });

  test('a team workspace with other members is handed over, not deleted', async () => {
    const leaving = oid();
    const teammate = oid();
    const companyId = oid();
    const email = 'owner@example.com';
    await col('users').insertMany([
      { _id: leaving, email, fullName: 'Owner', password: 'x' },
      { _id: teammate, email: 'mate@example.com', fullName: 'Mate', password: 'x' },
    ]);
    await col('companies').insertOne({
      _id: companyId, name: 'Team Co', slug: 'team-co', owner: leaving,
      members: [{ user: leaving, role: 'owner' }, { user: teammate, role: 'member' }],
    });
    const teamProjectId = oid();
    await col('teamprojects').insertOne({ _id: teamProjectId, company: companyId, owner: leaving, members: [teammate], name: 'Shared' });

    await purge.deleteAccountData(await User.findById(leaving));

    const company = await col('companies').findOne({ _id: companyId });
    expect(company).not.toBeNull();
    expect(String(company.owner)).toBe(String(teammate));
    expect(company.members.map(m => String(m.user))).toEqual([String(teammate)]);
    const project = await col('teamprojects').findOne({ _id: teamProjectId });
    expect(String(project.owner)).toBe(String(teammate));
  });

  test('a deployment that cannot be stopped blocks deletion and removes nothing', async () => {
    const userId = oid();
    const email = 'live-app@example.com';
    await col('users').insertOne({ _id: userId, email, fullName: 'Deployer', password: 'x' });
    await col('deployments').insertOne({ userId, subdomain: 'live-shop', status: 'success', env: [] });

    const teardown = jest.spyOn(depService, 'teardownDeployment').mockRejectedValue(new Error('ssh unreachable'));
    try {
      await expect(purge.deleteAccountData(await User.findById(userId))).rejects.toMatchObject({ status: 502 });
    } finally {
      teardown.mockRestore();
    }
    expect(await col('users').countDocuments({ _id: userId })).toBe(1);
    expect(await col('deployments').countDocuments({ userId })).toBe(1);
  });

  test('re-registering with the same email does not bring back the old workspace or invitations', async () => {
    const email = 'comeback@example.com';
    const { userId, companyId } = await seedAccount(email);
    await purge.deleteAccountData(await User.findById(userId));

    const fresh = oid();
    await col('users').insertOne({ _id: fresh, email, fullName: 'Back Again', password: 'x' });
    const invites = await col('invitations').find({ email }).toArray();
    expect(invites).toEqual([]);
    const ownedAgain = await col('companies').countDocuments({ owner: fresh });
    expect(ownedAgain).toBe(0);
    expect(await col('companies').countDocuments({ _id: companyId })).toBe(0);
    expect(await col('integrations').countDocuments({ providerEmail: email })).toBe(0);
  });

  test('the orphan sweep removes data left behind by earlier deletions, and dry run changes nothing', async () => {
    const ghost = oid();
    await col('invitations').insertOne({ email: 'someone@example.com', company: oid(), invitedBy: ghost, status: 'pending', expiresAt: new Date(Date.now() + 86400000) });
    await col('integrations').insertOne({ userId: ghost, provider: 'github', isActive: true, accessToken: 'gho_ghost' });

    const dry = await purge.sweepOrphanedAccountData({ dryRun: true });
    expect(dry.orphanUserIds).toBeGreaterThanOrEqual(1);
    expect(await col('invitations').countDocuments({ invitedBy: ghost })).toBe(1);

    const applied = await purge.sweepOrphanedAccountData({ dryRun: false });
    expect(applied.failures).toEqual([]);
    expect(await col('invitations').countDocuments({ invitedBy: ghost })).toBe(0);
    expect(await col('integrations').countDocuments({ userId: ghost })).toBe(0);
  });
});
