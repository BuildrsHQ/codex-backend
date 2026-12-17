const { sendInternalError } = require('../utils/httpErrors');
const express = require('express');
const router = express.Router();
const axios = require('axios');
const Integration = require('../models/Integration');
const FigmaDesignSnapshot = require('../models/FigmaDesignSnapshot');
const jwt = require('jsonwebtoken');
const { createStateToken, verifyStateToken } = require('../utils/oauthState');
const { authenticateToken } = require('../middleware/auth');
const { buildFigmaAuthorizeUrl } = require('../utils/figmaOAuth');
const { normalizeNodeId, parseFigmaUrl, listPagesAndFrames } = require('../utils/figmaDesignSpec');
const { getNodeImageUrls } = require('../utils/figmaContextService');
const { fetchAllFiles, describeFigmaError } = require('../utils/figmaLibrary');
const { saveDesignSnapshot } = require('../utils/figmaSnapshot');
const { decodeSceneFrames } = require('../utils/figmaSceneDecoder');
const crypto = require('crypto');

// Normalize the backend origin so a `BACKEND_URL` ending in `/api` or a slash
// never produces a doubled path.
function backendBaseUrl() {
    return String(process.env.BACKEND_URL || '')
        .trim()
        .replace(/\/+$/, '')
        .replace(/\/api$/i, '')
        .replace(/\/+$/, '');
}

function figmaCallbackUrl() {
    return process.env.FIGMA_CALLBACK_URL || `${backendBaseUrl()}/api/figma/callback`;
}

async function getFigmaIntegration(userId) {
    const integration = await Integration.findOne({ userId, provider: 'figma', isActive: true });
    if (!integration) throw new Error('Figma not connected');

    // Token still fresh — return as-is.
    if (!integration.expiresAt || new Date() < integration.expiresAt) return integration;

    // Token expired — attempt a silent refresh. If refresh fails we still
    // return the integration so the Figma API call can fail naturally with 401,
    // which figmaAccessError turns into a clear "reconnect" message instead of
    // a cryptic 500.
    try {
        return await refreshFigmaToken(integration);
    } catch (error) {
        console.error('Figma token refresh failed:', error.response?.data || error.message);
        return integration;
    }
}

async function refreshFigmaToken(integration) {
    // Figma's refresh endpoint is the same token URL with grant_type=refresh_token,
    // not a separate /refresh path.
    const basicAuth = Buffer.from(
        `${process.env.FIGMA_CLIENT_ID}:${process.env.FIGMA_CLIENT_SECRET}`
    ).toString('base64');

    const response = await axios.post(
        'https://api.figma.com/v1/oauth/token',
        new URLSearchParams({
            grant_type: 'refresh_token',
            refresh_token: integration.refreshToken,
        }),
        {
            headers: {
                'Authorization': `Basic ${basicAuth}`,
                'Content-Type': 'application/x-www-form-urlencoded',
            },
            timeout: 15000,
        }
    );

    const data = response.data;
    if (!data.access_token) throw new Error('No access_token in Figma refresh response');

        integration.accessToken = data.access_token;
    integration.expiresAt = new Date(Date.now() + (data.expires_in || 7776000) * 1000);
    if (data.refresh_token) integration.refreshToken = data.refresh_token;
    await integration.save();
    return integration;
}

// Figma's REST API cannot enumerate the files a user can open: `/v1/me` has no
// team list and every folder endpoint needs an id Figma never exposes. A small
// Buildrs browser helper therefore reads the user's own "recent files" list
// with their Figma session and posts keys/names/thumbnails here. This endpoint
// is the only writer of `figmaFiles`; Buildrs never asks for a Figma link.
const MAX_SYNCED_FILES = 200;
const FIGMA_FILE_KEY_RE = /^[A-Za-z0-9_-]{1,128}$/;

function parseFigmaFileKey(input) {
    return parseFigmaUrl(input)?.fileKey || null;
}

function sanitizeSyncedFile(file) {
    const key = String(file?.key || '').trim();
    if (!FIGMA_FILE_KEY_RE.test(key)) return null;
    const thumbnail = typeof file?.thumbnail_url === 'string' && /^https?:\/\//i.test(file.thumbnail_url)
        ? file.thumbnail_url.slice(0, 2048)
        : null;
    return {
        key,
        name: String(file?.name || '').trim().slice(0, 200) || 'Untitled file',
        thumbnail_url: thumbnail,
        last_modified: typeof file?.last_modified === 'string' ? file.last_modified.slice(0, 40) : null,
        source: 'helper',
    };
}

