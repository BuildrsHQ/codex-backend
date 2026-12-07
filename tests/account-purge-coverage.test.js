/**
 * Guard: every schema field that can reference a user (or hold an email) must
 * be handled by the account purge. A new model or field without a rule fails
 * here, so deleted data cannot silently survive account deletion.
 */
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const { USER_FIELD_RULES, COVERAGE_EXEMPTIONS, splitPath } = require('../utils/accountPurge');

const MODELS_DIR = path.join(__dirname, '..', 'models');

function loadAllModels() {
  const models = [];
  for (const file of fs.readdirSync(MODELS_DIR)) {
    if (!file.endsWith('.js')) continue;
    let model;
    try { model = require(path.join(MODELS_DIR, file)); } catch (_) { continue; }
    if (model && model.schema && model.modelName) models.push(model);
  }
  // Canonical billing entitlement lives under server/models.
  try {
    const entitlement = require(path.join(__dirname, '..', 'server', 'models', 'EntitlementModel.js'));
    if (entitlement && entitlement.schema && entitlement.modelName) models.push(entitlement);
  } catch (_) {}
  return models;
}

// Leaves that point at a user or carry an email address.
function userLeaves(model) {
  const leaves = new Map();
  const visit = (schema, prefix) => {
    schema.eachPath((p, type) => {
      const full = (prefix ? `${prefix}.${p}` : p).replace(/\[\]/g, '');
      const ref = type.options && type.options.ref;
      const isUserRef = ref === 'User';
      const isEmail = /(^|\.)(email|guestEmail|providerEmail)$/i.test(full);
      if (isUserRef || isEmail) leaves.set(full, { ref, isEmail });
      if (type.schema) visit(type.schema, full);
      if (type.caster && type.caster.schema) visit(type.caster.schema, full);
    });
  };
  visit(model.schema, '');
  return leaves;
}

const models = loadAllModels();

describe('account purge covers every user reference', () => {
  test('every User-referencing or email field has a purge rule or a documented exemption', () => {
    const uncovered = [];
    for (const model of models) {
      if (model.modelName === 'User') continue;
      for (const [leaf] of userLeaves(model)) {
        const key = `${model.modelName}.${leaf}`;
        const covered = USER_FIELD_RULES.some(rule => rule.model === model.modelName && rule.path === leaf);
        const exempt = Object.prototype.hasOwnProperty.call(COVERAGE_EXEMPTIONS, key);
        if (!covered && !exempt) uncovered.push(key);
      }
    }
    expect(uncovered).toEqual([]);
  });

  test('every rule points at a real model and a real field', () => {
    const byName = new Map(models.map(m => [m.modelName, m]));
    const broken = [];
    for (const rule of USER_FIELD_RULES) {
      const model = byName.get(rule.model);
      if (!model) { broken.push(`${rule.model} (model missing)`); continue; }
      if (rule.untyped) continue;
      const known = model.schema.path(rule.path) || splitPath(model.schema, rule.path).array;
      if (!known) broken.push(`${rule.model}.${rule.path}`);
    }
    expect(broken).toEqual([]);
  });

  test('every exemption is still needed', () => {
    const stale = Object.keys(COVERAGE_EXEMPTIONS).filter((key) => {
      const [modelName, ...rest] = key.split('.');
      const model = models.find(m => m.modelName === modelName);
      if (!model) return true;
      return !userLeaves(model).has(rest.join('.'));
    });
    expect(stale).toEqual([]);
  });

  test('splitPath separates array membership from the field inside it', () => {
    const schema = new mongoose.Schema({
      members: [{ user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' } }],
      access: { invitedUserIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }] },
      owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    });
    expect(splitPath(schema, 'members.user')).toEqual({ array: 'members', field: 'user' });
    expect(splitPath(schema, 'access.invitedUserIds')).toEqual({ array: 'access.invitedUserIds', field: null });
    expect(splitPath(schema, 'owner')).toEqual({ array: null, field: null });
  });
});
