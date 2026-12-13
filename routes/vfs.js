/**
 * Virtual File System API Routes
 * Provides lazy loading and efficient file management
 */

const { sendInternalError } = require('../utils/httpErrors');
const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const vfs = require('../utils/virtualFileSystem');
const codeSearchService = require('../utils/codeSearchService');
const CodeFile = require('../models/CodeFile');
const { emitWorkspaceChange } = require('../utils/realtimeBus');
const { userCanAccessProject } = require('../utils/specAccess');
// Tenant isolation (audit rec 7): every workspaceId/fileId below is verified.
// requirePermission('vfs', …) only gates tiers — its resource check has no
// 'vfs' case, so without these guards any user could read/mutate any workspace.
const {
    assertFileAccess,
    assertCompanyAccess,
    assertCompanyMembership,
} = require('../middleware/workspaceAccess');
const { authenticateToken } = require('../middleware/auth');
const { checkTrialStatus } = require('../middleware/trial');
const { enforceStorageLimit } = require('../middleware/tierEnforcement');
const permissionMatrix = require('../middleware/permissionMatrix');

// A file/folder may only be attached to a project the caller can reach.
async function canUseProject(projectId, userId) {
    if (!projectId) return true;
    if (!mongoose.isValidObjectId(projectId)) return false;
    return userCanAccessProject(projectId, userId);
}

/**
 * @swagger
 * /api/vfs/tree/{workspaceId}:
 *   get:
 *     summary: Get file tree for workspace
 *     tags:
 *       - VFS API
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: workspaceId
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *         description: Workspace ID
 *     responses:
 *       200:
 *         description: File tree retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 tree:
 *                   type: object
 *                   description: File tree structure
 *       401:
 *         description: Unauthorized - invalid or missing token
 *       500:
 *         description: Internal server error
 */
router.get('/tree/:workspaceId', authenticateToken, permissionMatrix.requirePermission('vfs', 'read'), async (req, res) => {
  try {
    const { workspaceId } = req.params;

    if (!(await assertCompanyMembership(workspaceId, req.userId, res))) return;

    const tree = await vfs.getTree(workspaceId);
    
    res.json({ 
      success: true, 
      tree 
    });
  } catch (error) {
    console.error('VFS tree error:', error);
    res.status(500).json({ error: 'Failed to get file tree' });
  }
});

/**
 * @swagger
 * /api/vfs/file/{fileId}:
 *   get:
 *     summary: Read file content (lazy loaded)
 *     tags:
 *       - Virtual File System
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: fileId
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *       - name: workspaceId
 *         in: query
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: File content retrieved
 *       400:
 *         description: Missing workspaceId
 *       401:
 *         description: Unauthorized
 */
router.get('/file/:fileId', authenticateToken, permissionMatrix.requirePermission('vfs', 'read'), async (req, res) => {
  try {
    const { fileId } = req.params;
    const { workspaceId } = req.query;

    if (!workspaceId) {
      return res.status(400).json({ error: 'workspaceId is required' });
    }

    if (!(await assertCompanyMembership(workspaceId, req.userId, res))) return;

    const file = await vfs.readFile(fileId, workspaceId);
    
    res.json({ 
      success: true, 
      file 
    });
  } catch (error) {
    console.error('VFS read error:', error);
    return sendInternalError(req, res, error, { envelope: 'error' });
  }
});

/**
 * @swagger
 * /api/vfs/file-by-path:
 *   get:
 *     summary: Read file by path
 *     tags:
 *       - Virtual File System
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: path
 *         in: query
 *         required: true
 *         schema:
 *           type: string
 *       - name: workspaceId
 *         in: query
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: File content retrieved
 *       400:
 *         description: Missing required parameters
 *       401:
 *         description: Unauthorized
 */
router.get('/file-by-path', authenticateToken, async (req, res) => {
  try {
    const { path, workspaceId } = req.query;

    if (!path || !workspaceId) {
      return res.status(400).json({ error: 'path and workspaceId are required' });
    }

    if (!(await assertCompanyMembership(workspaceId, req.userId, res))) return;

    const file = await vfs.readFileByPath(path, workspaceId);
    
    res.json({ 
      success: true, 
      file 
    });
  } catch (error) {
    console.error('VFS read by path error:', error);
    return sendInternalError(req, res, error, { envelope: 'error' });
  }
});

