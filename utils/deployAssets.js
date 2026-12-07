'use strict';

/**
 * Deploy asset CDN (Phase 1).
 *
 * Repos often carry heavy images/video/fonts that bloat the deploy tarball,
 * the built image, and the deploy host's bandwidth/disk. This module classifies
 * those files, records a manifest on the Deployment, and (when explicitly
 * enabled) uploads the large ones to R2 so a later phase can serve/rewrite
 * references through the CDN. Serving is intentionally unchanged for now.
 */

const path = require('path');
const { S3Client, PutObjectCommand, ListObjectsV2Command, DeleteObjectsCommand } = require('@aws-sdk/client-s3');

const ASSET_EXTS = new Set([
    '.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.svg', '.ico', '.bmp',
    '.mp4', '.webm', '.mov', '.m4v', '.mp3', '.wav', '.ogg', '.m4a',
    '.woff', '.woff2', '.ttf', '.otf', '.eot',
    '.pdf',
]);

const CONTENT_TYPES = {
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
    '.webp': 'image/webp', '.avif': 'image/avif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
    '.bmp': 'image/bmp',
    '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.m4v': 'video/x-m4v',
    '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4',
    '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
    '.eot': 'application/vnd.ms-fontobject',
    '.pdf': 'application/pdf',
};

const DEFAULT_THRESHOLD_BYTES = (() => {
    const n = parseInt(process.env.DEPLOY_ASSET_CDN_THRESHOLD_BYTES, 10);
    return Number.isFinite(n) && n >= 0 ? n : 256 * 1024;
})();

let cachedClient = null;
let cachedSignature = '';

function r2Config() {
    const accountId = String(process.env.R2_ACCOUNT_ID || '').trim();
    return {
        bucket: String(process.env.R2_BUCKET || '').trim(),
        accessKeyId: String(process.env.R2_ACCESS_KEY_ID || '').trim(),
        secretAccessKey: String(process.env.R2_SECRET_ACCESS_KEY || '').trim(),
        publicUrl: String(process.env.R2_PUBLIC_URL || '').trim().replace(/\/+$/, ''),
        endpoint: String(process.env.R2_ENDPOINT || '').trim().replace(/\/+$/, '')
            || (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : ''),
        prefix: String(process.env.R2_DEPLOY_PREFIX || 'deploys').replace(/^\/+|\/+$/g, '') || 'deploys',
    };
}

function isR2Configured() {
    const c = r2Config();
    return Boolean(c.bucket && c.accessKeyId && c.secretAccessKey && c.publicUrl && c.endpoint);
}

/** CDN uploads are opt-in; default off so deploys behave exactly as before. */
function isCdnEnabled() {
    return process.env.DEPLOY_ASSETS_R2 === 'true' && isR2Configured();
}

function r2Client() {
    const c = r2Config();
    const signature = `${c.endpoint}|${c.accessKeyId}|${c.bucket}`;
    if (cachedClient && cachedSignature === signature) return cachedClient;
    cachedClient = new S3Client({
        region: 'auto',
        endpoint: c.endpoint,
        forcePathStyle: true,
        credentials: { accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey },
    });
    cachedSignature = signature;
    return cachedClient;
}

function contentBuffer(file) {
    const raw = file && file.content;
    if (typeof raw !== 'string') return null;
    return file.encoding === 'base64' ? Buffer.from(raw, 'base64') : Buffer.from(raw);
}

function assetPath(file) {
    return String((file && (file.path || file.name)) || '');
}

function isAssetPath(relPath) {
    return ASSET_EXTS.has(path.extname(String(relPath || '').toLowerCase()));
}

function safeRelPath(relPath) {
    const parts = String(relPath || '').replace(/\\/g, '/').split('/').filter(Boolean);
    if (!parts.length || parts.some((part) => part === '..' || part === '.')) {
        throw new Error('Unsafe asset path');
    }
    return parts.join('/');
}

function segment(value, fallback = 'x') {
    const clean = String(value || '').replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 64);
    return clean || fallback;
}

function deployPrefix(subdomain, deployId) {
    const c = r2Config();
    return `${c.prefix}/${segment(subdomain)}/${segment(deployId)}`;
}

