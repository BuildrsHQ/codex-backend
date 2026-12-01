/**
 * Sentry error tracking. DSN-gated: no SENTRY_DSN, no traffic — the rest of
 * the app must never depend on this module.
 */
const { scrubEvent, scrubBreadcrumb } = require('./sentryPii');

let enabled = false;

try {
  if (process.env.SENTRY_DSN) {
    // eslint-disable-next-line global-require
    const Sentry = require('@sentry/node');
    // Same PII scrub as server.js: if this client is ever initialised after the
    // main one it would otherwise replace the options and drop the scrub.
    Sentry.init({
      dsn: process.env.SENTRY_DSN,
      environment: process.env.NODE_ENV || 'development',
      tracesSampleRate: parseFloat(process.env.SENTRY_TRACES_SAMPLE_RATE || '0'),
      sendDefaultPii: false,
      beforeSend: scrubEvent,
      beforeBreadcrumb: scrubBreadcrumb,
    });
    enabled = true;
  }
} catch (err) {
  // Broken install must never take down boot; local console still logs.
  console.error('Sentry init failed (continuing without it):', err.message);
}

function captureError(err, context) {
  if (!enabled) return;
  try {
    // eslint-disable-next-line global-require
    const Sentry = require('@sentry/node');
    if (context) {
      Sentry.withScope((scope) => {
        if (context.userId) scope.setUser({ id: String(context.userId) });
        if (context.route) scope.setTag('route', context.route);
        Sentry.captureException(err);
      });
    } else {
      Sentry.captureException(err);
    }
  } catch {
    // Reporting must never throw into request handling.
  }
}

module.exports = { captureError, isEnabled: () => enabled };
