/**
 * Unit tests for utils/agentChangeSet.js — the bridge between an agent's
 * textual proposal and the VFS/git apply paths.
 *
 * Models and services are mocked so nothing touches git or MongoDB.
 */
jest.mock('../models/CodeFile', () => ({ find: jest.fn(), findOne: jest.fn(), updateOne: jest.fn(), create: jest.fn() }));
jest.mock('../utils/codeSearchService', () => ({ updateFile: jest.fn(), deleteFile: jest.fn() }));
jest.mock('../utils/gitService', () => ({
  writeWorkingTree: jest.fn(),
  commitWorkingTree: jest.fn(),
  ensureAgentWorktree: jest.fn(),
}));

const CodeFile = require('../models/CodeFile');
const codeSearchService = require('../utils/codeSearchService');
const gitService = require('../utils/gitService');
const agentChangeSet = require('../utils/agentChangeSet');

describe('parseChangeSet', () => {
  test('pairs fenced blocks with the nearest preceding ### file: marker', () => {
    const text = [
      'Here is the plan.',
      '',
      '### file: src/foo.js',
      '```js',
      'const a = 1;',
      '```',
      '',
      '### file: src/bar.ts',
      '```ts',
      'export const b = 2;',
      '```',
    ].join('\n');

    const changes = agentChangeSet.parseChangeSet(text);
    expect(changes).toHaveLength(2);
    expect(changes[0]).toMatchObject({ path: 'src/foo.js', language: 'javascript', content: 'const a = 1;' });
    expect(changes[1]).toMatchObject({ path: 'src/bar.ts', language: 'typescript', content: 'export const b = 2;' });
  });

  test('supports an inline file= hint in the fence info string', () => {
    const changes = agentChangeSet.parseChangeSet('```py file=app/main.py\nprint(1)\n```');
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ path: 'app/main.py', language: 'python', content: 'print(1)' });
  });

  test('parses ### delete: markers', () => {
    const changes = agentChangeSet.parseChangeSet('### delete: src/dead.js\n```\n\n```');
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ path: 'src/dead.js', action: 'delete', content: '' });
  });

  test('drops unsafe paths and dedupes', () => {
    const text = [
      '### file: ../etc/passwd',
      '```',
      'x',
      '```',
      '### file: /abs/path.js',
      '```',
      'x',
      '```',
      '### file: src/ok.js',
      '```',
      'let x = 1;',
      '```',
      '### file: src/ok.js',
      '```',
      'let x = 2;',
      '```',
    ].join('\n');
    const changes = agentChangeSet.parseChangeSet(text);
    expect(changes).toHaveLength(1);
    expect(changes[0].path).toBe('src/ok.js');
    expect(changes[0].content).toBe('let x = 1;');
  });

  test('salvages a truncated response whose last fence never closes', () => {
    const changes = agentChangeSet.parseChangeSet('### file: src/truncated.js\n```js\nconst value = 1;');
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ path: 'src/truncated.js', content: 'const value = 1;' });
  });

  test('recognises a prose path before an unlabelled fence', () => {
    const changes = agentChangeSet.parseChangeSet('Here is the updated `src/prose.js`:\n```js\nconst p = 1;\n```');
    expect(changes).toHaveLength(1);
    expect(changes[0].path).toBe('src/prose.js');
  });
});

describe('buildChangeset / summarize', () => {
  const originals = [
    { path: '/src', name: 'a.js', language: 'javascript', content: 'const a = 1;\n' },
  ];

  test('resolves create/update/delete against the shown files', () => {
    const text = [
      '### file: src/a.js',
      '```js',
      'const a = 2;',
      '```',
      '### file: src/b.js',
      '```js',
      'const b = 3;',
      '```',
      '### delete: src/legacy.js',
      '```',
      '',
      '```',
    ].join('\n');

    const changes = agentChangeSet.buildChangeset(text, originals);
    const byPath = Object.fromEntries(changes.map((c) => [c.path, c.action]));
    expect(byPath).toEqual({ 'src/a.js': 'update', 'src/b.js': 'create', 'src/legacy.js': 'delete' });
  });

  test('summarize produces per-file patches and line counts', () => {
    const changes = [
      { path: 'src/a.js', action: 'update', language: 'javascript', content: 'const a = 1;\nconst b = 2;\n' },
    ];
    const { filesChanged, diffSummary } = agentChangeSet.summarize(changes, originals);

    expect(filesChanged).toHaveLength(1);
    expect(filesChanged[0].path).toBe('src/a.js');
    expect(filesChanged[0].diff).toContain('@@');
    expect(diffSummary.filesChanged).toBe(1);
    expect(diffSummary.insertions).toBeGreaterThanOrEqual(1);
  });

  test('applyChangesToFileList preserves original shape and merges new files', () => {
    const changes = [
      { path: 'src/a.js', action: 'update', language: 'javascript', content: 'updated' },
      { path: 'lib/util.js', action: 'create', language: 'javascript', content: 'new' },
    ];
    const files = agentChangeSet.applyChangesToFileList(changes, originals);
    const a = files.find((f) => f.path === '/src' && f.name === 'a.js');
    const util = files.find((f) => f.name === 'util.js');
    expect(a.content).toBe('updated');
    expect(util).toMatchObject({ path: '/lib', name: 'util.js', content: 'new' });
  });
});

