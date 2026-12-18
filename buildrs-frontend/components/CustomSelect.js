import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search } from 'lucide-react';

function normalizeEntries(options = []) {
  const flat = [];
  const sections = [];

  for (const raw of options) {
    if (raw && Array.isArray(raw.options)) {
      const children = raw.options.map((opt) => normalizeOption(opt));
      if (children.length) {
        sections.push({ group: raw.group || raw.label || '', options: children });
        flat.push(...children);
      }
    } else if (raw !== undefined && raw !== null) {
      const norm = normalizeOption(raw);
      flat.push(norm);
      if (sections.length && sections[sections.length - 1].group === '') {
        sections[sections.length - 1].options.push(norm);
      } else {
        sections.push({ group: '', options: [norm] });
      }
    }
  }

  return { flat, sections };
}

function normalizeOption(opt) {
  if (typeof opt === 'string' || typeof opt === 'number') {
    const val = String(opt);
    return { value: val, label: val, disabled: false };
  }
  return {
    ...opt,
    value: opt.value === undefined || opt.value === null ? '' : String(opt.value),
    label: opt.label ?? String(opt.value ?? ''),
    disabled: Boolean(opt.disabled),
  };
}

function usePortalPosition(open, triggerRef, align = 'left', minWidth = 180) {
  const [coords, setCoords] = useState(null);

  const update = useCallback(() => {
    const el = triggerRef.current;
    if (!el || typeof window === 'undefined') return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = Math.max(rect.width, minWidth);
    const maxHeight = Math.min(280, Math.max(160, vh - 32));
    const spaceBelow = vh - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const openUp = spaceBelow < 180 && spaceAbove > spaceBelow;

    let left = align === 'right' ? rect.right - width : rect.left;
    if (left + width > vw - 12) left = Math.max(12, vw - width - 12);
    if (left < 12) left = 12;

    setCoords({
      left,
      top: openUp ? undefined : rect.bottom + 5,
      bottom: openUp ? vh - rect.top + 5 : undefined,
      width,
      maxHeight: Math.min(maxHeight, openUp ? spaceAbove : Math.max(180, spaceBelow)),
    });
  }, [align, minWidth, triggerRef]);

  useEffect(() => {
    if (!open) return undefined;
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open, update]);

  return coords;
}

const EMPTY_ARRAY = [];

