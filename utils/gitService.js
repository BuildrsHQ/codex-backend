/**
 * Git Service - Version Control Integration
 * Provides Git operations for workspace repositories
 */

const simpleGitModule = require('simple-git');
const simpleGit = typeof simpleGitModule === 'function' ? simpleGitModule : (simpleGitModule.simpleGit || simpleGitModule.default || simpleGitModule);
const path = require('path');
const fs = require('fs').promises;
const os = require('os');
const { assertValidWorkspaceId, assertValidRepoUrl } = require('./sanitize');

const BRANCH_RE = /^[A-Za-z0-9._\/-]{1,128}$/;
// On-disk roots for every repository and agent worktree this service creates.
// Account deletion removes data under these roots, so they must stay the only
// place these paths are built.
const GIT_STORAGE_ROOT = path.join(os.tmpdir(), 'codex-git');
const WORKTREE_STORAGE_ROOT = path.join(os.tmpdir(), 'codex-git-worktrees');
function assertSafeBranch(v, name='branch') { if (typeof v !== 'string' || !BRANCH_RE.test(v) || v.startsWith('-') || v.includes('..') || v.includes('@{') || v.includes(':')) throw new Error(`Invalid ${name}`); }
function assertSafeCommit(v) { if (typeof v !== 'string' || !/^[0-9a-f]{4,40}$/i.test(v)) throw new Error('Invalid commit'); }
function assertSafeRemote(v) { if (typeof v !== 'string' || !/^\w[\w.-]{0,63}$/.test(v)) throw new Error('Invalid remote'); }
function assertSafePath(v) {
  if (typeof v !== 'string' || !v || v.includes('\\') || v.includes(':') || /[\u0000-\u001f\u007f]/.test(v)) {
    throw new Error('Invalid path');
  }
  const relativePath = v.replace(/^\/+/, '');
  const segments = relativePath.split('/');
  if (!relativePath || segments.some((segment) => (
    !segment || segment === '.' || segment === '..' || segment.startsWith('-')
  ))) {
    throw new Error('Invalid path');
  }
}
function clampLimit(v, def=50, max=200) { const n = parseInt(v, 10); if (!Number.isFinite(n)) return def; return Math.min(Math.max(n, 1), max); }
function assertSafeMessage(v, name='message') { if (typeof v !== 'string') throw new Error(`Invalid ${name}`); if (v.length > 500) throw new Error(`Invalid ${name}`); if (v.trim().startsWith('-')) throw new Error(`Invalid ${name}`); }
function toFileArray(files) { const arr = Array.isArray(files) ? files : [files]; for (const f of arr) assertSafePath(f); return ['--', ...arr]; }

class GitService {
  constructor() {
    this.repositories = new Map(); // workspaceId -> git instance
    this.workspacePaths = new Map(); // workspaceId -> path
    this.repositoryLocks = new Map();
  }

  repositoryKey(workspaceId, projectId = null, executionId = null) {
    if (executionId && !/^[a-f\d]{24}$/i.test(String(executionId))) {
      throw new Error('Invalid execution ID');
    }
    return executionId
      ? `${workspaceId}:project:${projectId || 'workspace'}:execution:${executionId}`
      : projectId ? `${workspaceId}:project:${projectId}` : String(workspaceId);
  }

  repositoryPath(workspaceId, projectId = null) {
    return projectId
      ? path.join(GIT_STORAGE_ROOT, String(workspaceId), 'projects', String(projectId))
      : path.join(GIT_STORAGE_ROOT, String(workspaceId));
  }

  agentWorktreePath(workspaceId, projectId, executionId) {
    return path.join(
      WORKTREE_STORAGE_ROOT,
      String(workspaceId),
      String(projectId || 'workspace'),
      String(executionId)
    );
  }