describe('stageChanges', () => {
  beforeEach(() => jest.clearAllMocks());

  test('writes and commits on the originating project branch', async () => {
    gitService.writeWorkingTree.mockResolvedValue({ success: true, written: 1 });
    gitService.commitWorkingTree.mockResolvedValue({ success: true, commit: 'abc123' });

    const result = await agentChangeSet.stageChanges(
      'ws',
      [{ path: 'src/a.js', action: 'update', content: 'x' }],
      { message: 'msg', branch: 'feature/x', projectId: 'project-id' }
    );

    expect(gitService.writeWorkingTree).toHaveBeenCalledWith('ws', expect.any(Array), 'project-id', null);
    expect(gitService.commitWorkingTree).toHaveBeenCalledWith('ws', 'msg', 'feature/x', 'project-id', null);
    expect(result).toMatchObject({ success: true, committed: true, commit: 'abc123' });
  });

  test('reports write failures without committing', async () => {
    gitService.writeWorkingTree.mockResolvedValue({ success: false, error: 'boom' });
    const result = await agentChangeSet.stageChanges('ws', [{ path: 'x', action: 'update', content: 'y' }]);
    expect(result).toMatchObject({ success: false, error: 'boom' });
    expect(gitService.commitWorkingTree).not.toHaveBeenCalled();
  });

  test('reports commit failures as unsuccessful staging', async () => {
    gitService.writeWorkingTree.mockResolvedValue({ success: true, written: 1 });
    gitService.commitWorkingTree.mockResolvedValue({ success: false, reason: 'nothing to commit' });

    const result = await agentChangeSet.stageChanges('ws', [{ path: 'x', action: 'update', content: 'y' }]);

    expect(result).toMatchObject({
      success: false,
      committed: false,
      reason: 'nothing to commit',
    });
  });
});