/**
 * @swagger
 * /api/vfs/file-chunked/{fileId}:
 *   get:
 *     summary: Read file in chunks (for large files)
 *     tags:
 *       - Virtual File System
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: fileId
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *       - name: workspaceId
 *         in: query
 *         required: true
 *         schema:
 *           type: string
 *       - name: chunkSize
 *         in: query
 *         schema:
 *           type: integer
 *           default: 102400
 *     responses:
 *       200:
 *         description: File chunks retrieved
 *       401:
 *         description: Unauthorized
 */
router.get('/file-chunked/:fileId', authenticateToken, async (req, res) => {
  try {
    const { fileId } = req.params;
    const { workspaceId, chunkSize } = req.query;

    if (!workspaceId) {
      return res.status(400).json({ error: 'workspaceId is required' });
    }

    if (!(await assertCompanyMembership(workspaceId, req.userId, res))) return;

    const chunks = await vfs.readFileChunked(
      fileId, 
      workspaceId, 
      parseInt(chunkSize) || 102400
    );
    
    res.json({ 
      success: true, 
      chunks,
      totalChunks: chunks.length
    });
  } catch (error) {
    console.error('VFS chunked read error:', error);
    return sendInternalError(req, res, error, { envelope: 'error' });
  }
});

/**
 * Get file metadata (without content)
 * GET /api/vfs/metadata/:fileId
 */
router.get('/metadata/:fileId', authenticateToken, async (req, res) => {
  try {
    const { fileId } = req.params;
    const { workspaceId } = req.query;

    if (!workspaceId) {
      return res.status(400).json({ error: 'workspaceId is required' });
    }

    if (!(await assertCompanyMembership(workspaceId, req.userId, res))) return;

    const metadata = await vfs.getMetadata(fileId, workspaceId);
    
    if (!metadata) {
      return res.status(404).json({ error: 'File not found' });
    }

    res.json({ 
      success: true, 
      metadata 
    });
  } catch (error) {
    console.error('VFS metadata error:', error);
    return sendInternalError(req, res, error, { envelope: 'error' });
  }
});

/**
 * Search files by name (fast, uses index)
 * GET /api/vfs/search-name
 */
router.get('/search-name', authenticateToken, async (req, res) => {
  try {
    const { query, workspaceId } = req.query;

    if (!query || !workspaceId) {
      return res.status(400).json({ error: 'query and workspaceId are required' });
    }

    if (!(await assertCompanyMembership(workspaceId, req.userId, res))) return;

    const results = vfs.searchByName(query, workspaceId);
    
    res.json({ 
      success: true, 
      results,
      count: results.length
    });
  } catch (error) {
    console.error('VFS name search error:', error);
    return sendInternalError(req, res, error, { envelope: 'error' });
  }
});

/**
 * Full-text search in file content
 * GET /api/vfs/search
 */
router.get('/search', authenticateToken, permissionMatrix.requirePermission('vfs', 'search'), async (req, res) => {
  try {
    const { query, workspaceId, limit, offset } = req.query;

    if (!query || !workspaceId) {
      return res.status(400).json({ error: 'query and workspaceId are required' });
    }

    if (!(await assertCompanyMembership(workspaceId, req.userId, res))) return;

    const results = await codeSearchService.search(query, workspaceId, {
      limit: parseInt(limit) || 50,
      offset: parseInt(offset) || 0
    });
    
    res.json({ 
      success: true, 
      ...results
    });
  } catch (error) {
    console.error('VFS search error:', error);
    return sendInternalError(req, res, error, { envelope: 'error' });
  }
});

/**
 * Search by language
 * GET /api/vfs/search-language
 */
router.get('/search-language', authenticateToken, async (req, res) => {
  try {
    const { language, workspaceId, limit } = req.query;

    if (!language || !workspaceId) {
      return res.status(400).json({ error: 'language and workspaceId are required' });
    }

    if (!(await assertCompanyMembership(workspaceId, req.userId, res))) return;

    const results = await codeSearchService.searchByLanguage(language, workspaceId, {
      limit: parseInt(limit) || 100
    });
    
    res.json({ 
      success: true, 
      ...results
    });
  } catch (error) {
    console.error('VFS language search error:', error);
    return sendInternalError(req, res, error, { envelope: 'error' });
  }
});

/**
 * Get workspace statistics
 * GET /api/vfs/stats/:workspaceId
 */
