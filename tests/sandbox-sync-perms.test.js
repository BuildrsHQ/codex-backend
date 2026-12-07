'use strict';

/**
 * Regression: the validation container runs as root with --cap-drop ALL, so it
 * cannot create node_modules in a directory owned by the (often non-root) SSH
 * user. The sync command must normalise ownership or writability.
 */

const { _internals } = require('../utils/sandboxRemoteExecutor');

test('sync command normalises workspace ownership for the container', () => {
  const cmd = _internals.buildSyncCommand('/opt/sandbox/work/abc-123');
  expect(cmd).toContain("set -e");
  expect(cmd).toContain("tar --no-same-owner --no-same-permissions");
  expect(cmd).toContain("chown -R 0:0 '/opt/sandbox/work/abc-123'");
  expect(cmd).toContain("sudo -n chown -R 0:0");
  expect(cmd).toContain("chmod -R u+rwX,go+rX");
  expect(cmd).toContain("sudo -n chmod -R u+rwX,go+rX");
  expect(cmd).toContain("chmod -R a+rwX");
});

test('sync command quotes the remote dir', () => {
  const cmd = _internals.buildSyncCommand("/opt/sandbox/work/a'b");
  expect(cmd).toContain("'/opt/sandbox/work/a'\\''b'");
});

test('cleanup removes root-owned workspaces via sudo fallback', () => {
  const cmd = _internals.buildCleanupCommand('/opt/sandbox/work/abc-123');
  expect(cmd).toContain("rm -rf -- '/opt/sandbox/work/abc-123'");
  expect(cmd).toContain("sudo -n rm -rf --");
});
