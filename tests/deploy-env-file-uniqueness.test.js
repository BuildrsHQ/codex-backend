/**
 * Deployment env-file safety (M-6).
 *
 * Secrets are written to a per-release tmpfs file, created atomically with
 * 0600 by `mktemp`; two concurrent releases must never share a path, and the
 * file must be removed even when the release throws. Values are passed on
 * stdin and must never be embedded in an SSH command line.
 */

const { withEnvFile } = require('../utils/deploymentService');

function fakeExec() {
  let seq = 0;
  const calls = [];
  const exec = jest.fn(async (cmd, input) => {
    calls.push({ cmd, input });
    if (cmd.includes('mktemp')) {
      seq += 1;
      return `/dev/shm/buildrs-runenv/app-${String(seq).padStart(4, '0')}.env\n`;
    }
    return '';
  });
  return { exec, calls };
}

test('two concurrent releases never share an env-file path and both are removed', async () => {
  const { exec, calls } = fakeExec();
  const seen = [];
  const fn = async (file) => {
    seen.push(file);
    await new Promise((resolve) => setTimeout(resolve, 10));
    return file;
  };

  await Promise.all([
    withEnvFile({ env: { ALPHA: 'one' } }, 'app', fn, exec),
    withEnvFile({ env: { BETA: 'two' } }, 'app', fn, exec),
  ]);

  expect(new Set(seen).size).toBe(2);
  expect(calls.filter(({ cmd }) => cmd.includes('mktemp'))).toHaveLength(2);
  expect(calls.filter(({ cmd }) => cmd.startsWith('rm -f'))).toHaveLength(2);
  // Secret values travel on stdin, never in the command string.
  expect(calls.filter(({ cmd }) => cmd.includes('ALPHA=one') || cmd.includes('BETA=two'))).toHaveLength(0);
});

test('removes the env file when the release fails', async () => {
  const { exec, calls } = fakeExec();

  await expect(
    withEnvFile({ env: { SECRET: 'value' } }, 'app', async () => {
      throw new Error('release failed');
    }, exec)
  ).rejects.toThrow('release failed');

  expect(calls.filter(({ cmd }) => cmd.startsWith('rm -f'))).toHaveLength(1);
});

test('removes the env file when writing it fails', async () => {
  const calls = [];
  let call = 0;
  const failingExec = jest.fn(async (cmd, input) => {
    call += 1;
    calls.push({ cmd, input });
    if (cmd.includes('mktemp')) return '/dev/shm/buildrs-runenv/app-9999.env\n';
    if (call === 3) throw new Error('write failed');
    return '';
  });

  await expect(
    withEnvFile({ env: { SECRET: 'value' } }, 'app', async () => 'unused', failingExec)
  ).rejects.toThrow('write failed');

  expect(calls.filter(({ cmd }) => cmd.startsWith('rm -f'))).toHaveLength(1);
});
