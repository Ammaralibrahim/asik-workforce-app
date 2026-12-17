'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import {
  Search,
  HardHat,
  Truck,
  ClipboardCheck,
  UsersRound,
  FileClock,
  ArrowRight,
  Clock,
  Loader2,
  AlertCircle,
  RotateCw,
  X,
  Command,
} from 'lucide-react';
import { apiFetch, classifyErrorPresentation, throwApiError } from '@/lib/client-api';
import { CACHE_POLICY } from '@/lib/cache-policy';
import { useAppStore } from '@/stores/app-store';
import { usePermissions } from '@/hooks/use-permissions';
import { cn } from '@/lib/utils';
import type {
  GlobalSearchCategory,
  GlobalSearchResponseDTO,
  GlobalSearchResultItemDTO,
} from '@/types/domain';

const CATEGORY_META: Array<{
  key: 'all' | GlobalSearchCategory;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { key: 'all', label: 'All', icon: Search },
  { key: 'workers', label: 'Workers', icon: HardHat },
  { key: 'machinery', label: 'Machinery', icon: Truck },
  { key: 'attendance', label: 'Attendance', icon: ClipboardCheck },
  { key: 'distribution', label: 'Distribution', icon: UsersRound },
  { key: 'machinery_records', label: 'Records & Timesheets', icon: FileClock },
];

const QUICK_SUGGESTIONS = ['ASIK', 'أحمد', 'EXC', 'Crane', 'Timesheet'];

function getRecentStorageKey(userId?: string): string {
  return `asik_recent_search_v1:${userId || 'anon'}`;
}

function readRecentSearches(userId?: string): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(getRecentStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === 'string').slice(0, 6)
      : [];
  } catch {
    return [];
  }
}

