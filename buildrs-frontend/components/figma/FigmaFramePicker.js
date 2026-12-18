import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Loader2, X } from 'lucide-react';
import { figmaApi } from '../../lib/api';
import { figmaHelper } from '../../lib/figmaHelper';
import CustomSelect from '../CustomSelect';

export const EMPTY_FIGMA_LINK = { fileKey: '', fileName: '', nodeId: '', nodeName: '' };

// Choose a Figma file from the user's helper-synced designs and one of its
// frames. `value` / `onChange` use { fileKey, fileName, nodeId, nodeName }.
export default function FigmaFramePicker({ value = EMPTY_FIGMA_LINK, onChange, disabled = false, className = '' }) {
  const [files, setFiles] = useState(null);
  const [connected, setConnected] = useState(true);
  const [pages, setPages] = useState([]);
  const [framesLoading, setFramesLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    figmaApi.listFiles()
      .then((result) => {
        if (!active) return;
        setConnected(result.connected !== false);
        setFiles((result.files || []).filter((file) => file?.key));
      })
      .catch(() => active && setFiles([]));
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!value.fileKey) {
      setPages([]);
      return undefined;
    }
    let active = true;
    setFramesLoading(true);
    setError('');

    const loadFrames = async () => {
      let helperError = null;
      if (await figmaHelper.available({ force: true })) {
        try {
          const helperResult = await figmaHelper.getFile(value.fileKey);
          if (active) setPages(helperResult.pages || []);
          return;
        } catch (err) {
          helperError = err;
        }
      }

      try {
        const result = await figmaApi.getFrames(value.fileKey, { thumbnails: false, noOAuth: true });
        if (active) setPages(result.pages || []);
      } catch (loadError) {
        if (active) setError(helperError?.message || loadError.message || 'Could not load frames');
      }
    };

    loadFrames().finally(() => active && setFramesLoading(false));
    return () => { active = false; };
  }, [value.fileKey]);

  const selectFile = (fileKey) => {
    const file = (files || []).find((candidate) => candidate.key === fileKey);
    onChange(fileKey ? { fileKey, fileName: file?.name || '', nodeId: '', nodeName: '' } : EMPTY_FIGMA_LINK);
  };

  const selectFrame = (nodeId) => {
    const frame = pages.flatMap((page) => page.frames).find((candidate) => candidate.id === nodeId);
    onChange({ ...value, nodeId, nodeName: frame?.name || '' });
  };

  if (!connected) {
    return (
      <div className={`tsk-figma-picker ${className}`}>
        <small>Figma isn&apos;t connected. <Link href="/figma">Connect Figma</Link> to link a design.</small>
      </div>
    );
  }

  // A task can point at a file that is no longer in the synced list.
  const missingCurrent = value.fileKey && !(files || []).some((file) => file.key === value.fileKey);
  const knownFrame = pages.some((page) => page.frames.some((frame) => frame.id === value.nodeId));

  const fileOptions = [
    {
      value: '',
      label: files === null ? 'Loading Figma files…' : files.length ? 'No Figma design' : 'No Figma files yet',
    },
    ...(missingCurrent ? [{ value: value.fileKey, label: value.fileName || value.fileKey }] : []),
    ...(files || []).map((file) => ({ value: file.key, label: file.name || file.key })),
  ];

  const frameOptions = [
    {
      value: '',
      label: framesLoading ? 'Loading frames…' : 'Whole file (no specific frame)',
    },
    ...(value.nodeId && !knownFrame && !framesLoading
      ? [{ value: value.nodeId, label: value.nodeName || value.nodeId }]
      : []),
    ...pages
      .filter((page) => page.frames.length)
      .map((page) => ({
        group: page.name,
        options: page.frames.map((frame) => ({ value: frame.id, label: frame.name })),
      })),
  ];

  return (
    <div className={`tsk-figma-picker ${className}`}>
      <CustomSelect
        size="sm"
        ariaLabel="Figma file"
        value={value.fileKey || ''}
        onChange={(val) => selectFile(val)}
        disabled={disabled || files === null}
        options={fileOptions}
      />

      {value.fileKey ? (
        <div className="tsk-figma-picker-row">
          <CustomSelect
            size="sm"
            ariaLabel="Figma frame"
            value={value.nodeId || ''}
            onChange={(val) => selectFrame(val)}
            disabled={disabled || framesLoading}
            options={frameOptions}
          />
          {framesLoading ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : null}
          <button
            type="button"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-white/[0.1] bg-[#080c13] text-[#7c8ca1] transition hover:border-white/[0.2] hover:text-white disabled:opacity-50"
            onClick={() => onChange(EMPTY_FIGMA_LINK)}
            disabled={disabled}
            aria-label="Remove Figma design"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ) : files && !files.length ? (
        <small>Install the Buildrs Figma helper on the <Link href="/figma">Figma page</Link> to pick its designs here.</small>
      ) : null}
      {error ? <small className="tsk-figma-error">{error}</small> : null}
    </div>
  );
}
