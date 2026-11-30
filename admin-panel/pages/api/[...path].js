/**
 * Same-origin BFF proxy for /api/* requests from the admin panel.
 *
 * Next.js rewrites() forwards the browser's `Origin` header directly to Express,
 * which causes Express's CORS allowlist to reject hosted admin panel deployments
 * (e.g. Render domains or preview hosts) with 403 "Origin not allowed".
 * This handler enforces same-origin on the admin panel itself and relays
 * verified requests server-to-server to API_ORIGIN without forwarding `Origin`.
 */

export const config = {
  api: {
    bodyParser: false,
    responseLimit: false,
  },
};

const HOP_BY_HOP_REQUEST_HEADERS = new Set([
  'host',
  'connection',
  'content-length',
  'origin',
  'transfer-encoding',
  'keep-alive',
  'upgrade',
  'te',
  'trailer',
  'proxy-authorization',
  'proxy-connection',
]);

const SKIP_RESPONSE_HEADERS = new Set([
  'connection',
  'content-encoding',
  'content-length',
  'transfer-encoding',
  'keep-alive',
]);

function resolveApiOrigin() {
  return String(process.env.API_ORIGIN || process.env.NEXT_PUBLIC_API_URL || 'http://127.0.0.1:3000')
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/api$/i, '')
    .replace(/\/+$/, '');
}

function normalizeHost(value) {
  return String(value || '').split(',')[0].trim().toLowerCase();
}

function isSameOriginRequest(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  let originHost;
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }
  const forwardedHost = normalizeHost(req.headers['x-forwarded-host']);
  const host = normalizeHost(req.headers.host);
  return Boolean(originHost) && (originHost === forwardedHost || originHost === host);
}

async function readRawBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks);
}

export default async function handler(req, res) {
  if (!isSameOriginRequest(req)) {
    return res.status(403).json({ success: false, message: 'Origin not allowed' });
  }

  const rawUrl = req.url || '/';
  const qIndex = rawUrl.indexOf('?');
  const queryString = qIndex >= 0 ? rawUrl.slice(qIndex) : '';
  const segments = Array.isArray(req.query.path) ? req.query.path : [];
  const encodedPath = segments.map((s) => encodeURIComponent(s)).join('/');
  const targetUrl = `${resolveApiOrigin()}/api/${encodedPath}${queryString}`;

  const headers = {};
  for (const [key, value] of Object.entries(req.headers || {})) {
    const lower = key.toLowerCase();
    if (HOP_BY_HOP_REQUEST_HEADERS.has(lower) || value === undefined) continue;
    headers[lower] = Array.isArray(value) ? value.join(', ') : String(value);
  }

  const method = String(req.method || 'GET').toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD';
  const body = hasBody ? await readRawBody(req) : undefined;

  let upstream;
  try {
    upstream = await fetch(targetUrl, {
      method,
      headers,
      body: hasBody && body.length > 0 ? body : undefined,
      redirect: 'manual',
    });
  } catch (error) {
    return res.status(502).json({
      success: false,
      message: 'Could not reach upstream API server',
    });
  }

  res.status(upstream.status);
  upstream.headers.forEach((value, key) => {
    if (!SKIP_RESPONSE_HEADERS.has(key.toLowerCase())) {
      res.setHeader(key, value);
    }
  });

  const responseBuffer = Buffer.from(await upstream.arrayBuffer());
  return res.send(responseBuffer);
}
