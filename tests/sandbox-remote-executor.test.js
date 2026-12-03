'use strict';

/**
 * The remote sandbox is opt-in via env. When it is not configured the validator
 * keeps its existing behaviour (local Docker sandbox or a hard refusal); when it
 * is configured, commands run on the sandbox VPS with a pinned host key.
 */

const ENV_KEYS = [
  'SANDBOX_SSH_HOST',
  'SANDBOX_SSH_USER',
  'SANDBOX_SSH_PORT',
  'SANDBOX_SSH_KEY',
  'SANDBOX_SSH_FINGERPRINT',
  'SANDBOX_WORKDIR',
];

const saved = {};
beforeEach(() => {
  for (const key of ENV_KEYS) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
});
afterEach(() => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

const remote = require('../utils/sandboxRemoteExecutor');

test('is disabled unless host and key are configured', () => {
  expect(remote.isConfigured()).toBe(false);
  process.env.SANDBOX_SSH_HOST = '10.0.0.5';
  expect(remote.isConfigured()).toBe(false);
  process.env.SANDBOX_SSH_KEY = '-----BEGIN OPENSSH PRIVATE KEY-----\n...\n';
  expect(remote.isConfigured()).toBe(true);
});

test('workspace ids are sanitized before use in remote paths', () => {
  expect(remote._internals.sanitizeId('abc-123_X')).toBe('abc-123_X');
  expect(remote._internals.sanitizeId('../../etc/passwd')).toBe('etcpasswd');
  expect(remote._internals.sanitizeId('a b;rm -rf /')).toBe('abrm-rf');
  expect(remote._internals.sanitizeId('')).toBe('ws');
});

test('shell quoting neutralises embedded single quotes', () => {
  expect(remote._internals.shellQuote("it's")).toBe("'it'\\''s'");
});

test('an unsupported language fails closed without touching the network', async () => {
  process.env.SANDBOX_SSH_HOST = '10.0.0.5';
  process.env.SANDBOX_SSH_KEY = 'key';
  await expect(
    remote.runCommand({ remoteDir: '/opt/sandbox/work/x', cmd: 'echo hi', language: 'cobol' })
  ).rejects.toMatchObject({ code: 'VALIDATION_UNAVAILABLE' });
});

test('a missing remote directory fails closed', async () => {
  process.env.SANDBOX_SSH_HOST = '10.0.0.5';
  process.env.SANDBOX_SSH_KEY = 'key';
  await expect(
    remote.runCommand({ remoteDir: null, cmd: 'echo hi', language: 'node' })
  ).rejects.toMatchObject({ code: 'VALIDATION_UNAVAILABLE' });
});
