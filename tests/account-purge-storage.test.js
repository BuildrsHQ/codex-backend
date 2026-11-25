/**
 * Account deletion removes the git repositories and agent branches (worktrees)
 * the server keeps on disk for a user's workspaces, projects and executions,
 * and leaves everything else alone.
 */
const fs = require('fs');
const path = require('path');
const gitService = require('../utils/gitService');
const { removeGitStorage } = require('../utils/accountPurge');

const { repositories, worktrees } = gitService.storageRoots;
const tag = `purge-test-${process.pid}-${Date.now()}`;
const made = [];

function touch(dir) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'marker.txt'), 'x');
  made.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
  for (const root of [repositories, worktrees]) {
    for (const name of fs.existsSync(root) ? fs.readdirSync(root) : []) {
      if (name.startsWith(tag)) fs.rmSync(path.join(root, name), { recursive: true, force: true });
    }
  }
});

test('removes the workspace repo, project repos, and execution worktrees; keeps unrelated storage', () => {
  const ws = `${tag}-ws`;
  const otherWs = `${tag}-other`;
  const project = `${tag}-p1`;
  const otherProject = `${tag}-p2`;
  const exec = `${tag}-e1`;
  const otherExec = `${tag}-e2`;

  const wsRepo = touch(path.join(repositories, ws, 'projects', project));
  const otherRepo = touch(path.join(repositories, otherWs, 'projects', otherProject));
  const projectWorktree = touch(path.join(worktrees, otherWs, project, `${tag}-e9`));
  const execWorktree = touch(path.join(worktrees, otherWs, otherProject, exec));
  const untouched = touch(path.join(worktrees, otherWs, otherProject, otherExec));

  removeGitStorage({ workspaceIds: [ws], projectIds: [project], executionIds: [exec] });

  expect(fs.existsSync(path.join(repositories, ws))).toBe(false);
  expect(fs.existsSync(wsRepo)).toBe(false);
  expect(fs.existsSync(projectWorktree)).toBe(false);
  expect(fs.existsSync(execWorktree)).toBe(false);
  expect(fs.existsSync(otherRepo)).toBe(true);
  expect(fs.existsSync(untouched)).toBe(true);
});