describe('follow-up change helpers', () => {
  const execution = (over = {}) => ({
    _id: 'a'.repeat(24),
    branch: 'feature/agent',
    baseBranch: 'main',
    taskTitle: 'Build landing page',
    metadata: {},
    proposedChanges: [
      { path: 'src/App.jsx', action: 'update', content: 'previous App' },
      { path: 'src/theme.css', action: 'create', content: 'body {}' },
    ],
    ...over,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    gitService.ensureAgentWorktree.mockResolvedValue({ success: true, branchCreated: false, recreated: false });
    gitService.writeWorkingTree.mockResolvedValue({ success: true, written: 1 });
    gitService.commitWorkingTree.mockResolvedValue({ success: true, commit: 'abc123' });
  });

  test('filesWithPendingChanges overlays earlier proposals onto the VFS files', () => {
    const files = [
      { path: '/src', name: 'App.jsx', language: 'javascript', content: 'original App' },
      { path: '/src', name: 'index.js', language: 'javascript', content: 'entry' },
    ];

    const context = agentChangeSet.filesWithPendingChanges(execution(), files);

    expect(context.find((file) => file.name === 'App.jsx').content).toBe('previous App');
    expect(context.find((file) => file.name === 'index.js').content).toBe('entry');
    expect(context.find((file) => file.name === 'theme.css')).toMatchObject({
      path: '/src',
      content: 'body {}',
    });
  });

  test('mergePendingChanges keeps earlier files and lets the latest turn override them', () => {
    const merged = agentChangeSet.mergePendingChanges(execution(), [
      { path: 'src/App.jsx', action: 'update', language: 'javascript', content: 'new App' },
      { path: 'src/styles/main.css', action: 'create', language: 'css', content: 'h1 {}' },
    ]);

    const byPath = new Map(merged.map((change) => [change.path, change]));
    expect(byPath.get('src/App.jsx').content).toBe('new App');
    expect(byPath.get('src/theme.css').content).toBe('body {}');
    expect(byPath.get('src/styles/main.css').content).toBe('h1 {}');
  });

  test('ensureExecutionWorktree replays the previous proposal when the branch was recreated', async () => {
    gitService.ensureAgentWorktree.mockResolvedValue({
      success: true,
      branch: 'feature/agent',
      branchCreated: true,
      recreated: true,
    });

    const result = await agentChangeSet.ensureExecutionWorktree(execution(), {
      workspaceId: 'workspace-1',
      projectId: null,
    });

    expect(gitService.ensureAgentWorktree).toHaveBeenCalledWith(
      'workspace-1',
      'feature/agent',
      'main',
      null,
      'a'.repeat(24)
    );
    expect(gitService.writeWorkingTree).toHaveBeenCalledWith(
      'workspace-1',
      expect.arrayContaining([expect.objectContaining({ path: 'src/theme.css' })]),
      null,
      'a'.repeat(24)
    );
    expect(result).toMatchObject({ success: true, replayed: 2 });
  });

  test('ensureExecutionWorktree does not replay when the branch survived', async () => {
    const result = await agentChangeSet.ensureExecutionWorktree(execution(), {
      workspaceId: 'workspace-1',
      projectId: null,
    });

    expect(gitService.writeWorkingTree).not.toHaveBeenCalled();
    expect(result.success).toBe(true);
    expect(result.replayed).toBeUndefined();
  });

  test('ensureExecutionWorktree surfaces a failed restore', async () => {
    gitService.ensureAgentWorktree.mockResolvedValue({ success: false, error: 'disk full' });

    await expect(agentChangeSet.ensureExecutionWorktree(execution(), {
      workspaceId: 'workspace-1',
      projectId: null,
    })).resolves.toMatchObject({ success: false, error: 'disk full' });
  });
});