  async withRepositoryLock(workspaceId, projectId, operation) {
    const key = this.repositoryKey(workspaceId, projectId);
    const previous = this.repositoryLocks.get(key) || Promise.resolve();
    let release;
    const current = new Promise((resolve) => { release = resolve; });
    const queued = previous.then(() => current);
    this.repositoryLocks.set(key, queued);
    await previous;
    try {
      return await operation();
    } finally {
      release();
      if (this.repositoryLocks.get(key) === queued) this.repositoryLocks.delete(key);
    }
  }

  /**
   * Get or create git instance for workspace
   */
  async getGit(workspaceId, projectId = null, executionId = null) {
    assertValidWorkspaceId(workspaceId);
    if (projectId && !/^[a-f\d]{24}$/i.test(String(projectId))) {
      throw new Error('Invalid project ID');
    }

    const repositoryKey = this.repositoryKey(workspaceId, projectId, executionId);
    if (this.repositories.has(repositoryKey)) {
      return this.repositories.get(repositoryKey);
    }

    const workspacePath = executionId
      ? this.agentWorktreePath(workspaceId, projectId, executionId)
      : this.repositoryPath(workspaceId, projectId);
    if (executionId) {
      await fs.access(workspacePath);
    } else {
      await fs.mkdir(workspacePath, { recursive: true });
    }

    const git = simpleGit(workspacePath);
    this.repositories.set(repositoryKey, git);
    this.workspacePaths.set(repositoryKey, workspacePath);

    return git;
  }