function toSavedFigmaFile(file, fileKey, opts = {}) {
    return {
        key: fileKey,
        name: file?.name || 'Untitled file',
        thumbnail_url: file?.thumbnail_url || null,
        last_modified: file?.last_modified || null,
        source: opts.source || 'plugin',
        selection: opts.selection || [],
        pushedAt: opts.pushedAt || new Date().toISOString(),
        addedAt: opts.addedAt || new Date().toISOString(),
    };
}

async function saveFigmaFiles(integration, savedFiles) {
    if (!integration.metadata) integration.metadata = new Map();
    const existing = readSavedFigmaFiles(integration).filter((saved) => savedFiles.some((s) => s.key === saved.key));
    const merged = [...savedFiles, ...existing].slice(0, MAX_SYNCED_FILES);
    integration.metadata.set('figmaFiles', merged);
    if (typeof integration.markModified === 'function') integration.markModified('metadata');
    await integration.save();
    return merged;
}

function sanitizeSelection(selection) {
    if (!Array.isArray(selection)) return [];
    return selection
        .map((node) => ({
            id: normalizeNodeId(node?.id),
            name: String(node?.name || 'Untitled layer').slice(0, 200),
            type: String(node?.type || 'FRAME').slice(0, 40),
            pageId: normalizeNodeId(node?.pageId),
            pageName: node?.pageName ? String(node.pageName).slice(0, 200) : null,
        }))
        .filter((node) => node.id)
        .slice(0, 25);
}

function readSavedFigmaFiles(integration) {
    const saved = integration?.metadata?.get?.('figmaFiles');
    if (!Array.isArray(saved)) return [];
    return saved.map(sanitizeSyncedFile).filter(Boolean);
}

async function figmaAPI(accessToken, endpoint, method = 'GET', data = null) {
    try {
        const isPat = String(accessToken || '').startsWith('figd_');
        const headers = {
            'Content-Type': 'application/json'
        };
        if (isPat) {
            headers['X-Figma-Token'] = accessToken;
        } else {
            headers['Authorization'] = `Bearer ${accessToken}`;
        }
        const response = await axios({
            method,
            url: `https://api.figma.com/v1${endpoint}`,
            headers,
            data,
            timeout: 20000
        });
        return response.data;
    } catch (error) {
        console.error('Figma API error:', error.response?.data || error.message);
        throw error;
    }
}

/**
 * @swagger
 * /api/figma/me:
 *   get:
 *     summary: Get current Figma user information
 *     tags:
 *       - Figma API
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Figma user information retrieved successfully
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
 *                     email:
 *                       type: string
 *                     handle:
 *                       type: string
 *                     img_url:
 *                       type: string
 *       401:
 *         description: Unauthorized - invalid or missing token
 *       500:
 *         description: Internal server error
 */
// Get current user
router.get('/me', authenticateToken, async (req, res) => {
    try {
        const integration = await getFigmaIntegration(req.userId);
        const user = await figmaAPI(integration.getFigmaToken(), '/me');
        res.json({ success: true, user });
    } catch (error) {
        return handleFigmaError(req, res, error);
    }
});

// Files discovered by the Buildrs Figma helper (the user's Figma "recent
// files"). Listing never 500s: an empty list must render an install prompt.
router.get('/files', authenticateToken, async (req, res) => {
    try {
        const integration = await Integration.findOne({
            userId: req.userId,
            provider: 'figma',
            isActive: true,
        });

        if (!integration) {
            return res.json({ success: true, connected: false, files: [], helperSyncedAt: null });
        }

        const files = readSavedFigmaFiles(integration);
        return res.json({
            success: true,
            connected: true,
            files,
            helperSyncedAt: integration.metadata?.get?.('helperSyncedAt') || null,
            message: files.length
                ? undefined
                : 'Install the Buildrs Figma helper to bring your designs in automatically.',
        });
    } catch (error) {
        console.error('Figma file listing error:', error.message);
        return res.json({
            success: true,
            connected: true,
            files: [],
            helperSyncedAt: null,
            message: 'Could not read your synced Figma files. Open the Buildrs Figma helper and sync again.',
        });
    }
});

