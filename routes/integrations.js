const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const Integration = require('../models/Integration');
const axios = require('axios');
const { authenticateToken } = require('../middleware/auth');
const { createStateToken, verifyStateToken } = require('../utils/oauthState');
const { buildFigmaAuthorizeUrl, getFigmaScopes } = require('../utils/figmaOAuth');
const pkceStore = require('../utils/pkceStore');
const realtimeBus = require('../utils/realtimeBus');

// Normalize the backend origin: strip trailing slashes and a trailing `/api`
// so an env value like `https://host/api` never doubles the `/api/...` paths
// used for OAuth callbacks below (guarding against `/api/api/...`).
function backendBaseUrl() {
    return String(process.env.BACKEND_URL || '')
        .trim()
        .replace(/\/+$/, '')
        .replace(/\/api$/i, '')
        .replace(/\/+$/, '');
}

/**
 * @swagger
 * /api/integrations:
 *   get:
 *     summary: List all user integrations
 *     tags:
 *       - Integrations
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: List of user integrations
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 integrations:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/Integration'
 *       401:
 *         description: Unauthorized
 */
// Get all integrations for user
router.get('/', authenticateToken, async (req, res) => {
    try {
        const integrations = await Integration.find({ userId: req.userId });
        
        // Don't send sensitive tokens to frontend
        const safeIntegrations = integrations.map(int => ({
            provider: int.provider,
            isActive: int.isActive,
            providerUsername: int.providerUsername,
            providerEmail: int.providerEmail,
            lastSyncedAt: int.lastSyncedAt,
            createdAt: int.createdAt,
            needsReconnect: int.needsReconnect === true,
            lastError: int.lastError || null
        }));

        res.json({
            success: true,
            integrations: safeIntegrations
        });
    } catch (error) {
        console.error('Get integrations error:', error);
        res.status(500).json({
            success: false,
            message: 'Error fetching integrations'
        });
    }
});

/**
 * @swagger
 * /api/integrations/github/auth:
 *   get:
 *     summary: Get GitHub OAuth authorization URL
 *     tags:
 *       - Integrations
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: GitHub OAuth URL
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 authUrl:
 *                   type: string
 */
// GitHub OAuth
router.get('/github/auth', authenticateToken, (req, res) => {
    const redirectUri = `${backendBaseUrl()}/api/integrations/github/callback`;
    // Least privilege: read-only profile + email, and repo access (needed to
    // read/push contents). `user` (read/write profile) and `read:org` were
    // broader than anything used. A GitHub App would scope this per-repo.
    const scope = 'repo,read:user,user:email';
    const state = createStateToken(req.userId); // Pass userId as state
    
    const githubAuthUrl = `https://github.com/login/oauth/authorize?client_id=${process.env.GITHUB_CLIENT_ID}&redirect_uri=${redirectUri}&scope=${scope}&state=${state}`;
    
    res.json({
        success: true,
        authUrl: githubAuthUrl
    });
});

/**
 * @swagger
 * /api/integrations/github/callback:
 *   get:
 *     summary: GitHub OAuth callback (handled server-side)
 *     tags:
 *       - Integrations
 *     description: Exchanges OAuth code for access token and saves GitHub integration
 *     parameters:
 *       - name: code
 *         in: query
 *         schema:
 *           type: string
 *       - name: state
 *         in: query
 *         schema:
 *           type: string
 *     responses:
 *       302:
 *         description: Redirect to frontend settings page
 */
