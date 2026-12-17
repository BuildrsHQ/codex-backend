const { sendInternalError } = require('../utils/httpErrors');
const express = require('express');
const { aiChatLimiter } = require('../middleware/rateLimits');
const router = express.Router();
const jwt = require('jsonwebtoken');
const aiService = require('../utils/aiService');
const aiRouterService = require('../utils/aiRouterService');
const localBridge = require('../utils/localBridge');
const githubService = require('../utils/githubService');
const AIPairSession = require('../models/AIPairSession');
const ChatMessage = require('../models/ChatMessage');
const CodeChange = require('../models/CodeChange');
const AgentExecution = require('../models/AgentExecution');
const Subscription = require('../models/Subscription');
const CreditPoolService = require('../utils/creditPoolService');
const { userCanUseCloud, UPGRADE_MESSAGE } = require('../utils/aiAccess');
const { createDiffPatch } = require('diff');
const permissionMatrix = require('../middleware/permissionMatrix');
const { authenticateToken } = require('../middleware/auth');
const { canonicalTier } = require('../utils/tierNames');
const { assertWorkspaceAccess } = require('../utils/workspaceAuth');
const { ensurePersonalWorkspace } = require('../utils/personalWorkspace');
const { userCanAccessProject } = require('../utils/specAccess');
const { boundedLimit } = require('../utils/queryLimits');
const { designGuidanceFor } = require('../utils/designStandards');
const { upsertUserByomProvider, getUserByomProviders } = require('../utils/byomProviders');
const realtimeBus = require('../utils/realtimeBus');

async function resolveMemoryWorkspace(workspaceId, userId) {
    if (!workspaceId) return { ok: true, workspaceId: null };
    const access = await assertWorkspaceAccess(workspaceId, userId);
    if (!access.ok) return { ok: false, reason: access.reason };
    return { ok: true, workspaceId: access.workspaceId };
}

async function collectAiProviders(userId = null) {
    const cloudProviders = aiService.getProviderInfo()
        .filter((provider) => provider.available)
        .map((provider) => ({
            key: provider.name,
            name: provider.displayName,
            model: provider.model,
            models: [provider.model, ...(provider.fallbackModels || [])],
            type: 'cloud'
        }));
    const [localProviders, userByom] = await Promise.all([
        Promise.all(['ollama', 'lm-studio'].map(async (provider) => {
            try {
                // Timeout guard: local LLM servers often don't respond, don't let
                // them hang the provider list endpoint indefinitely.
                const models = await Promise.race([
                    localBridge.getModels(provider),
                    new Promise((_, reject) => setTimeout(() => reject(new Error('local model timeout')), 5000))
                ]);
                return models.length ? { key: provider, name: provider === 'ollama' ? 'Ollama (BYOM)' : 'LM Studio (BYOM)', type: 'local', models } : null;
            } catch (error) {
                return null;
            }
        })),
        getUserByomProviders(userId),
    ]);
    let providers = [
        ...cloudProviders,
        ...localProviders.filter(Boolean).map(({ key, name, type, models }) => ({ key, name, type, models }))
    ];
    for (const byom of userByom) {
        const existing = providers.find((p) => p.key === byom.key);
        if (existing) {
            existing.models = [...new Set([...(byom.models || []), ...(existing.models || [])])];
            existing.model = existing.model || byom.model;
            existing.byom = true;
        } else {
            providers.push(byom);
        }
    }
    if (aiRouterService && aiRouterService.localPrivacyMode) {
        providers = providers.filter((provider) => provider.type === 'local');
    }
    const configuredDefault = process.env.AI_PROVIDER;
    const preferredProvider = aiRouterService && aiRouterService.localPrivacyMode ? process.env.LOCAL_AI_PROVIDER : configuredDefault;
    const defaultProvider = providers.some((provider) => provider.key === preferredProvider)
        ? preferredProvider
        : providers[0]?.key || null;
    return { providers, defaultProvider };
}

function firstModelFor(provider, override) {
    if (!provider) return null;
    if (provider.type === 'local') {
        const models = provider.models || [];
        return override && models.includes(override) ? override : models[0] || null;
    }
    // Cloud providers can expose multiple models (primary + fallbacks).
    const models = provider.models || [provider.model];
    return override && models.includes(override) ? override : models[0] || null;
}

function describeModel(provider, model) {
    if (!provider || !model) return null;
    return {
        provider: provider.key,
        providerName: provider.name,
        model,
        type: provider.type
    };
}

router.get('/providers', authenticateToken, async (req, res, next) => {
    // Hard timeout so the providers endpoint can never hang the frontend
    // if a local LLM server is unreachable.
    const timeout = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('providers timeout')), 8000)
    );
    try {
        const [{ providers, defaultProvider }, cloudAllowed] = await Promise.all([
            Promise.race([collectAiProviders(req.userId), timeout]),
            userCanUseCloud(req.userId),
        ]);
        res.json({ success: true, providers, defaultProvider, cloudAllowed });
    } catch (error) {
        // Return whatever we have rather than hanging forever
        res.json({ success: true, providers: [], defaultProvider: null });
    }
});

/**
 * GET /api/ai-pair/model-config
 * The Debug Room "AI Model Config" panel must reflect the deployment's real
 * provider configuration, not a hard-coded marketing name. Returns the model
 * that agent runs use by default and the model reserved for fast tasks
 * (AI_FAST_PROVIDER when set, otherwise the fast-inference provider, then the
 * default provider).
 */
router.get('/model-config', authenticateToken, async (req, res, next) => {
    try {
        const { providers, defaultProvider } = await collectAiProviders(req.userId);
        const defaultEntry = providers.find((provider) => provider.key === defaultProvider) || null;
        const defaultModel = describeModel(defaultEntry, firstModelFor(defaultEntry));

        const requestedFast = process.env.AI_FAST_PROVIDER;
        const fastEntry = (requestedFast && providers.find((provider) => provider.key === requestedFast))
            || providers.find((provider) => provider.models?.some((m) => m.includes('haiku')))
            || defaultEntry;
        const fastModel = describeModel(
            fastEntry,
            firstModelFor(fastEntry, String(process.env.AI_FAST_MODEL || '').trim() || null)
        );

        const localProviders = providers.filter((provider) => provider.type === 'local');
        const preferredLocal = process.env.LOCAL_AI_PROVIDER || 'ollama';
        const privacyEntry = localProviders.find((provider) => provider.key === preferredLocal) || localProviders[0] || null;

        res.json({
            success: true,
            defaultModel,
            fastModel,
            privacy: {
                available: Boolean(privacyEntry) || aiRouterService.localPrivacyMode,
                enabled: aiRouterService.localPrivacyMode,
                provider: privacyEntry?.key || null,
                providerName: privacyEntry?.name || null,
                model: firstModelFor(privacyEntry)
            },
            providers
        });
    } catch (error) {
        next(error);
    }
});

// Middleware to check AI usage limits
const checkAILimits = async (req, res, next) => {
    try {
        const subscription = await Subscription.findOne({ userId: req.userId });
        const tier = canonicalTier(subscription?.tier);
        
        // Get today's message count
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        
        const messageCount = await ChatMessage.countDocuments({
            userId: req.userId,
            role: 'user',
            createdAt: { $gte: today }
        });

        // Define limits
        const limits = {
            developer: 10,
            pro: 100,
            pro_plus: 100,
            team_standard: 100,
            team_premium: 100,
            enterprise: Infinity
        };

        const limit = limits[tier] ?? 10;
        
        const localModelRequested = ['ollama', 'lm-studio'].includes(req.body?.provider);
        if (!localModelRequested && messageCount >= limit) {
            return res.status(429).json({
                success: false,
                message: `Daily AI message limit reached (${limit} messages). Upgrade to get more.`,
                limit,
                used: messageCount
            });
        }

        req.aiLimit = localModelRequested
            ? { limit: Infinity, used: messageCount, remaining: Infinity }
            : { limit, used: messageCount, remaining: limit - messageCount };
        next();
    } catch (error) {
        console.error('AI limits check error:', error);
        next();
    }
};

