'use strict';

/**
 * In production the validator cannot run on the host, so it runs the project's
 * install/check commands in the isolated Docker sandbox. The hard refusal is
 * only the fallback for when no sandbox exists.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

jest.mock('../utils/sandboxValidator', () => ({
  isAvailable: jest.fn(),
  imageFor: jest.fn((language) => ({
    node: 'node:22-alpine',
    python: 'python:3.11-alpine',
  }[language] || null)),
  runCommand: jest.fn(),
}));

jest.mock('../utils/gitService', () => ({
  getWorkspacePath: jest.fn(),
  hydrateFromVFS: jest.fn(),
}));

// eslint-disable-next-line global-require
const sandboxValidator = require('../utils/sandboxValidator');
// eslint-disable-next-line global-require
const gitService = require('../utils/gitService');
// eslint-disable-next-line global-require
const autoValidator = require('../utils/autoValidator');

// Built fresh per test: `checks[].cmd` are functions, so a JSON round-trip
// would strip them and the validator would run `undefined`.
function makeConfig(overrides = {}) {
  return {
    hasConfig: true,
    language: 'node',
    manifests: [{ name: 'package.json' }],
    installScript: 'npm ci',
    checks: [
      { name: 'typecheck', source: 'tsc', cmd: () => 'npx tsc --noEmit --pretty false' },
      { name: 'lint', source: 'eslint', cmd: () => 'npx eslint .' },
    ],
    ...overrides,
  };
}

describe('autoValidator in the isolated sandbox', () => {
  const originalEnv = {
    NODE_ENV: process.env.NODE_ENV,
    SANDBOX_VALIDATOR_NETWORK: process.env.SANDBOX_VALIDATOR_NETWORK,
  };
  const originalDetectConfig = autoValidator.detectConfig;
  let workspaceDir;

  beforeEach(() => {
    process.env.NODE_ENV = 'production';
    delete process.env.SANDBOX_VALIDATOR_NETWORK;

    workspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'validator-sandbox-'));
    fs.writeFileSync(path.join(workspaceDir, 'package.json'), '{"name":"demo"}');

    gitService.getWorkspacePath.mockReturnValue(workspaceDir);
    gitService.hydrateFromVFS.mockReset();
    sandboxValidator.isAvailable.mockResolvedValue(true);
    sandboxValidator.runCommand.mockReset();
    sandboxValidator.runCommand.mockResolvedValue({ stdout: '', stderr: '' });
    autoValidator.detectConfig = async () => makeConfig();
  });

  afterEach(() => {
    fs.rmSync(workspaceDir, { recursive: true, force: true });
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  afterAll(() => {
    autoValidator.detectConfig = originalDetectConfig;
  });

  test('runs install and every check through the sandbox, never the host', async () => {
    const result = await autoValidator.validate({ workspaceId: 'workspace-1', timeoutMs: 60000 });

    expect(sandboxValidator.isAvailable).toHaveBeenCalled();
    expect(sandboxValidator.runCommand).toHaveBeenCalledTimes(3);

    const calls = sandboxValidator.runCommand.mock.calls.map(([options]) => options);
    expect(calls.map((c) => c.cmd)).toEqual([
      'npm ci',
      'npx tsc --noEmit --pretty false',
      'npx eslint .',
    ]);
    // The workspace directory is what gets bind-mounted, for every command.
    expect(calls.every((c) => c.hostDir === workspaceDir)).toBe(true);
    expect(calls.every((c) => c.language === 'node')).toBe(true);

    expect(result.success).toBe(true);
    expect(result.error).toBeUndefined();
    expect(result.commandsRun).toEqual([
      'npm ci',
      'typecheck (npx tsc --noEmit --pretty false)',
      'lint (npx eslint .)',
    ]);
    expect(result.summary).toMatch(/Validation passed/);
  });

  test('uses the workspace directory and image for a python project', async () => {
    autoValidator.detectConfig = async () => ({
      hasConfig: true,
      language: 'python',
      manifests: [{ name: 'requirements.txt' }],
      installScript: 'pip install -r requirements.txt',
      checks: [{ name: 'tests', source: 'python', cmd: () => 'python -m pytest -q || true' }],
    });

    const result = await autoValidator.validate({ workspaceId: 'workspace-1' });

    expect(sandboxValidator.runCommand.mock.calls[0][0]).toMatchObject({
      hostDir: workspaceDir,
      language: 'python',
      cmd: 'pip install -r requirements.txt',
    });
    expect(result.success).toBe(true);
  });

  test('falls back to the hard refusal when no sandbox is available', async () => {
    sandboxValidator.isAvailable.mockResolvedValue(false);

    const result = await autoValidator.validate({ workspaceId: 'workspace-1' });

    expect(result.success).toBe(false);
    expect(result.error).toBe('HOST_EXEC_FORBIDDEN');
    expect(result.commandsRun).toEqual([]);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].code).toBe('HOST_EXEC_FORBIDDEN');
    expect(result.summary).toMatch(/no isolated Docker sandbox is available/i);
    expect(sandboxValidator.runCommand).not.toHaveBeenCalled();
  });

  test('a failing check reports parsed errors from the container log', async () => {
    sandboxValidator.runCommand
      .mockResolvedValueOnce({ stdout: '', stderr: '' })          // install
      .mockResolvedValueOnce({ stdout: '', stderr: '' })          // typecheck
      .mockRejectedValueOnce(Object.assign(new Error('Sandbox command failed (exit 1): npx eslint .'), {
        stdout: 'src/app.js:3:1  error  Unexpected var, use let or const  no-var',
        stderr: '',
      }));

    const result = await autoValidator.validate({ workspaceId: 'workspace-1' });

    expect(result.success).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errors[0].file).toBe('src/app.js');
    expect(result.errors[0].severity).toBe('error');
    expect(result.summary).toMatch(/Found \d+ error\(s\)/);
  });

  test('a check that exits non-zero without parseable output still fails', async () => {
    sandboxValidator.runCommand
      .mockResolvedValueOnce({ stdout: '', stderr: '' })
      .mockRejectedValueOnce(new Error('Sandbox command failed (exit 137): npx tsc --noEmit'));

    const result = await autoValidator.validate({ workspaceId: 'workspace-1' });

    expect(result.success).toBe(false);
    expect(result.errors).toEqual([]);
    expect(result.summary).toMatch(/exited non-zero without parseable errors/);
  });

  test('a failed install is a failure even with no parseable errors', async () => {
    sandboxValidator.runCommand.mockRejectedValueOnce(new Error('Sandbox command failed (exit 1): npm ci'));

    const result = await autoValidator.validate({ workspaceId: 'workspace-1' });

    expect(result.success).toBe(false);
    expect(result.details.install.passed).toBe(false);
    expect(result.summary).toMatch(/install exited non-zero/);
    // Checks still run for diagnostics (offline sandboxes often fail installs
    // while deps are already present), but the validation fails overall.
    expect(result.details.install.continued).toBe(true);
    expect(sandboxValidator.runCommand.mock.calls.length).toBeGreaterThan(1);
  });

  test('a language without an allowlisted image is refused, not run', async () => {
    autoValidator.detectConfig = async () => ({
      hasConfig: true,
      language: 'elixir',
      manifests: [{ name: 'mix.exs' }],
      installScript: 'mix deps.get',
      checks: [{ name: 'tests', source: 'elixir', cmd: () => 'mix test || true' }],
    });

    const result = await autoValidator.validate({ workspaceId: 'workspace-1' });

    expect(result.success).toBe(false);
    expect(result.error).toBe('VALIDATION_UNAVAILABLE');
    expect(result.summary).toMatch(/no sandbox image is configured for elixir/i);
    expect(sandboxValidator.runCommand).not.toHaveBeenCalled();
  });

  test('an empty workspace is not mounted', async () => {
    const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'validator-empty-'));
    gitService.getWorkspacePath.mockReturnValue(emptyDir);
    gitService.hydrateFromVFS.mockResolvedValue(undefined); // hydrates nothing

    try {
      const result = await autoValidator.validate({ workspaceId: 'workspace-1' });

      expect(result.success).toBe(false);
      expect(result.error).toBe('VALIDATION_UNAVAILABLE');
      expect(result.summary).toMatch(/no files on disk/i);
      expect(sandboxValidator.runCommand).not.toHaveBeenCalled();
    } finally {
      fs.rmSync(emptyDir, { recursive: true, force: true });
    }
  });

  test('hydrates the workspace from the VFS when the directory is empty', async () => {
    const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'validator-hydrate-'));
    gitService.getWorkspacePath.mockReturnValue(emptyDir);
    gitService.hydrateFromVFS.mockImplementation(async () => {
      fs.writeFileSync(path.join(emptyDir, 'package.json'), '{"name":"demo"}');
    });

    try {
      const result = await autoValidator.validate({ workspaceId: 'workspace-1' });

      expect(gitService.hydrateFromVFS).toHaveBeenCalledWith('workspace-1', null);
      expect(result.success).toBe(true);
    } finally {
      fs.rmSync(emptyDir, { recursive: true, force: true });
    }
  });

  test('does not re-hydrate a workspace that already has files', async () => {
    const result = await autoValidator.validate({ workspaceId: 'workspace-1' });

    expect(result.success).toBe(true);
    expect(gitService.hydrateFromVFS).not.toHaveBeenCalled();
  });

  test('a check that times out is reported as a timeout, not a code error', async () => {
    sandboxValidator.runCommand
      .mockResolvedValueOnce({ stdout: '', stderr: '' })
      .mockRejectedValueOnce(Object.assign(new Error('Container command timed out after 180000ms: sh'), {
        code: 'SANDBOX_TIMEOUT',
      }));

    const result = await autoValidator.validate({ workspaceId: 'workspace-1' });

    expect(result.success).toBe(false);
    expect(result.error).toBe('VALIDATION_TIMEOUT');
    expect(result.summary).toMatch(/timed out during the typecheck check/);
    expect(result.summary).toMatch(/VALIDATOR_APPROVE_COMMAND_TIMEOUT_MS/);
  });

  test('an install that times out is reported as a timeout', async () => {
    sandboxValidator.runCommand.mockRejectedValueOnce(Object.assign(new Error('Container command timed out'), {
      code: 'SANDBOX_TIMEOUT',
    }));

    const result = await autoValidator.validate({ workspaceId: 'workspace-1' });

    expect(result.success).toBe(false);
    expect(result.error).toBe('VALIDATION_TIMEOUT');
    expect(result.summary).toMatch(/timed out during the dependency install/);
  });
});

describe('autoValidator validation budget', () => {
  const originalDetectConfig = autoValidator.detectConfig;

  beforeEach(() => {
    process.env.NODE_ENV = 'production';
    sandboxValidator.isAvailable.mockResolvedValue(true);
    sandboxValidator.runCommand.mockReset().mockResolvedValue({ stdout: '', stderr: '' });
    const budgetDir = fs.mkdtempSync(path.join(os.tmpdir(), 'validator-budget-'));
    fs.writeFileSync(path.join(budgetDir, 'package.json'), '{"name":"demo"}');
    gitService.getWorkspacePath.mockReturnValue(budgetDir);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    const dir = gitService.getWorkspacePath();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  afterAll(() => {
    autoValidator.detectConfig = originalDetectConfig;
  });

  test('_commandTimeoutMs leaves the per-command timeout alone without a budget', () => {
    expect(autoValidator._commandTimeoutMs(180000, null)).toBe(180000);
  });

  test('_commandTimeoutMs clamps to the remaining budget and never goes below 5s', () => {
    const now = Date.now();
    expect(autoValidator._commandTimeoutMs(180000, now + 180000)).toBe(180000);
    expect(autoValidator._commandTimeoutMs(180000, now + 90000)).toBeLessThanOrEqual(90000);
    expect(autoValidator._commandTimeoutMs(180000, now + 1000)).toBe(5000);
    expect(autoValidator._commandTimeoutMs(180000, now - 1000)).toBe(0);
  });

  test('an exhausted budget stops before the install runs anything', async () => {
    jest.spyOn(autoValidator, '_commandTimeoutMs').mockReturnValue(0);
    autoValidator.detectConfig = async () => makeConfig();

    const result = await autoValidator.validate({ workspaceId: 'workspace-1', totalBudgetMs: 600000 });

    expect(result.success).toBe(false);
    expect(result.error).toBe('VALIDATION_TIMEOUT');
    expect(result.commandsRun).toEqual([]);
    expect(result.summary).toMatch(/budget ran out before the dependency install/);
    expect(sandboxValidator.runCommand).not.toHaveBeenCalled();
  });

  test('a budget spent by the install stops the checks instead of overrunning it', async () => {
    jest.spyOn(autoValidator, '_commandTimeoutMs')
      .mockReturnValueOnce(180000) // install
      .mockReturnValue(0);         // everything after
    autoValidator.detectConfig = async () => makeConfig();

    const result = await autoValidator.validate({ workspaceId: 'workspace-1', totalBudgetMs: 600000 });

    expect(sandboxValidator.runCommand).toHaveBeenCalledTimes(1);
    expect(result.success).toBe(false);
    expect(result.error).toBe('VALIDATION_TIMEOUT');
    expect(result.summary).toMatch(/budget exhausted before the typecheck check/);
    expect(result.commandsRun).toEqual(['npm ci']);
  });

  test('approve passes a budget instead of the old 60s per-command literal', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'routes', 'agent-v1.js'), 'utf8');

    expect(source).not.toMatch(/autoValidator\.validate\(\{[^}]*timeoutMs:\s*60000/);
    expect(source).toMatch(/timeoutMs:\s*AUTO_VALIDATION_COMMAND_TIMEOUT_MS/);
    expect(source).toMatch(/totalBudgetMs:\s*AUTO_VALIDATION_TOTAL_BUDGET_MS/);
    // Tunable without a deploy.
    expect(source).toMatch(/VALIDATOR_APPROVE_COMMAND_TIMEOUT_MS/);
    expect(source).toMatch(/VALIDATOR_APPROVE_BUDGET_MS/);
  });

  test('the budget is passed down as a per-command timeout cap', async () => {
    autoValidator.detectConfig = async () => makeConfig();

    await autoValidator.validate({ workspaceId: 'workspace-1', timeoutMs: 180000, totalBudgetMs: 600000 });

    const timeouts = sandboxValidator.runCommand.mock.calls.map(([options]) => options.timeoutMs);
    expect(timeouts[0]).toBeLessThanOrEqual(600000);
    expect(timeouts[0]).toBeGreaterThanOrEqual(180000);
    expect(timeouts[1]).toBeLessThanOrEqual(180000);
  });
});