// The browser helper posts the user's recent Figma files here. The payload is
// untrusted: keys are validated, names/thumbnails are trimmed, and the whole
// list is capped. Re-syncing replaces the previous snapshot.
router.post('/files/sync', authenticateToken, async (req, res) => {
    try {
        // The helper already read Figma with the user's own session, so syncing
        // must not depend on the OAuth token being fresh. Only the stored
        // integration record is needed here.
        const integration = await Integration.findOne({
            userId: req.userId,
            provider: 'figma',
            isActive: true,
        });
        if (!integration) {
            return res.status(400).json({ success: false, message: 'Connect Figma first.' });
        }
        const incoming = req.body?.files;
        if (!Array.isArray(incoming)) {
            return res.status(400).json({
                success: false,
                message: 'Send the files list from the Buildrs Figma helper.',
            });
        }

        const seen = new Set();
        const files = [];
        for (const raw of incoming) {
            const file = sanitizeSyncedFile(raw);
            if (!file || seen.has(file.key)) continue;
            seen.add(file.key);
            files.push(file);
            if (files.length >= MAX_SYNCED_FILES) break;
        }

        const syncedAt = new Date().toISOString();
        if (!integration.metadata) integration.metadata = new Map();
        integration.metadata.set('figmaFiles', files);
        integration.metadata.set('helperSyncedAt', syncedAt);
        if (typeof integration.markModified === 'function') integration.markModified('metadata');
        await integration.save();

        return res.json({ success: true, files, syncedAt });
    } catch (error) {
        if (error.message === 'Figma not connected') {
            return res.status(400).json({ success: false, message: 'Connect Figma first.' });
        }
        return handleFigmaError(req, res, error);
    }
});

// Decode raw Figma multiplayer WebSocket / Kiwi frames captured inside the
// user's figma.com tab by the Buildrs Figma Helper extension (no PAT/OAuth).
router.post('/helper/decode-scene', authenticateToken, (req, res) => {
    const fileKey = parseFigmaFileKey(req.body?.fileKey);
    if (!fileKey) {
        return res.status(400).json({ success: false, message: 'Valid Figma file key is required.' });
    }

    const frames = req.body?.frames;
    if (!Array.isArray(frames) || !frames.length) {
        return res.status(400).json({
            success: false,
            code: 'NO_CAPTURED_FRAMES',
            message: 'No Figma session packets captured yet. Open this design once in figma.com and reload.',
        });
    }

    try {
        const nodeId = req.body?.nodeId ? (normalizeNodeId(req.body.nodeId) || String(req.body.nodeId).replace('-', ':')) : null;
        const decoded = decodeSceneFrames(frames, {
            fileKey,
            fileName: typeof req.body?.fileName === 'string' ? req.body.fileName : null,
            nodeId,
        });
        return res.json({
            success: true,
            source: 'helper',
            file: decoded.file,
            pages: decoded.pages,
            ...(decoded.node ? { node: decoded.node } : {}),
        });
    } catch (error) {
        const status = error.code === 'NO_SCHEMA_PACKET' || error.code === 'NO_SCENE_NODES' ? 422 : 400;
        return res.status(status).json({
            success: false,
            code: error.code || 'DECODE_FAILED',
            message: error.message || 'Could not decode Figma session frames.',
        });
    }
});

function figmaAccessError(res, error) {
    const status = error.response?.status;
    if (status === 404) {
        return res.status(404).json({ success: false, message: 'That Figma file was not found. It may have been deleted or moved.' });
    }
    if (status === 403) {
        return res.status(403).json({
            success: false,
            message: 'Figma denied access to that file. Your OAuth token may have expired — disconnect and reconnect Figma from the integrations page, then try again.',
        });
    }
    if (status === 401) {
        return res.status(401).json({
            success: false,
            message: 'Your Figma session expired. Please reconnect Figma from the integrations page.',
        });
    }
    return null;
}

// Convert a Figma API error into a user-friendly response. "Figma not connected"
// becomes a 400; Figma API 401/403/404 are handled by figmaAccessError; anything
// else falls through to the generic 500 handler.
function handleFigmaError(req, res, error) {
    if (error.message === 'Figma not connected') {
        return res.status(400).json({ success: false, message: 'Connect Figma first.' });
    }
    if (figmaAccessError(res, error)) return;
    return sendInternalError(req, res, error, { message: 'Figma API error' });
}