describe('applyToVFS', () => {
  beforeEach(() => jest.clearAllMocks());

  test('creates, updates and deletes files then syncs the search index', async () => {
    const created = { _id: 'c1', name: 'new.js', path: '/src', language: 'javascript', content: 'n' };
    CodeFile.create.mockResolvedValue(created);

    const updatable = { _id: 'u1', name: 'a.js', path: '/src', content: 'old', save: jest.fn(async function () { return this; }) };
    const deletable = { _id: 'd1', name: 'dead.js', path: '/src', deleteOne: jest.fn(async () => {}) };

    CodeFile.find.mockResolvedValue([updatable, deletable]);

    const result = await agentChangeSet.applyToVFS('ws', [
      { path: 'src/new.js', action: 'create', language: 'javascript', content: 'n' },
      { path: 'src/a.js', action: 'update', language: 'javascript', content: 'new body' },
      { path: 'src/dead.js', action: 'delete' },
    ], { userId: 'user1' });

    expect(CodeFile.create).toHaveBeenCalledWith(expect.objectContaining({ name: 'new.js', path: '/src', company: 'ws', createdBy: 'user1' }));
    expect(CodeFile.find).toHaveBeenCalledTimes(1);
    expect(CodeFile.find.mock.calls[0][0].$or).toHaveLength(3);
    expect(updatable.save).toHaveBeenCalled();
    expect(updatable.content).toBe('new body');
    expect(deletable.deleteOne).toHaveBeenCalled();
    expect(codeSearchService.updateFile).toHaveBeenCalledTimes(2);
    expect(codeSearchService.deleteFile).toHaveBeenCalledWith('d1');
    expect(result).toMatchObject({ success: true, created: 1, updated: 1, deleted: 1, applied: 3 });
  });

  test('only updates or creates files inside the execution project', async () => {
    CodeFile.create.mockResolvedValue({ _id: 'c2', name: 'new.js', path: '/src' });
    CodeFile.find.mockResolvedValue([]);

    const result = await agentChangeSet.applyToVFS(
      'ws',
      [{ path: 'src/new.js', action: 'create', language: 'javascript', content: 'n' }],
      { userId: 'user1', projectId: 'project-1' }
    );

    expect(CodeFile.find).toHaveBeenCalledWith({
      company: 'ws',
      project: 'project-1',
      $or: [{ name: 'new.js', path: '/src' }],
    });
    expect(CodeFile.create).toHaveBeenCalledWith(expect.objectContaining({
      name: 'new.js',
      company: 'ws',
      project: 'project-1',
    }));
    expect(result).toMatchObject({ success: true, created: 1 });
  });

  test('ignores unsafe paths', async () => {
    const result = await agentChangeSet.applyToVFS('ws', [{ path: '../evil', action: 'create', content: 'x' }], { userId: 'u' });
    expect(CodeFile.create).not.toHaveBeenCalled();
    expect(CodeFile.find).not.toHaveBeenCalled();
    expect(result.applied).toBe(0);
  });

  test('recovers via updateOne when existing.save() hits an E11000 pathKey conflict', async () => {
    const dupErr = Object.assign(new Error('E11000 duplicate key error index: pathKey_1'), { code: 11000 });
    const existing = {
      _id: 'u-dup',
      name: 'App.tsx',
      path: '/src',
      content: 'old',
      save: jest.fn().mockRejectedValue(dupErr),
    };
    CodeFile.find.mockResolvedValue([existing]);
    CodeFile.updateOne.mockResolvedValue({ matchedCount: 1, modifiedCount: 1 });

    const result = await agentChangeSet.applyToVFS(
      'ws',
      [{ path: 'src/App.tsx', action: 'update', language: 'typescript', content: 'updated body' }],
      { userId: 'user1', projectId: 'project-1' }
    );

    expect(CodeFile.updateOne).toHaveBeenCalledWith(
      { _id: 'u-dup' },
      { $set: expect.objectContaining({ content: 'updated body', language: 'typescript', lastModifiedBy: 'user1' }) }
    );
    expect(result).toMatchObject({ success: true, updated: 1, applied: 1 });
  });

  test('recovers via findOne + update when CodeFile.create() hits an E11000 pathKey conflict', async () => {
    const dupErr = Object.assign(new Error('E11000 duplicate key error index: pathKey_1'), { code: 11000 });
    const legacyDoc = {
      _id: 'legacy-1',
      name: 'App.tsx',
      path: '/src/App.tsx',
      content: 'legacy',
      save: jest.fn(async function () { return this; }),
    };
    CodeFile.find.mockResolvedValue([]);
    CodeFile.create.mockRejectedValue(dupErr);
    CodeFile.findOne.mockResolvedValue(legacyDoc);

    const result = await agentChangeSet.applyToVFS(
      'ws',
      [{ path: 'src/App.tsx', action: 'update', language: 'typescript', content: 'new body' }],
      { userId: 'user1', projectId: 'project-1' }
    );

    expect(CodeFile.findOne).toHaveBeenCalledWith(expect.objectContaining({
      company: 'ws',
      project: 'project-1',
    }));
    expect(legacyDoc.save).toHaveBeenCalled();
    expect(legacyDoc.content).toBe('new body');
    expect(result).toMatchObject({ success: true, updated: 1, applied: 1 });
  });
});

describe('applyExecutionChanges', () => {
  test('no-ops when the execution has no workspace or no changes', async () => {
    const noMeta = await agentChangeSet.applyExecutionChanges({ proposedChanges: [{ path: 'x', action: 'update', content: 'y' }] });
    expect(noMeta.applied).toBe(false);
    expect(noMeta.reason).toMatch(/workspace/);

    const noChanges = await agentChangeSet.applyExecutionChanges({ metadata: { get: () => 'ws' }, proposedChanges: [] });
    expect(noChanges.applied).toBe(false);
    expect(noChanges.reason).toMatch(/no proposed changes/);
  });
});

describe('helpers', () => {
  test('CHANGE_FORMAT_INSTRUCTIONS tells the model the marker format', () => {
    expect(agentChangeSet.CHANGE_FORMAT_INSTRUCTIONS).toMatch(/### file:/);
  });

  test('isSafeRelativePath rejects traversal and absolute paths', () => {
    expect(agentChangeSet.isSafeRelativePath('src/a.js')).toBe(true);
    expect(agentChangeSet.isSafeRelativePath('../a.js')).toBe(false);
    expect(agentChangeSet.isSafeRelativePath('/a.js')).toBe(false);
    expect(agentChangeSet.isSafeRelativePath('-flag')).toBe(false);
  });
});
