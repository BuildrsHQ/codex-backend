#!/usr/bin/env node
'use strict';

/**
 * One-off: encrypt at-rest secrets already stored in plaintext.
 * - Deployment env secret values (DEPLOY_ENV_KEY required)
 * - Subscription.paymentId and Entitlement provider tokens (SECRET_ENCRYPTION_KEY)
 * Idempotent: values already `v1:` are skipped. Set DRY_RUN=1 to preview.
 */

const path = require('path');
require('dotenv').config();
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..');
const mongoose = require('mongoose');

const deployEnv = require(path.join(ROOT, 'utils', 'deployEnv'));
const { encryptSecret } = require(path.join(ROOT, 'utils', 'secretCrypto'));
const Deployment = require(path.join(ROOT, 'models', 'Deployment'));
const Subscription = require(path.join(ROOT, 'models', 'Subscription'));
const Entitlement = require(path.join(ROOT, 'server', 'models', 'EntitlementModel'));

const DRY = process.env.DRY_RUN === '1';
const isV1 = (v) => typeof v === 'string' && v.startsWith('v1:');

(async () => {
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });

  let depUpdated = 0; let depValues = 0;
  if (process.env[deployEnv.KEY_ENV]) {
    const docs = await Deployment.find({ 'env.0': { $exists: true } }).select('env');
    for (const doc of docs) {
      let changed = false;
      for (const entry of (doc.env || [])) {
        if (entry.secret && entry.value && !isV1(entry.value)) {
          entry.value = deployEnv.sealSecret(String(entry.value));
          entry.encrypted = true;
          changed = true;
          depValues += 1;
        }
      }
      if (changed) { if (!DRY) await doc.save(); depUpdated += 1; }
    }
  }

  let subUpdated = 0;
  const subs = await Subscription.find({ paymentId: { $ne: null, $not: /^v1:/ } }).select('paymentId');
  for (const sub of subs) {
    const plain = sub.paymentId;
    if (plain && !isV1(plain)) { if (!DRY) { sub.paymentId = plain; await sub.save(); } subUpdated += 1; }
  }

  let entUpdated = 0;
  const ents = await Entitlement.find({
    $or: [
      { providerAuthorizationCode: { $ne: null, $not: /^v1:/ } },
      { providerEmailToken: { $ne: null, $not: /^v1:/ } },
    ],
  }).select('providerAuthorizationCode providerEmailToken');
  for (const ent of ents) {
    const hasPlain = (ent.providerAuthorizationCode && !isV1(ent.providerAuthorizationCode))
      || (ent.providerEmailToken && !isV1(ent.providerEmailToken));
    if (hasPlain) {
      if (!DRY) {
        ent.providerAuthorizationCode = ent.providerAuthorizationCode || null;
        ent.providerEmailToken = ent.providerEmailToken || null;
        await ent.save();
      }
      entUpdated += 1;
    }
  }

  console.log(JSON.stringify({ dryRun: DRY, depUpdated, depValues, subUpdated, entUpdated }));
  await mongoose.disconnect();
})().catch((err) => { console.error('migration failed:', err.message); process.exit(1); });
