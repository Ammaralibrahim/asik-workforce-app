'use client';

import React, { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowDownToLine,
  ArrowUpDown,
  Download,
  Edit3,
  History,
  ListChecks,
  Loader2,
  Plus,
  RotateCcw,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  apiFetch,
  downloadReportFile,
  resilientMutate,
  throwApiError,
} from '@/lib/client-api';
import { CACHE_POLICY } from '@/lib/cache-policy';
import {
  formatMinutesToDecimalHours,
  formatMinutesToHHMM,
} from '@/lib/machinery-calc';
import { useAppStore } from '@/stores/app-store';
import { StatCard } from '@/components/ui/PagePrimitives';
import {
  EmptyState,
  ErrorState,
  FilterBar,
  SearchInput,
} from '@/components/ui/DataStates';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { FormDialog } from '@/components/ui/Dialogs';
import { TimeField24 } from '@/components/ui/TimeField24';
import { AccessDeniedState } from '@/components/ui/PermissionGate';
import { usePermissions } from '@/hooks/use-permissions';

const MachineryAnalytics = dynamic(
  () => import('./MachineryAnalytics').then((m) => m.MachineryAnalytics),
  {
    ssr: false,
    loading: () => (
      <div className="h-64 animate-pulse rounded-lg border border-white/[0.08] bg-[#111318]" />
    ),
  }
);

const MachineryTimeline = dynamic(
  () => import('./MachineryTimeline').then((m) => m.MachineryTimeline),
  {
    ssr: false,
    loading: () => (
      <div className="h-48 animate-pulse rounded-lg border border-white/[0.08] bg-[#111318]" />
    ),
  }
);
import type {
  HistoryPeriodPreset,
  HistoryStatusFilter,
  MachineryHistoryResponse,
} from '@/lib/reports/machinery-history-service';
import type {
  MachineryDailyRecordDTO,
  MachineryDailyStatus,
  MachineryPermanentStatus,
} from '@/types/domain';

const PERIOD_TABS: Array<{ id: HistoryPeriodPreset; label: string }> = [
  { id: 'all_time', label: 'All Time' },
  { id: 'this_month', label: 'This Month' },
  { id: 'previous_month', label: 'Previous Month' },
  { id: 'this_year', label: 'This Year' },
  { id: 'custom', label: 'Custom Date Range' },
];

const MONTHS_OPTIONS = [
  { value: '01', label: 'January' },
  { value: '02', label: 'February' },
  { value: '03', label: 'March' },
  { value: '04', label: 'April' },
  { value: '05', label: 'May' },
  { value: '06', label: 'June' },
  { value: '07', label: 'July' },
  { value: '08', label: 'August' },
  { value: '09', label: 'September' },
  { value: '10', label: 'October' },
  { value: '11', label: 'November' },
  { value: '12', label: 'December' },
];

function HistorySkeleton() {
  return (
    <div className="space-y-5">
      <div className="rounded-lg border border-white/[0.08] bg-[#111318] p-5">
        <div className="h-4 w-44 animate-pulse rounded bg-white/[0.07]" />
        <div className="mt-3 h-7 w-72 animate-pulse rounded bg-white/[0.1]" />
        <div className="mt-3 h-4 w-96 animate-pulse rounded bg-white/[0.05]" />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {Array.from({ length: 8 }).map((_, idx) => (
          <div
            key={idx}
            className="rounded-lg border border-white/[0.08] bg-[#111318] p-4 space-y-2"
          >
            <div className="h-3 w-24 animate-pulse rounded bg-white/[0.06]" />
            <div className="h-7 w-20 animate-pulse rounded bg-white/[0.09]" />
          </div>
        ))}
      </div>
      <div className="rounded-lg border border-white/[0.08] bg-[#111318] p-4 space-y-3">
        {Array.from({ length: 4 }).map((_, idx) => (
          <div key={idx} className="h-14 w-full animate-pulse rounded bg-white/[0.05]" />
        ))}
      </div>
    </div>
  );
}

