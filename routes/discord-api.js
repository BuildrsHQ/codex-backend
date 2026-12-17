const { sendError, sendInternalError } = require('../utils/httpErrors');
const express = require('express');
const router = express.Router();
const axios = require('axios');
const Integration = require('../models/Integration');
const jwt = require('jsonwebtoken');
const { createStateToken, verifyStateToken } = require('../utils/oauthState');
const { authenticateToken } = require('../middleware/auth');

const DISCORD_API = 'https://discord.com/api/v10';

// Channels, message history, sends and webhooks need a bot token: a user OAuth
// token cannot read a guild's channels. Without one, say so instead of
// returning fabricated channels and fake message ids.
function botNotConfigured() {
    const error = new Error('Discord bot is not configured. Set DISCORD_BOT_TOKEN and invite the bot to the server.');
    error.status = 501;
    error.code = 'DISCORD_BOT_NOT_CONFIGURED';
    return error;
}

async function discordBotAPI(endpoint, method = 'GET', data = null) {
    const token = process.env.DISCORD_BOT_TOKEN;
    if (!token) throw botNotConfigured();
    try {
        const response = await axios({
            method,
            url: `${DISCORD_API}${endpoint}`,
            headers: {
                Authorization: `Bot ${token}`,
                'Content-Type': 'application/json'
            },
            data,
            timeout: 20000
        });
        return response.data;
    } catch (error) {
        const status = error.response?.status;
        console.error('[discord] bot request failed:', status || error.message);
        const mapped = new Error(
            status === 403 ? 'The Discord bot lacks permission in that channel'
                : status === 404 ? 'Discord channel or guild not found'
                    : 'Discord request failed'
        );
        mapped.status = status === 403 ? 403 : status === 404 ? 404 : 502;
        mapped.code = 'DISCORD_REQUEST_FAILED';
        throw mapped;
    }
}

function respondDiscordError(req, res, error) {
    if (error.code === 'DISCORD_BOT_NOT_CONFIGURED') {
        return sendInternalError(req, res, error, { status: 501, code: error.code, message: error.message });
    }
    if (error.status === 502) {
        return sendInternalError(req, res, error, { status: 502, code: error.code, message: 'Discord is unavailable right now. Please retry.' });
    }
    return sendError(req, res, error);
}

// Helper to get Discord integration
async function getDiscordIntegration(userId) {
    const integration = await Integration.findOne({
        userId,
        provider: 'discord',
        isActive: true
    });
    
    if (!integration) {
        throw new Error('Discord not connected');
    }
    
    // Check if token expired
    if (integration.expiresAt && new Date() > integration.expiresAt) {
        // Refresh token
        try {
            const refreshed = await refreshDiscordToken(integration);
            return refreshed;
        } catch (error) {
            throw new Error('Discord token expired. Please reconnect.');
        }
    }
    
    return integration;
}

// Refresh Discord token
async function refreshDiscordToken(integration) {
    try {
        const response = await axios.post('https://discord.com/api/oauth2/token',
            new URLSearchParams({
                client_id: process.env.DISCORD_CLIENT_ID,
                client_secret: process.env.DISCORD_CLIENT_SECRET,
                grant_type: 'refresh_token',
                refresh_token: integration.refreshToken
            }),
            {
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                timeout: 15000
            }
        );
        
        const data = response.data;
        
        // Update integration with new tokens
        integration.accessToken = data.access_token;
        integration.refreshToken = data.refresh_token;
        integration.expiresAt = new Date(Date.now() + data.expires_in * 1000);
        await integration.save();
        
        return integration;
    } catch (error) {
        console.error('Discord token refresh error:', error);
        throw error;
    }
}

// Helper to make Discord API calls
async function discordAPI(accessToken, endpoint, method = 'GET', data = null) {
    try {
        const response = await axios({
            method,
            url: `https://discord.com/api/v10${endpoint}`,
            headers: {
                'Authorization': `Bearer ${accessToken}`,
                'Content-Type': 'application/json'
            },
            data,
            timeout: 20000
        });
        return response.data;
    } catch (error) {
        console.error('Discord API error:', error.response?.data || error.message);
        throw error;
    }
}

// ===== USER INFO =====