function buildAssetKey(subdomain, deployId, relPath) {
    return `${deployPrefix(subdomain, deployId)}/${safeRelPath(relPath)}`;
}

/** Remove uploaded assets from the build list (opt-in; originals then live only on R2). */
function dropUploadedAssets(files, mapping) {
    if (!Array.isArray(files) || !mapping || !mapping.size) return 0;
    const drop = new Set(mapping.keys());
    const before = files.length;
    const kept = files.filter((f) => !drop.has(assetPath(f)));
    files.splice(0, files.length, ...kept);
    return before - files.length;
}

function classifyAssets(files, { thresholdBytes = DEFAULT_THRESHOLD_BYTES } = {}) {
    const assets = [];
    let totalBytes = 0;
    let largeCount = 0;
    for (const file of files || []) {
        const relPath = assetPath(file);
        if (!isAssetPath(relPath) || file.contentOmitted) continue;
        const buffer = contentBuffer(file);
        if (!buffer || !buffer.length) continue;
        totalBytes += buffer.length;
        if (buffer.length >= thresholdBytes) largeCount += 1;
        assets.push({
            path: relPath,
            size: buffer.length,
            contentType: CONTENT_TYPES[path.extname(relPath).toLowerCase()] || 'application/octet-stream',
        });
    }
    return { assets, count: assets.length, totalBytes, largeCount, thresholdBytes };
}

function summarize(files, options) {
    const info = classifyAssets(files, options);
    return {
        hosted: false,
        baseUrl: null,
        prefix: null,
        count: info.count,
        totalBytes: info.totalBytes,
        largeCount: info.largeCount,
    };
}

async function uploadAssets(files, { subdomain, deployId, thresholdBytes = DEFAULT_THRESHOLD_BYTES } = {}) {
    const info = classifyAssets(files, { thresholdBytes });
    const summary = {
        hosted: false,
        baseUrl: null,
        prefix: null,
        count: info.count,
        totalBytes: info.totalBytes,
        largeCount: info.largeCount,
    };
    if (!isCdnEnabled()) return { ...summary, uploaded: 0 };

    const c = r2Config();
    const client = r2Client();
    let uploaded = 0;
    for (const asset of info.assets) {
        if (asset.size < thresholdBytes) continue; // only heavy files move to R2 (Phase 1)
        const file = (files || []).find((f) => assetPath(f) === asset.path);
        const body = contentBuffer(file);
        if (!body || !body.length) continue;
        await client.send(new PutObjectCommand({
            Bucket: c.bucket,
            Key: buildAssetKey(subdomain, deployId, asset.path),
            Body: body,
            ContentType: asset.contentType,
            CacheControl: 'public, max-age=31536000, immutable',
        }));
        uploaded += 1;
    }
    return {
        ...summary,
        hosted: uploaded > 0,
        baseUrl: uploaded > 0 ? `${c.publicUrl}/${deployPrefix(subdomain, deployId)}` : null,
        prefix: uploaded > 0 ? deployPrefix(subdomain, deployId) : null,
        uploaded,
    };
}

/**
 * Fire-and-forget: record the manifest on the deployment and, if enabled,
 * upload large assets to R2. Never blocks or fails the deploy.
 */
async function recordAssets({ deploymentId, subdomain, files, thresholdBytes = DEFAULT_THRESHOLD_BYTES } = {}) {
    if (!deploymentId) return null;
    // eslint-disable-next-line global-require
    const Deployment = require('../models/Deployment');
    const summary = summarize(files, { thresholdBytes });
    await Deployment.updateOne({ _id: deploymentId }, { $set: { assetCdn: summary } }).catch(() => {});
    if (!isCdnEnabled()) return summary;
    const result = await uploadAssets(files, { subdomain, deployId: String(deploymentId), thresholdBytes });
    await Deployment.updateOne({ _id: deploymentId }, { $set: { assetCdn: result } }).catch(() => {});
    return result;
}

const TEXT_EXTS = new Set(['.html', '.htm', '.css', '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.json']);

function cdnBaseUrl() {
    return String(process.env.DEPLOY_ASSETS_BASE_URL || r2Config().publicUrl || '').trim().replace(/\/+$/, '');
}

/**
 * Replace asset references (root-relative or as stored) with their CDN URL in
 * text files. Exact-substring replacement (no regex) so `url(/a.png)` in CSS and
 * `src="/a.png"` in HTML both work; iterates each mapping key once, so a URL is
 * never rewritten twice.
 */
