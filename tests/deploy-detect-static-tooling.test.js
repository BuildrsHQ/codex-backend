'use strict';

/**
 * Runtime detection must not classify a static site as "server-side" just
 * because it ships a helper script under scripts/. Repo Bevah/bayice- is the
 * motivating case: index.html + css/ + js/ + scripts/optimize-images.py.
 */

const { detectRuntime } = require('../utils/deploymentService');

const file = (name, path) => ({ name, path, content: '' });

test('static site with a tooling script stays static', () => {
  const detected = detectRuntime([
    file('index.html', '/'),
    file('style.css', 'css'),
    file('carousel.js', 'js'),
    file('optimize-images.py', 'scripts'),
  ]);
  expect(detected.runtime).toBe('static');
  expect(detected.unsupported).toBeFalsy();
});

test('root-level server source still blocks static', () => {
  const detected = detectRuntime([
    file('index.html', '/'),
    file('app.py', '/'),
  ]);
  expect(detected.runtime).toBe('unsupported');
  expect(detected.unsupported).toBe(true);
});