/**
 * @swagger
 * /api/ai-pair/repos:
 *   get:
 *     summary: List user's GitHub repositories
 *     tags:
 *       - AI Pair Programming
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: List of repositories
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 repositories:
 *                   type: array
 *       401:
 *         description: Unauthorized
 */
// List user's GitHub repositories
router.get('/repos', authenticateToken, async (req, res) => {
    try {
        const repos = await githubService.listRepositories(req.userId);
        
        res.json({
            success: true,
            repositories: repos
        });
    } catch (error) {
        console.error('List repos error:', error);
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/ai-pair/repo/{owner}/{repo}:
 *   get:
 *     summary: Get repository details and branches
 *     tags:
 *       - AI Pair Programming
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
 *         description: Repository details and branches
 *       401:
 *         description: Unauthorized
 */
// Get repository details
router.get('/repo/:owner/:repo', authenticateToken, async (req, res) => {
    try {
        const { owner, repo } = req.params;
        
        const repository = await githubService.getRepository(req.userId, owner, repo);
        const branches = await githubService.listBranches(req.userId, owner, repo);
        
        res.json({
            success: true,
            repository,
            branches
        });
    } catch (error) {
        console.error('Get repo error:', error);
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/ai-pair/files/{owner}/{repo}:
 *   get:
 *     summary: List files in a repository
 *     tags:
 *       - AI Pair Programming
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
 *         in: query
 *         schema:
 *           type: string
 *         description: Directory path (default is root)
 *       - name: branch
 *         in: query
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: List of files
 *       401:
 *         description: Unauthorized
 */
// List files in repository
router.get('/files/:owner/:repo', authenticateToken, async (req, res) => {
    try {
        const { owner, repo } = req.params;
        const { path = '', branch } = req.query;
        
        const files = await githubService.listFiles(req.userId, owner, repo, path, branch);
        
        res.json({
            success: true,
            files
        });
    } catch (error) {
        console.error('List files error:', error);
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/ai-pair/file/{owner}/{repo}/{path}:
 *   get:
 *     summary: Get file content from a repository
 *     tags:
 *       - AI Pair Programming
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
 *         description: File path within the repository
 *       - name: branch
 *         in: query
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: File content
 *       401:
 *         description: Unauthorized
 */
// Get file content
router.get('/file/:owner/:repo/*', authenticateToken, async (req, res) => {
    try {
        const { owner, repo } = req.params;
        const path = req.params[0]; // Everything after /file/:owner/:repo/
        const { branch } = req.query;
        
        const file = await githubService.getFileContent(req.userId, owner, repo, path, branch);
        
        res.json({
            success: true,
            file
        });
    } catch (error) {
        console.error('Get file error:', error);
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/ai-pair/session:
 *   post:
 *     summary: Create a new AI pair programming session
 *     tags:
 *       - AI Pair Programming
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               repositoryId:
 *                 type: string
 *                 example: "12345"
 *               repositoryName:
 *                 type: string
 *                 example: "my-project"
 *               repositoryOwner:
 *                 type: string
 *                 example: "john"
 *               branch:
 *                 type: string
 *                 example: "main"
 *               sessionName:
 *                 type: string
 *                 example: "Debug Auth Flow"
 *     responses:
 *       201:
 *         description: AI pair session created
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 session:
 *                   $ref: '#/components/schemas/AIPairSession'
 */
// Create new AI pair session
router.post('/session', authenticateToken, async (req, res) => {
    try {
        const { repositoryId, repositoryName, repositoryOwner, branch, sessionName, language } = req.body;
        
        console.log('[AI Session Create] body:', req.body);
        console.log('[AI Session Create] companyId:', req.body.companyId, 'workspaceId:', req.body.workspaceId);

        const session = await AIPairSession.create({
            userId: req.userId,
            repositoryId,
            repositoryName,
            repositoryOwner: repositoryOwner || 'unknown',
            branch: branch || 'main',
            sessionName: sessionName || `Session ${new Date().toLocaleString()}`,
            language,
            companyId: req.body.companyId || null,
            workspaceId: req.body.workspaceId || null,
            status: 'active'
        });

        res.json({
            success: true,
            session
        });
    } catch (error) {
        console.error('Create session error:', error);
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/ai-pair/sessions:
 *   get:
 *     summary: Get all AI pair programming sessions for the user
 *     tags:
 *       - AI Pair Programming
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: status
 *         in: query
 *         schema:
 *           type: string
 *           enum: [active, completed, archived]
 *       - name: limit
 *         in: query
 *         schema:
 *           type: integer
 *           default: 20
 *     responses:
 *       200:
 *         description: List of sessions
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 sessions:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/AIPairSession'
 *       401:
 *         description: Unauthorized
 */
// Get user's sessions
router.get('/sessions', authenticateToken, async (req, res) => {
    try {
        const { status, limit = 20 } = req.query;
        
        const query = { userId: req.userId };
        if (status) {
            query.status = status;
        }

        const sessions = await AIPairSession.find(query)
            .sort({ lastActivityAt: -1 })
            .limit(boundedLimit(limit, 20, 100));

        res.json({
            success: true,
            sessions
        });
    } catch (error) {
        console.error('Get sessions error:', error);
        return sendInternalError(req, res, error);
    }
});

router.get('/executions', authenticateToken, async (req, res) => {
    try {
        const { sessionId, status, limit = 25 } = req.query;
        const query = { userId: req.userId };

        if (sessionId) {
            query.sessionId = sessionId;
        }
        if (status) {
            query.status = status;
        }

        const executions = await AgentExecution.find(query)
            .sort({ createdAt: -1 })
            .limit(boundedLimit(limit, 25, 100));

        res.json({ success: true, executions });
    } catch (error) {
        console.error('Get executions error:', error);
        return sendInternalError(req, res, error);
    }
});

router.post('/executions', authenticateToken, async (req, res) => {
    try {
        const { sessionId, taskTitle, summary = '' } = req.body;

        if (!sessionId) {
            return res.status(400).json({ success: false, message: 'sessionId is required' });
        }

        const session = await AIPairSession.findOne({ _id: sessionId, userId: req.userId });
        if (!session) {
            return res.status(404).json({ success: false, message: 'Session not found' });
        }

        const requestedWorkspaceId = req.body.workspaceId || req.body.companyId
            || req.body.metadata?.workspaceId || req.body.metadata?.companyId;
        let workspaceId = null;
        if (requestedWorkspaceId) {
            const access = await assertWorkspaceAccess(requestedWorkspaceId, req.userId);
            if (!access.ok) {
                return res.status(403).json({ success: false, message: access.reason || 'Workspace access denied' });
            }
            workspaceId = access.workspaceId;
        }

        const execution = await AgentExecution.create({
            userId: req.userId,
            sessionId,
            taskTitle: taskTitle || 'Workspace task',
            summary,
            status: 'idle',
            // Server-owned: approval is a policy decision, not client input.
            approvalRequired: true,
            metadata: workspaceId ? { workspaceId } : {}
        });

        res.status(201).json({ success: true, execution });
    } catch (error) {
        console.error('Create execution error:', error);
        return sendInternalError(req, res, error);
    }
});

router.patch('/executions/:executionId', authenticateToken, async (req, res) => {
    try {
        const { executionId } = req.params;
        const update = req.body || {};

        const execution = await AgentExecution.findOne({ _id: executionId, userId: req.userId });
        if (!execution) {
            return res.status(404).json({ success: false, message: 'Execution not found' });
        }

        // Server-owned metadata drives billing and approval decisions later
        // (cancel refunds `creditsCharged`; approve skips validation when
        // `planOnly`). Never let a PATCH overwrite them wholesale.
        const SERVER_OWNED_METADATA = new Set([
            'creditsCharged', 'creditRefunded', 'planOnly', 'provider', 'model',
            'specId', 'specIds', 'localPrivacyMode', 'taskId', 'projectId',
            'projectKey', 'fileWorkspaceId', 'agentBranch', 'branch',
            'baseBranch', 'startedFrom',
        ]);
        const currentMetadata = execution.metadata && typeof execution.metadata.toObject === 'function'
            ? execution.metadata.toObject()
            : { ...(execution.metadata || {}) };
        let metadataUpdate = null;
        if (update.metadata && typeof update.metadata === 'object') {
            metadataUpdate = { ...currentMetadata };
            for (const [key, value] of Object.entries(update.metadata)) {
                if (!SERVER_OWNED_METADATA.has(key)) metadataUpdate[key] = value;
            }
        }
        const requestedWorkspaceId = update.workspaceId || update.companyId
            || (update.metadata && update.metadata.workspaceId) || (update.metadata && update.metadata.companyId);
        let workspaceId = null;
        if (requestedWorkspaceId) {
            const access = await assertWorkspaceAccess(requestedWorkspaceId, req.userId);
            if (!access.ok) {
                return res.status(403).json({ success: false, message: access.reason || 'Workspace access denied' });
            }
            workspaceId = access.workspaceId;
        }
        if (workspaceId) {
            if (!metadataUpdate) {
                const current = execution.metadata;
                metadataUpdate = current && typeof current.toObject === 'function'
                    ? current.toObject()
                    : { ...(current || {}) };
            }
            metadataUpdate.workspaceId = workspaceId;
            delete metadataUpdate.companyId;
        }

        // approvalRequired is deliberately not editable: the client used to be
        // able to flip it on an existing run.
        const editableFields = new Set(['taskTitle', 'summary']);
        Object.keys(update).forEach((key) => {
            if (key === 'metadata') {
                if (metadataUpdate) execution.metadata = metadataUpdate;
                return;
            }
            if (!editableFields.has(key)) return;
            execution[key] = update[key];
        });

        execution.updatedAt = new Date();
        await execution.save();

        res.json({ success: true, execution });
    } catch (error) {
        console.error('Update execution error:', error);
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/ai-pair/session/{sessionId}:
 *   get:
 *     summary: Get session details with messages and code changes
 *     tags:
 *       - AI Pair Programming
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: sessionId
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Session details, messages, and code changes
 *       401:
 *         description: Unauthorized
 *       404:
 *         description: Session not found
 */
// Get session details
router.get('/session/:sessionId', authenticateToken, async (req, res) => {
    try {
        const { sessionId } = req.params;
        
        const session = await AIPairSession.findOne({
            _id: sessionId,
            userId: req.userId
        });

        if (!session) {
            return res.status(404).json({
                success: false,
                message: 'Session not found'
            });
        }

        // Get messages
        const messages = await ChatMessage.find({ sessionId })
            .where({ userId: req.userId })
            .sort({ createdAt: 1 })
            .limit(100);

        // Get code changes
        const codeChanges = await CodeChange.find({ sessionId })
            .sort({ createdAt: -1 })
            .limit(50);

        res.json({
            success: true,
            session,
            messages,
            codeChanges
        });
    } catch (error) {
        console.error('Get session error:', error);
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/ai-pair/chat:
 *   post:
 *     summary: Chat with AI pair programmer
 *     tags:
 *       - AI Pair Programming
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               sessionId:
 *                 type: string
 *               message:
 *                 type: string
 *                 example: "Why is this authentication token not working?"
 *               codeContext:
 *                 type: object
 *                 properties:
 *                   file:
 *                     type: string
 *                   language:
 *                     type: string
 *               enableActions:
 *                 type: boolean
 *               companyId:
 *                 type: string
 *                 description: Optional company ID to inject team architectural conventions into AI context
 *     responses:
 *       200:
 *         description: AI response with suggestions
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 reply:
 *                   type: string
 *                 suggestions:
 *                   type: array
 *                 usage:
 *                   type: object
 */
// Chat with AI (Enhanced with ReAct Agent Loop)
router.post('/chat', authenticateToken, aiChatLimiter, checkAILimits, async (req, res) => {
    let creditCharged = false;
    const refundCredit = async () => {
        if (!creditCharged) return;
        creditCharged = false;
        await CreditPoolService.refundCredits(req.userId, CreditPoolService.AGENT_JOB_CREDIT_COST).catch((error) => {
            console.error('AI pair credit refund error:', error.message);
        });
    };

    try {
        const { sessionId, message, codeContext = {}, enableActions = false, useAgentLoop = false, companyId, taskId, projectId, provider, model } = req.body || {};

        console.log('[AI Chat] ===== REQUEST START =====');
        console.log('[AI Chat] Request body keys:', Object.keys(req.body || {}));
        console.log('[AI Chat] companyId from body:', companyId, 'type:', typeof companyId, 'isEmptyString:', companyId === '');
        console.log('[AI Chat] codeContext.workspace:', JSON.stringify(codeContext?.workspace, null, 2));
        console.log('[AI Chat] sessionId:', sessionId);
        console.log('[AI Chat] userId:', req.userId);
        console.log('[AI Chat] useAgentLoop:', useAgentLoop);

        if (typeof message !== 'string' || !message.trim()) {
            return res.status(400).json({
                success: false,
                message: 'A non-empty message is required.'
            });
        }
        if (codeContext === null || typeof codeContext !== 'object' || Array.isArray(codeContext)) {
            return res.status(400).json({
                success: false,
                message: 'codeContext must be an object.'
            });
        }
        if (!sessionId || typeof sessionId !== 'string') {
            return res.status(400).json({
                success: false,
                message: 'sessionId is required.'
            });
        }
        
        // Verify session belongs to user
        const session = await AIPairSession.findOne({
            _id: sessionId,
            userId: req.userId
        });

        if (!session) {
            return res.status(404).json({
                success: false,
                message: 'Session not found'
            });
        }

        let selectedRouting = null;
        let effectiveModel = model || null;
        try {
            if (provider || model) selectedRouting = aiRouterService.resolveRequestProvider(provider);
        } catch (error) {
            console.warn('[ai-pair] provider resolution failed:', error.message);
            return res.status(400).json({ success: false, message: error.message });
        }

        // Cloud models need a paid plan. This uses the provider the request
        // will really use, including the default when none was chosen.
        const usesLocalModel = selectedRouting
            ? Boolean(selectedRouting.localPrivacyMode || aiRouterService.isLocalProvider(selectedRouting.provider))
            : Boolean(aiRouterService.localPrivacyMode);
        if (!usesLocalModel && !(await userCanUseCloud(req.userId))) {
            return res.status(403).json({ success: false, code: 'UPGRADE_REQUIRED', message: UPGRADE_MESSAGE });
        }

        try {
            if (selectedRouting) {
                effectiveModel = aiRouterService.normalizeModel(selectedRouting.provider, model);
                await aiRouterService.validateModel(selectedRouting.provider, effectiveModel);
            }
        } catch (error) {
            const coded = error instanceof aiRouterService.ModelSelectionError;
            console.warn('[ai-pair] model validation failed:', error.message);
            return res.status(400).json({
                success: false,
                code: coded ? error.code : 'MODEL_INVALID',
                message: error.message
            });
        }

        // Workspace/company ids drive server-side memory reads and agent file
        // access, so resolve them before storing the message or charging credits.
        let companyWorkspaceId = null;
        if (companyId) {
            const access = await assertWorkspaceAccess(companyId, req.userId);
            if (!access.ok) {
                return res.status(403).json({ success: false, message: access.reason || 'Workspace access denied' });
            }
            companyWorkspaceId = access.workspaceId;
        }

        let agentWorkspaceId = null;
        let agentProjectId = null;
        if (useAgentLoop) {
            // Prefer the session's own workspace/company binding so an agent
            // launched from a session always operates in the same project it
            // was created for. codeContext.workspace.id is only a fallback
            // for sessions without a workspace binding.
            const sessionWorkspaceId = session.workspaceId || session.companyId || null;
            const contextWorkspaceId = codeContext?.workspace?.id || null;
            // Treat empty strings as null to properly fall back to personal workspace
            const requestedAgentWorkspaceId = sessionWorkspaceId || contextWorkspaceId || companyWorkspaceId || null;
            if (requestedAgentWorkspaceId) {
                const access = await assertWorkspaceAccess(requestedAgentWorkspaceId, req.userId);
                if (!access.ok) {
                    return res.status(403).json({ success: false, message: access.reason || 'Workspace access denied' });
                }
                agentWorkspaceId = access.workspaceId;
            } else {
                // No explicit workspace - resolve personal workspace for the user
                console.log('[AI Chat] No workspace ID provided, resolving personal workspace');
                const personalAccess = await assertWorkspaceAccess(null, req.userId);
                if (personalAccess.ok) {
                    agentWorkspaceId = personalAccess.workspaceId;
                    console.log('[AI Chat] Resolved personal workspace:', agentWorkspaceId);
                } else {
                    console.error('[AI Chat] Failed to resolve personal workspace:', personalAccess.reason);
                }
            }

            // A task-bound agent may only see its own project. Resolve it from
            // the task when the client did not send one, and reject projects
            // the caller cannot reach.
            agentProjectId = projectId || null;
            if (agentProjectId && !(await userCanAccessProject(agentProjectId, req.userId))) {
                return res.status(403).json({ success: false, message: 'Project access denied' });
            }
            if (taskId) {
                const LocalTask = require('../models/LocalTask');
                const task = await LocalTask.findOne({ _id: taskId, userId: req.userId })
                    .select('projectId')
                    .lean();
                if (task?.projectId) {
                    if (agentProjectId && String(agentProjectId) !== String(task.projectId)) {
                        return res.status(403).json({ success: false, message: 'Task does not belong to this project' });
                    }
                    agentProjectId = String(task.projectId);
                }
            }
        }

        let agentPerm = null;
        if (useAgentLoop) {
            agentPerm = await permissionMatrix.checkPermission(req.userId, 'basic', 'agent');
            if (!agentPerm.allowed) {
                return res.status(403).json({
                    success: false,
                    message: 'Agent loop not permitted for your subscription tier',
                    reason: agentPerm.reason
                });
            }
        }

        // Save user message
        const userMessage = await ChatMessage.create({
            sessionId,
            userId: req.userId,
            role: 'user',
            content: message
        });
        try {
            const cacheInvalidator = require('../utils/cacheInvalidator');
            cacheInvalidator.invalidateForUser(req.userId);
        } catch (e) { /* ignore */ }

        // If agent loop is requested, use orchestrator
        if (useAgentLoop) {
            const credit = await CreditPoolService.deductCredits(req.userId, CreditPoolService.AGENT_JOB_CREDIT_COST);
            if (!credit.success) {
                return res.status(403).json({
                    success: false,
                    message: credit.message || 'Insufficient AI credits',
                    code: 'CREDIT_LIMIT_REACHED',
                    requiresUpgrade: true,
                    remaining: credit.remaining
                });
            }
            creditCharged = true;

            const agentOrchestrator = require('../utils/agentOrchestrator');
            const agentContextService = require('../utils/agentContextService');
            const executionTaskTitle = message || 'Workspace task';
            const execution = await AgentExecution.create({
                userId: req.userId,
                sessionId,
                taskTitle: executionTaskTitle,
                status: 'running',
                approvalRequired: false,
                metadata: {
                    startedFrom: 'ai-pair/chat',
                    workspaceId: agentWorkspaceId,
                    currentFile: codeContext?.currentFile?.path || null,
                    provider: selectedRouting?.provider || null,
                    model: effectiveModel || null,
                    creditsCharged: CreditPoolService.AGENT_JOB_CREDIT_COST
                }
            });

            // Build comprehensive context bundle
            let agentContextBundle = null;
            try {
                agentContextBundle = await agentContextService.buildBundle({
                    userId: req.userId,
                    companyId: agentWorkspaceId,
                    workspaceId: agentWorkspaceId,
                    taskId: taskId,
                    projectId: agentProjectId,
                    message: message,
                    currentFile: codeContext?.currentFile,
                    includeConversations: true,
                    includeMeetings: true,
                    includeFiles: true
                });
            } catch (ctxErr) {
                console.error('Failed to build agent context bundle:', ctxErr.message);
            }

            const context = {
                userId: req.userId,
                userTier: agentPerm.tier,
                workspaceId: agentWorkspaceId,
                workspaceName: codeContext?.workspace?.name,
                projectId: agentProjectId || null,
                files: codeContext?.files?.length
                    ? codeContext.files
                    : agentContextBundle?.files?.projectSnapshot || [],
                currentFile: codeContext?.currentFile,
                repositoryOwner: session.repositoryOwner,
                repositoryName: session.repositoryName,
                repositoryBranch: session.branch,
                agentContextBundle,
                provider: selectedRouting?.provider,
                model: effectiveModel,
                // Subagents hang off this execution, so the orchestrator's
                // delegation tools need its id. Three per run bounds the extra
                // model calls a single request can cost.
                executionId: String(execution._id),
                subagentBudget: 3,
            };

            let result;
            try {
                result = await agentOrchestrator.executeAgenticLoop(
                    message,
                    context,
                    sessionId
                );
            } catch (error) {
                await AgentExecution.findOneAndUpdate({ _id: execution._id, userId: req.userId }, {
                    status: 'failed',
                    summary: error.message,
                    approvalRequired: false,
                    updatedAt: new Date()
                });
                await refundCredit();
                throw error;
            }

            const hasProposedMutations = Boolean(result?.success && result.iterations?.some((iteration) =>
                iteration.result?.success &&
                ['create_file', 'update_file', 'create_multiple_files', 'delete_file']
                    .includes(iteration.action?.tool)
            ));
            const executionStatus = result?.success
                ? (hasProposedMutations ? 'awaiting_approval' : 'completed')
                : 'failed';
            if (executionStatus === 'failed') await refundCredit();
            await AgentExecution.findOneAndUpdate({ _id: execution._id, userId: req.userId }, {
                status: executionStatus,
                summary: result?.summary?.finalThought || result?.summary?.goal || 'Agent run complete',
                approvalRequired: hasProposedMutations,
                iterations: Array.isArray(result?.iterations) ? result.iterations.length : 0,
                completedAt: executionStatus === 'completed' || executionStatus === 'failed'
                    ? new Date()
                    : null,
                metadata: {
                    ...(execution.metadata?.toObject?.() || execution.metadata || {}),
                    finalStatus: executionStatus,
                    goal: message,
                    iterationCount: Array.isArray(result?.iterations) ? result.iterations.length : 0,
                    summary: result?.summary || {},
                    contextMeta: agentContextBundle?.meta ? {
                        sources: agentContextBundle.meta.sources,
                        tokenEstimate: agentContextBundle.meta.tokenEstimate,
                        hasActiveTask: !!agentContextBundle.tasks?.activeTask
                    } : null
                },
                updatedAt: new Date()
            });

            await ChatMessage.create({
                sessionId,
                userId: req.userId,
                role: 'assistant',
                content: result.summary?.finalThought ||
                    result.error ||
                    result.summary?.stopReason ||
                    'Agent run complete.',
                metadata: {
                    type: 'agent_summary',
                    iterations: result.iterations.length,
                    success: result.success,
                    stopReason: result.summary?.stopReason,
                    error: result.error
                }
            });

            await AIPairSession.updateOne(
                { _id: session._id, userId: req.userId },
                { $inc: { totalMessages: 2 }, $set: { lastActivityAt: new Date() } }
            );

            return res.json({
                success: true,
                agentMode: true,
                executionId: execution._id,
                result,
                aiLimit: req.aiLimit
            });
        }

        // Standard chat mode (existing logic)
        const recentHistory = await ChatMessage.find({
            sessionId,
            userId: req.userId,
            role: { $in: ['user', 'assistant'] }
        })
            .sort({ createdAt: -1, _id: -1 })
            .limit(20)
            .select('role content')
            .lean();
        const history = recentHistory.reverse();

        // Enhanced context with cross-tool AI context engine
        let teamConventionPrompt = '';
        let crossToolContext = null;
        if (companyWorkspaceId) {
            try {
                const teamMemoryService = require('../utils/teamMemoryService');
                teamConventionPrompt = await teamMemoryService.getConventionsPrompt(companyWorkspaceId);
                
                const aiContextEngine = require('../utils/aiContextEngine');
                crossToolContext = await aiContextEngine.buildCrossToolContext(req.userId, companyWorkspaceId, {
                    includeFigma: true,
                    includeTeamConventions: true,
                    includeTicketContext: false,
                    includeIntegrations: true,
                    includeCodeContext: true
                });
            } catch (error) {
                console.error('Failed to load cross-tool context:', error.message);
            }
        }

        const baseInstructions = enableActions ? `You are an AI coding assistant that proposes file changes for the user to review. Do not claim that changes have been applied; the editor will only apply them after explicit user approval.

1. When users ask you to create files or modify the active file, return proposed actions instead of only describing the code.
2. Use only these action types:
   - create_file: Propose a single new file
   - create_multiple_files: Propose multiple new files at once
   - update_current_file: Propose a complete replacement for the currently open file
3. Do not propose deleting files, editing files other than the active file, or inserting code at the cursor.

4. For "create a website" or "create a project" requests:
   - Use create_multiple_files with ALL files needed
   - Include complete, working code in each file
   - Organize files in proper paths (e.g., "/styles/main.css", "/scripts/app.js")
   - Ship the stylesheet as its own CSS file and link it from the HTML - never bury the whole design in inline style attributes
   - Do not show code blocks - return actions instead

For a single new file, use create_file with name, path, content, and language. For an edit, use update_current_file with the complete replacement content for the active file.
If a requested project file matches the active file path, propose that file with update_current_file and propose only the remaining files as new files.

${designGuidanceFor([message, codeContext?.currentFile?.name, codeContext?.currentFile?.language], { always: true })}

5. Response format:
{
  "actions": [{
    "action": "create_multiple_files",
    "files": [{"name": "index.html", "path": "/", "content": "...", "language": "html"}]
  }],
  "message": "I've prepared a complete proposal for your review."
}

6. Only show code blocks if the user asks to "show me" or "explain"; otherwise return a proposal. Do not say that the proposal has been applied.` : codeContext?.responseStyle === 'organized' ? `You are the read-only assistant inside a code editor. Never create, edit, or claim to apply files. Never return JSON, action objects, or tool-call syntax, even if prior chat history contains them.

Answer in clean, readable Markdown:
- Start with a brief direct answer.
- Use short descriptive headings when there are multiple topics.
- Use bullets for lists of features, steps, or recommendations.
- If code is useful, put it in a fenced code block labeled with its language and identify the file in a heading.
- Keep explanations concise and avoid repeating the prompt.

For design or website requests, organize the response into a short concept, key visual choices, and an implementation outline. Do not dump a serialized file tree or raw JSON.` : '';

        const enhancedContext = {
            ...codeContext,
            provider: selectedRouting?.provider || codeContext.provider,
            model: effectiveModel || codeContext.model,
            agentMode: enableActions,
            instructions: `${baseInstructions}${teamConventionPrompt}`,
            crossToolContext: crossToolContext
        };

        // Get AI response
        const aiResponse = await aiService.chat(history, enhancedContext);

        if (!aiResponse.success) {
            return res.status(500).json({
                success: false,
                message: 'AI service error: ' + aiResponse.error
            });
        }

        // Parse AI response for actions
        let actions = [];
        let responseContent = aiResponse.content;
        
        if (enableActions) {
            // Try to extract JSON actions from response
            const parsed = extractActionPayload(aiResponse.content);
            if (parsed) {
                actions = parsed.actions;
                const proposedFileCount = actions.reduce((count, action) =>
                    count + (action.action === 'create_multiple_files'
                        ? (Array.isArray(action.files) ? action.files.length : 0)
                        : 1), 0);
                responseContent = typeof parsed.message === 'string' && parsed.message.trim()
                    ? parsed.message
                    : `Prepared ${proposedFileCount} file change${proposedFileCount === 1 ? '' : 's'} for your review.`;
            }
            
            // Fallback: Detect intent from message
            if (actions.length === 0) {
                actions = detectActionsFromMessage(message, aiResponse.content, codeContext);
            }
            if (actions.length > 0 && responseContent === aiResponse.content) {
                const proposedFileCount = actions.reduce((count, action) =>
                    count + (action.action === 'create_multiple_files'
                        ? (Array.isArray(action.files) ? action.files.length : 0)
                        : 1), 0);
                responseContent = `Prepared ${proposedFileCount} file change${proposedFileCount === 1 ? '' : 's'} for your review.`;
            }
        }

        // Save AI message
        const assistantMessage = await ChatMessage.create({
            sessionId,
            userId: req.userId,
            role: 'assistant',
            content: responseContent,
            codeBlocks: aiResponse.codeBlocks,
            fileReferences: aiResponse.fileReferences
        });

        // Update session
        await AIPairSession.updateOne(
            { _id: session._id, userId: req.userId },
            { $inc: { totalMessages: 2 }, $set: { lastActivityAt: new Date() } }
        );

        res.json({
            success: true,
            message: assistantMessage,
            actions: actions.length > 0 ? actions : undefined,
            aiLimit: req.aiLimit
        });
    } catch (error) {
        await refundCredit();
        console.error('Chat error:', error);
        return sendInternalError(req, res, error);
    }
});

function extractActionPayload(value) {
    const text = String(value || '');
    let attempts = 0;

    for (let start = text.indexOf('{'); start !== -1 && attempts < 10; start = text.indexOf('{', start + 1)) {
        attempts += 1;
        let depth = 0;
        let inString = false;
        let escaped = false;

        for (let index = start; index < text.length; index += 1) {
            const character = text[index];
            if (inString) {
                if (escaped) escaped = false;
                else if (character === '\\') escaped = true;
                else if (character === '"') inString = false;
                continue;
            }

            if (character === '"') inString = true;
            else if (character === '{') depth += 1;
            else if (character === '}') {
                depth -= 1;
                if (depth === 0) {
                    try {
                        const parsed = JSON.parse(text.slice(start, index + 1));
                        if (parsed && Array.isArray(parsed.actions)) return parsed;
                    } catch (_) {
                        break;
                    }
                }
            }
        }
    }

    return null;
}

// Helper function to detect actions from AI response
function detectActionsFromMessage(userMessage, aiResponse, codeContext) {
    const actions = [];
    const lowerMessage = userMessage.toLowerCase();
    
    // Detect requests to create files or common project artifacts.
    if (/\b(create|add|make|generate|design|build|write)\b/.test(lowerMessage) && /\b(file|project|website|site|page|component)\b/.test(lowerMessage)) {
        // Extract code blocks from AI response
        const codeBlocks = extractCodeBlocks(aiResponse);
        
        if (codeBlocks.length > 0) {
            const files = codeBlocks.map(block => ({
                name: block.filename || guessFilename(block.language, block.code),
                path: guessFilePath(block.filename || '', block.language),
                content: block.code,
                language: block.language || 'text'
            }));
            
            actions.push({
                action: 'create_multiple_files',
                files: files
            });
        }
    }
    
    // Detect requests to revise the active file.
    if (codeContext?.currentFile && /\b(fix|update|change|edit|modify|refactor|implement)\b/.test(lowerMessage)) {
        const codeBlocks = extractCodeBlocks(aiResponse);
        if (codeBlocks.length > 0 && codeBlocks[0].code.length > 50) {
            actions.push({
                action: 'update_current_file',
                content: codeBlocks[0].code
            });
        }
    }
    
    return actions;
}

// Extract code blocks from markdown
function extractCodeBlocks(text) {
    const blocks = [];
    const regex = /```(\w+)?\n([\s\S]*?)```/g;
    let match;
    
    while ((match = regex.exec(text)) !== null) {
        blocks.push({
            language: match[1] || 'text',
            code: match[2].trim(),
            filename: null
        });
    }
    
    return blocks;
}

// Guess filename from language
function guessFilename(language, code) {
    const map = {
        'html': 'index.html',
        'css': 'styles.css',
        'javascript': 'script.js',
        'js': 'script.js',
        'python': 'main.py',
        'java': 'Main.java',
        'typescript': 'index.ts'
    };
    return map[language] || `file.${language}`;
}

// Guess file path from filename
function guessFilePath(filename, language) {
    if (filename.includes('/')) {
        return filename.substring(0, filename.lastIndexOf('/'));
    }
    
    if (language === 'css') return '/styles';
    if (language === 'javascript' || language === 'js') return '/scripts';
    if (language === 'html') return '/';
    
    return '/';
}

/**
 * @swagger
 * /api/ai-pair/apply-change:
 *   post:
 *     summary: Stage a code change for a file
 *     tags:
 *       - AI Pair Programming
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - sessionId
 *               - filePath
 *               - newContent
 *             properties:
 *               sessionId:
 *                 type: string
 *               filePath:
 *                 type: string
 *                 example: src/index.js
 *               newContent:
 *                 type: string
 *               operation:
 *                 type: string
 *                 enum: [edit, create, delete]
 *                 default: edit
 *     responses:
 *       200:
 *         description: Code change staged with diff
 *       401:
 *         description: Unauthorized
 *       404:
 *         description: Session not found
 */
// Apply code change
router.post('/apply-change', authenticateToken, permissionMatrix.requirePermission('file', 'write'), async (req, res) => {
    try {
        const { sessionId, filePath, newContent, operation = 'edit' } = req.body;
        
        // Verify session
        const session = await AIPairSession.findOne({
            _id: sessionId,
            userId: req.userId
        });

        if (!session) {
            return res.status(404).json({
                success: false,
                message: 'Session not found'
            });
        }

        // Get current file content
        let oldContent = '';
        let fileSha = null;
        
        if (operation === 'edit') {
            try {
                const file = await githubService.getFileContent(
                    req.userId,
                    session.repositoryOwner,
                    session.repositoryName,
                    filePath,
                    session.branch
                );
                oldContent = file.content;
                fileSha = file.sha;
            } catch (error) {
                // File might not exist yet
                console.log('File not found, will create new');
            }
        }

        // Generate diff
        const diff = require('diff');
        const patch = diff.createPatch(filePath, oldContent, newContent);

        // Save code change
        const codeChange = await CodeChange.create({
            sessionId,
            userId: req.userId,
            filePath,
            operation,
            oldContent,
            newContent,
            diff: patch,
            status: 'pending'
        });

        res.json({
            success: true,
            codeChange,
            diff: patch
        });
    } catch (error) {
        console.error('Apply change error:', error);
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/ai-pair/commit:
 *   post:
 *     summary: Commit staged code changes to GitHub
 *     tags:
 *       - AI Pair Programming
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - sessionId
 *               - changeIds
 *             properties:
 *               sessionId:
 *                 type: string
 *               changeIds:
 *                 type: array
 *                 items:
 *                   type: string
 *               commitMessage:
 *                 type: string
 *                 example: "feat: add authentication flow"
 *     responses:
 *       200:
 *         description: Changes committed to GitHub
 *       401:
 *         description: Unauthorized
 *       404:
 *         description: Session not found
 */
// Commit changes to GitHub
router.post('/commit', authenticateToken, permissionMatrix.requirePermission('git', 'commit'), async (req, res) => {
    try {
        const { sessionId, changeIds, commitMessage } = req.body;
        
        // Verify session
        const session = await AIPairSession.findOne({
            _id: sessionId,
            userId: req.userId
        });

        if (!session) {
            return res.status(404).json({
                success: false,
                message: 'Session not found'
            });
        }

        // Get pending changes
        const changes = await CodeChange.find({
            _id: { $in: changeIds },
            sessionId,
            status: 'pending'
        });

        if (changes.length === 0) {
            return res.status(400).json({
                success: false,
                message: 'No pending changes found'
            });
        }

        const results = [];

        // Apply each change to GitHub
        for (const change of changes) {
            try {
                let result;
                
                if (change.operation === 'delete') {
                    result = await githubService.deleteFile(
                        req.userId,
                        session.repositoryOwner,
                        session.repositoryName,
                        change.filePath,
                        commitMessage || `Delete ${change.filePath}`,
                        session.branch
                    );
                } else {
                    // Get current SHA if editing
                    let sha = null;
                    if (change.operation === 'edit') {
                        try {
                            const file = await githubService.getFileContent(
                                req.userId,
                                session.repositoryOwner,
                                session.repositoryName,
                                change.filePath,
                                session.branch
                            );
                            sha = file.sha;
                        } catch (error) {
                            // File doesn't exist, will create
                        }
                    }

                    result = await githubService.createOrUpdateFile(
                        req.userId,
                        session.repositoryOwner,
                        session.repositoryName,
                        change.filePath,
                        change.newContent,
                        commitMessage || `Update ${change.filePath}`,
                        session.branch,
                        sha
                    );
                }

                // Update change status
                change.status = 'applied';
                change.commitSha = result.commit.sha;
                change.appliedAt = new Date();
                await change.save();

                results.push({
                    changeId: change._id,
                    filePath: change.filePath,
                    success: true,
                    commitSha: result.commit.sha
                });
            } catch (error) {
                console.error(`Failed to apply change for ${change.filePath}:`, error);
                results.push({
                    changeId: change._id,
                    filePath: change.filePath,
                    success: false,
                    error: error.message
                });
            }
        }

        // Update session
        const appliedCount = results.filter(r => r.success).length;
        await AIPairSession.updateOne(
            { _id: session._id, userId: req.userId },
            {
                $inc: { totalCommits: appliedCount, totalEdits: appliedCount },
                $set: { lastActivityAt: new Date() }
            }
        );

        res.json({
            success: true,
            results,
            totalApplied: results.filter(r => r.success).length,
            totalFailed: results.filter(r => !r.success).length
        });
    } catch (error) {
        console.error('Commit error:', error);
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/ai-pair/session/{sessionId}:
 *   patch:
 *     summary: Update session status
 *     tags:
 *       - AI Pair Programming
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: sessionId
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
 *               status:
 *                 type: string
 *                 enum: [active, completed, archived]
 *     responses:
 *       200:
 *         description: Session updated
 *       401:
 *         description: Unauthorized
 *       404:
 *         description: Session not found
 */
// Update session status
router.patch('/session/:sessionId', authenticateToken, async (req, res) => {
    try {
        const { sessionId } = req.params;
        const { status } = req.body;
        if (!['active', 'paused', 'completed', 'archived'].includes(status)) {
            return res.status(400).json({ success: false, message: 'Invalid session status' });
        }

        const update = { status };
        if (status === 'completed') update.completedAt = new Date();
        const session = await AIPairSession.findOneAndUpdate(
            { _id: sessionId, userId: req.userId },
            { $set: update },
            { returnDocument: 'after', runValidators: true }
        );

        if (!session) {
            return res.status(404).json({
                success: false,
                message: 'Session not found'
            });
        }

        res.json({
            success: true,
            session
        });
    } catch (error) {
        console.error('Update session error:', error);
        return sendInternalError(req, res, error);
    }
});

// ============================================
// VECTOR MEMORY ENDPOINTS
// ============================================

/**
 * @swagger
 * /api/ai-pair/memory/store:
 *   post:
 *     summary: Store a code pattern in vector memory
 *     tags:
 *       - AI Pair Programming
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - content
 *             properties:
 *               content:
 *                 type: string
 *               metadata:
 *                 type: object
 *               workspaceId:
 *                 type: string
 *     responses:
 *       200:
 *         description: Pattern stored in vector memory
 *       401:
 *         description: Unauthorized
 */
// Store code pattern in vector memory
router.post('/memory/store', authenticateToken, async (req, res) => {
    try {
        const { content, metadata, workspaceId } = req.body;
        
        if (!content) {
            return res.status(400).json({
                success: false,
                message: 'Content is required'
            });
        }

        const vectorMemory = require('../utils/vectorMemory');
        const workspaceAccess = await resolveMemoryWorkspace(workspaceId, req.userId);
        if (!workspaceAccess.ok) {
            return res.status(403).json({ success: false, message: workspaceAccess.reason || 'Workspace access denied' });
        }
        
        const result = await vectorMemory.store(
            content,
            metadata || {},
            req.userId,
            workspaceAccess.workspaceId
        );

        res.json({
            success: true,
            ...result
        });
    } catch (error) {
        console.error('Store memory error:', error);
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/ai-pair/memory/retrieve:
 *   get:
 *     summary: Retrieve similar patterns from vector memory
 *     tags:
 *       - AI Pair Programming
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: query
 *         in: query
 *         required: true
 *         schema:
 *           type: string
 *       - name: k
 *         in: query
 *         schema:
 *           type: integer
 *           default: 5
 *         description: Number of results to return
 *       - name: workspaceId
 *         in: query
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Similar patterns from memory
 *       401:
 *         description: Unauthorized
 */
// Retrieve similar patterns from vector memory
router.get('/memory/retrieve', authenticateToken, async (req, res) => {
    try {
        const { query, k = 5, workspaceId } = req.query;
        
        if (!query) {
            return res.status(400).json({
                success: false,
                message: 'Query is required'
            });
        }

        const vectorMemory = require('../utils/vectorMemory');
        const workspaceAccess = await resolveMemoryWorkspace(workspaceId, req.userId);
        if (!workspaceAccess.ok) {
            return res.status(403).json({ success: false, message: workspaceAccess.reason || 'Workspace access denied' });
        }
        
        const results = await vectorMemory.retrieve(
            query,
            parseInt(k),
            req.userId,
            workspaceAccess.workspaceId
        );

        res.json({
            success: true,
            results,
            count: results.length
        });
    } catch (error) {
        console.error('Retrieve memory error:', error);
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/ai-pair/memory/clear:
 *   delete:
 *     summary: Clear vector memory for user/workspace
 *     tags:
 *       - AI Pair Programming
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: workspaceId
 *         in: query
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Memory cleared
 *       401:
 *         description: Unauthorized
 */
// Clear memories for user/workspace
router.delete('/memory/clear', authenticateToken, async (req, res) => {
    try {
        const { workspaceId } = req.query;
        
        const vectorMemory = require('../utils/vectorMemory');
        const workspaceAccess = await resolveMemoryWorkspace(workspaceId, req.userId);
        if (!workspaceAccess.ok) {
            return res.status(403).json({ success: false, message: workspaceAccess.reason || 'Workspace access denied' });
        }
        
        const result = await vectorMemory.clear(
            req.userId,
            workspaceAccess.workspaceId
        );

        res.json({
            success: true,
            ...result
        });
    } catch (error) {
        console.error('Clear memory error:', error);
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/ai-pair/memory/stats:
 *   get:
 *     summary: Get vector memory statistics
 *     tags:
 *       - AI Pair Programming
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: workspaceId
 *         in: query
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Memory statistics
 *       401:
 *         description: Unauthorized
 */
// Get memory statistics
router.get('/memory/stats', authenticateToken, async (req, res) => {
    try {
        const { workspaceId } = req.query;
        
        const vectorMemory = require('../utils/vectorMemory');
        const workspaceAccess = await resolveMemoryWorkspace(workspaceId, req.userId);
        if (!workspaceAccess.ok) {
            return res.status(403).json({ success: false, message: workspaceAccess.reason || 'Workspace access denied' });
        }
        
        const stats = await vectorMemory.getStats(
            req.userId,
            workspaceAccess.workspaceId
        );

        res.json({
            success: true,
            stats
        });
    } catch (error) {
        console.error('Memory stats error:', error);
        return sendInternalError(req, res, error);
    }
});

// ============================================
// SANDBOX EXECUTION ENDPOINTS
// ============================================

/**
 * @swagger
 * /api/ai-pair/execute:
 *   post:
 *     summary: Execute code in a sandboxed environment
 *     tags:
 *       - AI Pair Programming
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - code
 *             properties:
 *               code:
 *                 type: string
 *                 example: "console.log('Hello World')"
 *               language:
 *                 type: string
 *                 default: javascript
 *                 example: javascript
 *               timeout:
 *                 type: integer
 *                 description: Execution timeout in milliseconds
 *     responses:
 *       200:
 *         description: Code execution result
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 output:
 *                   type: string
 *                 error:
 *                   type: string
 *                 executionTime:
 *                   type: number
 *       400:
 *         description: Invalid or unsafe code
 *       401:
 *         description: Unauthorized
 */
// Execute code in sandbox
router.post('/execute', authenticateToken, permissionMatrix.requirePermission('agent', 'basic'), async (req, res) => {
    try {
        const { code, language = 'javascript', timeout } = req.body;
        
        if (!code) {
            return res.status(400).json({
                success: false,
                message: 'Code is required'
            });
        }

        const sandboxExecutor = require('../utils/sandboxExecutor');
        
        // Validate code
        const validation = sandboxExecutor.validateCode(code, language);
        if (!validation.valid) {
            return res.status(400).json({
                success: false,
                message: validation.error
            });
        }

        // Execute
        const result = await sandboxExecutor.execute(code, language, { timeout });

        res.json({
            success: true,
            ...result
        });
    } catch (error) {
        console.error('Execute code error:', error);
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/ai-pair/sandbox/stats:
 *   get:
 *     summary: Get sandbox execution statistics
 *     tags:
 *       - AI Pair Programming
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Sandbox statistics
 *       401:
 *         description: Unauthorized
 */
// Get sandbox statistics
router.get('/sandbox/stats', authenticateToken, permissionMatrix.requirePermission('agent', 'basic'), async (req, res) => {
    try {
        const sandboxExecutor = require('../utils/sandboxExecutor');
        const stats = sandboxExecutor.getStats();

        res.json({
            success: true,
            stats
        });
    } catch (error) {
        console.error('Sandbox stats error:', error);
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/ai-pair/review:
 *   post:
 *     summary: Request an AI code review
 *     tags:
 *       - AI Pair Programming
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - code
 *             properties:
 *               code:
 *                 type: string
 *               language:
 *                 type: string
 *               context:
 *                 type: object
 *     responses:
 *       200:
 *         description: AI Code Review response
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 review:
 *                   type: string
 *                 codeBlocks:
 *                   type: array
 *                 aiLimit:
 *                   type: object
 */
router.post('/review', authenticateToken, checkAILimits, permissionMatrix.requirePermission('agent', 'basic'), async (req, res) => {
    try {
        const { code, language, context = {} } = req.body;

        if (!code) {
            return res.status(400).json({
                success: false,
                message: 'Code is required for review'
            });
        }

        const aiResponse = await aiService.reviewCode(code, language, context);

        if (!aiResponse.success) {
            return res.status(500).json({
                success: false,
                message: 'AI review failed: ' + aiResponse.error
            });
        }

        res.json({
            success: true,
            review: aiResponse.content,
            codeBlocks: aiResponse.codeBlocks,
            aiLimit: req.aiLimit
        });
    } catch (error) {
        console.error('Code review error:', error);
        return sendInternalError(req, res, error);
    }
});

/**
 * @swagger
 * /api/ai-pair/debug:
 *   post:
 *     summary: Request AI debugging assistance
 *     tags:
 *       - AI Pair Programming
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - code
 *             properties:
 *               code:
 *                 type: string
 *               language:
 *                 type: string
 *               error:
 *                 type: string
 *               context:
 *                 type: object
 *     responses:
 *       200:
 *         description: AI Debugging response
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 debugAdvice:
 *                   type: string
 *                 codeBlocks:
 *                   type: array
 *                 aiLimit:
 *                   type: object
 */
router.post('/debug', authenticateToken, checkAILimits, permissionMatrix.requirePermission('agent', 'basic'), async (req, res) => {
    try {
        const { code, language, error, context = {} } = req.body;

        if (!code) {
            return res.status(400).json({
                success: false,
                message: 'Code is required for debugging'
            });
        }

        const aiResponse = await aiService.debugCode(code, language, error, context);

        if (!aiResponse.success) {
            return res.status(500).json({
                success: false,
                message: 'AI debugging failed: ' + aiResponse.error
            });
        }

        res.json({
            success: true,
            debugAdvice: aiResponse.content,
            codeBlocks: aiResponse.codeBlocks,
            aiLimit: req.aiLimit
        });
    } catch (error) {
        console.error('AI debugging error:', error);
        return sendInternalError(req, res, error);
    }
});

const axios = require('axios');

const BYOM_CLOUD = {
    anthropic: {
        url: 'https://api.anthropic.com/v1/models',
        headers: (apiKey) => ({ 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' })
    },
    openai: {
        url: 'https://api.openai.com/v1/models',
        headers: (apiKey) => ({ Authorization: `Bearer ${apiKey}` })
    },
    openrouter: {
        url: 'https://openrouter.ai/api/v1/models',
        headers: (apiKey) => ({ Authorization: `Bearer ${apiKey}` })
    },
    grok: {
        url: 'https://api.x.ai/v1/models',
        headers: (apiKey) => ({ Authorization: `Bearer ${apiKey}` })
    }
};

function byomModelIds(payload) {
    const rows = [];
    if (Array.isArray(payload?.data)) rows.push(...payload.data);
    if (Array.isArray(payload?.models)) rows.push(...payload.models);
    return [...new Set(rows.map((item) => {
        if (typeof item === 'string') return item.trim();
        const raw = item?.id || item?.name || '';
        return String(raw).replace(/^models\//, '').trim();
    }).filter((name) => name && name.length <= 160))].slice(0, 24);
}

function isBlockedHost(hostname) {
    const host = String(hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
        return true;
    }
    if (host === '0.0.0.0' || host === '::1' || host === 'metadata.google.internal') return true;
    const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (!ipv4) return false;
    const parts = ipv4.slice(1).map((part) => Number(part));
    if (parts.some((part) => part > 255)) return true;
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0 || a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    return false;
}

function localBaseUrl(raw) {
    let url;
    try {
        url = new URL(String(raw || '').trim());
    } catch {
        return null;
    }
    const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    if (!['localhost', '127.0.0.1', '::1'].includes(host)) return null;
    if (url.username || url.password) return null;
    return url.origin;
}

function publicHttpsBase(raw) {
    let url;
    try {
        url = new URL(String(raw || '').trim());
    } catch {
        return null;
    }
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    if (isBlockedHost(url.hostname)) return null;
    return url.origin + url.pathname.replace(/\/+$/, '');
}

// Checks a key or a local endpoint and returns model ids. The key is not stored.
router.post('/byom/probe', authenticateToken, async (req, res) => {
    try {
        const provider = String(req.body?.provider || '').trim();
        const apiKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';
        const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint.trim() : '';
        let requestUrl = '';
        let headers = { Accept: 'application/json' };

        if (provider === 'gemini') {
            if (!apiKey || apiKey.length > 500) {
                return res.status(400).json({ success: false, message: 'Enter an API key first.' });
            }
            requestUrl = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}&pageSize=20`;
        } else if (BYOM_CLOUD[provider]) {
            if (!apiKey || apiKey.length > 500) {
                return res.status(400).json({ success: false, message: 'Enter an API key first.' });
            }
            requestUrl = BYOM_CLOUD[provider].url;
            headers = { ...headers, ...BYOM_CLOUD[provider].headers(apiKey) };
        } else if (provider === 'custom') {
            const base = publicHttpsBase(endpoint);
            if (!base) {
                return res.status(400).json({ success: false, message: 'Use an https endpoint that is not a private address.' });
            }
            if (apiKey && apiKey.length > 500) {
                return res.status(400).json({ success: false, message: 'That API key is too long.' });
            }
            requestUrl = `${base}/models`;
            if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
        } else if (provider === 'ollama' || provider === 'lm-studio') {
            const origin = localBaseUrl(endpoint);
            if (!origin) {
                return res.status(400).json({ success: false, message: 'Local models are detected on localhost only.' });
            }
            requestUrl = provider === 'ollama' ? `${origin}/api/tags` : `${origin}/v1/models`;
        } else if (provider === 'tunnel') {
            const base = publicHttpsBase(endpoint);
            if (!base) {
                return res.status(400).json({ success: false, message: 'A tunnel needs a public https address.' });
            }
            requestUrl = base;
        } else {
            return res.status(400).json({ success: false, message: 'Unknown provider.' });
        }

        const response = await axios.get(requestUrl, {
            headers,
            timeout: 8000,
            maxRedirects: 0,
            validateStatus: (status) => status >= 200 && status < 300
        });
        const models = provider === 'tunnel' ? [] : byomModelIds(response.data);
        if (provider !== 'tunnel' && !models.length) {
            return res.status(400).json({ success: false, message: 'The endpoint responded, but no models were listed.' });
        }
        await upsertUserByomProvider(req.userId, { provider, apiKey, endpoint, models }).catch(() => {});
        realtimeBus.emitProjectUpdate?.(req.userId, { type: 'agent:byom-updated', provider });
        return res.json({ success: true, models });
    } catch (error) {
        const status = error.response?.status;
        const message = status === 401 || status === 403
            ? 'That key was rejected. Check it and try again.'
            : 'Could not reach that provider.';
        return res.status(400).json({ success: false, message });
    }
});

module.exports = router;
