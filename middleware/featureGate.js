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

module.exports = {
  flagEnabled,
  requireDeployments,
  requirePreviews,
  gateSandboxPreviewPaths,
};
