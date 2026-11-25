/**
 * End-to-end account deletion: the real HTTP route, a real signed token and a
 * real MongoDB. Runs only when PURGE_TEST_MONGO_URL is set (the database is
 * dropped first, so never point it at real data).
 *
 *   PURGE_TEST_MONGO_URL=mongodb://127.0.0.1:27018/purge_e2e npx jest tests/account-delete-e2e.test.js
 */
const mongoose = require('mongoose');
const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');

jest.doMock('../utils/aiService', () => ({}));
jest.doMock('../utils/githubService', () => ({}));

const URL = process.env.PURGE_TEST_MONGO_URL;
const describeIf = URL ? describe : describe.skip;
const oid = () => new mongoose.Types.ObjectId();
const col = (name) => mongoose.connection.collection(name);

describeIf('DELETE /api/auth/delete-account against MongoDB', () => {
  let app;
  const email = 'staging-leaver@example.com';

  beforeAll(async () => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'e2e-test-secret-of-sufficient-length-1234';
    process.env.DEPLOY_SSH_HOST = '';
    await mongoose.connect(URL);
    await mongoose.connection.db.dropDatabase();
    const User = require('../models/User');
    await Promise.all([User.init(), require('../models/Invitation').init()]);
    const authRouter = require('../routes/auth');
    app = express();
    app.use(express.json());
    app.use('/api/auth', authRouter);
  });

  afterAll(async () => {
    await mongoose.connection.db.dropDatabase().catch(() => {});
    await mongoose.disconnect();
  });

  test('deletes the account, revokes its token immediately, and leaves no linked data behind', async () => {
    const userId = oid();
    const teammate = oid();
    const companyId = oid();
    const projectId = oid();
    await col('users').insertMany([
      { _id: userId, email, fullName: 'Staging Leaver', password: 'x', tokenVersion: 0 },
      { _id: teammate, email: 'teammate@example.com', fullName: 'Teammate', password: 'x', tokenVersion: 0 },
    ]);
    await col('subscriptions').insertOne({ userId, tier: 'pro', status: 'active' });
    await col('companies').insertOne({
      _id: companyId, name: 'Shared Co', slug: 'shared-co', owner: userId,
      members: [{ user: userId, role: 'owner' }, { user: teammate, role: 'member' }],
    });
    await col('localprojects').insertOne({ _id: projectId, userId, name: 'Personal', members: [] });
    await col('aipairsessions').insertOne({ _id: oid(), userId, title: 'chat' });
    await col('invitations').insertOne({
      email: 'guest@example.com', company: companyId, invitedBy: userId,
      status: 'pending', expiresAt: new Date(Date.now() + 86400000),
    });
    await col('integrations').insertOne({ userId, provider: 'github', isActive: true, accessToken: 'gho_staging' });
    await col('emailjobs').insertOne({ type: 'trial_welcome', status: 'pending', payload: { email } });

    const token = jwt.sign({ userId: String(userId), tokenVersion: 0 }, process.env.JWT_SECRET, { expiresIn: '1h' });

    // Missing confirmation is refused and deletes nothing.
    const refused = await request(app)
      .delete('/api/auth/delete-account')
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(refused.status).toBe(400);
    expect(await col('users').countDocuments({ _id: userId })).toBe(1);

    const res = await request(app)
      .delete('/api/auth/delete-account')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirm: 'DELETE' });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.deleted.User).toBe(1);
    expect(Array.isArray(res.body.warnings)).toBe(true);

    // The same token is refused straight away.
    const after = await request(app)
      .delete('/api/auth/delete-account')
      .set('Authorization', `Bearer ${token}`)
      .send({ confirm: 'DELETE' });
    expect(after.status).toBe(403);

    expect(await col('users').countDocuments({ _id: userId })).toBe(0);
    expect(await col('subscriptions').countDocuments({ userId })).toBe(0);
    expect(await col('localprojects').countDocuments({ userId })).toBe(0);
    expect(await col('aipairsessions').countDocuments({ userId })).toBe(0);
    expect(await col('integrations').countDocuments({ userId })).toBe(0);
    expect(await col('invitations').countDocuments({ invitedBy: userId })).toBe(0);
    expect(await col('emailjobs').countDocuments({ 'payload.email': email })).toBe(0);
    expect(await col('companies').countDocuments({ _id: companyId })).toBe(1);
    const shared = await col('companies').findOne({ _id: companyId });
    expect(String(shared.owner)).toBe(String(teammate));
    expect(shared.members.map(m => String(m.user))).toEqual([String(teammate)]);
  });

  test('a re-registration with the same email starts clean', async () => {
    const fresh = oid();
    await col('users').insertOne({ _id: fresh, email, fullName: 'Back Again', password: 'x', tokenVersion: 0 });
    expect(await col('invitations').countDocuments({ email: 'guest@example.com' })).toBe(0);
    expect(await col('integrations').countDocuments({ userId: fresh })).toBe(0);
    expect(await col('companies').countDocuments({ owner: fresh })).toBe(0);
    expect(await col('localprojects').countDocuments({ userId: fresh })).toBe(0);
  });
});
