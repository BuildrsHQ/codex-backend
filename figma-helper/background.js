/**
 * Buildrs Figma Helper - background service worker.
 *
 * Figma has no public API that lists the files a user can open, so this
 * extension reads the user's own Figma "recent files" list from a signed-in
 * www.figma.com tab (same-origin fetch, their cookies) and posts only file
 * keys, names, thumbnails and modified dates to Buildrs. The user's Figma
 * session never leaves the browser, and the Buildrs JWT is only used to call
 * the Buildrs sync endpoint.
 */
import { decodeSceneFrames } from './scene-decoder.js';

const DEFAULTS = {
  apiBase: 'https://api.buildrshq.dev',
  frontendBase: 'https://buildrshq.dev',
};

const SYNC_ALARM = 'buildrs-figma-sync';
const SYNC_INTERVAL_MINUTES = 15;
const FIGMA_RECENT_FILES_URL = 'https://www.figma.com/api/recent_files?org_id=null';
const MAX_FILES = 200;

function normalizeBase(raw) {
  const value = String(raw || '').trim();
  if (!value) return '';
  try {
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol)) return '';
    return `${url.origin}${url.pathname.replace(/\/+$/, '').replace(/\/api$/i, '')}`.replace(/\/+$/, '');
  } catch (error) {
    return '';
  }
}

async function getSettings() {
  const stored = await chrome.storage.local.get([
    'apiBase',
    'frontendBase',
    'authToken',
    'helperSyncedAt',
    'lastSyncError',
    'fileCount',
    'syncedFiles',
  ]);
  return {
    apiBase: normalizeBase(stored.apiBase) || DEFAULTS.apiBase,
    frontendBase: normalizeBase(stored.frontendBase) || DEFAULTS.frontendBase,
    authToken: stored.authToken || null,
    helperSyncedAt: stored.helperSyncedAt || null,
    lastSyncError: stored.lastSyncError || null,
    fileCount: Number(stored.fileCount) || 0,
    syncedFiles: Array.isArray(stored.syncedFiles) ? stored.syncedFiles : [],
  };
}

async function recordError(message) {
  await chrome.storage.local.set({ lastSyncError: String(message || 'Sync failed') });
  return { ok: false, error: String(message || 'Sync failed') };
}

function waitForTabComplete(tabId, timeoutMs = 25000) {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const check = () => {
      chrome.tabs.get(tabId, (tab) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        if (tab.status === 'complete') {
          resolve(tab);
          return;
        }
        if (Date.now() - startedAt > timeoutMs) {
          reject(new Error('Figma took too long to load. Open figma.com, then try again.'));
          return;
        }
        setTimeout(check, 500);
      });
    };
    check();
  });
}

async function getFigmaTab(fileKey = null) {
  const tabs = await chrome.tabs.query({ url: ['https://www.figma.com/*', 'https://figma.com/*'] });
  if (tabs.length) {
    const isWww = (tab) => typeof tab.url === 'string' && tab.url.startsWith('https://www.figma.com/');
    if (fileKey) {
      const needle = `/${fileKey}`;
      const matching = tabs.find((tab) => typeof tab.url === 'string' && tab.url.includes(needle) && isWww(tab))
        || tabs.find((tab) => typeof tab.url === 'string' && tab.url.includes(needle));
      if (matching) return { tab: matching, created: false };
    }
    const wwwTabs = tabs.filter(isWww);
    const pool = wwwTabs.length ? wwwTabs : tabs;
    return { tab: pool.find((tab) => tab.active) || pool[0], created: false };
  }
  const initialUrl = fileKey
    ? `https://www.figma.com/design/${encodeURIComponent(fileKey)}`
    : 'https://www.figma.com/files/';
  const tab = await chrome.tabs.create({ url: initialUrl, active: false });
  return { tab, created: true };
}

// Runs inside the figma.com tab. Same-origin fetch means the request carries
// the user's existing Figma cookies; nothing is copied out of the page.
async function fetchRecentFilesInPage(url) {
  try {
    const target = new URL(url);
    const origin = window.location.hostname.endsWith('figma.com') ? window.location.origin : target.origin;
    const sameOriginUrl = `${origin}${target.pathname}${target.search}`;

    const headers = { accept: 'application/json', 'x-csrf-bypass': 'yes' };
    const tsid = document.cookie.match(/(?:^|;\s*)tsid=([^;]+)/);
    if (tsid) headers.tsid = decodeURIComponent(tsid[1]);

    let response = await fetch(sameOriginUrl, { credentials: 'include', headers });
    let text = await response.text();
    if (!response.ok) {
      response = await fetch(sameOriginUrl, { credentials: 'include' });
      text = await response.text();
    }

    let json = null;
    try {
      json = JSON.parse(text);
    } catch (error) {
      json = null;
    }
    return {
      ok: response.ok,
      status: response.status,
      json,
      sample: text.slice(0, 300),
    };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      json: null,
      sample: String(error?.message || error || ''),
      error: error?.message || 'Could not query Figma recent files in tab.',
    };
  }
}