/**
 * @swagger
 * /api/discord/user:
 *   get:
 *     summary: Get current Discord user information
 *     tags:
 *       - Discord API
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Discord user information retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 user:
 *                   type: object
 *                   properties:
 *                     id:
 *                       type: string
 *                     username:
 *                       type: string
 *                     discriminator:
 *                       type: string
 *                     avatar:
 *                       type: string
 *                     email:
 *                       type: string
 *                     verified:
 *                       type: boolean
 *                     locale:
 *                       type: string
 *                     mfaEnabled:
 *                       type: boolean
 *       401:
 *         description: Unauthorized - invalid or missing token
 *       500:
 *         description: Internal server error
 */
// Get current user
router.get('/user', authenticateToken, async (req, res) => {
    try {
        const integration = await getDiscordIntegration(req.userId);
        const user = await discordAPI(integration.accessToken, '/users/@me');
        
        res.json({
            success: true,
            user: {
                id: user.id,
                username: user.username,
                discriminator: user.discriminator,
                avatar: user.avatar ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png` : null,
                email: user.email,
                verified: user.verified,
                locale: user.locale,
                mfaEnabled: user.mfa_enabled
            }
        });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

// ===== GUILDS (SERVERS) =====

/**
 * @swagger
 * /api/discord/guilds:
 *   get:
 *     summary: Get user's Discord guilds (servers)
 *     tags:
 *       - Discord API
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: List of Discord guilds retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 guilds:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       id:
 *                         type: string
 *                       name:
 *                         type: string
 *                       icon:
 *                         type: string
 *                       owner:
 *                         type: boolean
 *                       permissions:
 *                         type: string
 *                       features:
 *                         type: array
 *                         items:
 *                           type: string
 *       401:
 *         description: Unauthorized - invalid or missing token
 *       500:
 *         description: Internal server error
 */
// Get user's guilds
router.get('/guilds', authenticateToken, async (req, res) => {
    try {
        const integration = await getDiscordIntegration(req.userId);
        const guilds = await discordAPI(integration.accessToken, '/users/@me/guilds');
        
        res.json({
            success: true,
            guilds: guilds.map(guild => ({
                id: guild.id,
                name: guild.name,
                icon: guild.icon ? `https://cdn.discordapp.com/icons/${guild.id}/${guild.icon}.png` : null,
                owner: guild.owner,
                permissions: guild.permissions,
                features: guild.features
            }))
        });
    } catch (error) {
        if (error.message === 'Discord not connected') {
            return res.json({ success: true, guilds: [], connected: false });
        }
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/discord/guilds/{guildId}:
 *   get:
 *     summary: Get Discord guild details
 *     tags:
 *       - Discord API
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: guildId
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *         description: Discord guild ID
 *     responses:
 *       200:
 *         description: Guild details retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 guild:
 *                   type: object
 *                   properties:
 *                     id:
 *                       type: string
 *                     name:
 *                       type: string
 *                     icon:
 *                       type: string
 *                     owner:
 *                       type: boolean
 *                     permissions:
 *                       type: string
 *       404:
 *         description: Guild not found
 *       401:
 *         description: Unauthorized - invalid or missing token
 *       500:
 *         description: Internal server error
 */
// Get guild details (requires bot token - for future implementation)
router.get('/guilds/:guildId', authenticateToken, async (req, res) => {
    try {
        // Note: This requires bot token with proper permissions
        // For now, return basic info from user's guilds
        const integration = await getDiscordIntegration(req.userId);
        const guilds = await discordAPI(integration.accessToken, '/users/@me/guilds');
        const guild = guilds.find(g => g.id === req.params.guildId);
        
        if (!guild) {
            return res.status(404).json({ success: false, message: 'Guild not found' });
        }
        
        res.json({
            success: true,
            guild: {
                id: guild.id,
                name: guild.name,
                icon: guild.icon ? `https://cdn.discordapp.com/icons/${guild.id}/${guild.icon}.png` : null,
                owner: guild.owner,
                permissions: guild.permissions
            }
        });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

// ===== CHANNELS =====

/**
 * @swagger
 * /api/discord/guilds/{guildId}/channels:
 *   get:
 *     summary: Get Discord guild channels
 *     tags:
 *       - Discord API
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: guildId
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *         description: Discord guild ID
 *     responses:
 *       200:
 *         description: Guild channels retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 channels:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       id:
 *                         type: string
 *                       name:
 *                         type: string
 *                       type:
 *                         type: number
 *                       position:
 *                         type: number
 *                 note:
 *                   type: string
 *       401:
 *         description: Unauthorized - invalid or missing token
 *       500:
 *         description: Internal server error
 */
// Get guild channels (bot token required)
router.get('/guilds/:guildId/channels', authenticateToken, async (req, res) => {
    try {
        await getDiscordIntegration(req.userId);
        const channels = await discordBotAPI(`/guilds/${encodeURIComponent(req.params.guildId)}/channels`);

        res.json({
            success: true,
            channels: (Array.isArray(channels) ? channels : []).map((channel) => ({
                id: channel.id,
                name: channel.name,
                type: channel.type,
                position: channel.position
            }))
        });
    } catch (error) {
        return respondDiscordError(req, res, error);
    }
});

// ===== MESSAGES =====

// Get channel messages (bot token required)
router.get('/channels/:channelId/messages', authenticateToken, async (req, res) => {
    try {
        await getDiscordIntegration(req.userId);
        const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 100);
        const messages = await discordBotAPI(`/channels/${encodeURIComponent(req.params.channelId)}/messages?limit=${limit}`);

        res.json({
            success: true,
            messages: (Array.isArray(messages) ? messages : []).map((message) => ({
                id: message.id,
                content: message.content,
                author: {
                    id: message.author?.id || null,
                    username: message.author?.username || 'unknown',
                    avatar: message.author?.avatar || null
                },
                timestamp: message.timestamp
            }))
        });
    } catch (error) {
        return respondDiscordError(req, res, error);
    }
});

// Send message (bot token required)
router.post('/channels/:channelId/messages', authenticateToken, async (req, res) => {
    try {
        await getDiscordIntegration(req.userId);
        const { content, embeds } = req.body || {};
        if ((!content || typeof content !== 'string') && !Array.isArray(embeds)) {
            return res.status(400).json({ success: false, message: 'Provide message content or embeds' });
        }

        const message = await discordBotAPI(
            `/channels/${encodeURIComponent(req.params.channelId)}/messages`,
            'POST',
            { content: typeof content === 'string' ? content : undefined, embeds }
        );

        res.json({
            success: true,
            message: {
                id: message.id,
                content: message.content,
                timestamp: message.timestamp
            }
        });
    } catch (error) {
        return respondDiscordError(req, res, error);
    }
});

// ===== WEBHOOKS =====

// Create webhook (bot token required)
router.post('/channels/:channelId/webhooks', authenticateToken, async (req, res) => {
    try {
        await getDiscordIntegration(req.userId);
        const { name, avatar } = req.body || {};
        if (!name || typeof name !== 'string') {
            return res.status(400).json({ success: false, message: 'Webhook name is required' });
        }

        const webhook = await discordBotAPI(
            `/channels/${encodeURIComponent(req.params.channelId)}/webhooks`,
            'POST',
            { name, avatar }
        );

        res.json({
            success: true,
            webhook: {
                id: webhook.id,
                name: webhook.name,
                url: webhook.url || null
            }
        });
    } catch (error) {
        return respondDiscordError(req, res, error);
    }
});

// ===== CONNECTIONS =====

// Get user connections
router.get('/connections', authenticateToken, async (req, res) => {
    try {
        const integration = await getDiscordIntegration(req.userId);
        const connections = await discordAPI(integration.accessToken, '/users/@me/connections');
        
        res.json({
            success: true,
            connections: connections.map(conn => ({
                id: conn.id,
                name: conn.name,
                type: conn.type,
                verified: conn.verified,
                visible: conn.visibility === 1
            }))
        });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

// ===== BOT SETUP GUIDE =====

// Get bot setup instructions
router.get('/bot-setup', authenticateToken, async (req, res) => {
    res.json({
        success: true,
        message: 'Discord Bot Setup Guide',
        steps: [
            {
                step: 1,
                title: 'Create Discord Application',
                description: 'Go to https://discord.com/developers/applications',
                action: 'Click "New Application" and give it a name'
            },
            {
                step: 2,
                title: 'Create Bot',
                description: 'In your application, go to the "Bot" section',
                action: 'Click "Add Bot" and confirm'
            },
            {
                step: 3,
                title: 'Get Bot Token',
                description: 'In the Bot section, click "Reset Token"',
                action: 'Copy the token and add it to your .env file as DISCORD_BOT_TOKEN'
            },
            {
                step: 4,
                title: 'Enable Intents',
                description: 'Scroll down to "Privileged Gateway Intents"',
                action: 'Enable: Server Members Intent, Message Content Intent'
            },
            {
                step: 5,
                title: 'Invite Bot to Server',
                description: 'Go to OAuth2 > URL Generator',
                action: 'Select scopes: bot, applications.commands. Select permissions: Send Messages, Read Messages, Manage Webhooks'
            },
            {
                step: 6,
                title: 'Copy Invite URL',
                description: 'Copy the generated URL at the bottom',
                action: 'Open the URL in browser and select your server'
            }
        ],
        requiredPermissions: [
            'View Channels',
            'Send Messages',
            'Read Message History',
            'Manage Webhooks',
            'Embed Links'
        ],
        envVariables: {
            DISCORD_BOT_ID: '[from Discord Developer Portal]',
            DISCORD_CLIENT_ID: '[from Discord Developer Portal]',
            DISCORD_CLIENT_APP_AUTH: '[from Discord Developer Portal]'
        }
    });
});

// ===== OAUTH / CONFIGURATION =====

/**
 * @swagger
 * /api/discord/connect:
 *   get:
 *     summary: Start Discord OAuth flow
 *     tags:
 *       - Discord API
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Returns Discord authorization URL
 *       401:
 *         description: Unauthorized
 */
router.get('/connect', authenticateToken, (req, res) => {
    const params = new URLSearchParams({
        client_id: process.env.DISCORD_CLIENT_ID,
        redirect_uri: process.env.DISCORD_REDIRECT_URI,
        response_type: 'code',
        scope: 'identify email guilds connections',
        state: createStateToken(req.userId) // signed state token prevents session fixation
    });

    const authUrl = `https://discord.com/api/oauth2/authorize?${params.toString()}`;

    res.json({
        success: true,
        authUrl
    });
});

/**
 * @swagger
 * /api/discord/callback:
 *   get:
 *     summary: Discord OAuth callback
 *     tags:
 *       - Discord API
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
 *         description: Discord connected successfully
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

        // Verify signed state token instead of trusting raw userId
        let userId;
        try {
            userId = verifyStateToken(state);
        } catch (e) {
            return res.status(400).json({ success: false, message: 'Invalid or expired state token' });
        }

        // Exchange code for access token
        const tokenResponse = await axios.post(
            'https://discord.com/api/oauth2/token',
            new URLSearchParams({
                client_id: process.env.DISCORD_CLIENT_ID,
                client_secret: process.env.DISCORD_CLIENT_SECRET,
                grant_type: 'authorization_code',
                code,
                redirect_uri: process.env.DISCORD_REDIRECT_URI
            }),
            {
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                timeout: 15000
            }
        );

        const { access_token, refresh_token, expires_in } = tokenResponse.data;

        if (!access_token) {
            return res.status(500).json({ success: false, message: 'Token exchange failed' });
        }

        // Fetch Discord user info to store alongside the integration
        const discordUser = await discordAPI(access_token, '/users/@me');

        // Upsert the integration
        await Integration.findOneAndUpdate(
            { userId, provider: 'discord' },
            {
                userId,
                provider: 'discord',
                accessToken: access_token,
                refreshToken: refresh_token,
                expiresAt: new Date(Date.now() + expires_in * 1000),
                isActive: true,
                accountUsername: discordUser.username,
                connectedAt: new Date()
            },
            { upsert: true, returnDocument: 'after' }
        );

        // Redirect back to your frontend settings page
        res.redirect(`${process.env.FRONTEND_URL}/integrations?discord=connected`);
    } catch (error) {
        console.error('Discord OAuth callback error:', error.response?.data || error.message);
        res.status(500).json({ success: false, message: 'Discord connection failed' });
    }
});

/**
 * @swagger
 * /api/discord/status:
 *   get:
 *     summary: Check Discord connection status
 *     tags:
 *       - Discord API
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
            provider: 'discord',
            isActive: true
        });

        res.json({
            success: true,
            connected: !!integration,
            account: integration ? integration.accountUsername : null
        });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/discord/disconnect:
 *   delete:
 *     summary: Disconnect Discord integration
 *     tags:
 *       - Discord API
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
        await Integration.findOneAndDelete({ userId: req.userId, provider: 'discord' });

        res.json({ success: true, message: 'Discord disconnected' });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

module.exports = router;
