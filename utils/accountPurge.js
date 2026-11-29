/**
 * Account deletion: removes everything an account owns or is linked to.
 *
 * Every field in a model schema that can point at a user (an ObjectId ref to
 * User, or an email) must appear in USER_FIELD_RULES. tests/account-purge-
 * coverage.test.js fails when a new model or field is added without a rule, so
 * deleted data cannot silently survive.
 *
 * Actions, per field:
 *   delete   remove the documents (children cascade with their parent)
 *   pull     remove the user from a membership or participant array
 *   nullify  keep the document, clear the user reference (actor fields)
 *
 * Policy: anything the user created is deleted. Team resources the user owns
 * with other members still in them are handed to a remaining member instead.
 *
 * Outside the database, deletion first stops live deployments, removes git
 * storage, revokes the GitHub grant and cancels Stripe subscriptions. If one of
 * those cannot be completed the request fails before any data is removed, so
 * the account can be retried.
 */

const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const { memberUserId } = require('./members');
const gitService = require('./gitService');
const depService = require('./deploymentService');
const { deleteProfilePicture, deleteProfilePicturesForUser } = require('./profilePictureStorage');

const MODELS_DIR = path.join(__dirname, '..', 'models');

class AccountPurgeError extends Error {
  constructor(message, status = 503) {
    super(message);
    this.name = 'AccountPurgeError';
    this.status = status;
  }
}

// Models are looked up by their registered name (a file can declare a model
// under a different name, e.g. models/SpecModel.js registers 'Spec').
let modelsLoaded = false;
function loadModel(name) {
  if (!modelsLoaded) {
    for (const file of fs.readdirSync(MODELS_DIR)) {
      if (!file.endsWith('.js')) continue;
      try { require(path.join(MODELS_DIR, file)); } catch (_) {}
    }
    modelsLoaded = true;
  }
  return mongoose.model(name);
}

// Id values are compared as ObjectIds on the raw driver; emails pass through.
function asObjectIds(values) {
  return values.map(v => (
    /^[a-f\d]{24}$/i.test(String(v)) ? new mongoose.Types.ObjectId(String(v)) : v
  ));
}

// --- declarative rules ----------------------------------------------------

