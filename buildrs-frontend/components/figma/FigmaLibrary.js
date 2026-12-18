import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Chrome,
  Download,
  ExternalLink,
  Figma as FigmaIcon,
  Layers,
  Loader2,
  RefreshCw,
  Search,
} from 'lucide-react';

const FIGMA_FILE_URL_RE = /^https?:\/\/(?:www\.)?figma\.com\/(?:file|design|board|proto|slides)\/([A-Za-z0-9]+)/i;
const FIGMA_FILE_KEY_RE = /^[A-Za-z0-9]{10,}$/;
const CHROME_STORE_SEARCH_URL = 'https://chromewebstore.google.com/search/Buildrs%20Figma%20Helper';

function parseFileKey(input) {
  const raw = String(input || '').trim();
  if (!raw) return null;
  const match = raw.match(FIGMA_FILE_URL_RE);
  if (match) return match[1];
  if (/figma\.com/i.test(raw)) return null;
  return FIGMA_FILE_KEY_RE.test(raw) ? raw : null;
}

function formatEditedDate(value) {
  if (!value) return 'Recently edited';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Recently edited';
  return `Edited ${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`;
}

function FileCard({ file, onOpen }) {
  const shortKey = String(file.key || '').slice(0, 6).toUpperCase();

  return (
    <article className="flib-card">
      <button
        type="button"
        className="flib-card-main"
        onClick={() => onOpen(file.key)}
        title={`Browse frames for ${file.name || file.key}`}
      >
        <div className="flib-card-canvas">
          <div className="flib-card-badges">
            <span className="flib-key-chip">{shortKey || 'FIGMA'}</span>
            <span className="flib-hover-pill">
              Open canvas <ArrowRight className="w-3 h-3" />
            </span>
          </div>

          <div className="flib-card-frame">
            {file.thumbnail_url ? (
              <img src={file.thumbnail_url} alt={file.name || 'Figma design preview'} loading="lazy" />
            ) : (
              <div className="flib-artboard-fallback" aria-hidden="true">
                <span className="flib-handle tl" />
                <span className="flib-handle tr" />
                <span className="flib-handle bl" />
                <span className="flib-handle br" />
                <div className="flib-artboard-bar" />
                <div className="flib-artboard-blocks">
                  <span />
                  <span />
                </div>
                <FigmaIcon className="flib-artboard-icon" />
              </div>
            )}
          </div>
        </div>

        <div className="flib-card-body">
          <span className="flib-card-name">{file.name || 'Untitled file'}</span>
          <div className="flib-card-meta-row">
            <span className="flib-card-meta">{formatEditedDate(file.last_modified)}</span>
            <span className="flib-card-source">
              <Layers className="w-3 h-3" />
              Frames
            </span>
          </div>
        </div>
      </button>

      <div className="flib-card-footer">
        <button type="button" className="flib-card-action" onClick={() => onOpen(file.key)}>
          <span>Browse frames</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
        <a
          href={`https://www.figma.com/design/${encodeURIComponent(file.key)}`}
          target="_blank"
          rel="noreferrer"
          className="flib-card-ext"
          title="Open in Figma"
          aria-label={`Open ${file.name || file.key} in Figma`}
        >
          <ExternalLink className="w-3.5 h-3.5" />
        </a>
      </div>
    </article>
  );
}

