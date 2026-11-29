/**
 * Pure-JavaScript Git backend powered by isomorphic-git.
 *
 * Used automatically when the host runtime lacks a native `git` binary
 * (e.g., stripped Linux/Render containers that fail with `spawn git ENOENT`).
 */

const nodeFs = require('fs');
const fsp = nodeFs.promises;
const path = require('path');
const isoGit = require('isomorphic-git');
const http = require('isomorphic-git/http/node');
const { createTwoFilesPatch } = require('diff');

const DEFAULT_AUTHOR_NAME = 'CODEX User';
const DEFAULT_AUTHOR_EMAIL = 'user@codex.dev';

async function exists(targetPath) {
  try {
    await fsp.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function getAuthor(dir) {
  const name = await isoGit.getConfig({ fs: nodeFs, dir, path: 'user.name' }).catch(() => null);
  const email = await isoGit.getConfig({ fs: nodeFs, dir, path: 'user.email' }).catch(() => null);
  return {
    name: name || DEFAULT_AUTHOR_NAME,
    email: email || DEFAULT_AUTHOR_EMAIL,
  };
}

async function currentBranchOrHead(dir) {
  const current = await isoGit.currentBranch({ fs: nodeFs, dir, fullname: false }).catch(() => null);
  if (current) return current;
  try {
    const head = (await fsp.readFile(path.join(dir, '.git', 'HEAD'), 'utf8')).trim();
    const match = head.match(/^ref:\s+refs\/heads\/(.+)$/);
    return match ? match[1] : '';
  } catch {
    return '';
  }
}

async function isInitializedRepo(dir) {
  return exists(path.join(dir, '.git', 'HEAD'));
}

async function assertInitializedRepo(dir) {
  if (!(await isInitializedRepo(dir))) {
    throw new Error('not a git repository (or any of the parent directories): .git');
  }
}

async function init(dir, options = {}) {
  await fsp.mkdir(dir, { recursive: true });
  if (!(await isInitializedRepo(dir))) {
    await isoGit.init({ fs: nodeFs, dir, defaultBranch: 'main' });
  }
  await isoGit.setConfig({
    fs: nodeFs,
    dir,
    path: 'user.name',
    value: options.userName || DEFAULT_AUTHOR_NAME,
  });
  await isoGit.setConfig({
    fs: nodeFs,
    dir,
    path: 'user.email',
    value: options.userEmail || DEFAULT_AUTHOR_EMAIL,
  });
}

async function getRepoStatus(dir) {
  await assertInitializedRepo(dir);
  const current = await currentBranchOrHead(dir);
  const matrix = await isoGit.statusMatrix({ fs: nodeFs, dir });

  const modified = [];
  const created = [];
  const deleted = [];
  const staged = [];
  const notAdded = [];
  let clean = true;

  for (const [filepath, head, workdir, stage] of matrix) {
    if (head === workdir && workdir === stage) continue;
    clean = false;

    if (head === 0 && workdir === 2 && stage === 0) {
      notAdded.push(filepath);
      created.push(filepath);
      continue;
    }

    if (head === 0 && (stage === 2 || stage === 3)) {
      created.push(filepath);
      staged.push(filepath);
      if (stage === 3) modified.push(filepath);
      continue;
    }

    if (head === 1 && workdir === 0) {
      deleted.push(filepath);
      if (stage === 0) staged.push(filepath);
      continue;
    }

    if (head === 1 && workdir === 2) {
      modified.push(filepath);
      if (stage === 2 || stage === 3) staged.push(filepath);
      continue;
    }

    if (head !== stage) {
      staged.push(filepath);
    }
  }

  return {
    current,
    ahead: 0,
    behind: 0,
    modified,
    created,
    deleted,
    renamed: [],
    staged,
    conflicted: [],
    not_added: notAdded,
    isClean: () => clean,
  };
}

async function collectFilesUnder(dir, relPrefix) {
  const cleanRel = String(relPrefix || '').replace(/^\/+/, '');
  const full = path.join(dir, cleanRel);
  const stat = await fsp.lstat(full).catch(() => null);
  if (!stat) return { exists: false, files: [] };
  if (!stat.isDirectory()) return { exists: true, files: [cleanRel] };

  const collected = [];
  const walk = async (curDir, curRel) => {
    const entries = await fsp.readdir(curDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === '.git') continue;
      const nextRel = curRel ? `${curRel}/${entry.name}` : entry.name;
      const nextFull = path.join(curDir, entry.name);
      if (entry.isDirectory()) await walk(nextFull, nextRel);
      else collected.push(nextRel);
    }
  };
  await walk(full, cleanRel);
  return { exists: true, files: collected };
}

async function add(dir, rawFiles) {
  await assertInitializedRepo(dir);
  const args = Array.isArray(rawFiles) ? rawFiles : [rawFiles];
  const stageAll = args.includes('-A') || args.includes('--all') || args.includes('.');
  const matrix = await isoGit.statusMatrix({ fs: nodeFs, dir });

  if (stageAll) {
    for (const [filepath, head, workdir, stage] of matrix) {
      if (workdir === 0) {
        if (head !== 0 || stage !== 0) {
          await isoGit.remove({ fs: nodeFs, dir, filepath });
        }
      } else if (workdir !== stage || workdir !== head) {
        await isoGit.add({ fs: nodeFs, dir, filepath });
      }
    }
    return;
  }

  const targets = args.filter((item) => item && item !== '--');
  const matrixByPath = new Map(matrix.map((row) => [row[0], row]));

  for (const target of targets) {
    const cleanRel = String(target).replace(/^\/+/, '');
    const info = await collectFilesUnder(dir, cleanRel);
    if (info.exists) {
      for (const file of info.files) {
        await isoGit.add({ fs: nodeFs, dir, filepath: file });
      }
      // Also stage deletions for files under a directory prefix
      for (const [filepath, , workdir] of matrix) {
        if (workdir === 0 && (filepath === cleanRel || filepath.startsWith(`${cleanRel}/`))) {
          await isoGit.remove({ fs: nodeFs, dir, filepath });
        }
      }
    } else if (matrixByPath.has(cleanRel)) {
      await isoGit.remove({ fs: nodeFs, dir, filepath: cleanRel });
    } else {
      throw new Error(`pathspec '${target}' did not match any files`);
    }
  }
}

async function reset(dir, files) {
  await assertInitializedRepo(dir);
  const targets = (Array.isArray(files) ? files : [files])
    .filter((f) => f && f !== '--')
    .map((f) => String(f).replace(/^\/+/, ''));

  for (const filepath of targets) {
    await isoGit.resetIndex({ fs: nodeFs, dir, filepath });
  }
}

async function commit(dir, message, { allowEmpty = false } = {}) {
  await assertInitializedRepo(dir);
  const status = await getRepoStatus(dir);
  if (!allowEmpty && !(status.staged || []).length) {
    return { skipped: true, reason: 'nothing to commit', branch: status.current };
  }

  const author = await getAuthor(dir);
  const oid = await isoGit.commit({
    fs: nodeFs,
    dir,
    message,
    author,
  });

  return {
    skipped: false,
    commit: oid,
    branch: status.current,
    summary: {
      changes: (status.staged || []).length,
      insertions: 0,
      deletions: 0,
    },
  };
}

async function log(dir, { maxCount = 50, file = null } = {}) {
  await assertInitializedRepo(dir);
  const hasHead = await isoGit.resolveRef({ fs: nodeFs, dir, ref: 'HEAD' }).then(() => true).catch(() => false);
  if (!hasHead) return [];

  const cleanFile = file ? String(file).replace(/^\/+/, '') : undefined;
  const entries = await isoGit.log({
    fs: nodeFs,
    dir,
    depth: maxCount,
    filepath: cleanFile,
  });

  return entries.map((entry) => ({
    hash: entry.oid,
    date: new Date((entry.commit.committer?.timestamp || 0) * 1000).toISOString(),
    message: String(entry.commit.message || '').replace(/\n+$/, ''),
    author_name: entry.commit.author?.name || '',
    author_email: entry.commit.author?.email || '',
  }));
}

async function branches(dir) {
  await assertInitializedRepo(dir);
  const all = await isoGit.listBranches({ fs: nodeFs, dir });
  const current = await currentBranchOrHead(dir);
  const details = {};
  for (const name of all) {
    details[name] = { current: name === current, name };
  }
  return { current, all, branches: details };
}

async function setUnbornHead(dir, branchName) {
  await fsp.writeFile(path.join(dir, '.git', 'HEAD'), `ref: refs/heads/${branchName}\n`, 'utf8');
}

async function createBranch(dir, branchName) {
  await assertInitializedRepo(dir);
  const hasHead = await isoGit.resolveRef({ fs: nodeFs, dir, ref: 'HEAD' }).then(() => true).catch(() => false);
  if (!hasHead) {
    await setUnbornHead(dir, branchName);
    return;
  }
  await isoGit.branch({ fs: nodeFs, dir, ref: branchName, checkout: true });
}

async function checkout(dir, branchName, { forceCreate = false } = {}) {
  await assertInitializedRepo(dir);
  const hasHead = await isoGit.resolveRef({ fs: nodeFs, dir, ref: 'HEAD' }).then(() => true).catch(() => false);
  if (!hasHead) {
    if (forceCreate) {
      await setUnbornHead(dir, branchName);
      return;
    }
    throw new Error(`pathspec '${branchName}' did not match any file(s) known to git`);
  }

  if (forceCreate) {
    const existing = await isoGit.listBranches({ fs: nodeFs, dir });
    if (!existing.includes(branchName)) {
      await isoGit.branch({ fs: nodeFs, dir, ref: branchName, checkout: true });
      return;
    }
  }

  await isoGit.checkout({ fs: nodeFs, dir, ref: branchName, force: true });
}

async function merge(dir, branchName) {
  await assertInitializedRepo(dir);
  const ours = await currentBranchOrHead(dir);
  if (!ours) throw new Error('Cannot merge into detached HEAD');
  const author = await getAuthor(dir);
  const result = await isoGit.merge({
    fs: nodeFs,
    dir,
    ours,
    theirs: branchName,
    author,
    abortOnConflict: true,
  });
  await isoGit.checkout({ fs: nodeFs, dir, ref: ours, force: true });
  return result;
}

async function deleteBranch(dir, branchName, baseBranch = 'main') {
  await assertInitializedRepo(dir);
  const current = await currentBranchOrHead(dir);
  if (current === branchName) {
    await isoGit.checkout({ fs: nodeFs, dir, ref: baseBranch, force: true });
  }
  await isoGit.deleteBranch({ fs: nodeFs, dir, ref: branchName });
}

async function readWalkerContent(dir, entry) {
  if (!entry) return null;
  const type = await entry.type();
  if (type !== 'blob') return null;
  const bytes = await entry.content();
  if (bytes) return Buffer.from(bytes).toString('utf8');
  const oid = await entry.oid().catch(() => null);
  if (!oid) return '';
  const { blob } = await isoGit.readBlob({ fs: nodeFs, dir, oid });
  return Buffer.from(blob).toString('utf8');
}

function buildFilePatch(filepath, oldText, newText) {
  const before = oldText == null ? '' : oldText;
  const after = newText == null ? '' : newText;
  if (before === after) return '';
  const patch = createTwoFilesPatch(`a/${filepath}`, `b/${filepath}`, before, after, '', '', { context: 3 });
  return `diff --git a/${filepath} b/${filepath}\n${patch}`;
}

async function diffTrees(dir, treeA, treeB, file = null) {
  const cleanFile = file ? String(file).replace(/^\/+/, '') : null;
  const chunks = [];
  await isoGit.walk({
    fs: nodeFs,
    dir,
    trees: [treeA, treeB],
    map: async (filepath, [aEntry, bEntry]) => {
      if (filepath === '.git' || filepath.startsWith('.git/')) return null;
      if (filepath === '.') return undefined;
      if (cleanFile && filepath !== cleanFile) {
        return cleanFile.startsWith(`${filepath}/`) ? undefined : null;
      }
      const aType = aEntry ? await aEntry.type() : null;
      const bType = bEntry ? await bEntry.type() : null;
      if (aType === 'tree' || bType === 'tree') return undefined;
      const aOid = aEntry ? await aEntry.oid().catch(() => null) : null;
      const bOid = bEntry ? await bEntry.oid().catch(() => null) : null;
      if (aOid && bOid && aOid === bOid) return null;
      const aText = await readWalkerContent(dir, aEntry);
      const bText = await readWalkerContent(dir, bEntry);
      const patch = buildFilePatch(filepath, aText, bText);
      if (patch) chunks.push(patch);
      return null;
    },
  });
  return chunks.join('\n');
}

async function diffWorkingTree(dir, file = null) {
  await assertInitializedRepo(dir);
  const hasHead = await isoGit.resolveRef({ fs: nodeFs, dir, ref: 'HEAD' }).then(() => true).catch(() => false);
  const parts = [];
  if (hasHead) {
    const staged = await diffTrees(dir, isoGit.TREE({ ref: 'HEAD' }), isoGit.STAGE(), file);
    if (staged) parts.push(staged);
  }
  const unstaged = await diffTrees(dir, isoGit.STAGE(), isoGit.WORKDIR(), file);
  if (unstaged) parts.push(unstaged);
  return parts.join('\n');
}

async function branchDiff(dir, baseBranch, branch) {
  await assertInitializedRepo(dir);
  return diffTrees(dir, isoGit.TREE({ ref: baseBranch }), isoGit.TREE({ ref: branch }), null);
}

async function show(dir, commitHash, filePath) {
  await assertInitializedRepo(dir);
  const cleanFile = String(filePath).replace(/^\/+/, '');
  const oid = await isoGit.resolveRef({ fs: nodeFs, dir, ref: commitHash }).catch(() => commitHash);
  const { blob } = await isoGit.readBlob({
    fs: nodeFs,
    dir,
    oid,
    filepath: cleanFile,
  });
  return Buffer.from(blob).toString('utf8');
}

async function syncGitObjects(srcObjectsDir, destObjectsDir) {
  if (!(await exists(srcObjectsDir))) return;
  await fsp.mkdir(destObjectsDir, { recursive: true });
  const entries = await fsp.readdir(srcObjectsDir, { withFileTypes: true });
  for (const entry of entries) {
    const src = path.join(srcObjectsDir, entry.name);
    const dest = path.join(destObjectsDir, entry.name);
    if (entry.isDirectory()) {
      await syncGitObjects(src, dest);
    } else {
      await fsp.copyFile(src, dest, nodeFs.constants.COPYFILE_EXCL).catch((err) => {
        if (err && err.code !== 'EEXIST') throw err;
      });
    }
  }
}

async function syncBranchCommitToRepo(worktreePath, repoPath, branchName, commitOid) {
  await syncGitObjects(
    path.join(worktreePath, '.git', 'objects'),
    path.join(repoPath, '.git', 'objects')
  );
  await isoGit.writeRef({
    fs: nodeFs,
    dir: repoPath,
    ref: `refs/heads/${branchName}`,
    value: commitOid,
    force: true,
  });
}

async function setupIsolatedWorktree(repoPath, worktreePath, branchName, baseBranch, { createBranchFromBase = true } = {}) {
  if (createBranchFromBase) {
    await isoGit.branch({
      fs: nodeFs,
      dir: repoPath,
      ref: branchName,
      object: baseBranch,
      checkout: false,
    });
  }
  await fsp.rm(worktreePath, { recursive: true, force: true });
  await fsp.mkdir(path.dirname(worktreePath), { recursive: true });
  await fsp.cp(repoPath, worktreePath, { recursive: true });
  await isoGit.checkout({ fs: nodeFs, dir: worktreePath, ref: branchName, force: true });
}

async function worktreeMatchesBranch(worktreePath, branchName) {
  if (!(await isInitializedRepo(worktreePath))) return false;
  const current = await currentBranchOrHead(worktreePath);
  return current === branchName;
}

async function clone(repoUrl, workspacePath, options = {}) {
  await fsp.mkdir(workspacePath, { recursive: true });
  const cloneParams = {
    fs: nodeFs,
    http,
    dir: workspacePath,
    url: repoUrl,
  };
  const depth = parseInt(options.depth, 10);
  if (Number.isFinite(depth) && depth >= 1 && depth <= 100) cloneParams.depth = depth;
  if (options.branch !== undefined && options.branch !== null) cloneParams.ref = options.branch;
  if (options.singleBranch) cloneParams.singleBranch = true;
  await isoGit.clone(cloneParams);
}

async function pull(dir, remote = 'origin', branch = null) {
  await assertInitializedRepo(dir);
  const author = await getAuthor(dir);
  await isoGit.pull({
    fs: nodeFs,
    http,
    dir,
    remote,
    ref: branch || undefined,
    singleBranch: true,
    author,
  });
  return { remote, branch: branch || (await currentBranchOrHead(dir)) };
}

async function push(dir, remote = 'origin', branch = null) {
  await assertInitializedRepo(dir);
  return isoGit.push({
    fs: nodeFs,
    http,
    dir,
    remote,
    ref: branch || undefined,
  });
}

async function addRemote(dir, name, url) {
  await assertInitializedRepo(dir);
  await isoGit.addRemote({ fs: nodeFs, dir, remote: name, url });
}

async function remotes(dir) {
  await assertInitializedRepo(dir);
  const list = await isoGit.listRemotes({ fs: nodeFs, dir });
  return list.map((entry) => ({
    name: entry.remote,
    fetch: entry.url,
    push: entry.url,
  }));
}

function createRepoHandle(dir) {
  return {
    isIsoGit: true,
    dir,
    status: () => getRepoStatus(dir),
  };
}

module.exports = {
  init,
  getRepoStatus,
  add,
  reset,
  commit,
  log,
  branches,
  createBranch,
  checkout,
  merge,
  deleteBranch,
  diffWorkingTree,
  branchDiff,
  show,
  syncBranchCommitToRepo,
  setupIsolatedWorktree,
  worktreeMatchesBranch,
  clone,
  pull,
  push,
  addRemote,
  remotes,
  createRepoHandle,
  isInitializedRepo,
};
