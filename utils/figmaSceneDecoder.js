const zlib = require('zlib');
const kiwi = require('kiwi-schema');
const fzstd = require('fzstd');

const MAX_NODES_PER_SUBTREE = 12000;
const MAX_SUBTREE_DEPTH = 40;
const MAX_TREE_DEPTH = 60;

const NODE_TYPE_ALIASES = {
  ROUNDED_RECTANGLE: 'RECTANGLE',
  SYMBOL: 'COMPONENT',
};

const LAYOUT_MODE_MAP = {
  HORIZONTAL: 'HORIZONTAL',
  VERTICAL: 'VERTICAL',
  NONE: 'NONE',
};

const FRAME_LIKE_TYPES = new Set(['FRAME', 'COMPONENT', 'COMPONENT_SET', 'SECTION']);

function toUint8Array(input) {
  if (!input) return null;
  if (input instanceof Uint8Array) return input;
  if (Buffer.isBuffer(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  if (typeof input === 'string') {
    const buf = Buffer.from(input, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  if (Array.isArray(input)) return Uint8Array.from(input);
  return null;
}

function isZstdMagic(bytes, offset = 0) {
  return bytes
    && offset + 4 <= bytes.length
    && bytes[offset] === 0x28
    && bytes[offset + 1] === 0xb5
    && bytes[offset + 2] === 0x2f
    && bytes[offset + 3] === 0xfd;
}

function isZlibHeader(bytes, offset = 0) {
  if (!bytes || offset + 2 > bytes.length) return false;
  if (bytes[offset] !== 0x78) return false;
  return bytes[offset + 1] === 0x01
    || bytes[offset + 1] === 0x5e
    || bytes[offset + 1] === 0x9c
    || bytes[offset + 1] === 0xda;
}

function isGzipMagic(bytes, offset = 0) {
  return bytes
    && offset + 2 <= bytes.length
    && bytes[offset] === 0x1f
    && bytes[offset + 1] === 0x8b;
}

function tryDecompress(bytes) {
  if (!bytes || !bytes.length) return null;

  if (isZstdMagic(bytes, 0)) {
    try {
      return fzstd.decompress(bytes);
    } catch {
      return null;
    }
  }

  if (isGzipMagic(bytes, 0)) {
    try {
      const out = zlib.gunzipSync(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
      return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
    } catch {
      return null;
    }
  }

  if (isZlibHeader(bytes, 0)) {
    try {
      const out = zlib.inflateSync(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
      return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
    } catch {
      // fall through to inflateRaw check
    }
  }

  try {
    const out = zlib.inflateRawSync(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
  } catch {
    return null;
  }
}

function readMagicHeader(bytes, offset = 0) {
  if (!bytes || offset + 12 > bytes.length) return null;
  const tag = String.fromCharCode(...bytes.subarray(offset, offset + 8));
  if (tag !== 'fig-kiwi' && tag !== 'fig-wire') return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, bytes.byteLength - offset);
  const version = view.getUint32(8, true);
  let pos = 12;
  const chunks = [];
  while (pos + 4 <= view.byteLength) {
    const len = view.getUint32(pos, true);
    pos += 4;
    if (!len || pos + len > view.byteLength) break;
    chunks.push(bytes.subarray(offset + pos, offset + pos + len));
    pos += len;
  }
  return chunks.length ? { tag, version, chunks } : null;
}

/**
 * Unpack fig-kiwi / fig-wire chunk containers as well as standalone
 * zstd/deflate WebSocket frames (optionally preceded by small wire prefixes).
 */
function extractCandidatePayloads(rawBytes, depth = 0) {
  if (!rawBytes || !rawBytes.length || depth > 2) return [];
  const results = [];

  // 1. Container format (`fig-kiwi` / `fig-wire`) at offset 0..16
  const maxContainerScan = Math.min(16, Math.max(0, rawBytes.length - 12));
  for (let offset = 0; offset <= maxContainerScan; offset += 1) {
    const container = readMagicHeader(rawBytes, offset);
    if (container) {
      for (const chunk of container.chunks) {
        const decompressed = tryDecompress(chunk);
        const payload = decompressed || chunk;
        const nested = readMagicHeader(payload, 0);
        if (nested) {
          results.push(...extractCandidatePayloads(payload, depth + 1));
        } else {
          results.push(payload);
        }
      }
      return results;
    }
  }

  // 2. Compressed stream at offset 0 or preceded by a short header (e.g. 1..16 bytes)
  const decompressed0 = tryDecompress(rawBytes);
  if (decompressed0) {
    const nested = readMagicHeader(decompressed0, 0);
    if (nested) return extractCandidatePayloads(decompressed0, depth + 1);
    results.push(decompressed0);
    return results;
  }

  const scanLimit = Math.min(24, Math.max(0, rawBytes.length - 4));
  for (let offset = 1; offset <= scanLimit; offset += 1) {
    if (isZstdMagic(rawBytes, offset) || isZlibHeader(rawBytes, offset) || isGzipMagic(rawBytes, offset)) {
      const sliced = rawBytes.subarray(offset);
      const decompressed = tryDecompress(sliced);
      if (decompressed) {
        const nested = readMagicHeader(decompressed, 0);
        if (nested) {
          results.push(...extractCandidatePayloads(decompressed, depth + 1));
        } else {
          results.push(decompressed);
        }
        return results;
      }
    }
  }

  // 3. Raw uncompressed Kiwi payload candidate
  results.push(rawBytes);
  return results;
}

function tryDecodeBinarySchema(bytes) {
  if (!bytes || bytes.length < 4) return null;
  for (let offset = 0; offset <= Math.min(8, bytes.length - 4); offset += 1) {
    try {
      const def = kiwi.decodeBinarySchema(bytes.subarray(offset));
      if (
        def
        && Array.isArray(def.definitions)
        && def.definitions.length > 0
        && def.definitions.some((entry) => entry && (entry.name === 'Message' || entry.name === 'NodeChange'))
      ) {
        const compiled = kiwi.compileSchema(def);
        if (compiled && (typeof compiled.decodeMessage === 'function' || typeof compiled.decodeNodeChanges === 'function')) {
          return { def, compiled, rawIndexOffset: offset };
        }
      }
    } catch {
      // Not a binary schema at this offset.
    }
  }
  return null;
}

function tryDecodeMessage(compiledSchema, bytes) {
  if (!compiledSchema || !bytes || !bytes.length) return null;
  const decodeKey = typeof compiledSchema.decodeMessage === 'function'
    ? 'decodeMessage'
    : typeof compiledSchema.decodeNodeChanges === 'function'
      ? 'decodeNodeChanges'
      : null;
  if (!decodeKey) return null;

  for (let offset = 0; offset <= Math.min(8, bytes.length - 1); offset += 1) {
    try {
      const decoded = compiledSchema[decodeKey](bytes.subarray(offset));
      if (decoded && Array.isArray(decoded.nodeChanges) && decoded.nodeChanges.length > 0) {
        return decoded;
      }
    } catch {
      // Try next header byte offset.
    }
  }
  return null;
}

function formatGuid(guid) {
  if (!guid || typeof guid !== 'object') return null;
  if (guid.sessionID === undefined || guid.localID === undefined) return null;
  return `${guid.sessionID}:${guid.localID}`;
}

function comparePositions(aPos, bPos) {
  const a = String(aPos ?? '');
  const b = String(bPos ?? '');
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function normalizeColor(color) {
  if (!color || typeof color !== 'object') return undefined;
  return {
    r: Number(color.r) || 0,
    g: Number(color.g) || 0,
    b: Number(color.b) || 0,
    a: color.a === undefined ? 1 : Number(color.a),
  };
}

function normalizePaints(paints) {
  if (!Array.isArray(paints) || !paints.length) return undefined;
  return paints.map((paint) => {
    const out = {
      type: paint.type || 'SOLID',
      visible: paint.visible !== false,
    };
    if (paint.opacity !== undefined) out.opacity = Number(paint.opacity);
    if (paint.color) out.color = normalizeColor(paint.color);
    if (Array.isArray(paint.stops)) {
      out.gradientStops = paint.stops.map((stop) => ({
        position: Number(stop.position) || 0,
        color: normalizeColor(stop.color),
      }));
    } else if (Array.isArray(paint.gradientStops)) {
      out.gradientStops = paint.gradientStops;
    }
    return out;
  });
}

function normalizeEffects(effects) {
  if (!Array.isArray(effects) || !effects.length) return undefined;
  return effects.map((effect) => {
    const out = {
      type: effect.type || 'DROP_SHADOW',
      visible: effect.visible !== false,
      radius: Number(effect.radius) || 0,
    };
    if (effect.color) out.color = normalizeColor(effect.color);
    if (effect.offset) out.offset = { x: Number(effect.offset.x) || 0, y: Number(effect.offset.y) || 0 };
    if (effect.spread !== undefined) out.spread = Number(effect.spread);
    return out;
  });
}

function normalizeNodeType(rawType) {
  const upper = String(rawType || 'FRAME').toUpperCase();
  return NODE_TYPE_ALIASES[upper] || upper;
}

function normalizeKiwiNode(raw, normalizedChildren = []) {
  const id = formatGuid(raw.guid) || String(raw.id || '0:0');
  const type = normalizeNodeType(raw.type);
  const sizeX = Number(raw.size?.x ?? raw.absoluteBoundingBox?.width ?? 0) || 0;
  const sizeY = Number(raw.size?.y ?? raw.absoluteBoundingBox?.height ?? 0) || 0;
  const x = Number(raw.transform?.m02 ?? raw.absoluteBoundingBox?.x ?? 0) || 0;
  const y = Number(raw.transform?.m12 ?? raw.absoluteBoundingBox?.y ?? 0) || 0;

  const node = {
    id,
    type,
    name: String(raw.name || (type === 'CANVAS' ? 'Page' : type === 'DOCUMENT' ? 'Document' : 'Untitled')),
  };

  if (raw.visible === false) node.visible = false;
  if (raw.opacity !== undefined && raw.opacity !== 1) node.opacity = Number(raw.opacity);
  if (sizeX || sizeY || raw.transform) {
    node.absoluteBoundingBox = { x, y, width: sizeX, height: sizeY };
    node.size = { x: sizeX, y: sizeY };
  }

  const fills = normalizePaints(raw.fillPaints || raw.fills);
  if (fills) node.fills = fills;
  const strokes = normalizePaints(raw.strokePaints || raw.strokes);
  if (strokes) node.strokes = strokes;
  if (raw.strokeWeight !== undefined) node.strokeWeight = Number(raw.strokeWeight);
  if (raw.strokeAlign) node.strokeAlign = raw.strokeAlign;

  const effects = normalizeEffects(raw.effects);
  if (effects) node.effects = effects;

  if (raw.cornerRadius !== undefined) node.cornerRadius = Number(raw.cornerRadius);
  if (raw.rectangleCornerRadiiIndependent) {
    node.rectangleCornerRadii = [
      Number(raw.rectangleTopLeftCornerRadius) || 0,
      Number(raw.rectangleTopRightCornerRadius) || 0,
      Number(raw.rectangleBottomRightCornerRadius) || 0,
      Number(raw.rectangleBottomLeftCornerRadius) || 0,
    ];
  } else if (Array.isArray(raw.rectangleCornerRadii)) {
    node.rectangleCornerRadii = raw.rectangleCornerRadii;
  }

  if (raw.clipsContent !== undefined) node.clipsContent = Boolean(raw.clipsContent);

  if (raw.stackMode && LAYOUT_MODE_MAP[raw.stackMode] && raw.stackMode !== 'NONE') {
    node.layoutMode = LAYOUT_MODE_MAP[raw.stackMode];
    if (raw.stackSpacing !== undefined) node.itemSpacing = Number(raw.stackSpacing);
    if (raw.stackHorizontalPadding !== undefined) node.paddingLeft = Number(raw.stackHorizontalPadding);
    if (raw.stackPaddingRight !== undefined || raw.stackHorizontalPadding !== undefined) {
      node.paddingRight = Number(raw.stackPaddingRight ?? raw.stackHorizontalPadding);
    }
    if (raw.stackVerticalPadding !== undefined) node.paddingTop = Number(raw.stackVerticalPadding);
    if (raw.stackPaddingBottom !== undefined || raw.stackVerticalPadding !== undefined) {
      node.paddingBottom = Number(raw.stackPaddingBottom ?? raw.stackVerticalPadding);
    }
    if (raw.stackPrimaryAlignItems) node.primaryAxisAlignItems = raw.stackPrimaryAlignItems;
    if (raw.stackCounterAlignItems) node.counterAxisAlignItems = raw.stackCounterAlignItems;
  } else if (raw.layoutMode && raw.layoutMode !== 'NONE') {
    node.layoutMode = raw.layoutMode;
  }

  const chars = raw.textData?.characters ?? raw.characters;
  if (typeof chars === 'string' && chars.length) {
    node.characters = chars;
  }
  if (raw.fontSize !== undefined || raw.fontName || raw.textAlignHorizontal) {
    node.style = {
      ...(raw.fontName?.family ? { fontFamily: raw.fontName.family } : {}),
      ...(raw.fontName?.style ? { fontStyle: raw.fontName.style } : {}),
      ...(raw.fontSize !== undefined ? { fontSize: Number(raw.fontSize) } : {}),
      ...(raw.textAlignHorizontal ? { textAlignHorizontal: raw.textAlignHorizontal } : {}),
      ...(raw.lineHeight?.value !== undefined ? { lineHeightPx: Number(raw.lineHeight.value) } : {}),
      ...(raw.letterSpacing?.value !== undefined ? { letterSpacing: Number(raw.letterSpacing.value) } : {}),
    };
  }

  if (normalizedChildren.length) {
    node.children = normalizedChildren;
  }

  return node;
}

function trimSubtree(node, depth = 0, state = { count: 0 }) {
  if (!node || depth > MAX_SUBTREE_DEPTH || state.count >= MAX_NODES_PER_SUBTREE) return null;
  state.count += 1;
  const out = { ...node };
  delete out.children;
  if (Array.isArray(node.children) && node.children.length && depth < MAX_SUBTREE_DEPTH) {
    const trimmed = [];
    for (const child of node.children.slice(0, 300)) {
      const next = trimSubtree(child, depth + 1, state);
      if (next) trimmed.push(next);
      if (state.count >= MAX_NODES_PER_SUBTREE) break;
    }
    if (trimmed.length) out.children = trimmed;
  }
  return out;
}

/**
 * Reconstruct `{ file, pages, nodesById }` from flat Kiwi `nodeChanges`.
 */
function buildSceneFromNodeChanges(nodeChanges, { fileKey, fileName = null } = {}) {
  const mergedById = new Map();

  for (const nc of nodeChanges || []) {
    if (!nc || typeof nc !== 'object') continue;
    const id = formatGuid(nc.guid);
    if (!id) continue;
    if (nc.phase === 'REMOVED') {
      mergedById.delete(id);
      continue;
    }
    const prev = mergedById.get(id);
    mergedById.set(id, prev ? { ...prev, ...nc } : { ...nc });
  }

  const childrenMap = new Map();
  let docNode = null;
  for (const [id, raw] of mergedById) {
    const rawType = normalizeNodeType(raw.type);
    if (rawType === 'DOCUMENT' || id === '0:0') {
      docNode = raw;
    }
    const parentId = formatGuid(raw.parentIndex?.guid);
    if (!parentId || parentId === id) continue;
    if (!childrenMap.has(parentId)) childrenMap.set(parentId, []);
    childrenMap.get(parentId).push({ id, raw, position: raw.parentIndex?.position || '' });
  }

  for (const entries of childrenMap.values()) {
    entries.sort((a, b) => comparePositions(a.position, b.position));
  }

  function materialize(id, depth = 0, visited = new Set()) {
    if (depth > MAX_TREE_DEPTH || visited.has(id)) return null;
    const raw = mergedById.get(id);
    if (!raw) return null;
    const nextVisited = new Set(visited);
    nextVisited.add(id);

    const childEntries = childrenMap.get(id) || [];
    const childNodes = [];
    for (const entry of childEntries) {
      const materialized = materialize(entry.id, depth + 1, nextVisited);
      if (materialized) childNodes.push(materialized);
    }
    return normalizeKiwiNode(raw, childNodes);
  }

  const pages = [];
  const nodesById = {};

  let canvasEntries = [];
  if (docNode) {
    const docId = formatGuid(docNode.guid);
    canvasEntries = (childrenMap.get(docId) || []).filter((entry) => normalizeNodeType(entry.raw.type) === 'CANVAS');
  }
  if (!canvasEntries.length) {
    for (const [id, raw] of mergedById) {
      if (normalizeNodeType(raw.type) === 'CANVAS') {
        canvasEntries.push({ id, raw, position: raw.parentIndex?.position || '' });
      }
    }
    canvasEntries.sort((a, b) => comparePositions(a.position, b.position));
  }

  for (const canvasEntry of canvasEntries) {
    const canvasNode = materialize(canvasEntry.id, 1);
    if (!canvasNode) continue;

    const frames = [];
    const pushFrameSummary = (node, sectionName = null) => {
      frames.push({
        id: node.id,
        name: sectionName ? `${sectionName} / ${node.name}` : node.name,
        type: node.type,
        width: Math.round(node.absoluteBoundingBox?.width || 0),
        height: Math.round(node.absoluteBoundingBox?.height || 0),
        thumbnailUrl: null,
      });
      if (!nodesById[node.id]) {
        const snapshotNode = trimSubtree(node);
        if (snapshotNode) nodesById[node.id] = snapshotNode;
      }
    };

    for (const child of canvasNode.children || []) {
      if (child.type === 'FRAME' || child.type === 'COMPONENT' || child.type === 'COMPONENT_SET') {
        pushFrameSummary(child);
      } else if (child.type === 'SECTION') {
        pushFrameSummary(child);
        for (const nested of child.children || []) {
          if (nested.type === 'FRAME' || nested.type === 'COMPONENT' || nested.type === 'COMPONENT_SET') {
            pushFrameSummary(nested, child.name);
          }
        }
      } else if (FRAME_LIKE_TYPES.has(child.type)) {
        pushFrameSummary(child);
      }
    }

    pages.push({
      id: canvasNode.id,
      name: canvasNode.name,
      frames,
    });
  }

  const resolvedName = (fileName && String(fileName).trim())
    || (docNode?.name && docNode.name !== 'Document' ? String(docNode.name).trim() : '')
    || fileKey
    || 'Untitled file';

  return {
    file: {
      key: fileKey || null,
      name: resolvedName,
      thumbnail_url: null,
      last_modified: new Date().toISOString(),
      editorType: 'figma',
    },
    pages,
    nodesById,
  };
}

/**
 * Decode captured Figma multiplayer WebSocket / `.fig` binary frames into
 * structured `{ file, pages, nodesById }`.
 */
function decodeSceneFrames(rawFrames, { fileKey = null, fileName = null } = {}) {
  const candidates = [];
  for (const frame of rawFrames || []) {
    const bytes = toUint8Array(frame);
    if (!bytes || !bytes.length) continue;
    candidates.push(...extractCandidatePayloads(bytes));
  }

  let schemaInfo = null;
  let schemaCandidateIndex = -1;
  for (let i = 0; i < candidates.length; i += 1) {
    const found = tryDecodeBinarySchema(candidates[i]);
    if (found) {
      schemaInfo = found;
      schemaCandidateIndex = i;
      break;
    }
  }

  if (!schemaInfo) {
    const error = new Error('No Figma Kiwi schema packet found in captured session frames yet.');
    error.code = 'NO_SCHEMA_PACKET';
    throw error;
  }

  const allNodeChanges = [];
  let decodedPacketCount = 0;
  for (let i = 0; i < candidates.length; i += 1) {
    if (i === schemaCandidateIndex) continue;
    const msg = tryDecodeMessage(schemaInfo.compiled, candidates[i]);
    if (msg && Array.isArray(msg.nodeChanges) && msg.nodeChanges.length) {
      decodedPacketCount += 1;
      allNodeChanges.push(...msg.nodeChanges);
    }
  }

  if (!allNodeChanges.length) {
    const error = new Error('Captured Figma session did not include canvas node data yet.');
    error.code = 'NO_SCENE_NODES';
    throw error;
  }

  const scene = buildSceneFromNodeChanges(allNodeChanges, { fileKey, fileName });
  return {
    ...scene,
    stats: {
      packetCount: decodedPacketCount,
      nodeChangeCount: allNodeChanges.length,
    },
  };
}

module.exports = {
  decodeSceneFrames,
  buildSceneFromNodeChanges,
  extractCandidatePayloads,
  tryDecompress,
};
