'use strict';

/**
 * The detector deliberately returns `runtime: 'unsupported'` for projects with
 * server-side source but no recognized manifest, so the record must be
 * persistable (and then fail with a clear reason) instead of failing Mongoose
 * validation.
 */

const Deployment = require('../models/Deployment');

test('Deployment runtime enum includes unsupported', () => {
  expect(Deployment.schema.path('runtime').enumValues).toContain('unsupported');
});

test('Deployment runtime enum includes frontend (detector output is persistable)', () => {
  expect(Deployment.schema.path('runtime').enumValues).toContain('frontend');
});