router.get('/github/callback', async (req, res) => {
    const { code, state } = req.query;
    let userId;
    try {
        userId = verifyStateToken(state);
    } catch (e) {
        return res.status(400).json({ success: false, message: 'Invalid state' });
    }
    if (!userId) {
        return res.status(400).json({ success: false, message: 'Invalid state' });
    }

    try {
        // Exchange code for access token
        const tokenResponse = await axios.post('https://github.com/login/oauth/access_token', {
            client_id: process.env.GITHUB_CLIENT_ID,
            client_secret: process.env.GITHUB_CLIENT_SECRET,
            code: code
        }, {
            headers: { Accept: 'application/json' },
            timeout: 15000
        });

        const accessToken = tokenResponse.data.access_token;

        // Get user info
        const userResponse = await axios.get('https://api.github.com/user', {
            headers: { Authorization: `Bearer ${accessToken}` },
            timeout: 15000
        });

        // Save integration
        await Integration.findOneAndUpdate(
            { userId, provider: 'github' },
            {
                userId,
                provider: 'github',
                accessToken,
                providerUserId: userResponse.data.id.toString(),
                providerUsername: userResponse.data.login,
                providerEmail: userResponse.data.email,
                isActive: true,
                needsReconnect: false,
                lastError: null,
                lastCheckedAt: new Date(),
                lastSyncedAt: new Date()
            },
            { upsert: true, returnDocument: 'after' }
        );

        res.redirect(`${process.env.FRONTEND_URL}/settings?success=github`);
    } catch (error) {
        console.error('GitHub OAuth error:', error);
        res.redirect(`${process.env.FRONTEND_URL}/settings?error=github`);
    }
});

/**
 * @swagger
 * /api/integrations/slack/auth:
 *   get:
 *     summary: Get Slack OAuth authorization URL
 *     tags:
 *       - Integrations
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Slack OAuth URL
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 authUrl:
 *                   type: string
 */
// Slack OAuth
router.get('/slack/auth', authenticateToken, (req, res) => {
    const redirectUri = `${backendBaseUrl()}/api/integrations/slack/callback`;
    const scope = 'channels:read,chat:write,users:read';
    const state = createStateToken(req.userId);
    
    const slackAuthUrl = `https://slack.com/oauth/v2/authorize?client_id=${process.env.SLACK_CLIENT_ID}&redirect_uri=${redirectUri}&scope=${scope}&state=${state}`;
    
    res.json({
        success: true,
        authUrl: slackAuthUrl
    });
});

/**
 * @swagger
 * /api/integrations/slack/callback:
 *   get:
 *     summary: Slack OAuth callback
 *     tags:
 *       - Integrations
 *     description: Exchanges OAuth code for Slack access token and saves integration
 *     parameters:
 *       - name: code
 *         in: query
 *         schema:
 *           type: string
 *       - name: state
 *         in: query
 *         schema:
 *           type: string
 *     responses:
 *       302:
 *         description: Redirect to frontend settings page
 */
router.get('/slack/callback', async (req, res) => {
    const { code, state } = req.query;
    let userId;
    try {
        userId = verifyStateToken(state);
    } catch (e) {
        return res.status(400).json({ success: false, message: 'Invalid state' });
    }
    if (!userId) {
        return res.status(400).json({ success: false, message: 'Invalid state' });
    }

    try {
        const tokenResponse = await axios.post('https://slack.com/api/oauth.v2.access', null, {
            params: {
                client_id: process.env.SLACK_CLIENT_ID,
                client_secret: process.env.SLACK_CLIENT_SECRET,
                code: code
            },
            timeout: 15000
        });

        const data = tokenResponse.data;

        await Integration.findOneAndUpdate(
            { userId, provider: 'slack' },
            {
                userId,
                provider: 'slack',
                accessToken: data.access_token,
                providerUserId: data.team.id,
                providerUsername: data.team.name,
                isActive: true,
                lastSyncedAt: new Date(),
                metadata: {
                    workspace: data.team.name,
                    scope: data.scope
                }
            },
            { upsert: true, returnDocument: 'after' }
        );

        res.redirect(`${process.env.FRONTEND_URL}/settings?success=slack`);
    } catch (error) {
        console.error('Slack OAuth error:', error);
        res.redirect(`${process.env.FRONTEND_URL}/settings?error=slack`);
    }
});

/**
 * @swagger
 * /api/integrations/discord/auth:
 *   get:
 *     summary: Get Discord OAuth authorization URL
 *     tags:
 *       - Integrations
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Discord OAuth URL
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 authUrl:
 *                   type: string
 */
