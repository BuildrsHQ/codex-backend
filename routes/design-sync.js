const { sendInternalError } = require('../utils/httpErrors');
const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const { authenticateToken } = require('../middleware/auth');
const DesignSyncSession = require('../models/DesignSyncSession');
const CodeFile = require('../models/CodeFile');
const Integration = require('../models/Integration');
const { parseFigmaNode, extractCodeDesignValues, computeParity } = require('../utils/designParity');
const realtimeBus = require('../utils/realtimeBus');
const { userIsCompanyMember, assertFileAccess } = require('../middleware/workspaceAccess');
const crypto = require('crypto');
const axios = require('axios');

// A design-sync session belongs to its creator and, when workspace-scoped, to
// that workspace's members. Anyone else must never see it (IDOR: REST reads and
// parity writes previously keyed only on the guessable/leakable sessionId).
async function canAccessSession(session, userId) {
    if (!session || !userId) return false;
    if (session.createdBy && String(session.createdBy) === String(userId)) return true;
    if (session.companyId && await userIsCompanyMember(session.companyId, userId)) return true;
    return false;
}

// Returns the session only when the caller may access it; otherwise sends 404
// (never 403, so a foreign session id does not reveal that the id exists).
async function loadAccessibleSession(req, res) {
    const session = await DesignSyncSession.findOne({ sessionId: req.params.sessionId });
    if (!session || !(await canAccessSession(session, req.userId))) {
        res.status(404).json({ success: false, message: 'Session not found' });
        return null;
    }
    return session;
}

async function getFigmaNode(userId, fileKey, nodeId) {
    const integration = await Integration.findOne({ userId, provider: 'figma', isActive: true });
    if (!integration) return null;
    const resp = await axios.get(
        `https://api.figma.com/v1/files/${fileKey}/nodes?ids=${encodeURIComponent(nodeId)}`,
        { headers: { Authorization: `Bearer ${integration.accessToken}` }, timeout: 20000 }
    );
    return resp.data.nodes?.[nodeId] || null;
}

/**
 * @swagger
 * /api/collaboration/design-sync:
 *   post:
 *     summary: Create a Live Design-Code Split View session
 *     tags:
 *       - Design Sync
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               companyId: { type: string }
 *               figmaFileKey: { type: string }
 *               nodeId: { type: string }
 *               codeFileId: { type: string }
 *               codeLanguage: { type: string }
 *     responses:
 *       201:
 *         description: Design sync session created
 */
router.post('/', authenticateToken, async (req, res) => {
    try {
        const { companyId, figmaFileKey, nodeId, codeFileId, codeLanguage } = req.body;

        // Tenant isolation: a session may only be bound to a workspace the
        // caller belongs to and a code file the caller can read. Without this,
        // any user could stamp arbitrary companyId/codeFileId onto their row.
        if (companyId) {
            if (!mongoose.isValidObjectId(companyId) || !(await userIsCompanyMember(companyId, req.userId))) {
                return res.status(403).json({ success: false, message: 'Workspace access denied' });
            }
        }
        if (codeFileId) {
            if (!mongoose.isValidObjectId(codeFileId)) {
                return res.status(400).json({ success: false, message: 'Invalid codeFileId' });
            }
            const file = await CodeFile.findById(codeFileId);
            if (!(await assertFileAccess(file, req.userId, res))) return;
        }

        const session = await DesignSyncSession.create({
            sessionId: `ds_${crypto.randomBytes(8).toString('hex')}`,
            companyId: companyId || null,
            createdBy: req.userId,
            figmaFileKey: figmaFileKey || null,
            nodeId: nodeId || null,
            codeFileId: codeFileId || null,
            codeLanguage: codeLanguage || 'plaintext'
        });
        res.status(201).json({
            success: true,
            session: {
                sessionId: session.sessionId,
                figmaFileKey: session.figmaFileKey,
                nodeId: session.nodeId,
                codeFileId: session.codeFileId,
                parity: session.parity
            }
        });
    } catch (error) {
        console.error('Create design sync error:', error);
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/collaboration/design-sync/{sessionId}:
 *   get:
 *     summary: Get a design sync session
 *     tags:
 *       - Design Sync
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: sessionId
 *         in: path
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Session details
 */
router.get('/:sessionId', authenticateToken, async (req, res) => {
    try {
        const session = await loadAccessibleSession(req, res);
        if (!session) return;
        res.json({
            success: true,
            session: {
                sessionId: session.sessionId,
                figmaFileKey: session.figmaFileKey,
                nodeId: session.nodeId,
                figmaNodeName: session.figmaNodeName,
                codeFileId: session.codeFileId,
                codeLanguage: session.codeLanguage,
                parity: session.parity,
                status: session.status
            }
        });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/collaboration/design-sync/{sessionId}/parity:
 *   post:
 *     summary: Compute design parity for the current code vs the linked Figma node
 *     tags:
 *       - Design Sync
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: sessionId
 *         in: path
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               code: { type: string }
 *               figmaNode: { type: object }
 *     responses:
 *       200:
 *         description: Parity analysis
 */
router.post('/:sessionId/parity', authenticateToken, async (req, res) => {
    try {
        const session = await loadAccessibleSession(req, res);
        if (!session) return;

        const { code, figmaNode } = req.body || {};
        const codeValues = extractCodeDesignValues(code, session.codeLanguage);

        let figmaValues;
        if (figmaNode) {
            figmaValues = parseFigmaNode(figmaNode);
        } else if (session.figmaFileKey && session.nodeId) {
            const node = await getFigmaNode(req.userId, session.figmaFileKey, session.nodeId);
            if (!node) {
                return res.status(422).json({ success: false, message: 'Figma not connected or node unavailable. Pass figmaNode explicitly.' });
            }
            figmaValues = parseFigmaNode(node);
            session.figmaNodeName = node.name || session.figmaNodeName;
        } else {
            return res.status(400).json({ success: false, message: 'No Figma node linked to this session.' });
        }

        const parity = computeParity(figmaValues, codeValues);
        session.parity = {
            score: parity.score,
            checkedAt: new Date(),
            items: parity.items
        };
        session.codeLanguage = session.codeLanguage || 'plaintext';
        await session.save();

        const payload = { sessionId: session.sessionId, parity: session.parity };
        realtimeBus.emitCollab(`session:${session.sessionId}`, 'design:parity', payload);

        res.json({ success: true, ...payload });
    } catch (error) {
        console.error('Parity compute error:', error);
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/collaboration/design-sync/{sessionId}/parity:
 *   get:
 *     summary: Get the latest parity analysis for a session
 *     tags:
 *       - Design Sync
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: sessionId
 *         in: path
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Latest parity
 */
router.get('/:sessionId/parity', authenticateToken, async (req, res) => {
    try {
        const session = await loadAccessibleSession(req, res);
        if (!session) return;
        res.json({ success: true, parity: session.parity || { score: 0, items: [] } });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

module.exports = router;
