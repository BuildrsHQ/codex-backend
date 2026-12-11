'use strict';

/**
 * Node install command selection. `npm ci` refuses without a lockfile, and
 * agent/VFS workspaces often have only package.json, so those must resolve
 * dependencies with `npm install` rather than failing validation at install.
 */

jest.mock('../models/CodeFile', () => ({ find: jest.fn() }));

const CodeFile = require('../models/CodeFile');
const autoValidator = require('../utils/autoValidator');

function withFiles(names) {
  const rows = names.map((name) => ({ name, path: name }));
  CodeFile.find.mockReturnValue({
    select: () => ({ limit: () => ({ lean: async () => rows }) }),
  });
}

test('uses npm install when there is no lockfile', async () => {
  withFiles(['package.json']);
  const config = await autoValidator.detectConfig('ws');
  expect(config.language).toBe('node');
  expect(config.installScript).toBe('npm install --no-audit --no-fund --cache /tmp/.npm');
});

test('uses npm ci when package-lock.json is present', async () => {
  withFiles(['package.json', 'package-lock.json']);
  const config = await autoValidator.detectConfig('ws');
  expect(config.installScript).toBe('npm ci --cache /tmp/.npm');
});

test('uses npm ci when npm-shrinkwrap.json is present', async () => {
  withFiles(['package.json', 'npm-shrinkwrap.json']);
  const config = await autoValidator.detectConfig('ws');
  expect(config.installScript).toBe('npm ci --cache /tmp/.npm');
});

test('uses pnpm when pnpm-lock.yaml is present', async () => {
  withFiles(['package.json', 'pnpm-lock.yaml']);
  const config = await autoValidator.detectConfig('ws');
  expect(config.installScript).toBe('pnpm install --frozen-lockfile');
});