  /**
   * Initialize Git repository
   */
  async init(workspaceId, options = {}, projectId = null) {
    try {
      const git = await this.getGit(workspaceId, projectId);
      await git.init();

      // Set default config
      await git.addConfig('user.name', options.userName || 'CODEX User');
      await git.addConfig('user.email', options.userEmail || 'user@codex.dev');

      return { success: true, message: 'Repository initialized' };
    } catch (error) {
      console.error('Git init error:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Mirror the workspace's VFS (source of truth: Mongo CodeFiles) into the
   * on-disk git dir. Without this the tmpdir repo is empty, so status is
   * always clean and commits capture nothing. Also prunes files that were
   * deleted from the VFS so git sees the deletions.
   */
  async hydrateFromVFS(workspaceId, projectId = null) {
    assertValidWorkspaceId(workspaceId);
    if (projectId && !/^[a-f\d]{24}$/i.test(String(projectId))) {
      throw new Error('Invalid project ID');
    }
    const CodeFile = require('../models/CodeFile');
    const vfs = require('./virtualFileSystem');

    const repositoryKey = this.repositoryKey(workspaceId, projectId);
    const workspacePath = this.workspacePaths.get(repositoryKey) || this.repositoryPath(workspaceId, projectId);
    await fs.mkdir(workspacePath, { recursive: true });

    const docs = await CodeFile.find({
      company: workspaceId,
      ...(projectId ? { project: String(projectId) } : {}),
    })
      .select('name path content')
      .lean();

    const written = new Set();
    for (const doc of docs) {
      const rel = String(vfs.fullPathOf(doc)).replace(/^\/+/, '');
      if (!rel || rel === '.' || rel.split('/').includes('..')) continue;
      const target = path.normalize(path.join(workspacePath, rel));
      if (target !== workspacePath && !target.startsWith(workspacePath + path.sep)) continue;
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, doc.content || '');
      written.add(target);
    }

    const gitDir = path.join(workspacePath, '.git');
    const prune = async (dir) => {
      const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (full === gitDir) continue;
        if (entry.isDirectory()) {
          await prune(full);
          const remaining = await fs.readdir(full).catch(() => null);
          if (remaining && remaining.length === 0) await fs.rmdir(full).catch(() => {});
        } else if (!written.has(full)) {
          await fs.unlink(full).catch(() => {});
        }
      }
    };
    await prune(workspacePath);
  }

  /**
   * Resolve the on-disk path for a workspace/project. autoValidator and other
   * exec-based tools need the path; previously they fell back to process.cwd()
   * which is the wrong directory entirely.
   */
  getWorkspacePath(workspaceId, projectId = null) {
    assertValidWorkspaceId(workspaceId);
    const key = this.repositoryKey(workspaceId, projectId);
    return this.workspacePaths.get(key) || this.repositoryPath(workspaceId, projectId);
  }

  /**
   * Get repository status
   */
  async status(workspaceId, projectId = null) {
    try {
      const git = await this.getGit(workspaceId, projectId);
      let status = await git.status();
      if (status.isClean() && ['main', 'master'].includes(status.current)) {
        await this.hydrateFromVFS(workspaceId, projectId);
        status = await git.status();
      }

      return {
        success: true,
        branch: status.current,
        ahead: status.ahead,
        behind: status.behind,
        modified: status.modified,
        created: status.created,
        deleted: status.deleted,
        renamed: status.renamed,
        staged: status.staged,
        conflicted: status.conflicted,
        isClean: status.isClean()
      };
    } catch (error) {
      console.error('Git status error:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Get file diff
   */
  async diff(workspaceId, file = null, projectId = null) {
    try {
      const git = await this.getGit(workspaceId, projectId);
      if (file) assertSafePath(file);
      const fileArgs = file ? ['--', file] : [];
      const stagedDiff = await git.diff(['--cached', ...fileArgs]);
      const unstagedDiff = await git.diff(fileArgs);
      const diffText = [stagedDiff, unstagedDiff].filter(Boolean).join('\n');

      const parsed = this.parseDiff(diffText);

      return {
        success: true,
        diff: diffText,
        parsed: parsed
      };
    } catch (error) {
      console.error('Git diff error:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Parse unified diff format
   */
  parseDiff(diffText) {
    if (!diffText) return [];

    const files = [];
    const lines = diffText.split('\n');
    let currentFile = null;
    let currentHunk = null;

    lines.forEach(line => {
      if (line.startsWith('diff --git')) {
        if (currentFile) files.push(currentFile);
        const match = line.match(/diff --git a\/(.*) b\/(.*)/);
        currentFile = {
          oldPath: match ? match[1] : '',
          newPath: match ? match[2] : '',
          hunks: []
        };
        currentHunk = null;
      } else if (line.startsWith('@@')) {
        if (currentHunk) currentFile.hunks.push(currentHunk);
        const match = line.match(/@@ -(\d+),?(\d*) \+(\d+),?(\d*) @@(.*)/);
        currentHunk = {
          oldStart: match ? parseInt(match[1]) : 0,
          oldLines: match ? parseInt(match[2] || '1') : 1,
          newStart: match ? parseInt(match[3]) : 0,
          newLines: match ? parseInt(match[4] || '1') : 1,
          header: match ? match[5].trim() : '',
          changes: []
        };
      } else if (currentHunk) {
        if (line.startsWith('+')) {
          currentHunk.changes.push({ type: 'add', content: line.substring(1) });
        } else if (line.startsWith('-')) {
          currentHunk.changes.push({ type: 'remove', content: line.substring(1) });
        } else if (line.startsWith(' ')) {
          currentHunk.changes.push({ type: 'context', content: line.substring(1) });
        }
      }
    });

    if (currentHunk) currentFile.hunks.push(currentHunk);
    if (currentFile) files.push(currentFile);

    return files;
  }

  /**
   * Stage files
   */
  async add(workspaceId, files, projectId = null) {
    try {
      const git = await this.getGit(workspaceId, projectId);
      const current = await git.status();
      if (current.isClean() && ['main', 'master'].includes(current.current)) {
        await this.hydrateFromVFS(workspaceId, projectId);
      }
      await git.add(toFileArray(files));

      return { success: true, message: 'Files staged' };
    } catch (error) {
      console.error('Git add error:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Unstage files
   */
  async reset(workspaceId, files, projectId = null) {
    try {
      const git = await this.getGit(workspaceId, projectId);
      const arr = Array.isArray(files) ? files : [files];
      for (const f of arr) assertSafePath(f);
      const hasHead = await git.raw(['rev-parse', '--verify', 'HEAD'])
        .then(() => true)
        .catch((error) => {
          if (/Needed a single revision|unknown revision|ambiguous argument/i.test(error.message || '')) return false;
          throw error;
        });
      if (hasHead) await git.reset(['HEAD', '--', ...arr]);
      else await git.raw(['rm', '--cached', '--ignore-unmatch', '--', ...arr]);

      return { success: true, message: 'Files unstaged' };
    } catch (error) {
      console.error('Git reset error:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Commit changes
   */
  async commit(workspaceId, message, projectId = null) {
    try {
      assertSafeMessage(message);
      const git = await this.getGit(workspaceId, projectId);
      const status = await git.status();
      if (!(status.staged || []).length) {
        return { success: false, error: 'No staged changes to commit' };
      }

      const result = await git.commit(message);

      return {
        success: true,
        commit: result.commit,
        summary: result.summary,
        branch: result.branch
      };
    } catch (error) {
      console.error('Git commit error:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Get commit log
   */
  async log(workspaceId, options = {}) {
    try {
      const git = await this.getGit(workspaceId, options.projectId || null);
      if (options.file) assertSafePath(options.file);
      const log = await git.log({
        maxCount: clampLimit(options.limit),
        file: options.file
      });

      return {
        success: true,
        commits: log.all.map(commit => ({
          hash: commit.hash,
          date: commit.date,
          message: commit.message,
          author: commit.author_name,
          email: commit.author_email
        }))
      };
    } catch (error) {
      console.error('Git log error:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * List branches
   */
  async branches(workspaceId, projectId = null) {
    try {
      const git = await this.getGit(workspaceId, projectId);
      const branches = await git.branchLocal();

      return {
        success: true,
        current: branches.current,
        branches: branches.all,
        details: branches.branches
      };
    } catch (error) {
      console.error('Git branches error:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Create new branch
   */
  async createBranch(workspaceId, branchName, projectId = null) {
    try {
      assertSafeBranch(branchName, 'branchName');
      const git = await this.getGit(workspaceId, projectId);
      await git.checkoutLocalBranch(branchName);

      return { success: true, branch: branchName };
    } catch (error) {
      console.error('Git create branch error:', error);
      return { success: false, error: error.message };
    }
  }

  async createAgentWorktree(workspaceId, branchName, baseBranch, projectId, executionId) {
    try {
      assertValidWorkspaceId(workspaceId);
      this.repositoryKey(workspaceId, projectId, executionId);
      assertSafeBranch(branchName, 'branchName');
      assertSafeBranch(baseBranch, 'baseBranch');
      const worktreePath = this.agentWorktreePath(workspaceId, projectId, executionId);
      return await this.withRepositoryLock(workspaceId, projectId, async () => {
        const initializedRepo = await this.init(workspaceId, {}, projectId);
        if (!initializedRepo.success) throw new Error(initializedRepo.error || 'Could not initialize project Git repository');
        const initialized = await this.ensureBaseCommit(
          workspaceId,
          baseBranch,
          'Initialize project from VFS',
          projectId
        );
        if (!initialized.success) throw new Error(initialized.error || 'Could not initialize base branch');
        const git = await this.getGit(workspaceId, projectId);
        const branches = await git.branchLocal();
        if (branches.all.includes(branchName)) throw new Error(`Branch ${branchName} already exists`);
        try {
          await fs.lstat(worktreePath);
          const worktrees = await git.raw(['worktree', 'list', '--porcelain']);
          if (worktrees.split('\n').some((line) => line === `worktree ${worktreePath}`)) {
            throw new Error(`Agent worktree is already registered: ${worktreePath}`);
          }
          await fs.rm(worktreePath, { recursive: true, force: true });
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
        await fs.mkdir(path.dirname(worktreePath), { recursive: true });
        await git.raw(['worktree', 'add', '-b', branchName, worktreePath, baseBranch]);
        return { success: true, branch: branchName, worktreePath };
      });
    } catch (error) {
      console.error('Git create agent worktree error:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Re-create an execution's isolated worktree if it is missing.
   *
   * Agent worktrees live under `os.tmpdir()`, which is not durable: a server
   * restart, tmp cleaner, or host redeploy can delete the worktree (and even
   * the parent repo) while an execution is still awaiting review. Follow-up
   * instructions then fail with ENOENT when staging. This restores the worktree
   * from the execution branch when it survives, or recreates the branch from
   * the base branch when it does not. Callers replay previously proposed
   * changes when `branchCreated` is true.
   */
  async ensureAgentWorktree(workspaceId, branchName, baseBranch = 'main', projectId = null, executionId) {
    try {
      assertValidWorkspaceId(workspaceId);
      assertSafeBranch(branchName, 'branchName');
      assertSafeBranch(baseBranch || 'main', 'baseBranch');
      const worktreePath = this.agentWorktreePath(workspaceId, projectId, executionId);
      const worktreeKey = this.repositoryKey(workspaceId, projectId, executionId);

      return await this.withRepositoryLock(workspaceId, projectId, async () => {
        // A cached handle may point at a repo directory that a tmp cleaner
        // removed. Drop it so getGit() recreates the directory.
        const repositoryKey = this.repositoryKey(workspaceId, projectId);
        const repositoryPath = this.workspacePaths.get(repositoryKey) || this.repositoryPath(workspaceId, projectId);
        const repositoryExists = await fs.access(repositoryPath).then(() => true).catch(() => false);
        if (!repositoryExists) {
          this.repositories.delete(repositoryKey);
          this.workspacePaths.delete(repositoryKey);
        }

        const initializedRepo = await this.init(workspaceId, {}, projectId);
        if (!initializedRepo.success) {
          throw new Error(initializedRepo.error || 'Could not initialize project Git repository');
        }
        const git = await this.getGit(workspaceId, projectId);

        // The cached handle for this execution may point at a deleted path.
        this.repositories.delete(worktreeKey);
        this.workspacePaths.delete(worktreeKey);

        // Drop registrations for worktrees whose directories vanished.
        await git.raw(['worktree', 'prune']).catch(() => {});

        const branchList = await git.branchLocal();
        let branchCreated = false;
        if (!branchList.all.includes(branchName)) {
          const initialized = await this.ensureBaseCommit(
            workspaceId,
            baseBranch || 'main',
            'Initialize project from VFS',
            projectId
          );
          if (!initialized.success) {
            throw new Error(initialized.error || 'Could not initialize base branch');
          }
          branchCreated = true;
        }

        const worktrees = await git.raw(['worktree', 'list', '--porcelain']);
        const registered = worktrees.split('\n').some((line) => line === `worktree ${worktreePath}`);

        if (registered && !branchCreated) {
          try {
            const existing = simpleGit(worktreePath);
            const status = await existing.status();
            if (status.current === branchName) {
              this.repositories.set(worktreeKey, existing);
              this.workspacePaths.set(worktreeKey, worktreePath);
              return { success: true, branch: branchName, worktreePath, recreated: false, branchCreated };
            }
          } catch (error) {
            // Stale or unusable registration: fall through and recreate it.
          }
        }

        if (registered) {
          await git.raw(['worktree', 'remove', '--force', worktreePath]).catch(() => {});
        }
        await fs.rm(worktreePath, { recursive: true, force: true });
        await fs.mkdir(path.dirname(worktreePath), { recursive: true });
        if (branchCreated) {
          await git.raw(['worktree', 'add', '-b', branchName, worktreePath, baseBranch || 'main']);
        } else {
          await git.raw(['worktree', 'add', worktreePath, branchName]);
        }

        const recreated = simpleGit(worktreePath);
        this.repositories.set(worktreeKey, recreated);
        this.workspacePaths.set(worktreeKey, worktreePath);
        return { success: true, branch: branchName, worktreePath, recreated: true, branchCreated };
      });
    } catch (error) {
      console.error('Git ensure agent worktree error:', error);
      return { success: false, error: error.message };
    }
  }

  async removeAgentWorktree(workspaceId, projectId, executionId, { branchName = null, deleteBranch = false } = {}) {
    try {
      assertValidWorkspaceId(workspaceId);
      this.repositoryKey(workspaceId, projectId, executionId);
      const worktreePath = this.agentWorktreePath(workspaceId, projectId, executionId);
      return await this.withRepositoryLock(workspaceId, projectId, async () => {
        const git = await this.getGit(workspaceId, projectId);
        const worktrees = await git.raw(['worktree', 'list', '--porcelain']);
        const registered = worktrees.split('\n').some((line) => line === `worktree ${worktreePath}`);
        if (registered) await git.raw(['worktree', 'remove', '--force', worktreePath]);
        if (deleteBranch && branchName) {
          assertSafeBranch(branchName, 'branchName');
          const branches = await git.branchLocal();
          if (branches.all.includes(branchName)) await git.deleteLocalBranch(branchName, true);
        }
        return { success: true, removed: registered };
      });
    } catch (error) {
      console.error('Git remove agent worktree error:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Switch branch
   */
  async checkout(workspaceId, branchName, projectId = null) {
    try {
      assertSafeBranch(branchName, 'branchName');
      const git = await this.getGit(workspaceId, projectId);
      await git.checkout(branchName);

      return { success: true, branch: branchName };
    } catch (error) {
      console.error('Git checkout error:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Merge branch
   */
  async merge(workspaceId, branchName, projectId = null) {
    try {
      assertSafeBranch(branchName, 'branchName');
      const git = await this.getGit(workspaceId, projectId);
      const result = await git.merge([branchName]);

      return {
        success: true,
        result: result
      };
    } catch (error) {
      try {
        const git = await this.getGit(workspaceId, projectId);
        const status = await git.status();
        if ((status.conflicted || []).length) await git.raw(['merge', '--abort']);
      } catch (abortError) {
        error.message = `${error.message}; merge cleanup failed: ${abortError.message}`;
      }
      console.error('Git merge error:', error);
      return { success: false, error: error.message };
    }
  }

  async deleteBranch(workspaceId, branchName, baseBranch = 'main', projectId = null) {
    try {
      const git = await this.getGit(workspaceId, projectId);
      const branches = await git.branchLocal();
      if (branches.current === branchName) await git.checkout(baseBranch);
      await git.deleteLocalBranch(branchName, true);
      return { success: true, branch: branchName };
    } catch (error) {
      console.error('Git delete branch error:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Write agent-proposed files directly into the workspace working tree.
   *
   * Deliberately does NOT call hydrateFromVFS: the VFS is the pre-approval
   * source of truth and must not be mirrored over the agent's staged files.
   * Paths are validated and confined to the workspace directory.
   */
  async writeWorkingTree(workspaceId, changes, projectId = null, executionId = null) {
    try {
      assertValidWorkspaceId(workspaceId);
      if (projectId && !/^[a-f\d]{24}$/i.test(String(projectId))) {
        throw new Error('Invalid project ID');
      }
      if (executionId) await this.getGit(workspaceId, projectId, executionId);
      const repositoryKey = this.repositoryKey(workspaceId, projectId, executionId);
      const workspacePath = this.workspacePaths.get(repositoryKey)
        || (executionId
          ? this.agentWorktreePath(workspaceId, projectId, executionId)
          : this.repositoryPath(workspaceId, projectId));
      if (!executionId) await fs.mkdir(workspacePath, { recursive: true });

      let written = 0;
      for (const change of changes || []) {
        assertSafePath(change.path);
        const rel = String(change.path).replace(/^\/+/, '');
        const target = path.normalize(path.join(workspacePath, rel));
        if (target === workspacePath || !target.startsWith(workspacePath + path.sep)) {
          throw new Error(`Refusing to write outside workspace: ${change.path}`);
        }
        if (change.action === 'delete') {
          await fs.unlink(target).catch(() => {});
          continue;
        }
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.writeFile(target, change.content || '');
        written += 1;
      }
      return { success: true, written };
    } catch (error) {
      console.error('Git writeWorkingTree error:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Stage and commit the working tree WITHOUT hydrating from the VFS, so the
   * agent's staged files survive. Used on the isolated agent branch.
   */
  async commitWorkingTree(workspaceId, message = 'Agent changes', branch = null, projectId = null, executionId = null) {
    try {
      assertSafeMessage(message);
      if (branch) assertSafeBranch(branch);
      const git = await this.getGit(workspaceId, projectId, executionId);
      const before = await git.status();
      if (branch && before.current !== branch) {
        throw new Error(`Agent worktree is on ${before.current || 'no branch'}, expected ${branch}`);
      }
      await git.add(['-A']);
      const status = await git.status();
      if (!(status.staged || []).length) {
        return { success: false, reason: 'nothing to commit', branch: branch || status.current };
      }
      const result = await git.commit(message);
      return { success: true, commit: result.commit, branch: result.branch };
    } catch (error) {
      console.error('Git commitWorkingTree error:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Unified diff between two branches (base...head).
   */
  async branchDiff(workspaceId, baseBranch, branch) {
    try {
      assertSafeBranch(baseBranch, 'baseBranch');
      assertSafeBranch(branch, 'branch');
      const git = await this.getGit(workspaceId);
      const diffText = await git.diff([`${baseBranch}...${branch}`]);
      return { success: true, diff: diffText };
    } catch (error) {
      console.error('Git branchDiff error:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Ensure the base branch exists and has an initial commit mirroring the VFS,
   * so a fresh feature branch has a real parent to merge back into. Without
   * this the tmpdir repo is unborn and `merge` has no base.
   */
  async ensureBaseCommit(workspaceId, baseBranch = 'main', message = 'Initialize workspace from VFS', projectId = null) {
    try {
      assertValidWorkspaceId(workspaceId);
      assertSafeBranch(baseBranch, 'baseBranch');
      const git = await this.getGit(workspaceId, projectId);
      const branches = await git.branchLocal();

      if (!branches.all.length) {
        // Unborn repo: name the initial branch so baseBranch is deterministic.
        await git.raw(['checkout', '-B', baseBranch]).catch(() => {});
      } else if (!branches.all.includes(baseBranch)) {
        await git.checkoutLocalBranch(baseBranch).catch(() => {});
      } else if (branches.current !== baseBranch) {
        await git.checkout(baseBranch);
      }

      await this.hydrateFromVFS(workspaceId, projectId).catch(() => {});
      await git.add(['-A']);
      const status = await git.status();
      if ((status.staged || []).length === 0) {
        await git.raw(['commit', '--allow-empty', '-m', message]);
      } else {
        await git.commit(message);
      }
      return { success: true, branch: baseBranch };
    } catch (error) {
      console.error('Git ensureBaseCommit error:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Pull from remote
   */
  async pull(workspaceId, remote = 'origin', branch = null) {
    try {
      assertSafeRemote(remote);
      if (branch) assertSafeBranch(branch);
      const git = await this.getGit(workspaceId);
      const result = branch 
        ? await git.pull(remote, branch)
        : await git.pull();

      return {
        success: true,
        result: result
      };
    } catch (error) {
      console.error('Git pull error:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Push to remote
   */
  async push(workspaceId, remote = 'origin', branch = null) {
    try {
      assertSafeRemote(remote);
      if (branch) assertSafeBranch(branch);
      const git = await this.getGit(workspaceId);
      const result = branch
        ? await git.push(remote, branch)
        : await git.push();

      return {
        success: true,
        result: result
      };
    } catch (error) {
      console.error('Git push error:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Add remote
   */
  async addRemote(workspaceId, name, url) {
    try {
      assertSafeRemote(name);
      assertValidRepoUrl(url);
      const git = await this.getGit(workspaceId);
      await git.addRemote(name, url);

      return { success: true, message: `Remote '${name}' added` };
    } catch (error) {
      console.error('Git add remote error:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * List remotes
   */
  async remotes(workspaceId) {
    try {
      const git = await this.getGit(workspaceId);
      const remotes = await git.getRemotes(true);

      return {
        success: true,
        remotes: remotes.map(r => ({
          name: r.name,
          fetch: r.refs.fetch,
          push: r.refs.push
        }))
      };
    } catch (error) {
      console.error('Git remotes error:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Clone repository
   */
  async clone(workspaceId, repoUrl, options = {}) {
    try {
      assertValidWorkspaceId(workspaceId);
      assertValidRepoUrl(repoUrl);

      const workspacePath = path.join(os.tmpdir(), 'codex-git', workspaceId);
      await fs.mkdir(workspacePath, { recursive: true });

      const git = simpleGit();
      const cloneArgs = [];
      const d = parseInt(options.depth, 10);
      if (Number.isFinite(d) && d >= 1 && d <= 100) cloneArgs.push('--depth', String(d));
      if (options.branch !== undefined && options.branch !== null) {
        assertSafeBranch(options.branch);
        cloneArgs.push('--branch', options.branch);
      }
      if (options.singleBranch) cloneArgs.push('--single-branch');
      await git.clone(repoUrl, workspacePath, cloneArgs);

      const newGit = simpleGit(workspacePath);
      this.repositories.set(workspaceId, newGit);
      this.workspacePaths.set(workspaceId, workspacePath);

      return { success: true, message: 'Repository cloned' };
    } catch (error) {
      console.error('Git clone error:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Get file at specific commit
   */
  async show(workspaceId, commitHash, filePath) {
    try {
      assertSafeCommit(commitHash);
      assertSafePath(filePath);
      const git = await this.getGit(workspaceId);
      const content = await git.show([`${commitHash}:${filePath}`]);

      return {
        success: true,
        content: content
      };
    } catch (error) {
      console.error('Git show error:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Stash changes
   */
  async stash(workspaceId, message = null) {
    try {
      if (message) assertSafeMessage(message);
      const git = await this.getGit(workspaceId);
      const result = message
        ? await git.stash(['save', message])
        : await git.stash();

      return { success: true, result: result };
    } catch (error) {
      console.error('Git stash error:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Apply stash
   */
  async stashPop(workspaceId) {
    try {
      const git = await this.getGit(workspaceId);
      const result = await git.stash(['pop']);

      return { success: true, result: result };
    } catch (error) {
      console.error('Git stash pop error:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * Clean up workspace
   */
  async cleanup(workspaceId) {
    try {
      const workspacePath = this.workspacePaths.get(workspaceId);
      if (workspacePath) {
        await fs.rm(workspacePath, { recursive: true, force: true });
      }

      this.repositories.delete(workspaceId);
      this.workspacePaths.delete(workspaceId);

      return { success: true, message: 'Workspace cleaned up' };
    } catch (error) {
      console.error('Git cleanup error:', error);
      return { success: false, error: error.message };
    }
  }
}

// Singleton instance
const gitService = new GitService();

gitService.storageRoots = { repositories: GIT_STORAGE_ROOT, worktrees: WORKTREE_STORAGE_ROOT };

module.exports = gitService;