// Pages and top-level frames of a file, with rendered thumbnails, for the
// frame browser (convert to code / link to a task).
router.get('/files/:fileKey/frames', authenticateToken, async (req, res) => {
    const fileKey = parseFigmaFileKey(req.params.fileKey);
    if (!fileKey) {
        return res.status(400).json({ success: false, message: 'Invalid Figma file key.' });
    }

    const loadSavedSnapshotPages = async () => {
        if (typeof FigmaDesignSnapshot.find !== 'function') return null;
        const rows = await FigmaDesignSnapshot.find({ userId: req.userId, fileKey }).sort({ updatedAt: -1 }).lean();
        if (!Array.isArray(rows) || !rows.length) return null;
        const first = rows[0];
        return {
            success: true,
            source: 'snapshots',
            file: {
                key: fileKey,
                name: first.fileName || 'Untitled file',
                thumbnail_url: null,
                last_modified: first.updatedAt || null,
                editorType: null,
            },
            pages: [{
                id: 'saved-snapshots',
                name: 'Saved frames',
                frames: rows.map((row) => ({
                    id: row.nodeId,
                    name: row.nodeName || row.document?.name || row.nodeId,
                    type: row.document?.type || 'FRAME',
                    width: row.document?.absoluteBoundingBox?.width || 0,
                    height: row.document?.absoluteBoundingBox?.height || 0,
                    thumbnailUrl: null,
                })),
            }],
        };
    };

    const noOAuth = req.query.noOAuth === '1' || req.query.helper === '1';

    try {
        if (noOAuth) {
            const snapshotFallback = await loadSavedSnapshotPages().catch(() => null);
            if (snapshotFallback) return res.json(snapshotFallback);
        }

        const integration = await getFigmaIntegration(req.userId);
        const patToken = integration.metadata?.get?.('personalAccessToken');
        if (noOAuth && !patToken) {
            return res.status(400).json({
                success: false,
                code: 'HELPER_REQUIRED',
                message: 'Frames are loaded by the Buildrs Figma Helper extension. Install/reload the extension and keep a signed-in figma.com tab open (or add a Personal Access Token in Integrations).',
            });
        }

        const apiToken = noOAuth ? patToken : integration.getFigmaToken();
        let file;
        try {
            file = await figmaAPI(apiToken, `/files/${encodeURIComponent(fileKey)}?depth=2`);
        } catch (error) {
            const snapshotFallback = await loadSavedSnapshotPages().catch(() => null);
            if (snapshotFallback) return res.json(snapshotFallback);
            if (figmaAccessError(res, error)) return;
            throw error;
        }

        const pages = listPagesAndFrames(file.document);
        pages.forEach((page) => page.frames.forEach((frame) => { frame.thumbnailUrl = null; }));
        if (req.query.thumbnails !== '0') {
            const frameIds = pages.flatMap((page) => page.frames.map((frame) => frame.id)).slice(0, 50);
            try {
                const images = await getNodeImageUrls(apiToken, fileKey, frameIds, { scale: 0.5 });
                pages.forEach((page) => page.frames.forEach((frame) => {
                    frame.thumbnailUrl = images[frame.id] || null;
                }));
            } catch (error) {
                // Thumbnails are cosmetic; the frame list is still usable.
                console.warn('Figma frame thumbnails unavailable:', error.message);
            }
        }

        return res.json({
            success: true,
            file: {
                key: fileKey,
                name: file.name || 'Untitled file',
                thumbnail_url: file.thumbnailUrl || null,
                last_modified: file.lastModified || null,
                editorType: file.editorType || null,
            },
            pages,
        });
    } catch (error) {
        const snapshotFallback = await loadSavedSnapshotPages().catch(() => null);
        if (snapshotFallback) return res.json(snapshotFallback);
        if (error.message === 'Figma not connected') {
            return res.status(400).json({ success: false, message: 'Connect Figma first.' });
        }
        return handleFigmaError(req, res, error);
    }
});


// Get file
router.get('/files/:fileKey', authenticateToken, async (req, res) => {
    try {
        const integration = await getFigmaIntegration(req.userId);
        const { fileKey } = req.params;
        const { geometry = 'paths' } = req.query;
        
        const file = await figmaAPI(integration.getFigmaToken(), `/files/${fileKey}?geometry=${geometry}`);
        res.json({ success: true, file });
    } catch (error) {
        return handleFigmaError(req, res, error);
    }
});

