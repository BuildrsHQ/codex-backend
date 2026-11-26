const express = require('express');
const router = express.Router();
const { authenticateToken: auth } = require('../middleware/auth');
const NotificationService = require('../utils/notificationService');
const { syncTrialNotification } = require('../utils/trialNotification');
const { emitNotificationCount } = require('../utils/realtimeBus');

const currentUserId = (req) => req.userId || req.user?.userId || req.user?.id;

// Never let a background trial sync turn a read into a 500 or an unhandled
// rejection. Catch and log here, then serve the notifications that exist.
function runTrialSync(userId) {
    try {
        return Promise.resolve(syncTrialNotification(userId)).catch((error) => {
            console.error('[notifications] trial sync failed:', error.message);
        });
    } catch (error) {
        console.error('[notifications] trial sync failed:', error.message);
        return Promise.resolve();
    }
}

const asyncRoute = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/**
 * @swagger
 * /api/notifications:
 *   get:
 *     summary: Get user notifications
 *     tags:
 *       - Notifications
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: limit
 *         in: query
 *         schema:
 *           type: integer
 *           default: 50
 *       - name: skip
 *         in: query
 *         schema:
 *           type: integer
 *           default: 0
 *       - name: unreadOnly
 *         in: query
 *         schema:
 *           type: boolean
 *           default: false
 *     responses:
 *       200:
 *         description: List of notifications
 *       401:
 *         description: Unauthorized
 */
// Get user notifications
router.get('/', auth, async (req, res) => {
    try {
        const { limit, skip, unreadOnly, readOnly } = req.query;
        const userId = currentUserId(req);

        // The trial reminder is server-owned: reconcile it before reading so
        // the list is never missing it during a trial, and never keeps it
        // after one ends.
        await runTrialSync(userId);

        const [notifications, count, byCategory, total] = await Promise.all([
            NotificationService.getNotifications(userId, {
                limit,
                skip,
                unreadOnly: unreadOnly === 'true',
                readOnly: readOnly === 'true',
            }),
            NotificationService.getUnreadCount(userId),
            NotificationService.getUnreadByCategory(userId),
            NotificationService.getTotalCount(userId),
        ]);

        res.json({
            success: true,
            notifications,
            count,
            byCategory,
            total,
            // Size of the page the caller asked for (for "load more").
            filteredTotal: readOnly === 'true'
                ? Math.max(0, total - count)
                : unreadOnly === 'true'
                    ? count
                    : total,
        });
    } catch (error) {
        console.error('Get notifications error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to get notifications'
        });
    }
});

/**
 * @swagger
 * /api/notifications/unread-count:
 *   get:
 *     summary: Get unread notification count
 *     tags:
 *       - Notifications
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Unread notification count
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 count:
 *                   type: integer
 *       401:
 *         description: Unauthorized
 */
// Get unread count
router.get('/unread-count', auth, async (req, res) => {
    try {
        const userId = currentUserId(req);
        await runTrialSync(userId);
        const count = await NotificationService.getUnreadCount(userId);

        res.json({
            success: true,
            count
        });
    } catch (error) {
        console.error('Get unread count error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to get unread count'
        });
    }
});

/**
 * @swagger
 * /api/notifications/{id}/read:
 *   put:
 *     summary: Mark notification as read
 *     tags:
 *       - Notifications
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *         description: Notification ID
 *     responses:
 *       200:
 *         description: Notification marked as read
 *       404:
 *         description: Notification not found
 *       401:
 *         description: Unauthorized
 */
// Mark notification as read
router.put('/:id/read', auth, async (req, res) => {
    try {
        const userId = currentUserId(req);
        const notificationId = req.params.id;

        const notification = await NotificationService.markAsRead(notificationId, userId);

        if (!notification) {
            return res.status(404).json({
                success: false,
                message: 'Notification not found'
            });
        }

        // Push authoritative unread count to all of the user's open tabs
        // so bell badges stay in sync across devices.
        await emitNotificationCount(userId);

        res.json({
            success: true,
            notification
        });
    } catch (error) {
        console.error('Mark as read error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to mark notification as read'
        });
    }
});

/**
 * @swagger
 * /api/notifications/{id}/unread:
 *   put:
 *     summary: Mark notification as unread
 *     tags:
 *       - Notifications
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *         description: Notification ID
 *     responses:
 *       200:
 *         description: Notification marked as unread
 *       404:
 *         description: Notification not found
 *       401:
 *         description: Unauthorized
 */
// Mark notification as unread
router.put('/:id/unread', auth, async (req, res) => {
    try {
        const userId = currentUserId(req);
        const notificationId = req.params.id;

        const notification = await NotificationService.markAsUnread(notificationId, userId);

        if (!notification) {
            return res.status(404).json({
                success: false,
                message: 'Notification not found'
            });
        }

        // Push authoritative unread count to all of the user's open tabs
        // so bell badges stay in sync across devices.
        await emitNotificationCount(userId);

        res.json({
            success: true,
            notification
        });
    } catch (error) {
        console.error('Mark as unread error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to mark notification as unread'
        });
    }
});

