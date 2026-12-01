'use strict';

/**
 * The sandbox runner is what keeps production validation working after the
 * host-exec seal: it runs project commands in a throwaway container with the
 * workspace mounted, and reports exit failures with their output.
 */

const sandboxSecurity = require('../utils/sandboxSecurity');
const sandboxValidator = require('../utils/sandboxValidator');

describe('sandboxValidator.runCommand', () => {
  let runEphemeral;

  beforeEach(() => {
    runEphemeral = jest.spyOn(sandboxSecurity, 'runEphemeral')
      .mockResolvedValue({ output: 'ok', exitCode: 0, success: true });
  });

  afterEach(() => {
    runEphemeral.mockRestore();
    delete process.env.SANDBOX_VALIDATOR_NETWORK;
  });

  test('runs the project command in a throwaway container over the workspace', async () => {
    const result = await sandboxValidator.runCommand({
      hostDir: '/tmp/codex-git/workspace-1',
      cmd: 'npm run lint',
      language: 'node',
      timeoutMs: 90000,
    });

    expect(result).toEqual({ stdout: 'ok', stderr: '' });
    expect(runEphemeral).toHaveBeenCalledTimes(1);
    expect(runEphemeral.mock.calls[0][0]).toMatchObject({
      hostDir: '/tmp/codex-git/workspace-1',
      image: 'node:22-alpine',
      network: 'bridge',
      cmd: ['sh', '-c', 'npm run lint'],
      allowFailure: true,
    });
  });

  test('maps each language to an allowlisted image', () => {
    expect(sandboxValidator.imageFor('node')).toBe('node:22-alpine');
    expect(sandboxValidator.imageFor('python')).toBe('python:3.11-alpine');
    expect(sandboxValidator.imageFor('go')).toBe('golang:1.22-alpine');
    // No allowlisted toolchain image: the caller must refuse instead of
    // running the command in the wrong image.
    expect(sandboxValidator.imageFor('elixir')).toBeNull();
    expect(sandboxValidator.imageFor('')).toBeNull();
  });

  test('reports a non-zero exit as a throw carrying the container log', async () => {
    runEphemeral.mockResolvedValue({ output: 'TS2304: Cannot find name "x"', exitCode: 2, success: false });

    await expect(sandboxValidator.runCommand({
      hostDir: '/tmp/codex-git/workspace-1',
      cmd: 'npx tsc --noEmit',
      language: 'node',
    })).rejects.toMatchObject({
      exitCode: 2,
      stdout: 'TS2304: Cannot find name "x"',
      stderr: '',
    });
  });

  test('refuses when no workspace directory is given', async () => {
    await expect(sandboxValidator.runCommand({
      hostDir: null,
      cmd: 'npm test',
      language: 'node',
    })).rejects.toMatchObject({ code: 'VALIDATION_UNAVAILABLE' });

    expect(runEphemeral).not.toHaveBeenCalled();
  });

  test('refuses a language with no image without touching Docker', async () => {
    await expect(sandboxValidator.runCommand({
      hostDir: '/tmp/codex-git/workspace-1',
      cmd: 'mix test',
      language: 'elixir',
    })).rejects.toMatchObject({ code: 'VALIDATION_UNAVAILABLE' });

    expect(runEphemeral).not.toHaveBeenCalled();
  });

  test('SANDBOX_VALIDATOR_NETWORK=none drops container networking', async () => {
    process.env.SANDBOX_VALIDATOR_NETWORK = 'none';

    await sandboxValidator.runCommand({
      hostDir: '/tmp/codex-git/workspace-1',
      cmd: 'npm test',
      language: 'node',
    });

    expect(runEphemeral.mock.calls[0][0].network).toBe('none');
  });

  test('clamps the timeout into a sane range', async () => {
    await sandboxValidator.runCommand({
      hostDir: '/tmp/codex-git/workspace-1',
      cmd: 'npm test',
      language: 'node',
      timeoutMs: 10,
    });
    expect(runEphemeral.mock.calls[0][0].timeoutMs).toBe(5000);

    await sandboxValidator.runCommand({
      hostDir: '/tmp/codex-git/workspace-1',
      cmd: 'npm test',
      language: 'node',
      timeoutMs: 60 * 60 * 1000,
    });
    expect(runEphemeral.mock.calls[1][0].timeoutMs).toBe(15 * 60 * 1000);
  });
});

describe('runEphemeral image selection', () => {
  const originalDocker = sandboxSecurity.docker;
  afterAll(() => { sandboxSecurity.docker = originalDocker; });

  function makeContainer() {
    return {
      start: jest.fn(async () => {}),
      wait: jest.fn(async () => ({ StatusCode: 0 })),
      logs: jest.fn(async () => 'output'),
      remove: jest.fn(async () => {}),
    };
  }

  test('an explicit image must be allowlisted', async () => {
    const createContainer = jest.fn(async () => makeContainer());
    sandboxSecurity.docker = { createContainer };

    await sandboxSecurity.runEphemeral({
      hostDir: '/tmp/workspace-x',
      cmd: ['npm', 'ci'],
      image: 'python:3.11-alpine',
      timeoutMs: 5000,
    });

    expect(createContainer.mock.calls[0][0].Image).toBe('python:3.11-alpine');

    await expect(sandboxSecurity.runEphemeral({
      hostDir: '/tmp/workspace-x',
      cmd: ['npm', 'ci'],
      image: 'attacker/backdoor:latest',
      timeoutMs: 5000,
    })).rejects.toThrow(/Sandbox image not permitted/);

    expect(createContainer).toHaveBeenCalledTimes(1);
  });
});