const USER_FIELD_RULES = [
  // Personal data: owned by the account.
  { model: 'AIPairSession', path: 'userId', action: 'delete' },
  { model: 'AdminAudit', path: 'actorUserId', action: 'nullify' },
  { model: 'AdminSession', path: 'userId', action: 'delete' },
  { model: 'AgentExecution', path: 'userId', action: 'delete' },
  { model: 'AgentExecution', path: 'approvedBy', action: 'nullify' },
  { model: 'AgentExecution', path: 'rejectedBy', action: 'nullify' },
  { model: 'AuditLog', path: 'actor', action: 'delete' },
  { model: 'AuditLog', path: 'email', match: 'email', action: 'delete' },
  { model: 'AuditOutbox', path: 'payload.email', match: 'email', action: 'delete', untyped: true },
  { model: 'AuditOutbox', path: 'payload.actorId', action: 'delete', untyped: true },
  { model: 'BillingSchedule', path: 'userId', action: 'delete' },
  { model: 'ChatMessage', path: 'userId', action: 'delete' },
  { model: 'CodeChange', path: 'userId', action: 'delete' },
  { model: 'DesignToken', path: 'userId', action: 'delete' },
  { model: 'Deployment', path: 'userId', action: 'delete' },
  { model: 'FigmaDesignSnapshot', path: 'userId', action: 'delete' },
  { model: 'Integration', path: 'userId', action: 'delete' },
  { model: 'IntegrationData', path: 'userId', action: 'delete' },
  { model: 'LocalProject', path: 'userId', action: 'delete' },
  { model: 'LocalTask', path: 'userId', action: 'delete' },
  { model: 'Notification', path: 'userId', action: 'delete' },
  { model: 'Notification', path: 'actor', action: 'nullify' },
  { model: 'OTP', path: 'email', match: 'email', action: 'delete' },
  { model: 'Payment', path: 'userId', action: 'nullify' },
  { model: 'Payment', path: 'refunds.initiatedBy', action: 'nullify' },
  { model: 'PlatformSettings', path: 'updatedBy', action: 'nullify' },
  { model: 'Standup', path: 'user', action: 'delete' },
  { model: 'SubagentExecution', path: 'userId', action: 'delete' },
  { model: 'Subscription', path: 'userId', action: 'delete' },
  { model: 'SupportAgent', path: 'email', match: 'email', action: 'delete' },
  { model: 'SupportTicket', path: 'userId', action: 'delete' },
  { model: 'SupportTicket', path: 'guestEmail', match: 'email', action: 'delete' },
  { model: 'SupportTicket', path: 'assignedTo', action: 'nullify' },
  { model: 'SupportTicket', path: 'reviewedBy', action: 'nullify' },
  { model: 'TerminalLog', path: 'userId', action: 'delete' },
  { model: 'TicketAnalysis', path: 'userId', action: 'delete' },
  { model: 'TwoFactorChallenge', path: 'userId', action: 'delete' },
  { model: 'TeamActivity', path: 'user', action: 'delete' },
  { model: 'TeamActivity', path: 'metadata.targetUser', action: 'delete' },
  { model: 'UserActivityDay', path: 'userId', action: 'delete' },
  { model: 'Waitlist', path: 'email', match: 'email', action: 'delete' },
  { model: 'EmailJob', path: 'payload.email', match: 'email', action: 'delete', untyped: true },
  { model: 'AuthLockout', path: 'key', match: 'email', action: 'delete' },
  { model: 'Message', path: 'sender', action: 'delete' },
  { model: 'Message', path: 'recipient', action: 'nullify' },

  // Things the user created inside shared or team spaces.
  { model: 'CodeFile', path: 'createdBy', action: 'delete' },
  { model: 'CodeFile', path: 'lastModifiedBy', action: 'nullify' },
  { model: 'CodeFile', path: 'versions.modifiedBy', action: 'nullify' },
  { model: 'CodeFile', path: 'collaborators.user', action: 'pull' },
  { model: 'CodeFile', path: 'activeCollaborators.userId', action: 'pull' },
  { model: 'CollaborationSession', path: 'createdBy', action: 'delete' },
  { model: 'CollaborationSession', path: 'participants.userId', action: 'pull' },
  { model: 'Channel', path: 'createdBy', action: 'nullify' },
  { model: 'Channel', path: 'members.user', action: 'pull' },
  { model: 'Channel', path: 'members', action: 'pull' },
  { model: 'DebugHandoff', path: 'createdBy', action: 'delete' },
  { model: 'DebugHandoff', path: 'resolvedBy', action: 'nullify' },
  { model: 'DebugHandoff', path: 'access.invitedUserIds', action: 'pull' },
  { model: 'DesignSyncSession', path: 'createdBy', action: 'delete' },
  { model: 'EphemeralSandbox', path: 'createdBy', action: 'delete' },
  { model: 'FileUpload', path: 'uploadedBy', action: 'delete', before: 'removeUploadFiles' },
  { model: 'FileUpload', path: 'sharedWith.user', action: 'pull' },
  { model: 'FileUpload', path: 'versions.uploadedBy', action: 'nullify' },
  { model: 'Invitation', path: 'invitedBy', action: 'delete' },
  { model: 'Invitation', path: 'acceptedBy', action: 'nullify' },
  { model: 'Invitation', path: 'email', match: 'email', action: 'delete' },
  { model: 'LocalTask', path: 'assignee', action: 'nullify' },
  { model: 'McpServer', path: 'createdBy', action: 'delete' },
  { model: 'MeetingOverlay', path: 'hostUserId', action: 'delete' },
  { model: 'MeetingOverlay', path: 'access.invitedUserIds', action: 'pull' },
  { model: 'MeetingRoom', path: 'host', action: 'delete' },
  { model: 'MeetingRoom', path: 'participants.user', action: 'pull' },
  { model: 'Message', path: 'reactions.user', action: 'pull' },
  { model: 'Message', path: 'readBy.user', action: 'pull' },
  { model: 'PersistentDebugRoom', path: 'host', action: 'delete' },
  { model: 'PersistentDebugRoom', path: 'createdBy', action: 'delete' },
  { model: 'PersistentDebugRoom', path: 'participants.userId', action: 'pull' },
  { model: 'PersistentDebugRoom', path: 'participants.email', match: 'email', action: 'pull' },
  { model: 'PersistentDebugRoom', path: 'invites.email', match: 'email', action: 'pull' },
  { model: 'PersistentDebugRoom', path: 'invites.invitedBy', action: 'nullify' },
  { model: 'PersistentDebugRoom', path: 'chat.userId', action: 'pull' },
  { model: 'PersistentDebugRoom', path: 'activity.actorId', action: 'pull' },
  { model: 'Pipeline', path: 'createdBy', action: 'delete' },
  { model: 'PipelineRun', path: 'triggeredBy', action: 'delete' },
  { model: 'Spec', path: 'createdBy', action: 'delete' },
  { model: 'TeamConvention', path: 'createdBy', action: 'delete' },
  { model: 'TeamTask', path: 'createdBy', action: 'delete' },
  { model: 'TeamTask', path: 'assignedTo', action: 'nullify' },
  { model: 'TeamTask', path: 'comments.user', action: 'pull' },

  // Team ownership: transferred to a remaining member, or deleted when the
  // user is the only one left (handled by ownershipTransfers below).
  { model: 'Company', path: 'owner', action: 'special' },
  { model: 'Company', path: 'members.user', action: 'pull' },
  { model: 'Company', path: 'members.invitedBy', action: 'nullify' },
  { model: 'TeamProject', path: 'owner', action: 'special' },
  { model: 'TeamProject', path: 'members.user', action: 'pull' },
  { model: 'LocalProject', path: 'members', action: 'pull' },
];

