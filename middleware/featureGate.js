'use strict';

/**
 * Server-side feature-flag gates (P0-4).
 *
 * Deployments and public sandbox previews/handoffs are disabled unless the
 * operator explicitly turns them on. When off, the routes return 404 (not a
 * UI-only hidden state), so a client cannot reach a disabled surface. Execution
 * surfaces (terminals, IDE run, agent runs, spec verification) are NOT gated
 * here.
 *
 * Fail-closed: only the literal value "true" enables a flag.
 */

function flagEnabled(name) {
  return String(process.env[name] || '').trim().toLowerCase() === 'true';
}

function notFound(res) {
  return res.status(404).json({ success: false, message: 'Not found' });
}

function requireDeployments(req, res, next) {
  if (flagEnabled('FEATURE_DEPLOYMENTS')) return next();
  return notFound(res);
}

function requirePreviews(req, res, next) {
  if (flagEnabled('FEATURE_SANDBOX_PREVIEWS')) return next();
  return notFound(res);
}

// Only the public preview sub-paths under /api/sandbox are gated; the
// execution path (/start) keeps working.
function gateSandboxPreviewPaths(req, res, next) {
  const p = req.path || '';
  if (/^\/preview(\/|$)/.test(p) && !flagEnabled('FEATURE_SANDBOX_PREVIEWS')) {
    return notFound(res);
  }
  return next();
}

/**
 * Socket.IO equivalent of the HTTP gates.
 *
 * A namespace that exists only to serve a gated feature is refused at handshake
 * rather than merely hidden in the UI, so a client cannot reach a disabled
 * surface by speaking the socket protocol directly. The client receives a
 * connect_error shaped like the HTTP 404 (`Not found`) — no feature detail, no
 * auth work done behind a disabled flag.
 *
 * Execution namespaces (agent, terminal, IDE, rooms' owners) are NOT gated
 * here: they are the parts of the product that must keep working.
 */
function socketNamespaceGate(flagName) {
  return function namespaceGate(socket, next) {
    if (flagEnabled(flagName)) return next();
    const err = new Error('Not found');
    err.data = { code: 'NOT_FOUND', status: 404 };
    return next(err);
  };
}

/**
 * Shared namespaces (/collab) carry both always-on traffic (presence, cursors)
 * and gated traffic (sandbox preview rooms). The namespace stays open and the
 * gated subscription is refused instead.
 */
function sandboxPreviewRoomsAllowed() {
  return flagEnabled('FEATURE_SANDBOX_PREVIEWS');
}

module.exports = {
  flagEnabled,
  requireDeployments,
  requirePreviews,
  gateSandboxPreviewPaths,
  socketNamespaceGate,
  sandboxPreviewRoomsAllowed,
};