// Discord OAuth
router.get('/discord/auth', authenticateToken, (req, res) => {
    const redirectUri = `${backendBaseUrl()}/api/integrations/discord/callback`;
    const scope = 'identify email guilds';
    const state = createStateToken(req.userId);
    
    const discordAuthUrl = `https://discord.com/api/oauth2/authorize?client_id=${process.env.DISCORD_CLIENT_ID}&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code&scope=${encodeURIComponent(scope)}&state=${state}`;
    
    res.json({
        success: true,
        authUrl: discordAuthUrl
    });
});

/**
 * @swagger
 * /api/integrations/discord/callback:
 *   get:
 *     summary: Discord OAuth callback
 *     tags:
 *       - Integrations
 *     description: Exchanges OAuth code for Discord access token and saves integration
 *     parameters:
 *       - name: code
 *         in: query
 *         schema:
 *           type: string
 *       - name: state
 *         in: query
 *         schema:
 *           type: string
 *     responses:
 *       302:
 *         description: Redirect to frontend settings page
 */
router.get('/discord/callback', async (req, res) => {
    const { code, state } = req.query;
    let userId;
    try {
        userId = verifyStateToken(state);
    } catch (e) {
        return res.status(400).json({ success: false, message: 'Invalid state' });
    }
    if (!userId) {
        return res.status(400).json({ success: false, message: 'Invalid state' });
    }

    try {
        // Exchange code for access token
        const tokenResponse = await axios.post('https://discord.com/api/oauth2/token', 
            new URLSearchParams({
                client_id: process.env.DISCORD_CLIENT_ID,
                client_secret: process.env.DISCORD_CLIENT_SECRET,
                grant_type: 'authorization_code',
                code: code,
                redirect_uri: `${backendBaseUrl()}/api/integrations/discord/callback`
            }),
            {
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded'
                },
                timeout: 15000
            }
        );

        const data = tokenResponse.data;

        // Get user info
        const userResponse = await axios.get('https://discord.com/api/users/@me', {
            headers: { Authorization: `Bearer ${data.access_token}` },
            timeout: 15000
        });

        const user = userResponse.data;

        await Integration.findOneAndUpdate(
            { userId, provider: 'discord' },
            {
                userId,
                provider: 'discord',
                accessToken: data.access_token,
                refreshToken: data.refresh_token,
                expiresAt: new Date(Date.now() + data.expires_in * 1000),
                providerUserId: user.id,
                providerUsername: user.username,
                providerEmail: user.email,
                isActive: true,
                lastSyncedAt: new Date(),
                metadata: {
                    discriminator: user.discriminator,
                    avatar: user.avatar
                }
            },
            { upsert: true, returnDocument: 'after' }
        );

        res.redirect(`${process.env.FRONTEND_URL}/settings?success=discord`);
    } catch (error) {
        console.error('Discord OAuth error:', error);
        res.redirect(`${process.env.FRONTEND_URL}/settings?error=discord`);
    }
});

/**
 * @swagger
 * /api/integrations/notion/auth:
 *   get:
 *     summary: Get Notion OAuth authorization URL
 *     tags:
 *       - Integrations
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Notion OAuth URL
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 authUrl:
 *                   type: string
 */
// Notion OAuth
router.get('/notion/auth', authenticateToken, (req, res) => {
    const redirectUri = `${backendBaseUrl()}/api/integrations/notion/callback`;
    const state = createStateToken(req.userId);
    
    const notionAuthUrl = `https://api.notion.com/v1/oauth/authorize?client_id=${process.env.NOTION_CLIENT_ID}&redirect_uri=${redirectUri}&response_type=code&owner=user&state=${state}`;
    
    res.json({
        success: true,
        authUrl: notionAuthUrl
    });
});

/**
 * @swagger
 * /api/integrations/notion/callback:
 *   get:
 *     summary: Notion OAuth callback
 *     tags:
 *       - Integrations
 *     description: Exchanges OAuth code for Notion access token and saves integration
 *     parameters:
 *       - name: code
 *         in: query
 *         schema:
 *           type: string
 *       - name: state
 *         in: query
 *         schema:
 *           type: string
 *     responses:
 *       302:
 *         description: Redirect to frontend settings page
 */
