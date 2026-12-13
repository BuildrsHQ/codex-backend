/**
 * Realtime socket handling and broadcast for the BuildrsHQ Admin Panel.
 * Emits real-time synchronization events to authenticated platform admins.
 */
const jwt = require('jsonwebtoken');
const { isTokenVersionCurrent } = require('../middleware/auth');

let adminNamespace = null;

/**
 * Verify an admin socket handshake: signature, live platform-admin account,
 * and the account's current tokenVersion. The version check matters: a
 * password change / logout-all / ban bumps it, and a pre-bump credential must
 * not reconnect to live admin broadcasts. Throws an Error with a stable
 * message on any failure.
 */
async function authenticateAdminSocketToken(socket) {
    const token = socket.handshake.auth?.token || socket.handshake.headers?.authorization?.replace(/^Bearer\s+/i, '');
    if (!token) {
        throw new Error('Authentication token required');
    }

    let decoded;
    try {
        decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    } catch {
        throw new Error('Invalid admin session token');
    }

    const userId = decoded.userId || decoded.id;
    if (!userId) {
        throw new Error('Invalid token payload');
    }

    const User = require('../models/User');
    const user = await User.findById(userId).select('platformRole tokenVersion isBanned email fullName').lean();
    if (!user || user.isBanned) {
        throw new Error('Account inactive');
    }

    if (user.platformRole !== 'admin' && user.platformRole !== 'super_admin') {
        throw new Error('Platform admin privileges required');
    }

    if (!isTokenVersionCurrent(decoded.tokenVersion, user.tokenVersion)) {
        throw new Error('Session has been revoked. Please sign in again.');
    }

    return {
        userId: String(user._id),
        admin: {
            id: String(user._id),
            email: user.email,
            role: user.platformRole,
        },
    };
}

function initAdminRealtime(io) {
    if (!io) return;
    const ns = io.of('/admin');
    adminNamespace = ns;

    ns.use(async (socket, next) => {
        try {
            const { userId, admin } = await authenticateAdminSocketToken(socket);
            socket.userId = userId;
            socket.admin = admin;
            next();
        } catch (err) {
            next(new Error(err.message || 'Authentication error'));
        }
    });

    ns.on('connection', (socket) => {
        // Automatically join the shared admin broadcast room
        socket.join('platform:admins');

        socket.on('admin:ping', () => {
            socket.emit('admin:pong', { at: Date.now() });
        });
    });

    return ns;
}

/**
 * Broadcast domain sync event to all connected admin clients.
 * @param {'overview'|'users'|'finance'|'billing'|'disputes'|'insights'|'notifications'|'settings'} domain
 * @param {object} payload
 */
function broadcastAdminSync(domain, payload = {}) {
    if (!adminNamespace) return;
    try {
        adminNamespace.to('platform:admins').emit('admin:sync', {
            domain,
            payload,
            at: Date.now()
        });
    } catch (err) {
        console.error('[adminRealtime] broadcast sync error:', err.message);
    }
}

/**
 * Broadcast notification to all connected admin clients.
 * @param {object} notification
 */
function broadcastAdminNotification(notification) {
    if (!adminNamespace) return;
    try {
        adminNamespace.to('platform:admins').emit('admin:notification', notification);
    } catch (err) {
        console.error('[adminRealtime] broadcast notification error:', err.message);
    }
}

module.exports = {
    initAdminRealtime,
    authenticateAdminSocketToken,
    broadcastAdminSync,
    broadcastAdminNotification
};