// Paths the guard test accepts without a rule. Each needs a reason.
const COVERAGE_EXEMPTIONS = {
  'Integration.providerEmail': 'GitHub/provider identity on the integration row; removed with the row (userId rule).',
  'User.email': 'The account itself; removed last by deleteAccountData.',
  'User.onboarding.invites.email': 'Stored on the account; removed with the account.',
  'Withdrawal.requestedBy': 'Financial payout ledger retained for accounting/audit compliance (required field).',
};

// --- helpers ----------------------------------------------------------------

// Splits a dotted schema path at its first array: 'members.user' -> array
// 'members', field 'user'. A bare array ('access.invitedUserIds') has no field.
function splitPath(schema, dotted) {
  const parts = dotted.split('.');
  for (let i = 1; i <= parts.length; i += 1) {
    const prefix = parts.slice(0, i).join('.');
    const type = schema.path(prefix);
    if (type && type.instance === 'Array') {
      const rest = parts.slice(i).join('.');
      return { array: prefix, field: rest || null };
    }
  }
  return { array: null, field: null };
}

function idOf(value) {
  return value && value.user !== undefined ? String(value.user) : String(value);
}

// For every model, the top-level paths that reference it. Used to cascade a
// deletion to whatever belongs to the removed parent (projects -> files, etc.).
let childIndex = null;
function childRefsOf(parentName) {
  if (!childIndex) {
    childIndex = new Map();
    for (const file of fs.readdirSync(MODELS_DIR)) {
      if (!file.endsWith('.js')) continue;
      let model;
      try { model = loadModel(file.slice(0, -3)); } catch (_) { continue; }
      if (!model || !model.schema) continue;
      model.schema.eachPath((p, type) => {
        const ref = type.options && type.options.ref;
        if (!ref || p.includes('.') || type.instance !== 'ObjectId') return;
        if (!childIndex.has(ref)) childIndex.set(ref, []);
        childIndex.get(ref).push([model.modelName, p]);
      });
    }
  }
  return childIndex.get(parentName) || [];
}