async function fetchFileInPage(fileKey) {
  // Helper defined INSIDE fetchFileInPage because chrome.scripting.executeScript
  // only serializes this function's own body into the figma.com tab.
  function findDocumentNode(value, depth = 0) {
    if (depth > 12) return null;
    if (value && typeof value === 'object') {
      if (value.type === 'DOCUMENT' && Array.isArray(value.children)) return value;
      if (Array.isArray(value.pages) && value.pages.some((p) => p && typeof p === 'object' && Array.isArray(p.children))) {
        return {
          type: 'DOCUMENT',
          children: value.pages.map((p) => ({
            id: p.id || p.node_id || p.name || '0:1',
            type: 'CANVAS',
            name: p.name || 'Page',
            children: p.children || [],
          })),
        };
      }
      if (value.document && typeof value.document === 'object') {
        const found = findDocumentNode(value.document, depth + 1);
        if (found) return found;
      }
      if (value.file && typeof value.file === 'object') {
        const found = findDocumentNode(value.file, depth + 1);
        if (found) return found;
      }
      if (value.meta && typeof value.meta === 'object') {
        const found = findDocumentNode(value.meta, depth + 1);
        if (found) return found;
      }
      if (value.result && typeof value.result === 'object') {
        const found = findDocumentNode(value.result, depth + 1);
        if (found) return found;
      }
      if (value.data && typeof value.data === 'object') {
        const found = findDocumentNode(value.data, depth + 1);
        if (found) return found;
      }
      for (const key of Object.keys(value)) {
        const found = findDocumentNode(value[key], depth + 1);
        if (found) return found;
      }
    }
    return null;
  }

  try {
    const apiOrigin = window.location.hostname.endsWith('figma.com') ? window.location.origin : 'https://www.figma.com';
    const headers = { accept: 'application/json', 'x-csrf-bypass': 'yes' };
    const tsid = document.cookie.match(/(?:^|;\s*)tsid=([^;]+)/);
    if (tsid) headers.tsid = decodeURIComponent(tsid[1]);

    async function tryFetch(url) {
      let response;
      try {
        response = await fetch(url, { credentials: 'include', headers });
        if (!response.ok) {
          response = await fetch(url, { credentials: 'include' });
        }
      } catch (error) {
        return { ok: false, status: 0, json: null, sample: String(error?.message || '') };
      }

      let text = '';
      try { text = await response.text(); } catch { return { ok: false, status: response.status, json: null, sample: '' }; }

      let json = null;
      try { json = JSON.parse(text); } catch { json = null; }
      const effectiveStatus = (json && typeof json.status === 'number' && json.status >= 400) ? json.status : response.status;
      return {
        ok: response.ok && !(json && typeof json.status === 'number' && json.status >= 400),
        status: effectiveStatus,
        json,
        sample: text.slice(0, 300),
      };
    }

    let lastStatus = 0;
    let lastSample = '';
    let lastJson = null;

    for (const depth of [2, 1, null]) {
      const url = depth
        ? `${apiOrigin}/api/files/${encodeURIComponent(fileKey)}?depth=${depth}`
        : `${apiOrigin}/api/files/${encodeURIComponent(fileKey)}`;

      const attempt = await tryFetch(url);
      if (attempt.status) lastStatus = attempt.status;
      if (attempt.sample) lastSample = attempt.sample;
      if (attempt.json) lastJson = attempt.json;

      if (!attempt.ok) {
        if (attempt.status === 401 || attempt.status === 403) {
          return { ok: false, status: attempt.status, json: attempt.json, sample: attempt.sample, document: null };
        }
        continue;
      }

      const doc = findDocumentNode(attempt.json);
      if (doc) {
        return {
          ok: true,
          status: attempt.status,
          json: attempt.json,
          sample: attempt.sample,
          document: doc,
        };
      }
    }

    const metaAttempt = await tryFetch(`${apiOrigin}/api/files/${encodeURIComponent(fileKey)}/meta`);
    if (metaAttempt.ok && metaAttempt.json) {
      const doc = findDocumentNode(metaAttempt.json);
      if (doc) {
        return { ok: true, status: metaAttempt.status, json: metaAttempt.json, sample: metaAttempt.sample, document: doc };
      }
      return {
        ok: false,
        status: metaAttempt.status || lastStatus,
        noDocument: true,
        json: metaAttempt.json,
        sample: metaAttempt.sample,
        document: null,
      };
    }

    return {
      ok: false,
      status: lastStatus || metaAttempt.status || 0,
      noDocument: Boolean(lastJson),
      json: lastJson,
      sample: lastSample,
      document: null,
    };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      noDocument: false,
      json: null,
      sample: String(error?.message || error || ''),
      document: null,
      error: error?.message || 'Unexpected error reading Figma file in tab.',
    };
  }
}

