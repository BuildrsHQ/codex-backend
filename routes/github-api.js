const { sendInternalError } = require('../utils/httpErrors');
const express = require('express');
const router = express.Router();
const axios = require('axios');
const Integration = require('../models/Integration');
const jwt = require('jsonwebtoken');
const { authenticateToken } = require('../middleware/auth');
const { createStateToken, verifyStateToken } = require('../utils/oauthState');
const { getGitHubIntegration, githubAPI } = require('../utils/githubApiClient');
const { enrichBranches, enrichPullRequests, getRepoMeta } = require('../utils/githubOverview');

// ===== REPOSITORIES =====

/**
 * @swagger
 * /api/github/repos:
 *   get:
 *     summary: Get all GitHub repositories
 *     tags:
 *       - GitHub API
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: sort
 *         in: query
 *         schema:
 *           type: string
 *           default: updated
 *       - name: per_page
 *         in: query
 *         schema:
 *           type: integer
 *           default: 30
 *       - name: page
 *         in: query
 *         schema:
 *           type: integer
 *           default: 1
 *       - name: type
 *         in: query
 *         schema:
 *           type: string
 *           default: all
 *     responses:
 *       200:
 *         description: List of repositories
 *       401:
 *         description: Unauthorized
 */
router.get('/repos', authenticateToken, async (req, res) => {
    try {
        const integration = await getGitHubIntegration(req.userId);
        const { sort = 'updated', per_page = 30, page = 1, type = 'all' } = req.query;
        
        const repos = await githubAPI(integration.accessToken, `/user/repos?sort=${sort}&per_page=${per_page}&page=${page}&type=${type}`);
        
        res.json({
            success: true,
            repositories: repos.map(repo => ({
                id: repo.id,
                name: repo.name,
                fullName: repo.full_name,
                owner: repo.owner.login,
                description: repo.description,
                private: repo.private,
                url: repo.html_url,
                cloneUrl: repo.clone_url,
                stars: repo.stargazers_count,
                forks: repo.forks_count,
                watchers: repo.watchers_count,
                language: repo.language,
                defaultBranch: repo.default_branch,
                createdAt: repo.created_at,
                updatedAt: repo.updated_at,
                size: repo.size,
                openIssues: repo.open_issues_count
            }))
        });
    } catch (error) {
        if (error.message === 'GitHub not connected') {
            return res.json({ success: true, repositories: [], connected: false });
        }
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/github/repos/{owner}/{repo}:
 *   get:
 *     summary: Get single GitHub repository
 *     tags:
 *       - GitHub API
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: owner
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *       - name: repo
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Repository details
 *       401:
 *         description: Unauthorized
 */
router.get('/repos/:owner/:repo', authenticateToken, async (req, res) => {
    try {
        const integration = await getGitHubIntegration(req.userId);
        const { owner, repo } = req.params;
        
        const repository = await githubAPI(integration.accessToken, `/repos/${owner}/${repo}`);
        
        res.json({
            success: true,
            repository: {
                id: repository.id,
                name: repository.name,
                fullName: repository.full_name,
                owner: repository.owner.login,
                description: repository.description,
                private: repository.private,
                url: repository.html_url,
                stars: repository.stargazers_count,
                forks: repository.forks_count,
                language: repository.language,
                defaultBranch: repository.default_branch,
                topics: repository.topics,
                license: repository.license?.name
            }
        });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/github/repos/{owner}/{repo}/languages:
 *   get:
 *     summary: Get languages GitHub detects for a repository
 *     tags:
 *       - GitHub API
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Languages sorted by bytes of code
 *       401:
 *         description: Unauthorized
 */
router.get('/repos/:owner/:repo/languages', authenticateToken, async (req, res) => {
    try {
        const integration = await getGitHubIntegration(req.userId);
        if (!integration?.accessToken) {
            return res.json({ success: true, connected: false, languages: [] });
        }
        const { owner, repo } = req.params;
        const languages = await githubAPI(integration.accessToken, `/repos/${owner}/${repo}/languages`);
        const names = Object.entries(languages || {})
            .sort((a, b) => (b[1] || 0) - (a[1] || 0))
            .map(([name]) => name);
        return res.json({ success: true, connected: true, languages: names });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/github/repos:
 *   post:
 *     summary: Create GitHub repository
 *     tags:
 *       - GitHub API
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name:
 *                 type: string
 *               description:
 *                 type: string
 *               private:
 *                 type: boolean
 *                 default: false
 *               autoInit:
 *                 type: boolean
 *                 default: true
 *     responses:
 *       200:
 *         description: Repository created successfully
 *       401:
 *         description: Unauthorized
 */
router.post('/repos', authenticateToken, async (req, res) => {
    try {
        const integration = await getGitHubIntegration(req.userId);
        const { name, description, private: isPrivate = false, autoInit = true } = req.body;
        
        const repo = await githubAPI(integration.accessToken, '/user/repos', 'POST', {
            name,
            description,
            private: isPrivate,
            auto_init: autoInit
        });
        
        res.json({
            success: true,
            message: 'Repository created successfully',
            repository: {
                id: repo.id,
                name: repo.name,
                fullName: repo.full_name,
                full_name: repo.full_name,
                owner: repo.owner?.login || repo.owner,
                ownerName: repo.owner?.login || repo.owner,
                description: repo.description,
                private: repo.private,
                url: repo.html_url,
                html_url: repo.html_url,
                cloneUrl: repo.clone_url,
                clone_url: repo.clone_url,
                defaultBranch: repo.default_branch,
                default_branch: repo.default_branch,
                createdAt: repo.created_at,
                updatedAt: repo.updated_at
            }
        });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

// ===== BRANCHES =====

/**
 * @swagger
 * /api/github/repos/{owner}/{repo}/branches:
 *   get:
 *     summary: Get GitHub repository branches
 *     tags:
 *       - GitHub API
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: owner
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *       - name: repo
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: List of branches
 *       401:
 *         description: Unauthorized
 */
router.get('/repos/:owner/:repo/branches', authenticateToken, async (req, res) => {
    try {
        const integration = await getGitHubIntegration(req.userId);
        const { owner, repo } = req.params;
        const includeSummary = req.query.summary === '1' || req.query.summary === 'true';
        const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 40, 1), 100);

        const branches = await githubAPI(integration.accessToken, `/repos/${owner}/${repo}/branches?per_page=100`);

        if (!includeSummary) {
            return res.json({
                success: true,
                branches: branches.map(branch => ({
                    name: branch.name,
                    protected: branch.protected,
                    commit: {
                        sha: branch.commit.sha,
                        url: branch.commit.url
                    }
                }))
            });
        }

        let defaultBranch = req.query.defaultBranch || '';
        if (!defaultBranch) {
            try {
                const meta = await getRepoMeta(integration.accessToken, owner, repo);
                defaultBranch = meta.default_branch || '';
            } catch (error) {
                defaultBranch = '';
            }
        }
        if (!defaultBranch) {
            defaultBranch = branches.some(branch => branch.name === 'main') ? 'main' : 'master';
        }

        const enriched = await enrichBranches(integration.accessToken, owner, repo, branches, {
            defaultBranch,
            limit,
        });

        return res.json({
            success: true,
            defaultBranch,
            totalBranches: branches.length,
            branches: enriched,
        });
    } catch (error) {
        if (error.code === 'GITHUB_NOT_CONNECTED' || error.message === 'GitHub not connected') {
            return res.json({ success: true, connected: false, branches: [] });
        }
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/github/repos/{owner}/{repo}/branches:
 *   post:
 *     summary: Create GitHub branch
 *     tags:
 *       - GitHub API
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: owner
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *       - name: repo
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               branchName:
 *                 type: string
 *               fromBranch:
 *                 type: string
 *                 default: main
 *     responses:
 *       200:
 *         description: Branch created successfully
 *       401:
 *         description: Unauthorized
 */
router.post('/repos/:owner/:repo/branches', authenticateToken, async (req, res) => {
    try {
        const integration = await getGitHubIntegration(req.userId);
        const { owner, repo } = req.params;
        const { branchName, fromBranch = 'main' } = req.body;
        
        // Get the SHA of the source branch
        const sourceBranch = await githubAPI(integration.accessToken, `/repos/${owner}/${repo}/git/ref/heads/${fromBranch}`);
        const sha = sourceBranch.object.sha;
        
        // Create new branch
        const newBranch = await githubAPI(integration.accessToken, `/repos/${owner}/${repo}/git/refs`, 'POST', {
            ref: `refs/heads/${branchName}`,
            sha
        });
        
        res.json({
            success: true,
            message: 'Branch created successfully',
            branch: {
                name: branchName,
                ref: newBranch.ref,
                sha: newBranch.object.sha
            }
        });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

// ===== FILES & CONTENT =====

/**
 * @swagger
 * /api/github/repos/{owner}/{repo}/contents/{path}:
 *   get:
 *     summary: Get GitHub repository contents
 *     tags:
 *       - GitHub API
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: owner
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *       - name: repo
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *       - name: path
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *       - name: ref
 *         in: query
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Repository contents
 *       401:
 *         description: Unauthorized
 */
router.get('/repos/:owner/:repo/contents/*', authenticateToken, async (req, res) => {
    try {
        const integration = await getGitHubIntegration(req.userId);
        const { owner, repo } = req.params;
        const path = req.params[0] || '';
        const { ref } = req.query;
        
        const endpoint = `/repos/${owner}/${repo}/contents/${path}${ref ? `?ref=${ref}` : ''}`;
        const contents = await githubAPI(integration.accessToken, endpoint);
        
        // If it's a file, decode content
        if (!Array.isArray(contents) && contents.type === 'file') {
            // Binary files must stay base64: decoding them to UTF-8 corrupts
            // images/media and breaks the editor preview.
            const isBinary = /\.(png|jpe?g|gif|webp|avif|bmp|ico|svg|pdf|zip|gz|mp4|webm|mov|mp3|wav|ogg|woff2?|ttf|otf|eot)$/i
                .test(contents.name || contents.path || '');
            const content = isBinary
                ? String(contents.content || '').replace(/\s+/g, '')
                : Buffer.from(contents.content || '', 'base64').toString('utf-8');
            res.json({
                success: true,
                type: 'file',
                file: {
                    name: contents.name,
                    path: contents.path,
                    sha: contents.sha,
                    size: contents.size,
                    content,
                    encoding: isBinary ? 'base64' : (contents.encoding || 'utf-8'),
                    url: contents.html_url
                }
            });
        } else {
            // It's a directory
            res.json({
                success: true,
                type: 'directory',
                contents: Array.isArray(contents) ? contents.map(item => ({
                    name: item.name,
                    path: item.path,
                    type: item.type,
                    size: item.size,
                    sha: item.sha,
                    url: item.html_url
                })) : []
            });
        }
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/github/repos/{owner}/{repo}/contents/{path}:
 *   put:
 *     summary: Update GitHub file
 *     tags:
 *       - GitHub API
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: owner
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *       - name: repo
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *       - name: path
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               content:
 *                 type: string
 *               message:
 *                 type: string
 *               sha:
 *                 type: string
 *               branch:
 *                 type: string
 *     responses:
 *       200:
 *         description: File updated successfully
 *       401:
 *         description: Unauthorized
 */
router.put('/repos/:owner/:repo/contents/*', authenticateToken, async (req, res) => {
    try {
        const integration = await getGitHubIntegration(req.userId);
        const { owner, repo } = req.params;
        const path = req.params[0];
        const { content, message, sha, branch } = req.body;
        
        // Encode content to base64
        const encodedContent = Buffer.from(content).toString('base64');
        
        const result = await githubAPI(integration.accessToken, `/repos/${owner}/${repo}/contents/${path}`, 'PUT', {
            message,
            content: encodedContent,
            sha,
            branch
        });
        
        res.json({
            success: true,
            message: 'File updated successfully',
            commit: {
                sha: result.commit.sha,
                url: result.commit.html_url
            }
        });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/github/repos/{owner}/{repo}/contents/{path}:
 *   post:
 *     summary: Create GitHub file
 *     tags:
 *       - GitHub API
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: owner
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *       - name: repo
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *       - name: path
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               content:
 *                 type: string
 *               message:
 *                 type: string
 *               branch:
 *                 type: string
 *     responses:
 *       200:
 *         description: File created successfully
 *       401:
 *         description: Unauthorized
 */
router.post('/repos/:owner/:repo/contents/*', authenticateToken, async (req, res) => {
    try {
        const integration = await getGitHubIntegration(req.userId);
        const { owner, repo } = req.params;
        const path = req.params[0];
        const { content, message, branch } = req.body;
        
        const encodedContent = Buffer.from(content).toString('base64');
        
        const result = await githubAPI(integration.accessToken, `/repos/${owner}/${repo}/contents/${path}`, 'PUT', {
            message,
            content: encodedContent,
            branch
        });
        
        res.json({
            success: true,
            message: 'File created successfully',
            file: {
                path: result.content.path,
                sha: result.content.sha,
                url: result.content.html_url
            }
        });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

// ===== COMMITS =====

/**
 * @swagger
 * /api/github/repos/{owner}/{repo}/commits:
 *   get:
 *     summary: Get GitHub repository commits
 *     tags:
 *       - GitHub API
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: owner
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *       - name: repo
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *       - name: sha
 *         in: query
 *         schema:
 *           type: string
 *       - name: per_page
 *         in: query
 *         schema:
 *           type: integer
 *           default: 30
 *       - name: page
 *         in: query
 *         schema:
 *           type: integer
 *           default: 1
 *     responses:
 *       200:
 *         description: List of commits
 *       401:
 *         description: Unauthorized
 */
router.get('/repos/:owner/:repo/commits', authenticateToken, async (req, res) => {
    try {
        const integration = await getGitHubIntegration(req.userId);
        const { owner, repo } = req.params;
        const { sha, per_page = 30, page = 1 } = req.query;
        
        const endpoint = `/repos/${owner}/${repo}/commits?per_page=${per_page}&page=${page}${sha ? `&sha=${sha}` : ''}`;
        const commits = await githubAPI(integration.accessToken, endpoint);
        
        res.json({
            success: true,
            commits: commits.map(commit => ({
                sha: commit.sha,
                message: commit.commit.message,
                author: {
                    name: commit.commit.author.name,
                    email: commit.commit.author.email,
                    date: commit.commit.author.date,
                    username: commit.author?.login
                },
                url: commit.html_url,
                stats: commit.stats
            }))
        });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

// ===== ISSUES =====

/**
 * @swagger
 * /api/github/repos/{owner}/{repo}/issues:
 *   get:
 *     summary: Get GitHub repository issues
 *     tags:
 *       - GitHub API
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: owner
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *       - name: repo
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *       - name: state
 *         in: query
 *         schema:
 *           type: string
 *           default: open
 *       - name: per_page
 *         in: query
 *         schema:
 *           type: integer
 *           default: 30
 *       - name: page
 *         in: query
 *         schema:
 *           type: integer
 *           default: 1
 *     responses:
 *       200:
 *         description: List of issues
 *       401:
 *         description: Unauthorized
 */
router.get('/repos/:owner/:repo/issues', authenticateToken, async (req, res) => {
    try {
        const integration = await getGitHubIntegration(req.userId);
        const { owner, repo } = req.params;
        const { state = 'open', per_page = 30, page = 1 } = req.query;
        
        const issues = await githubAPI(integration.accessToken, `/repos/${owner}/${repo}/issues?state=${state}&per_page=${per_page}&page=${page}`);
        
        res.json({
            success: true,
            issues: issues.map(issue => ({
                id: issue.id,
                number: issue.number,
                title: issue.title,
                body: issue.body,
                state: issue.state,
                user: issue.user.login,
                labels: issue.labels.map(l => l.name),
                assignees: issue.assignees.map(a => a.login),
                createdAt: issue.created_at,
                updatedAt: issue.updated_at,
                url: issue.html_url
            }))
        });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/github/repos/{owner}/{repo}/issues:
 *   post:
 *     summary: Create GitHub issue
 *     tags:
 *       - GitHub API
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: owner
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *       - name: repo
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               title:
 *                 type: string
 *               body:
 *                 type: string
 *               labels:
 *                 type: array
 *                 items:
 *                   type: string
 *               assignees:
 *                 type: array
 *                 items:
 *                   type: string
 *     responses:
 *       200:
 *         description: Issue created successfully
 *       401:
 *         description: Unauthorized
 */
router.post('/repos/:owner/:repo/issues', authenticateToken, async (req, res) => {
    try {
        const integration = await getGitHubIntegration(req.userId);
        const { owner, repo } = req.params;
        const { title, body, labels, assignees } = req.body;
        
        const issue = await githubAPI(integration.accessToken, `/repos/${owner}/${repo}/issues`, 'POST', {
            title,
            body,
            labels,
            assignees
        });
        
        res.json({
            success: true,
            message: 'Issue created successfully',
            issue: {
                number: issue.number,
                title: issue.title,
                url: issue.html_url
            }
        });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

// ===== PULL REQUESTS =====

/**
 * @swagger
 * /api/github/repos/{owner}/{repo}/pulls:
 *   get:
 *     summary: Get GitHub repository pull requests
 *     tags:
 *       - GitHub API
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: owner
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *       - name: repo
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *       - name: state
 *         in: query
 *         schema:
 *           type: string
 *           default: open
 *       - name: per_page
 *         in: query
 *         schema:
 *           type: integer
 *           default: 30
 *       - name: page
 *         in: query
 *         schema:
 *           type: integer
 *           default: 1
 *     responses:
 *       200:
 *         description: List of pull requests
 *       401:
 *         description: Unauthorized
 */
router.get('/repos/:owner/:repo/pulls', authenticateToken, async (req, res) => {
    try {
        const integration = await getGitHubIntegration(req.userId);
        const { owner, repo } = req.params;
        const state = ['open', 'closed', 'all'].includes(req.query.state) ? req.query.state : 'open';
        const perPage = Math.min(Math.max(parseInt(req.query.per_page, 10) || 30, 1), 100);
        const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
        const includeChecks = req.query.checks === '1' || req.query.checks === 'true';
        const sort = ['created', 'updated', 'popularity', 'long-running'].includes(req.query.sort)
            ? req.query.sort
            : 'updated';
        const direction = req.query.direction === 'asc' ? 'asc' : 'desc';

        const pulls = await githubAPI(
            integration.accessToken,
            `/repos/${owner}/${repo}/pulls?state=${state}&per_page=${perPage}&page=${page}&sort=${sort}&direction=${direction}`
        );

        const pullRequests = await enrichPullRequests(integration.accessToken, owner, repo, pulls, {
            includeChecks,
            limit: perPage,
        });

        res.json({
            success: true,
            pullRequests,
        });
    } catch (error) {
        if (error.code === 'GITHUB_NOT_CONNECTED' || error.message === 'GitHub not connected') {
            return res.json({ success: true, connected: false, pullRequests: [] });
        }
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/github/repos/{owner}/{repo}/pulls:
 *   post:
 *     summary: Create GitHub pull request
 *     tags:
 *       - GitHub API
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: owner
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *       - name: repo
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               title:
 *                 type: string
 *               body:
 *                 type: string
 *               head:
 *                 type: string
 *               base:
 *                 type: string
 *                 default: main
 *     responses:
 *       200:
 *         description: Pull request created successfully
 *       401:
 *         description: Unauthorized
 */
router.post('/repos/:owner/:repo/pulls', authenticateToken, async (req, res) => {
    try {
        const integration = await getGitHubIntegration(req.userId);
        const { owner, repo } = req.params;
        const { title, body, head, base = 'main' } = req.body;
        
        const pr = await githubAPI(integration.accessToken, `/repos/${owner}/${repo}/pulls`, 'POST', {
            title,
            body,
            head,
            base
        });
        
        res.json({
            success: true,
            message: 'Pull request created successfully',
            pullRequest: {
                number: pr.number,
                title: pr.title,
                url: pr.html_url
            }
        });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

// ===== USER INFO =====

/**
 * @swagger
 * /api/github/user:
 *   get:
 *     summary: Get authenticated GitHub user info
 *     tags:
 *       - GitHub API
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: GitHub user information
 *       401:
 *         description: Unauthorized
 */
router.get('/user', authenticateToken, async (req, res) => {
    try {
        const integration = await getGitHubIntegration(req.userId);
        const user = await githubAPI(integration.accessToken, '/user');
        
        res.json({
            success: true,
            user: {
                login: user.login,
                name: user.name,
                email: user.email,
                bio: user.bio,
                company: user.company,
                location: user.location,
                avatarUrl: user.avatar_url,
                publicRepos: user.public_repos,
                followers: user.followers,
                following: user.following,
                createdAt: user.created_at
            }
        });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

// ===== OAUTH / CONFIGURATION =====

/**
 * @swagger
 * /api/github/connect:
 *   get:
 *     summary: Start GitHub OAuth flow
 *     tags:
 *       - GitHub API
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Returns GitHub authorization URL
 *       401:
 *         description: Unauthorized
 */
router.get('/connect', authenticateToken, (req, res) => {
    const params = new URLSearchParams({
        client_id: process.env.GITHUB_CLIENT_ID,
        redirect_uri: process.env.GITHUB_REDIRECT_URI,
        scope: 'repo,read:user,user:email',
        state: createStateToken(req.userId) // signed JWT: callback verifies instead of trusting raw userId
    });

    const authUrl = `https://github.com/login/oauth/authorize?${params.toString()}`;

    res.json({
        success: true,
        authUrl
    });
});

/**
 * @swagger
 * /api/github/callback:
 *   get:
 *     summary: GitHub OAuth callback
 *     tags:
 *       - GitHub API
 *     parameters:
 *       - name: code
 *         in: query
 *         required: true
 *         schema:
 *           type: string
 *       - name: state
 *         in: query
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: GitHub connected successfully
 *       400:
 *         description: Missing code or state
 *       500:
 *         description: OAuth exchange failed
 */
router.get('/callback', async (req, res) => {
    try {
        const { code, state } = req.query;

        if (!code || !state) {
            return res.status(400).json({ success: false, message: 'Missing code or state' });
        }

        // Verify the signed state token — never trust a raw userId from the
        // query string (prevents session fixation / account takeover).
        let userId;
        try {
            userId = verifyStateToken(state);
        } catch (e) {
            return res.status(400).json({ success: false, message: 'Invalid state' });
        }
        if (!userId) {
            return res.status(400).json({ success: false, message: 'Invalid state' });
        }

        // Exchange code for access token
        const tokenResponse = await axios.post(
            'https://github.com/login/oauth/access_token',
            {
                client_id: process.env.GITHUB_CLIENT_ID,
                client_secret: process.env.GITHUB_CLIENT_SECRET,
                code,
                redirect_uri: process.env.GITHUB_REDIRECT_URI
            },
            {
                headers: { Accept: 'application/json' },
                timeout: 15000
            }
        );

        const { access_token, error } = tokenResponse.data;

        if (error || !access_token) {
            return res.status(500).json({ success: false, message: error || 'Token exchange failed' });
        }

        // Fetch GitHub user info to store alongside the integration
        const githubUser = await githubAPI(access_token, '/user');

        // Upsert the integration
        await Integration.findOneAndUpdate(
            { userId, provider: 'github' },
            {
                userId,
                provider: 'github',
                accessToken: access_token,
                isActive: true,
                accountLogin: githubUser.login,
                connectedAt: new Date()
            },
            { upsert: true, returnDocument: 'after' }
        );

        // Redirect back to your frontend settings page
        res.redirect(`${process.env.FRONTEND_URL}/integrations?github=connected`);
    } catch (error) {
        console.error('GitHub OAuth callback error:', error.response?.data || error.message);
        res.status(500).json({ success: false, message: 'GitHub connection failed' });
    }
});

/**
 * @swagger
 * /api/github/status:
 *   get:
 *     summary: Check GitHub connection status
 *     tags:
 *       - GitHub API
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Connection status
 *       401:
 *         description: Unauthorized
 */
router.get('/status', authenticateToken, async (req, res) => {
    try {
        const integration = await Integration.findOne({
            userId: req.userId,
            provider: 'github',
            isActive: true
        });

        res.json({
            success: true,
            connected: !!integration,
            account: integration ? integration.accountLogin : null
        });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/github/disconnect:
 *   delete:
 *     summary: Disconnect GitHub integration
 *     tags:
 *       - GitHub API
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Disconnected successfully
 *       401:
 *         description: Unauthorized
 */
router.delete('/disconnect', authenticateToken, async (req, res) => {
    try {
        await Integration.findOneAndDelete({ userId: req.userId, provider: 'github' });

        res.json({ success: true, message: 'GitHub disconnected' });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

// ===== TREE / RECURSIVE FILE LISTING =====

/**
 * @swagger
 * /api/github/repos/{owner}/{repo}/git/tree:
 *   get:
 *     summary: Get the full file tree of a GitHub repository
 *     tags:
 *       - GitHub API
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: owner
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *       - name: repo
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *       - name: ref
 *         in: query
 *         schema:
 *           type: string
 *           default: HEAD
 *       - name: recursive
 *         in: query
 *         schema:
 *           type: integer
 *           default: 1
 *     responses:
 *       200:
 *         description: File tree structure
 *       401:
 *         description: Unauthorized
 */
router.get('/repos/:owner/:repo/git/tree', authenticateToken, async (req, res) => {
    try {
        const integration = await getGitHubIntegration(req.userId);
        const { owner, repo } = req.params;
        const { ref, recursive = 1 } = req.query;

        // Resolve the actual default branch when no ref is given — hardcoding
        // 'main' 404s on master/default-named repos and fell back to a root-only
        // listing (files in subdirectories vanished from the explorer).
        let branch = ref && ref !== 'HEAD' ? String(ref) : null;
        if (!branch) {
            const repoData = await githubAPI(integration.accessToken, `/repos/${owner}/${repo}`);
            branch = repoData.default_branch || 'main';
        }

        // Latest commit SHA on that branch → its tree
        const refData = await githubAPI(integration.accessToken, `/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(branch)}`);
        const commitSha = refData.object.sha;

        const commitData = await githubAPI(integration.accessToken, `/repos/${owner}/${repo}/git/commits/${commitSha}`);
        const treeSha = commitData.tree.sha;

        // Get the recursive tree
        const treeData = await githubAPI(integration.accessToken, `/repos/${owner}/${repo}/git/trees/${treeSha}?recursive=${recursive}`);

        // Transform to a flat file list like VFS
        const files = (treeData.tree || [])
            .filter(item => item.type === 'blob')
            .map(item => ({
                name: item.path.split('/').pop(),
                path: '/' + item.path,
                type: 'file',
                size: item.size,
                sha: item.sha,
                language: item.path.includes('.') ? item.path.split('.').pop() : 'text'
            }));

        const folders = (treeData.tree || [])
            .filter(item => item.type === 'tree')
            .map(item => ({
                name: item.path.split('/').pop(),
                path: '/' + item.path,
                type: 'folder',
                sha: item.sha
            }));

        res.json({
            success: true,
            files,
            folders,
            treeSha,
            commitSha
        });
    } catch (error) {
        // Fallback: try to get contents via the Contents API non-recursively
        try {
            const integration = await getGitHubIntegration(req.userId);
            const { owner, repo } = req.params;
            const contents = await githubAPI(integration.accessToken, `/repos/${owner}/${repo}/contents`);
            
            const files = [];
            const folders = [];
            
            for (const item of contents) {
                if (item.type === 'file') {
                    files.push({
                        name: item.name,
                        path: '/' + item.path,
                        type: 'file',
                        size: item.size,
                        sha: item.sha,
                        language: item.name.includes('.') ? item.name.split('.').pop() : 'text'
                    });
                } else if (item.type === 'dir') {
                    folders.push({
                        name: item.name,
                        path: '/' + item.path,
                        type: 'folder',
                        sha: item.sha
                    });
                }
            }

            res.json({
                success: true,
                files,
                folders,
                treeSha: null,
                commitSha: null,
                note: 'Non-recursive listing (root level only)'
            });
        } catch (fallbackError) {
            return sendInternalError(req, res, error);
        }
    }
});

module.exports = router;