async function cascadeDelete(name, ids, seen = new Set(), counts = {}) {
  const fresh = [];
  for (const id of ids) {
    const key = `${name}:${String(id)}`;
    if (!seen.has(key)) { seen.add(key); fresh.push(id); }
  }
  if (!fresh.length) return counts;
  for (const [child, field] of childRefsOf(name)) {
    const childIds = await loadModel(child).distinct('_id', { [field]: { $in: fresh } });
    if (childIds.length) await cascadeDelete(child, childIds, seen, counts);
  }
  const result = await loadModel(name).deleteMany({ _id: { $in: fresh } });
  counts[name] = (counts[name] || 0) + (result.deletedCount || 0);
  return counts;
}

function addCount(counts, name, n) {
  if (n > 0) counts[name] = (counts[name] || 0) + n;
}

// --- team ownership ---------------------------------------------------------

// Companies and team projects the given users own. Each is handed to another
// member when one remains, otherwise it is deleted with everything in it.
async function transferOwnership(modelName, ids, counts, { dryRun }) {
  const Model = loadModel(modelName);
  const docs = await Model.find({ owner: { $in: ids } }).lean();
  const leaving = ids.map(String);
  const soleIds = [];
  for (const doc of docs) {
    const others = (doc.members || []).filter(m => !leaving.includes(idOf(m)));
    if (others.length) {
      if (dryRun) continue;
      const next = memberUserId(others[0]);
      // Targeted update: a full save would fail validation on older records.
      const update = { $set: { owner: next } };
      const arrayFilters = [];
      if (modelName === 'Company') {
        update.$set['members.$[m].role'] = 'owner';
        arrayFilters.push({ 'm.user': next });
      }
      await Model.updateOne({ _id: doc._id }, update, arrayFilters.length ? { arrayFilters } : {});
      addCount(counts, `${modelName}.ownershipTransferred`, 1);
    } else {
      soleIds.push(doc._id);
    }
  }
  if (soleIds.length) {
    if (dryRun) addCount(counts, `${modelName}.wouldDelete`, soleIds.length);
    else await cascadeDelete(modelName, soleIds, new Set(), counts);
  }
  return soleIds;
}

// --- uploads on disk --------------------------------------------------------

async function removeUploadFiles(filter) {
  const FileUpload = loadModel('FileUpload');
  const uploads = await FileUpload.find(filter).select('url').lean();
  for (const upload of uploads) {
    if (upload.url && upload.url.startsWith('/uploads/')) {
      const filePath = path.join(__dirname, '..', upload.url.split('?')[0]);
      try { if (fs.existsSync(filePath)) fs.unlinkSync(filePath); } catch (_) {}
    }
  }
}

const BEFORE_HOOKS = { removeUploadFiles };

// --- rule execution ---------------------------------------------------------