export default function FigmaLibrary({
  files = [],
  loading = false,
  account = '',
  hasPat = false,
  helperReady = false,
  onRefresh,
  onOpenFile,
}) {
  const [query, setQuery] = useState('');
  const [fileKeyInput, setFileKeyInput] = useState('');
  const q = query.trim().toLowerCase();

  const visible = useMemo(
    () => files.filter((f) => !q || (f.name || '').toLowerCase().includes(q)),
    [files, q],
  );

  // Enforce Buildrs Figma Helper extension before exposing design cards or frame browsing
  if (!helperReady) {
    return (
      <section className="flib">
        <div className="flib-topbar">
          <div className="flib-topbar-left">
            <span className="flib-status-dot is-waiting" />
            <span className="flib-account">{account || 'Figma connected'}</span>
            <span className="flib-helper-chip is-missing">Helper extension required</span>
          </div>
          <div className="flib-topbar-right">
            <button
              type="button"
              className="flib-refresh"
              onClick={onRefresh}
              disabled={loading}
            >
              {loading ? <Loader2 className="figma-spin" /> : <RefreshCw />}
              Check extension
            </button>
          </div>
        </div>

        <div className="flib-gate">
          <div className="flib-gate-head">
            <div className="flib-gate-icon">
              <Chrome className="w-6 h-6" />
            </div>
            <div>
              <span className="flib-gate-eyebrow">Extension Required</span>
              <h2>Install Buildrs Figma Helper to view your designs</h2>
              <p>
                Buildrs reads your recent Figma files, frame thumbnails, and live design tokens securely
                through your signed-in <code>figma.com</code> session using the{' '}
                <strong>Buildrs Figma Helper</strong> Chrome extension.
              </p>
            </div>
          </div>

          <div className="flib-gate-steps">
            <div className="flib-gate-step">
              <span className="flib-gate-num">01</span>
              <div>
                <strong>Install the extension</strong>
                <p>Get <strong>Buildrs Figma Helper</strong> from Chrome extensions or download the package.</p>
              </div>
            </div>
            <div className="flib-gate-step">
              <span className="flib-gate-num">02</span>
              <div>
                <strong>Open Figma in Chrome</strong>
                <p>Keep a signed-in <code>figma.com</code> tab open in this browser window.</p>
              </div>
            </div>
            <div className="flib-gate-step">
              <span className="flib-gate-num">03</span>
              <div>
                <strong>Sync your design library</strong>
                <p>Click <strong>Check &amp; Sync Designs</strong> below to unlock your files.</p>
              </div>
            </div>
          </div>

          <div className="flib-gate-actions">
            <a
              href={CHROME_STORE_SEARCH_URL}
              target="_blank"
              rel="noreferrer"
              className="flib-gate-primary"
            >
              <Chrome className="w-4 h-4" />
              Find &ldquo;Buildrs Figma Helper&rdquo; on Chrome
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
            <a
              href="/downloads/buildrs-figma-helper.zip"
              download
              className="flib-gate-secondary"
            >
              <Download className="w-4 h-4" />
              Download .zip (v1.5.1)
            </a>
            <button
              type="button"
              className="flib-gate-recheck"
              onClick={onRefresh}
              disabled={loading}
            >
              {loading ? <Loader2 className="w-4 h-4 figma-spin" /> : <RefreshCw className="w-4 h-4" />}
              {loading ? 'Checking…' : 'Check & Sync Designs'}
            </button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="flib">
      <div className="flib-topbar">
        <div className="flib-topbar-left">
          <span className="flib-status-dot" />
          <span className="flib-account">{account || 'Figma connected'}</span>
          <span className="flib-helper-chip is-ready">Helper active</span>
        </div>

        <div className="flib-topbar-right">
          {files.length > 0 && (
            <label className="flib-search">
              <Search />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search designs…"
                aria-label="Search Figma files"
              />
            </label>
          )}
          <button
            type="button"
            className="flib-refresh"
            onClick={onRefresh}
            disabled={loading}
            aria-label="Sync from Figma"
          >
            {loading ? <Loader2 className="figma-spin" /> : <RefreshCw />}
            Sync from Figma
          </button>
        </div>
      </div>

      <div className="flib-heading">
        <div>
          <h2>Your Figma designs</h2>
          <p>Select a file to inspect its frames, extract tokens, or hand directly to an AI task.</p>
        </div>
        {files.length > 0 && (
          <span className="flib-count-pill">
            {visible.length} {visible.length === 1 ? 'file' : 'files'}
          </span>
        )}
      </div>

      {loading && files.length === 0 ? (
        <div className="flib-loading-wrap" aria-busy="true" aria-label="Loading Figma designs">
          <div className="flib-loading-bar">
            <Loader2 className="figma-spin" />
            <span>Syncing your recent designs from Buildrs Figma Helper…</span>
          </div>
          <div className="flib-grid">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div className="flib-card flib-skeleton-card" key={idx}>
                <div className="flib-card-canvas">
                  <div className="flib-card-badges">
                    <span className="flib-skel-line w-14 h-4" />
                  </div>
                  <div className="flib-card-frame flib-skel-shimmer" />
                </div>
                <div className="flib-card-body">
                  <span className="flib-skel-line w-3/4 h-4" />
                  <span className="flib-skel-line w-1/2 h-3 mt-1" />
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : files.length > 0 ? (
        visible.length > 0 ? (
          <div className="flib-grid">
            {visible.map((file) => (
              <FileCard key={file.key} file={file} onOpen={onOpenFile} />
            ))}
          </div>
        ) : (
          <p className="flib-no-results">No designs match &ldquo;{query}&rdquo;.</p>
        )
      ) : (
        <div className="flib-empty">
          <div className="flib-install-icon">
            <FigmaIcon />
          </div>
          <div className="flib-empty-body">
            <strong>No designs synced yet</strong>
            <p>
              Open <code>figma.com</code> in this browser and sign in, then click <b>Sync from Figma</b>.
              Your recent designs will appear here as cards.
            </p>
            <button type="button" onClick={onRefresh} className="flib-refresh-link">
              <RefreshCw className="w-4 h-4" /> Sync now
            </button>

            <div className="flib-paste-row">
              <input
                type="text"
                placeholder="https://www.figma.com/design/FILE_KEY/… or just FILE_KEY"
                value={fileKeyInput}
                onChange={(e) => setFileKeyInput(e.target.value)}
                className="flib-paste-input"
              />
              <button
                type="button"
                className="flib-paste-btn"
                onClick={() => {
                  const key = parseFileKey(fileKeyInput);
                  if (key) {
                    onOpenFile(key);
                  }
                }}
                disabled={!fileKeyInput.trim()}
              >
                Open
              </button>
            </div>
            <p className="flib-paste-hint">
              Have a link instead? Paste the file key after <code>/design/</code> in a Figma URL.
              {hasPat ? ' Your saved Figma token is used as a fallback.' : ''}
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
