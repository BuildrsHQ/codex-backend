#!/usr/bin/env node
/**
 * Removes data left behind by account deletions made before utils/accountPurge.js
 * existed: invitations, integrations (with their access tokens), workspaces,
 * projects and everything else still pointing at an account that no longer
 * exists. Email-keyed records are not touched.
 *
 * Dry run by default; nothing is written without --apply. Running deployments
 * owned by a missing account are stopped first, and a failure leaves that
 * account's data in place so the run can be repeated.
 *
 * Usage: node scripts/purge-orphaned-account-data.js [--apply]
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const mongoose = require('mongoose');

const APPLY = process.argv.includes('--apply');

async function main() {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is not set.');
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 15000 });
  console.log(`Connected to ${mongoose.connection.name}. ${APPLY ? 'APPLYING deletes.' : 'DRY RUN — nothing will be deleted (pass --apply).'}`);

  const { sweepOrphanedAccountData } = require('../utils/accountPurge');
  const report = await sweepOrphanedAccountData({ dryRun: !APPLY });

  console.log(`Accounts that no longer exist and still have data: ${report.orphanUserIds}`);
  const rows = Object.entries(report.deleted).sort((a, b) => b[1] - a[1]);
  for (const [label, count] of rows) console.log(`  ${String(count).padStart(6)}  ${label}`);
  if (!rows.length) console.log('  No orphaned data found.');
  for (const warning of report.warnings) console.log(`NOTE: ${warning}`);
  for (const failure of report.failures) console.log(`FAILED: ${failure}`);

  await mongoose.disconnect();
  if (report.failures.length) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
