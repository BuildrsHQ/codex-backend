const express = require('express');
const router = express.Router();
const { authenticateToken } = require('../middleware/auth');
const { requireByomTier } = require('../middleware/byomAccess');
const ByomConfig = require('../models/ByomConfig');
const {
    providerList,
    validateApiKey,
    validateOllama,
    publicConfig,
} = require('../utils/byomProviders');
const { sendInternalError } = require('../utils/httpErrors');

function clampModel(model) {
    return typeof model === 'string' && model.trim() ? model.trim().slice(0, 200) : null;
}

/**
 * @swagger
 * /api/byom:
 *   get:
 *     summary: Get the caller's Bring-Your-Own-Model configuration
 *     tags: [BYOM]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Current configuration (never includes the API key)
 *       403:
 *         description: Not available on this tier
 */
router.get('/', authenticateToken, requireByomTier, async (req, res) => {
    try {
        const doc = await ByomConfig.findOne({ userId: req.userId });
        res.json({ success: true, config: publicConfig(doc), providers: providerList() });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/byom/api-key:
 *   post:
 *     summary: Validate and save a cloud provider API key
 *     tags: [BYOM]
 *     security:
 *       - bearerAuth: []
 */
router.post('/api-key', authenticateToken, requireByomTier, async (req, res) => {
    try {
        const { provider, apiKey, model } = req.body || {};
        if (!providerList().includes(provider)) {
            return res.status(400).json({ success: false, message: 'Choose a supported provider.' });
        }

        // Test the key with the provider BEFORE persisting anything.
        const result = await validateApiKey(provider, apiKey);
        if (!result.ok) {
            return res.status(400).json({ success: false, message: result.reason });
        }

        let doc = await ByomConfig.findOne({ userId: req.userId });
        if (!doc) doc = new ByomConfig({ userId: req.userId });
        doc.mode = 'api_key';
        doc.provider = provider;
        doc.apiKey = String(apiKey).trim();
        doc.baseUrl = null;
        doc.model = clampModel(model);
        doc.lastValidatedAt = new Date();
        await doc.save();

        res.json({ success: true, config: publicConfig(doc) });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/byom/ollama:
 *   post:
 *     summary: Validate and save a local Ollama base URL
 *     tags: [BYOM]
 *     security:
 *       - bearerAuth: []
 */
router.post('/ollama', authenticateToken, requireByomTier, async (req, res) => {
    try {
        const { baseUrl, model } = req.body || {};

        // Reachability check before saving.
        const result = await validateOllama(baseUrl);
        if (!result.ok) {
            return res.status(400).json({ success: false, message: result.reason });
        }

        let doc = await ByomConfig.findOne({ userId: req.userId });
        if (!doc) doc = new ByomConfig({ userId: req.userId });
        doc.mode = 'ollama';
        doc.provider = null;
        doc.baseUrl = result.origin;
        doc.model = clampModel(model);
        doc.lastValidatedAt = new Date();
        await doc.save();

        // Switching away from API-key mode must not leave the old key at rest.
        await ByomConfig.updateOne({ userId: req.userId }, { $unset: { apiKey: 1 } });

        res.json({ success: true, config: publicConfig(doc), models: result.models });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/byom:
 *   delete:
 *     summary: Remove the caller's BYOM configuration (and stored key)
 *     tags: [BYOM]
 *     security:
 *       - bearerAuth: []
 */
router.delete('/', authenticateToken, requireByomTier, async (req, res) => {
    try {
        await ByomConfig.findOneAndDelete({ userId: req.userId });
        res.json({ success: true });
    } catch (error) {
        return sendInternalError(req, res, error);
    }
});

module.exports = router;