router.get('/stats/:workspaceId', authenticateToken, async (req, res) => {
  try {
    const { workspaceId } = req.params;

    if (!(await assertCompanyMembership(workspaceId, req.userId, res))) return;

    const stats = await vfs.getStats(workspaceId);
    
    res.json({ 
      success: true, 
      stats 
    });
  } catch (error) {
    console.error('VFS stats error:', error);
    return sendInternalError(req, res, error, { envelope: 'error' });
  }
});

/**
 * Rebuild file index
 * POST /api/vfs/rebuild-index/:workspaceId
 */
router.post('/rebuild-index/:workspaceId', authenticateToken, permissionMatrix.requirePermission('vfs', 'index'), async (req, res) => {
  try {
    const { workspaceId } = req.params;

    if (!(await assertCompanyMembership(workspaceId, req.userId, res))) return;

    const result = await vfs.buildIndex(workspaceId);
    
    res.json({ 
      success: true, 
      message: 'Index rebuilt successfully',
      ...result
    });
  } catch (error) {
    console.error('VFS rebuild index error:', error);
    return sendInternalError(req, res, error, { envelope: 'error' });
  }
});

/**
 * Rebuild search index
 * POST /api/vfs/rebuild-search/:workspaceId
 */
router.post('/rebuild-search/:workspaceId', authenticateToken, async (req, res) => {
  try {
    const { workspaceId } = req.params;

    if (!(await assertCompanyMembership(workspaceId, req.userId, res))) return;

    const result = await codeSearchService.rebuildIndex(workspaceId);
    
    res.json({ 
      success: true, 
      message: 'Search index rebuilt successfully',
      ...result
    });
  } catch (error) {
    console.error('VFS rebuild search error:', error);
    return sendInternalError(req, res, error, { envelope: 'error' });
  }
});

/**
 * Clear cache for workspace
 * POST /api/vfs/clear-cache/:workspaceId
 */
router.post('/clear-cache/:workspaceId', authenticateToken, async (req, res) => {
  try {
    const { workspaceId } = req.params;

    if (!(await assertCompanyMembership(workspaceId, req.userId, res))) return;

    vfs.clearCache(workspaceId);
    
    res.json({ 
      success: true, 
      message: 'Cache cleared successfully'
    });
  } catch (error) {
    console.error('VFS clear cache error:', error);
    return sendInternalError(req, res, error, { envelope: 'error' });
  }
});

/**
 * Get search service stats
 * GET /api/vfs/search-stats
 */
router.get('/search-stats', authenticateToken, async (req, res) => {
  try {
    const stats = await codeSearchService.getStats();
    
    res.json({ 
      success: true, 
      stats 
    });
  } catch (error) {
    console.error('VFS search stats error:', error);
    res.status(500).json({ error: 'Failed to get search stats' });
  }
});

/**
 * Create a new file via VFS
 * POST /api/vfs/files
 */
router.post('/files', authenticateToken, checkTrialStatus, enforceStorageLimit(), permissionMatrix.requirePermission('vfs', 'write'), async (req, res) => {
  try {
    const { name, language, content, path, companyId, projectId } = req.body;
    
    if (!name || !companyId) {
      return res.status(400).json({ error: 'name and companyId are required' });
    }

    if (!(await assertCompanyAccess(companyId, req.userId, res, 'write'))) return;
    if (projectId && !(await canUseProject(projectId, req.userId))) {
      return res.status(403).json({ error: 'Access denied' });
    }

    const file = await vfs.createFile({
      name,
      language: (language || 'text').toLowerCase(),
      content: content || '',
      path: path || '/',
      company: companyId,
      project: projectId,
      createdBy: req.userId,
      lastModifiedBy: req.userId
    }, companyId);
    
    emitWorkspaceChange(companyId, 'file:created', {
      file: {
        _id: file._id,
        name: file.name,
        path: file.path,
        language: file.language,
        company: file.company
      }
    });
    
    res.json({
      success: true,
      file: file.toObject ? file.toObject() : file
    });
  } catch (error) {
    console.error('VFS create file error:', error);
    if (error.code === 11000) {
      return res.status(409).json({ error: 'A file already exists at this path' });
    }
    res.status(500).json({ error: 'Failed to create file' });
  }
});

/**
 * Update a file via VFS
 * PUT /api/vfs/files/:fileId
 */