/**
 * Runs inside the figma.com tab. Returns one frame's full subtree, read with
 * the user's own Figma session. This is what lets Buildrs convert a frame or
 * hand it to an agent without any OAuth file scope.
 */
async function fetchNodeInPage(fileKey, nodeId) {
  const apiOrigin = window.location.hostname.endsWith('figma.com') ? window.location.origin : 'https://www.figma.com';
  const headers = { accept: 'application/json', 'x-csrf-bypass': 'yes' };
  const tsid = document.cookie.match(/(?:^|;\s*)tsid=([^;]+)/);
  if (tsid) headers.tsid = decodeURIComponent(tsid[1]);

  const wanted = String(nodeId);
  const FIELD_NAMES = [
    'name', 'visible', 'opacity', 'blendMode', 'isMask', 'clipsContent',
    'rotation', 'cornerRadius', 'rectangleCornerRadii', 'cornerSmoothing',
    'absoluteBoundingBox', 'absoluteRenderBounds', 'size',
    'layoutMode', 'layoutWrap', 'itemSpacing', 'counterAxisSpacing',
    'paddingLeft', 'paddingRight', 'paddingTop', 'paddingBottom',
    'primaryAxisAlignItems', 'counterAxisAlignItems',
    'primaryAxisSizingMode', 'counterAxisSizingMode',
    'layoutSizingHorizontal', 'layoutSizingVertical',
    'layoutGrow', 'layoutAlign', 'layoutPositioning', 'constraints',
    'fills', 'strokes', 'strokeWeight', 'strokeAlign', 'strokeDashes',
    'effects', 'characters', 'style',
    'textAlignHorizontal', 'textAlignVertical', 'lineHeight', 'letterSpacing',
    'componentKey', 'componentId', 'componentProperties', 'isAsset',
  ];

  function copyJson(value, depth = 0) {
    if (value === null) return null;
    const type = typeof value;
    if (type === 'string') return value.slice(0, 4000);
    if (type === 'number') return Number.isFinite(value) ? value : null;
    if (type === 'boolean') return value;
    if (type !== 'object' || depth > 8) return null;
    if (Array.isArray(value)) return value.slice(0, 40).map((entry) => copyJson(entry, depth + 1));
    const copy = {};
    for (const key of Object.keys(value)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
      const entry = copyJson(value[key], depth + 1);
      if (entry !== null || value[key] === null) copy[key] = entry;
    }
    return copy;
  }

  // Keep the payload under the backend's 8 MB snapshot limit: cap the total
  // node count and per-node children, not just depth.
  const MAX_NODES = 12000;
  function trimNode(node, depth = 0, state = { count: 0 }) {
    if (!node || typeof node !== 'object' || depth > 40 || state.count >= MAX_NODES) return null;
    const id = typeof node.id === 'string' ? node.id.slice(0, 200) : null;
    const type = typeof node.type === 'string' ? node.type.slice(0, 40) : null;
    if (!id || !type) return null;
    state.count += 1;
    const clean = { id, type };
    for (const field of FIELD_NAMES) {
      if (!(field in node)) continue;
      const value = node[field];
      if (typeof value === 'string') clean[field] = value.slice(0, 4000);
      else if (typeof value === 'number') { if (Number.isFinite(value)) clean[field] = value; }
      else if (typeof value === 'boolean') clean[field] = value;
      else if (value && typeof value === 'object') {
        const copied = copyJson(value);
        if (copied !== null) clean[field] = copied;
      }
    }
    if (!clean.name) clean.name = type === 'CANVAS' ? 'Page' : 'Untitled layer';
    if (Array.isArray(node.children) && depth < 40) {
      const children = [];
      for (const child of node.children.slice(0, 300)) {
        const trimmed = trimNode(child, depth + 1, state);
        if (trimmed) children.push(trimmed);
        if (state.count >= MAX_NODES) break;
      }
      if (children.length) clean.children = children;
    }
    return clean;
  }

  function findNode(value, depth = 0) {
    if (!value || typeof value !== 'object' || depth > 40) return null;
    if (String(value.id) === wanted && (typeof value.type === 'string')) return value;
    for (const key of Object.keys(value)) {
      const found = findNode(value[key], depth + 1);
      if (found) return found;
    }
    return null;
  }

  async function readJson(response) {
    const text = await response.text();
    try {
      return { ok: response.ok, status: response.status, json: JSON.parse(text) };
    } catch (error) {
      return { ok: false, status: response.status, json: null, sample: text.slice(0, 200) };
    }
  }

  // 1. Node-scoped endpoint, mirroring the REST `/files/:key/nodes` shape.
  try {
    let response = await fetch(
      `${apiOrigin}/api/files/${encodeURIComponent(fileKey)}/nodes?ids=${encodeURIComponent(nodeId)}`,
      { credentials: 'include', headers }
    );
    if (!response.ok) {
      response = await fetch(
        `${apiOrigin}/api/files/${encodeURIComponent(fileKey)}/nodes?ids=${encodeURIComponent(nodeId)}`,
        { credentials: 'include' }
      );
    }
    const parsed = await readJson(response);
    if (parsed.ok && parsed.json) {
      const entry = parsed.json.nodes?.[wanted]
        || parsed.json.nodes?.[wanted.replace(':', '-')]
        || parsed.json.nodes?.[wanted.replace('-', ':')];
      const node = entry?.document || findNode(parsed.json);
      if (node) {
        return { ok: true, status: parsed.status, fileName: parsed.json.name || null, node: trimNode(node) };
      }
    }
  } catch (error) {
    // Fall through to the whole-file document.
  }

  // 2. Whole-file document (no depth limit), then locate the frame.
  let finalStatus = 0;
  try {
    let response = await fetch(
      `${apiOrigin}/api/files/${encodeURIComponent(fileKey)}`,
      { credentials: 'include', headers }
    );
    if (!response.ok) {
      response = await fetch(
        `${apiOrigin}/api/files/${encodeURIComponent(fileKey)}`,
        { credentials: 'include' }
      );
    }
    finalStatus = response.status || 0;
    const parsed = await readJson(response);
    if (parsed.ok && parsed.json) {
      const node = findNode(parsed.json);
      if (node) {
        return {
          ok: true,
          status: parsed.status,
          fileName: parsed.json.name || parsed.json.file?.name || null,
          node: trimNode(node),
        };
      }
    }
  } catch (error) {
    // Reported below.
  }

  return {
    ok: false,
    status: finalStatus,
    node: null,
    error: 'Figma did not return that frame. Open the file in Figma or save a Figma Personal Access Token in Buildrs Integrations.',
  };
}

