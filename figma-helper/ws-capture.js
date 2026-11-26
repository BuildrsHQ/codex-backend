/**
 * Runs in Figma's MAIN world at document_start so it passively sees the binary
 * Kiwi / Zstd frames that Figma's own editor WebSocket receives from
 * wss://www.figma.com/api/multiplayer/<fileKey>.
 *
 * Nothing is modified, delayed, or blocked — Figma works identically, and the
 * helper background service worker can read the captured bytes when opening
 * pages/frames in Buildrs without any PAT or OAuth scope.
 */
(function buildrsFigmaWsCapture() {
  if (window.__buildrsWsCaptureInstalled) return;
  window.__buildrsWsCaptureInstalled = true;

  const MAX_FRAMES_PER_FILE = 120;
  const MAX_BYTES_PER_FILE = 12 * 1024 * 1024;
  const NativeWebSocket = window.WebSocket;
  if (typeof NativeWebSocket !== 'function') return;

  const store = {
    byFile: Object.create(null),
  };
  window.__buildrsFigmaWs = store;

  function extractFileKey(rawUrl) {
    const match = String(rawUrl || '').match(/\/api\/multiplayer\/([A-Za-z0-9_-]+)/i);
    return match ? match[1] : null;
  }

  function ensureEntry(fileKey, url) {
    let entry = store.byFile[fileKey];
    if (!entry) {
      entry = {
        fileKey,
        url: String(url || ''),
        frames: [],
        totalBytes: 0,
        startedAt: Date.now(),
        lastBinaryAt: 0,
      };
      store.byFile[fileKey] = entry;
    }
    return entry;
  }

  function pushBytes(entry, bufferOrView) {
    if (!bufferOrView) return;
    let bytes;
    if (bufferOrView instanceof ArrayBuffer) {
      bytes = new Uint8Array(bufferOrView.slice(0));
    } else if (ArrayBuffer.isView(bufferOrView)) {
      bytes = new Uint8Array(bufferOrView.buffer.slice(bufferOrView.byteOffset, bufferOrView.byteOffset + bufferOrView.byteLength));
    } else {
      return;
    }

    if (!bytes.byteLength) return;
    // Always keep the opening burst of packets (schema + checkpoint); after the
    // first 40 packets skip tiny keepalive/cursor pings (< 32 bytes).
    if (entry.frames.length >= 40 && bytes.byteLength < 32) return;
    if (entry.frames.length >= MAX_FRAMES_PER_FILE) return;
    if (entry.totalBytes + bytes.byteLength > MAX_BYTES_PER_FILE) return;

    entry.frames.push(bytes);
    entry.totalBytes += bytes.byteLength;
    entry.lastBinaryAt = Date.now();
  }

  class BuildrsCapturedWebSocket extends NativeWebSocket {
    constructor(url, protocols) {
      if (protocols !== undefined) {
        super(url, protocols);
      } else {
        super(url);
      }
      const fileKey = extractFileKey(url);
      if (fileKey) {
        const entry = ensureEntry(fileKey, url);
        this.addEventListener('message', (event) => {
          const payload = event && event.data;
          if (!payload) return;
          if (payload instanceof ArrayBuffer || ArrayBuffer.isView(payload)) {
            pushBytes(entry, payload);
          } else if (typeof Blob !== 'undefined' && payload instanceof Blob) {
            payload.arrayBuffer().then((buf) => pushBytes(entry, buf)).catch(() => {});
          }
        });
      }
    }
  }

  try {
    Object.defineProperty(BuildrsCapturedWebSocket, 'name', { value: 'WebSocket' });
    window.WebSocket = BuildrsCapturedWebSocket;
  } catch (_) {
    window.WebSocket = BuildrsCapturedWebSocket;
  }
})();