export default function CustomSelect({
  value,
  onChange,
  options = EMPTY_ARRAY,
  placeholder = 'Select…',
  id,
  ariaLabel,
  icon: LeadingIcon,
  disabled = false,
  size = 'md',
  align = 'left',
  searchable,
  className = '',
  style,
}) {
  const generatedId = useId();
  const controlId = id || generatedId;
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const searchRef = useRef(null);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(-1);

  const { flat, sections } = useMemo(() => normalizeEntries(options), [options]);
  const stringValue = value === undefined || value === null ? '' : String(value);
  const selected = flat.find((o) => o.value === stringValue) || null;

  const enableSearch = searchable ?? flat.length > 8;

  const filteredSections = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sections;
    return sections
      .map((sec) => ({
        group: sec.group,
        options: sec.options.filter(
          (opt) =>
            String(opt.label).toLowerCase().includes(q) ||
            String(opt.description || '').toLowerCase().includes(q) ||
            String(opt.hint || '').toLowerCase().includes(q)
        ),
      }))
      .filter((sec) => sec.options.length > 0);
  }, [query, sections]);

  const flatFiltered = useMemo(
    () => filteredSections.flatMap((sec) => sec.options),
    [filteredSections]
  );

  const coords = usePortalPosition(open, triggerRef, align, 180);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setHighlightedIndex(-1);
      return;
    }
    const currentIdx = flat.findIndex((o) => o.value === stringValue && !o.disabled);
    setHighlightedIndex(currentIdx >= 0 ? currentIdx : 0);
    if (enableSearch) {
      const raf = requestAnimationFrame(() => searchRef.current?.focus());
      return () => cancelAnimationFrame(raf);
    }
    return undefined;
  }, [open, enableSearch, flat, stringValue]);

  useEffect(() => {
    if (!open) return undefined;
    const handleOutside = (event) => {
      if (triggerRef.current?.contains(event.target)) return;
      if (menuRef.current?.contains(event.target)) return;
      setOpen(false);
    };
    const handleEscape = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [open]);

  const handleSelect = (opt) => {
    if (!opt || opt.disabled) return;
    onChange?.(opt.value);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleKeyDown = (event) => {
    if (disabled) return;
    if (!open) {
      if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!flatFiltered.length) return;
      setHighlightedIndex((prev) => {
        for (let step = 1; step <= flatFiltered.length; step++) {
          const next = (prev + step) % flatFiltered.length;
          if (!flatFiltered[next].disabled) return next;
        }
        return prev;
      });
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!flatFiltered.length) return;
      setHighlightedIndex((prev) => {
        for (let step = 1; step <= flatFiltered.length; step++) {
          const next = (prev - step + flatFiltered.length) % flatFiltered.length;
          if (!flatFiltered[next].disabled) return next;
        }
        return prev;
      });
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const target = flatFiltered[highlightedIndex];
      if (target && !target.disabled) handleSelect(target);
    } else if (event.key === 'Tab') {
      setOpen(false);
    }
  };

  const TriggerOptionIcon = selected?.icon || LeadingIcon;
  const heightCls = size === 'sm' ? 'h-8 text-[12px]' : 'h-[34px] text-[12.5px]';

  let renderIdx = -1;

  return (
    <>
      <button
        ref={triggerRef}
        id={controlId}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${controlId}-listbox`}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => !disabled && setOpen((prev) => !prev)}
        onKeyDown={handleKeyDown}
        style={style}
        className={`group inline-flex w-full items-center justify-between gap-2 rounded-md border bg-[#080c13] px-2.5 text-left transition focus:outline-none ${
          open
            ? 'border-[#12dce5]/60 text-white'
            : 'border-white/[0.1] text-[#e2e8f0] hover:border-white/[0.2] hover:text-white'
        } ${disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'} ${heightCls} ${className}`}
      >
        <span className="flex min-w-0 items-center gap-2 truncate">
          {selected?.dot && (
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: selected.dot }}
              aria-hidden="true"
            />
          )}
          {TriggerOptionIcon && (
            <TriggerOptionIcon className="h-3.5 w-3.5 shrink-0 text-[#7c8ca1]" aria-hidden="true" />
          )}
          <span className={`truncate ${selected ? 'text-[#f1f5f9]' : 'text-[#64748b]'}`}>
            {selected ? selected.label : placeholder}
          </span>
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-[#64748b] transition-transform duration-150 group-hover:text-[#cbd5e1] ${
            open ? 'rotate-180 text-[#12dce5]' : ''
          }`}
          aria-hidden="true"
        />
      </button>

      {open && typeof document !== 'undefined' && coords &&
        createPortal(
          <div
            ref={menuRef}
            id={`${controlId}-listbox`}
            role="listbox"
            aria-label={ariaLabel}
            onKeyDown={handleKeyDown}
            style={{
              position: 'fixed',
              left: coords.left,
              top: coords.top,
              bottom: coords.bottom,
              width: coords.width,
              zIndex: 12000,
            }}
            className="overflow-hidden rounded-lg border border-white/[0.12] bg-[#0f1521] shadow-[0_18px_48px_rgba(0,0,0,0.75)]"
          >
            {enableSearch && (
              <div className="flex items-center gap-2 border-b border-white/[0.07] bg-[#080c13] px-2.5 py-2">
                <Search className="h-3.5 w-3.5 shrink-0 text-[#64748b]" aria-hidden="true" />
                <input
                  ref={searchRef}
                  type="search"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setHighlightedIndex(0);
                  }}
                  placeholder="Filter options…"
                  className="w-full border-0 bg-transparent text-[12px] text-[#f1f5f9] placeholder-[#64748b] focus:outline-none"
                />
              </div>
            )}

            <div className="overflow-y-auto p-1" style={{ maxHeight: coords.maxHeight }}>
              {flatFiltered.length === 0 ? (
                <div className="px-2.5 py-4 text-center text-[12px] text-[#64748b]">
                  No matching options
                </div>
              ) : (
                filteredSections.map((section, sIdx) => (
                  <div key={`${section.group || 'ungrouped'}-${sIdx}`}>
                    {section.group && (
                      <div className="px-2.5 pb-1 pt-2 font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-[#64748b]">
                        {section.group}
                      </div>
                    )}
                    {section.options.map((opt) => {
                      renderIdx += 1;
                      const currentIdx = renderIdx;
                      const isSelected = opt.value === stringValue;
                      const isActive = currentIdx === highlightedIndex;
                      const OptIcon = opt.icon;
                      return (
                        <button
                          key={`${section.group}:${opt.value}`}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          disabled={opt.disabled}
                          onMouseEnter={() => setHighlightedIndex(currentIdx)}
                          onClick={() => handleSelect(opt)}
                          className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-[12.5px] transition ${
                            opt.disabled
                              ? 'cursor-not-allowed opacity-40'
                              : isSelected
                                ? 'bg-[#12dce5]/[0.1] text-[#f8fafc]'
                                : isActive
                                  ? 'bg-white/[0.06] text-white'
                                  : 'text-[#cbd5e1] hover:bg-white/[0.05] hover:text-white'
                          }`}
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            {opt.dot && (
                              <span
                                className="h-2 w-2 shrink-0 rounded-full"
                                style={{ backgroundColor: opt.dot }}
                                aria-hidden="true"
                              />
                            )}
                            {OptIcon && (
                              <OptIcon className={`h-3.5 w-3.5 shrink-0 ${isSelected ? 'text-[#12dce5]' : 'text-[#7c8ca1]'}`} aria-hidden="true" />
                            )}
                            <span className="min-w-0">
                              <span className="block truncate font-medium">{opt.label}</span>
                              {opt.description && (
                                <span className="block truncate text-[11px] text-[#64748b]">{opt.description}</span>
                              )}
                            </span>
                          </span>
                          <span className="flex shrink-0 items-center gap-1.5">
                            {opt.hint && (
                              <span className="font-mono text-[10.5px] text-[#64748b]">{opt.hint}</span>
                            )}
                            {isSelected && <Check className="h-3.5 w-3.5 text-[#12dce5]" aria-hidden="true" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ))
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}