function mapRecentFiles(payload) {
  const list = payload?.meta?.recent_files || payload?.recent_files || payload?.files;
  if (!Array.isArray(list)) {
    throw new Error('Figma did not return your recent files. Open figma.com, make sure you are signed in, then try again.');
  }

  const seen = new Set();
  const files = [];
  for (const item of list) {
    const key = String(item?.key || item?.file_key || '').trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    files.push({
      key,
      name: item?.name || item?.file_name || 'Untitled file',
      thumbnail_url: item?.thumbnail_url || item?.thumbnailUrl || null,
      last_modified: item?.last_modified || item?.lastModified || null,
    });
    if (files.length >= MAX_FILES) break;
  }
  return files;
}

async function readFigmaRecentFiles() {
  const { tab, created } = await getFigmaTab();
  if (!tab?.id) throw new Error('Could not open Figma in this browser.');

  try {
    await waitForTabComplete(tab.id);
    let injection;
    try {
      [injection] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: fetchRecentFilesInPage,
        args: [FIGMA_RECENT_FILES_URL],
      });
    } catch (error) {
      throw new Error('Could not read Figma. Open figma.com in a tab, sign in, then try again.');
    }

    const result = injection?.result;
    if (!result) throw new Error('Could not read Figma. Open figma.com in a tab, sign in, then try again.');
    if (!result.ok) {
      if (result.status === 401 || result.status === 403) {
        throw new Error('Figma needs you to sign in. Open figma.com, sign in, then sync again.');
      }
      throw new Error(`Figma returned ${result.status}. Open figma.com once, then try again.`);
    }
    return mapRecentFiles(result.json);
  } finally {
    if (created && tab.id) {
      chrome.tabs.remove(tab.id, () => void chrome.runtime.lastError);
    }
  }
}

let activeSync = null;

async function notifyBuildrsTabs(payload, settings) {
  let frontendOrigin = null;
  try {
    if (settings?.frontendBase) frontendOrigin = new URL(settings.frontendBase).origin;
  } catch (_) { /* ignore */ }

  try {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (!tab?.id || !tab.url) continue;
      let origin = '';
      try {
        origin = new URL(tab.url).origin;
      } catch (_) {
        continue;
      }
      const isBuildrsTab = (frontendOrigin && origin === frontendOrigin)
        || /^https:\/\/(?:www\.)?buildrshq\.dev$/i.test(origin)
        || /^http:\/\/(?:localhost|127\.0\.0\.1):(?:3000|3001)$/i.test(origin);
      if (!isBuildrsTab) continue;
      chrome.tabs.sendMessage(tab.id, { type: 'BUILDRS_FIGMA_SYNCED', ...payload }, () => void chrome.runtime.lastError);
    }
  } catch (_) { /* ignore */ }
}

