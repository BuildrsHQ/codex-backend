/**
 * Git Service - Version Control Integration
 * Provides Git operations for workspace repositories.
 * Uses native `simple-git` when a host `git` binary is available, and falls
 * back transparently to pure-JavaScript `isomorphic-git` when `git` is missing
 * (`ENOENT`) in minimal container runtimes.
 */

const { execFileSync } = require('child_process');
const simpleGitModule = require('simple-git');
const simpleGit = typeof simpleGitModule === 'function' ? simpleGitModule : (simpleGitModule.simpleGit || simpleGitModule.default || simpleGitModule);
const path = require('path');
const fs = require('fs').promises;
const os = require('os');
const isoGitAdapter = require('./isoGitAdapter');
const { assertValidWorkspaceId, assertValidRepoUrl } = require('./sanitize');

const BRANCH_RE = /^[A-Za-z0-9._\/-]{1,128}$/;
// On-disk roots for every repository and agent worktree this service creates.
// Account deletion removes data under these roots, so they must stay the only
// place these paths are built.
const GIT_STORAGE_ROOT = path.join(os.tmpdir(), 'codex-git');
const WORKTREE_STORAGE_ROOT = path.join(os.tmpdir(), 'codex-git-worktrees');

let cachedGitBinary;

function isGitMissingError(error) {
  if (!error) return false;
  if (error.code === 'ENOENT') return true;
  return /\bENOENT\b|spawn\s+git\s+ENOENT/i.test(String(error.message || ''));
}