function saveRecentSearch(userId: string | undefined, query: string): string[] {
  const trimmed = query.trim();
  if (!trimmed || typeof window === 'undefined') return [];
  const prev = readRecentSearches(userId).filter(
    (q) => q.toLowerCase() !== trimmed.toLowerCase()
  );
  const next = [trimmed, ...prev].slice(0, 6);
  try {
    window.localStorage.setItem(getRecentStorageKey(userId), JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  return next;
}

export function GlobalSearchDialog() {
  const router = useRouter();
  const user = useAppStore((s) => s.user);
  const setOperationalDate = useAppStore((s) => s.setOperationalDate);
  const { canAny } = usePermissions();

  const [open, setOpen] = useState(false);
  const [rawInput, setRawInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [category, setCategory] = useState<'all' | GlobalSearchCategory>('all');
  const [activeIndex, setActiveIndex] = useState(0);
  const [recentSearches, setRecentSearches] = useState<string[]>([]);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const canSearchAny = canAny([
    'workforce.workers.view',
    'machinery.fleet.view',
    'workforce.attendance.view',
    'workforce.distribution.view',
    'machinery.daily.view',
    'machinery.timesheets.view',
  ]);

  const openDialog = useCallback(() => {
    setRecentSearches(readRecentSearches(user?.userId));
    setOpen(true);
    setTimeout(() => {
      inputRef.current?.focus();
    }, 10);
  }, [user?.userId]);

  // Global Ctrl+K / Cmd+K shortcut
  useEffect(() => {
    if (!canSearchAny) return;
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (open) {
          setOpen(false);
        } else {
          openDialog();
        }
      } else if (e.key === 'Escape' && open) {
        e.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [canSearchAny, open, openDialog]);

  // Debounce input at 220ms
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(rawInput.trim());
    }, 220);
    return () => clearTimeout(timer);
  }, [rawInput]);

  const searchQuery = useQuery({
    queryKey: ['global-search', debouncedQuery, category],
    enabled: open && canSearchAny && debouncedQuery.length >= 1,
    staleTime: CACHE_POLICY.globalSearch.staleTime,
    gcTime: CACHE_POLICY.globalSearch.gcTime,
    queryFn: async ({ signal }) => {
      const qs = new URLSearchParams({
        q: debouncedQuery,
        category,
        limit: '6',
      });
      const res = await apiFetch<GlobalSearchResponseDTO>(`/api/search?${qs.toString()}`, {
        signal,
      });
      if (!res.ok || !res.data) {
        throwApiError(res, 'Unable to run global search.');
      }
      return res.data;
    },
  });

  const flattenedItems = useMemo(() => {
    if (!searchQuery.data) return [] as GlobalSearchResultItemDTO[];
    const list: GlobalSearchResultItemDTO[] = [];
    const order: GlobalSearchCategory[] = [
      'workers',
      'machinery',
      'attendance',
      'distribution',
      'machinery_records',
    ];
    for (const cat of order) {
      if (category !== 'all' && category !== cat) continue;
      const items = searchQuery.data.groups[cat] || [];
      list.push(...items);
    }
    return list;
  }, [searchQuery.data, category]);

  const itemIndexMap = useMemo(() => {
    const map = new Map<string, number>();
    if (!searchQuery.data) return map;
    let idx = 0;
    const order: GlobalSearchCategory[] = [
      'workers',
      'machinery',
      'attendance',
      'distribution',
      'machinery_records',
    ];
    for (const cat of order) {
      if (category !== 'all' && category !== cat) continue;
      const items = searchQuery.data.groups[cat] || [];
      for (const item of items) {
        map.set(`${cat}:${item.id}`, idx);
        idx += 1;
      }
    }
    return map;
  }, [searchQuery.data, category]);

  const safeActiveIndex =
    flattenedItems.length > 0 ? Math.min(activeIndex, flattenedItems.length - 1) : 0;

  const handleSelectItem = useCallback(
    (item: GlobalSearchResultItemDTO) => {
      if (debouncedQuery) {
        setRecentSearches(saveRecentSearch(user?.userId, debouncedQuery));
      }
      if (item.operationalDate) {
        setOperationalDate(item.operationalDate);
      }
      setOpen(false);
      router.push(item.href);
    },
    [debouncedQuery, router, setOperationalDate, user?.userId]
  );

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (flattenedItems.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((safeActiveIndex + 1) % flattenedItems.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((safeActiveIndex - 1 + flattenedItems.length) % flattenedItems.length);
    } else if (e.key === 'Enter') {
      const selected = flattenedItems[safeActiveIndex];
      if (selected) {
        e.preventDefault();
        handleSelectItem(selected);
      }
    }
  };

  useEffect(() => {
    if (!listRef.current) return;
    const el = listRef.current.querySelector<HTMLElement>(`[data-result-index="${safeActiveIndex}"]`);
    if (el) {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [safeActiveIndex]);

  if (!canSearchAny) return null;

  const allowedSet = new Set(searchQuery.data?.allowedCategories ?? []);
  const errPresentation = searchQuery.isError
    ? classifyErrorPresentation(
        searchQuery.error,
        'Search failed',
        'Could not complete operational search.'
      )
    : null;

  return (
    <>
      <button
        type="button"
        onClick={openDialog}
        aria-label="Open global operational search"
        className="inline-flex h-8 w-8 items-center justify-center gap-2 rounded-md border border-white/[0.08] bg-[#161920] text-xs text-zinc-400 transition-colors hover:border-white/[0.16] hover:bg-white/[0.05] hover:text-zinc-200 md:w-auto md:px-2.5 whitespace-nowrap"
      >
        <Search className="h-3.5 w-3.5 text-zinc-400" />
        <span className="hidden md:inline">Search...</span>
        <span className="hidden lg:inline-flex items-center gap-0.5 rounded border border-white/[0.08] bg-[#0c0e12] px-1.5 py-0.5 font-mono text-[10px] text-zinc-500">
          <Command className="h-2.5 w-2.5" />K
        </span>
      </button>

      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/75 p-2.5 pt-4 backdrop-blur-xs sm:p-6 sm:pt-[11vh]"
          role="dialog"
          aria-modal="true"
          aria-label="Global operational search"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <div
            className="flex w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-white/[0.1] bg-[#111318] shadow-2xl"
            onKeyDown={handleKeyDown}
          >
            {/* Search Input Header */}
            <div className="flex items-center gap-2 border-b border-white/[0.08] px-3.5 py-2.5 sm:px-4 sm:py-3">
              {searchQuery.isFetching ? (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-violet-400" />
              ) : (
                <Search className="h-4 w-4 shrink-0 text-zinc-400" />
              )}
              <input
                ref={inputRef}
                type="text"
                dir="auto"
                value={rawInput}
                onChange={(e) => {
                  setRawInput(e.target.value);
                  setActiveIndex(0);
                }}
                placeholder="Search workers (Arabic/English), machinery, dates (YYYY-MM-DD), timesheets..."
                className="w-full bg-transparent text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
              />
              {rawInput ? (
                <button
                  type="button"
                  onClick={() => {
                    setRawInput('');
                    setDebouncedQuery('');
                    setActiveIndex(0);
                    inputRef.current?.focus();
                  }}
                  aria-label="Clear search query"
                  className="rounded p-1 text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded border border-white/[0.08] bg-[#161920] px-2 py-0.5 font-mono text-[10px] text-zinc-400 hover:text-zinc-200"
              >
                ESC
              </button>
            </div>

            {/* Category Tabs */}
            <div className="flex items-center gap-1 overflow-x-auto border-b border-white/[0.08] bg-[#0c0e12] px-3 py-2">
              {CATEGORY_META.map((cat) => {
                if (
                  cat.key !== 'all' &&
                  searchQuery.data &&
                  !allowedSet.has(cat.key)
                ) {
                  return null;
                }
                const Icon = cat.icon;
                const active = category === cat.key;
                const count =
                  cat.key === 'all'
                    ? searchQuery.data?.totalCount
                    : searchQuery.data?.groups[cat.key]?.length;
                return (
                  <button
                    key={cat.key}
                    type="button"
                    onClick={() => {
                      setCategory(cat.key);
                      setActiveIndex(0);
                    }}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors',
                      active
                        ? 'bg-violet-500/20 text-violet-200 border border-violet-500/35'
                        : 'border border-transparent text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-200'
                    )}
                  >
                    <Icon className="h-3 w-3" />
                    <span>{cat.label}</span>
                    {typeof count === 'number' && debouncedQuery ? (
                      <span className="font-mono-tabular text-[11px] opacity-75">
                        {count}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>

            {/* Results Body */}
            <div
              ref={listRef}
              className="max-h-[58vh] overflow-y-auto p-3"
            >
              {!debouncedQuery ? (
                <div className="space-y-4 py-1">
                  {recentSearches.length > 0 ? (
                    <div>
                      <div className="mb-2 flex items-center justify-between px-1">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                          Recent Searches
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            if (typeof window !== 'undefined') {
                              window.localStorage.removeItem(getRecentStorageKey(user?.userId));
                            }
                            setRecentSearches([]);
                          }}
                          className="text-[11px] text-zinc-500 hover:text-zinc-300"
                        >
                          Clear history
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {recentSearches.map((q) => (
                          <button
                            key={q}
                            type="button"
                            onClick={() => setRawInput(q)}
                            className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#161920] px-2.5 py-1 text-xs text-zinc-300 hover:border-white/[0.16] hover:text-zinc-100"
                          >
                            <Clock className="h-3 w-3 text-zinc-500" />
                            <span dir="auto">{q}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  <div>
                    <div className="mb-2 px-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                      Quick Operational Queries
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {QUICK_SUGGESTIONS.map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => setRawInput(s)}
                          className="rounded-md border border-white/[0.08] bg-[#161920] px-2.5 py-1 text-xs text-zinc-300 hover:border-violet-500/40 hover:text-violet-200"
                        >
                          <span dir="auto">{s}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ) : searchQuery.isLoading ? (
                <div className="space-y-2 py-2">
                  {[1, 2, 3, 4].map((idx) => (
                    <div
                      key={idx}
                      className="h-12 animate-pulse rounded-md border border-white/[0.05] bg-[#161920]"
                    />
                  ))}
                </div>
              ) : errPresentation ? (
                <div className="rounded-md border border-rose-500/30 bg-rose-500/10 p-4 text-xs">
                  <div className="flex items-start gap-2.5">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                    <div className="flex-1">
                      <div className="font-semibold text-rose-200">
                        {errPresentation.title}
                      </div>
                      <p className="mt-0.5 text-rose-300/90">
                        {errPresentation.message}
                      </p>
                      <button
                        type="button"
                        onClick={() => void searchQuery.refetch()}
                        className="mt-2.5 inline-flex items-center gap-1.5 rounded-md border border-rose-400/30 bg-rose-500/15 px-2.5 py-1 font-medium text-rose-200 hover:bg-rose-500/25"
                      >
                        <RotateCw className="h-3 w-3" />
                        Retry Search
                      </button>
                    </div>
                  </div>
                </div>
              ) : flattenedItems.length === 0 ? (
                <div className="py-10 text-center">
                  <p className="text-sm font-medium text-zinc-300">
                    No matching records for &ldquo;{debouncedQuery}&rdquo;
                  </p>
                  <p className="mt-1 text-xs text-zinc-500">
                    Try an Arabic or Latin worker name, equipment code, company name, or YYYY-MM-DD date.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {CATEGORY_META.filter((c) => c.key !== 'all').map((cat) => {
                    const catKey = cat.key as GlobalSearchCategory;
                    if (category !== 'all' && category !== catKey) return null;
                    const groupItems = searchQuery.data?.groups[catKey] ?? [];
                    if (groupItems.length === 0) return null;
                    const CatIcon = cat.icon;

                    return (
                      <div key={catKey}>
                        <div className="mb-1.5 flex items-center justify-between px-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                          <span className="inline-flex items-center gap-1.5">
                            <CatIcon className="h-3 w-3 text-zinc-500" />
                            {cat.label}
                          </span>
                          <span className="font-mono-tabular">
                            {groupItems.length}
                          </span>
                        </div>
                        <div className="space-y-1">
                          {groupItems.map((item) => {
                            const idx = itemIndexMap.get(`${catKey}:${item.id}`) ?? 0;
                            const selected = safeActiveIndex === idx;
                            return (
                              <button
                                key={item.id}
                                type="button"
                                data-result-index={idx}
                                onMouseEnter={() => setActiveIndex(idx)}
                                onClick={() => handleSelectItem(item)}
                                className={cn(
                                  'flex w-full items-center justify-between gap-3 rounded-md border px-3 py-2 text-left transition-colors',
                                  selected
                                    ? 'border-violet-500/45 bg-violet-500/15'
                                    : 'border-white/[0.06] bg-[#161920]/70 hover:border-white/[0.12] hover:bg-[#161920]'
                                )}
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-2">
                                    <span
                                      dir="auto"
                                      className="truncate text-sm font-medium text-zinc-100"
                                    >
                                      {item.title}
                                    </span>
                                    {item.identifier ? (
                                      <span className="font-mono-tabular text-[11px] text-violet-300">
                                        {item.identifier}
                                      </span>
                                    ) : null}
                                  </div>
                                  <div
                                    dir="auto"
                                    className="mt-0.5 truncate text-xs text-zinc-400"
                                  >
                                    {item.subtitle}
                                    {item.operationalDate
                                      ? ` · ${item.operationalDate}`
                                      : ''}
                                    {item.statusLabel ? ` · ${item.statusLabel}` : ''}
                                  </div>
                                </div>
                                <ArrowRight
                                  className={cn(
                                    'h-3.5 w-3.5 shrink-0',
                                    selected ? 'text-violet-300' : 'text-zinc-600'
                                  )}
                                />
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Footer Shortcuts */}
            <div className="flex items-center justify-between border-t border-white/[0.08] bg-[#0c0e12] px-4 py-2 text-[11px] text-zinc-500">
              <span>Arrow keys to navigate · Enter to open</span>
              <span>RBAC-scoped live operational index</span>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
