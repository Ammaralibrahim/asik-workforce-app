import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import * as Popover from '@radix-ui/react-popover';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Check, ChevronDown, Plus, Search, Star, X } from 'lucide-react';
import MiniSearch from 'minisearch';
import { AR_MESSAGES } from '../../client/messages.ar.ts';
import { normalizeArabic } from '../../core/arabic.ts';

export interface DropdownOption {
  value: string;
  label: string;
  subtitle?: string;
  group?: string;
  keywords?: string[];
  disabled?: boolean;
  favorite?: boolean;
}

function useMobileOrShortSheet(): boolean {
  const [isSheet, setIsSheet] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 || window.innerHeight <= 480 : false
  );
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const check = () => setIsSheet(window.innerWidth < 768 || window.innerHeight <= 480);
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);
  return isSheet;
}

function getRecentValues(recentKey?: string): string[] {
  if (!recentKey || typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(`asik_recent_${recentKey}`);
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

function pushRecentValue(recentKey: string | undefined, value: string): void {
  if (!recentKey || typeof window === 'undefined' || !value) return;
  try {
    const prev = getRecentValues(recentKey).filter((v) => v !== value);
    localStorage.setItem(`asik_recent_${recentKey}`, JSON.stringify([value, ...prev].slice(0, 5)));
  } catch {
    // ignore
  }
}

function HighlightMatch({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  if (!q) return <>{text}</>;
  const normQ = normalizeArabic(q);
  if (!normQ) return <>{text}</>;

  // Find direct match or normalized token span
  const lower = text.toLowerCase();
  const directIdx = lower.indexOf(q.toLowerCase());
  if (directIdx >= 0) {
    return (
      <>
        {text.slice(0, directIdx)}
        <mark
          style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
          className="rounded px-0.5 font-semibold"
        >
          {text.slice(directIdx, directIdx + q.length)}
        </mark>
        {text.slice(directIdx + q.length)}
      </>
    );
  }

  // Highlight matching Arabic tokens even when hamza/diacritics differ
  const tokens = normQ.split(' ').filter(Boolean);
  const words = text.split(/(\s+)/);
  return (
    <>
      {words.map((w, i) => {
        const nw = normalizeArabic(w);
        const hit = nw && tokens.some((t) => nw.includes(t));
        return hit ? (
          <mark
            key={i}
            style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
            className="rounded px-0.5 font-semibold"
          >
            {w}
          </mark>
        ) : (
          <React.Fragment key={i}>{w}</React.Fragment>
        );
      })}
    </>
  );
}

function useOptionFilter(options: DropdownOption[], query: string, recentKey?: string) {
  const recents = useMemo(() => new Set(getRecentValues(recentKey)), [recentKey, options.length]);

  const mini = useMemo(() => {
    const ms = new MiniSearch<{
      id: string;
      normLabel: string;
      normSub: string;
      normKey: string;
    }>({
      fields: ['normLabel', 'normSub', 'normKey'],
      storeFields: ['id'],
      searchOptions: {
        prefix: true,
        fuzzy: 0.25,
        boost: { normLabel: 3, normKey: 2, normSub: 1 },
      },
    });
    const docs = options.map((opt) => ({
      id: opt.value,
      normLabel: normalizeArabic(opt.label),
      normSub: normalizeArabic(opt.subtitle ?? ''),
      normKey: normalizeArabic((opt.keywords ?? []).join(' ')),
    }));
    if (docs.length > 0) ms.addAll(docs);
    return ms;
  }, [options]);

  return useMemo(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      // Order favorites & recents first without mutating groups
      const favOrRecent = options.filter((o) => o.favorite || recents.has(o.value));
      const rest = options.filter((o) => !o.favorite && !recents.has(o.value));
      return [...favOrRecent, ...rest];
    }

    const normQ = normalizeArabic(trimmed);
    const tokens = normQ.split(' ').filter(Boolean);
    const directHits = new Map<string, number>();

    for (const opt of options) {
      const hay = normalizeArabic(
        `${opt.label} ${opt.subtitle ?? ''} ${(opt.keywords ?? []).join(' ')}`
      );
      if (hay.includes(normQ)) {
        directHits.set(opt.value, 100);
      } else if (tokens.length > 0 && tokens.every((t) => hay.includes(t))) {
        directHits.set(opt.value, 60);
      }
    }

    const miniHits = mini.search(normQ);
    for (const hit of miniHits) {
      const prev = directHits.get(String(hit.id)) ?? 0;
      directHits.set(String(hit.id), prev + hit.score);
    }

    return options
      .filter((o) => directHits.has(o.value))
      .sort((a, b) => (directHits.get(b.value) ?? 0) - (directHits.get(a.value) ?? 0));
  }, [options, query, mini, recents]);
}

interface TriggerFieldShellProps {
  id: string;
  label?: string;
  required?: boolean;
  error?: string;
  helperText?: string;
  disabled?: boolean;
  disabledReason?: string;
  children: React.ReactNode;
}

const TriggerFieldShell: React.FC<TriggerFieldShellProps> = ({
  id,
  label,
  required,
  error,
  helperText,
  disabled,
  disabledReason,
  children,
}) => (
  <div className="w-full space-y-1" title={disabled && disabledReason ? disabledReason : undefined}>
    {label && (
      <label
        htmlFor={id}
        className="block text-[length:var(--text-footnote)] font-medium text-[color:var(--text-2)]"
      >
        {label}
        {required && (
          <span className="ms-1 text-[color:var(--danger)]" aria-hidden="true">
            *
          </span>
        )}
      </label>
    )}
    {children}
    {error ? (
      <p className="text-[length:var(--text-caption)] text-[color:var(--danger)]">{error}</p>
    ) : (
      helperText && (
        <p className="text-[length:var(--text-caption)] text-[color:var(--text-3)]">
          {helperText}
        </p>
      )
    )}
  </div>
);

function DropdownSurface({
  open,
  onOpenChange,
  isSheet,
  title,
  trigger,
  content,
  onEscapeReturnFocus,
}: {
  open: boolean;
  onOpenChange: (next: boolean) => void;
  isSheet: boolean;
  title: string;
  trigger: React.ReactNode;
  content: React.ReactNode;
  onEscapeReturnFocus?: () => void;
}) {
  const [vvHeight, setVvHeight] = useState<number | null>(null);

  useEffect(() => {
    if (!open || !isSheet || typeof window === 'undefined' || !window.visualViewport) return;
    const vv = window.visualViewport;
    const update = () => setVvHeight(vv.height);
    update();
    vv.addEventListener('resize', update);
    return () => vv.removeEventListener('resize', update);
  }, [open, isSheet]);

  if (isSheet) {
    const isShortLandscape = typeof window !== 'undefined' && window.innerHeight <= 480;
    return (
      <>
        {trigger}
        <Dialog.Root
          open={open}
          onOpenChange={(next) => {
            onOpenChange(next);
            if (!next) onEscapeReturnFocus?.();
          }}
        >
          <Dialog.Portal>
            <Dialog.Overlay
              style={{ zIndex: 'var(--z-sheet)' as unknown as number }}
              className="fixed inset-0 bg-black/65 backdrop-blur-[4px]"
            />
            <Dialog.Content
              style={{
                zIndex: 'var(--z-sheet)' as unknown as number,
                backgroundColor: 'var(--surface)',
                borderColor: 'var(--line)',
                boxShadow: 'var(--shadow-lg)',
                maxHeight: vvHeight
                  ? `${Math.min(vvHeight - 12, window.innerHeight * (isShortLandscape ? 0.96 : 0.85))}px`
                  : isShortLandscape
                  ? '96dvh'
                  : '85dvh',
              }}
              className={`fixed inset-x-0 bottom-0 w-full ${
                isShortLandscape ? 'top-2 rounded-[20px]' : 'rounded-t-[28px]'
              } border flex flex-col overflow-hidden focus:outline-none pb-safe`}
            >
              <div className="pt-2.5 pb-1 flex justify-center shrink-0">
                <span
                  style={{ backgroundColor: 'var(--separator-strong)' }}
                  className="w-10 h-1 rounded-full"
                />
              </div>
              <div
                style={{ borderColor: 'var(--line)' }}
                className="px-4 py-2.5 border-b flex items-center justify-between gap-2 shrink-0"
              >
                <Dialog.Title className="text-[length:var(--text-callout)] font-semibold text-[color:var(--text)] truncate">
                  {title}
                </Dialog.Title>
                <button
                  type="button"
                  onClick={() => onOpenChange(false)}
                  style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--line)' }}
                  className="h-8 w-8 rounded-full border flex items-center justify-center text-[color:var(--text-2)] hover:bg-[color:var(--surface-hover)] touch-target-hit"
                  aria-label="إغلاق"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 min-h-0 flex flex-col overflow-hidden">{content}</div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      </>
    );
  }

  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger asChild>{trigger}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          collisionPadding={8}
          onEscapeKeyDown={() => onEscapeReturnFocus?.()}
          style={{
            zIndex: 'var(--z-dropdown)' as unknown as number,
            backgroundColor: 'var(--surface-2)',
            borderColor: 'var(--line)',
            boxShadow: 'var(--shadow-lg)',
            minWidth: 'var(--radix-popover-trigger-width)',
            maxWidth: 'min(92vw, 420px)',
          }}
          className="squircle-lg border overflow-hidden focus:outline-none"
        >
          {content}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/* ============================================================================
 * 1. Select (Short lists <= 7 items, or grouped simple selects)
 * ============================================================================ */
export interface SelectProps {
  options: DropdownOption[];
  value: string;
  onChange: (value: string) => void;
  label?: string;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  disabledReason?: string;
  loading?: boolean;
  error?: string;
  helperText?: string;
  allowClear?: boolean;
  className?: string;
  ariaLabel?: string;
}

export const Select: React.FC<SelectProps> = ({
  options,
  value,
  onChange,
  label,
  placeholder = 'اختر...',
  required,
  disabled,
  disabledReason,
  loading,
  error,
  helperText,
  allowClear = false,
  className = '',
  ariaLabel,
}) => {
  const id = useId();
  const listId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [typeAhead, setTypeAhead] = useState('');
  const isSheet = useMobileOrShortSheet();

  const selected = useMemo(() => options.find((o) => o.value === value), [options, value]);

  useEffect(() => {
    if (open) {
      const idx = options.findIndex((o) => o.value === value);
      setActiveIndex(idx >= 0 ? idx : 0);
    }
  }, [open, options, value]);

  useEffect(() => {
    if (!typeAhead) return;
    const t = setTimeout(() => setTypeAhead(''), 700);
    return () => clearTimeout(t);
  }, [typeAhead]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      setOpen(true);
      return;
    }
    if (!open) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => Math.min(options.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => Math.max(0, i - 1));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActiveIndex(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setActiveIndex(Math.max(0, options.length - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const opt = options[activeIndex];
      if (opt && !opt.disabled) {
        onChange(opt.value);
        setOpen(false);
        triggerRef.current?.focus();
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
      const nextQuery = typeAhead + e.key;
      setTypeAhead(nextQuery);
      const norm = normalizeArabic(nextQuery);
      const hitIdx = options.findIndex((o) => normalizeArabic(o.label).startsWith(norm));
      if (hitIdx >= 0) setActiveIndex(hitIdx);
    }
  };

  const hasClear = Boolean(allowClear && value && !disabled);

  const triggerNode = (
    <button
      ref={triggerRef}
      id={id}
      type="button"
      role="combobox"
      aria-expanded={open}
      aria-controls={listId}
      aria-label={ariaLabel ?? label ?? placeholder}
      aria-invalid={Boolean(error) || undefined}
      disabled={disabled}
      onClick={isSheet ? () => !disabled && setOpen((o) => !o) : undefined}
      onKeyDown={handleKeyDown}
      style={{
        backgroundColor: 'var(--surface-2)',
        borderColor: error ? 'var(--danger)' : open ? 'var(--accent-solid)' : 'var(--line)',
      }}
      className={`squircle-md w-full h-[var(--control-h)] ps-3 ${
        hasClear ? 'pe-14' : 'pe-3'
      } border flex items-center justify-between gap-2 text-start text-[length:var(--text-body)] transition-[border-color,background-color] duration-[var(--dur-fast)] disabled:opacity-45 disabled:cursor-not-allowed touch-target-hit`}
    >
      <span
        className={`truncate ${
          selected ? 'text-[color:var(--text)]' : 'text-[color:var(--text-3)]'
        }`}
      >
        {selected ? selected.label : placeholder}
      </span>
      <ChevronDown
        className={`w-4 h-4 shrink-0 text-[color:var(--text-3)] transition-transform duration-[var(--dur-fast)] ${
          open ? 'rotate-180' : ''
        }`}
      />
    </button>
  );

  // Group options cleanly if any group label exists
  let lastGroup: string | undefined;

  const listContent = (
    <div
      id={listId}
      role="listbox"
      aria-label={label ?? placeholder}
      aria-activedescendant={options[activeIndex] ? `${listId}-opt-${activeIndex}` : undefined}
      className="max-h-72 overflow-y-auto p-1.5 space-y-0.5"
      onKeyDown={handleKeyDown}
    >
      {loading ? (
        <div className="space-y-1.5 p-2">
          <div style={{ backgroundColor: 'var(--fill)' }} className="h-7 rounded animate-pulse" />
          <div style={{ backgroundColor: 'var(--fill)' }} className="h-7 rounded animate-pulse" />
          <div style={{ backgroundColor: 'var(--fill)' }} className="h-7 rounded animate-pulse" />
        </div>
      ) : options.length === 0 ? (
        <div className="py-6 text-center text-[length:var(--text-caption)] text-[color:var(--text-3)]">
          {AR_MESSAGES.dropdown.noResults}
        </div>
      ) : (
        options.map((opt, idx) => {
          const showHeader = opt.group && opt.group !== lastGroup;
          lastGroup = opt.group;
          const isSelected = opt.value === value;
          const isActive = idx === activeIndex;
          return (
            <React.Fragment key={opt.value}>
              {showHeader && (
                <div
                  style={{ borderColor: 'var(--separator)' }}
                  className="px-2.5 pt-2 pb-1 text-[length:var(--text-caption)] font-semibold text-[color:var(--text-3)] border-t first:border-t-0 mt-1 first:mt-0"
                >
                  {opt.group}
                </div>
              )}
              <button
                id={`${listId}-opt-${idx}`}
                type="button"
                role="option"
                aria-selected={isSelected}
                disabled={opt.disabled}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => {
                  if (opt.disabled) return;
                  onChange(opt.value);
                  setOpen(false);
                  triggerRef.current?.focus();
                }}
                style={{
                  backgroundColor: isActive ? 'var(--fill)' : 'transparent',
                }}
                className="squircle-sm w-full min-h-[36px] px-2.5 py-1.5 flex items-center justify-between gap-2 text-start text-[length:var(--text-body)] text-[color:var(--text)] disabled:opacity-40"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{opt.label}</div>
                  {opt.subtitle && (
                    <div className="truncate text-[length:var(--text-caption)] text-[color:var(--text-3)]">
                      {opt.subtitle}
                    </div>
                  )}
                </div>
                {isSelected && (
                  <Check className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
                )}
              </button>
            </React.Fragment>
          );
        })
      )}
    </div>
  );

  return (
    <TriggerFieldShell
      id={id}
      label={label}
      required={required}
      error={error}
      helperText={helperText}
      disabled={disabled}
      disabledReason={disabledReason}
    >
      <div className={`relative flex items-center ${className}`}>
        <DropdownSurface
          open={open}
          onOpenChange={setOpen}
          isSheet={isSheet}
          title={label ?? placeholder}
          trigger={triggerNode}
          content={listContent}
          onEscapeReturnFocus={() => triggerRef.current?.focus()}
        />
        {hasClear && (
          <button
            type="button"
            aria-label={AR_MESSAGES.dropdown.clear}
            onClick={() => onChange('')}
            className="absolute end-8 top-1/2 -translate-y-1/2 p-1 rounded hover:bg-[color:var(--fill-hover)] text-[color:var(--text-3)]"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </TriggerFieldShell>
  );
};

/* ============================================================================
 * 2. Combobox (Searchable, MiniSearch + Arabic normalization + Virtualized)
 * ============================================================================ */
export interface ComboboxProps {
  options: DropdownOption[];
  value: string;
  onChange: (value: string) => void;
  label?: string;
  placeholder?: string;
  searchPlaceholder?: string;
  required?: boolean;
  disabled?: boolean;
  disabledReason?: string;
  loading?: boolean;
  error?: string;
  helperText?: string;
  allowClear?: boolean;
  recentKey?: string;
  onCreateOption?: (queryText: string) => void;
  createLabel?: string;
  className?: string;
  ariaLabel?: string;
}

export const Combobox: React.FC<ComboboxProps> = ({
  options,
  value,
  onChange,
  label,
  placeholder = 'اختر...',
  searchPlaceholder = AR_MESSAGES.dropdown.searchPlaceholder,
  required,
  disabled,
  disabledReason,
  loading,
  error,
  helperText,
  allowClear = true,
  recentKey,
  onCreateOption,
  createLabel,
  className = '',
  ariaLabel,
}) => {
  const id = useId();
  const listId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const isSheet = useMobileOrShortSheet();

  const filtered = useOptionFilter(options, query, recentKey);
  const selected = useMemo(() => options.find((o) => o.value === value), [options, value]);

  const virtualizer = useVirtualizer({
    count: filtered.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (idx) => (filtered[idx]?.subtitle ? 50 : 38),
    overscan: 6,
    initialRect: { width: 320, height: 280 },
    observeElementRect: (instance, cb) => {
      const el = instance.scrollElement;
      if (!el) return;
      const measure = () => {
        const r = el.getBoundingClientRect();
        cb({
          width: r.width > 0 ? r.width : 320,
          height: r.height > 0 ? r.height : 280,
        });
      };
      measure();
      if (typeof ResizeObserver === 'undefined') return;
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    },
  });

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      virtualizer.scrollToOffset(0);
      requestAnimationFrame(() => searchRef.current?.focus());
    }
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
    virtualizer.scrollToOffset(0);
  }, [query]);

  const chooseOption = (opt: DropdownOption) => {
    if (opt.disabled) return;
    pushRecentValue(recentKey, opt.value);
    onChange(opt.value);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const next = Math.min(filtered.length - 1, activeIndex + 1);
      setActiveIndex(next);
      virtualizer.scrollToIndex(next, { align: 'auto' });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const next = Math.max(0, activeIndex - 1);
      setActiveIndex(next);
      virtualizer.scrollToIndex(next, { align: 'auto' });
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActiveIndex(0);
      virtualizer.scrollToIndex(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      const last = Math.max(0, filtered.length - 1);
      setActiveIndex(last);
      virtualizer.scrollToIndex(last);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const opt = filtered[activeIndex];
      if (opt) chooseOption(opt);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    }
  };

  const hasClear = Boolean(allowClear && value && !disabled);

  const triggerNode = (
    <button
      ref={triggerRef}
      id={id}
      type="button"
      role="combobox"
      aria-expanded={open}
      aria-controls={listId}
      aria-label={ariaLabel ?? label ?? placeholder}
      aria-invalid={Boolean(error) || undefined}
      disabled={disabled}
      onClick={isSheet ? () => !disabled && setOpen((o) => !o) : undefined}
      style={{
        backgroundColor: 'var(--surface-2)',
        borderColor: error ? 'var(--danger)' : open ? 'var(--accent-solid)' : 'var(--line)',
      }}
      className={`squircle-md w-full h-[var(--control-h)] ps-3 ${
        hasClear ? 'pe-14' : 'pe-3'
      } border flex items-center justify-between gap-2 text-start text-[length:var(--text-body)] transition-[border-color,background-color] duration-[var(--dur-fast)] disabled:opacity-45 disabled:cursor-not-allowed touch-target-hit`}
    >
      <span
        className={`truncate ${
          selected ? 'text-[color:var(--text)]' : 'text-[color:var(--text-3)]'
        }`}
      >
        {selected ? selected.label : placeholder}
      </span>
      <ChevronDown
        className={`w-4 h-4 shrink-0 text-[color:var(--text-3)] transition-transform duration-[var(--dur-fast)] ${
          open ? 'rotate-180' : ''
        }`}
      />
    </button>
  );

  const panelContent = (
    <div className="flex flex-col flex-1 min-h-0">
      {/* Pinned Top Search Box */}
      <div
        style={{ borderColor: 'var(--line)' }}
        className="p-2.5 border-b flex items-center gap-2 shrink-0"
      >
        <div
          style={{ backgroundColor: 'var(--surface-3)', borderColor: 'var(--line)' }}
          className="rounded-full border flex-1 h-[36px] px-3 flex items-center gap-2"
        >
          <Search className="w-4 h-4 text-[color:var(--text-3)] shrink-0" />
          <input
            ref={searchRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleSearchKeyDown}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            aria-controls={listId}
            aria-activedescendant={
              filtered[activeIndex] ? `${listId}-opt-${activeIndex}` : undefined
            }
            className="w-full h-full bg-transparent text-[length:var(--text-body)] text-[color:var(--text)] placeholder:text-[color:var(--text-3)] focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                searchRef.current?.focus();
              }}
              className="p-1 text-[color:var(--text-3)] hover:text-[color:var(--text)]"
              aria-label="مسح البحث"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        <span className="text-[length:var(--text-caption)] text-[color:var(--text-3)] tabular-nums shrink-0 px-1">
          {filtered.length}
        </span>
      </div>

      {/* Screen reader live announcement */}
      <div className="sr-only" aria-live="polite">
        {AR_MESSAGES.dropdown.resultsAnnouncement(filtered.length)}
      </div>

      {/* Virtualized Results */}
      <div
        ref={scrollRef}
        id={listId}
        role="listbox"
        aria-label={label ?? placeholder}
        className="flex-1 min-h-[140px] max-h-[280px] overflow-y-auto p-1.5"
      >
        {loading ? (
          <div className="space-y-1.5 p-2">
            <div style={{ backgroundColor: 'var(--fill)' }} className="h-8 rounded animate-pulse" />
            <div style={{ backgroundColor: 'var(--fill)' }} className="h-8 rounded animate-pulse" />
            <div style={{ backgroundColor: 'var(--fill)' }} className="h-8 rounded animate-pulse" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-6 px-3 text-center space-y-2">
            <p className="text-[length:var(--text-footnote)] text-[color:var(--text-3)]">
              {AR_MESSAGES.dropdown.noResults}
            </p>
            {onCreateOption && query.trim().length >= 2 && (
              <button
                type="button"
                onClick={() => {
                  onCreateOption(query.trim());
                  setOpen(false);
                }}
                style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                className="squircle-sm inline-flex items-center gap-1.5 px-3 py-1.5 text-[length:var(--text-caption)] font-medium"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>
                  {createLabel ?? `${AR_MESSAGES.dropdown.addNewPrefix} «${query.trim()}»`}
                </span>
              </button>
            )}
          </div>
        ) : (
          <div
            style={{
              height: `${virtualizer.getTotalSize()}px`,
              width: '100%',
              position: 'relative',
            }}
          >
            {virtualizer.getVirtualItems().map((vRow) => {
              const opt = filtered[vRow.index];
              if (!opt) return null;
              const isSelected = opt.value === value;
              const isActive = vRow.index === activeIndex;
              return (
                <button
                  key={opt.value}
                  id={`${listId}-opt-${vRow.index}`}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  disabled={opt.disabled}
                  onMouseEnter={() => setActiveIndex(vRow.index)}
                  onClick={() => chooseOption(opt)}
                  style={{
                    position: 'absolute',
                    top: 0,
                    insetInlineStart: 0,
                    width: '100%',
                    height: `${vRow.size}px`,
                    transform: `translateY(${vRow.start}px)`,
                    backgroundColor: isActive ? 'var(--fill)' : 'transparent',
                  }}
                  className="squircle-sm px-2.5 flex items-center justify-between gap-2 text-start text-[length:var(--text-body)] text-[color:var(--text)] disabled:opacity-40"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium flex items-center gap-1.5">
                      {opt.favorite && (
                        <Star className="w-3 h-3 shrink-0" style={{ color: 'var(--warning)' }} />
                      )}
                      <span className="truncate">
                        <HighlightMatch text={opt.label} query={query} />
                      </span>
                    </div>
                    {opt.subtitle && (
                      <div className="truncate text-[length:var(--text-caption)] text-[color:var(--text-3)]">
                        <HighlightMatch text={opt.subtitle} query={query} />
                      </div>
                    )}
                  </div>
                  {isSelected && (
                    <Check className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <TriggerFieldShell
      id={id}
      label={label}
      required={required}
      error={error}
      helperText={helperText}
      disabled={disabled}
      disabledReason={disabledReason}
    >
      <div className={`relative flex items-center ${className}`}>
        <DropdownSurface
          open={open}
          onOpenChange={setOpen}
          isSheet={isSheet}
          title={label ?? placeholder}
          trigger={triggerNode}
          content={panelContent}
          onEscapeReturnFocus={() => triggerRef.current?.focus()}
        />
        {hasClear && (
          <button
            type="button"
            aria-label={AR_MESSAGES.dropdown.clear}
            onClick={() => onChange('')}
            className="absolute end-8 top-1/2 -translate-y-1/2 p-1 rounded hover:bg-[color:var(--fill-hover)] text-[color:var(--text-3)]"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </TriggerFieldShell>
  );
};

/* ============================================================================
 * 3. MultiSelect (Chips + Search + Select All/Clear + +N collapse)
 * ============================================================================ */
export interface MultiSelectProps {
  options: DropdownOption[];
  values: string[];
  onChange: (values: string[]) => void;
  label?: string;
  placeholder?: string;
  maxVisibleChips?: number;
  disabled?: boolean;
  error?: string;
  helperText?: string;
  className?: string;
}

export const MultiSelect: React.FC<MultiSelectProps> = ({
  options,
  values,
  onChange,
  label,
  placeholder = 'اختر واحداً أو أكثر...',
  maxVisibleChips = 3,
  disabled,
  error,
  helperText,
  className = '',
}) => {
  const id = useId();
  const listId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const isSheet = useMobileOrShortSheet();

  const selectedSet = useMemo(() => new Set(values), [values]);
  const selectedOptions = useMemo(
    () => options.filter((o) => selectedSet.has(o.value)),
    [options, selectedSet]
  );
  const filtered = useOptionFilter(options, query);

  const virtualizer = useVirtualizer({
    count: filtered.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (idx) => (filtered[idx]?.subtitle ? 50 : 38),
    overscan: 6,
    initialRect: { width: 320, height: 260 },
    observeElementRect: (instance, cb) => {
      const el = instance.scrollElement;
      if (!el) return;
      const measure = () => {
        const r = el.getBoundingClientRect();
        cb({
          width: r.width > 0 ? r.width : 320,
          height: r.height > 0 ? r.height : 260,
        });
      };
      measure();
      if (typeof ResizeObserver === 'undefined') return;
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    },
  });

  useEffect(() => {
    if (open) {
      setQuery('');
      virtualizer.scrollToOffset(0);
      requestAnimationFrame(() => searchRef.current?.focus());
    }
  }, [open]);

  const toggleValue = (val: string) => {
    if (selectedSet.has(val)) {
      onChange(values.filter((v) => v !== val));
    } else {
      onChange([...values, val]);
    }
  };

  const visibleChips = selectedOptions.slice(0, maxVisibleChips);
  const hiddenCount = Math.max(0, selectedOptions.length - maxVisibleChips);

  const triggerNode = (
    <button
      ref={triggerRef}
      id={id}
      type="button"
      role="combobox"
      aria-expanded={open}
      aria-controls={listId}
      aria-label={label ?? placeholder}
      disabled={disabled}
      onClick={isSheet ? () => !disabled && setOpen((o) => !o) : undefined}
      style={{
        backgroundColor: 'var(--surface-2)',
        borderColor: error ? 'var(--danger)' : open ? 'var(--accent-solid)' : 'var(--line)',
      }}
      className={`squircle-md w-full min-h-[var(--control-h)] px-2.5 py-1.5 border flex items-center justify-between gap-2 text-start touch-target-hit disabled:opacity-45 ${className}`}
    >
      <div className="flex flex-wrap items-center gap-1 min-w-0 flex-1">
        {selectedOptions.length === 0 ? (
          <span className="text-[length:var(--text-body)] text-[color:var(--text-3)] px-0.5">
            {placeholder}
          </span>
        ) : (
          <>
            {visibleChips.map((opt) => (
              <span
                key={opt.value}
                style={{
                  backgroundColor: 'var(--surface)',
                  borderColor: 'var(--separator)',
                }}
                className="squircle-sm border inline-flex items-center gap-1 px-2 py-0.5 text-[length:var(--text-caption)] text-[color:var(--text)]"
              >
                <span className="truncate max-w-[120px]">{opt.label}</span>
              </span>
            ))}
            {hiddenCount > 0 && (
              <span
                style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                className="squircle-sm px-2 py-0.5 text-[length:var(--text-caption)] font-semibold tabular-nums"
              >
                +{hiddenCount}
              </span>
            )}
          </>
        )}
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        {values.length > 0 && (
          <span className="text-[length:var(--text-caption)] text-[color:var(--text-3)] tabular-nums">
            {values.length}
          </span>
        )}
        <ChevronDown className="w-4 h-4 text-[color:var(--text-3)]" />
      </div>
    </button>
  );

  const panelContent = (
    <div className="flex flex-col flex-1 min-h-0">
      <div
        style={{ borderColor: 'var(--line)' }}
        className="p-2.5 border-b space-y-2 shrink-0"
      >
        <div
          style={{ backgroundColor: 'var(--surface-3)', borderColor: 'var(--line)' }}
          className="rounded-full border h-[36px] px-3 flex items-center gap-2"
        >
          <Search className="w-4 h-4 text-[color:var(--text-3)] shrink-0" />
          <input
            ref={searchRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={AR_MESSAGES.dropdown.searchPlaceholder}
            className="w-full h-full bg-transparent text-[length:var(--text-body)] text-[color:var(--text)] placeholder:text-[color:var(--text-3)] focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="p-1 text-[color:var(--text-3)]"
              aria-label="مسح البحث"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        <div className="flex items-center justify-between text-[length:var(--text-caption)] px-1">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => onChange(filtered.map((o) => o.value))}
              style={{ color: 'var(--accent)' }}
              className="font-medium hover:underline"
            >
              {AR_MESSAGES.dropdown.selectAll}
            </button>
            <button
              type="button"
              onClick={() => onChange([])}
              className="text-[color:var(--text-2)] hover:underline"
            >
              {AR_MESSAGES.dropdown.clearAll}
            </button>
          </div>
          <span className="text-[color:var(--text-3)] tabular-nums">
            المحدد: {values.length} / {options.length}
          </span>
        </div>
      </div>

      <div
        ref={scrollRef}
        id={listId}
        role="listbox"
        aria-multiselectable="true"
        className="flex-1 min-h-[140px] max-h-[260px] overflow-y-auto p-1.5"
      >
        {filtered.length === 0 ? (
          <div className="py-6 text-center text-[length:var(--text-caption)] text-[color:var(--text-3)]">
            {AR_MESSAGES.dropdown.noResults}
          </div>
        ) : (
          <div
            style={{
              height: `${virtualizer.getTotalSize()}px`,
              width: '100%',
              position: 'relative',
            }}
          >
            {virtualizer.getVirtualItems().map((vRow) => {
              const opt = filtered[vRow.index];
              if (!opt) return null;
              const checked = selectedSet.has(opt.value);
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={checked}
                  onClick={() => toggleValue(opt.value)}
                  style={{
                    position: 'absolute',
                    top: 0,
                    insetInlineStart: 0,
                    width: '100%',
                    height: `${vRow.size}px`,
                    transform: `translateY(${vRow.start}px)`,
                    backgroundColor: checked ? 'var(--accent-soft)' : 'transparent',
                  }}
                  className="squircle-sm px-2.5 flex items-center gap-2.5 text-start text-[length:var(--text-body)] text-[color:var(--text)]"
                >
                  <span
                    style={{
                      borderColor: checked ? 'var(--accent)' : 'var(--separator-strong)',
                      backgroundColor: checked ? 'var(--accent)' : 'transparent',
                      color: 'var(--accent-fg)',
                    }}
                    className="w-4 h-4 rounded-[5px] border flex items-center justify-center shrink-0"
                  >
                    {checked && <Check className="w-3 h-3" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">
                      <HighlightMatch text={opt.label} query={query} />
                    </div>
                    {opt.subtitle && (
                      <div className="truncate text-[length:var(--text-caption)] text-[color:var(--text-3)]">
                        {opt.subtitle}
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <TriggerFieldShell id={id} label={label} error={error} helperText={helperText} disabled={disabled}>
      <DropdownSurface
        open={open}
        onOpenChange={setOpen}
        isSheet={isSheet}
        title={label ?? placeholder}
        trigger={triggerNode}
        content={panelContent}
        onEscapeReturnFocus={() => triggerRef.current?.focus()}
      />
    </TriggerFieldShell>
  );
};
