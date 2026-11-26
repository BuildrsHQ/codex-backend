/**
 * Frontend deploys must never serve nginx's default "Welcome to nginx" page.
 * Next.js servers run `next start`; static builds are served from their real
 * output directory, after the base image's own index.html is removed.
 */
const { detectRuntime } = require('../utils/deploymentService');

const pkg = (scripts = { build: 'next build' }) => JSON.stringify({ scripts, dependencies: { next: '14' } });

test('a Next.js server app runs next start on Node, not nginx', () => {
  const d = detectRuntime([
    { name: 'package.json', path: '/', content: pkg() },
    { name: 'next.config.js', path: '/', content: 'module.exports = {};' },
    { name: 'index.js', path: '/pages/', content: 'export default () => null;' },
  ]);
  expect(d.runtime).toBe('frontend');
  expect(d.exposePort).toBe(3000);
  expect(d.dockerfile).toContain('FROM node:20-alpine\n');
  expect(d.dockerfile).not.toContain('nginx');
  expect(d.dockerfile).toContain('next", "start"');
});

test('a Next.js static export is served from out/ by nginx', () => {
  const d = detectRuntime([
    { name: 'package.json', path: '/', content: pkg() },
    { name: 'next.config.js', path: '/', content: "module.exports = { output: 'export' };" },
    { name: 'index.js', path: '/pages/', content: 'export default () => null;' },
  ]);
  expect(d.exposePort).toBe(80);
  expect(d.dockerfile).toContain('COPY --from=builder /app/out /usr/share/nginx/html');
});

test('an nginx build removes the base welcome page and fails when there is no index.html', () => {
  const d = detectRuntime([
    { name: 'package.json', path: '/', content: JSON.stringify({ scripts: { build: 'vite build' }, dependencies: { vite: '5' } }) },
    { name: 'vite.config.js', path: '/', content: 'export default {};' },
    { name: 'index.html', path: '/', content: '<h1>x</h1>' },
  ]);
  expect(d.exposePort).toBe(80);
  expect(d.dockerfile).toContain('RUN rm -rf /usr/share/nginx/html/*');
  expect(d.dockerfile).toContain('test -f /usr/share/nginx/html/index.html');
  expect(d.dockerfile).toContain('COPY --from=builder /app/dist /usr/share/nginx/html');
});
