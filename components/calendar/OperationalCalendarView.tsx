'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  Calendar as CalendarIcon,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  FileCheck2,
  Filter,
  Languages,
  Layers,
  Loader2,
  RotateCw,
  Truck,
  Users,
  X,
} from 'lucide-react';
import { apiFetch, classifyErrorPresentation, throwApiError } from '@/lib/client-api';
import { CACHE_POLICY } from '@/lib/cache-policy';
import { getDamascusToday, getWeekDates, isValidDateString, shiftDateString } from '@/lib/timezone';
import { useAppStore } from '@/stores/app-store';
import { usePermissions } from '@/hooks/use-permissions';
import { SavedFilterBar } from '@/components/filters/SavedFilterBar';
import { cn } from '@/lib/utils';
import type {
  CalendarAgendaDayDTO,
  CalendarCategoryFilter,
  CalendarDayDetailsDTO,
  CalendarDaySummaryDTO,
  CalendarViewMode,
} from '@/types/domain';
import {
  CALENDAR_COPY,
  formatCalendarCompactDate,
  formatCalendarFullDate,
  formatCalendarMonthHeading,
  formatMinutesToHHMM,
  getMonthGridBounds,
  shiftCalendarMonth,
  type CalendarLocale,
} from './calendar-i18n';
import { CalendarDayDrawer } from './CalendarDayDrawer';

interface CalendarRangeResponse {
  startDate: string;
  endDate: string;
  permissions: {
    attendance: boolean;
    distribution: boolean;
    machinery: boolean;
    timesheets: boolean;
  };
  days: CalendarDaySummaryDTO[];
}

interface CalendarAgendaResponse {
  items: CalendarAgendaDayDTO[];
  nextCursor: string | null;
  totalMatchingDays: number;
}

const ALL_CATEGORIES: CalendarCategoryFilter[] = [
  'attendance',
  'distribution',
  'machinery',
  'incomplete',
  'review',
];