export function MachineryHistoryView({ machineryId }: { machineryId: string }) {
  const queryClient = useQueryClient();
  const operationalDate = useAppStore((s) => s.operationalDate);
  const notify = useAppStore((s) => s.notify);
  const { can } = usePermissions();

  const canView = can('machinery.history.view');
  const canExport = can('machinery.history.export');
  const canEditMachine = can('machinery.fleet.update');
  const canCreateDaily = can('machinery.daily.create');
  const canUpdateDaily = can('machinery.daily.update');

  // Period & Filters state
  const [period, setPeriod] = useState<HistoryPeriodPreset>('all_time');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [yearFilter, setYearFilter] = useState('all');
  const [monthFilter, setMonthFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<HistoryStatusFilter>('all');
  const [sort, setSort] = useState<'desc' | 'asc'>('desc');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [analyticsYear, setAnalyticsYear] = useState<string>('');
  const [calendarMonth, setCalendarMonth] = useState<string>('');
  const [page, setPage] = useState(1);
  const [highlightedDate, setHighlightedDate] = useState<string | null>(null);

  // Edit Machinery Modal
  const [editMachineOpen, setEditMachineOpen] = useState(false);
  const [mName, setMName] = useState('');
  const [mType, setMType] = useState('General');
  const [mCompany, setMCompany] = useState('');
  const [mDriver, setMDriver] = useState('');
  const [mPlate, setMPlate] = useState('');
  const [mStatus, setMStatus] = useState<MachineryPermanentStatus>('active');
  const [mNotes, setMNotes] = useState('');
  const [savingMachine, setSavingMachine] = useState(false);

  // Export History Modal
  const [exportOpen, setExportOpen] = useState(false);
  const [exportScope, setExportScope] = useState<
    'all_time' | 'selected_month' | 'custom'
  >('all_time');
  const [exportMonth, setExportMonth] = useState(operationalDate.slice(0, 7));
  const [exportStart, setExportStart] = useState('');
  const [exportEnd, setExportEnd] = useState('');
  const [exportFormat, setExportFormat] = useState<'xlsx' | 'pdf'>('xlsx');
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput);
      setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // Edit / Log Daily Working Record Modal
  const [recordModalOpen, setRecordModalOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<MachineryDailyRecordDTO | null>(
    null
  );
  const [rDate, setRDate] = useState(operationalDate);
  const [rStatus, setRStatus] = useState<MachineryDailyStatus>('working');
  const [rEntry, setREntry] = useState('07:30');
  const [rBreak1, setRBreak1] = useState('');
  const [rBreak2, setRBreak2] = useState('');
  const [rExit, setRExit] = useState('');
  const [rOvernight, setROvernight] = useState(false);
  const [rDriver, setRDriver] = useState('');
  const [rLocation, setRLocation] = useState('');
  const [rNotes, setRNotes] = useState('');
  const [savingRecord, setSavingRecord] = useState(false);

  const queryParams = useMemo(() => {
    const sp = new URLSearchParams();
    sp.set('period', period);
    if (period === 'custom') {
      if (customStart) sp.set('startDate', customStart);
      if (customEnd) sp.set('endDate', customEnd);
    }
    if (yearFilter !== 'all') sp.set('year', yearFilter);
    if (monthFilter !== 'all') sp.set('month', monthFilter);
    if (statusFilter !== 'all') sp.set('status', statusFilter);
    if (search.trim()) sp.set('search', search.trim());
    sp.set('sort', sort);
    if (analyticsYear) sp.set('analyticsYear', analyticsYear);
    if (calendarMonth) sp.set('calendarMonth', calendarMonth);
    sp.set('page', String(page));
    sp.set('limit', '25');
    return sp.toString();
  }, [
    period,
    customStart,
    customEnd,
    yearFilter,
    monthFilter,
    statusFilter,
    search,
    sort,
    analyticsYear,
    calendarMonth,
    page,
  ]);

  const historyQuery = useQuery({
    queryKey: ['machinery', 'history', machineryId, queryParams],
    queryFn: async () => {
      const res = await apiFetch<MachineryHistoryResponse>(
        `/api/machinery/${machineryId}/history?${queryParams}`
      );
      if (!res.ok || !res.data) {
        throwApiError(res, 'Could not load machinery history.');
      }
      return res.data;
    },
    enabled: canView,
    placeholderData: keepPreviousData,
    ...CACHE_POLICY.historicalAnalytics,
  });

  const data = historyQuery.data;
  const machine = data?.machine;

  const hasActiveTimelineFilters =
    yearFilter !== 'all' ||
    monthFilter !== 'all' ||
    statusFilter !== 'all' ||
    Boolean(searchInput.trim() || search.trim()) ||
    period !== 'all_time' ||
    sort !== 'desc';

  const clearAllFilters = () => {
    setPeriod('all_time');
    setCustomStart('');
    setCustomEnd('');
    setYearFilter('all');
    setMonthFilter('all');
    setStatusFilter('all');
    setSearchInput('');
    setSearch('');
    setSort('desc');
    setHighlightedDate(null);
    setPage(1);
  };

  const jumpToLatestActivity = () => {
    setSort('desc');
    setHighlightedDate(data?.stats.latestRecordedActivityDate || null);
    setPage(1);
    const el = document.getElementById('timeline-top');
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleSelectAnalyticsDate = (dateStr: string) => {
    setHighlightedDate(dateStr);
    // Ensure timeline isn't filtering out that date if user clicked it on calendar/chart
    const target = document.getElementById(`timeline-date-${dateStr}`);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else {
      setSearchInput(dateStr);
      setSearch(dateStr);
      setPage(1);
    }
  };

  const handleSelectMonthFromChart = (monthKey: string) => {
    setYearFilter(monthKey.slice(0, 4));
    setMonthFilter(monthKey.slice(5, 7));
    setCalendarMonth(monthKey);
    setPage(1);
    const el = document.getElementById('timeline-top');
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const openEditMachine = () => {
    if (!machine) return;
    setMName(machine.name);
    setMType(machine.category || 'General');
    setMCompany(machine.owningCompany || 'ASIK');
    setMDriver(machine.driverName || machine.defaultOperatorName || '');
    setMPlate(machine.plateNumber || '');
    setMStatus(machine.status);
    setMNotes(machine.notes || '');
    setEditMachineOpen(true);
  };

  const handleSaveMachine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!machine) return;
    setSavingMachine(true);
    try {
      const res = await apiFetch(`/api/machinery/${machine._id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: mName,
          category: mType || 'General',
          owningCompany: mCompany,
          driverName: mDriver,
          plateNumber: mPlate,
          status: mStatus,
          notes: mNotes,
        }),
      });
      if (!res.ok) {
        notify({ type: 'error', title: 'Update failed', message: res.error });
        return;
      }
      notify({ type: 'success', title: 'Machinery profile updated' });
      setEditMachineOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['machinery'] });
    } finally {
      setSavingMachine(false);
    }
  };

  const openCreateRecordModal = () => {
    if (!machine) return;
    setEditingRecord(null);
    setRDate(operationalDate);
    setRStatus('working');
    setREntry('07:30');
    setRBreak1('');
    setRBreak2('');
    setRExit('');
    setROvernight(false);
    setRDriver(machine.driverName || machine.defaultOperatorName || '');
    setRLocation('');
    setRNotes('');
    setRecordModalOpen(true);
  };

  const openEditRecordModal = (rec: MachineryDailyRecordDTO) => {
    setEditingRecord(rec);
    setRDate(rec.operationalDate);
    setRStatus(rec.dailyStatus);
    setREntry(rec.entryTime ?? rec.startTime ?? '');
    setRBreak1(rec.break1Time ?? '');
    setRBreak2(rec.break2Time ?? '');
    setRExit(rec.exitTime ?? rec.endTime ?? '');
    setROvernight(Boolean(rec.allowOvernight));
    setRDriver(rec.driverNameSnapshot || rec.operatorName || '');
    setRLocation(rec.workLocation || '');
    setRNotes(rec.notes || '');
    setRecordModalOpen(true);
  };

  const handleSaveDailyRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!machine) return;
    setSavingRecord(true);
    try {
      const body: Record<string, unknown> = {
        dailyStatus: rStatus,
        entryTime: rStatus === 'working' ? rEntry : '',
        break1Time: rStatus === 'working' ? rBreak1 : '',
        break2Time: rStatus === 'working' ? rBreak2 : '',
        exitTime: rStatus === 'working' ? rExit : '',
        allowOvernight: rOvernight,
        operatorName: rDriver,
        workLocation: rLocation,
        notes: rNotes,
      };

      const res = editingRecord
        ? await resilientMutate({
            endpoint: `/api/machinery/daily/${editingRecord._id}`,
            method: 'PATCH',
            body: { ...body, expectedVersion: editingRecord.version },
            entityLabel: `${machine.name} log (${editingRecord.operationalDate})`,
            operationalDate: editingRecord.operationalDate,
            baseVersion: editingRecord.version,
            allowOfflineQueue: true,
          })
        : await resilientMutate({
            endpoint: '/api/machinery/daily',
            method: 'POST',
            body: {
              ...body,
              operationalDate: rDate,
              machineryId: machine._id,
              sessionNumber: 1,
            },
            entityLabel: `${machine.name} log (${rDate})`,
            operationalDate: rDate,
            allowOfflineQueue: true,
          });

      if (res.ok) {
        notify({
          type: 'success',
          title: editingRecord ? 'Working record updated' : 'Working record logged',
        });
        setRecordModalOpen(false);
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['machinery'] }),
          queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
        ]);
      } else if (res.queuedOffline) {
        notify({ type: 'warning', title: 'Saved offline', message: res.error });
        setRecordModalOpen(false);
      } else {
        notify({ type: 'error', title: 'Validation error', message: res.error });
      }
    } finally {
      setSavingRecord(false);
    }
  };

  const handleExportHistory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!machine) return;
    setExporting(true);
    try {
      const sp = new URLSearchParams();
      sp.set('format', exportFormat);
      sp.set('scope', exportScope);
      if (exportScope === 'selected_month' && exportMonth) {
        sp.set('month', exportMonth);
      }
      if (exportScope === 'custom') {
        if (exportStart) sp.set('startDate', exportStart);
        if (exportEnd) sp.set('endDate', exportEnd);
      }

      const dl = await downloadReportFile({
        url: `/api/machinery/${machine._id}/history/export?${sp.toString()}`,
        format: exportFormat,
        fallbackFileName: `ASIK-T2-${machine.machineryCode}-History.${exportFormat}`,
      });
      if (!dl.ok) {
        notify({ type: 'error', title: 'Export failed', message: dl.error });
        return;
      }
      notify({
        type: 'success',
        title:
          exportFormat === 'pdf'
            ? 'Machinery history PDF exported'
            : 'Machinery history Excel exported',
        message: dl.fileName,
      });
      setExportOpen(false);
    } finally {
      setExporting(false);
    }
  };

  if (!canView) {
    return (
      <div className="space-y-4">
        <Link
          href="/machinery"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400 hover:text-zinc-100"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Machinery
        </Link>
        <AccessDeniedState
          title="Machinery History Access Restricted"
          description="You do not have permission to view historical machinery analytics and timelines."
          requiredPermission="machinery.history.view"
        />
      </div>
    );
  }

  if (historyQuery.isLoading && !data) {
    return <HistorySkeleton />;
  }

  if (historyQuery.error && !data) {
    return (
      <div className="space-y-4">
        <Link
          href="/machinery"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400 hover:text-zinc-100"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Machinery Registry
        </Link>
        <ErrorState
          title="Unable to load machinery history"
          error={historyQuery.error}
          onRetry={() => void historyQuery.refetch()}
        />
      </div>
    );
  }

  if (!data || !machine) return null;

  const { stats } = data;
  const driverLabel =
    machine.driverName || machine.defaultOperatorName || '';

  return (
    <div className="space-y-6 pb-20">
      {historyQuery.isError ? (
        <ErrorState
          title="Background refresh delayed"
          error={historyQuery.error}
          onRetry={() => void historyQuery.refetch()}
        />
      ) : null}
      {/* Machinery Profile Header */}
      <header className="rounded-lg border border-white/[0.08] bg-[#111318] p-4">
        <div className="flex flex-col gap-3.5 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
              <Link
                href="/machinery"
                className="inline-flex items-center gap-1 text-zinc-400 hover:text-zinc-100 transition-colors"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Machinery Records
              </Link>
              <span aria-hidden="true">/</span>
              <span className="font-mono-tabular text-zinc-300">
                {machine.machineryCode}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <h1
                dir="auto"
                className="font-arabic font-display text-lg font-semibold tracking-tight text-zinc-100 sm:text-xl"
              >
                {machine.name}
              </h1>
              <StatusBadge status={machine.status} />
            </div>

            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-zinc-400">
              <span>
                Type:{' '}
                <strong dir="auto" className="font-medium text-zinc-200">
                  {machine.category || 'General'}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Owner Company:{' '}
                <strong dir="auto" className="font-medium text-zinc-200">
                  {machine.owningCompany || 'ASIK'}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Driver:{' '}
                {driverLabel ? (
                  <strong dir="auto" className="font-medium text-zinc-200">
                    {driverLabel}
                  </strong>
                ) : (
                  <span className="text-zinc-500">Not specified</span>
                )}
              </span>
              {machine.plateNumber ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    Plate:{' '}
                    <span className="font-mono-tabular text-zinc-200">
                      {machine.plateNumber}
                    </span>
                  </span>
                </>
              ) : null}
              <span aria-hidden="true">·</span>
              <span>
                Period:{' '}
                <strong className="font-mono-tabular font-medium text-violet-300">
                  {stats.periodLabel}
                </strong>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {canEditMachine ? (
              <button
                type="button"
                onClick={openEditMachine}
                className="inline-flex h-8 sm:h-9 items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#161920] px-3 text-xs font-medium text-zinc-200 hover:bg-white/[0.06] whitespace-nowrap"
              >
                <Edit3 className="h-3.5 w-3.5" />
                Edit Machinery
              </button>
            ) : null}
            <Link
              href="/machinery"
              className="inline-flex h-8 sm:h-9 items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#161920] px-3 text-xs font-medium text-zinc-200 hover:bg-white/[0.06] whitespace-nowrap"
            >
              <ListChecks className="h-3.5 w-3.5" />
              View Records
            </Link>
            {canExport ? (
              <button
                type="button"
                onClick={() => {
                  setExportScope(
                    period === 'custom'
                      ? 'custom'
                      : period === 'this_month' || period === 'previous_month'
                        ? 'selected_month'
                        : 'all_time'
                  );
                  if (data.period.startDate) {
                    setExportMonth(data.period.startDate.slice(0, 7));
                    setExportStart(data.period.startDate);
                  }
                  if (data.period.endDate) setExportEnd(data.period.endDate);
                  setExportOpen(true);
                }}
                className="inline-flex h-8 sm:h-9 items-center gap-1.5 rounded-md bg-violet-600 px-3.5 text-xs font-medium text-white hover:bg-violet-500 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                Export History
              </button>
            ) : null}
          </div>
        </div>
      </header>

      {/* Complete Empty State when Machinery Has Zero Historical Records */}
      {!data.hasAnyHistoryAtAll ? (
        <EmptyState
          icon={History}
          title="No working records have been recorded for this machinery yet."
          description="Once daily working logs are recorded for this machinery, interactive statistics, activity charts, and the chronological timeline will appear here."
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              {canCreateDaily ? (
                <button
                  type="button"
                  onClick={openCreateRecordModal}
                  className="inline-flex h-9 items-center gap-1.5 rounded-md bg-violet-600 px-4 text-xs font-medium text-white hover:bg-violet-500"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Log First Working Record
                </button>
              ) : null}
              <Link
                href="/machinery"
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#161920] px-4 text-xs font-medium text-zinc-200 hover:bg-white/[0.06]"
              >
                Go to Daily Sheet
              </Link>
            </div>
          }
        />
      ) : (
        <>
          {/* Period Switcher & Synchronized Context */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex w-full items-center gap-1 overflow-x-auto rounded-lg border border-white/[0.08] bg-[#111318] p-1 sm:inline-flex sm:w-auto">
              {PERIOD_TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setPeriod(t.id);
                    setPage(1);
                  }}
                  className={cn(
                    'rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap',
                    period === t.id
                      ? 'border border-violet-500/30 bg-violet-500/20 text-violet-200'
                      : 'border border-transparent text-zinc-400 hover:text-zinc-200'
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
              <span>Period:</span>
              <span className="font-medium text-zinc-200 font-mono-tabular">
                {stats.periodLabel}
              </span>
              {historyQuery.isFetching ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-400" />
              ) : null}
            </div>
          </div>

          {period === 'custom' ? (
            <FilterBar>
              <div className="flex w-full flex-wrap items-center gap-3">
                <div className="w-full sm:w-auto">
                  <label className="block text-[11px] font-medium text-zinc-400">
                    Start Date
                  </label>
                  <input
                    type="date"
                    value={customStart}
                    onChange={(e) => {
                      setCustomStart(e.target.value);
                      setPage(1);
                    }}
                    className="font-mono-tabular mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-xs text-zinc-100 sm:w-auto"
                  />
                </div>
                <div className="w-full sm:w-auto">
                  <label className="block text-[11px] font-medium text-zinc-400">
                    End Date
                  </label>
                  <input
                    type="date"
                    value={customEnd}
                    onChange={(e) => {
                      setCustomEnd(e.target.value);
                      setPage(1);
                    }}
                    className="font-mono-tabular mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-xs text-zinc-100 sm:w-auto"
                  />
                </div>
              </div>
            </FilterBar>
          ) : null}

          {/* Core & Additional Statistics Cards */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <StatCard
              variant="compact"
              tone="emerald"
              label="Total Working Days"
              value={stats.totalRecordedWorkingDays}
              subtext="Unique dates with valid hours"
            />
            <StatCard
              variant="compact"
              tone="violet"
              label="Total Working Hours"
              value={formatMinutesToHHMM(stats.totalRecordedWorkingMinutes)}
              subtext={`${formatMinutesToDecimalHours(stats.totalRecordedWorkingMinutes)} decimal hrs`}
            />
            <StatCard
              variant="compact"
              label="Avg Hours / Working Day"
              value={formatMinutesToHHMM(stats.averageWorkingMinutesPerDay)}
              subtext={
                stats.averageWorkingMinutesPerDay !== null
                  ? `${formatMinutesToDecimalHours(stats.averageWorkingMinutesPerDay)} hrs avg`
                  : 'No completed working days'
              }
            />
            <StatCard
              variant="compact"
              label="Most Recent Working Date"
              value={stats.mostRecentWorkingDate || 'None'}
              subtext={
                stats.mostRecentWorkingMinutes !== null
                  ? `${formatMinutesToHHMM(stats.mostRecentWorkingMinutes)} hrs recorded`
                  : 'No completed working day'
              }
            />
            <StatCard
              variant="compact"
              label="Longest Working Day"
              value={
                stats.longestWorkingDay
                  ? formatMinutesToHHMM(stats.longestWorkingDay.minutes)
                  : '—'
              }
              subtext={stats.longestWorkingDay?.date || 'No valid working days'}
            />
            <StatCard
              variant="compact"
              label="Shortest Working Day"
              value={
                stats.shortestWorkingDay
                  ? formatMinutesToHHMM(stats.shortestWorkingDay.minutes)
                  : '—'
              }
              subtext={stats.shortestWorkingDay?.date || 'No valid working days'}
            />
            <StatCard
              variant="compact"
              label="Recorded Entries"
              value={stats.totalEntriesCount}
              subtext={
                stats.nonWorkingDaysCount > 0
                  ? `Incl. ${stats.nonWorkingDaysCount} non-working day(s)`
                  : 'Total saved activity logs'
              }
            />
            <StatCard
              variant="compact"
              tone={stats.daysWithIncompleteRecords > 0 ? 'amber' : 'default'}
              label="Days With Incomplete Records"
              value={stats.daysWithIncompleteRecords}
              subtext={
                stats.daysWithIncompleteRecords > 0
                  ? 'Excluded from total until completed'
                  : 'All working records complete'
              }
            />
          </div>

          {/* Activity Analytics (Monthly Chart, Calendar & Daily Hours) */}
          <MachineryAnalytics
            availableYears={data.availableYears}
            analyticsYear={data.analyticsYear}
            onChangeAnalyticsYear={(yr) => setAnalyticsYear(yr)}
            monthlyHours={data.monthlyHours}
            dailySeries={data.dailySeries}
            periodLabel={stats.periodLabel}
            calendarMonth={data.calendarMonth}
            calendarStartOffset={data.calendarStartOffset}
            calendarDays={data.calendarDays}
            onChangeCalendarMonth={(m) => setCalendarMonth(m)}
            onSelectDate={handleSelectAnalyticsDate}
            onSelectMonthFilter={handleSelectMonthFromChart}
          />

          {/* Interactive Chronological Timeline Controls */}
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-zinc-100">
                  Chronological Activity Timeline
                </h2>
                <p className="text-xs text-zinc-400">
                  Expand any working date to inspect Entry, Break, and Exit bounds, working-period bars, and notes.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {stats.latestRecordedActivityDate ? (
                  <button
                    type="button"
                    onClick={jumpToLatestActivity}
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#161920] px-3 text-xs font-medium text-zinc-200 hover:bg-white/[0.06]"
                  >
                    <ArrowDownToLine className="h-3.5 w-3.5 text-violet-400" />
                    Jump to latest ({stats.latestRecordedActivityDate})
                  </button>
                ) : null}
                {canCreateDaily ? (
                  <button
                    type="button"
                    onClick={openCreateRecordModal}
                    className="inline-flex h-8 items-center gap-1.5 rounded-md bg-violet-600 px-3 text-xs font-medium text-white hover:bg-violet-500"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Log Activity
                  </button>
                ) : null}
              </div>
            </div>

            <FilterBar>
              <SearchInput
                value={searchInput}
                onChange={(val) => {
                  setSearchInput(val);
                }}
                placeholder="Search notes, driver, location, or YYYY-MM-DD..."
                className="w-full sm:min-w-[220px] sm:flex-1"
              />
              <select
                value={yearFilter}
                onChange={(e) => {
                  setYearFilter(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter by year"
                className="h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-xs font-medium text-zinc-200 font-mono-tabular sm:w-auto"
              >
                <option value="all">All Years</option>
                {data.availableYears.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
              <select
                value={monthFilter}
                onChange={(e) => {
                  setMonthFilter(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter by month"
                className="h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-xs font-medium text-zinc-200 sm:w-auto"
              >
                <option value="all">All Months</option>
                {MONTHS_OPTIONS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value as HistoryStatusFilter);
                  setPage(1);
                }}
                aria-label="Filter by record status"
                className="h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-xs font-medium text-zinc-200 sm:w-auto"
              >
                <option value="all">All Record Statuses</option>
                <option value="complete">Complete Working</option>
                <option value="incomplete">Incomplete</option>
                <option value="maintenance">Maintenance</option>
                <option value="standby">Standby</option>
                <option value="not_working">Not Working</option>
                <option value="invalid">Invalid</option>
              </select>
              <button
                type="button"
                onClick={() => {
                  setSort((prev) => (prev === 'desc' ? 'asc' : 'desc'));
                  setPage(1);
                }}
                className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-xs font-medium text-zinc-200 hover:bg-white/[0.04] sm:w-auto"
              >
                <ArrowUpDown className="h-3.5 w-3.5 text-zinc-400" />
                {sort === 'desc' ? 'Newest first' : 'Oldest first'}
              </button>
              {hasActiveTimelineFilters ? (
                <button
                  type="button"
                  onClick={clearAllFilters}
                  className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-md border border-white/[0.08] bg-[#161920] px-3 text-xs font-medium text-zinc-300 hover:bg-white/[0.06] sm:w-auto"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Clear filters
                </button>
              ) : null}
            </FilterBar>

            {data.timelineYears.length === 0 ? (
              <EmptyState
                title="No activity records match the active filters"
                description="Try clearing your search query, status filter, or selected period."
                action={
                  <button
                    type="button"
                    onClick={clearAllFilters}
                    className="rounded-md border border-white/[0.08] bg-[#161920] px-4 py-2 text-xs font-medium text-zinc-200 hover:bg-white/[0.06]"
                  >
                    Clear Filters
                  </button>
                }
              />
            ) : (
              <MachineryTimeline
                yearGroups={data.timelineYears}
                pagination={data.pagination}
                loadingMore={historyQuery.isFetching && page > 1}
                highlightedDate={highlightedDate}
                onLoadMore={() => setPage((p) => p + 1)}
                onEditRecord={canUpdateDaily ? openEditRecordModal : undefined}
              />
            )}
          </div>
        </>
      )}

      {/* Edit Machinery Modal */}
      <FormDialog
        open={editMachineOpen}
        onClose={() => setEditMachineOpen(false)}
        title="Edit Machinery Profile"
        description="Updates apply to future daily logs while preserving historical snapshots."
      >
        <form onSubmit={handleSaveMachine} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-zinc-300">
              Machinery Name *
            </label>
            <input
              type="text"
              dir="auto"
              required
              minLength={2}
              value={mName}
              onChange={(e) => setMName(e.target.value)}
              className="mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100 focus:border-violet-500 focus:outline-none"
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-zinc-300">
                Machinery Type
              </label>
              <input
                type="text"
                dir="auto"
                value={mType}
                onChange={(e) => setMType(e.target.value)}
                className="mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100 focus:border-violet-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-300">
                Owner Company *
              </label>
              <input
                type="text"
                dir="auto"
                required
                value={mCompany}
                onChange={(e) => setMCompany(e.target.value)}
                className="mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100 focus:border-violet-500 focus:outline-none"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-zinc-300">
                Driver Name
              </label>
              <input
                type="text"
                dir="auto"
                value={mDriver}
                onChange={(e) => setMDriver(e.target.value)}
                className="mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100 focus:border-violet-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-300">
                Registry Status
              </label>
              <select
                value={mStatus}
                onChange={(e) =>
                  setMStatus(e.target.value as MachineryPermanentStatus)
                }
                className="mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100"
              >
                <option value="active">Active</option>
                <option value="maintenance">Under Maintenance</option>
                <option value="inactive">Inactive</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-zinc-300">
                Plate / Serial No.
              </label>
              <input
                type="text"
                value={mPlate}
                onChange={(e) => setMPlate(e.target.value)}
                className="font-mono-tabular mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-300">Notes</label>
              <input
                type="text"
                dir="auto"
                value={mNotes}
                onChange={(e) => setMNotes(e.target.value)}
                className="mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 border-t border-white/[0.08] pt-3">
            <button
              type="button"
              onClick={() => setEditMachineOpen(false)}
              className="rounded-md border border-white/[0.08] bg-[#161920] px-3.5 py-2 text-xs font-medium text-zinc-300 hover:bg-white/[0.06]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingMachine}
              className="inline-flex items-center gap-1.5 rounded-md bg-violet-600 px-4 py-2 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50"
            >
              {savingMachine ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              Save Changes
            </button>
          </div>
        </form>
      </FormDialog>

      {/* Edit or Create Daily Working Record Modal */}
      <FormDialog
        open={recordModalOpen}
        onClose={() => setRecordModalOpen(false)}
        title={
          editingRecord
            ? `Edit Working Record (${editingRecord.operationalDate})`
            : `Log Working Record — ${machine.name}`
        }
        description="Net Working Time = (Exit - Entry) - (Break 2 - Break 1), computed authoritatively on save."
      >
        <form onSubmit={handleSaveDailyRecord} className="space-y-4">
          {!editingRecord ? (
            <div>
              <label className="block text-xs font-medium text-zinc-300">
                Operational Date *
              </label>
              <input
                type="date"
                required
                value={rDate}
                onChange={(e) => setRDate(e.target.value)}
                className="font-mono-tabular mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100"
              />
            </div>
          ) : null}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-zinc-300">
                Daily Operational Status *
              </label>
              <select
                value={rStatus}
                onChange={(e) => setRStatus(e.target.value as MachineryDailyStatus)}
                className="mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100"
              >
                <option value="working">Working</option>
                <option value="not_working">Not Working</option>
                <option value="maintenance">Under Maintenance</option>
                <option value="standby">Standby</option>
              </select>
            </div>
            <div className="flex items-end pb-1">
              <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={rOvernight}
                  onChange={(e) => setROvernight(e.target.checked)}
                  className="rounded border-white/20 bg-[#0c0e12]"
                />
                Allow overnight shift crossing 00:00
              </label>
            </div>
          </div>

          {rStatus === 'working' ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <TimeField24
                label="Entry"
                value={rEntry}
                onChange={setREntry}
                compact={false}
              />
              <TimeField24
                label="Break 1"
                value={rBreak1}
                onChange={setRBreak1}
                compact={false}
              />
              <TimeField24
                label="Break 2"
                value={rBreak2}
                onChange={setRBreak2}
                compact={false}
              />
              <TimeField24
                label="Exit"
                value={rExit}
                onChange={setRExit}
                compact={false}
              />
            </div>
          ) : null}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-zinc-300">Driver</label>
              <input
                type="text"
                dir="auto"
                value={rDriver}
                onChange={(e) => setRDriver(e.target.value)}
                className="mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-300">
                Work Location
              </label>
              <input
                type="text"
                dir="auto"
                value={rLocation}
                onChange={(e) => setRLocation(e.target.value)}
                placeholder="e.g., Terminal 2 East"
                className="mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-300">Notes</label>
            <textarea
              rows={2}
              dir="auto"
              value={rNotes}
              onChange={(e) => setRNotes(e.target.value)}
              className="mt-1 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] p-2.5 text-sm text-zinc-100"
            />
          </div>

          <div className="flex justify-end gap-2 border-t border-white/[0.08] pt-3">
            <button
              type="button"
              onClick={() => setRecordModalOpen(false)}
              className="rounded-md border border-white/[0.08] bg-[#161920] px-3.5 py-2 text-xs font-medium text-zinc-300 hover:bg-white/[0.06]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingRecord}
              className="inline-flex items-center gap-1.5 rounded-md bg-violet-600 px-4 py-2 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50"
            >
              {savingRecord ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              Save Record
            </button>
          </div>
        </form>
      </FormDialog>

      {/* Export Machinery History Modal */}
      <FormDialog
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        title={`Export History — ${machine.name}`}
        description="Generates an official Excel (.xlsx) or PDF (.pdf) report matching displayed statistics and daily working logs."
      >
        <form onSubmit={handleExportHistory} className="space-y-4">
          <div className="space-y-2">
            <label className="block text-xs font-medium text-zinc-300">
              File Format
            </label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {(
                [
                  { id: 'xlsx', label: 'Excel Workbook (.xlsx)' },
                  { id: 'pdf', label: 'PDF Document (.pdf)' },
                ] as const
              ).map((fmt) => (
                <button
                  key={fmt.id}
                  type="button"
                  onClick={() => setExportFormat(fmt.id)}
                  className={cn(
                    'h-9 rounded-md border px-3 text-xs font-medium transition-colors',
                    exportFormat === fmt.id
                      ? 'border-violet-500/40 bg-violet-500/20 text-violet-200'
                      : 'border-white/[0.08] bg-[#0c0e12] text-zinc-400 hover:text-zinc-200'
                  )}
                >
                  {fmt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-medium text-zinc-300">
              Export Scope
            </label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {(
                [
                  { id: 'all_time', label: 'All Time' },
                  { id: 'selected_month', label: 'Selected Month' },
                  { id: 'custom', label: 'Custom Range' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setExportScope(opt.id)}
                  className={cn(
                    'h-9 rounded-md border px-2 text-xs font-medium transition-colors',
                    exportScope === opt.id
                      ? 'border-violet-500/40 bg-violet-500/20 text-violet-200'
                      : 'border-white/[0.08] bg-[#0c0e12] text-zinc-400 hover:text-zinc-200'
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {exportScope === 'selected_month' ? (
            <div>
              <label className="block text-xs font-medium text-zinc-300">
                Select Month *
              </label>
              <input
                type="month"
                required
                value={exportMonth}
                onChange={(e) => setExportMonth(e.target.value)}
                className="font-mono-tabular mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100"
              />
            </div>
          ) : null}

          {exportScope === 'custom' ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-zinc-300">
                  Start Date *
                </label>
                <input
                  type="date"
                  required
                  value={exportStart}
                  onChange={(e) => setExportStart(e.target.value)}
                  className="font-mono-tabular mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-300">
                  End Date *
                </label>
                <input
                  type="date"
                  required
                  value={exportEnd}
                  onChange={(e) => setExportEnd(e.target.value)}
                  className="font-mono-tabular mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100"
                />
              </div>
            </div>
          ) : null}

          <div className="flex justify-end gap-2 border-t border-white/[0.08] pt-3">
            <button
              type="button"
              onClick={() => setExportOpen(false)}
              className="rounded-md border border-white/[0.08] bg-[#161920] px-3.5 py-2 text-xs font-medium text-zinc-300 hover:bg-white/[0.06]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={exporting}
              className="inline-flex items-center gap-1.5 rounded-md bg-violet-600 px-4 py-2 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50"
            >
              {exporting ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  {exportFormat === 'pdf' ? 'Generating PDF...' : 'Generating Excel...'}
                </>
              ) : (
                <>
                  <Download className="h-3.5 w-3.5" />
                  {exportFormat === 'pdf' ? 'Download .pdf' : 'Download .xlsx'}
                </>
              )}
            </button>
          </div>
        </form>
      </FormDialog>
    </div>
  );
}