router.put('/files/:fileId', authenticateToken, checkTrialStatus, enforceStorageLimit(), permissionMatrix.requirePermission('vfs', 'write'), async (req, res) => {
  try {
    const { fileId } = req.params;
    const { content, name, language } = req.body;
    
    const file = await CodeFile.findOne({
      _id: fileId,
      $or: [
        { company: null, createdBy: req.userId },
        { company: { $ne: null } }
      ]
    });
    if (!(await assertFileAccess(file, req.userId, res, 'write'))) return;

    if (content !== undefined) file.content = content;
    if (name) file.name = name;
    if (language) file.language = language.toLowerCase();
    file.lastModifiedBy = req.userId;
    file.updatedAt = new Date();
    
    await file.save();
    
    // Update VFS cache and index
    const workspaceId = file.company ? String(file.company) : null;
    await vfs.writeFile(fileId, file.content, workspaceId);
    
    emitWorkspaceChange(workspaceId, 'file:updated', {
      file: {
        _id: file._id,
        name: file.name,
        path: file.path,
        language: file.language,
        content: file.content,
        company: file.company
      }
    });
    
    res.json({
      success: true,
      file: file.toObject ? file.toObject() : file
    });
  } catch (error) {
    console.error('VFS update file error:', error);
    return sendInternalError(req, res, error, { envelope: 'error' });
  }
});

/**
 * Delete a file via VFS
 * DELETE /api/vfs/files/:fileId
 */
router.delete('/files/:fileId', authenticateToken, permissionMatrix.requirePermission('vfs', 'write'), async (req, res) => {
  try {
    const { fileId } = req.params;
    
    const file = await CodeFile.findOne({
      _id: fileId,
      $or: [
        { company: null, createdBy: req.userId },
        { company: { $ne: null } }
      ]
    });
    if (!(await assertFileAccess(file, req.userId, res, 'manage'))) return;

    const workspaceId = file.company ? String(file.company) : null;

    await vfs.deleteFile(fileId, workspaceId);
    
    emitWorkspaceChange(workspaceId, 'file:deleted', {
      fileId,
      path: file.path,
      company: workspaceId
    });
    
    res.json({
      success: true,
      message: 'File deleted successfully'
    });
  } catch (error) {
    console.error('VFS delete file error:', error);
    return sendInternalError(req, res, error, { envelope: 'error' });
  }
});

/**
 * Create a new folder via VFS
 * POST /api/vfs/folders
 * Folders are virtual - represented by the path hierarchy.
 * This endpoint creates a placeholder file to establish the folder structure.
 */
// Editor file/folder creation is authenticated-only by convention (the
// code-editor routes that create and save files carry no tier gate either) —
// gating folders on vfs:write made "New Folder" return 403 Permission denied
// for developer-tier users while file creation worked fine.
router.post('/folders', authenticateToken, async (req, res) => {
  try {
    const { name, path, projectId } = req.body;
    let { companyId } = req.body;
    
    if (!name) {
      return res.status(400).json({ error: 'name is required' });
    }

    // Same fallback as file creation: without an explicit workspace, use a
    // company the user belongs to so folders can be created from the editor
    // even when no workspace is selected.
    if (!companyId) {
      const Company = require('../models/Company');
      const mine = await Company.findOne({
        $or: [{ owner: req.userId }, { 'members.user': req.userId }]
      }).select('_id').lean();
      if (!mine) {
        return res.status(400).json({ error: 'You must be in a workspace to create folders.' });
      }
      companyId = mine._id;
    }

    // An explicit companyId must be one of the caller's (the fallback above
    // already is, and passes this check trivially). Creating a folder writes a
    // placeholder file, so viewers are read-only here too.
    if (!(await assertCompanyAccess(companyId, req.userId, res, 'write'))) return;
    if (projectId && !(await canUseProject(projectId, req.userId))) {
      return res.status(403).json({ error: 'Access denied' });
    }

    const folderPath = path === '/' ? `/${name}` : `${path}/${name}`;
    
    // Create a .gitkeep placeholder file to establish the folder in the tree
    const file = await vfs.createFile({
      name: '.gitkeep',
      language: 'text',
      content: '',
      path: folderPath,
      company: companyId,
      project: projectId,
      createdBy: req.userId,
      lastModifiedBy: req.userId
    }, companyId);
    
    emitWorkspaceChange(companyId, 'folder:created', {
      name,
      path: folderPath,
      company: companyId
    });
    
    res.json({
      success: true,
      folder: {
        name,
        path: folderPath,
        placeholderFile: file.toObject ? file.toObject() : file
      }
    });
  } catch (error) {
    console.error('VFS create folder error:', error);
    return sendInternalError(req, res, error, { envelope: 'error' });
  }
});

module.exports = router;
