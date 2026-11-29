const axios = require('axios');
const DesignToken = require('../models/DesignToken');
const { normalizeNodeId, renderDesignSpec } = require('./figmaDesignSpec');
const { readDesignSnapshot } = require('./figmaSnapshot');

async function refreshFigmaToken(integration) {
    // Figma expects client credentials via HTTP Basic auth on this endpoint.
    const basicAuth = Buffer.from(
        `${process.env.FIGMA_CLIENT_ID}:${process.env.FIGMA_CLIENT_SECRET}`
    ).toString('base64');
    const response = await axios.post(
        'https://api.figma.com/v1/oauth/refresh',
        new URLSearchParams({ refresh_token: integration.refreshToken }),
        {
            headers: {
                'Authorization': `Basic ${basicAuth}`,
                'Content-Type': 'application/x-www-form-urlencoded'
            },
            timeout: 15000
        }
    );
    integration.accessToken = response.data.access_token;
    integration.expiresAt = new Date(Date.now() + response.data.expires_in * 1000);
    await integration.save();
    return integration;
}

async function getFigmaIntegration(userId) {
    const Integration = require('../models/Integration');
    const integration = await Integration.findOne({ userId, provider: 'figma', isActive: true });
    if (!integration) throw new Error('Figma not connected');
    if (integration.expiresAt && new Date() > integration.expiresAt && integration.refreshToken) {
        try {
            return await refreshFigmaToken(integration);
        } catch (error) {
            console.error('Figma token refresh error:', error.response?.data || error.message);
            throw new Error('Figma token expired. Please reconnect.');
        }
    }
    return integration;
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

function extractColorTokens(node, tokens = []) {
    if (!node) return tokens;
    
    if (node.fills) {
        node.fills.forEach(fill => {
            if (fill.type === 'SOLID' && fill.color) {
                const r = Math.round((fill.color.r || 0) * 255);
                const g = Math.round((fill.color.g || 0) * 255);
                const b = Math.round((fill.color.b || 0) * 255);
                const a = fill.color.a ?? 1;
                tokens.push({
                    tokenType: 'color',
                    name: node.name || `color_${tokens.length + 1}`,
                    value: { r, g, b, a, hex: `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}` },
                    mode: fill.visibleMode || 'default'
                });
            }
        });
    }
    
    if (node.effects) {
        node.effects.forEach(effect => {
            if (effect.type === 'DROP_SHADOW' || effect.type === 'INNER_SHADOW') {
                tokens.push({
                    tokenType: 'shadow',
                    name: node.name || `shadow_${tokens.length + 1}`,
                    value: {
                        type: effect.type,
                        color: effect.color ? { r: effect.color.r, g: effect.color.g, b: effect.color.b, a: effect.color.a } : null,
                        offset: effect.offset,
                        radius: effect.radius,
                        spread: effect.spread
                    },
                    mode: 'default'
                });
            }
        });
    }
    
    if (node.cornerRadius !== undefined) {
        tokens.push({
            tokenType: 'borderRadius',
            name: node.name || `radius_${tokens.length + 1}`,
            value: node.cornerRadius,
            mode: 'default'
        });
    }
    
    if (node.children) {
        node.children.forEach(child => extractColorTokens(child, tokens));
    }
    
    return tokens;
}

function extractTypographyTokens(node, tokens = []) {
    if (!node) return tokens;
    
    if (node.style && node.style.fontSize) {
        tokens.push({
            tokenType: 'typography',
            name: node.name || `text_${tokens.length + 1}`,
            value: {
                fontFamily: node.style.fontFamily,
                fontSize: node.style.fontSize,
                fontWeight: node.style.fontWeight,
                lineHeight: node.style.lineHeight,
                letterSpacing: node.style.letterSpacing,
                textAlign: node.style.textAlignHorizontal
            },
            mode: 'default'
        });
    }
    
    if (node.children) {
        node.children.forEach(child => extractTypographyTokens(child, tokens));
    }
    
    return tokens;
}

function extractSpacingTokens(node, tokens = []) {
    if (!node) return tokens;
    
    if (node.absoluteBoundingBox && node.absoluteRenderBounds) {
        tokens.push({
            tokenType: 'spacing',
            name: node.name || `spacing_${tokens.length + 1}`,
            value: {
                width: node.absoluteBoundingBox.width,
                height: node.absoluteBoundingBox.height,
                padding: node.padding || null
            },
            mode: 'default'
        });
    }
    
    if (node.children) {
        node.children.forEach(child => extractSpacingTokens(child, tokens));
    }
    
    return tokens;
}

async function ingestDesignTokens(userId, fileKey, nodeId = null) {
    const integration = await getFigmaIntegration(userId);
    const file = await figmaAPI(integration.accessToken, `/files/${fileKey}?geometry=paths`);
    
    if (!file.document) {
        throw new Error('Invalid Figma file response');
    }
    
    const targetNode = nodeId 
        ? file.document.children?.find(n => n.id === nodeId) || file.document
        : file.document;
    
    const colorTokens = extractColorTokens(targetNode);
    const typographyTokens = extractTypographyTokens(targetNode);
    const spacingTokens = extractSpacingTokens(targetNode);
    
    const allTokens = [...colorTokens, ...typographyTokens, ...spacingTokens];

    const tokenKey = token => JSON.stringify([token.name, token.tokenType]);
    const tokenFilters = [...new Map(
        allTokens.map(token => [tokenKey(token), { name: token.name, tokenType: token.tokenType }])
    ).values()];
    const existingTokens = tokenFilters.length
        ? await DesignToken.find({
            userId,
            figmaFileId: fileKey,
            $or: tokenFilters
        })
        : [];
    const tokensByKey = new Map();
    for (const token of existingTokens) {
        const key = tokenKey(token);
        if (!tokensByKey.has(key)) tokensByKey.set(key, token);
    }
    const savedTokens = [];
    for (const token of allTokens) {
        const key = tokenKey(token);
        const existing = tokensByKey.get(key);
        
        if (existing) {
            existing.value = token.value;
            existing.mode = token.mode;
            await existing.save();
            savedTokens.push(existing);
        } else {
            const created = await DesignToken.create({
                userId,
                figmaFileId: fileKey,
                figmaFileKey: fileKey,
                figmaNodeId: nodeId,
                ...token
            });
            tokensByKey.set(key, created);
            savedTokens.push(created);
        }
    }
    
    return savedTokens;
}

async function getDesignTokensForAI(userId, fileKey, contextType = 'codegen') {
    const tokens = await DesignToken.find({
        userId,
        figmaFileId: fileKey
    }).sort({ tokenType: 1, usageCount: -1 });
    
    const grouped = {
        colors: tokens.filter(t => t.tokenType === 'color'),
        typography: tokens.filter(t => t.tokenType === 'typography'),
        spacing: tokens.filter(t => t.tokenType === 'spacing'),
        shadows: tokens.filter(t => t.tokenType === 'shadow'),
        borderRadius: tokens.filter(t => t.tokenType === 'borderRadius'),
        components: tokens.filter(t => t.tokenType === 'component'),
        variables: tokens.filter(t => t.tokenType === 'variable')
    };
    
    if (contextType === 'codegen') {
        return {
            designSystem: {
                colors: grouped.colors.map(t => ({ name: t.name, value: t.value })),
                typography: grouped.typography.map(t => ({ name: t.name, value: t.value })),
                spacing: grouped.spacing.map(t => ({ name: t.name, value: t.value })),
                shadows: grouped.shadows.map(t => ({ name: t.name, value: t.value })),
                borderRadius: grouped.borderRadius.map(t => ({ name: t.name, value: t.value }))
            },
            tokenCount: tokens.length
        };
    }
    
    return grouped;
}

async function recordTokenUsage(userId, fileKey, tokenName) {
    const token = await DesignToken.findOne({ userId, figmaFileId: fileKey, name: tokenName });
    if (token) {
        token.usageCount += 1;
        token.lastUsedAt = new Date();
        await token.save();
    }
}

/**
 * Walk a Figma node tree and produce a lightweight component/layout summary
 * suitable for AI code generation.  Each entry contains the node name, type,
 * bounding box, and any fills / typography / border-radius that can be
 * extracted inline.
 */
function summarizeNodeTree(node, depth = 0, maxDepth = 5) {
    if (!node || depth > maxDepth) return null;

    const summary = {
        id: node.id || null,
        name: node.name || null,
        type: node.type || null,
        depth
    };

    if (node.absoluteBoundingBox) {
        summary.boundingBox = {
            x: Math.round(node.absoluteBoundingBox.x || 0),
            y: Math.round(node.absoluteBoundingBox.y || 0),
            width: Math.round(node.absoluteBoundingBox.width || 0),
            height: Math.round(node.absoluteBoundingBox.height || 0)
        };
    }

    // Inline fills (solid colors only for brevity)
    if (Array.isArray(node.fills)) {
        const solidFills = node.fills.filter(f => f && f.type === 'SOLID' && f.color);
        if (solidFills.length > 0) {
            summary.fills = solidFills.map(f => {
                const c = f.color;
                const r = Math.round((c.r || 0) * 255);
                const g = Math.round((c.g || 0) * 255);
                const b = Math.round((c.b || 0) * 255);
                return { hex: `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`, opacity: c.a ?? 1 };
            });
        }
    }

    // Inline typography
    if (node.style && (node.style.fontSize || node.style.fontFamily)) {
        summary.typography = {
            fontFamily: node.style.fontFamily || null,
            fontSize: node.style.fontSize || null,
            fontWeight: node.style.fontWeight || null,
            lineHeight: node.style.lineHeight || null,
            letterSpacing: node.style.letterSpacing || null,
            textAlign: node.style.textAlignHorizontal || null
        };
    }

    // Border radius
    if (node.cornerRadius !== undefined && node.cornerRadius !== null) {
        summary.borderRadius = node.cornerRadius;
    }

    // Layout hints
    if (node.layoutMode) {
        summary.layout = {
            mode: node.layoutMode,
            gap: node.itemSpacing || null,
            padding: {
                top: node.paddingTop || null,
                right: node.paddingRight || null,
                bottom: node.paddingBottom || null,
                left: node.paddingLeft || null
            }
        };
    }

    // Component metadata
    if (node.componentId || node.componentKey) {
        summary.component = {
            id: node.componentId || null,
            key: node.componentKey || null,
            name: node.componentName || null
        };
    }

    // Recurse into children
    if (Array.isArray(node.children) && node.children.length > 0) {
        summary.children = node.children
            .map(child => summarizeNodeTree(child, depth + 1, maxDepth))
            .filter(Boolean);
    }

    return summary;
}

// A snapshot read from the user's browser wins while it is recent; after that
// the live API wins, with the snapshot as a fallback if the token cannot read
// the file (no PAT, missing file scope, expired connection).
const SNAPSHOT_PREFER_MS = 12 * 60 * 60 * 1000;

function contextFromRootNode({ fileKey, nodeId, rootNode, fileMeta, tokensResult, contextType, designSpec }) {
    // Summarise the node tree for AI consumption
    const nodeTree = rootNode ? summarizeNodeTree(rootNode) : null;

    // Build a flat component list (top-level components / instances)
    const components = [];
    function collectComponents(node) {
        if (!node) return;
        if (node.type === 'COMPONENT' || node.type === 'COMPONENT_SET' || node.type === 'INSTANCE') {
            components.push({
                id: node.id,
                name: node.name,
                type: node.type,
                componentKey: node.componentKey || node.componentId || null
            });
        }
        if (Array.isArray(node.children)) {
            node.children.forEach(collectComponents);
        }
    }
    if (rootNode) collectComponents(rootNode);

    const context = {
        fileKey,
        nodeId: nodeId || null,
        nodeName: rootNode?.name || null,
        file: fileMeta,
        fetchedAt: new Date().toISOString(),
        nodeTree,
        // Exact, line-per-layer spec (dimensions, layout, colors, text) the
        // model can implement against without guessing.
        designSpec: designSpec || (nodeId && rootNode ? renderDesignSpec(rootNode) : null),
        designSystem: tokensResult.designSystem || tokensResult,
        tokenCount: tokensResult.tokenCount || 0,
        components,
        componentCount: components.length
    };

    // For 'audit' context type, include the raw grouped tokens as well
    if (contextType === 'audit') {
        context.rawTokens = tokensResult;
    }

    return context;
}

async function liveDesignContext(userId, fileKey, nodeId, contextType) {
    const integration = await getFigmaIntegration(userId);

    // 1. Fetch the live Figma file/node structure
    const endpoint = nodeId
        ? `/files/${fileKey}/nodes?ids=${encodeURIComponent(nodeId)}`
        : `/files/${fileKey}?geometry=paths`;
    const fileData = await figmaAPI(integration.accessToken, endpoint);

    // Normalise: the /nodes endpoint returns { nodes: { [id]: { document } } }
    // while the /files endpoint returns { document, components, styles, ... }
    let rootNode = null;
    let fileMeta = {};

    if (fileData.nodes && nodeId) {
        const nodeEntry = fileData.nodes[nodeId];
        rootNode = nodeEntry?.document || null;
        fileMeta = {
            name: fileData.name || null,
            lastModified: fileData.lastModified || null,
            version: fileData.version || null
        };
    } else if (fileData.document) {
        rootNode = nodeId
            ? (fileData.document.children?.find(c => c.id === nodeId) || fileData.document)
            : fileData.document;
        fileMeta = {
            name: fileData.name || null,
            lastModified: fileData.lastModified || null,
            version: fileData.version || null,
            editorType: fileData.editorType || null
        };
    }

    // 2. Retrieve stored design tokens
    const tokensResult = await getDesignTokensForAI(userId, fileKey, contextType);

    return contextFromRootNode({ fileKey, nodeId, rootNode, fileMeta, tokensResult, contextType });
}

/**
 * Unified design context for a file/frame.
 *
 * The Buildrs Figma Helper can push a frame read with the user's own Figma
 * session, so a recent snapshot is used as-is — no REST call, no OAuth file
 * scope required. When no snapshot exists the live API is used, and when the
 * live API fails an older snapshot is still better than nothing.
 *
 * @param {string} userId   - Authenticated user ID
 * @param {string} fileKey  - Figma file key
 * @param {string|null} nodeId - Optional Figma node ID to scope the context
 * @param {string} contextType - 'codegen' (default) or 'audit'
 * @returns {Promise<object>} Unified design context
 */
async function getDesignContext(userId, fileKey, rawNodeId = null, contextType = 'codegen') {
    const nodeId = rawNodeId ? (normalizeNodeId(rawNodeId) || rawNodeId) : null;

    let snapshot = null;
    if (nodeId) {
        try {
            snapshot = await readDesignSnapshot(userId, fileKey, nodeId);
        } catch (error) {
            snapshot = null;
        }
    }

    const snapshotIsFresh = snapshot
        && Date.now() - new Date(snapshot.updatedAt).getTime() < SNAPSHOT_PREFER_MS;

    const fromSnapshot = async () => {
        const tokensResult = await getDesignTokensForAI(userId, fileKey, contextType);
        return contextFromRootNode({
            fileKey,
            nodeId,
            rootNode: snapshot.document,
            fileMeta: { name: snapshot.fileName || null, lastModified: snapshot.updatedAt || null },
            tokensResult,
            contextType,
            designSpec: snapshot.designSpec || null
        });
    };

    if (snapshot && snapshotIsFresh) return fromSnapshot();

    try {
        return await liveDesignContext(userId, fileKey, nodeId, contextType);
    } catch (error) {
        if (!snapshot) throw error;
        console.warn('Live Figma read failed, using the helper snapshot:', error.message);
        return fromSnapshot();
    }
}

// Rendered PNG URLs for nodes (short-lived Figma CDN links).
async function getNodeImageUrls(accessToken, fileKey, nodeIds, { scale = 1, format = 'png' } = {}) {
    const ids = [...new Set((nodeIds || []).filter(Boolean))].slice(0, 50);
    if (!ids.length) return {};
    const data = await figmaAPI(
        accessToken,
        `/images/${encodeURIComponent(fileKey)}?ids=${encodeURIComponent(ids.join(','))}&scale=${scale}&format=${format}`
    );
    return data?.images || {};
}

/**
 * Design context for an AI agent implementing a task linked to a Figma frame.
 * Returns a plain, serialisable object (stored on AgentExecution snapshots).
 */
async function buildFigmaTaskContext(userId, { fileKey, nodeId }) {
    if (!fileKey) return null;
    const context = await getDesignContext(userId, fileKey, nodeId || null, 'codegen');
    let imageUrl = null;
    if (context.nodeId) {
        try {
            const integration = await getFigmaIntegration(userId);
            const images = await getNodeImageUrls(integration.accessToken, fileKey, [context.nodeId], { scale: 1 });
            imageUrl = images[context.nodeId] || null;
        } catch (error) {
            console.warn('Figma frame image unavailable:', error.message);
        }
    }
    return {
        fileKey,
        fileName: context.file?.name || null,
        nodeId: context.nodeId,
        nodeName: context.nodeName,
        imageUrl,
        designSpec: context.designSpec || null,
        designSystem: context.designSystem || null,
        components: (context.components || []).slice(0, 40),
        fetchedAt: context.fetchedAt,
    };
}

// Prompt block for the agent. Kept here so codegen and agents share wording.
function toFigmaPromptBlock(figmaContext) {
    if (!figmaContext) return '';
    const lines = [
        'FIGMA DESIGN (implement this exactly; it is the visual source of truth)',
        `File: ${figmaContext.fileName || 'Figma file'} (key ${figmaContext.fileKey})`,
        figmaContext.nodeId ? `Frame: ${figmaContext.nodeName || 'frame'} (node ${figmaContext.nodeId})` : 'Frame: whole file',
        figmaContext.imageUrl ? `Rendered frame preview: ${figmaContext.imageUrl}` : '',
        'Rules: match dimensions, spacing, auto-layout direction/gap/padding, colors (hex), radii, shadows, font family/size/weight/line-height, and the exact text content. Coordinates are relative to the frame origin. Use responsive layout (flex/grid) that reproduces the auto-layout, not absolute positioning, unless a layer is marked absolute.',
    ].filter(Boolean);
    const colors = figmaContext.designSystem?.colors;
    if (Array.isArray(colors) && colors.length) {
        lines.push('', 'Design tokens (colors):');
        colors.slice(0, 40).forEach((c) => {
            const value = typeof c?.value === 'object' ? JSON.stringify(c.value) : (c?.value ?? '');
            lines.push(`  - ${c?.name || c}: ${value}`.trimEnd());
        });
    }
    if (figmaContext.designSpec) {
        lines.push('', 'Layer spec (indented = nested):', figmaContext.designSpec);
    }
    return lines.join('\n');
}

module.exports = {
    getFigmaIntegration,
    refreshFigmaToken,
    getNodeImageUrls,
    buildFigmaTaskContext,
    toFigmaPromptBlock,
    figmaAPI,
    ingestDesignTokens,
    getDesignTokensForAI,
    getDesignContext,
    recordTokenUsage,
    extractColorTokens,
    extractTypographyTokens,
    extractSpacingTokens,
    summarizeNodeTree
};