export function CustomMultiSelect({
  values = EMPTY_ARRAY,
  onChange,
  options = EMPTY_ARRAY,
  placeholder = 'None selected',
  ariaLabel,
  disabled = false,
  className = '',
}) {
  const controlId = useId();
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const [open, setOpen] = useState(false);

  const normalized = useMemo(() => options.map(normalizeOption), [options]);
  const selectedSet = useMemo(() => new Set((values || []).map(String)), [values]);
  const coords = usePortalPosition(open, triggerRef, 'left', 220);

  useEffect(() => {
    if (!open) return undefined;
    const handleOutside = (event) => {
      if (triggerRef.current?.contains(event.target)) return;
      if (menuRef.current?.contains(event.target)) return;
      setOpen(false);
    };
    const handleEscape = (event) => {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [open]);

  const toggleValue = (val) => {
    const next = new Set(selectedSet);
    if (next.has(val)) next.delete(val);
    else next.add(val);
    onChange?.(Array.from(next));
  };

  const selectedLabels = normalized.filter((o) => selectedSet.has(o.value)).map((o) => o.label);
  const summary =
    selectedLabels.length === 0
      ? placeholder
      : selectedLabels.length === 1
        ? selectedLabels[0]
        : `${selectedLabels.length} selected`;

  return (
    <>
      <button
        ref={triggerRef}
        id={controlId}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => !disabled && setOpen((prev) => !prev)}
        className={`inline-flex h-[34px] w-full items-center justify-between gap-2 rounded-md border bg-[#080c13] px-2.5 text-left text-[12.5px] transition focus:outline-none ${
          open ? 'border-[#12dce5]/60 text-white' : 'border-white/[0.1] text-[#e2e8f0] hover:border-white/[0.2]'
        } ${disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'} ${className}`}
      >
        <span className={`truncate ${selectedLabels.length ? 'text-[#f1f5f9]' : 'text-[#64748b]'}`}>
          {summary}
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-[#64748b] transition-transform duration-150 ${
            open ? 'rotate-180 text-[#12dce5]' : ''
          }`}
          aria-hidden="true"
        />
      </button>

      {open && typeof document !== 'undefined' && coords &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            aria-multiselectable="true"
            style={{
              position: 'fixed',
              left: coords.left,
              top: coords.top,
              bottom: coords.bottom,
              width: coords.width,
              zIndex: 12000,
            }}
            className="overflow-hidden rounded-lg border border-white/[0.12] bg-[#0f1521] p-1 shadow-[0_18px_48px_rgba(0,0,0,0.75)]"
          >
            <div className="overflow-y-auto" style={{ maxHeight: coords.maxHeight }}>
              {normalized.length === 0 ? (
                <div className="px-2.5 py-3 text-center text-[12px] text-[#64748b]">No options available</div>
              ) : (
                normalized.map((opt) => {
                  const checked = selectedSet.has(opt.value);
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="option"
                      aria-selected={checked}
                      onClick={() => toggleValue(opt.value)}
                      className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-[12.5px] transition ${
                        checked ? 'bg-[#12dce5]/[0.08] text-white' : 'text-[#cbd5e1] hover:bg-white/[0.05] hover:text-white'
                      }`}
                    >
                      <span className="truncate">{opt.label}</span>
                      <span
                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                          checked
                            ? 'border-[#12dce5] bg-[#12dce5] text-[#070a12]'
                            : 'border-white/[0.2] bg-[#080c13]'
                        }`}
                      >
                        {checked && <Check className="h-3 w-3 stroke-[3]" />}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