function resolveNativeGitBinary() {
  if (process.env.CODEX_FORCE_ISO_GIT === '1') return null;
  if (cachedGitBinary !== undefined) return cachedGitBinary;

  const candidates = [
    process.env.GIT_BIN,
    'git',
    '/usr/bin/git',
    '/usr/local/bin/git',
    '/opt/homebrew/bin/git',
  ].filter(Boolean);

  for (const candidate of candidates) {
    try {
      execFileSync(candidate, ['--version'], { stdio: 'ignore' });
      cachedGitBinary = candidate;
      return cachedGitBinary;
    } catch {
      // Probe next binary location
    }
  }

  cachedGitBinary = null;
  return null;
}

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

  resolveWorkspaceDir(workspaceId, projectId = null, executionId = null) {
    const repositoryKey = this.repositoryKey(workspaceId, projectId, executionId);
    const cachedPath = this.workspacePaths.get(repositoryKey);
    if (cachedPath) return cachedPath;
    return executionId
      ? this.agentWorktreePath(workspaceId, projectId, executionId)
      : this.repositoryPath(workspaceId, projectId);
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
    const nativeBinary = resolveNativeGitBinary();
    const cached = this.repositories.get(repositoryKey);
    if (cached) {
      if (cached.isIsoGit || nativeBinary) {
        return cached;
      }
      // Host binary became unavailable or CODEX_FORCE_ISO_GIT was toggled.
      const dir = this.resolveWorkspaceDir(workspaceId, projectId, executionId);
      const isoHandle = isoGitAdapter.createRepoHandle(dir);
      this.repositories.set(repositoryKey, isoHandle);
      return isoHandle;
    }

    const workspacePath = this.resolveWorkspaceDir(workspaceId, projectId, executionId);
    if (executionId) {
      await fs.access(workspacePath);
    } else {
      await fs.mkdir(workspacePath, { recursive: true });
    }

    const git = nativeBinary
      ? simpleGit(workspacePath, { binary: nativeBinary })
      : isoGitAdapter.createRepoHandle(workspacePath);
    this.repositories.set(repositoryKey, git);
    this.workspacePaths.set(repositoryKey, workspacePath);

    return git;
  }

  async runGitOperation(workspaceId, projectId, executionId, nativeOp, isoOp) {
    const git = await this.getGit(workspaceId, projectId, executionId);
    if (!git || git.isIsoGit) {
      const dir = git?.dir || this.resolveWorkspaceDir(workspaceId, projectId, executionId);
      return isoOp(dir);
    }
    try {
      return await nativeOp(git);
    } catch (error) {
      if (!isGitMissingError(error)) throw error;
      cachedGitBinary = null;
      const key = this.repositoryKey(workspaceId, projectId, executionId);
      const dir = this.resolveWorkspaceDir(workspaceId, projectId, executionId);
      this.repositories.set(key, isoGitAdapter.createRepoHandle(dir));
      this.workspacePaths.set(key, dir);
      return isoOp(dir);
    }
  }

  /**
   * Initialize Git repository
   */
  async init(workspaceId, options = {}, projectId = null) {
    try {
      await this.runGitOperation(
        workspaceId,
        projectId,
        null,
        async (git) => {
          await git.init();
          await git.addConfig('user.name', options.userName || 'CODEX User');
          await git.addConfig('user.email', options.userEmail || 'user@codex.dev');
        },
        (dir) => isoGitAdapter.init(dir, options)
      );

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
      const readStatus = () => this.runGitOperation(
        workspaceId,
        projectId,
        null,
        (git) => git.status(),
        (dir) => isoGitAdapter.getRepoStatus(dir)
      );

      let status = await readStatus();
      if (status.isClean() && ['main', 'master'].includes(status.current)) {
        await this.hydrateFromVFS(workspaceId, projectId);
        status = await readStatus();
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
      if (file) assertSafePath(file);
      const diffText = await this.runGitOperation(
        workspaceId,
        projectId,
        null,
        async (git) => {
          const fileArgs = file ? ['--', file] : [];
          const stagedDiff = await git.diff(['--cached', ...fileArgs]);
          const unstagedDiff = await git.diff(fileArgs);
          return [stagedDiff, unstagedDiff].filter(Boolean).join('\n');
        },
        (dir) => isoGitAdapter.diffWorkingTree(dir, file)
      );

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
      const fileArgs = toFileArray(files);
      const current = await this.runGitOperation(
        workspaceId,
        projectId,
        null,
        (git) => git.status(),
        (dir) => isoGitAdapter.getRepoStatus(dir)
      );
      if (current.isClean() && ['main', 'master'].includes(current.current)) {
        await this.hydrateFromVFS(workspaceId, projectId);
      }

      await this.runGitOperation(
        workspaceId,
        projectId,
        null,
        (git) => git.add(fileArgs),
        (dir) => isoGitAdapter.add(dir, fileArgs)
      );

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
      const arr = Array.isArray(files) ? files : [files];
      for (const f of arr) assertSafePath(f);
      await this.runGitOperation(
        workspaceId,
        projectId,
        null,
        async (git) => {
          const hasHead = await git.raw(['rev-parse', '--verify', 'HEAD'])
            .then(() => true)
            .catch((error) => {
              if (/Needed a single revision|unknown revision|ambiguous argument/i.test(error.message || '')) return false;
              throw error;
            });
          if (hasHead) await git.reset(['HEAD', '--', ...arr]);
          else await git.raw(['rm', '--cached', '--ignore-unmatch', '--', ...arr]);
        },
        (dir) => isoGitAdapter.reset(dir, arr)
      );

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
      const outcome = await this.runGitOperation(
        workspaceId,
        projectId,
        null,
        async (git) => {
          const status = await git.status();
          if (!(status.staged || []).length) {
            return { skipped: true };
          }
          const result = await git.commit(message);
          return {
            skipped: false,
            commit: result.commit,
            summary: result.summary,
            branch: result.branch,
          };
        },
        (dir) => isoGitAdapter.commit(dir, message)
      );

      if (outcome.skipped) {
        return { success: false, error: 'No staged changes to commit' };
      }

      return {
        success: true,
        commit: outcome.commit,
        summary: outcome.summary,
        branch: outcome.branch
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
      if (options.file) assertSafePath(options.file);
      const maxCount = clampLimit(options.limit);
      const entries = await this.runGitOperation(
        workspaceId,
        options.projectId || null,
        null,
        async (git) => {
          const log = await git.log({ maxCount, file: options.file });
          return log.all;
        },
        (dir) => isoGitAdapter.log(dir, { maxCount, file: options.file })
      );

      return {
        success: true,
        commits: entries.map(commit => ({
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
      const branches = await this.runGitOperation(
        workspaceId,
        projectId,
        null,
        (git) => git.branchLocal(),
        (dir) => isoGitAdapter.branches(dir)
      );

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
      await this.runGitOperation(
        workspaceId,
        projectId,
        null,
        (git) => git.checkoutLocalBranch(branchName),
        (dir) => isoGitAdapter.createBranch(dir, branchName)
      );

      return { success: true, branch: branchName };
    } catch (error) {
      console.error('Git create branch error:', error);
      return { success: false, error: error.message };
    }
  }

  async createAgentWorktree(workspaceId, branchName, baseBranch, projectId, executionId) {
    try {
      assertValidWorkspaceId(workspaceId);
      const worktreeKey = this.repositoryKey(workspaceId, projectId, executionId);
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

        const branchInfo = await this.branches(workspaceId, projectId);
        if (!branchInfo.success) throw new Error(branchInfo.error || 'Could not list branches');
        if (branchInfo.branches.includes(branchName)) throw new Error(`Branch ${branchName} already exists`);

        await this.runGitOperation(
          workspaceId,
          projectId,
          null,
          async (git) => {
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
          },
          async (repoDir) => {
            if (await isoGitAdapter.worktreeMatchesBranch(worktreePath, branchName)) {
              throw new Error(`Agent worktree is already registered: ${worktreePath}`);
            }
            await isoGitAdapter.setupIsolatedWorktree(
              repoDir,
              worktreePath,
              branchName,
              baseBranch,
              { createBranchFromBase: true }
            );
            this.repositories.set(worktreeKey, isoGitAdapter.createRepoHandle(worktreePath));
            this.workspacePaths.set(worktreeKey, worktreePath);
          }
        );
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

        // The cached handle for this execution may point at a deleted path.
        this.repositories.delete(worktreeKey);
        this.workspacePaths.delete(worktreeKey);

        const branchInfo = await this.runGitOperation(
          workspaceId,
          projectId,
          null,
          async (git) => {
            await git.raw(['worktree', 'prune']).catch(() => {});
            return git.branchLocal();
          },
          (repoDir) => isoGitAdapter.branches(repoDir)
        );

        let branchCreated = false;
        if (!branchInfo.all.includes(branchName)) {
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

        return await this.runGitOperation(
          workspaceId,
          projectId,
          null,
          async (git) => {
            const binary = resolveNativeGitBinary();
            const worktrees = await git.raw(['worktree', 'list', '--porcelain']);
            const registered = worktrees.split('\n').some((line) => line === `worktree ${worktreePath}`);

            if (registered && !branchCreated) {
              try {
                const existing = simpleGit(worktreePath, binary ? { binary } : undefined);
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

            const recreated = simpleGit(worktreePath, binary ? { binary } : undefined);
            this.repositories.set(worktreeKey, recreated);
            this.workspacePaths.set(worktreeKey, worktreePath);
            return { success: true, branch: branchName, worktreePath, recreated: true, branchCreated };
          },
          async (repoDir) => {
            if (!branchCreated && (await isoGitAdapter.worktreeMatchesBranch(worktreePath, branchName))) {
              this.repositories.set(worktreeKey, isoGitAdapter.createRepoHandle(worktreePath));
              this.workspacePaths.set(worktreeKey, worktreePath);
              return { success: true, branch: branchName, worktreePath, recreated: false, branchCreated };
            }

            await isoGitAdapter.setupIsolatedWorktree(
              repoDir,
              worktreePath,
              branchName,
              baseBranch || 'main',
              { createBranchFromBase: branchCreated }
            );
            this.repositories.set(worktreeKey, isoGitAdapter.createRepoHandle(worktreePath));
            this.workspacePaths.set(worktreeKey, worktreePath);
            return { success: true, branch: branchName, worktreePath, recreated: true, branchCreated };
          }
        );
      });
    } catch (error) {
      console.error('Git ensure agent worktree error:', error);
      return { success: false, error: error.message };
    }
  }

  async removeAgentWorktree(workspaceId, projectId, executionId, { branchName = null, deleteBranch = false } = {}) {
    try {
      assertValidWorkspaceId(workspaceId);
      const worktreeKey = this.repositoryKey(workspaceId, projectId, executionId);
      const worktreePath = this.agentWorktreePath(workspaceId, projectId, executionId);
      return await this.withRepositoryLock(workspaceId, projectId, async () => {
        const result = await this.runGitOperation(
          workspaceId,
          projectId,
          null,
          async (git) => {
            const worktrees = await git.raw(['worktree', 'list', '--porcelain']);
            const registered = worktrees.split('\n').some((line) => line === `worktree ${worktreePath}`);
            if (registered) await git.raw(['worktree', 'remove', '--force', worktreePath]);
            if (deleteBranch && branchName) {
              assertSafeBranch(branchName, 'branchName');
              const branches = await git.branchLocal();
              if (branches.all.includes(branchName)) await git.deleteLocalBranch(branchName, true);
            }
            return { success: true, removed: registered };
          },
          async (repoDir) => {
            const existed = await fs.access(worktreePath).then(() => true).catch(() => false);
            await fs.rm(worktreePath, { recursive: true, force: true });
            if (deleteBranch && branchName) {
              assertSafeBranch(branchName, 'branchName');
              const branches = await isoGitAdapter.branches(repoDir);
              if (branches.all.includes(branchName)) {
                await isoGitAdapter.deleteBranch(repoDir, branchName, 'main').catch(() => {});
              }
            }
            return { success: true, removed: existed };
          }
        );
        this.repositories.delete(worktreeKey);
        this.workspacePaths.delete(worktreeKey);
        return result;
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
      await this.runGitOperation(
        workspaceId,
        projectId,
        null,
        (git) => git.checkout(branchName),
        (dir) => isoGitAdapter.checkout(dir, branchName)
      );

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
      const result = await this.runGitOperation(
        workspaceId,
        projectId,
        null,
        (git) => git.merge([branchName]),
        (dir) => isoGitAdapter.merge(dir, branchName)
      );

      return {
        success: true,
        result: result
      };
    } catch (error) {
      try {
        const git = await this.getGit(workspaceId, projectId);
        if (!git.isIsoGit) {
          const status = await git.status();
          if ((status.conflicted || []).length) await git.raw(['merge', '--abort']);
        }
      } catch (abortError) {
        error.message = `${error.message}; merge cleanup failed: ${abortError.message}`;
      }
      console.error('Git merge error:', error);
      return { success: false, error: error.message };
    }
  }

  async deleteBranch(workspaceId, branchName, baseBranch = 'main', projectId = null) {
    try {
      await this.runGitOperation(
        workspaceId,
        projectId,
        null,
        async (git) => {
          const branches = await git.branchLocal();
          if (branches.current === branchName) await git.checkout(baseBranch);
          await git.deleteLocalBranch(branchName, true);
        },
        (dir) => isoGitAdapter.deleteBranch(dir, branchName, baseBranch)
      );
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
      const workspacePath = this.resolveWorkspaceDir(workspaceId, projectId, executionId);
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
      const outcome = await this.runGitOperation(
        workspaceId,
        projectId,
        executionId,
        async (git) => {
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
        },
        async (dir) => {
          const before = await isoGitAdapter.getRepoStatus(dir);
          if (branch && before.current !== branch) {
            throw new Error(`Agent worktree is on ${before.current || 'no branch'}, expected ${branch}`);
          }
          await isoGitAdapter.add(dir, ['-A']);
          const commitResult = await isoGitAdapter.commit(dir, message);
          if (commitResult.skipped) {
            return { success: false, reason: 'nothing to commit', branch: branch || before.current };
          }
          if (executionId) {
            const repoDir = this.resolveWorkspaceDir(workspaceId, projectId, null);
            await isoGitAdapter.syncBranchCommitToRepo(
              dir,
              repoDir,
              branch || commitResult.branch,
              commitResult.commit
            );
          }
          return { success: true, commit: commitResult.commit, branch: commitResult.branch };
        }
      );
      return outcome;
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
      const diffText = await this.runGitOperation(
        workspaceId,
        null,
        null,
        (git) => git.diff([`${baseBranch}...${branch}`]),
        (dir) => isoGitAdapter.branchDiff(dir, baseBranch, branch)
      );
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
      await this.runGitOperation(
        workspaceId,
        projectId,
        null,
        async (git) => {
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
        },
        async (dir) => {
          const branches = await isoGitAdapter.branches(dir);
          if (!branches.all.length) {
            await isoGitAdapter.checkout(dir, baseBranch, { forceCreate: true }).catch(() => {});
          } else if (!branches.all.includes(baseBranch)) {
            await isoGitAdapter.createBranch(dir, baseBranch).catch(() => {});
          } else if (branches.current !== baseBranch) {
            await isoGitAdapter.checkout(dir, baseBranch);
          }

          await this.hydrateFromVFS(workspaceId, projectId).catch(() => {});
          await isoGitAdapter.add(dir, ['-A']);
          await isoGitAdapter.commit(dir, message, { allowEmpty: true });
        }
      );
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
      const result = await this.runGitOperation(
        workspaceId,
        null,
        null,
        (git) => (branch ? git.pull(remote, branch) : git.pull()),
        (dir) => isoGitAdapter.pull(dir, remote, branch)
      );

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
      const result = await this.runGitOperation(
        workspaceId,
        null,
        null,
        (git) => (branch ? git.push(remote, branch) : git.push()),
        (dir) => isoGitAdapter.push(dir, remote, branch)
      );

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
      await this.runGitOperation(
        workspaceId,
        null,
        null,
        (git) => git.addRemote(name, url),
        (dir) => isoGitAdapter.addRemote(dir, name, url)
      );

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
      const remotes = await this.runGitOperation(
        workspaceId,
        null,
        null,
        async (git) => {
          const list = await git.getRemotes(true);
          return list.map(r => ({
            name: r.name,
            fetch: r.refs.fetch,
            push: r.refs.push
          }));
        },
        (dir) => isoGitAdapter.remotes(dir)
      );

      return {
        success: true,
        remotes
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

      const nativeBinary = resolveNativeGitBinary();
      let clonedWithNative = false;
      if (nativeBinary) {
        try {
          const git = simpleGit(undefined, { binary: nativeBinary });
          const cloneArgs = [];
          const d = parseInt(options.depth, 10);
          if (Number.isFinite(d) && d >= 1 && d <= 100) cloneArgs.push('--depth', String(d));
          if (options.branch !== undefined && options.branch !== null) {
            assertSafeBranch(options.branch);
            cloneArgs.push('--branch', options.branch);
          }
          if (options.singleBranch) cloneArgs.push('--single-branch');
          await git.clone(repoUrl, workspacePath, cloneArgs);

          this.repositories.set(workspaceId, simpleGit(workspacePath, { binary: nativeBinary }));
          clonedWithNative = true;
        } catch (error) {
          if (!isGitMissingError(error)) throw error;
          cachedGitBinary = null;
        }
      }

      if (!clonedWithNative) {
        if (options.branch !== undefined && options.branch !== null) {
          assertSafeBranch(options.branch);
        }
        await isoGitAdapter.clone(repoUrl, workspacePath, options);
        this.repositories.set(workspaceId, isoGitAdapter.createRepoHandle(workspacePath));
      }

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
      const content = await this.runGitOperation(
        workspaceId,
        null,
        null,
        (git) => git.show([`${commitHash}:${filePath}`]),
        (dir) => isoGitAdapter.show(dir, commitHash, filePath)
      );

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
      const result = await this.runGitOperation(
        workspaceId,
        null,
        null,
        (git) => (message ? git.stash(['save', message]) : git.stash()),
        () => {
          throw new Error('Git stash is unavailable without native git binary');
        }
      );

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
      const result = await this.runGitOperation(
        workspaceId,
        null,
        null,
        (git) => git.stash(['pop']),
        () => {
          throw new Error('Git stash pop is unavailable without native git binary');
        }
      );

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