/**
 * @swagger
 * /api/notifications/read-all:
 *   put:
 *     summary: Mark all notifications as read
 *     tags:
 *       - Notifications
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: All notifications marked as read
 *       401:
 *         description: Unauthorized
 */
// Mark all notifications as read
router.put('/read-all', auth, async (req, res) => {
    try {
        const userId = currentUserId(req);
        const modifiedCount = await NotificationService.markAllAsRead(userId);

        // Push authoritative count (0) to all of the user's open tabs
        await emitNotificationCount(userId);

        res.json({
            success: true,
            modifiedCount
        });
    } catch (error) {
        console.error('Mark all as read error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to mark all as read'
        });
    }
});

/**
 * @swagger
 * /api/notifications/{id}:
 *   delete:
 *     summary: Delete a notification
 *     tags:
 *       - Notifications
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *         description: Notification ID
 *     responses:
 *       200:
 *         description: Notification deleted
 *       404:
 *         description: Notification not found
 *       401:
 *         description: Unauthorized
 */
/**
 * @swagger
 * /api/notifications/read-all:
 *   delete:
 *     summary: Delete all read notifications
 *     tags:
 *       - Notifications
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: All read notifications deleted
 *       401:
 *         description: Unauthorized
 */
// Delete all read notifications
router.delete('/read-all', auth, async (req, res) => {
    try {
        const userId = currentUserId(req);
        const deletedCount = await NotificationService.deleteAllRead(userId);

        res.json({
            success: true,
            deletedCount
        });
    } catch (error) {
        console.error('Delete all read error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to delete read notifications'
        });
    }
});

/**
 * @swagger
 * /api/notifications/preferences:
 *   get:
 *     summary: Get notification preferences (sound, categories)
 *     tags:
 *       - Notifications
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Current preferences
 *       401:
 *         description: Unauthorized
 */
router.get('/preferences', auth, async (req, res) => {
    try {
        const preferences = await NotificationService.getPreferences(currentUserId(req));
        res.json({ success: true, preferences });
    } catch (error) {
        console.error('Get notification preferences error:', error);
        res.status(500).json({ success: false, message: 'Failed to get preferences' });
    }
});

/**
 * @swagger
 * /api/notifications/preferences:
 *   put:
 *     summary: Update notification preferences
 *     tags:
 *       - Notifications
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Updated preferences
 *       401:
 *         description: Unauthorized
 */
router.put('/preferences', auth, async (req, res) => {
    try {
        const preferences = await NotificationService.updatePreferences(
            currentUserId(req),
            req.body || {}
        );
        res.json({ success: true, preferences });
    } catch (error) {
        console.error('Update notification preferences error:', error);
        res.status(500).json({ success: false, message: 'Failed to update preferences' });
    }
});

/**
 * @swagger
 * /api/notifications:
 *   delete:
 *     summary: Delete multiple notifications (bulk "Delete All" on the page)
 *     tags:
 *       - Notifications
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               ids:
 *                 type: array
 *                 items:
 *                   type: string
 *     responses:
 *       200:
 *         description: Notifications deleted (scoped to the caller)
 *       400:
 *         description: No valid ids supplied
 *       401:
 *         description: Unauthorized
 */
// Delete multiple notifications. Declared before /:id so the base path is
// never mistaken for an id.
router.delete('/', auth, async (req, res) => {
    try {
        const userId = currentUserId(req);
        const ids = req.body?.ids;
        if (!Array.isArray(ids) || !ids.length) {
            return res.status(400).json({
                success: false,
                message: 'ids must be a non-empty array'
            });
        }

        const { deletedCount, skipped } = await NotificationService.deleteNotifications(userId, ids);

        // Push authoritative count to all of the user's open tabs so badges
        // stay in sync after bulk deletion.
        await emitNotificationCount(userId);

        res.json({
            success: true,
            deletedCount,
            skipped,
            // The UI keeps locked rows visible and explains why.
            message: skipped
                ? `${skipped} notification${skipped === 1 ? '' : 's'} can't be deleted until the trial ends`
                : 'Notifications deleted'
        });
    } catch (error) {
        console.error('Bulk delete notifications error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to delete notifications'
        });
    }
});

// Delete notification
router.delete('/:id', auth, async (req, res) => {
    try {
        const userId = currentUserId(req);
        const notificationId = req.params.id;

        const result = await NotificationService.deleteNotification(notificationId, userId);

        // Push authoritative count to all of the user's open tabs so badges
        // stay in sync after deletion.
        await emitNotificationCount(userId);

        if (result.status === 'missing') {
            return res.status(404).json({
                success: false,
                message: 'Notification not found'
            });
        }

        if (result.status === 'locked') {
            return res.status(409).json({
                success: false,
                code: 'NOTIFICATION_LOCKED',
                message: 'This notification stays until your trial ends'
            });
        }

        res.json({
            success: true,
            message: 'Notification deleted'
        });
    } catch (error) {
        console.error('Delete notification error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to delete notification'
        });
    }
});

module.exports = router;
module.exports.runTrialSync = runTrialSync;