// The user's design library. Files synced by the Buildrs Figma Helper are
// the source of truth (they need no Figma scope). Token/folder discovery is
// only attempted when nothing has been synced yet, for PAT-only users.
router.get('/library', authenticateToken, async (req, res) => {
    try {
        const integration = await Integration.findOne({
            userId: req.userId,
            provider: 'figma',
            isActive: true,
        });

        if (!integration) {
            return res.json({ success: true, connected: false, files: [], helperSyncedAt: null });
        }

        let files = readSavedFigmaFiles(integration);
        if (!files.length) {
            const token = integration.getFigmaToken?.();
            if (token) {
                files = await fetchAllFiles(token).catch(() => []);
            }
        }

        return res.json({
            success: true,
            connected: true,
            files,
            helperSyncedAt: integration.metadata?.get?.('helperSyncedAt') || null,
            message: files.length
                ? undefined
                : 'Open figma.com in your browser, then click Sync from Figma.',
        });
    } catch (error) {
        if (/Figma (not connected|token expired)/.test(error.message)) {
            return res.json({ success: true, connected: false, files: [], message: error.message });
        }
        const described = describeFigmaError(error);
        return res.status(described.status).json({ success: false, code: described.code, message: described.message });
    }
});

// Store a frame read by the Buildrs Figma Helper in the user's own Figma tab.
// This is what makes opening a design, converting it to code, and handing a
// frame to an agent work without any Figma OAuth file scope.
router.post('/snapshots', authenticateToken, async (req, res) => {
    try {
        const fileKey = parseFigmaFileKey(req.body?.fileKey);
        if (!fileKey) {
            return res.status(400).json({ success: false, message: 'Send a valid Figma file key from the helper.' });
        }

        const snapshot = await saveDesignSnapshot(req.userId, {
            fileKey,
            nodeId: req.body?.nodeId,
            nodeName: req.body?.nodeName,
            fileName: req.body?.fileName,
            node: req.body?.node,
        });

        return res.json({
            success: true,
            fileKey,
            nodeId: snapshot.nodeId,
            nodeName: snapshot.nodeName,
            bytes: Buffer.byteLength(JSON.stringify(snapshot.document || {})),
            updatedAt: snapshot.updatedAt,
        });
    } catch (error) {
        if (error.statusCode === 400) {
            return res.status(400).json({ success: false, message: error.message });
        }
        return handleFigmaError(req, res, error);
    }
});

// Get file nodes
router.get('/files/:fileKey/nodes', authenticateToken, async (req, res) => {
    try {
        const integration = await getFigmaIntegration(req.userId);
        const { fileKey } = req.params;
        const { ids } = req.query; // Comma-separated node IDs
        
        const nodes = await figmaAPI(integration.getFigmaToken(), `/files/${fileKey}/nodes?ids=${ids}`);
        res.json({ success: true, nodes });
    } catch (error) {
        return handleFigmaError(req, res, error);
    }
});

// Get file images
router.get('/images/:fileKey', authenticateToken, async (req, res) => {
    try {
        const integration = await getFigmaIntegration(req.userId);
        const { fileKey } = req.params;
        const { ids, scale = 1, format = 'png' } = req.query;
        
        const images = await figmaAPI(integration.getFigmaToken(), `/images/${fileKey}?ids=${ids}&scale=${scale}&format=${format}`);
        res.json({ success: true, images });
    } catch (error) {
        return handleFigmaError(req, res, error);
    }
});

// Get file versions
router.get('/files/:fileKey/versions', authenticateToken, async (req, res) => {
    try {
        const integration = await getFigmaIntegration(req.userId);
        const { fileKey } = req.params;
        
        const versions = await figmaAPI(integration.getFigmaToken(), `/files/${fileKey}/versions`);
        res.json({ success: true, versions: versions.versions });
    } catch (error) {
        return handleFigmaError(req, res, error);
    }
});

// Get file comments
router.get('/files/:fileKey/comments', authenticateToken, async (req, res) => {
    try {
        const integration = await getFigmaIntegration(req.userId);
        const { fileKey } = req.params;
        
        const comments = await figmaAPI(integration.getFigmaToken(), `/files/${fileKey}/comments`);
        res.json({ success: true, comments: comments.comments });
    } catch (error) {
        return handleFigmaError(req, res, error);
    }
});

// Post comment
router.post('/files/:fileKey/comments', authenticateToken, async (req, res) => {
    try {
        const integration = await getFigmaIntegration(req.userId);
        const { fileKey } = req.params;
        const { message, client_meta } = req.body;
        
        const comment = await figmaAPI(integration.getFigmaToken(), `/files/${fileKey}/comments`, 'POST', { message, client_meta });
        res.json({ success: true, comment });
    } catch (error) {
        return handleFigmaError(req, res, error);
    }
});

