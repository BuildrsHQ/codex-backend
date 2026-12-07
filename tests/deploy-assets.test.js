'use strict';

const da = require('../utils/deployAssets');

const ENV = ['DEPLOY_ASSETS_R2', 'R2_ACCOUNT_ID', 'R2_BUCKET', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_PUBLIC_URL', 'R2_ENDPOINT', 'R2_DEPLOY_PREFIX', 'DEPLOY_ASSET_CDN_THRESHOLD_BYTES'];
const saved = {};
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
});
afterEach(() => {
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

test('classifies asset files and ignores source', () => {
  const files = [
    { path: '/assets/hero.png', content: 'x'.repeat(1000) },
    { path: '/src/app.js', content: 'console.log(1)' },
    { path: '/logo.svg', content: '<svg/>' },
  ];
  const info = da.classifyAssets(files, { thresholdBytes: 500 });
  expect(info.count).toBe(2);
  expect(info.assets.map((a) => a.path)).toEqual(['/assets/hero.png', '/logo.svg']);
  expect(info.totalBytes).toBe(1000 + '<svg/>'.length);
  expect(info.largeCount).toBe(1);
});

test('counts base64 asset bytes from the decoded content', () => {
  const info = da.classifyAssets([
    { path: '/media/clip.mp4', content: Buffer.from('hello').toString('base64'), encoding: 'base64' },
  ], { thresholdBytes: 1 });
  expect(info.assets[0].size).toBe(5);
});

test('builds a scoped R2 key and rejects traversal', () => {
  const key = da.buildAssetKey('My App!', 'dep-1', '/assets/hero.png');
  expect(key).toMatch(/^deploys\/My-App-\/dep-1\/assets\/hero\.png$/);
  expect(() => da.buildAssetKey('s', 'd', '../etc/passwd')).toThrow();
});

test('summarize is manifest-only and CDN is off by default', () => {
  const summary = da.summarize([{ path: '/a.png', content: 'x'.repeat(10) }], { thresholdBytes: 5 });
  expect(summary).toMatchObject({ hosted: false, baseUrl: null, count: 1, largeCount: 1 });
  expect(da.isCdnEnabled()).toBe(false);
});

test('uploadAssets does nothing when CDN is disabled', async () => {
  const result = await da.uploadAssets([{ path: '/a.png', content: 'x'.repeat(10) }], { subdomain: 's', deployId: 'd', thresholdBytes: 5 });
  expect(result.hosted).toBe(false);
  expect(result.uploaded).toBe(0);
});

test('CDN requires the flag and full R2 config', () => {
  process.env.R2_ACCOUNT_ID = 'acct';
  process.env.R2_BUCKET = 'bucket';
  process.env.R2_ACCESS_KEY_ID = 'key';
  process.env.R2_SECRET_ACCESS_KEY = 'secret';
  process.env.R2_PUBLIC_URL = 'https://cdn.example.com';
  expect(da.isR2Configured()).toBe(true);
  expect(da.isCdnEnabled()).toBe(false);
  process.env.DEPLOY_ASSETS_R2 = 'true';
  expect(da.isCdnEnabled()).toBe(true);
});

test('rewriteAssetReferences rewrites exact paths once in text files', () => {
  const url = 'https://assets.buildrshq.dev/deploys/s/d/assets/hero.png';
  const files = [
    { path: '/index.html', content: '<img src="/assets/hero.png">' },
    { path: '/assets/app.js', content: 'const x="/assets/hero.png";' },
    { path: '/assets/hero.png', content: 'binary' },
  ];
  const n = da.rewriteAssetReferences(files, new Map([['/assets/hero.png', url]]));
  expect(n).toBe(2);
  expect(files[0].content).toContain(url);
  expect(files[1].content).toContain(url);
  expect(files[2].content).toBe('binary');
});

test('rewrite does not double-rewrite the inserted URL', () => {
  const url = 'https://assets.buildrshq.dev/x/assets/a.png';
  const files = [{ path: '/index.html', content: '/assets/a.png' }];
  da.rewriteAssetReferences(files, new Map([['/assets/a.png', url]]));
  expect(files[0].content).toBe(url);
});

test('prepareForDeploy is a no-op manifest when CDN is disabled', async () => {
  const result = await da.prepareForDeploy({
    files: [{ path: '/a.png', content: 'x'.repeat(10) }],
    subdomain: 's', deployId: 'd', thresholdBytes: 5,
  });
  expect(result).toMatchObject({ hosted: false, uploaded: 0, rewritten: 0 });
});

test('deployPrefix sanitizes subdomain and deploy id', () => {
  const prefix = da.deployPrefix('My App!', 'dep/1');
  expect(prefix).toMatch(/^deploys\/My-App-\/dep-1$/);
});

test('dropUploadedAssets removes only uploaded assets from the build list', () => {
  const files = [
    { path: '/index.html', content: 'x' },
    { path: '/assets/hero.png', content: 'y' },
  ];
  const dropped = da.dropUploadedAssets(files, new Map([['/assets/hero.png', 'https://cdn/x']]));
  expect(dropped).toBe(1);
  expect(files.map((f) => f.path)).toEqual(['/index.html']);
});

test('deleteDeployAssets is a no-op without R2 config', async () => {
  const result = await da.deleteDeployAssets('s', 'd');
  expect(result).toEqual({ deleted: 0 });
});
