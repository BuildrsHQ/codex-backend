/**
 * Runs in Figma's MAIN world at document_start so it passively sees the binary
 * Kiwi / Zstd frames that Figma's own editor receives from WebSocket
 * (wss://www.figma.com/api/multiplayer/<fileKey>) as well as binary checkpoint
 * downloads over fetch().
 *
 * Nothing is modified, delayed, or blocked — Figma works identically, and the
 * helper background service worker can read the captured bytes when opening
 * pages/frames in Buildrs without any PAT or OAuth scope.
 */
(function buildrsFigmaWsCapture() {
  if (window.__buildrsWsCaptureInstalled) return;
  window.__buildrsWsCaptureInstalled = true;

  const MAX_FRAMES_PER_FILE = 250;
  const MAX_BYTES_PER_FILE = 48 * 1024 * 1024;
  const NativeWebSocket = window.WebSocket;
  const nativeFetch = typeof window.fetch === 'function' ? window.fetch.bind(window) : null;

  const store = {
    byFile: Object.create(null),
  };
  window.__buildrsFigmaWs = store;

  function extractFileKey(rawUrl) {
    const match = String(rawUrl || '').match(/\/(?:api\/multiplayer|file|design|board|proto|slides)\/([A-Za-z0-9_-]{10,})/i);
    return match ? match[1] : null;
  }

  function currentPageFileKey() {
    return extractFileKey(window.location.pathname);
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
    if (!entry || !bufferOrView) return;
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

  function looksLikeFigmaBinary(bytes) {
    if (!bytes || bytes.byteLength < 12) return false;
    const limit = Math.min(32, bytes.byteLength - 8);
    for (let i = 0; i <= limit; i += 1) {
      // 'fig-kiwi' or 'fig-wire'
      if (bytes[i] === 0x66 && bytes[i + 1] === 0x69 && bytes[i + 2] === 0x67 && bytes[i + 3] === 0x2d) {
        return true;
      }
      // Zstd magic 28 B5 2F FD
      if (bytes[i] === 0x28 && bytes[i + 1] === 0xb5 && bytes[i + 2] === 0x2f && bytes[i + 3] === 0xfd) {
        return true;
      }
      // Gzip 1F 8B or Zlib 78 9C / 78 DA
      if ((bytes[i] === 0x1f && bytes[i + 1] === 0x8b) || (bytes[i] === 0x78 && (bytes[i + 1] === 0x9c || bytes[i + 1] === 0xda))) {
        return true;
      }
    }
    return false;
  }

  if (typeof NativeWebSocket === 'function') {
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
  }

  if (nativeFetch) {
    window.fetch = function buildrsCapturedFetch(input, init) {
      const promise = nativeFetch(input, init);
      try {
        const reqUrl = typeof input === 'string' ? input : (input && input.url) || '';
        const maybeBinaryUrl = /checkpoint|multiplayer|fig|kiwi|canvas|snapshot|s3\.amazonaws|cloudfront|figma\.com\/api\/files/i.test(reqUrl);
        if (maybeBinaryUrl) {
          promise.then((res) => {
            if (!res || !res.ok || typeof res.clone !== 'function') return;
            const ct = (res.headers && res.headers.get('content-type')) || '';
            if (/json|text|html|javascript|css|image\//i.test(ct)) return;
            const fileKey = extractFileKey(reqUrl) || currentPageFileKey();
            if (!fileKey) return;
            res.clone().arrayBuffer().then((buf) => {
              const bytes = new Uint8Array(buf);
              if (bytes.byteLength >= 256 && looksLikeFigmaBinary(bytes)) {
                pushBytes(ensureEntry(fileKey, reqUrl), bytes);
              }
            }).catch(() => {});
          }).catch(() => {});
        }
      } catch (_) { /* never interfere with Figma fetch */ }
      return promise;
    };
  }
})();
