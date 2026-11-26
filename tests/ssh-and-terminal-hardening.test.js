const { EventEmitter } = require('events');
const crypto = require('crypto');
const { fingerprintOfHostKey, normalizeFingerprint, hostVerifier, cliHostKeyArgs } = require('../utils/sshHostKey');
const { VpsShell } = require('../utils/vpsShell');

describe('ssh host key verification (H-2)', () => {
  const key = Buffer.from('ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAITESTKEYMATERIAL');
  const expected = fingerprintOfHostKey(key);

  afterEach(() => {
    delete process.env.DEPLOY_SSH_FINGERPRINT;
    delete process.env.DEPLOY_SSH_HOST_KEY;
    delete process.env.DEPLOY_KNOWN_HOSTS_FILE;
  });

  test('formats an OpenSSH SHA256 fingerprint', () => {
    expect(expected).toMatch(/^SHA256:[A-Za-z0-9+/]{43}$/);
  });

  test('normalizes fingerprints with or without the prefix', () => {
    expect(normalizeFingerprint(expected)).toBe(expected);
    expect(normalizeFingerprint(expected.replace('SHA256:', ''))).toBe(expected);
    expect(normalizeFingerprint('  ')).toBeNull();
  });

  test('accepts the pinned key and rejects any other', () => {
    process.env.DEPLOY_SSH_FINGERPRINT = expected;
    const verify = hostVerifier('DEPLOY_SSH');

    expect(verify(key)).toBe(true);
    expect(verify(Buffer.from('different-host-key'))).toBe(false);
  });

  test('returns no verifier when no fingerprint is configured', () => {
    expect(hostVerifier('DEPLOY_SSH')).toBeUndefined();
  });

  test('CLI args never disable verification', () => {
    process.env.DEPLOY_KNOWN_HOSTS_FILE = '/tmp/codex-test-known-hosts';
    const args = cliHostKeyArgs('vps.example.com', 22).join(' ');

    expect(args).not.toContain('StrictHostKeyChecking=no');
    expect(args).not.toContain('/dev/null');
    expect(args).toContain('UserKnownHostsFile=/tmp/codex-test-known-hosts');
  });
});

describe('terminal container hardening (H-3)', () => {
  afterEach(() => {
    delete process.env.TERMINAL_DOCKER_NETWORK;
  });

  test('drops caps, runs read-only, non-root and on a configurable network', async () => {
    process.env.TERMINAL_DOCKER_NETWORK = 'terminal-egress';
    const shell = new VpsShell({
      sessionId: 'test-session',
      workspaceId: 'workspace-1',
      userId: 'user-1',
    });

    const commands = [];
    shell._connect = async () => ({
      exec: (_cmd, _opts, cb) => {
        const stream = new EventEmitter();
        stream.setWindow = () => {};
        stream.end = () => {};
        stream.stderr = new EventEmitter();
        setImmediate(() => cb(null, stream));
        return stream;
      },
    });
    shell._run = async (cmd) => {
      commands.push(cmd);
      return { code: 0, out: '' };
    };

    await shell.start();

    const run = commands.find((cmd) => cmd.startsWith('docker run'));
    expect(run).toContain('--cap-drop=ALL');
    expect(run).toContain('--security-opt no-new-privileges');
    expect(run).toContain('--read-only');
    expect(run).toContain('--user 1000:1000');
    expect(run).toContain("--network 'terminal-egress'");
    expect(run).toContain('--tmpfs /workspace');
  });
});