router.get('/notion/callback', async (req, res) => {
    const { code, state } = req.query;
    let userId;
    try {
        userId = verifyStateToken(state);
    } catch (e) {
        return res.status(400).json({ success: false, message: 'Invalid state' });
    }
    if (!userId) {
        return res.status(400).json({ success: false, message: 'Invalid state' });
    }

    try {
        const auth = Buffer.from(`${process.env.NOTION_CLIENT_ID}:${process.env.NOTION_CLIENT_SECRET}`).toString('base64');
        
        const tokenResponse = await axios.post('https://api.notion.com/v1/oauth/token', {
            grant_type: 'authorization_code',
            code: code,
            redirect_uri: `${backendBaseUrl()}/api/integrations/notion/callback`
        }, {
            headers: {
                'Authorization': `Basic ${auth}`,
                'Content-Type': 'application/json'
            },
            timeout: 15000
        });

        const data = tokenResponse.data;

        await Integration.findOneAndUpdate(
            { userId, provider: 'notion' },
            {
                userId,
                provider: 'notion',
                accessToken: data.access_token,
                providerUserId: data.workspace_id,
                providerUsername: data.workspace_name,
                isActive: true,
                lastSyncedAt: new Date()
            },
            { upsert: true, returnDocument: 'after' }
        );

        res.redirect(`${process.env.FRONTEND_URL}/settings?success=notion`);
    } catch (error) {
        console.error('Notion OAuth error:', error);
        res.redirect(`${process.env.FRONTEND_URL}/settings?error=notion`);
    }
});

/**
 * @swagger
 * /api/integrations/figma/auth:
 *   get:
 *     summary: Get Figma OAuth authorization URL
 *     tags:
 *       - Integrations
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Figma OAuth URL
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 authUrl:
 *                   type: string
 */
// Figma OAuth
router.get('/figma/auth', authenticateToken, async (req, res) => {
    const redirectUri = `${backendBaseUrl()}/api/integrations/figma/callback`;
    const state = createStateToken(req.userId);

    // Figma requires PKCE. The /api/figma/connect flow already did this; this
    // handler previously did not, leaving a weaker authorization-code flow next
    // to the correct one.
    const codeVerifier = crypto.randomBytes(32).toString('base64url');
    const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
    await pkceStore.set(req.userId, codeVerifier);

    const figmaAuthUrl = buildFigmaAuthorizeUrl({
        clientId: process.env.FIGMA_CLIENT_ID,
        redirectUri,
        state,
        codeChallenge
    });

    res.json({
        success: true,
        authUrl: figmaAuthUrl
    });
});

/**
 * @swagger
 * /api/integrations/figma/callback:
 *   get:
 *     summary: Figma OAuth callback
 *     tags:
 *       - Integrations
 *     description: Exchanges OAuth code for Figma access token and saves integration
 *     parameters:
 *       - name: code
 *         in: query
 *         schema:
 *           type: string
 *       - name: state
 *         in: query
 *         schema:
 *           type: string
 *     responses:
 *       302:
 *         description: Redirect to frontend settings page
 */