// Get team projects
router.get('/teams/:teamId/projects', authenticateToken, async (req, res) => {
    try {
        const integration = await getFigmaIntegration(req.userId);
        const { teamId } = req.params;
        
        const projects = await figmaAPI(integration.getFigmaToken(), `/teams/${teamId}/projects`);
        res.json({ success: true, projects: projects.projects });
    } catch (error) {
        return handleFigmaError(req, res, error);
    }
});

// Get project files
router.get('/projects/:projectId/files', authenticateToken, async (req, res) => {
    try {
        const integration = await getFigmaIntegration(req.userId);
        const { projectId } = req.params;
        
        const files = await figmaAPI(integration.getFigmaToken(), `/projects/${projectId}/files`);
        res.json({ success: true, files: files.files });
    } catch (error) {
        return handleFigmaError(req, res, error);
    }
});

// Get component
router.get('/components/:key', authenticateToken, async (req, res) => {
    try {
        const integration = await getFigmaIntegration(req.userId);
        const { key } = req.params;
        
        const component = await figmaAPI(integration.getFigmaToken(), `/components/${key}`);
        res.json({ success: true, component: component.meta });
    } catch (error) {
        return handleFigmaError(req, res, error);
    }
});

// Get component sets
router.get('/component_sets/:key', authenticateToken, async (req, res) => {
    try {
        const integration = await getFigmaIntegration(req.userId);
        const { key } = req.params;
        
        const componentSet = await figmaAPI(integration.getFigmaToken(), `/component_sets/${key}`);
        res.json({ success: true, componentSet: componentSet.meta });
    } catch (error) {
        return handleFigmaError(req, res, error);
    }
});

// Get styles
router.get('/styles/:key', authenticateToken, async (req, res) => {
    try {
        const integration = await getFigmaIntegration(req.userId);
        const { key } = req.params;
        
        const style = await figmaAPI(integration.getFigmaToken(), `/styles/${key}`);
        res.json({ success: true, style: style.meta });
    } catch (error) {
        return handleFigmaError(req, res, error);
    }
});

const pkceStore = require('../utils/pkceStore');

// ===== OAUTH / CONFIGURATION =====

/**
 * @swagger
 * /api/figma/connect:
 *   get:
 *     summary: Start Figma OAuth flow
 *     tags:
 *       - Figma API
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Returns Figma authorization URL
 *       401:
 *         description: Unauthorized
 */
router.get('/connect', authenticateToken, async (req, res) => {
    // Figma requires PKCE: generate a code_verifier and its SHA-256 code_challenge
    const codeVerifier = crypto.randomBytes(32).toString('base64url');
    const codeChallenge = crypto
        .createHash('sha256')
        .update(codeVerifier)
        .digest('base64url');

    // Store the verifier so /callback can retrieve it using the same state (userId)
    await pkceStore.set(req.userId, codeVerifier);

    const authUrl = buildFigmaAuthorizeUrl({
        clientId: process.env.FIGMA_CLIENT_ID,
        redirectUri: figmaCallbackUrl(),
        state: createStateToken(req.userId), // signed state token prevents session fixation
        codeChallenge
    });

    res.json({
        success: true,
        authUrl
    });
});