async function doSync() {
  const settings = await getSettings();
  if (!settings.authToken) {
    return recordError('Open Buildrs and sign in, then click Sync now.');
  }

  let files;
  try {
    files = await readFigmaRecentFiles();
  } catch (error) {
    return recordError(error.message);
  }

  let response;
  try {
    response = await fetch(`${settings.apiBase}/api/figma/files/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${settings.authToken}`,
      },
      body: JSON.stringify({ files }),
    });
  } catch (error) {
    return recordError(`Could not reach Buildrs at ${settings.apiBase}.`);
  }

  const data = await response.json().catch(() => ({}));
  if (response.status === 401) {
    await chrome.storage.local.remove('authToken');
    return recordError('Buildrs session expired. Open Buildrs and sign in again.');
  }
  if (!response.ok || !data.success) {
    return recordError(data.message || `Buildrs sync failed (${response.status}).`);
  }

  const syncedAt = data.syncedAt || new Date().toISOString();
  const syncedFiles = (Array.isArray(data.files) ? data.files : files).slice(0, MAX_FILES).map((file) => ({
    key: file.key,
    name: file.name || 'Untitled file',
    thumbnail_url: file.thumbnail_url || null,
    last_modified: file.last_modified || null,
  }));
  await chrome.storage.local.set({
    helperSyncedAt: syncedAt,
    lastSyncError: null,
    fileCount: syncedFiles.length,
    syncedFiles,
  });
  notifyBuildrsTabs({ count: syncedFiles.length, syncedAt }, settings);
  return { ok: true, count: syncedFiles.length, syncedAt, files: syncedFiles };
}

function syncNow() {
  if (activeSync) return activeSync;
  activeSync = doSync().finally(() => { activeSync = null; });
  return activeSync;
}

const FILE_CACHE_TTL_MS = 60 * 1000;
const fileCache = new Map();

// Runs in the figma.com tab's MAIN world to read binary frames passively
// captured by ws-capture.js, plus the file title from document.title.
function readWsCaptureInPage(fileKey) {
  function toBase64(bytes) {
    if (!bytes || !bytes.length) return '';
    const CHUNK = 8192;
    let binary = '';
    for (let i = 0; i < bytes.length; i += CHUNK) {
      const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
      binary += String.fromCharCode.apply(null, slice);
    }
    return btoa(binary);
  }

  try {
    const href = String(window.location?.href || '');
    if (/\/login(?:[/?#]|$)/i.test(href) || /\/signin(?:[/?#]|$)/i.test(href)) {
      return { loginRequired: true, installed: true, frames: [], totalBytes: 0, lastBinaryAt: 0, title: null };
    }
    const installed = Boolean(window.__buildrsWsCaptureInstalled);
    const entry = window.__buildrsFigmaWs?.byFile?.[fileKey] || null;
    const rawFrames = Array.isArray(entry?.frames) ? entry.frames : [];
    const frames = rawFrames.map((chunk) => toBase64(chunk)).filter(Boolean);
    const rawTitle = String(document.title || '').replace(/\s*[–—-]\s*Figma\s*$/i, '').trim();
    const title = rawTitle && !/^Figma$/i.test(rawTitle) ? rawTitle : null;
    return {
      loginRequired: false,
      installed,
      frames,
      frameCount: rawFrames.length,
      totalBytes: Number(entry?.totalBytes) || 0,
      lastBinaryAt: Number(entry?.lastBinaryAt) || 0,
      title,
    };
  } catch (error) {
    return {
      loginRequired: false,
      installed: false,
      frames: [],
      frameCount: 0,
      totalBytes: 0,
      lastBinaryAt: 0,
      title: null,
      error: error?.message || 'Could not read captured Figma frames.',
    };
  }
}

async function fetchFileMetaInPage(fileKey) {
  try {
    const apiOrigin = window.location.hostname.endsWith('figma.com') ? window.location.origin : 'https://www.figma.com';
    const headers = { accept: 'application/json', 'x-csrf-bypass': 'yes' };
    const tsid = document.cookie.match(/(?:^|;\s*)tsid=([^;]+)/);
    if (tsid) headers.tsid = decodeURIComponent(tsid[1]);
    let response = await fetch(`${apiOrigin}/api/files/${encodeURIComponent(fileKey)}/meta`, {
      credentials: 'include',
      headers,
    });
    if (!response.ok) {
      response = await fetch(`${apiOrigin}/api/files/${encodeURIComponent(fileKey)}/meta`, {
        credentials: 'include',
      });
    }
    if (!response.ok) return { ok: false, status: response.status, name: null };
    const json = await response.json().catch(() => null);
    const meta = json?.meta || json?.file || json;
    return {
      ok: true,
      status: response.status,
      name: meta?.name || null,
      thumbnail_url: meta?.thumbnail_url || meta?.thumbnailUrl || null,
    };
  } catch (error) {
    return { ok: false, status: 0, name: null };
  }
}

async function fetchFrameImagesInPage(fileKey, nodeIds) {
  try {
    if (!Array.isArray(nodeIds) || !nodeIds.length) return {};
    const apiOrigin = window.location.hostname.endsWith('figma.com') ? window.location.origin : 'https://www.figma.com';
    const headers = { accept: 'application/json', 'x-csrf-bypass': 'yes' };
    const tsid = document.cookie.match(/(?:^|;\s*)tsid=([^;]+)/);
    if (tsid) headers.tsid = decodeURIComponent(tsid[1]);
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 6000) : null;
    try {
      const qs = `ids=${encodeURIComponent(nodeIds.join(','))}&format=png&scale=1`;
      const response = await fetch(`${apiOrigin}/api/files/${encodeURIComponent(fileKey)}/images?${qs}`, {
        credentials: 'include',
        headers,
        signal: controller ? controller.signal : undefined,
      });
      if (!response.ok) return {};
      const json = await response.json().catch(() => null);
      const images = json?.meta?.images || json?.images || {};
      return images && typeof images === 'object' ? images : {};
    } finally {
      if (timer) clearTimeout(timer);
    }
  } catch {
    return {};
  }
}

async function inspectTabWsCapture(tabId, fileKey) {
  try {
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      func: readWsCaptureInPage,
      args: [fileKey],
    });
    return injection?.result || null;
  } catch (error) {
    return null;
  }
}

