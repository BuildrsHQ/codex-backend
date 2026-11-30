// Shared emitter so REST routes can push events to the /collab Socket.IO namespace
// without importing the socket setup directly (avoids circular dependencies).
let _io = null;

function setIO(io) { _io = io; }

function emitCollab(room, event, payload) {
    if (_io) {
        _io.of('/collab').to(room).emit(event, payload);
    }
}

// Status of one agent run (queued -> running -> awaiting_review -> ...). Sent
// on every transition so the AI Agents page updates without polling.
function emitAgentExecutionStatus(userId, payload) {
    if (_io && userId) {
        _io.of('/collab').to(`agent:${userId}`).emit('agent:execution-status', {
            userId: String(userId),
            timestamp: new Date().toISOString(),
            ...payload,
        });
    }
}

function emitSandbox(sandboxKey, event, payload) {
    if (_io) {
        _io.of('/collab').to(`sandbox:${sandboxKey}`).emit(event, payload);
    }
}

// Emit real-time progress for a long-running AI agent task
// to a per-user room on the /collab namespace so the UI can stream
// iteration steps as they happen.
function emitAgentProgress(userId, payload) {
    if (_io) {
        const fullPayload = { userId, timestamp: new Date().toISOString(), ...payload };
        _io.of('/collab').to(`agent:${userId}`).emit('agent:progress', fullPayload);
        _io.of('/collab').to(`agent:${userId}`).emit('agent:status', fullPayload);
    }
}

// Push a deployment's status/steps/log chunk to the owning user's sockets on
// /collab. That namespace already joins every connection to `agent:<userId>`,
// so no extra join handshake is needed. Payload shape:
//   { deploymentId, deployment?: { status, steps, ... }, logChunk?, buildLogs? }
function emitDeploymentUpdate(userId, payload) {
    if (!_io || !userId) return false;
    _io.of('/collab').to(`agent:${userId}`).emit('deployment:update', {
        userId: String(userId),
        timestamp: new Date().toISOString(),
        ...payload,
    });
    return true;
}

// Push project/task/spec changes to the owning user's sockets on /collab
// so /projects and ProjectDetails refresh or patch immediately without polling.
function emitProjectUpdate(userId, payload) {
    if (!_io || !userId) return false;
    _io.of('/collab').to(`agent:${userId}`).emit('project:update', {
        userId: String(userId),
        timestamp: new Date().toISOString(),
        ...payload,
    });
    return true;
}

// Push a notification to a user's sockets on the /notifications namespace.
// Called after the notification row is persisted, so a client that misses the
// push can still fetch it from the REST API.
function emitNotification(userId, payload) {
    if (_io && userId) {
        _io.of('/notifications').to(`user:${userId}`).emit('notification:new', payload);
        return true;
    }
    return false;
}

// Emit authoritative unread count + by-category to all of a user's sockets.
// Called whenever the read/unread state changes via REST API so every open
// tab updates its bell badge in real time instead of drifting out of sync.
async function emitNotificationCount(userId) {
    if (!_io || !userId) return false;
    try {
        const NotificationService = require('./notificationService');
        const count = await NotificationService.getUnreadCount(userId);
        const byCategory = await NotificationService.getUnreadByCategory(userId);
        _io.of('/notifications').to(`user:${userId}`).emit('notification:count', {
            count,
            byCategory: byCategory || {},
        });
        return true;
    } catch (error) {
        console.error('[realtimeBus] emitNotificationCount failed:', error.message);
        return false;
    }
}

// A server-owned notification disappeared (e.g. the trial ended). Clients use
// this to drop the row immediately instead of waiting for the next refetch.
function emitNotificationRemoved(userId, payload) {
    if (_io && userId) {
        _io.of('/notifications').to(`user:${userId}`).emit('notification:removed', payload);
        return true;
    }
    return false;
}

function emitProfileUpdate(userId, profileData) {
    if (!_io) return;

    // Emit to meeting namespace (for users in meeting rooms)
    const meetingNamespace = _io.of('/meeting');
    meetingNamespace.to(`user:${userId}`).emit('profile-updated', {
        userId,
        ...profileData
    });

    // Emit to default namespace (for users on other platform pages)
    _io.to(`user:${userId}`).emit('profile-updated', {
        userId,
        ...profileData
    });
}

function emitWorkspaceChange(workspaceId, event, data) {
    if (!_io) return;

    const payload = {
        workspaceId,
        event,
        data,
        timestamp: new Date().toISOString()
    };

    _io.to(`workspace:${workspaceId}`).emit('workspace:change', payload);
    _io.of('/collab').to(`workspace:${workspaceId}`).emit('workspace:change', payload);

    const terminalNamespace = _io.of('/terminal');
    terminalNamespace.emit('workspace:change', payload);
}

// Subagent progress events on the /collab namespace, routed to the owning
// user's `agent:<userId>` room — the same room LiveExecutionDrawer joins.
// Payload shape: { subagentExecutionId, parentExecutionId, role, status, phase, message, output?, error? }
function emitSubagentSpawned(userId, payload) {
    if (!_io || !userId) return false;
    _io.of('/collab').to(`agent:${userId}`).emit('agent:subagent:spawned', {
        userId,
        timestamp: new Date().toISOString(),
        ...payload,
    });
    return true;
}

function emitSubagentProgress(userId, payload) {
    if (!_io || !userId) return false;
    _io.of('/collab').to(`agent:${userId}`).emit('agent:subagent:progress', {
        userId,
        timestamp: new Date().toISOString(),
        ...payload,
    });
    return true;
}

function emitSubagentComplete(userId, payload) {
    if (!_io || !userId) return false;
    _io.of('/collab').to(`agent:${userId}`).emit('agent:subagent:complete', {
        userId,
        timestamp: new Date().toISOString(),
        ...payload,
    });
    return true;
}

function emitSubagentError(userId, payload) {
    if (!_io || !userId) return false;
    _io.of('/collab').to(`agent:${userId}`).emit('agent:subagent:error', {
        userId,
        timestamp: new Date().toISOString(),
        ...payload,
    });
    return true;
}

module.exports = { setIO, emitCollab, emitSandbox, emitAgentProgress, emitAgentExecutionStatus, emitDeploymentUpdate, emitProjectUpdate, emitNotification, emitNotificationRemoved, emitProfileUpdate, emitWorkspaceChange, emitSubagentSpawned, emitSubagentProgress, emitSubagentComplete, emitSubagentError, emitNotificationCount };
