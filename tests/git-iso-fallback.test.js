const fs = require('fs/promises');
const path = require('path');

jest.mock('../models/CodeFile', () => ({
  find: jest.fn(() => ({
    select: () => ({
      lean: async () => [
        { name: 'README.md', path: '/', content: '# Initial VFS\n' },
      ],
    }),
  })),
}));

const gitService = require('../utils/gitService');

describe('gitService pure-JS isomorphic-git fallback (no git binary)', () => {
  const prevForce = process.env.CODEX_FORCE_ISO_GIT;
  let workspaceId;
  const projectId = '507f1f77bcf86cd799439011';
  const executionId = '507f1f77bcf86cd799439022';

  beforeEach(() => {
    process.env.CODEX_FORCE_ISO_GIT = '1';
    workspaceId = `iso-test-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  });

  afterEach(async () => {
    if (prevForce === undefined) delete process.env.CODEX_FORCE_ISO_GIT;
    else process.env.CODEX_FORCE_ISO_GIT = prevForce;

    await fs.rm(gitService.repositoryPath(workspaceId), { recursive: true, force: true });
    await fs.rm(path.join(gitService.storageRoots.worktrees, workspaceId), { recursive: true, force: true });
    for (const key of Array.from(gitService.repositories.keys())) {
      if (key.startsWith(workspaceId)) {
        gitService.repositories.delete(key);
        gitService.workspacePaths.delete(key);
      }
    }
  });

  test('createAgentWorktree, writeWorkingTree, commitWorkingTree, branchDiff, merge, and removeAgentWorktree work without git CLI', async () => {
    const branch = 'feature/no-git-binary';
    const created = await gitService.createAgentWorktree(workspaceId, branch, 'main', projectId, executionId);
    expect(created).toMatchObject({ success: true, branch });
    await expect(fs.readFile(path.join(created.worktreePath, 'README.md'), 'utf8')).resolves.toBe('# Initial VFS\n');

    const write = await gitService.writeWorkingTree(
      workspaceId,
      [{ path: 'src/app.js', action: 'create', content: 'export const ok = true;\n' }],
      projectId,
      executionId
    );
    expect(write).toEqual({ success: true, written: 1 });

    const commit = await gitService.commitWorkingTree(workspaceId, 'Add app.js', branch, projectId, executionId);
    expect(commit).toMatchObject({ success: true, branch });
    expect(commit.commit).toMatch(/^[0-9a-f]{40}$/);

    // Verify commit objects + branch ref synced back to the parent repository.
    const branchList = await gitService.branches(workspaceId, projectId);
    expect(branchList.success).toBe(true);
    expect(branchList.branches).toEqual(expect.arrayContaining(['main', branch]));

    const checkout = await gitService.checkout(workspaceId, 'main', projectId);
    expect(checkout).toEqual({ success: true, branch: 'main' });

    const currentGit = await gitService.getGit(workspaceId, projectId);
    const currentStatus = await currentGit.status();
    expect(currentStatus.current).toBe('main');

    const merge = await gitService.merge(workspaceId, branch, projectId);
    expect(merge.success).toBe(true);

    const repoPath = gitService.repositoryPath(workspaceId, projectId);
    await expect(fs.readFile(path.join(repoPath, 'src/app.js'), 'utf8'))
      .resolves.toBe('export const ok = true;\n');

    const cleanup = await gitService.removeAgentWorktree(workspaceId, projectId, executionId, {
      branchName: branch,
      deleteBranch: true,
    });
    expect(cleanup).toEqual({ success: true, removed: true });
    await expect(fs.access(created.worktreePath)).rejects.toThrow();
    const branchesAfter = await gitService.branches(workspaceId, projectId);
    expect(branchesAfter.branches).not.toContain(branch);
  });

  test('ensureAgentWorktree restores missing worktree directory from existing branch', async () => {
    const branch = 'feature/restore-worktree';
    const created = await gitService.createAgentWorktree(workspaceId, branch, 'main', projectId, executionId);
    expect(created.success).toBe(true);

    await gitService.writeWorkingTree(
      workspaceId,
      [{ path: 'styles.css', action: 'create', content: 'body { margin: 0; }\n' }],
      projectId,
      executionId
    );
    const commit = await gitService.commitWorkingTree(workspaceId, 'Agent CSS', branch, projectId, executionId);
    expect(commit.success).toBe(true);

    // Intact check should report recreated: false
    const intact = await gitService.ensureAgentWorktree(workspaceId, branch, 'main', projectId, executionId);
    expect(intact).toMatchObject({ success: true, recreated: false, branchCreated: false });

    // Remove worktree directory on disk, then ensure it restores from committed branch
    await fs.rm(created.worktreePath, { recursive: true, force: true });
    const restored = await gitService.ensureAgentWorktree(workspaceId, branch, 'main', projectId, executionId);
    expect(restored).toMatchObject({ success: true, recreated: true, branchCreated: false });
    await expect(fs.readFile(path.join(created.worktreePath, 'styles.css'), 'utf8'))
      .resolves.toBe('body { margin: 0; }\n');
  });

  test('init, add, diff, reset, commit, log, and show work in workspace repo without git CLI', async () => {
    expect((await gitService.init(workspaceId)).success).toBe(true);
    expect((await gitService.ensureBaseCommit(workspaceId, 'main', 'Base commit')).success).toBe(true);

    await gitService.writeWorkingTree(workspaceId, [
      { path: 'index.js', action: 'create', content: 'console.log(1);\n' },
      { path: 'scratch.txt', action: 'create', content: 'tmp\n' },
    ]);

    const added = await gitService.add(workspaceId, ['index.js', 'scratch.txt']);
    expect(added.success).toBe(true);

    const diffBeforeReset = await gitService.diff(workspaceId);
    expect(diffBeforeReset.success).toBe(true);
    expect(diffBeforeReset.diff).toContain('console.log(1);');

    expect((await gitService.reset(workspaceId, ['scratch.txt'])).success).toBe(true);

    const commitRes = await gitService.commit(workspaceId, 'Commit index only');
    expect(commitRes.success).toBe(true);
    expect(commitRes.commit).toMatch(/^[0-9a-f]{40}$/);

    const logRes = await gitService.log(workspaceId, { limit: 5 });
    expect(logRes.success).toBe(true);
    expect(logRes.commits[0].message).toBe('Commit index only');

    const shown = await gitService.show(workspaceId, commitRes.commit, 'index.js');
    expect(shown).toEqual({ success: true, content: 'console.log(1);\n' });

    expect((await gitService.createBranch(workspaceId, 'feature/x')).success).toBe(true);
    await gitService.writeWorkingTree(workspaceId, [{ path: 'index.js', action: 'create', content: 'console.log(2);\n' }]);
    await gitService.add(workspaceId, ['index.js']);
    await gitService.commit(workspaceId, 'Update index on branch');

    const bDiff = await gitService.branchDiff(workspaceId, 'main', 'feature/x');
    expect(bDiff.success).toBe(true);
    expect(bDiff.diff).toContain('-console.log(1);');
    expect(bDiff.diff).toContain('+console.log(2);');
  });

  test('recovers transparently when a native git handle fails with spawn ENOENT at runtime', async () => {
    delete process.env.CODEX_FORCE_ISO_GIT;
    const repoKey = gitService.repositoryKey(workspaceId, projectId);
    const repoDir = gitService.repositoryPath(workspaceId, projectId);
    await fs.mkdir(repoDir, { recursive: true });
    gitService.workspacePaths.set(repoKey, repoDir);
    gitService.repositories.set(repoKey, {
      init: async () => {
        const err = new Error('spawn git ENOENT');
        err.code = 'ENOENT';
        throw err;
      },
      addConfig: async () => {},
    });

    const res = await gitService.init(workspaceId, {}, projectId);
    expect(res).toEqual({ success: true, message: 'Repository initialized' });
    expect(gitService.repositories.get(repoKey).isIsoGit).toBe(true);
  });
});
