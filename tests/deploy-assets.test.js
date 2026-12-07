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
