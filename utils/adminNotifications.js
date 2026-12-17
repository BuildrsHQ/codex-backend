/**
 * Emit platform events into the shared admin notification feed.
 * Best-effort: never throws into the caller (webhooks, ticket creation).
 */
const mongoose = require('mongoose');
const { broadcastAdminNotification, broadcastAdminSync } = require('./adminRealtime');

async function notifyAdmins({ type, severity = 'info', title, message = '', link = '', dedupeKey = null }) {
    if (mongoose.connection.readyState !== 1) return null;
    try {
        const AdminNotification = require('../models/AdminNotification');
        let doc;
        if (dedupeKey) {
            doc = await AdminNotification.findOneAndUpdate(
                { dedupeKey },
                { $setOnInsert: { type, severity, title, message, link, dedupeKey } },
                { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
            );
        } else {
            doc = await AdminNotification.create({ type, severity, title, message, link });
        }
        if (doc) {
            try {
                broadcastAdminNotification(doc);
                broadcastAdminSync('notifications', { id: String(doc._id), type: doc.type, title: doc.title });
                broadcastAdminSync('overview', { type: doc.type });
            } catch (err) {
                // best-effort broadcast
            }
        }
        return doc;
    } catch (error) {
        if (error && error.code === 11000) return null;
        console.error('[admin-notify] failed:', error.message);
        return null;
    }
}

module.exports = { notifyAdmins };