export function OperationalCalendarView() {
  const router = useRouter();
  const todayStr = getDamascusToday();
  const globalDate = useAppStore((s) => s.operationalDate);
  const setOperationalDate = useAppStore((s) => s.setOperationalDate);
  const { canAny } = usePermissions();

  const canAccessCalendar = canAny([
    'dashboard.overview.view',
    'workforce.attendance.view',
    'workforce.distribution.view',
    'machinery.daily.view',
    'machinery.timesheets.view',
    'machinery.timesheets.review',
  ]);

  const [locale, setLocale] = useState<CalendarLocale>('en');
  const [view, setView] = useState<CalendarViewMode>('month');
  const [selectedDate, setSelectedDate] = useState<string>(globalDate || todayStr);
  const [anchorDate, setAnchorDate] = useState<string>(globalDate || todayStr);
  const [categories, setCategories] = useState<CalendarCategoryFilter[]>([]);
  const [incompleteOnly, setIncompleteOnly] = useState(false);
  const [reviewOnly, setReviewOnly] = useState(false);

  // Separate desktop pinned inspector from mobile bottom-sheet so mobile never auto-blocks the calendar on initial render
  const [desktopDrawerOpen, setDesktopDrawerOpen] = useState<boolean>(true);
  const [mobileSheetOpen, setMobileSheetOpen] = useState<boolean>(false);
  const [filterPopoverOpen, setFilterPopoverOpen] = useState(false);

  const [agendaBatch, setAgendaBatch] = useState<{
    scopeKey: string;
    cursor: string | null;
    prevItems: CalendarAgendaDayDTO[];
  }>({
    scopeKey: '',
    cursor: null,
    prevItems: [],
  });

  const filterPopoverRef = useRef<HTMLDivElement | null>(null);
  const copy = CALENDAR_COPY[locale];

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const timer = setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      const urlDate = params.get('date');
      const urlView = params.get('view');
      const urlLang = params.get('lang');
      if (urlDate && isValidDateString(urlDate)) {
        setSelectedDate(urlDate);
        setAnchorDate(urlDate);
      }
      if (
        urlView === 'month' ||
        urlView === 'week' ||
        urlView === 'day' ||
        urlView === 'agenda'
      ) {
        setView(urlView);
      }
      if (urlLang === 'ar' || urlLang === 'en') {
        setLocale(urlLang);
      }
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!filterPopoverOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (
        filterPopoverRef.current &&
        !filterPopoverRef.current.contains(e.target as Node)
      ) {
        setFilterPopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [filterPopoverOpen]);

  const monthBounds = useMemo(() => getMonthGridBounds(anchorDate), [anchorDate]);
  const weekBounds = useMemo(() => getWeekDates(anchorDate, 6), [anchorDate]);

  const activeRange = useMemo(() => {
    if (view === 'week') {
      return { startDate: weekBounds.weekStartDate, endDate: weekBounds.weekEndDate };
    }
    if (view === 'day') {
      return { startDate: selectedDate, endDate: selectedDate };
    }
    if (view === 'agenda') {
      const end = monthBounds.monthEnd < todayStr ? monthBounds.monthEnd : todayStr;
      return { startDate: shiftDateString(end, -44), endDate: end };
    }
    return { startDate: monthBounds.gridStart, endDate: monthBounds.gridEnd };
  }, [view, weekBounds, selectedDate, monthBounds, todayStr]);

  const categoriesParam = useMemo(() => categories.join(','), [categories]);
  const agendaScopeKey = `${activeRange.startDate}|${activeRange.endDate}|${categoriesParam}|${incompleteOnly}|${reviewOnly}`;
  const agendaCursor =
    agendaBatch.scopeKey === agendaScopeKey ? agendaBatch.cursor : null;

  const rangeQuery = useQuery({
    queryKey: [
      'calendar-range',
      activeRange.startDate,
      activeRange.endDate,
      categoriesParam,
      incompleteOnly,
      reviewOnly,
    ],
    enabled: canAccessCalendar && (view === 'month' || view === 'week'),
    staleTime: CACHE_POLICY.operationalCalendar.staleTime,
    gcTime: CACHE_POLICY.operationalCalendar.gcTime,
    placeholderData: (prev) => prev,
    queryFn: async () => {
      const qs = new URLSearchParams({
        startDate: activeRange.startDate,
        endDate: activeRange.endDate,
        ...(categoriesParam ? { categories: categoriesParam } : {}),
        ...(incompleteOnly ? { incompleteOnly: 'true' } : {}),
        ...(reviewOnly ? { reviewOnly: 'true' } : {}),
      });
      const res = await apiFetch<CalendarRangeResponse>(
        `/api/calendar?${qs.toString()}`
      );
      if (!res.ok || !res.data) {
        throwApiError(res, 'Failed to load operational calendar data.');
      }
      return res.data;
    },
  });

  const dayDossierQuery = useQuery({
    queryKey: ['calendar-day', selectedDate],
    enabled: canAccessCalendar && view === 'day',
    staleTime: CACHE_POLICY.operationalCalendar.staleTime,
    gcTime: CACHE_POLICY.operationalCalendar.gcTime,
    queryFn: async () => {
      const res = await apiFetch<CalendarDayDetailsDTO>(
        `/api/calendar/day?date=${encodeURIComponent(selectedDate)}`
      );
      if (!res.ok || !res.data) {
        throwApiError(res, 'Failed to load daily operational dossier.');
      }
      return res.data;
    },
  });

  const agendaQuery = useQuery({
    queryKey: [
      'calendar-agenda',
      activeRange.startDate,
      activeRange.endDate,
      agendaCursor,
      categoriesParam,
      incompleteOnly,
      reviewOnly,
    ],
    enabled: canAccessCalendar && view === 'agenda',
    staleTime: CACHE_POLICY.operationalCalendar.staleTime,
    gcTime: CACHE_POLICY.operationalCalendar.gcTime,
    queryFn: async () => {
      const qs = new URLSearchParams({
        startDate: activeRange.startDate,
        endDate: activeRange.endDate,
        limit: '10',
        ...(agendaCursor ? { cursor: agendaCursor } : {}),
        ...(categoriesParam ? { categories: categoriesParam } : {}),
        ...(incompleteOnly ? { incompleteOnly: 'true' } : {}),
        ...(reviewOnly ? { reviewOnly: 'true' } : {}),
      });
      const res = await apiFetch<CalendarAgendaResponse>(
        `/api/calendar/agenda?${qs.toString()}`
      );
      if (!res.ok || !res.data) {
        throwApiError(res, 'Failed to load operational agenda feed.');
      }
      return res.data;
    },
  });

  const agendaPages = useMemo(() => {
    const prior =
      agendaBatch.scopeKey === agendaScopeKey ? agendaBatch.prevItems : [];
    const current = agendaQuery.data?.items ?? [];
    if (prior.length === 0) return current;
    const seen = new Set(prior.map((d) => d.date));
    return [...prior, ...current.filter((d) => !seen.has(d.date))];
  }, [agendaBatch, agendaScopeKey, agendaQuery.data?.items]);

  const agendaNextCursor = agendaQuery.data?.nextCursor ?? null;
  const agendaTotal = agendaQuery.data?.totalMatchingDays ?? agendaPages.length;

  const navigatePeriod = useCallback(
    (direction: -1 | 1) => {
      if (view === 'month' || view === 'agenda') {
        const nextAnchor = shiftCalendarMonth(anchorDate, direction);
        setAnchorDate(nextAnchor);
      } else if (view === 'week') {
        const nextAnchor = shiftDateString(anchorDate, direction * 7);
        setAnchorDate(nextAnchor);
        setSelectedDate(nextAnchor);
      } else {
        const nextDay = shiftDateString(selectedDate, direction);
        setSelectedDate(nextDay);
        setAnchorDate(nextDay);
      }
    },
    [view, anchorDate, selectedDate]
  );

  const jumpToToday = () => {
    setAnchorDate(todayStr);
    setSelectedDate(todayStr);
  };

  const handleSelectDate = (date: string, openMobileInspector = false) => {
    setSelectedDate(date);
    setAnchorDate(date);
    setDesktopDrawerOpen(true);
    if (openMobileInspector) {
      setMobileSheetOpen(true);
    }
  };

  const toggleCategory = (cat: CalendarCategoryFilter) => {
    setCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
    );
  };

  const resetAllFilters = () => {
    setCategories([]);
    setIncompleteOnly(false);
    setReviewOnly(false);
  };

  const currentFilterConfig = useMemo(
    () => ({
      view,
      categories,
      incompleteOnly,
      reviewOnly,
    }),
    [view, categories, incompleteOnly, reviewOnly]
  );

  const hasActiveFilters =
    categories.length > 0 || incompleteOnly || reviewOnly;

  const applySavedFilter = (config: Record<string, unknown>) => {
    if (
      config.view === 'month' ||
      config.view === 'week' ||
      config.view === 'day' ||
      config.view === 'agenda'
    ) {
      setView(config.view);
    }
    if (Array.isArray(config.categories)) {
      setCategories(
        config.categories.filter((c): c is CalendarCategoryFilter =>
          ALL_CATEGORIES.includes(c as CalendarCategoryFilter)
        )
      );
    } else {
      setCategories([]);
    }
    setIncompleteOnly(Boolean(config.incompleteOnly));
    setReviewOnly(Boolean(config.reviewOnly));
  };

  const handleNavigateModule = (href: string, opDate?: string) => {
    if (opDate && isValidDateString(opDate)) {
      setOperationalDate(opDate);
    }
    router.push(href);
  };

  const periodStats = useMemo(() => {
    const days = rangeQuery.data?.days ?? [];
    const scoped =
      view === 'month'
        ? days.filter(
            (d) =>
              d.date >= monthBounds.monthStart && d.date <= monthBounds.monthEnd
          )
        : days;
    let activeDays = 0;
    let totalMachineryShifts = 0;
    let incompleteAlerts = 0;
    let reviewDays = 0;
    for (const d of scoped) {
      if (d.hasAnyActivityRecord) activeDays += 1;
      if (d.machinery) totalMachineryShifts += d.machinery.totalLogged;
      incompleteAlerts += d.incompleteTotal;
      if (d.requiresReview) reviewDays += 1;
    }
    return { activeDays, totalMachineryShifts, incompleteAlerts, reviewDays };
  }, [rangeQuery.data?.days, view, monthBounds.monthStart, monthBounds.monthEnd]);

  const activeQueryRefetch = () => {
    if (view === 'day') return void dayDossierQuery.refetch();
    if (view === 'agenda') return void agendaQuery.refetch();
    return void rangeQuery.refetch();
  };

  const isFetchingActive =
    view === 'day'
      ? dayDossierQuery.isFetching
      : view === 'agenda'
        ? agendaQuery.isFetching
        : rangeQuery.isFetching;

  const activeError =
    view === 'day'
      ? dayDossierQuery.isError
        ? dayDossierQuery.error
        : null
      : view === 'agenda'
        ? agendaQuery.isError
          ? agendaQuery.error
          : null
        : rangeQuery.isError
          ? rangeQuery.error
          : null;

  const errInfo = activeError
    ? classifyErrorPresentation(
        activeError,
        'Unable to load calendar records',
        'Could not fetch operational calendar records.'
      )
    : null;

  if (!canAccessCalendar) {
    return (
      <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-5 text-sm text-rose-200">
        Access denied. Your account does not have view permissions for operational calendar modules.
      </div>
    );
  }

  const PrevIcon = locale === 'ar' ? ChevronRight : ChevronLeft;
  const NextIcon = locale === 'ar' ? ChevronLeft : ChevronRight;

  const periodHeading =
    view === 'day'
      ? formatCalendarFullDate(selectedDate, locale)
      : view === 'week'
        ? `${formatCalendarCompactDate(weekBounds.weekStartDate, locale)} – ${formatCalendarCompactDate(weekBounds.weekEndDate, locale)}`
        : formatCalendarMonthHeading(anchorDate, locale);

  const dayMap = new Map((rangeQuery.data?.days ?? []).map((d) => [d.date, d]));
  const selectedDaySummary = dayMap.get(selectedDate);

  return (
    <section
      dir={copy.dir}
      className={cn(
        'space-y-3.5 sm:space-y-4',
        locale === 'ar' ? 'font-arabic' : ''
      )}
    >
      {/* Top Operational Calendar Command Panel */}
      <div className="rounded-lg border border-white/[0.08] bg-[#111318] p-3.5 sm:p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-violet-500/35 bg-violet-500/15 text-violet-300">
              <CalendarDays className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h1 className="font-display truncate text-base font-semibold tracking-tight text-zinc-100 sm:text-lg">
                {copy.title}
              </h1>
              <p className="truncate text-[11px] text-zinc-400">{copy.subtitle}</p>
            </div>
          </div>

          {/* Language, View Switcher & Refresh */}
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            {/* Segmented EN / عربي toggle */}
            <div className="inline-flex h-8 items-center rounded-md border border-white/[0.08] bg-[#161920] p-0.5">
              <button
                type="button"
                onClick={() => setLocale('en')}
                className={cn(
                  'inline-flex h-7 items-center gap-1 rounded px-2 text-xs font-medium transition-colors',
                  locale === 'en'
                    ? 'bg-violet-600 text-white'
                    : 'text-zinc-400 hover:text-zinc-100'
                )}
              >
                <Languages className="h-3 w-3" />
                EN
              </button>
              <button
                type="button"
                onClick={() => setLocale('ar')}
                className={cn(
                  'h-7 rounded px-2 text-xs font-medium transition-colors',
                  locale === 'ar'
                    ? 'bg-violet-600 text-white'
                    : 'text-zinc-400 hover:text-zinc-100'
                )}
              >
                عربي
              </button>
            </div>

            {/* Segmented View Switcher */}
            <div className="inline-flex h-8 items-center rounded-md border border-white/[0.08] bg-[#161920] p-0.5">
              {(['month', 'week', 'day', 'agenda'] as CalendarViewMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setView(mode)}
                  className={cn(
                    'h-7 rounded px-2 text-xs font-medium transition-colors whitespace-nowrap sm:px-2.5',
                    view === mode
                      ? 'border border-violet-500/40 bg-violet-500/25 text-violet-100'
                      : 'border border-transparent text-zinc-400 hover:text-zinc-200'
                  )}
                >
                  {copy.views[mode]}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={isFetchingActive}
              onClick={activeQueryRefetch}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#161920] px-2.5 text-xs font-medium text-zinc-300 hover:border-white/[0.16] hover:text-zinc-100 disabled:opacity-50"
            >
              <RotateCw
                className={cn(
                  'h-3.5 w-3.5',
                  isFetchingActive && 'animate-spin text-violet-400'
                )}
              />
              <span className="hidden sm:inline">{copy.refresh}</span>
            </button>
          </div>
        </div>

        {/* Navigation Row & Filters */}
        <div className="mt-3 flex flex-col gap-2.5 border-t border-white/[0.08] pt-3 lg:flex-row lg:items-center lg:justify-between">
          {/* Period Navigator */}
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <div className="inline-flex h-8 items-center rounded-md border border-white/[0.08] bg-[#161920]">
              <button
                type="button"
                onClick={() => navigatePeriod(-1)}
                aria-label="Previous period"
                className="flex h-full w-8 items-center justify-center border-e border-white/[0.08] text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-100"
              >
                <PrevIcon className="h-3.5 w-3.5" />
              </button>
              <div className="min-w-[138px] px-2.5 text-center text-xs font-semibold text-zinc-100 sm:min-w-[165px] sm:px-3">
                {periodHeading}
              </div>
              <button
                type="button"
                onClick={() => navigatePeriod(1)}
                aria-label="Next period"
                className="flex h-full w-8 items-center justify-center border-s border-white/[0.08] text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-100"
              >
                <NextIcon className="h-3.5 w-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={jumpToToday}
              className={cn(
                'h-8 rounded-md border px-2.5 text-xs font-medium transition-colors whitespace-nowrap sm:px-3',
                selectedDate === todayStr && anchorDate.slice(0, 7) === todayStr.slice(0, 7)
                  ? 'border-violet-500/40 bg-violet-500/15 text-violet-200'
                  : 'border-white/[0.08] bg-[#161920] text-zinc-300 hover:border-white/[0.16] hover:text-zinc-100'
              )}
            >
              {copy.today}
            </button>

            <label className="inline-flex h-8 items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#161920] px-2 text-xs text-zinc-300">
              <CalendarIcon className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => {
                  if (e.target.value && isValidDateString(e.target.value)) {
                    setSelectedDate(e.target.value);
                    setAnchorDate(e.target.value);
                  }
                }}
                className="font-mono-tabular w-[112px] bg-transparent text-xs text-zinc-100 focus:outline-none sm:w-auto"
              />
            </label>
          </div>

          {/* Multi-Category Filter Popover & Active Chips */}
          <div className="relative flex flex-wrap items-center gap-1.5" ref={filterPopoverRef}>
            <button
              type="button"
              onClick={() => setFilterPopoverOpen((p) => !p)}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors whitespace-nowrap sm:px-3',
                hasActiveFilters
                  ? 'border-violet-500/45 bg-violet-500/20 text-violet-200'
                  : 'border-white/[0.08] bg-[#161920] text-zinc-300 hover:border-white/[0.16] hover:text-zinc-100'
              )}
            >
              <Filter className="h-3.5 w-3.5" />
              <span>{copy.filters}</span>
              {hasActiveFilters ? (
                <span className="font-mono-tabular text-[11px]">
                  ({categories.length + (incompleteOnly ? 1 : 0) + (reviewOnly ? 1 : 0)})
                </span>
              ) : null}
            </button>

            {filterPopoverOpen ? (
              <div
                className={cn(
                  'fixed inset-x-3 z-40 mt-1.5 rounded-lg border border-white/[0.1] bg-[#111318] p-3 shadow-2xl sm:inset-x-auto sm:absolute sm:top-full sm:w-72',
                  locale === 'ar' ? 'sm:left-0' : 'sm:right-0'
                )}
              >
                <div className="mb-2 flex items-center justify-between border-b border-white/[0.08] pb-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                    {copy.filters}
                  </span>
                  {hasActiveFilters ? (
                    <button
                      type="button"
                      onClick={resetAllFilters}
                      className="text-[11px] font-medium text-violet-300 hover:text-violet-200"
                    >
                      {copy.resetAll}
                    </button>
                  ) : null}
                </div>

                <div className="space-y-1">
                  {ALL_CATEGORIES.map((cat) => {
                    const checked = categories.includes(cat);
                    return (
                      <label
                        key={cat}
                        className="flex cursor-pointer items-center justify-between rounded px-2 py-1.5 text-xs text-zinc-200 hover:bg-white/[0.04]"
                      >
                        <span>{copy.categories[cat]}</span>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleCategory(cat)}
                          className="h-4 w-4 rounded border-white/20 bg-[#0c0e12] text-violet-600 focus:ring-violet-500"
                        />
                      </label>
                    );
                  })}
                </div>

                <div className="mt-2 space-y-1 border-t border-white/[0.08] pt-2">
                  <label className="flex cursor-pointer items-center justify-between rounded px-2 py-1 text-xs text-amber-200 hover:bg-white/[0.04]">
                    <span>{copy.incompleteOnly}</span>
                    <input
                      type="checkbox"
                      checked={incompleteOnly}
                      onChange={(e) => setIncompleteOnly(e.target.checked)}
                      className="h-4 w-4 rounded border-white/20 bg-[#0c0e12] text-amber-500 focus:ring-amber-500"
                    />
                  </label>
                  <label className="flex cursor-pointer items-center justify-between rounded px-2 py-1 text-xs text-violet-200 hover:bg-white/[0.04]">
                    <span>{copy.reviewOnly}</span>
                    <input
                      type="checkbox"
                      checked={reviewOnly}
                      onChange={(e) => setReviewOnly(e.target.checked)}
                      className="h-4 w-4 rounded border-white/20 bg-[#0c0e12] text-violet-500 focus:ring-violet-500"
                    />
                  </label>
                </div>
              </div>
            ) : null}

            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => toggleCategory(cat)}
                className="inline-flex h-7 items-center gap-1 rounded border border-violet-500/35 bg-violet-500/15 px-2 text-[11px] font-medium text-violet-200 hover:bg-violet-500/25"
              >
                <span>{copy.categories[cat]}</span>
                <X className="h-3 w-3" />
              </button>
            ))}
            {incompleteOnly ? (
              <button
                type="button"
                onClick={() => setIncompleteOnly(false)}
                className="inline-flex h-7 items-center gap-1 rounded border border-amber-500/35 bg-amber-500/15 px-2 text-[11px] font-medium text-amber-200 hover:bg-amber-500/25"
              >
                <span>{copy.incompleteOnly}</span>
                <X className="h-3 w-3" />
              </button>
            ) : null}
            {reviewOnly ? (
              <button
                type="button"
                onClick={() => setReviewOnly(false)}
                className="inline-flex h-7 items-center gap-1 rounded border border-sky-500/35 bg-sky-500/15 px-2 text-[11px] font-medium text-sky-200 hover:bg-sky-500/25"
              >
                <span>{copy.reviewOnly}</span>
                <X className="h-3 w-3" />
              </button>
            ) : null}
          </div>
        </div>

        {/* Saved Filter Presets + Compact Period KPI Strip */}
        <div className="mt-2.5 flex flex-col gap-2.5 border-t border-white/[0.06] pt-2.5">
          <SavedFilterBar
            module="calendar"
            compact
            currentConfig={currentFilterConfig}
            onApplyFilter={applySavedFilter}
            onResetFilters={resetAllFilters}
            hasActiveFilters={hasActiveFilters}
          />

          {(view === 'month' || view === 'week') && !rangeQuery.isLoading ? (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="flex items-center justify-between rounded-md border border-white/[0.07] bg-[#0c0e12] px-3 py-1.5">
                <span className="text-[11px] text-zinc-400">{copy.activeDaysMetric}</span>
                <span className="font-mono-tabular text-sm font-semibold text-zinc-100">
                  {periodStats.activeDays}
                </span>
              </div>
              <div className="flex items-center justify-between rounded-md border border-white/[0.07] bg-[#0c0e12] px-3 py-1.5">
                <span className="text-[11px] text-zinc-400">{copy.loggedMachineryMetric}</span>
                <span className="font-mono-tabular text-sm font-semibold text-zinc-100">
                  {periodStats.totalMachineryShifts}
                </span>
              </div>
              <div className="flex items-center justify-between rounded-md border border-white/[0.07] bg-[#0c0e12] px-3 py-1.5">
                <span className="text-[11px] text-zinc-400">{copy.incompleteAlertsMetric}</span>
                <span
                  className={cn(
                    'font-mono-tabular text-sm font-semibold',
                    periodStats.incompleteAlerts > 0 ? 'text-amber-300' : 'text-emerald-400'
                  )}
                >
                  {periodStats.incompleteAlerts}
                </span>
              </div>
              <div className="flex items-center justify-between rounded-md border border-white/[0.07] bg-[#0c0e12] px-3 py-1.5">
                <span className="text-[11px] text-zinc-400">{copy.reviewDaysMetric}</span>
                <span
                  className={cn(
                    'font-mono-tabular text-sm font-semibold',
                    periodStats.reviewDays > 0 ? 'text-violet-300' : 'text-zinc-200'
                  )}
                >
                  {periodStats.reviewDays}
                </span>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {/* Explicit Error Panel */}
      {errInfo ? (
        <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 p-4 text-xs">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <div className="flex-1">
              <div className="text-sm font-semibold text-rose-200">
                {errInfo.title}
              </div>
              <p className="mt-1 text-rose-300/90">{errInfo.message}</p>
              <button
                type="button"
                onClick={activeQueryRefetch}
                className="mt-3 inline-flex h-8 items-center gap-1.5 rounded-md border border-rose-400/35 bg-rose-500/15 px-3 font-medium text-rose-100 hover:bg-rose-500/25"
              >
                <RotateCw className="h-3.5 w-3.5" />
                {copy.retry}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Main Content + Desktop Contextual Side Inspector */}
      <div
        className={cn(
          'grid grid-cols-1 items-start gap-4',
          desktopDrawerOpen && view !== 'day' ? 'xl:grid-cols-[1fr_380px]' : ''
        )}
      >
        <div className="min-w-0">
          {/* MONTH VIEW */}
          {view === 'month' ? (
            rangeQuery.isLoading && !rangeQuery.data ? (
              <div className="grid grid-cols-7 gap-1.5 rounded-lg border border-white/[0.08] bg-[#111318] p-3">
                {Array.from({ length: 35 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-14 animate-pulse rounded-md border border-white/[0.05] bg-[#161920] md:h-24"
                  />
                ))}
              </div>
            ) : (
              <>
                {/* Mobile Month Matrix + Selected Day Card (< md) */}
                <div className="space-y-3 md:hidden">
                  <div className="overflow-hidden rounded-lg border border-white/[0.08] bg-[#111318]">
                    <div className="grid grid-cols-7 border-b border-white/[0.08] bg-[#0c0e12]">
                      {copy.weekdaysShort.map((wd) => (
                        <div
                          key={wd}
                          className="py-2 text-center text-[10px] font-semibold uppercase tracking-wider text-zinc-400"
                        >
                          {wd.slice(0, 3)}
                        </div>
                      ))}
                    </div>
                    <div className="grid grid-cols-7 gap-px bg-white/[0.05]">
                      {(rangeQuery.data?.days ?? []).map((day) => {
                        const inMonth =
                          day.date >= monthBounds.monthStart &&
                          day.date <= monthBounds.monthEnd;
                        const isToday = day.date === todayStr;
                        const isSelected = day.date === selectedDate;
                        const dayNum = Number(day.date.slice(8, 10));

                        return (
                          <button
                            key={day.date}
                            type="button"
                            onClick={() => handleSelectDate(day.date, false)}
                            className={cn(
                              'flex min-h-[46px] flex-col items-center justify-center gap-1 py-1.5 transition-colors focus:outline-none',
                              inMonth ? 'bg-[#111318]' : 'bg-[#0b0d11] opacity-45',
                              isSelected &&
                                'bg-violet-500/15 ring-1 ring-inset ring-violet-400',
                              !day.matchesFilters && 'opacity-30'
                            )}
                          >
                            <span
                              className={cn(
                                'font-mono-tabular flex h-6 w-6 items-center justify-center rounded text-xs font-semibold',
                                isToday
                                  ? 'bg-violet-600 text-white'
                                  : isSelected
                                    ? 'text-violet-200'
                                    : 'text-zinc-200'
                              )}
                            >
                              {dayNum}
                            </span>
                            <div className="flex h-1.5 items-center gap-0.5">
                              {day.hasAnyActivityRecord ? (
                                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                              ) : null}
                              {day.incompleteTotal > 0 ? (
                                <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
                              ) : null}
                              {day.requiresReview ? (
                                <span className="h-1.5 w-1.5 rounded-full bg-violet-400" />
                              ) : null}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Selected Day Operational Card (Mobile) */}
                  <div className="rounded-lg border border-white/[0.08] bg-[#111318] p-3.5">
                    <div className="flex items-start justify-between gap-2 border-b border-white/[0.07] pb-2.5">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono-tabular text-xs font-semibold text-violet-300">
                            {selectedDate}
                          </span>
                          {selectedDate === todayStr ? (
                            <span className="rounded bg-violet-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                              {copy.today}
                            </span>
                          ) : null}
                        </div>
                        <div className="mt-0.5 text-xs font-medium text-zinc-200">
                          {formatCalendarFullDate(selectedDate, locale)}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleSelectDate(selectedDate, true)}
                        className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md bg-violet-600 px-3 text-xs font-medium text-white hover:bg-violet-500"
                      >
                        <span>{copy.inspectDay}</span>
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    {!selectedDaySummary || !selectedDaySummary.hasAnyActivityRecord ? (
                      <div className="py-4 text-center text-xs text-zinc-500">
                        {copy.noActivity}
                      </div>
                    ) : (
                      <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
                        <div className="rounded border border-white/[0.06] bg-[#0c0e12] p-2">
                          <div className="text-[10px] text-zinc-400">{copy.tabs.attendance}</div>
                          <div className="font-mono-tabular mt-0.5 font-semibold text-emerald-300">
                            {selectedDaySummary.attendance
                              ? `${selectedDaySummary.attendance.present + selectedDaySummary.attendance.late}/${selectedDaySummary.attendance.totalRecorded}`
                              : '—'}
                          </div>
                        </div>
                        <div className="rounded border border-white/[0.06] bg-[#0c0e12] p-2">
                          <div className="text-[10px] text-zinc-400">{copy.tabs.distribution}</div>
                          <div className="font-mono-tabular mt-0.5 font-semibold text-sky-300">
                            {selectedDaySummary.distribution
                              ? `${selectedDaySummary.distribution.assignedCount}`
                              : '—'}
                          </div>
                        </div>
                        <div className="rounded border border-white/[0.06] bg-[#0c0e12] p-2">
                          <div className="text-[10px] text-zinc-400">{copy.tabs.machinery}</div>
                          <div className="font-mono-tabular mt-0.5 font-semibold text-violet-300">
                            {selectedDaySummary.machinery
                              ? formatMinutesToHHMM(selectedDaySummary.machinery.totalWorkingMinutes)
                              : '—'}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Desktop / Tablet 7-Column Month Grid (>= md) */}
                <div className="hidden overflow-hidden rounded-lg border border-white/[0.08] bg-[#111318] md:block">
                  <div className="grid grid-cols-7 border-b border-white/[0.08] bg-[#0c0e12]">
                    {copy.weekdaysShort.map((wd) => (
                      <div
                        key={wd}
                        className="px-2.5 py-2 text-center text-[11px] font-semibold uppercase tracking-wider text-zinc-400"
                      >
                        {wd}
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-7 gap-px bg-white/[0.06]">
                    {(rangeQuery.data?.days ?? []).map((day) => {
                      const inMonth =
                        day.date >= monthBounds.monthStart &&
                        day.date <= monthBounds.monthEnd;
                      const isToday = day.date === todayStr;
                      const isSelected = day.date === selectedDate;
                      const dayNum = Number(day.date.slice(8, 10));

                      return (
                        <button
                          key={day.date}
                          type="button"
                          onClick={() => handleSelectDate(day.date, true)}
                          className={cn(
                            'group relative flex min-h-[112px] flex-col justify-between p-2.5 text-start transition-colors focus:outline-none',
                            inMonth ? 'bg-[#111318]' : 'bg-[#0b0d11] opacity-55',
                            isSelected &&
                              'bg-violet-500/[0.09] ring-2 ring-inset ring-violet-500/80',
                            !isSelected && 'hover:bg-[#161920]',
                            !day.matchesFilters && 'opacity-30'
                          )}
                        >
                          <div className="flex w-full items-center justify-between gap-1">
                            <span
                              className={cn(
                                'font-mono-tabular inline-flex h-5.5 min-w-[22px] items-center justify-center rounded px-1 text-xs font-semibold',
                                isToday
                                  ? 'bg-violet-600 text-white'
                                  : inMonth
                                    ? 'text-zinc-200'
                                    : 'text-zinc-500'
                              )}
                            >
                              {dayNum}
                            </span>

                            {day.incompleteTotal > 0 ? (
                              <span
                                title={`${day.incompleteTotal} ${copy.incomplete}`}
                                className="font-mono-tabular inline-flex items-center gap-0.5 text-[11px] font-semibold text-amber-300"
                              >
                                <AlertTriangle className="h-3 w-3" />
                                {day.incompleteTotal}
                              </span>
                            ) : day.requiresReview ? (
                              <span
                                title={copy.needsReview}
                                className="inline-flex items-center text-[11px] text-violet-300"
                              >
                                <FileCheck2 className="h-3 w-3" />
                              </span>
                            ) : null}
                          </div>

                          <div className="mt-1.5 w-full space-y-1">
                            {!day.hasAnyActivityRecord ? (
                              <div className="pt-2 text-[10px] text-zinc-600">
                                {copy.noActivity}
                              </div>
                            ) : (
                              <>
                                {day.attendance ? (
                                  <div className="flex items-center justify-between gap-1 text-[11px] text-zinc-300">
                                    <span className="inline-flex items-center gap-1 truncate text-emerald-400">
                                      <Users className="h-3 w-3 shrink-0" />
                                      <span className="truncate">{copy.present}</span>
                                    </span>
                                    <span className="font-mono-tabular font-medium text-zinc-200">
                                      {day.attendance.present + day.attendance.late}/
                                      {day.attendance.totalRecorded}
                                    </span>
                                  </div>
                                ) : null}

                                {day.distribution ? (
                                  <div className="flex items-center justify-between gap-1 text-[11px] text-zinc-300">
                                    <span className="inline-flex items-center gap-1 truncate text-sky-400">
                                      <Layers className="h-3 w-3 shrink-0" />
                                      <span className="truncate">{copy.groups}</span>
                                    </span>
                                    <span className="font-mono-tabular font-medium text-zinc-200">
                                      {day.distribution.assignedCount}
                                      {(day.distribution.undistributedCount ?? 0) > 0 ? (
                                        <span className="text-amber-300">
                                          {' '}
                                          (-{day.distribution.undistributedCount})
                                        </span>
                                      ) : null}
                                    </span>
                                  </div>
                                ) : null}

                                {day.machinery ? (
                                  <div className="flex items-center justify-between gap-1 text-[11px] text-zinc-300">
                                    <span className="inline-flex items-center gap-1 truncate text-violet-400">
                                      <Truck className="h-3 w-3 shrink-0" />
                                      <span className="truncate">
                                        {day.machinery.workingCount}
                                      </span>
                                    </span>
                                    <span className="font-mono-tabular font-medium text-zinc-200">
                                      {formatMinutesToHHMM(day.machinery.totalWorkingMinutes)}
                                    </span>
                                  </div>
                                ) : null}
                              </>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )
          ) : null}

          {/* WEEK VIEW */}
          {view === 'week' ? (
            rangeQuery.isLoading && !rangeQuery.data ? (
              <div className="grid grid-cols-1 gap-2.5 md:grid-cols-7">
                {Array.from({ length: 7 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-56 animate-pulse rounded-lg border border-white/[0.05] bg-[#111318]"
                  />
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-7">
                {weekBounds.dates.map((dStr, idx) => {
                  const summary = dayMap.get(dStr);
                  const isToday = dStr === todayStr;
                  const isSelected = dStr === selectedDate;
                  return (
                    <div
                      key={dStr}
                      onClick={() => handleSelectDate(dStr, true)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleSelectDate(dStr, true);
                        }
                      }}
                      className={cn(
                        'flex cursor-pointer flex-col justify-between rounded-lg border p-3 transition-colors',
                        isSelected
                          ? 'border-violet-500/70 bg-violet-500/[0.08]'
                          : 'border-white/[0.08] bg-[#111318] hover:border-white/[0.16] hover:bg-[#161920]',
                        summary && !summary.matchesFilters && 'opacity-40'
                      )}
                    >
                      <div>
                        <div className="flex items-center justify-between border-b border-white/[0.07] pb-2">
                          <div>
                            <div className="text-[11px] font-semibold uppercase text-zinc-400">
                              {copy.weekdaysShort[idx]}
                            </div>
                            <div className="font-mono-tabular text-xs font-semibold text-zinc-100">
                              {dStr}
                            </div>
                          </div>
                          {isToday ? (
                            <span className="rounded bg-violet-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                              {copy.today}
                            </span>
                          ) : null}
                        </div>

                        {!summary || !summary.hasAnyActivityRecord ? (
                          <div className="py-7 text-center text-xs text-zinc-500">
                            {copy.noActivity}
                          </div>
                        ) : (
                          <div className="mt-2.5 space-y-2 text-xs">
                            <div className="rounded border border-white/[0.06] bg-[#0c0e12] p-2">
                              <div className="text-[11px] text-zinc-400">
                                {copy.tabs.attendance}
                              </div>
                              <div className="font-mono-tabular mt-0.5 font-semibold text-zinc-100">
                                {summary.attendance
                                  ? `${summary.attendance.present + summary.attendance.late} / ${summary.attendance.totalRecorded}`
                                  : copy.noRecord}
                              </div>
                            </div>

                            <div className="rounded border border-white/[0.06] bg-[#0c0e12] p-2">
                              <div className="text-[11px] text-zinc-400">
                                {copy.tabs.distribution}
                              </div>
                              <div className="font-mono-tabular mt-0.5 font-semibold text-zinc-100">
                                {summary.distribution
                                  ? `${summary.distribution.assignedCount} (${summary.distribution.groupCount})`
                                  : copy.noRecord}
                              </div>
                              {(summary.distribution?.undistributedCount ?? 0) > 0 ? (
                                <div className="font-mono-tabular mt-0.5 text-[11px] text-amber-300">
                                  {copy.undistributed}: {summary.distribution?.undistributedCount}
                                </div>
                              ) : null}
                            </div>

                            <div className="rounded border border-white/[0.06] bg-[#0c0e12] p-2">
                              <div className="text-[11px] text-zinc-400">
                                {copy.tabs.machinery}
                              </div>
                              <div className="font-mono-tabular mt-0.5 font-semibold text-zinc-100">
                                {summary.machinery
                                  ? `${summary.machinery.workingCount} · ${formatMinutesToHHMM(summary.machinery.totalWorkingMinutes)}`
                                  : copy.noRecord}
                              </div>
                              {(summary.machinery?.incompleteCount ?? 0) > 0 ? (
                                <div className="font-mono-tabular mt-0.5 text-[11px] text-rose-300">
                                  {copy.incomplete}: {summary.machinery?.incompleteCount}
                                </div>
                              ) : null}
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="mt-3 flex items-center justify-between border-t border-white/[0.07] pt-2 text-[11px] text-violet-300">
                        <span>{copy.inspectDay}</span>
                        <ArrowUpRight className="h-3 w-3" />
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          ) : null}

          {/* DAY VIEW */}
          {view === 'day' ? (
            dayDossierQuery.isLoading ? (
              <div className="space-y-3">
                {[1, 2, 3, 4, 5].map((i) => (
                  <div
                    key={i}
                    className="h-28 animate-pulse rounded-lg border border-white/[0.05] bg-[#111318]"
                  />
                ))}
              </div>
            ) : dayDossierQuery.data ? (
              <div className="space-y-4">
                {/* 1. Workforce & Attendance */}
                <div className="rounded-lg border border-white/[0.08] bg-[#111318] p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <ClipboardCheck className="h-4 w-4 text-emerald-400" />
                      <h2 className="font-display text-sm font-semibold text-zinc-100">
                        {copy.sections.attendance}
                      </h2>
                    </div>
                    {dayDossierQuery.data.permissions.attendance ? (
                      <Link
                        href={`/attendance?date=${encodeURIComponent(selectedDate)}`}
                        onClick={() => setOperationalDate(selectedDate)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-violet-300 hover:text-violet-200"
                      >
                        <span>{copy.openAttendance}</span>
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </Link>
                    ) : null}
                  </div>
                  {!dayDossierQuery.data.permissions.attendance ? (
                    <p className="text-xs text-zinc-500">{copy.missingModulePermission}</p>
                  ) : dayDossierQuery.data.attendanceRecords.length === 0 ? (
                    <div className="rounded border border-white/[0.06] bg-[#161920] p-4 text-xs text-zinc-400">
                      {copy.noActivity}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {dayDossierQuery.data.attendanceRecords.map((rec) => (
                        <button
                          key={rec._id}
                          type="button"
                          onClick={() => handleNavigateModule(rec.href, selectedDate)}
                          className="flex items-center justify-between rounded-md border border-white/[0.07] bg-[#161920] px-3 py-2 text-start hover:border-white/[0.16]"
                        >
                          <div className="min-w-0">
                            <div dir="auto" className="truncate text-xs font-semibold text-zinc-100">
                              {rec.arabicName}
                            </div>
                            <div className="font-mono-tabular mt-0.5 text-[11px] text-zinc-400">
                              {rec.workerCode} · {rec.status.toUpperCase()}
                              {rec.arrivalTime ? ` · ${rec.arrivalTime}` : ''}
                            </div>
                          </div>
                          <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* 2. Workforce Distribution */}
                <div className="rounded-lg border border-white/[0.08] bg-[#111318] p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Layers className="h-4 w-4 text-sky-400" />
                      <h2 className="font-display text-sm font-semibold text-zinc-100">
                        {copy.sections.distribution}
                      </h2>
                    </div>
                    {dayDossierQuery.data.permissions.distribution ? (
                      <Link
                        href={`/distribution?date=${encodeURIComponent(selectedDate)}`}
                        onClick={() => setOperationalDate(selectedDate)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-violet-300 hover:text-violet-200"
                      >
                        <span>{copy.openDistribution}</span>
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </Link>
                    ) : null}
                  </div>
                  {!dayDossierQuery.data.permissions.distribution ? (
                    <p className="text-xs text-zinc-500">{copy.missingModulePermission}</p>
                  ) : dayDossierQuery.data.distributionGroups.length === 0 &&
                    dayDossierQuery.data.undistributedWorkers.length === 0 ? (
                    <div className="rounded border border-white/[0.06] bg-[#161920] p-4 text-xs text-zinc-400">
                      {copy.noActivity}
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {dayDossierQuery.data.undistributedWorkers.length > 0 ? (
                        <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3">
                          <div className="text-xs font-semibold text-amber-200">
                            {copy.undistributed}: {dayDossierQuery.data.undistributedWorkers.length}
                          </div>
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {dayDossierQuery.data.undistributedWorkers.map((u) => (
                              <button
                                key={u.workerId}
                                type="button"
                                onClick={() => handleNavigateModule(u.href, selectedDate)}
                                className="rounded border border-amber-500/30 bg-black/25 px-2.5 py-1 text-xs text-amber-100 hover:bg-black/40"
                              >
                                <span dir="auto">{u.arabicName}</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      ) : null}

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                        {dayDossierQuery.data.distributionGroups.map((g) => (
                          <button
                            key={g._id}
                            type="button"
                            onClick={() => handleNavigateModule(g.href, selectedDate)}
                            className="flex items-center justify-between rounded-md border border-white/[0.07] bg-[#161920] px-3 py-2.5 text-start hover:border-white/[0.16]"
                          >
                            <div className="min-w-0">
                              <div dir="auto" className="truncate text-xs font-semibold text-zinc-100">
                                {g.name}
                              </div>
                              <div dir="auto" className="mt-0.5 text-[11px] text-zinc-400">
                                {g.responsiblePerson} · {g.assignedCount} {copy.assigned}
                              </div>
                            </div>
                            <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* 3. Machinery Activity */}
                <div className="rounded-lg border border-white/[0.08] bg-[#111318] p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Truck className="h-4 w-4 text-violet-400" />
                      <h2 className="font-display text-sm font-semibold text-zinc-100">
                        {copy.sections.machinery}
                      </h2>
                    </div>
                    {dayDossierQuery.data.permissions.machinery ? (
                      <Link
                        href={`/machinery?tab=daily&date=${encodeURIComponent(selectedDate)}`}
                        onClick={() => setOperationalDate(selectedDate)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-violet-300 hover:text-violet-200"
                      >
                        <span>{copy.openMachinery}</span>
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </Link>
                    ) : null}
                  </div>
                  {!dayDossierQuery.data.permissions.machinery ? (
                    <p className="text-xs text-zinc-500">{copy.missingModulePermission}</p>
                  ) : dayDossierQuery.data.machineryRecords.length === 0 ? (
                    <div className="rounded border border-white/[0.06] bg-[#161920] p-4 text-xs text-zinc-400">
                      {copy.noActivity}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {dayDossierQuery.data.machineryRecords.map((m) => (
                        <div
                          key={m._id}
                          className={cn(
                            'flex items-start justify-between gap-2 rounded-md border p-3',
                            m.dailyStatus === 'working' && !m.isComplete
                              ? 'border-rose-500/30 bg-rose-500/[0.06]'
                              : 'border-white/[0.07] bg-[#161920]'
                          )}
                        >
                          <div className="min-w-0">
                            <div dir="auto" className="truncate text-xs font-semibold text-zinc-100">
                              {m.machineryName}
                            </div>
                            <div className="font-mono-tabular mt-0.5 text-[11px] text-zinc-400">
                              {m.owningCompany} · {m.dailyStatus.replace('_', ' ')}
                              {m.dailyStatus === 'working' && m.isComplete
                                ? ` · ${m.entryTime || '—'}–${m.exitTime || '—'} · ${formatMinutesToHHMM(m.netWorkingMinutes)}`
                                : m.dailyStatus === 'working'
                                  ? ` · ${copy.incomplete}`
                                  : ''}
                            </div>
                            {m.validationNote ? (
                              <div className="mt-1 text-[11px] text-rose-300">
                                {m.validationNote}
                              </div>
                            ) : null}
                          </div>
                          <button
                            type="button"
                            onClick={() => handleNavigateModule(m.href, selectedDate)}
                            className="shrink-0 rounded border border-white/[0.08] bg-[#0c0e12] px-2 py-1 text-[11px] font-medium text-zinc-300 hover:text-zinc-100"
                          >
                            {copy.openMachinery}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* 4 & 5 Grid: Exceptions + Review Status */}
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <div className="rounded-lg border border-white/[0.08] bg-[#111318] p-4">
                    <div className="mb-3 flex items-center gap-2">
                      <AlertTriangle className="h-4 w-4 text-amber-400" />
                      <h2 className="font-display text-sm font-semibold text-zinc-100">
                        {copy.sections.exceptions}
                      </h2>
                    </div>
                    {dayDossierQuery.data.exceptions.length === 0 ? (
                      <div className="flex items-center gap-2 rounded border border-white/[0.06] bg-[#161920] p-4 text-xs text-emerald-400">
                        <CheckCircle2 className="h-4 w-4 shrink-0" />
                        <span>{copy.noExceptions}</span>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {dayDossierQuery.data.exceptions.map((ex) => (
                          <button
                            key={ex.id}
                            type="button"
                            onClick={() => handleNavigateModule(ex.href, selectedDate)}
                            className={cn(
                              'flex w-full items-start justify-between rounded border p-3 text-start text-xs',
                              ex.severity === 'error'
                                ? 'border-rose-500/30 bg-rose-500/10'
                                : 'border-amber-500/30 bg-amber-500/10'
                            )}
                          >
                            <div>
                              <div className="font-semibold text-zinc-100">{ex.title}</div>
                              <div className="mt-0.5 text-zinc-300/80">{ex.description}</div>
                            </div>
                            <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="rounded-lg border border-white/[0.08] bg-[#111318] p-4">
                    <div className="mb-3 flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <FileCheck2 className="h-4 w-4 text-violet-400" />
                        <h2 className="font-display text-sm font-semibold text-zinc-100">
                          {copy.sections.review}
                        </h2>
                      </div>
                      {dayDossierQuery.data.permissions.timesheets ? (
                        <Link
                          href={`/machinery?tab=weekly&date=${encodeURIComponent(selectedDate)}`}
                          onClick={() => setOperationalDate(selectedDate)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-violet-300 hover:text-violet-200"
                        >
                          <span>{copy.openTimesheets}</span>
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        </Link>
                      ) : null}
                    </div>
                    {!dayDossierQuery.data.permissions.timesheets ? (
                      <p className="text-xs text-zinc-500">{copy.missingModulePermission}</p>
                    ) : dayDossierQuery.data.timesheets.length === 0 ? (
                      <div className="rounded border border-white/[0.06] bg-[#161920] p-4 text-xs text-zinc-400">
                        {copy.noActivity}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {dayDossierQuery.data.timesheets.map((ts) => (
                          <button
                            key={ts._id}
                            type="button"
                            onClick={() => handleNavigateModule(ts.href, ts.weekStartDate)}
                            className="flex w-full items-center justify-between rounded border border-white/[0.07] bg-[#161920] px-3 py-2 text-start text-xs hover:border-white/[0.16]"
                          >
                            <div>
                              <div className="font-mono-tabular font-semibold text-violet-300">
                                {ts.timesheetCode} · <span className="capitalize">{ts.status}</span>
                              </div>
                              <div dir="auto" className="mt-0.5 text-zinc-200">
                                {ts.machineryName}
                              </div>
                              <div className="font-mono-tabular text-[11px] text-zinc-500">
                                {ts.weekStartDate} – {ts.weekEndDate}
                              </div>
                            </div>
                            <ArrowUpRight className="h-3.5 w-3.5 text-zinc-500" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ) : null
          ) : null}

          {/* AGENDA VIEW */}
          {view === 'agenda' ? (
            agendaQuery.isLoading && agendaPages.length === 0 ? (
              <div className="space-y-2.5">
                {[1, 2, 3, 4].map((i) => (
                  <div
                    key={i}
                    className="h-24 animate-pulse rounded-lg border border-white/[0.05] bg-[#111318]"
                  />
                ))}
              </div>
            ) : agendaPages.length === 0 ? (
              <div className="rounded-lg border border-white/[0.08] bg-[#111318] p-10 text-center text-sm text-zinc-400">
                {copy.noAgendaItems}
              </div>
            ) : (
              <div className="space-y-3">
                {agendaPages.map((item) => (
                  <div
                    key={item.date}
                    className={cn(
                      'rounded-lg border bg-[#111318] p-3.5 transition-colors sm:p-4',
                      selectedDate === item.date
                        ? 'border-violet-500/50 bg-violet-500/[0.05]'
                        : 'border-white/[0.08]'
                    )}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] pb-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono-tabular text-xs font-semibold text-violet-300">
                          {item.date}
                        </span>
                        <span className="text-xs font-medium text-zinc-200">
                          {formatCalendarFullDate(item.date, locale)}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleSelectDate(item.date, true)}
                        className="inline-flex h-7 items-center gap-1 rounded border border-white/[0.08] bg-[#161920] px-2.5 text-[11px] font-medium text-zinc-300 hover:text-zinc-100"
                      >
                        <span>{copy.inspectDay}</span>
                        <ArrowUpRight className="h-3 w-3" />
                      </button>
                    </div>

                    <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {item.highlights.map((hl) => (
                        <button
                          key={hl.id}
                          type="button"
                          onClick={() => handleNavigateModule(hl.href, item.date)}
                          className="flex items-start justify-between gap-2 rounded-md border border-white/[0.07] bg-[#161920] p-2.5 text-start hover:border-white/[0.16]"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-zinc-100">
                              {hl.title}
                            </div>
                            <div className="mt-0.5 text-[11px] text-zinc-400">
                              {hl.description}
                            </div>
                          </div>
                          <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                        </button>
                      ))}
                    </div>
                  </div>
                ))}

                {agendaNextCursor ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="font-mono-tabular text-xs text-zinc-500">
                      Showing {agendaPages.length} of {agendaTotal} active dates
                    </span>
                    <button
                      type="button"
                      disabled={agendaQuery.isFetching}
                      onClick={() =>
                        setAgendaBatch({
                          scopeKey: agendaScopeKey,
                          cursor: agendaNextCursor,
                          prevItems: agendaPages,
                        })
                      }
                      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#161920] px-3.5 text-xs font-medium text-zinc-200 hover:border-white/[0.16] disabled:opacity-50"
                    >
                      {agendaQuery.isFetching ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-400" />
                      ) : null}
                      <span>{copy.loadMoreAgenda}</span>
                    </button>
                  </div>
                ) : null}
              </div>
            )
          ) : null}
        </div>

        {/* Desktop Sticky Contextual Drawer */}
        {desktopDrawerOpen && view !== 'day' ? (
          <div className="hidden xl:block xl:sticky xl:top-16 xl:max-h-[calc(100vh-5rem)]">
            <CalendarDayDrawer
              date={selectedDate}
              locale={locale}
              todayStr={todayStr}
              onClose={() => setDesktopDrawerOpen(false)}
              onOpenFullDayView={(d) => {
                setSelectedDate(d);
                setAnchorDate(d);
                setView('day');
              }}
            />
          </div>
        ) : null}
      </div>

      {/* Mobile / Tablet Explicit Inspector Sheet (opens only on tap) */}
      {mobileSheetOpen && view !== 'day' ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-end bg-black/75 backdrop-blur-xs xl:hidden"
          role="dialog"
          aria-modal="true"
        >
          <div
            className="hidden flex-1 sm:block"
            onClick={() => setMobileSheetOpen(false)}
          />
          <div className="h-[88dvh] w-full overflow-hidden rounded-t-2xl border-t border-white/[0.12] bg-[#111318] shadow-2xl sm:h-full sm:max-w-md sm:rounded-none sm:border-s sm:border-t-0">
            <CalendarDayDrawer
              date={selectedDate}
              locale={locale}
              todayStr={todayStr}
              onClose={() => setMobileSheetOpen(false)}
              onOpenFullDayView={(d) => {
                setSelectedDate(d);
                setAnchorDate(d);
                setMobileSheetOpen(false);
                setView('day');
              }}
            />
          </div>
        </div>
      ) : null}
    </section>
  );
}