router.get('/figma/callback', async (req, res) => {
    const { code, state } = req.query;
    let userId;
    try {
        userId = verifyStateToken(state);
    } catch (e) {
        return res.status(400).json({ success: false, message: 'Invalid state' });
    }
    if (!userId) {
        return res.status(400).json({ success: false, message: 'Invalid state' });
    }

    // One-time PKCE verifier minted by /figma/auth (consumed atomically).
    let codeVerifier;
    try {
        codeVerifier = await pkceStore.get(userId);
        await pkceStore.delete(userId);
    } catch (e) {
        return res.status(400).json({ success: false, message: 'Invalid OAuth state' });
    }
    if (!codeVerifier) {
        return res.status(400).json({ success: false, message: 'PKCE verifier expired or missing. Please reconnect.' });
    }

    try {
        // Figma expects client credentials via HTTP Basic auth on this endpoint.
        const basicAuth = Buffer.from(
            `${process.env.FIGMA_CLIENT_ID}:${process.env.FIGMA_CLIENT_SECRET}`
        ).toString('base64');

        const tokenResponse = await axios.post(
            'https://api.figma.com/v1/oauth/token',
            new URLSearchParams({
                redirect_uri: `${backendBaseUrl()}/api/integrations/figma/callback`,
                code: code,
                grant_type: 'authorization_code',
                code_verifier: codeVerifier
            }),
            {
                headers: {
                    'Authorization': `Basic ${basicAuth}`,
                    'Content-Type': 'application/x-www-form-urlencoded'
                },
                timeout: 15000
            }
        );

        const data = tokenResponse.data;

        // Fetching the profile is optional: apps using only granular file scopes
        // may not grant `current_user:read`. Don't fail the whole connection.
        let profile = {};
        try {
            const userResponse = await axios.get('https://api.figma.com/v1/me', {
                headers: { Authorization: `Bearer ${data.access_token}` },
                timeout: 15000
            });
            profile = {
                providerUserId: userResponse.data.id,
                providerUsername: userResponse.data.handle,
                providerEmail: userResponse.data.email
            };
        } catch (profileError) {
            console.warn('Figma profile fetch skipped:', profileError.response?.data?.message || profileError.message);
        }

        await Integration.findOneAndUpdate(
            { userId, provider: 'figma' },
            {
                userId,
                provider: 'figma',
                accessToken: data.access_token,
                refreshToken: data.refresh_token,
                expiresAt: new Date(Date.now() + data.expires_in * 1000),
                ...profile,
                // Scopes requested on this authorization (Figma's token
                // response doesn't echo them); used to prompt reconnects.
                scopes: getFigmaScopes(),
                isActive: true,
                lastSyncedAt: new Date()
            },
            { upsert: true, returnDocument: 'after' }
        );

        res.redirect(`${process.env.FRONTEND_URL}/figma?connected=1`);
    } catch (error) {
        console.error('Figma OAuth error:', error);
        res.redirect(`${process.env.FRONTEND_URL}/figma?error=connect`);
    }
});

/**
 * @swagger
 * /api/integrations/vscode/connect:
 *   post:
 *     summary: Connect VS Code integration
 *     tags:
 *       - Integrations
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - accessToken
 *             properties:
 *               accessToken:
 *                 type: string
 *                 example: vscode_token_here
 *     responses:
 *       200:
 *         description: VS Code connected successfully
 *       400:
 *         description: Access token required
 *       401:
 *         description: Unauthorized
 */
// VS Code - Generate access token
router.post('/vscode/connect', authenticateToken, async (req, res) => {
    try {
        const { accessToken } = req.body;

        if (!accessToken) {
            return res.status(400).json({
                success: false,
                message: 'Access token required'
            });
        }

        await Integration.findOneAndUpdate(
            { userId: req.userId, provider: 'vscode' },
            {
                userId: req.userId,
                provider: 'vscode',
                accessToken: accessToken,
                isActive: true,
                lastSyncedAt: new Date()
            },
            { upsert: true, returnDocument: 'after' }
        );

        res.json({
            success: true,
            message: 'VS Code connected successfully'
        });
    } catch (error) {
        console.error('VS Code connection error:', error);
        res.status(500).json({
            success: false,
            message: 'Error connecting VS Code'
        });
    }
});

/**
 * @swagger
 * /api/integrations/{provider}/disconnect:
 *   delete:
 *     summary: Disconnect an integration
 *     tags:
 *       - Integrations
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: provider
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *           enum: [github, discord, slack, notion, figma, vscode]
 *         example: github
 *     responses:
 *       200:
 *         description: Integration disconnected successfully
 *       401:
 *         description: Unauthorized
 */
// Disconnect integration
router.delete('/:provider/disconnect', authenticateToken, async (req, res) => {
    try {
        const { provider } = req.params;

        await Integration.findOneAndDelete({
            userId: req.userId,
            provider: provider
        });

        realtimeBus.emitProjectUpdate?.(req.userId, { type: 'integration:disconnected', provider });

        res.json({
            success: true,
            message: `${provider} disconnected successfully`
        });
    } catch (error) {
        console.error('Disconnect error:', error);
        res.status(500).json({
            success: false,
            message: 'Error disconnecting integration'
        });
    }
});

module.exports = router;