async function applyRule(rule, values, counts, { dryRun }) {
  const Model = loadModel(rule.model);
  const { array, field } = rule.untyped
    ? { array: null, field: null }
    : splitPath(Model.schema, rule.path);
  const label = `${rule.model}.${rule.path}`;

  if (rule.action === 'delete') {
    const filter = { [rule.path]: { $in: values } };
    if (dryRun) {
      addCount(counts, `${label}:would-delete`, await Model.countDocuments(filter));
      return;
    }
    if (rule.before) await BEFORE_HOOKS[rule.before](filter);
    const ids = await Model.distinct('_id', filter);
    await cascadeDelete(rule.model, ids, new Set(), counts);
    return;
  }

  if (rule.action === 'pull') {
    // Pulls go through the raw driver: Mongoose would try to cast bare ids
    // against subdocument arrays (members can hold either shape).
    const raw = Model.collection;
    const objectIds = asObjectIds(values);
    if (array && field) {
      const filter = { [`${array}.${field}`]: { $in: objectIds } };
      if (dryRun) { addCount(counts, `${label}:would-pull`, await raw.countDocuments(filter)); return; }
      const sub = await raw.updateMany(filter, { $pull: { [array]: { [field]: { $in: objectIds } } } });
      addCount(counts, label, sub.modifiedCount || 0);
      // Pre-backfill memberships are bare ids in the same array.
      const bare = await raw.updateMany({ [array]: { $in: objectIds } }, { $pull: { [array]: { $in: objectIds } } });
      addCount(counts, label, bare.modifiedCount || 0);
      return;
    }
    const target = array || rule.path;
    const filter = { [target]: { $in: objectIds } };
    if (dryRun) { addCount(counts, `${label}:would-pull`, await raw.countDocuments(filter)); return; }
    const result = await raw.updateMany(filter, { $pull: { [target]: { $in: objectIds } } });
    addCount(counts, label, result.modifiedCount || 0);
    return;
  }

  if (rule.action === 'nullify') {
    if (array && field) {
      const filter = { [rule.path]: { $in: values } };
      if (dryRun) { addCount(counts, `${label}:would-clear`, await Model.countDocuments(filter)); return; }
      const result = await Model.updateMany(
        filter,
        { $set: { [`${array}.$[entry].${field}`]: null } },
        { arrayFilters: [{ [`entry.${field}`]: { $in: values } }] }
      );
      addCount(counts, label, result.modifiedCount || 0);
      return;
    }
    const filter = { [rule.path]: { $in: values } };
    if (dryRun) { addCount(counts, `${label}:would-clear`, await Model.countDocuments(filter)); return; }
    const result = await Model.updateMany(filter, { $set: { [rule.path]: null } });
    addCount(counts, label, result.modifiedCount || 0);
  }
}

// Removes every trace of the given user ids (and emails) from the database.
// Ownership transfers run first so cascades start from the right parents.
async function purgeUserData(userIds, { emails = [], dryRun = false } = {}) {
  const counts = {};
  const ids = asObjectIds(userIds);
  if (!ids.length) return counts;
  const emailValues = emails.map(e => String(e).toLowerCase());

  await transferOwnership('Company', ids, counts, { dryRun });
  await transferOwnership('TeamProject', ids, counts, { dryRun });

  const order = { pull: 0, nullify: 1, delete: 2 };
  const rules = USER_FIELD_RULES
    .filter(rule => rule.action !== 'special')
    .sort((a, b) => order[a.action] - order[b.action]);
  for (const rule of rules) {
    const values = rule.match === 'email' ? emailValues : ids;
    if (!values.length) continue;
    await applyRule(rule, values, counts, { dryRun });
  }
  return counts;
}

// --- external systems -------------------------------------------------------

function removeGitStorage({ workspaceIds, projectIds, executionIds }) {
  const { repositories, worktrees } = gitService.storageRoots;
  const rm = (target) => { try { fs.rmSync(target, { recursive: true, force: true }); } catch (_) {} };
  const entries = (root) => {
    try { return fs.readdirSync(root).map(name => path.join(root, name)); } catch (_) { return []; }
  };
  for (const ws of workspaceIds) {
    rm(path.join(repositories, String(ws)));
    rm(path.join(worktrees, String(ws)));
  }
  for (const pid of projectIds) {
    for (const wsDir of entries(repositories)) rm(path.join(wsDir, 'projects', String(pid)));
    for (const wsDir of entries(worktrees)) {
      for (const projectDir of entries(wsDir)) {
        if (path.basename(projectDir) === String(pid)) rm(projectDir);
      }
    }
  }
  for (const eid of executionIds) {
    for (const wsDir of entries(worktrees)) {
      for (const projectDir of entries(wsDir)) rm(path.join(projectDir, String(eid)));
    }
  }
}

