/**
 * Blocker #4 (docs/ops/vps-status-2026-12-01.md, item 7): oversized request
 * bodies answer a clean 413 in the canonical envelope, with the configured
 * limit, instead of falling through to the generic 500.
 *
 * These assertions drive the real express.json() limit machinery and the real
 * responders from utils/httpErrors (the same functions server.js delegates to).
 */
const express = require('express');
const request = require('supertest');

const { isPayloadTooLarge, payloadTooLargeResponse } = require('../utils/httpErrors');

const LIMIT = '1kb';

function buildApp({ requestId } = {}) {
  const app = express();
  if (requestId) {
    app.use((req, res, next) => {
      req.id = requestId;
      next();
    });
  }
  app.use(express.json({ limit: LIMIT }));
  app.post('/api/echo', (req, res) => res.json({ success: true }));
  app.post('/api/throws-413', () => {
    throw Object.assign(new Error('Internal detail: entity payload over cap at /srv/app'), {
      status: 413,
    });
  });
  // Same shape as server.js's terminal error middleware.
  app.use((err, req, res, next) => {
    if (isPayloadTooLarge(err)) return payloadTooLargeResponse(req, res, err);
    return res.status(500).json({ success: false, message: 'Something went wrong!' });
  });
  return app;
}

describe('oversized request bodies', () => {
  test('a body under the limit still succeeds', async () => {
    const res = await request(buildApp()).post('/api/echo').send({ note: 'small' });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true });
  });

  test('a body over the limit answers 413 with the envelope and the limit', async () => {
    const res = await request(buildApp())
      .post('/api/echo')
      .send({ payload: 'x'.repeat(4096) });

    expect(res.status).toBe(413);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.body).toEqual({
      success: false,
      message: 'Request body too large',
      code: 'PAYLOAD_TOO_LARGE',
      limitBytes: 1024,
    });
    // No body-parser internals or stack text leaks to the client.
    expect(JSON.stringify(res.body)).not.toMatch(/entity|request entity too large|at \/srv/i);
  });

  test('a handler-thrown 413 is classified the same way and does not leak its message', async () => {
    const res = await request(buildApp()).post('/api/throws-413').send({ ok: true });

    expect(res.status).toBe(413);
    expect(res.body.code).toBe('PAYLOAD_TOO_LARGE');
    expect(res.body.message).toBe('Request body too large');
    expect(JSON.stringify(res.body)).not.toContain('/srv/app');
  });

  test('the request id is echoed when one is assigned', async () => {
    const res = await request(buildApp({ requestId: 'req-body-limit-1234' }))
      .post('/api/echo')
      .send({ payload: 'y'.repeat(4096) });

    expect(res.status).toBe(413);
    expect(res.body.requestId).toBe('req-body-limit-1234');
  });

  test('isPayloadTooLarge only claims 413-class errors', () => {
    expect(isPayloadTooLarge({ type: 'entity.too.large', status: 413 })).toBe(true);
    expect(isPayloadTooLarge(Object.assign(new Error('nope'), { statusCode: 413 }))).toBe(true);
    expect(isPayloadTooLarge({ type: 'entity.parse.failed', status: 400 })).toBe(false);
    expect(isPayloadTooLarge(new Error('boom'))).toBe(false);
    expect(isPayloadTooLarge(null)).toBe(false);
  });
});