function rewriteAssetReferences(files, mapping) {
    let rewritten = 0;
    for (const file of files || []) {
        if (typeof file.content !== 'string') continue;
        const ext = path.extname(String(file.path || file.name || '')).toLowerCase();
        if (!TEXT_EXTS.has(ext)) continue;
        let content = file.content;
        let changed = false;
        for (const [assetPath, url] of mapping) {
            if (!assetPath || !content.includes(assetPath)) continue;
            content = content.split(assetPath).join(url);
            changed = true;
        }
        if (changed) {
            file.content = content;
            rewritten += 1;
        }
    }
    return rewritten;
}

/**
 * Phase 2: upload large assets to R2 and rewrite references to the assets
 * domain so browsers load them from the CDN (originals stay in the image as a
 * fallback). Returns the manifest to store on the Deployment.
 */
async function prepareForDeploy({ files, subdomain, deployId, thresholdBytes = DEFAULT_THRESHOLD_BYTES, baseUrl = null } = {}) {
    const info = classifyAssets(files, { thresholdBytes });
    const summary = {
        hosted: false,
        baseUrl: null,
        prefix: null,
        count: info.count,
        totalBytes: info.totalBytes,
        largeCount: info.largeCount,
        uploaded: 0,
        rewritten: 0,
    };
    if (!isCdnEnabled()) return summary;
    const base = String(baseUrl || cdnBaseUrl()).replace(/\/+$/, '');
    if (!base) return summary;

    const c = r2Config();
    const client = r2Client();
    const mapping = new Map();
    for (const asset of info.assets) {
        if (asset.size < thresholdBytes) continue;
        const file = (files || []).find((f) => assetPath(f) === asset.path);
        const body = contentBuffer(file);
        if (!body || !body.length) continue;
        const key = buildAssetKey(subdomain, deployId, asset.path);
        await client.send(new PutObjectCommand({
            Bucket: c.bucket,
            Key: key,
            Body: body,
            ContentType: asset.contentType,
            CacheControl: 'public, max-age=31536000, immutable',
        }));
        mapping.set(asset.path, `${base}/${key}`);
    }
    const rewritten = rewriteAssetReferences(files, mapping);
    const uploaded = mapping.size;
    let dropped = 0;
    if (process.env.DEPLOY_ASSETS_DROP_ORIGINALS === 'true') dropped = dropUploadedAssets(files, mapping);
    return {
        hosted: uploaded > 0,
        baseUrl: uploaded > 0 ? base : null,
        prefix: uploaded > 0 ? deployPrefix(subdomain, deployId) : null,
        count: info.count,
        totalBytes: info.totalBytes,
        largeCount: info.largeCount,
        uploaded,
        rewritten,
        dropped,
    };
}

/** Best-effort: remove a deployment's uploaded assets from R2 on delete. */
async function deleteDeployAssets(subdomain, deployId) {
    if (!isR2Configured()) return { deleted: 0 };
    const c = r2Config();
    const client = r2Client();
    const prefix = `${deployPrefix(subdomain, deployId)}/`;
    let deleted = 0;
    let token;
    try {
        do {
            const res = await client.send(new ListObjectsV2Command({
                Bucket: c.bucket,
                Prefix: prefix,
                ContinuationToken: token,
            }));
            const keys = (res.Contents || []).map((o) => ({ Key: o.Key }));
            if (keys.length) {
                await client.send(new DeleteObjectsCommand({ Bucket: c.bucket, Delete: { Objects: keys } }));
                deleted += keys.length;
            }
            token = res.IsTruncated ? res.NextContinuationToken : undefined;
        } while (token);
    } catch (_) { /* best effort */ }
    return { deleted };
}

module.exports = {
    ASSET_EXTS,
    DEFAULT_THRESHOLD_BYTES,
    isR2Configured,
    isCdnEnabled,
    isAssetPath,
    buildAssetKey,
    classifyAssets,
    summarize,
    uploadAssets,
    recordAssets,
    rewriteAssetReferences,
    prepareForDeploy,
    cdnBaseUrl,
    deployPrefix,
    dropUploadedAssets,
    deleteDeployAssets,
};
