jest.mock('../middleware/auth', () => ({
  authenticateToken: (req, res, next) => {
    req.user = { userId: 'preview-test-user' };
    next();
  },
}));

const express = require('express');
const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');
const sandboxRoutes = require('../routes/sandbox');

describe('static sandbox previews', () => {
  const app = express();
  const sandboxKeys = new Set();

  app.use(express.json());
  app.use('/api/sandbox', sandboxRoutes);

  afterEach(async () => {
    const root = path.join(os.tmpdir(), 'codex-sandboxes');
    await Promise.all([...sandboxKeys].map((key) => (
      fs.promises.rm(path.join(root, key), { recursive: true, force: true })
    )));
    sandboxKeys.clear();
  });

  test('serves nested HTML with its CSS and replaces the previous preview on refresh', async () => {
    const first = await request(app).post('/api/sandbox/start').send({
      name: 'index.html',
      path: '/examples',
      language: 'html',
      content: '<link rel="stylesheet" href="styles.css"><h1>Preview</h1>',
      files: [
        { path: 'examples/index.html', content: '<link rel="stylesheet" href="styles.css"><h1>Preview</h1>' },
        { path: 'examples/styles.css', content: 'h1 { color: red; }' },
      ],
    });

    expect(first.status).toBe(200);
    const firstKey = first.body.sandboxKey;
    sandboxKeys.add(firstKey);
    expect(first.body.sandboxPath).toBe(`/api/sandbox/preview/${firstKey}/examples/index.html`);
    const firstHtml = await request(app).get(first.body.sandboxPath);
    const firstCss = await request(app).get(`/api/sandbox/preview/${firstKey}/examples/styles.css`);
    expect(firstHtml.text).toContain('href="styles.css"');
    expect(firstHtml.headers['cross-origin-opener-policy']).toBe('same-origin');
    expect(firstHtml.headers['cross-origin-embedder-policy']).toBe('require-corp');
    expect(firstHtml.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(firstCss.headers['content-type']).toContain('text/css');
    expect(firstCss.text).toContain('color: red');

    const refreshed = await request(app).post('/api/sandbox/start').send({
      name: 'index.html',
      path: '/examples',
      language: 'html',
      content: '<link rel="stylesheet" href="styles.css"><h1>Updated</h1>',
      files: [
        { path: 'examples/index.html', content: '<link rel="stylesheet" href="styles.css"><h1>Updated</h1>' },
        { path: 'examples/styles.css', content: 'h1 { color: blue; }' },
      ],
      replaceSandboxKey: firstKey,
    });

    expect(refreshed.status).toBe(200);
    const refreshedKey = refreshed.body.sandboxKey;
    sandboxKeys.add(refreshedKey);
    expect(refreshedKey).not.toBe(firstKey);
    expect((await request(app).get(first.body.sandboxPath)).status).toBe(404);
    const refreshedCss = await request(app).get(`/api/sandbox/preview/${refreshedKey}/examples/styles.css`);
    expect(refreshedCss.text).toContain('color: blue');
  });
});
