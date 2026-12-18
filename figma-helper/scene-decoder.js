import { decompress as zstdDecompress } from './vendor/fzstd.mjs';
import { decodeBinarySchema, compileSchemaNoEval } from './vendor/kiwi-binary.mjs';

const MAX_NODES_PER_SUBTREE = 12000;
const MAX_SUBTREE_DEPTH = 40;
const MAX_TREE_DEPTH = 60;
const MAX_PREVIEW_FRAMES = 80;
const MAX_PREVIEW_SHAPES = 1200;
const MAX_PREVIEW_DEPTH = 14;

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

function base64ToUint8Array(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toUint8Array(input) {
  if (!input) return null;
  if (input instanceof Uint8Array) return input;
  if (typeof input === 'string') return base64ToUint8Array(input);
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

async function inflateStream(format, bytes) {
  if (typeof DecompressionStream === 'undefined') return null;
  try {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format));
    const buffer = await new Response(stream).arrayBuffer();
    return new Uint8Array(buffer);
  } catch {
    return null;
  }
}

async function tryDecompress(bytes) {
  if (!bytes || !bytes.length) return null;

  if (isZstdMagic(bytes, 0)) {
    try {
      return zstdDecompress(bytes);
    } catch {
      return null;
    }
  }

  if (isGzipMagic(bytes, 0)) {
    const out = await inflateStream('gzip', bytes);
    if (out) return out;
  }

  if (isZlibHeader(bytes, 0)) {
    const out = await inflateStream('deflate', bytes);
    if (out) return out;
  }

  return inflateStream('deflate-raw', bytes);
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

async function extractCandidatePayloads(rawBytes, depth = 0) {
  if (!rawBytes || !rawBytes.length || depth > 2) return [];
  const results = [];

  const maxContainerScan = Math.min(32, Math.max(0, rawBytes.length - 12));
  for (let offset = 0; offset <= maxContainerScan; offset += 1) {
    const container = readMagicHeader(rawBytes, offset);
    if (container) {
      for (const chunk of container.chunks) {
        const decompressed = await tryDecompress(chunk);
        const payload = decompressed || chunk;
        const nested = readMagicHeader(payload, 0);
        if (nested) {
          results.push(...await extractCandidatePayloads(payload, depth + 1));
        } else {
          results.push(payload);
        }
      }
      return results;
    }
  }

  const decompressed0 = await tryDecompress(rawBytes);
  if (decompressed0) {
    const nested = readMagicHeader(decompressed0, 0);
    if (nested) return extractCandidatePayloads(decompressed0, depth + 1);
    results.push(decompressed0);
    return results;
  }

  const scanLimit = Math.min(32, Math.max(0, rawBytes.length - 4));
  for (let offset = 1; offset <= scanLimit; offset += 1) {
    if (isZstdMagic(rawBytes, offset) || isZlibHeader(rawBytes, offset) || isGzipMagic(rawBytes, offset)) {
      const sliced = rawBytes.subarray(offset);
      const decompressed = await tryDecompress(sliced);
      if (decompressed) {
        const nested = readMagicHeader(decompressed, 0);
        if (nested) {
          results.push(...await extractCandidatePayloads(decompressed, depth + 1));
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

function tryDecodeBinarySchema(bytes) {
  if (!bytes || bytes.length < 4) return null;
  for (let offset = 0; offset <= Math.min(8, bytes.length - 4); offset += 1) {
    try {
      const def = decodeBinarySchema(bytes.subarray(offset));
      if (
        def
        && Array.isArray(def.definitions)
        && def.definitions.length > 0
        && def.definitions.some((entry) => entry && (entry.name === 'Message' || entry.name === 'NodeChange'))
      ) {
        const compiled = compileSchemaNoEval(def);
        if (compiled && (typeof compiled.decodeMessage === 'function' || typeof compiled.decodeNodeChanges === 'function')) {
          return { def, compiled };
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

  for (let offset = 0; offset <= Math.min(12, bytes.length - 1); offset += 1) {
    try {
      const decoded = compiledSchema[decodeKey](bytes.subarray(offset));
      const nodes = decoded?.nodeChanges || decoded?.message?.nodeChanges;
      if (decoded && Array.isArray(nodes) && nodes.length > 0) {
        return { ...decoded, nodeChanges: nodes };
      }
    } catch {
      // Try next byte offset.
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
    const out = { type: paint.type || 'SOLID', visible: paint.visible !== false };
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
    const out = { type: effect.type || 'DROP_SHADOW', visible: effect.visible !== false, radius: Number(effect.radius) || 0 };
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

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function colorToRgba(color, extraOpacity = 1) {
  if (!color || typeof color !== 'object') return null;
  const r = Math.max(0, Math.min(255, Math.round((Number(color.r) || 0) * 255)));
  const g = Math.max(0, Math.min(255, Math.round((Number(color.g) || 0) * 255)));
  const b = Math.max(0, Math.min(255, Math.round((Number(color.b) || 0) * 255)));
  const baseA = color.a === undefined ? 1 : Number(color.a);
  const a = Math.max(0, Math.min(1, baseA * (extraOpacity === undefined ? 1 : Number(extraOpacity))));
  if (a <= 0.005) return null;
  return `rgba(${r},${g},${b},${Number(a.toFixed(3))})`;
}

function resolvePaintStyle(paints, defs, gradSeq) {
  if (!Array.isArray(paints)) return { fill: null, isImage: false };
  for (let i = paints.length - 1; i >= 0; i -= 1) {
    const paint = paints[i];
    if (!paint || paint.visible === false) continue;
    const paintOpacity = paint.opacity === undefined ? 1 : Number(paint.opacity);
    if (paintOpacity <= 0.005) continue;

    if (paint.type === 'SOLID' && paint.color) {
      const rgba = colorToRgba(paint.color, paintOpacity);
      if (rgba) return { fill: rgba, isImage: false };
    }

    const stops = paint.stops || paint.gradientStops;
    if (Array.isArray(stops) && stops.length >= 2) {
      const gid = `g${gradSeq.value++}`;
      const tag = paint.type === 'GRADIENT_RADIAL' ? 'radialGradient' : 'linearGradient';
      const stopEls = stops
        .slice(0, 6)
        .map((s) => {
          const stopColor = colorToRgba(s.color, paintOpacity) || 'rgba(255,255,255,0)';
          const off = Math.max(0, Math.min(100, Math.round((Number(s.position) || 0) * 100)));
          return `<stop offset="${off}%" stop-color="${stopColor}"/>`;
        })
        .join('');
      defs.push(`<${tag} id="${gid}" x1="0%" y1="0%" x2="100%" y2="100%">${stopEls}</${tag}>`);
      return { fill: `url(#${gid})`, isImage: false };
    }

    if (paint.type === 'IMAGE') {
      return { fill: 'rgba(148,163,184,0.2)', isImage: true };
    }
  }
  return { fill: null, isImage: false };
}

function resolveCornerRadius(raw, w, h) {
  let r = 0;
  if (typeof raw.cornerRadius === 'number' && raw.cornerRadius > 0) {
    r = raw.cornerRadius;
  } else if (raw.rectangleCornerRadiiIndependent) {
    r = Math.max(
      Number(raw.rectangleTopLeftCornerRadius) || 0,
      Number(raw.rectangleTopRightCornerRadius) || 0,
      Number(raw.rectangleBottomRightCornerRadius) || 0,
      Number(raw.rectangleBottomLeftCornerRadius) || 0
    );
  }
  return Math.max(0, Math.min(r, Math.min(w, h) / 2));
}

function renderFrameThumbnailDataUrl(rootEntry, mergedById, childrenMap) {
  const rootRaw = rootEntry.raw;
  const w = Math.max(1, Math.round(Number(rootRaw.size?.x ?? rootRaw.absoluteBoundingBox?.width ?? 0) || 0));
  const h = Math.max(1, Math.round(Number(rootRaw.size?.y ?? rootRaw.absoluteBoundingBox?.height ?? 0) || 0));
  if (!w || !h) return null;

  const defs = [];
  const gradSeq = { value: 0 };
  const state = { count: 0 };
  const visited = new Set([rootEntry.id]);

  const rootPaint = resolvePaintStyle(rootRaw.fillPaints || rootRaw.fills, defs, gradSeq);
  const rootStroke = resolvePaintStyle(rootRaw.strokePaints || rootRaw.strokes, defs, gradSeq);
  const rootRx = resolveCornerRadius(rootRaw, w, h);
  const rootBg = rootPaint.fill || '#141923';
  const rootStrokeAttr = rootStroke.fill
    ? ` stroke="${rootStroke.fill}" stroke-width="${Math.max(1, Number(rootRaw.strokeWeight) || 1)}"`
    : '';

  const wrapLines = (text, maxWidth, fontSize) => {
    const charW = Math.max(4, fontSize * 0.54);
    const maxChars = Math.max(4, Math.floor(Math.max(maxWidth, fontSize * 3) / charW));
    const lines = [];
    for (const rawLine of text.split(/\r?\n/)) {
      const words = rawLine.split(/\s+/).filter(Boolean);
      if (!words.length) continue;
      let current = '';
      for (const word of words) {
        const candidate = current ? `${current} ${word}` : word;
        if (candidate.length <= maxChars) {
          current = candidate;
        } else {
          if (current) lines.push(current);
          current = word.slice(0, maxChars);
        }
        if (lines.length >= 12) break;
      }
      if (current && lines.length < 12) lines.push(current);
      if (lines.length >= 12) break;
    }
    return lines;
  };

  const renderChildren = (parentId, parentRaw, depth, activeOverrides = new Map()) => {
    if (depth > MAX_PREVIEW_DEPTH || state.count >= MAX_PREVIEW_SHAPES) return '';
    const { entries, overrides: nextOverrides } = resolveChildEntries(
      parentId,
      parentRaw,
      childrenMap,
      mergedById,
      activeOverrides,
    );
    let out = '';

    for (const childEntry of entries) {
      if (state.count >= MAX_PREVIEW_SHAPES) break;
      const baseRaw = childEntry.raw;
      const override = nextOverrides.get(childEntry.id);
      const raw = override ? { ...baseRaw, ...override } : baseRaw;
      if (!raw || raw.visible === false || visited.has(childEntry.id)) continue;

      const opacity = raw.opacity === undefined ? 1 : Number(raw.opacity);
      if (opacity <= 0.01) continue;

      const cw = Number(raw.size?.x ?? raw.absoluteBoundingBox?.width ?? 0) || 0;
      const ch = Number(raw.size?.y ?? raw.absoluteBoundingBox?.height ?? 0) || 0;
      const m00 = raw.transform?.m00 ?? 1;
      const m01 = raw.transform?.m01 ?? 0;
      const m10 = raw.transform?.m10 ?? 0;
      const m11 = raw.transform?.m11 ?? 1;
      const cx = Number(raw.transform?.m02 ?? 0) || 0;
      const cy = Number(raw.transform?.m12 ?? 0) || 0;
      const type = normalizeNodeType(raw.type);

      if (cw <= 0.5 && ch <= 0.5 && type !== 'LINE' && type !== 'GROUP') continue;

      state.count += 1;
      visited.add(childEntry.id);

      const paintInfo = resolvePaintStyle(raw.fillPaints || raw.fills, defs, gradSeq);
      const strokeInfo = resolvePaintStyle(raw.strokePaints || raw.strokes, defs, gradSeq);
      const strokeWidth = strokeInfo.fill ? Math.max(0.75, Number(raw.strokeWeight) || 1) : 0;
      const opacityAttr = opacity < 0.99 ? ` opacity="${Number(opacity.toFixed(2))}"` : '';

      let shapeSvg = '';
      if (type === 'ELLIPSE') {
        const fillAttr = paintInfo.fill || 'none';
        const strokeAttr = strokeInfo.fill ? ` stroke="${strokeInfo.fill}" stroke-width="${strokeWidth}"` : '';
        shapeSvg = `<ellipse cx="${(cw / 2).toFixed(1)}" cy="${(ch / 2).toFixed(1)}" rx="${(cw / 2).toFixed(1)}" ry="${(ch / 2).toFixed(1)}" fill="${fillAttr}"${strokeAttr}/>`;
      } else if (type === 'LINE') {
        const lineStroke = strokeInfo.fill || paintInfo.fill || 'rgba(148,163,184,0.35)';
        shapeSvg = `<line x1="0" y1="0" x2="${cw.toFixed(1)}" y2="${ch.toFixed(1)}" stroke="${lineStroke}" stroke-width="${Math.max(1, strokeWidth)}"/>`;
      } else if (type === 'TEXT') {
        const text = String(raw.textData?.characters ?? raw.characters ?? '').trim();
        if (text) {
          const textFill = paintInfo.fill || '#e2e8f0';
          const fontSize = Math.max(8, Number(raw.fontSize) || 14);
          const fontWeight = inferFontWeight(raw) || 400;
          const lineH = resolveLineHeightPx(raw, fontSize) || fontSize * 1.25;
          const align = raw.textAlignHorizontal === 'CENTER' ? 'middle' : raw.textAlignHorizontal === 'RIGHT' ? 'end' : 'start';
          const tx = align === 'middle' ? cw / 2 : align === 'end' ? cw : 0;
          const lines = wrapLines(text, cw, fontSize);
          const tspans = lines
            .map((line, i) => `<tspan x="${tx.toFixed(1)}" dy="${i === 0 ? (fontSize * 0.88).toFixed(1) : lineH.toFixed(1)}">${escapeXml(line)}</tspan>`)
            .join('');
          shapeSvg = `<text y="0" fill="${textFill}" font-family="Inter,system-ui,-apple-system,sans-serif" font-size="${fontSize.toFixed(1)}" font-weight="${fontWeight}" text-anchor="${align}">${tspans}</text>`;
        }
      } else if (type === 'VECTOR' || type === 'STAR' || type === 'REGULAR_POLYGON' || type === 'BOOLEAN_OPERATION') {
        const iconStroke = strokeInfo.fill || paintInfo.fill;
        if (iconStroke && cw <= 64 && ch <= 64) {
          const r = Math.min(cw, ch) * 0.35;
          shapeSvg = `<circle cx="${(cw / 2).toFixed(1)}" cy="${(ch / 2).toFixed(1)}" r="${r.toFixed(1)}" fill="${paintInfo.fill || 'none'}"${strokeInfo.fill ? ` stroke="${strokeInfo.fill}" stroke-width="${strokeWidth}"` : ''}/>`;
        } else if (paintInfo.fill || strokeInfo.fill) {
          const rx = resolveCornerRadius(raw, cw, ch);
          shapeSvg = `<rect width="${cw.toFixed(1)}" height="${ch.toFixed(1)}"${rx > 0 ? ` rx="${rx.toFixed(1)}"` : ''} fill="${paintInfo.fill || 'none'}"${strokeInfo.fill ? ` stroke="${strokeInfo.fill}" stroke-width="${strokeWidth}"` : ''}/>`;
        }
      } else if (type !== 'GROUP') {
        const rx = resolveCornerRadius(raw, cw, ch);
        const fillAttr = paintInfo.fill || 'none';
        const strokeAttr = strokeInfo.fill ? ` stroke="${strokeInfo.fill}" stroke-width="${strokeWidth}"` : '';
        if (fillAttr !== 'none' || strokeAttr) {
          const rxAttr = rx > 0 ? ` rx="${rx.toFixed(1)}"` : '';
          shapeSvg = `<rect width="${cw.toFixed(1)}" height="${ch.toFixed(1)}"${rxAttr} fill="${fillAttr}"${strokeAttr}/>`;
        }
      }

      const nested = renderChildren(childEntry.id, raw, depth + 1, nextOverrides);
      visited.delete(childEntry.id);

      if (shapeSvg || nested) {
        const hasAffine = Math.abs(m00 - 1) > 0.001 || Math.abs(m01) > 0.001 || Math.abs(m10) > 0.001 || Math.abs(m11 - 1) > 0.001;
        const transformAttr = hasAffine
          ? `matrix(${m00.toFixed(4)} ${m10.toFixed(4)} ${m01.toFixed(4)} ${m11.toFixed(4)} ${cx.toFixed(1)} ${cy.toFixed(1)})`
          : `translate(${cx.toFixed(1)} ${cy.toFixed(1)})`;
        if (raw.clipsContent && cw > 0 && ch > 0 && !hasAffine) {
          out += `<svg x="${cx.toFixed(1)}" y="${cy.toFixed(1)}" width="${cw.toFixed(1)}" height="${ch.toFixed(1)}" overflow="hidden"${opacityAttr}>${shapeSvg}${nested}</svg>`;
        } else {
          out += `<g transform="${transformAttr}"${opacityAttr}>${shapeSvg}${nested}</g>`;
        }
      }
    }
    return out;
  };

  const innerSvg = renderChildren(rootEntry.id, rootRaw, 1);
  if (!innerSvg && !rootPaint.fill && !rootStroke.fill) return null;

  const defsBlock = defs.length ? `<defs>${defs.join('')}</defs>` : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet">${defsBlock}<rect width="${w}" height="${h}"${rootRx > 0 ? ` rx="${rootRx.toFixed(1)}"` : ''} fill="${rootBg}"${rootStrokeAttr}/>${innerSvg}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function buildSceneFromMergedMap(mergedById, { fileKey, fileName = null, nodeId = null } = {}) {
  const { childrenMap, docNode } = indexMergedNodes(mergedById);
  const pages = [];
  let previewCount = 0;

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
    let thumbnailUrl = null;
    if (!nodeId && previewCount < MAX_PREVIEW_FRAMES) {
      previewCount += 1;
      try {
        thumbnailUrl = renderFrameThumbnailDataUrl(entry, mergedById, childrenMap);
      } catch {
        thumbnailUrl = null;
      }
    }
    return {
      id: entry.id,
      name: sectionName ? `${sectionName} / ${name}` : name,
      type,
      width: Math.round(Number(entry.raw.size?.x ?? entry.raw.absoluteBoundingBox?.width ?? 0) || 0),
      height: Math.round(Number(entry.raw.size?.y ?? entry.raw.absoluteBoundingBox?.height ?? 0) || 0),
      thumbnailUrl,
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

function summarizeHead(rawFrames) {
  return (rawFrames || []).slice(0, 4).map((frame) => {
    const bytes = toUint8Array(frame);
    if (!bytes) return 'empty';
    const hex = Array.from(bytes.subarray(0, 8)).map((b) => b.toString(16).padStart(2, '0')).join('');
    return `${bytes.length}B:${hex}`;
  }).join(', ');
}

export async function decodeSceneFrames(rawFrames, { fileKey = null, fileName = null, nodeId = null } = {}) {
  const candidates = [];
  for (const frame of rawFrames || []) {
    const bytes = toUint8Array(frame);
    if (!bytes || !bytes.length) continue;
    candidates.push(...await extractCandidatePayloads(bytes));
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
    const err = new Error(`No Figma schema packet found (${candidates.length} chunks; heads: ${summarizeHead(rawFrames)}). Reload the Figma design tab and try again.`);
    err.code = 'NO_SCHEMA_PACKET';
    throw err;
  }

  const mergedById = new Map();
  let totalNodeChanges = 0;
  for (let i = 0; i < candidates.length; i += 1) {
    if (i === schemaCandidateIndex) continue;
    const msg = tryDecodeMessage(schemaInfo.compiled, candidates[i]);
    candidates[i] = null;
    if (msg && Array.isArray(msg.nodeChanges) && msg.nodeChanges.length) {
      totalNodeChanges += msg.nodeChanges.length;
      mergeNodeChangesInto(mergedById, msg.nodeChanges);
    }
  }

  if (!totalNodeChanges) {
    const err = new Error(`Schema decoded, but captured packets contained no scene nodes yet (${candidates.length} chunks). Wait 2 seconds after Figma loads and click Reload.`);
    err.code = 'NO_SCENE_NODES';
    throw err;
  }

  return buildSceneFromMergedMap(mergedById, { fileKey, fileName, nodeId });
}
