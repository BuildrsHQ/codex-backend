import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Code2,
  ExternalLink,
  ListPlus,
  Loader2,
  Maximize2,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { figmaApi } from '../../lib/api';
import { figmaHelper } from '../../lib/figmaHelper';

export function figmaFrameUrl(fileKey, nodeId) {
  const base = `https://www.figma.com/design/${encodeURIComponent(fileKey)}`;
  return nodeId ? `${base}?node-id=${encodeURIComponent(String(nodeId).replace(':', '-'))}` : base;
}

export default function FigmaFrameBrowser({
  fileKey,
  highlightNodeId,
  preparingTask = false,
  onBack,
  onConvert,
  onCreateTask,
}) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [pageId, setPageId] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [source, setSource] = useState('');
  const [frameQuery, setFrameQuery] = useState('');
  const [inspectFrame, setInspectFrame] = useState(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setInspectFrame(null);

    const applyResult = (result, loadedFrom) => {
      if (!active) return;
      setData(result);
      setSource(loadedFrom);
      const pageWithTarget = result.pages.find((page) => page.frames.some((frame) => frame.id === highlightNodeId))
        || result.pages.find((page) => page.frames.length)
        || result.pages[0];
      setPageId(pageWithTarget?.id || null);
    };

    const load = async () => {
      let helperError = null;
      const helperReady = await figmaHelper.available({ force: true });
      if (helperReady) {
        try {
          applyResult(await figmaHelper.getFile(fileKey), 'helper');
          return;
        } catch (err) {
          helperError = err;
        }
      }

      try {
        const result = await figmaApi.getFrames(fileKey, { noOAuth: true });
        if (!result.success) throw new Error(result.message || 'Could not load this file');
        applyResult(result, result.source || 'api');
      } catch (backendError) {
        if (!active) return;
        if (helperError) {
          setError(helperError.message || 'Could not read that file from your Figma tab.');
        } else {
          setError(
            backendError.message
              || 'Could not load frames. Make sure the Buildrs Figma Helper extension is installed and a signed-in figma.com tab is open.',
          );
        }
      }
    };

    load().finally(() => { if (active) setLoading(false); });

    return () => { active = false; };
  }, [fileKey, highlightNodeId, reloadKey]);

  const page = data?.pages.find((candidate) => candidate.id === pageId) || null;
  const frames = useMemo(() => {
    const list = page ? page.frames : [];
    const q = frameQuery.trim().toLowerCase();
    return q ? list.filter((f) => (f.name || '').toLowerCase().includes(q)) : list;
  }, [page, frameQuery]);

  return (
    <div className="figma-browser">
      <div className="figma-browser-head">
        <button type="button" className="figma-icon-button" onClick={onBack} aria-label="Back to files">
          <ArrowLeft />
        </button>
        <div className="figma-browser-title">
          <p className="figma-eyebrow">
            {source === 'helper' ? 'Design file · synced via Buildrs Figma Helper' : 'Design file'}
          </p>
          <h2>{data?.file?.name || 'Loading design file…'}</h2>
        </div>
        <a className="figma-refresh" href={figmaFrameUrl(fileKey)} target="_blank" rel="noreferrer">
          <ExternalLink /><span>Open in Figma</span>
        </a>
        <button
          type="button"
          className="figma-refresh"
          onClick={() => setReloadKey((key) => key + 1)}
          disabled={loading}
          aria-label="Reload frames"
        >
          {loading ? <Loader2 className="figma-spin" /> : <RefreshCw />}
          <span>Reload</span>
        </button>
      </div>

      {error ? (
        <div className="figma-frame-error" role="alert">
          <p>{error}</p>
          <div className="figma-frame-error-actions">
            {error.toLowerCase().includes('personal access token') && (
              <Link href="/integrations" className="figma-frame-error-link">
                Add Figma Personal Access Token in Integrations →
              </Link>
            )}
            <a href={figmaFrameUrl(fileKey)} target="_blank" rel="noreferrer" className="figma-frame-error-link">
              Open design in Figma ↗
            </a>
          </div>
        </div>
      ) : null}

      {loading && !data ? (
        <div className="flib-loading-wrap mt-5" aria-busy="true" aria-label="Loading pages and frames">
          <div className="flib-loading-bar">
            <Loader2 className="figma-spin" />
            <span>Decoding pages and frame thumbnails via Buildrs Figma Helper…</span>
          </div>
          <div className="figma-skel-tabs">
            <span className="flib-skel-line w-24 h-7 rounded-md" />
            <span className="flib-skel-line w-28 h-7 rounded-md" />
            <span className="flib-skel-line w-20 h-7 rounded-md" />
          </div>
          <div className="figma-frame-grid">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div key={idx} className="figma-frame-card flib-skeleton-card">
                <div className="figma-frame-thumb flib-skel-shimmer" />
                <div className="figma-frame-body">
                  <span className="flib-skel-line w-3/4 h-4" />
                  <span className="flib-skel-line w-1/2 h-3 mt-1.5" />
                </div>
                <div className="figma-frame-actions">
                  <span className="flib-skel-line w-24 h-7 rounded-md" />
                  <span className="flib-skel-line w-20 h-7 rounded-md" />
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : data ? (
        <>
          <div className="figma-browser-toolbar">
            <div className="figma-page-tabs" role="tablist" aria-label="Pages">
              {data.pages.map((candidate) => (
                <button
                  key={candidate.id}
                  type="button"
                  role="tab"
                  aria-selected={candidate.id === pageId}
                  className={candidate.id === pageId ? 'is-active' : ''}
                  onClick={() => setPageId(candidate.id)}
                >
                  {candidate.name}
                  <span>{candidate.frames.length}</span>
                </button>
              ))}
            </div>

            {page?.frames?.length > 0 && (
              <label className="flib-search figma-frame-search">
                <Search />
                <input
                  value={frameQuery}
                  onChange={(e) => setFrameQuery(e.target.value)}
                  placeholder="Filter frames…"
                  aria-label="Filter frames on this page"
                />
              </label>
            )}
          </div>

          {frames.length ? (
            <div className="figma-frame-grid">
              {frames.map((frame) => (
                <article
                  key={frame.id}
                  className={`figma-frame-card ${frame.id === highlightNodeId ? 'is-highlighted' : ''}`}
                >
                  <button
                    type="button"
                    className="figma-frame-thumb"
                    onClick={() => setInspectFrame(frame)}
                    title={`Inspect ${frame.name}`}
                  >
                    <div className="figma-frame-chip-row">
                      <span className="flib-key-chip">
                        {frame.width && frame.height ? `${frame.width} × ${frame.height}` : frame.type}
                      </span>
                      <span className="figma-zoom-badge">
                        <Maximize2 className="w-3 h-3" />
                      </span>
                    </div>
                    {frame.thumbnailUrl ? (
                      // Figma CDN / local helper SVG renders; next/image can't cache dynamic signed URLs.
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={frame.thumbnailUrl} alt={frame.name} loading="lazy" />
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
                      </div>
                    )}
                  </button>

                  <div className="figma-frame-body">
                    <strong title={frame.name}>{frame.name}</strong>
                    <small>
                      {frame.type.toLowerCase()}
                      {frame.width && frame.height ? ` · ${frame.width}×${frame.height}` : ''}
                      {' · '}
                      <code>{frame.id}</code>
                    </small>
                  </div>

                  <div className="figma-frame-actions">
                    <button type="button" className="figma-btn-primary" onClick={() => onConvert(frame, data.file)}>
                      <Code2 /><span>Convert to code</span>
                    </button>
                    <button
                      type="button"
                      className="figma-btn-secondary"
                      onClick={() => onCreateTask(frame, data.file)}
                      disabled={preparingTask}
                    >
                      {preparingTask ? <Loader2 className="figma-spin" /> : <ListPlus />}
                      <span>{preparingTask ? 'Preparing…' : 'Create task'}</span>
                    </button>
                    <a
                      href={figmaFrameUrl(fileKey, frame.id)}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`Open ${frame.name} in Figma`}
                      title="Open frame in Figma"
                    >
                      <ExternalLink />
                    </a>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="figma-files-empty">
              <p>{frameQuery.trim() ? `No frames match “${frameQuery.trim()}”.` : 'No frames on this page.'}</p>
              <span>
                {frameQuery.trim()
                  ? 'Clear the filter to see all frames on this page.'
                  : 'Frames, components and sections at the top level of a page show up here.'}
              </span>
            </div>
          )}
        </>
      ) : null}

      {inspectFrame && (
        <div
          className="figma-overlay"
          role="dialog"
          aria-modal="true"
          aria-label={`Inspect frame ${inspectFrame.name}`}
          onClick={() => setInspectFrame(null)}
        >
          <div className="figma-inspect-modal" onClick={(e) => e.stopPropagation()}>
            <header className="figma-inspect-head">
              <div>
                <span className="flib-gate-eyebrow">
                  {inspectFrame.type}
                  {inspectFrame.width && inspectFrame.height ? ` · ${inspectFrame.width} × ${inspectFrame.height}` : ''}
                </span>
                <h3>{inspectFrame.name}</h3>
              </div>
              <button
                type="button"
                className="figma-icon-button"
                onClick={() => setInspectFrame(null)}
                aria-label="Close preview"
              >
                <X />
              </button>
            </header>
            <div className="figma-inspect-canvas">
              {inspectFrame.thumbnailUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={inspectFrame.thumbnailUrl} alt={inspectFrame.name} />
              ) : (
                <p className="text-xs text-[#7c899c]">No raster preview available for this frame.</p>
              )}
            </div>
            <footer className="figma-inspect-foot">
              <code>node {inspectFrame.id}</code>
              <div className="figma-inspect-actions">
                <button
                  type="button"
                  className="figma-btn-primary"
                  onClick={() => {
                    const target = inspectFrame;
                    setInspectFrame(null);
                    onConvert(target, data?.file);
                  }}
                >
                  <Code2 /><span>Convert to code</span>
                </button>
                <button
                  type="button"
                  className="figma-btn-secondary"
                  onClick={() => {
                    const target = inspectFrame;
                    setInspectFrame(null);
                    onCreateTask(target, data?.file);
                  }}
                  disabled={preparingTask}
                >
                  <ListPlus /><span>Create task</span>
                </button>
                <a
                  href={figmaFrameUrl(fileKey, inspectFrame.id)}
                  target="_blank"
                  rel="noreferrer"
                  className="flib-card-ext"
                  title="Open in Figma"
                >
                  <ExternalLink className="w-4 h-4" />
                </a>
              </div>
            </footer>
          </div>
        </div>
      )}
    </div>
  );
}