async function readCapturedSceneFromTab(tabId, fileKey, { waitMs = 50000, minFrames = 0 } = {}) {
  const startedAt = Date.now();
  let lastSnapshot = null;

  while (Date.now() - startedAt < waitMs) {
    const snap = await inspectTabWsCapture(tabId, fileKey);
    if (snap?.loginRequired) {
      throw new Error('Figma session is not signed in. Open figma.com, sign in, then try again.');
    }
    if (snap && snap.frameCount > minFrames) {
      lastSnapshot = snap;
      const idleMs = snap.lastBinaryAt ? Date.now() - snap.lastBinaryAt : 0;
      const settled = snap.frameCount >= 3 && snap.totalBytes >= 16 * 1024 && idleMs >= 1400;
      const substantial = snap.frameCount >= 3 && snap.totalBytes >= 64 * 1024 && idleMs >= 350;
      if (settled || substantial) {
        return snap;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }

  return lastSnapshot;
}

const rawFramesCache = new Map();

function cacheDecodedScene(fileKey, decoded, metaName = null, frames = null) {
  const resolvedName = metaName || decoded.file?.name || 'Untitled file';
  const fileData = {
    name: resolvedName,
    lastModified: decoded.file?.last_modified || null,
    editorType: decoded.file?.editorType || 'figma',
    pages: decoded.pages || [],
  };
  fileCache.set(fileKey, { at: Date.now(), data: fileData });
  if (fileCache.size > 15) fileCache.delete(fileCache.keys().next().value);

  if (Array.isArray(frames) && frames.length) {
    rawFramesCache.set(fileKey, { at: Date.now(), fileName: resolvedName, frames });
    if (rawFramesCache.size > 6) rawFramesCache.delete(rawFramesCache.keys().next().value);
  }
  return fileData;
}

async function captureAndDecodeInTab(tabId, fileKey, _settings, { waitMs = 50000, nodeId = null } = {}) {
  await waitForTabComplete(tabId, 60000);
  const deadline = Date.now() + waitMs;
  let minFrames = 0;
  let lastError = null;
  let metaName = null;

  let schemaRetries = 0;
  while (Date.now() < deadline) {
    const remaining = Math.max(1500, deadline - Date.now());
    const stepWait = minFrames > 0 ? Math.min(remaining, 3500) : remaining;
    const capture = await readCapturedSceneFromTab(tabId, fileKey, { waitMs: stepWait, minFrames });
    if (!capture || !capture.frames?.length) {
      if (lastError) throw lastError;
      const err = new Error(
        capture && !capture.installed
          ? 'Figma helper hook was not active in that Figma tab yet.'
          : 'Figma did not finish streaming the design yet. Open the design in figma.com, wait 2 seconds, then click Reload.'
      );
      err.code = 'NO_CAPTURED_FRAMES';
      throw err;
    }

    if (!metaName) {
      metaName = capture.title || null;
      try {
        const [metaInj] = await chrome.scripting.executeScript({
          target: { tabId },
          func: fetchFileMetaInPage,
          args: [fileKey],
        });
        if (metaInj?.result?.name) metaName = metaInj.result.name;
      } catch (_) { /* optional meta title */ }
    }

    try {
      const decoded = await decodeSceneFrames(capture.frames, { fileKey, fileName: metaName, nodeId });
      if (!nodeId && Array.isArray(decoded.pages)) {
        const frameIds = [];
        for (const p of decoded.pages) {
          for (const f of p.frames || []) {
            if (f.id && frameIds.length < 30) frameIds.push(f.id);
          }
        }
        if (frameIds.length) {
          try {
            const [imgInj] = await chrome.scripting.executeScript({
              target: { tabId },
              func: fetchFrameImagesInPage,
              args: [fileKey, frameIds],
            });
            const images = imgInj?.result;
            if (images && typeof images === 'object') {
              for (const p of decoded.pages) {
                for (const f of p.frames || []) {
                  if (images[f.id]) f.thumbnailUrl = images[f.id];
                }
              }
            }
          } catch (_) { /* keep local SVG fallback */ }
        }
      }
      const fileData = cacheDecodedScene(fileKey, decoded, metaName, capture.frames);
      return { fileData, decoded };
    } catch (err) {
      lastError = err;
      const retryable = err?.code === 'NO_SCENE_NODES' || err?.code === 'NO_SCHEMA_PACKET';
      schemaRetries += 1;
      if (!retryable || schemaRetries > 5 || Date.now() + 900 >= deadline) {
        throw err;
      }
      minFrames = capture.frameCount || capture.frames.length;
      await new Promise((resolve) => setTimeout(resolve, 900));
    }
  }

  throw lastError || new Error('Figma did not finish streaming scene nodes in time. Click Reload to try again.');
}

async function getFile(fileKey, { bypassCache = false, nodeId = null } = {}) {
  if (!bypassCache && !nodeId) {
    const cached = fileCache.get(fileKey);
    if (cached && Date.now() - cached.at < FILE_CACHE_TTL_MS) return cached.data;
  }

  console.log('Helper: Fetching file via WebSocket Kiwi capture', fileKey);
  const settings = await getSettings();

  // 1. Check if an already-open tab for this file already captured frames.
  const allFigmaTabs = await chrome.tabs.query({ url: ['https://www.figma.com/*', 'https://figma.com/*'] });
  const matchingTabs = allFigmaTabs.filter((tab) => typeof tab.url === 'string' && tab.url.includes(`/${fileKey}`));

  for (const existingTab of matchingTabs) {
    if (!existingTab.id) continue;
    const snap = await inspectTabWsCapture(existingTab.id, fileKey);
    if (snap?.loginRequired) {
      throw new Error('Figma session is not signed in. Open figma.com, sign in, then try again.');
    }
    if (snap && snap.frames?.length) {
      try {
        const result = await captureAndDecodeInTab(existingTab.id, fileKey, settings, { waitMs: 4000, nodeId });
        return nodeId ? result : result.fileData;
      } catch (err) {
        console.warn('Helper: Existing tab capture incomplete, opening clean session tab:', err.message);
      }
    }
  }

  // 2. Open a fresh design tab from document_start so ws-capture.js receives
  // the initial schema + checkpoint stream cleanly from byte 0.
  const tab = await chrome.tabs.create({
    url: `https://www.figma.com/design/${encodeURIComponent(fileKey)}`,
    active: false,
  });
  if (!tab?.id) throw new Error('Could not open Figma in this browser.');

  try {
    const result = await captureAndDecodeInTab(tab.id, fileKey, settings, { waitMs: 55000, nodeId });
    return nodeId ? result : result.fileData;
  } finally {
    chrome.tabs.remove(tab.id, () => void chrome.runtime.lastError);
  }
}

function extractPagesAndFrames(document) {
  const pages = [];
  if (!document?.children) return pages;

  const pushNode = (frames, node, sectionName = null) => {
    frames.push({
      id: node.id,
      name: sectionName ? `${sectionName} / ${node.name || 'Untitled'}` : (node.name || 'Untitled'),
      type: node.type,
      width: node.absoluteBoundingBox?.width || 0,
      height: node.absoluteBoundingBox?.height || 0,
      thumbnailUrl: node.thumbnail_url || node.thumbnailUrl || null,
    });
  };

  for (const page of document.children) {
    if (page.type !== 'CANVAS') continue;
    const frames = [];
    if (Array.isArray(page.children)) {
      for (const node of page.children) {
        if (node.type === 'FRAME' || node.type === 'COMPONENT' || node.type === 'COMPONENT_SET') {
          pushNode(frames, node);
        } else if (node.type === 'SECTION') {
          pushNode(frames, node);
          if (Array.isArray(node.children)) {
            for (const child of node.children) {
              if (child.type === 'FRAME' || child.type === 'COMPONENT' || child.type === 'COMPONENT_SET') {
                pushNode(frames, child, node.name || 'Section');
              }
            }
          }
        }
      }
    }
    pages.push({
      id: page.id,
      name: page.name,
      frames,
    });
  }
  return pages;
}

// Full frame payloads are only re-read when the user opens the same frame
// again within a few minutes; the file document can be large.
const NODE_CACHE_TTL_MS = 5 * 60 * 1000;
const nodeCache = new Map();

async function getNode(fileKey, nodeId) {
  const normalizedId = String(nodeId || '').replace('-', ':');
  const cacheKey = `${fileKey}:${normalizedId}`;
  const cached = nodeCache.get(cacheKey);
  if (cached && Date.now() - cached.at < NODE_CACHE_TTL_MS) return cached.data;

  // Reuse captured WebSocket frames from rawFramesCache first to extract just this frame subtree locally.
  const rawCached = rawFramesCache.get(fileKey);
  if (rawCached && Date.now() - rawCached.at < NODE_CACHE_TTL_MS && rawCached.frames?.length) {
    try {
      const decoded = await decodeSceneFrames(rawCached.frames, {
        fileKey,
        fileName: rawCached.fileName,
        nodeId: normalizedId,
      });
      if (decoded?.node) {
        const data = { fileName: decoded.file?.name || rawCached.fileName || null, node: decoded.node };
        nodeCache.set(cacheKey, { at: Date.now(), data });
        if (nodeCache.size > 60) nodeCache.delete(nodeCache.keys().next().value);
        return data;
      }
    } catch (_) { /* fall through to live capture */ }
  }

  const { decoded, fileData } = await getFile(fileKey, { bypassCache: true, nodeId: normalizedId });
  if (decoded?.node) {
    const data = { fileName: fileData?.name || decoded.file?.name || null, node: decoded.node };
    nodeCache.set(cacheKey, { at: Date.now(), data });
    if (nodeCache.size > 60) nodeCache.delete(nodeCache.keys().next().value);
    return data;
  }

  throw new Error('Could not find that frame in the captured Figma design.');
}

async function handleAuth(message) {
  const token = typeof message.authToken === 'string' && message.authToken ? message.authToken : null;
  const apiBase = normalizeBase(message.apiBase);
  const frontendBase = normalizeBase(message.frontendBase);
  const updates = { authToken: token };
  if (apiBase) updates.apiBase = apiBase;
  if (frontendBase) updates.frontendBase = frontendBase;
  await chrome.storage.local.set(updates);
  return token ? { ok: true } : { ok: false, error: 'not_signed_in' };
}

async function getActiveFigmaTabContext() {
  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const rawUrl = String(activeTab?.url || '');
  const match = rawUrl.match(/^https?:\/\/(?:www\.)?figma\.com\/(?:file|design|board|proto|slides)\/([A-Za-z0-9]+)/i);
  if (!match) return null;
  let nodeId = null;
  try {
    nodeId = new URL(rawUrl).searchParams.get('node-id');
  } catch (_) { /* ignore */ }
  return {
    fileKey: match[1],
    nodeId: nodeId ? nodeId.replace(/-/g, ':') : null,
    title: String(activeTab?.title || '').replace(/\s*[–—-]\s*Figma\s*$/i, '').trim() || 'Current Figma design',
    url: rawUrl,
  };
}

async function listPopupFiles() {
  const settings = await getSettings();
  if (settings.syncedFiles.length || !settings.authToken) {
    return settings.syncedFiles;
  }
  try {
    const response = await fetch(`${settings.apiBase}/api/figma/library`, {
      headers: { Authorization: `Bearer ${settings.authToken}` },
    });
    const data = await response.json().catch(() => ({}));
    if (response.ok && Array.isArray(data.files) && data.files.length) {
      const syncedFiles = data.files.slice(0, MAX_FILES).map((file) => ({
        key: file.key,
        name: file.name || 'Untitled file',
        thumbnail_url: file.thumbnail_url || null,
        last_modified: file.last_modified || null,
      }));
      await chrome.storage.local.set({ syncedFiles, fileCount: syncedFiles.length });
      return syncedFiles;
    }
  } catch (_) { /* ignore offline/network errors */ }
  return settings.syncedFiles;
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') return false;

  if (message.type === 'BUILDRS_AUTH') {
    handleAuth(message).then(sendResponse).catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (message.type === 'FIGMA_SYNC') {
    syncNow().then(sendResponse).catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (message.type === 'STATUS') {
    Promise.all([getSettings(), listPopupFiles(), getActiveFigmaTabContext()])
      .then(([settings, files, activeFigma]) => sendResponse({
        ok: true,
        linked: Boolean(settings.authToken),
        apiBase: settings.apiBase,
        frontendBase: settings.frontendBase,
        helperSyncedAt: settings.helperSyncedAt,
        lastSyncError: settings.lastSyncError,
        fileCount: files.length || settings.fileCount,
        files,
        activeFigma,
      }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (message.type === 'FIGMA_GET_FILE') {
    getFile(message.fileKey)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (message.type === 'FIGMA_GET_NODE') {
    getNode(message.fileKey, message.nodeId)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (message.type === 'FIGMA_PING') {
    sendResponse({ ok: true, version: chrome.runtime.getManifest().version });
    return true;
  }
  return false;
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create(SYNC_ALARM, { periodInMinutes: SYNC_INTERVAL_MINUTES });
});

chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create(SYNC_ALARM, { periodInMinutes: SYNC_INTERVAL_MINUTES });
  syncNow();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === SYNC_ALARM) syncNow();
});
