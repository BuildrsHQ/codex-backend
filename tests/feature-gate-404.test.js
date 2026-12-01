'use strict';

const express = require('express');
const request = require('supertest');
const gate = require('../middleware/featureGate');

function buildApp() {
  const app = express();
  app.use('/api/deployments', gate.requireDeployments, (req, res) => res.json({ ok: true }));
  app.use('/api/collaboration', gate.requirePreviews, (req, res) => res.json({ ok: true }));
  app.use('/api/sandbox', gate.gateSandboxPreviewPaths, (req, res) => res.json({ ok: true, path: req.path }));
  return app;
}

describe('feature flag 404 gates (P0-4)', () => {
  const original = {
    FEATURE_DEPLOYMENTS: process.env.FEATURE_DEPLOYMENTS,
    FEATURE_SANDBOX_PREVIEWS: process.env.FEATURE_SANDBOX_PREVIEWS,
  };

  afterEach(() => {
    for (const key of Object.keys(original)) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
  });

  test('deployments 404 when FEATURE_DEPLOYMENTS is unset or false', async () => {
    delete process.env.FEATURE_DEPLOYMENTS;
    await request(buildApp()).get('/api/deployments/123').expect(404);

    process.env.FEATURE_DEPLOYMENTS = 'false';
    await request(buildApp()).get('/api/deployments/123').expect(404);
  });

  test('deployments pass when FEATURE_DEPLOYMENTS=true', async () => {
    process.env.FEATURE_DEPLOYMENTS = 'true';
    await request(buildApp()).get('/api/deployments/123').expect(200);
  });

  test('handoff/preview 404 when FEATURE_SANDBOX_PREVIEWS is off', async () => {
    delete process.env.FEATURE_SANDBOX_PREVIEWS;
    await request(buildApp()).post('/api/collaboration/handoff').expect(404);
    await request(buildApp()).get('/api/sandbox/preview/key1').expect(404);
    await request(buildApp()).get('/api/sandbox/preview/key1/app.js').expect(404);
  });

  test('sandbox execution start is not gated by previews', async () => {
    delete process.env.FEATURE_SANDBOX_PREVIEWS;
    await request(buildApp()).post('/api/sandbox/start').expect(200);
  });

  test('previews pass when FEATURE_SANDBOX_PREVIEWS=true', async () => {
    process.env.FEATURE_SANDBOX_PREVIEWS = 'true';
    await request(buildApp()).get('/api/sandbox/preview/key1').expect(200);
    await request(buildApp()).post('/api/collaboration/handoff').expect(200);
  });
});