async function revokeGithubGrant(accessToken) {
  const clientId = process.env.GITHUB_CLIENT_ID;
  const clientSecret = process.env.GITHUB_CLIENT_SECRET;
  if (!clientId || !clientSecret) return 'GitHub OAuth is not configured, so the GitHub grant could not be revoked. Revoke BuildrsHQ at github.com/settings/applications.';
  const axios = require('axios');
  try {
    await axios.delete(`https://api.github.com/applications/${clientId}/grant`, {
      auth: { username: clientId, password: clientSecret },
      data: { access_token: accessToken },
      headers: { Accept: 'application/vnd.github+json' },
      timeout: 15000,
    });
    return null;
  } catch (err) {
    if (err.response && err.response.status === 404) return null;
    return `GitHub grant could not be revoked (${err.message}). Revoke BuildrsHQ at github.com/settings/applications.`;
  }
}

async function cancelStripeSubscription(subscriptionId) {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new AccountPurgeError('Billing cannot be cancelled because STRIPE_SECRET_KEY is not configured. Nothing was deleted; try again once billing is configured.');
  const stripe = require('stripe')(key);
  try {
    await stripe.subscriptions.cancel(subscriptionId);
  } catch (err) {
    if (err.code === 'resource_missing' || err.statusCode === 404) return;
    throw new AccountPurgeError(`The Stripe subscription ${subscriptionId} could not be cancelled (${err.message}). Nothing was deleted; try again shortly.`, 502);
  }
}

// Everything outside the database. Critical failures throw before any record is
// removed; warnings are returned for the user to act on.
async function runExternalTeardown(userIds, { dryRun = false } = {}) {
  const warnings = [];
  const Deployment = loadModel('Deployment');
  const LocalProject = loadModel('LocalProject');
  const TeamProject = loadModel('TeamProject');
  const Company = loadModel('Company');
  const Subscription = loadModel('Subscription');
  const Integration = loadModel('Integration');
  const AgentExecution = loadModel('AgentExecution');

  const localProjectIds = await LocalProject.distinct('_id', { userId: { $in: userIds } });
  const memberIds = userIds.map(String);
  const allMembersLeaving = (members) => (members || []).every(m => memberIds.includes(idOf(m)));

  const companies = await Company.find({ owner: { $in: userIds } }).select('_id members').lean();
  const soleCompanyIds = companies.filter(c => allMembersLeaving(c.members)).map(c => String(c._id));
  const teamProjects = await TeamProject.find({ owner: { $in: userIds } }).select('_id members company').lean();
  const soleProjectIds = teamProjects.filter(p => allMembersLeaving(p.members)).map(p => String(p._id));
  // Deleting a sole-owned company also deletes its team projects.
  const projectsInSoleCompanies = await TeamProject.distinct('_id', { company: { $in: soleCompanyIds } });
  const doomedProjectIds = [...new Set([...soleProjectIds, ...projectsInSoleCompanies.map(String)])];

  const deployments = await Deployment.find({
    $or: [
      { userId: { $in: userIds } },
      { projectId: { $in: [...localProjectIds, ...doomedProjectIds] } },
    ],
  }).select('subdomain').lean();
  if (dryRun) return { warnings, planned: { deployments: deployments.length } };

  // Live containers come first: a stopped-but-unremoved app keeps serving.
  for (const deployment of deployments) {
    if (!deployment.subdomain) continue;
    try {
      await depService.teardownDeployment(deployment.subdomain);
    } catch (err) {
      throw new AccountPurgeError(
        `Could not stop the running deployment ${deployment.subdomain}.buildrshq.dev (${err.message}). Nothing was deleted; try again shortly.`,
        502
      );
    }
  }

  const personal = await Subscription.find({ userId: { $in: userIds }, companyId: null }).distinct('_id');
  const executionIds = await AgentExecution.distinct('_id', { userId: { $in: userIds } });

  removeGitStorage({
    workspaceIds: [...personal.map(String), ...soleCompanyIds],
    projectIds: [...localProjectIds.map(String), ...doomedProjectIds],
    executionIds: executionIds.map(String),
  });
  for (const ws of [...personal.map(String), ...soleCompanyIds]) {
    await gitService.cleanup(ws).catch(() => {});
  }

  const githubIntegrations = await Integration.find({
    userId: { $in: userIds }, provider: 'github', isActive: true,
  });
  for (const integration of githubIntegrations) {
    const warning = await revokeGithubGrant(integration.accessToken);
    if (warning) warnings.push(warning);
  }

  const stripeSubs = await Subscription.find({
    userId: { $in: userIds }, paymentProvider: 'stripe', paymentId: /^sub_/,
  }).select('paymentId').lean();
  for (const sub of stripeSubs) await cancelStripeSubscription(sub.paymentId);

  const otherProviders = await Subscription.find({
    userId: { $in: userIds }, paymentProvider: { $in: ['paystack', 'flutterwave'] },
  }).select('paymentProvider paymentId').lean();
  for (const sub of otherProviders) {
    warnings.push(`Your ${sub.paymentProvider} subscription${sub.paymentId ? ` (${sub.paymentId})` : ''} must be cancelled with ${sub.paymentProvider}. BuildrsHQ cannot cancel it automatically.`);
  }

  return { warnings };
}

