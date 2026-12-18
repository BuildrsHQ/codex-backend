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
  let pos = 12;
  const chunks = [];
  while (pos + 4 <= view.byteLength) {
    const len = view.getUint32(pos, true);
    pos += 4;
    if (!len || pos + len > view.byteLength) break;
    chunks.push(bytes.subarray(offset + pos, offset + pos + len));
    pos += len;
  }
  return chunks.length ? { tag, chunks } : null;
}

/**
 * Unpack fig-kiwi / fig-wire chunk containers as well as standalone
 * zstd/deflate WebSocket frames (optionally preceded by small wire prefixes).
 */
function extractCandidatePayloads(rawBytes, depth = 0) {
  if (!rawBytes || !rawBytes.length || depth > 2) return [];
  const results = [];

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

  const decompressed0 = tryDecompress(rawBytes);
  if (decompressed0) {
    const nested = readMagicHeader(decompressed0, 0);
    if (nested) return extractCandidatePayloads(decompressed0, depth + 1);
    results.push(decompressed0);
    return results;
  }

  const scanLimit = Math.min(24, Math.max(0, rawBytes.length - 4));
  for (let offset = 1; offset <= scanLimit; offset += 1) {
    if (isZstdMagic(rawBytes, offset) || isZlibHeader(rawBytes, offset) || isGzipMagic(bytesSliceOrNull(rawBytes, offset), 0)) {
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

  results.push(rawBytes);
  return results;
}

function bytesSliceOrNull(bytes, offset) {
  return bytes && offset < bytes.length ? bytes.subarray(offset) : null;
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

function toHexHash(hash) {
  if (!hash) return undefined;
  if (typeof hash === 'string') return hash;
  if (hash instanceof Uint8Array || Array.isArray(hash)) {
    return Array.from(hash).map((b) => Number(b).toString(16).padStart(2, '0')).join('');
  }
  return undefined;
}

function normalizePaints(paints) {
  if (!Array.isArray(paints) || !paints.length) return undefined;
  return paints.map((paint) => {
    const out = {
      type: paint.type || 'SOLID',
      visible: paint.visible !== false,
    };
    if (paint.opacity !== undefined) out.opacity = Number(paint.opacity);
    if (paint.blendMode) out.blendMode = paint.blendMode;
    if (paint.color) out.color = normalizeColor(paint.color);
    const imageRef = toHexHash(paint.image?.hash || paint.imageHash || paint.imageRef);
    if (imageRef) out.imageRef = imageRef;
    const scaleMode = paint.imageScaleMode || paint.scaleMode;
    if (scaleMode) out.scaleMode = scaleMode;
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

function inferFontWeight(raw) {
  if (raw.fontWeight !== undefined) return Number(raw.fontWeight);
  const style = String(raw.fontName?.style || '').toLowerCase();
  if (!style) return undefined;
  if (style.includes('thin') || style.includes('hairline')) return 100;
  if (style.includes('extralight') || style.includes('ultralight')) return 200;
  if (style.includes('light')) return 300;
  if (style.includes('medium')) return 500;
  if (style.includes('semibold') || style.includes('demibold')) return 600;
  if (style.includes('extrabold') || style.includes('ultrabold')) return 800;
  if (style.includes('black') || style.includes('heavy')) return 900;
  if (style.includes('bold')) return 700;
  return 400;
}

function resolveLineHeightPx(raw, fontSize) {
  const lh = raw.lineHeight;
  if (!lh || lh.value === undefined) return undefined;
  const val = Number(lh.value);
  if (!Number.isFinite(val) || val <= 0) return undefined;
  if (lh.units === 'PERCENT' && fontSize) return Number(((fontSize * val) / 100).toFixed(2));
  return val;
}

function resolveLetterSpacingPx(raw, fontSize) {
  const ls = raw.letterSpacing;
  if (!ls || ls.value === undefined) return undefined;
  const val = Number(ls.value);
  if (!Number.isFinite(val)) return undefined;
  if (ls.units === 'PERCENT' && fontSize) return Number(((fontSize * val) / 100).toFixed(2));
  return val;
}

function normalizeKiwiNode(id, raw, normalizedChildren = [], parentAbs = { x: 0, y: 0 }) {
  const type = normalizeNodeType(raw.type);
  const sizeX = Number(raw.size?.x ?? raw.absoluteBoundingBox?.width ?? 0) || 0;
  const sizeY = Number(raw.size?.y ?? raw.absoluteBoundingBox?.height ?? 0) || 0;
  const localX = Number(raw.transform?.m02 ?? raw.absoluteBoundingBox?.x ?? 0) || 0;
  const localY = Number(raw.transform?.m12 ?? raw.absoluteBoundingBox?.y ?? 0) || 0;
  const absX = parentAbs.x + localX;
  const absY = parentAbs.y + localY;

  const node = {
    id,
    type,
    name: String(raw.name || (type === 'CANVAS' ? 'Page' : type === 'DOCUMENT' ? 'Document' : 'Untitled')),
  };

  if (raw.visible === false) node.visible = false;
  if (raw.opacity !== undefined && raw.opacity !== 1) node.opacity = Number(raw.opacity);
  if (raw.blendMode && raw.blendMode !== 'PASS_THROUGH') node.blendMode = raw.blendMode;
  if (sizeX || sizeY || raw.transform) {
    node.absoluteBoundingBox = { x: absX, y: absY, width: sizeX, height: sizeY };
    node.size = { x: sizeX, y: sizeY };
  }

  const fills = normalizePaints(raw.fillPaints || raw.fills);
  if (fills) node.fills = fills;
  const strokes = normalizePaints(raw.strokePaints || raw.strokes);
  if (strokes) node.strokes = strokes;
  if (raw.strokeWeight !== undefined) node.strokeWeight = Number(raw.strokeWeight);
  if (raw.strokeAlign) node.strokeAlign = raw.strokeAlign;
  if (raw.strokeCap) node.strokeCap = raw.strokeCap;
  if (raw.strokeJoin) node.strokeJoin = raw.strokeJoin;
  if (Array.isArray(raw.dashPattern) && raw.dashPattern.length) node.dashPattern = raw.dashPattern;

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
  if (raw.stackPositioning === 'ABSOLUTE') node.layoutPositioning = 'ABSOLUTE';
  if (raw.stackChildPrimaryGrow !== undefined) node.layoutGrow = Number(raw.stackChildPrimaryGrow);
  if (raw.stackChildAlignSelf) node.layoutAlign = raw.stackChildAlignSelf;

  if (raw.stackMode && LAYOUT_MODE_MAP[raw.stackMode] && raw.stackMode !== 'NONE') {
    node.layoutMode = LAYOUT_MODE_MAP[raw.stackMode];
    if (raw.stackSpacing !== undefined) node.itemSpacing = Number(raw.stackSpacing);
    if (raw.stackCounterSpacing !== undefined) node.counterAxisSpacing = Number(raw.stackCounterSpacing);
    if (raw.stackWrap === 'WRAP' || raw.layoutWrap === 'WRAP') node.layoutWrap = 'WRAP';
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
    if (raw.stackPrimarySizing) node.primaryAxisSizingMode = raw.stackPrimarySizing;
    if (raw.stackCounterSizing) node.counterAxisSizingMode = raw.stackCounterSizing;
  } else if (raw.layoutMode && raw.layoutMode !== 'NONE') {
    node.layoutMode = raw.layoutMode;
  }

  const chars = raw.textData?.characters ?? raw.characters;
  if (typeof chars === 'string' && chars.length) {
    node.characters = chars;
  }
  const fontSize = raw.fontSize !== undefined ? Number(raw.fontSize) : undefined;
  const fontWeight = inferFontWeight(raw);
  const lineHeightPx = resolveLineHeightPx(raw, fontSize);
  const letterSpacing = resolveLetterSpacingPx(raw, fontSize);
  if (fontSize !== undefined || raw.fontName || raw.textAlignHorizontal || raw.textCase || raw.textDecoration || fontWeight) {
    node.style = {
      ...(raw.fontName?.family ? { fontFamily: raw.fontName.family } : {}),
      ...(raw.fontName?.style ? { fontStyle: raw.fontName.style } : {}),
      ...(fontWeight !== undefined ? { fontWeight } : {}),
      ...(fontSize !== undefined ? { fontSize } : {}),
      ...(raw.textAlignHorizontal ? { textAlignHorizontal: raw.textAlignHorizontal } : {}),
      ...(raw.textAlignVertical ? { textAlignVertical: raw.textAlignVertical } : {}),
      ...(raw.textCase ? { textCase: raw.textCase } : {}),
      ...(raw.textDecoration ? { textDecoration: raw.textDecoration } : {}),
      ...(raw.textAutoResize ? { textAutoResize: raw.textAutoResize } : {}),
      ...(lineHeightPx !== undefined ? { lineHeightPx } : {}),
      ...(letterSpacing !== undefined ? { letterSpacing } : {}),
    };
  }

  if (normalizedChildren.length) {
    node.children = normalizedChildren;
  }

  return node;
}

function collectInstanceOverrides(instanceRaw) {
  const overrides = new Map();
  const sources = [
    ...(Array.isArray(instanceRaw?.symbolData?.symbolOverrides) ? instanceRaw.symbolData.symbolOverrides : []),
    ...(Array.isArray(instanceRaw?.derivedSymbolData) ? instanceRaw.derivedSymbolData : []),
  ];
  for (const patch of sources) {
    if (!patch || typeof patch !== 'object') continue;
    const guids = patch.guidPath?.guids;
    const targetId = Array.isArray(guids) && guids.length
      ? formatGuid(guids[guids.length - 1])
      : formatGuid(patch.guid);
    if (!targetId) continue;
    const prev = overrides.get(targetId);
    overrides.set(targetId, prev ? { ...prev, ...patch } : patch);
  }
  return overrides;
}

function resolveChildEntries(id, raw, childrenMap, mergedById, activeOverrides) {
  const direct = childrenMap.get(id) || [];
  if (direct.length) return { entries: direct, overrides: activeOverrides };

  const type = normalizeNodeType(raw?.type);
  const symbolId = type === 'INSTANCE' ? formatGuid(raw?.symbolData?.symbolID) : null;
  if (!symbolId || !mergedById.has(symbolId)) {
    return { entries: direct, overrides: activeOverrides };
  }

  const ownOverrides = collectInstanceOverrides(raw);
  const mergedOverrides = new Map(activeOverrides);
  for (const [k, v] of ownOverrides) {
    const prev = mergedOverrides.get(k);
    mergedOverrides.set(k, prev ? { ...prev, ...v } : v);
  }
  return { entries: childrenMap.get(symbolId) || [], overrides: mergedOverrides };
}

function mergeNodeChangesInto(mergedById, nodeChanges) {
  for (const nc of nodeChanges || []) {
    if (!nc || typeof nc !== 'object') continue;
    const id = formatGuid(nc.guid);
    if (!id) continue;
    if (nc.phase === 'REMOVED') {
      mergedById.delete(id);
      continue;
    }
    const prev = mergedById.get(id);
    mergedById.set(id, prev ? Object.assign(prev, nc) : { ...nc });
  }
}

function indexMergedNodes(mergedById) {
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
  return { childrenMap, docNode };
}

function materializeSubtree(
  id,
  mergedById,
  childrenMap,
  state = { count: 0 },
  depth = 0,
  visited = new Set(),
  parentAbs = { x: 0, y: 0 },
  activeOverrides = new Map(),
) {
  if (depth > MAX_SUBTREE_DEPTH || depth > MAX_TREE_DEPTH || state.count >= MAX_NODES_PER_SUBTREE || visited.has(id)) {
    return null;
  }
  const baseRaw = mergedById.get(id);
  if (!baseRaw) return null;
  const override = activeOverrides.get(id);
  const raw = override ? { ...baseRaw, ...override } : baseRaw;

  state.count += 1;
  visited.add(id);

  const localX = Number(raw.transform?.m02 ?? raw.absoluteBoundingBox?.x ?? 0) || 0;
  const localY = Number(raw.transform?.m12 ?? raw.absoluteBoundingBox?.y ?? 0) || 0;
  const selfAbs = depth === 0 ? { x: 0, y: 0 } : { x: parentAbs.x + localX, y: parentAbs.y + localY };

  const childNodes = [];
  if (depth < MAX_SUBTREE_DEPTH && state.count < MAX_NODES_PER_SUBTREE) {
    const { entries: childEntries, overrides: nextOverrides } = resolveChildEntries(
      id,
      raw,
      childrenMap,
      mergedById,
      activeOverrides,
    );
    for (const entry of childEntries.slice(0, 300)) {
      const child = materializeSubtree(
        entry.id,
        mergedById,
        childrenMap,
        state,
        depth + 1,
        visited,
        selfAbs,
        nextOverrides,
      );
      if (child) childNodes.push(child);
      if (state.count >= MAX_NODES_PER_SUBTREE) break;
    }
  }

  visited.delete(id);
  return normalizeKiwiNode(id, raw, childNodes, depth === 0 ? { x: -localX, y: -localY } : parentAbs);
}

/**
 * Reconstruct `{ file, pages, node? }` from merged Kiwi nodes.
 * When `nodeId` is omitted, only pages & top-level frame metadata are built (fast, tiny).
 * When `nodeId` is specified, only that single requested frame subtree is materialized.
 */
function buildSceneFromMergedMap(mergedById, { fileKey, fileName = null, nodeId = null } = {}) {
  const { childrenMap, docNode } = indexMergedNodes(mergedById);
  const pages = [];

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

  const toFrameSummary = (entry, sectionName = null) => {
    const type = normalizeNodeType(entry.raw.type);
    const name = String(entry.raw.name || 'Untitled');
    return {
      id: entry.id,
      name: sectionName ? `${sectionName} / ${name}` : name,
      type,
      width: Math.round(Number(entry.raw.size?.x ?? entry.raw.absoluteBoundingBox?.width ?? 0) || 0),
      height: Math.round(Number(entry.raw.size?.y ?? entry.raw.absoluteBoundingBox?.height ?? 0) || 0),
      thumbnailUrl: null,
    };
  };

  for (const canvasEntry of canvasEntries) {
    const frames = [];
    const topEntries = childrenMap.get(canvasEntry.id) || [];
    for (const child of topEntries) {
      const type = normalizeNodeType(child.raw.type);
      if (type === 'FRAME' || type === 'COMPONENT' || type === 'COMPONENT_SET') {
        frames.push(toFrameSummary(child));
      } else if (type === 'SECTION') {
        frames.push(toFrameSummary(child));
        const sectionName = String(child.raw.name || 'Section');
        for (const nested of childrenMap.get(child.id) || []) {
          const nestedType = normalizeNodeType(nested.raw.type);
          if (nestedType === 'FRAME' || nestedType === 'COMPONENT' || nestedType === 'COMPONENT_SET') {
            frames.push(toFrameSummary(nested, sectionName));
          }
        }
      } else if (FRAME_LIKE_TYPES.has(type)) {
        frames.push(toFrameSummary(child));
      }
    }

    pages.push({
      id: canvasEntry.id,
      name: String(canvasEntry.raw.name || 'Page'),
      frames,
    });
  }

  let requestedNode = null;
  if (nodeId) {
    const normalizedId = String(nodeId).replace('-', ':');
    requestedNode = materializeSubtree(normalizedId, mergedById, childrenMap);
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
    node: requestedNode,
  };
}

function buildSceneFromNodeChanges(nodeChanges, options = {}) {
  const mergedById = new Map();
  mergeNodeChangesInto(mergedById, nodeChanges);
  return buildSceneFromMergedMap(mergedById, options);
}

/**
 * Decode captured Figma multiplayer WebSocket / `.fig` binary frames into
 * structured `{ file, pages, node }`.
 */
function decodeSceneFrames(rawFrames, { fileKey = null, fileName = null, nodeId = null } = {}) {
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

  const mergedById = new Map();
  let decodedPacketCount = 0;
  let totalNodeChanges = 0;

  for (let i = 0; i < candidates.length; i += 1) {
    if (i === schemaCandidateIndex) continue;
    const msg = tryDecodeMessage(schemaInfo.compiled, candidates[i]);
    candidates[i] = null;
    if (msg && Array.isArray(msg.nodeChanges) && msg.nodeChanges.length) {
      decodedPacketCount += 1;
      totalNodeChanges += msg.nodeChanges.length;
      mergeNodeChangesInto(mergedById, msg.nodeChanges);
    }
  }

  if (!totalNodeChanges) {
    const error = new Error('Captured Figma session did not include canvas node data yet.');
    error.code = 'NO_SCENE_NODES';
    throw error;
  }

  const scene = buildSceneFromMergedMap(mergedById, { fileKey, fileName, nodeId });
  return {
    ...scene,
    stats: {
      packetCount: decodedPacketCount,
      nodeChangeCount: totalNodeChanges,
    },
  };
}

module.exports = {
  decodeSceneFrames,
  buildSceneFromNodeChanges,
  extractCandidatePayloads,
  tryDecompress,
};
