/**
 * PII scrubbing for Sentry events and breadcrumbs.
 *
 * The published privacy policy promises that crash diagnostics carry error
 * details, an internal user id, the affected route, device/browser info and
 * limited traces — and never request bodies, query strings, code, messages,
 * emails or payment details (docs/legal/privacy-policy.md). Every event and
 * breadcrumb is passed through here before it leaves the process.
 *
 * Deliberately pure: no `@sentry/*` import, so it is unit-testable and cannot
 * initialize a second client. The frontend mirrors this in
 * buildrs-frontend/lib/sentryPii.js (separate package, cannot import this).
 */

// Field names whose value must never be transmitted, matched against object
// keys and header names. `auth(?!or)` keeps "author"-style keys scrubbable
// without nuking every field containing "author".
const SENSITIVE_KEY = /(pass(word|wd)?|secret|token|api[-_]?key|apikey|auth(?!or)|cookie|session|csrf|xsrf|otp|credential|private[-_]?key|card[-_]?number|iban|ssn)/i;

// Headers that leak credentials or the client's network address even when the
// key itself does not look sensitive.
const SENSITIVE_HEADER = /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-auth-token|x-access-token|x-csrf-token|x-xsrf-token|x-forwarded-for|x-real-ip|cf-connecting-ip|true-client-ip|forwarded|via)$/i;

const MAX_DEPTH = 6;

/**
 * Redact credential-shaped substrings from free text: bearer/basic tokens,
 * JWTs, emails, provider API keys, and `key=value` secrets in query strings or
 * log lines. Error messages routinely echo these from upstream providers.
 */
function redactString(value) {
  if (typeof value !== 'string' || value.length === 0) return value;
  return value
    // JWTs first: "Token eyJ…" would otherwise be swallowed by the scheme rule
    // below and lose the fact that a token of that shape was present.
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '[redacted-jwt]')
    .replace(/\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [redacted]')
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[redacted-email]')
    .replace(/\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{8,}/g, '[redacted-key]')
    .replace(/\bgh[pousr]_[A-Za-z0-9]{16,}/g, '[redacted-key]')
    .replace(/\bA(?:KIA|SIA)[A-Z0-9]{12,}/g, '[redacted-key]')
    .replace(
      /([?&;,\s])((?:password|passwd|pwd|token|secret|api[_-]?key|access[_-]?token|refresh[_-]?token|otp|code|session[_-]?id)=)[^&;,\s"']+/gi,
      '$1$2[redacted]'
    );
}

/**
 * Drop the query string and fragment from a URL, absolute or relative.
 * Query strings carry reset tokens, invite codes and payment references.
 */
function stripQuery(url) {
  if (typeof url !== 'string' || url.length === 0) return url;
  try {
    const base = 'http://scrub.invalid';
    const parsed = new URL(url, base);
    parsed.search = '';
    parsed.hash = '';
    const out = parsed.toString();
    return url.startsWith('http') ? out : out.replace(base, '');
  } catch {
    return redactString(url);
  }
}

/**
 * Recursively redact strings and drop sensitive keys in arbitrary payloads
 * (extra, contexts, tags, breadcrumb data).
 */
function scrubValue(value, depth = 0) {
  if (depth > MAX_DEPTH) return '[redacted-depth]';
  if (typeof value === 'string') return redactString(value);
  if (Array.isArray(value)) return value.map((entry) => scrubValue(entry, depth + 1));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, entry] of Object.entries(value)) {
      if (entry !== null && entry !== undefined && SENSITIVE_KEY.test(key)) {
        out[key] = '[redacted]';
      } else {
        out[key] = scrubValue(entry, depth + 1);
      }
    }
    return out;
  }
  return value;
}

function scrubHeaders(headers) {
  const out = {};
  for (const [name, value] of Object.entries(headers || {})) {
    out[name] = SENSITIVE_HEADER.test(name) || SENSITIVE_KEY.test(name)
      ? '[redacted]'
      : redactString(String(value));
  }
  return out;
}

/**
 * Keep the internal user id and nothing else. No email, username, name or IP —
 * ip_address is what sendDefaultPii would otherwise add.
 */
function scrubUser(user) {
  if (!user || typeof user !== 'object') return null;
  const id = user.id === null || user.id === undefined ? null : String(user.id);
  if (!id) return null;
  return { id: redactString(id) };
}

function scrubBreadcrumb(breadcrumb) {
  if (!breadcrumb || typeof breadcrumb !== 'object') return breadcrumb;
  const out = { ...breadcrumb };
  if (out.data && typeof out.data === 'object') {
    const data = { ...out.data };
    // Fetch/XHR breadcrumbs carry the body; navigation ones carry both URLs.
    delete data.body;
    delete data.request_body;
    for (const field of ['url', 'from', 'to']) {
      if (typeof data[field] === 'string') data[field] = stripQuery(data[field]);
    }
    out.data = scrubValue(data);
  }
  if (typeof out.message === 'string') out.message = redactString(out.message);
  return out;
}

/**
 * beforeSend hook. Returns a scrubbed copy; the event Sentry handed us is left
 * untouched so a caller cannot observe partial rewriting.
 */
function scrubEvent(event) {
  if (!event || typeof event !== 'object') return event;
  const out = { ...event };

  if (out.request && typeof out.request === 'object') {
    const request = { ...out.request };
    // Bodies: signup payloads, passwords, source code, messages. Cookies and
    // env are equally off-limits, and the query string is stripped from the URL.
    delete request.data;
    delete request.cookies;
    delete request.query_string;
    delete request.env;
    if (request.headers) request.headers = scrubHeaders(request.headers);
    if (typeof request.url === 'string') request.url = stripQuery(request.url);
    out.request = request;
  }

  if (out.user) {
    const user = scrubUser(out.user);
    if (user) out.user = user;
    else delete out.user;
  }

  if (typeof out.message === 'string') out.message = redactString(out.message);
  if (typeof out.transaction === 'string') out.transaction = stripQuery(out.transaction);
  if (out.logentry) out.logentry = scrubValue(out.logentry);
  if (out.extra) out.extra = scrubValue(out.extra);
  if (out.contexts) out.contexts = scrubValue(out.contexts);
  if (out.tags) out.tags = scrubValue(out.tags);
  if (Array.isArray(out.fingerprint)) {
    out.fingerprint = out.fingerprint.map((entry) =>
      typeof entry === 'string' ? redactString(entry) : entry
    );
  }

  // Exception messages embed upstream provider errors (emails, tokens).
  if (Array.isArray(out.exception?.values)) {
    out.exception = {
      ...out.exception,
      values: out.exception.values.map((entry) =>
        entry && typeof entry === 'object' && typeof entry.value === 'string'
          ? { ...entry, value: redactString(entry.value) }
          : entry
      ),
    };
  }

  if (Array.isArray(out.breadcrumbs)) {
    out.breadcrumbs = out.breadcrumbs.map(scrubBreadcrumb);
  }

  return out;
}

module.exports = {
  scrubEvent,
  scrubBreadcrumb,
  redactString,
  stripQuery,
  scrubValue,
  scrubHeaders,
  scrubUser,
};