// --- entry points -----------------------------------------------------------

/**
 * Deletes an account and everything linked to it. Returns counts per
 * collection and the warnings the user must act on.
 */
async function deleteAccountData(user, { dryRun = false } = {}) {
  const userId = user._id;
  const emails = user.email ? [user.email] : [];
  const external = await runExternalTeardown([userId], { dryRun });

  if (!dryRun) {
    if (user.profilePicture) await deleteProfilePicture(user.profilePicture).catch(() => {});
    await deleteProfilePicturesForUser(userId).catch(() => {});
  }
  const deleted = await purgeUserData([userId], { emails, dryRun });

  if (!dryRun) {
    await loadModel('User').deleteOne({ _id: userId });
    deleted.User = 1;
  }
  return { deleted, warnings: external.warnings || [], planned: external.planned };
}

/**
 * Finds data still pointing at accounts that no longer exist (left behind by
 * deletions before this module existed) and removes it. Email-keyed rules are
 * skipped: those records can legitimately belong to someone who has not signed
 * up yet.
 */
async function sweepOrphanedAccountData({ dryRun = true } = {}) {
  const User = loadModel('User');
  const report = { orphanUserIds: 0, deleted: {}, failures: [], warnings: [] };
  const idRules = USER_FIELD_RULES.filter(rule => rule.match !== 'email' && rule.action !== 'special');
  const candidates = new Set();

  for (const rule of idRules) {
    const Model = loadModel(rule.model);
    const { array, field } = rule.untyped ? { array: null, field: null } : splitPath(Model.schema, rule.path);
    const distinctPath = array && field ? `${array}.${field}` : (array || rule.path);
    const values = await Model.distinct(distinctPath, {}).catch(() => []);
    for (const value of values) if (value) candidates.add(String(value));
  }
  for (const model of ['Company', 'TeamProject']) {
    const docs = await loadModel(model).find({}).select('owner').lean();
    for (const doc of docs) if (doc.owner) candidates.add(String(doc.owner));
  }

  const candidateIds = [...candidates].filter(id => /^[a-f\d]{24}$/i.test(id));
  if (!candidateIds.length) return report;
  const alive = new Set((await User.find({ _id: { $in: candidateIds } }).select('_id').lean()).map(u => String(u._id)));
  const orphans = candidateIds.filter(id => !alive.has(id));
  report.orphanUserIds = orphans.length;

  for (const orphanId of orphans) {
    try {
      const external = await runExternalTeardown([orphanId], { dryRun });
      if (external.warnings) report.warnings.push(...external.warnings.map(w => `${orphanId}: ${w}`));
      const counts = await purgeUserData([orphanId], { dryRun });
      for (const [k, v] of Object.entries(counts)) report.deleted[k] = (report.deleted[k] || 0) + v;
    } catch (err) {
      report.failures.push(`${orphanId}: ${err.message}`);
    }
  }
  return report;
}

module.exports = {
  AccountPurgeError,
  USER_FIELD_RULES,
  COVERAGE_EXEMPTIONS,
  deleteAccountData,
  purgeUserData,
  sweepOrphanedAccountData,
  splitPath,
  childRefsOf,
  removeGitStorage,
};