/**
 * @swagger
 * /api/figma/callback:
 *   get:
 *     summary: Figma OAuth callback
 *     tags:
 *       - Figma API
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
 *         description: Figma connected successfully
 *       400:
 *         description: Missing code, state, or expired PKCE verifier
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

        // Redis consumes the verifier atomically on read when configured.
        const codeVerifier = await pkceStore.get(userId);
        if (!codeVerifier) {
            return res.status(400).json({ success: false, message: 'PKCE verifier expired or missing. Please reconnect.' });
        }
        await pkceStore.delete(userId); // no-op when the read already consumed it

        // Figma requires Basic Auth (client_id:client_secret base64-encoded) for token exchange
        const basicAuth = Buffer.from(
            `${process.env.FIGMA_CLIENT_ID}:${process.env.FIGMA_CLIENT_SECRET}`
        ).toString('base64');

        const tokenResponse = await axios.post(
            'https://api.figma.com/v1/oauth/token',
            new URLSearchParams({
                redirect_uri: figmaCallbackUrl(),
                code,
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

        const { access_token, refresh_token, expires_in } = tokenResponse.data;

        if (!access_token) {
            return res.status(500).json({ success: false, message: 'Token exchange failed' });
        }

        // Fetch Figma user info to store alongside the integration
        const meResponse = await axios.get('https://api.figma.com/v1/me', {
            headers: { 'Authorization': `Bearer ${access_token}` },
            timeout: 15000
        });

        await Integration.findOneAndUpdate(
            { userId, provider: 'figma' },
            {
                userId,
                provider: 'figma',
                accessToken: access_token,
                refreshToken: refresh_token,
                expiresAt: new Date(Date.now() + expires_in * 1000),
                isActive: true,
                providerEmail: meResponse.data.email,
                providerUserId: String(meResponse.data.id || ''),
                providerUsername: meResponse.data.handle || '',
            },
            { upsert: true, returnDocument: 'after' }
        );

        // Redirect back to your frontend settings page
        res.redirect(`${process.env.FRONTEND_URL}/integrations?figma=connected`);
    } catch (error) {
        console.error('Figma OAuth callback error:', error.response?.data || error.message);
        res.status(500).json({ success: false, message: 'Figma connection failed' });
    }
});

/**
 * @swagger
 * /api/figma/status:
 *   get:
 *     summary: Check Figma connection status
 *     tags:
 *       - Figma API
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
            provider: 'figma',
            isActive: true
        });

        res.json({
            success: true,
            connected: !!integration,
            account: integration
                ? (integration.providerEmail || integration.providerUsername || null)
                : null,
            hasPat: integration ? Boolean(integration.personalAccessToken) : false,
        });
    } catch (error) {
        return handleFigmaError(req, res, error);
    }
});

/**
 * @swagger
 * /api/figma/disconnect:
 *   delete:
 *     summary: Disconnect Figma integration
 *     tags:
 *       - Figma API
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
        // Delete the row (and the encrypted OAuth tokens + PAT) rather than
        // only flipping isActive: a "disconnected" integration must not leave a
        // still-valid provider secret at rest.
        await Integration.findOneAndDelete({ userId: req.userId, provider: 'figma' });

        res.json({ success: true, message: 'Figma disconnected' });
    } catch (error) {
        return handleFigmaError(req, res, error);
    }
});

// Save a Figma Personal Access Token. PATs have full read access with no
// scope restrictions, bypassing OAuth scope issues entirely.
router.post('/personal-access-token', authenticateToken, async (req, res) => {
    try {
        const { token } = req.body;
        if (!token || typeof token !== 'string') {
            return res.status(400).json({ success: false, message: 'Personal access token is required.' });
        }

        const integration = await Integration.findOne({ userId: req.userId, provider: 'figma' });
        if (!integration) {
            return res.status(400).json({ success: false, message: 'Connect Figma first.' });
        }

        integration.personalAccessToken = token.trim();
        if (typeof integration.markModified === 'function') integration.markModified('personalAccessToken');
        await integration.save();

        return res.json({ success: true, message: 'Personal access token saved.' });
    } catch (error) {
        return handleFigmaError(req, res, error);
    }
});

// ===== FIGMA PLUGIN (Option B: "Send to Buildrs") =====
//
// The plugin runs inside Figma and pushes the open file + selected frames
// here. It authenticates with a per-user plugin token (`bfp_<userId>_<secret>`)
// generated on the Buildrs Figma page; only its SHA-256 hash is stored.
// Design data is still read through the user's own Figma token, so the plugin
// cannot reach files the user can't open.

const PLUGIN_TOKEN_RE = /^bfp_([a-f0-9]{24})_([A-Za-z0-9_-]{32,})$/;

function hashPluginToken(token) {
    return crypto.createHash('sha256').update(String(token)).digest('hex');
}

async function authenticatePluginToken(req, res, next) {
    try {
        const header = String(req.headers.authorization || '');
        const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
        const match = token.match(PLUGIN_TOKEN_RE);
        if (!match) {
            return res.status(401).json({ success: false, message: 'Invalid Buildrs plugin token. Generate a new one on the Buildrs Figma page.' });
        }

        const integration = await Integration.findOne({ userId: match[1], provider: 'figma', isActive: true });
        const storedHash = integration?.metadata?.get?.('pluginTokenHash');
        const presented = Buffer.from(hashPluginToken(token), 'hex');
        const expected = storedHash ? Buffer.from(String(storedHash), 'hex') : null;
        if (!expected || expected.length !== presented.length || !crypto.timingSafeEqual(expected, presented)) {
            return res.status(401).json({ success: false, message: 'This plugin token was revoked or replaced. Generate a new one on the Buildrs Figma page.' });
        }

        req.userId = match[1];
        req.figmaIntegration = integration;
        return next();
    } catch (error) {
        return handleFigmaError(req, res, error);
    }
}

// Generate (or rotate) the plugin token.
router.post('/plugin/token', authenticateToken, async (req, res) => {
    try {
        const integration = await Integration.findOne({ userId: req.userId, provider: 'figma', isActive: true });
        if (!integration) {
            return res.status(400).json({ success: false, message: 'Connect Figma first.' });
        }
        const token = `bfp_${String(req.userId)}_${crypto.randomBytes(32).toString('base64url')}`;
        if (!integration.metadata) integration.metadata = new Map();
        integration.metadata.set('pluginTokenHash', hashPluginToken(token));
        integration.metadata.set('pluginTokenCreatedAt', new Date().toISOString());
        if (typeof integration.markModified === 'function') integration.markModified('metadata');
        await integration.save();
        return res.json({ success: true, token });
    } catch (error) {
        return handleFigmaError(req, res, error);
    }
});

router.get('/plugin/status', authenticateToken, async (req, res) => {
    try {
        const integration = await Integration.findOne({ userId: req.userId, provider: 'figma', isActive: true });
        const createdAt = integration?.metadata?.get?.('pluginTokenCreatedAt') || null;
        return res.json({
            success: true,
            paired: Boolean(integration?.metadata?.get?.('pluginTokenHash')),
            createdAt,
            lastPushAt: integration?.metadata?.get?.('pluginLastPushAt') || null,
        });
    } catch (error) {
        return handleFigmaError(req, res, error);
    }
});

router.delete('/plugin/token', authenticateToken, async (req, res) => {
    try {
        const integration = await Integration.findOne({ userId: req.userId, provider: 'figma', isActive: true });
        if (integration?.metadata) {
            integration.metadata.delete('pluginTokenHash');
            integration.metadata.delete('pluginTokenCreatedAt');
            integration.metadata.delete('pluginLastPushAt');
            if (typeof integration.markModified === 'function') integration.markModified('metadata');
            await integration.save();
        }
        return res.json({ success: true, paired: false });
    } catch (error) {
        return handleFigmaError(req, res, error);
    }
});

// Plugin handshake: confirms the token and who it belongs to.
router.get('/plugin/me', authenticatePluginToken, async (req, res) => {
    const integration = req.figmaIntegration;
    return res.json({
        success: true,
        account: integration.providerEmail || integration.providerUsername || null,
        frontendUrl: String(process.env.FRONTEND_URL || '').replace(/\/+$/, '') || null,
    });
});

// Receive the open file (and current selection) from the plugin.
router.post('/plugin/push', authenticatePluginToken, async (req, res) => {
    try {
        const integration = await getFigmaIntegration(req.userId);
        const fileKey = parseFigmaFileKey(req.body?.fileKey) || parseFigmaFileKey(req.body?.fileUrl);
        if (!fileKey) {
            return res.status(400).json({
                success: false,
                code: 'FILE_KEY_REQUIRED',
                message: 'Buildrs needs this file\'s link once. In Figma choose Share → Copy link and paste it into the plugin.',
            });
        }

        let file;
        try {
            file = await figmaAPI(integration.getFigmaToken(), `/files/${encodeURIComponent(fileKey)}?depth=1`);
        } catch (error) {
            if (figmaAccessError(res, error)) return;
            throw error;
        }

        const selection = sanitizeSelection(req.body?.selection);
        const pushedAt = new Date().toISOString();
        const existing = readSavedFigmaFiles(integration).find((saved) => saved.key === fileKey);
        const saved = toSavedFigmaFile(file, fileKey, {
            addedAt: existing?.addedAt || pushedAt,
            source: 'plugin',
            selection,
            pushedAt,
        });
        integration.metadata = integration.metadata || new Map();
        integration.metadata.set('pluginLastPushAt', pushedAt);
        await saveFigmaFiles(integration, [saved]);

        const frontend = String(process.env.FRONTEND_URL || '').replace(/\/+$/, '');
        const params = new URLSearchParams({ file: fileKey });
        if (selection[0]?.id) params.set('node', selection[0].id);
        return res.json({
            success: true,
            file: saved,
            openUrl: frontend ? `${frontend}/figma?${params.toString()}` : null,
        });
    } catch (error) {
        if (error.message === 'Figma not connected') {
            return res.status(400).json({ success: false, message: 'Connect Figma in Buildrs first.' });
        }
        return handleFigmaError(req, res, error);
    }
});

module.exports = router;
// Exposed for unit tests (route parsing is pure and has no Express deps).
module.exports.parseFigmaFileKey = parseFigmaFileKey;
