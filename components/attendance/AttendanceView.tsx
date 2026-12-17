'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import {
  Plus,
  MessageSquareText,
  Upload,
  UserPlus,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  X,
  RotateCcw,
  Loader2,
} from 'lucide-react';
import { useAppStore } from '@/stores/app-store';
import { apiFetch, resilientMutate, throwApiError } from '@/lib/client-api';
import { CACHE_POLICY } from '@/lib/cache-policy';
import {
  deleteOfflineDraft,
  getOfflineDraft,
  saveOfflineDraft,
} from '@/lib/offline/indexeddb';
import { PageHeader, SectionPanel, StatCard } from '@/components/ui/PagePrimitives';
import { DataTable, DataColumn } from '@/components/ui/DataTable';
import {
  EmptyState,
  ErrorState,
  FilterBar,
  LoadingState,
  SearchInput,
} from '@/components/ui/DataStates';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { ConfirmationDialog, FormDialog } from '@/components/ui/Dialogs';
import { ImportDialog } from '@/components/ui/OperationalControls';
import { AccessDeniedState } from '@/components/ui/PermissionGate';
import { SavedFilterBar } from '@/components/filters/SavedFilterBar';
import { usePermissions } from '@/hooks/use-permissions';
import { isValidDateString, getDamascusToday } from '@/lib/timezone';
import { cn } from '@/lib/utils';
import type { AttendanceStatus, WorkerDTO } from '@/types/domain';
import type { ParsedWhatsAppRow } from '@/lib/whatsapp-parser';

interface EnrichedAttendanceRow {
  _id: string;
  operationalDate: string;
  workerId: string;
  workerNameSnapshot?: string;
  worker: {
    _id: string;
    workerCode: string;
    arabicName: string;
    englishName?: string;
    category: string;
    status: 'active' | 'inactive';
  } | null;
  status: AttendanceStatus;
  arrivalTime: string;
  departureTime: string;
  source: 'manual' | 'whatsapp' | 'excel';
  notes: string;
  version: number;
  isDistributed: boolean;
  distributionGroupName: string | null;
  distributionResponsible?: string | null;
}

interface AttendanceResponse {
  operationalDate: string;
  records: EnrichedAttendanceRow[];
  summary: {
    totalRecorded: number;
    present: number;
    late: number;
    absent: number;
    presentOrLate: number;
    distributedCount: number;
  };
}

const SOURCE_LABELS: Record<EnrichedAttendanceRow['source'], string> = {
  whatsapp: 'WhatsApp Paste',
  excel: 'Excel',
  manual: 'Manual',
};

const selectClass =
  'h-8 rounded-md border border-white/[0.09] bg-[#0c0e12] px-2 text-xs font-medium text-zinc-100 focus:border-violet-500/70 focus:outline-none focus:ring-2 focus:ring-violet-500/20';

export function AttendanceView() {
  const queryClient = useQueryClient();
  const operationalDate = useAppStore((s) => s.operationalDate);
  const notify = useAppStore((s) => s.notify);
  const setSyncStatus = useAppStore((s) => s.setSyncStatus);
  const { can } = usePermissions();

  const canView = can('workforce.attendance.view');
  const canCreate = can('workforce.attendance.create');
  const canUpdate = can('workforce.attendance.update');
  const canDelete = can('workforce.attendance.delete');
  const canCreateWorker = can('workforce.workers.create');

  const setOperationalDate = useAppStore((s) => s.setOperationalDate);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const t = setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      const urlDate = params.get('date');
      const urlSearch = params.get('search');
      if (urlDate && isValidDateString(urlDate)) {
        setOperationalDate(urlDate);
      }
      if (urlSearch) {
        setSearch(urlSearch);
      }
    }, 0);
    return () => clearTimeout(t);
  }, [setOperationalDate]);

  // Prominent inline Morning Attendance Paste panel
  const [waText, setWaText] = useState('');
  const [waParsing, setWaParsing] = useState(false);
  const [parsedRows, setParsedRows] = useState<ParsedWhatsAppRow[]>([]);
  const [replaceExisting, setReplaceExisting] = useState(false);
  const [committingBatch, setCommittingBatch] = useState(false);
  const [creatingRowIdx, setCreatingRowIdx] = useState<number | null>(null);
  const [editingNewNameIdx, setEditingNewNameIdx] = useState<number | null>(null);
  const [editingNewNameText, setEditingNewNameText] = useState('');

  // Manual Entry Modal
  const [manualOpen, setManualOpen] = useState(false);
  const [workerQuery, setWorkerQuery] = useState('');
  const [selectedWorkerId, setSelectedWorkerId] = useState('');
  const [manualStatus, setManualStatus] = useState<AttendanceStatus>('present');
  const [arrivalTime, setArrivalTime] = useState('');
  const [manualNotes, setManualNotes] = useState('');

  // Excel Import Modal
  const [excelOpen, setExcelOpen] = useState(false);
  const [excelRows, setExcelRows] = useState<ParsedWhatsAppRow[]>([]);

  // Delete & Bulk Replace Confirmations
  const [deleteTarget, setDeleteTarget] = useState<EnrichedAttendanceRow | null>(null);
  const [deletingAttendance, setDeletingAttendance] = useState(false);
  const [savingManual, setSavingManual] = useState(false);
  const [confirmReplaceOpen, setConfirmReplaceOpen] = useState(false);
  const [pendingCommitTarget, setPendingCommitTarget] = useState<'whatsapp' | 'excel' | null>(null);

  const attendanceQuery = useQuery({
    queryKey: ['attendance', operationalDate, statusFilter, search],
    queryFn: async () => {
      const params = new URLSearchParams({ date: operationalDate });
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (search.trim()) params.set('search', search.trim());
      const res = await apiFetch<AttendanceResponse>(`/api/attendance?${params.toString()}`);
      if (!res.ok || !res.data) {
        throwApiError(res, 'Could not load attendance.');
      }
      return res.data;
    },
    enabled: canView,
    placeholderData: keepPreviousData,
    ...CACHE_POLICY.realtimeOperational,
  });

  const workersQuery = useQuery({
    queryKey: ['workers', 'all'],
    queryFn: async () => {
      const res = await apiFetch<{ workers: WorkerDTO[] }>('/api/workers?limit=500');
      if (!res.ok || !res.data) return [];
      return res.data.workers;
    },
    enabled: canView && canCreate,
    placeholderData: keepPreviousData,
    ...CACHE_POLICY.referenceCatalog,
  });

  const workers = useMemo(() => workersQuery.data ?? [], [workersQuery.data]);
  const data = attendanceQuery.data ?? null;

  // Restore WhatsApp draft from IndexedDB per operationalDate without sync setState in effect
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const draft = await getOfflineDraft(`whatsapp:${operationalDate}`);
      if (cancelled) return;
      if (draft && typeof draft.payload?.rawText === 'string') {
        setWaText(draft.payload.rawText);
      } else {
        setWaText('');
      }
      setParsedRows([]);
      setEditingNewNameIdx(null);
    })();
    return () => {
      cancelled = true;
    };
  }, [operationalDate]);

  const invalidateAttendanceRelated = () => {
    void queryClient.invalidateQueries({ queryKey: ['attendance'] });
    void queryClient.invalidateQueries({ queryKey: ['distribution'] });
    void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
  };

  const handleWaTextChange = (val: string) => {
    setWaText(val);
    if (val.trim()) {
      setSyncStatus('offline_draft');
      void saveOfflineDraft({
        id: `whatsapp:${operationalDate}`,
        module: 'attendance',
        operationalDate,
        payload: { rawText: val },
        updatedAt: new Date().toISOString(),
      });
    } else {
      void deleteOfflineDraft(`whatsapp:${operationalDate}`);
    }
  };

  const handleClearPaste = async () => {
    setWaText('');
    setParsedRows([]);
    setEditingNewNameIdx(null);
    await deleteOfflineDraft(`whatsapp:${operationalDate}`);
    setSyncStatus('saved');
  };

  const handleParseWhatsApp = async () => {
    if (!waText.trim()) return;
    setWaParsing(true);
    const res = await apiFetch<{ rows: ParsedWhatsAppRow[] }>(
      '/api/attendance/whatsapp-parse',
      {
        method: 'POST',
        body: JSON.stringify({ operationalDate, rawText: waText }),
      }
    );
    setWaParsing(false);
    if (!res.ok || !res.data) {
      notify({ type: 'error', title: 'Parse failed', message: res.error });
      return;
    }
    setParsedRows(res.data.rows);
    setEditingNewNameIdx(null);
  };

  const handleParseExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    fd.append('operationalDate', operationalDate);
    const res = await apiFetch<{ rows: ParsedWhatsAppRow[] }>(
      '/api/attendance/import-excel',
      { method: 'POST', body: fd }
    );
    if (!res.ok || !res.data) {
      notify({ type: 'error', title: 'Excel parse failed', message: res.error });
      return;
    }
    setExcelRows(res.data.rows);
  };

  const updateRowWorkerSelection = (
    sourceList: 'whatsapp' | 'excel',
    index: number,
    workerId: string
  ) => {
    const setter = sourceList === 'whatsapp' ? setParsedRows : setExcelRows;
    setter((prev) =>
      prev.map((r, i) =>
        i === index
          ? {
              ...r,
              selectedWorkerId: workerId || null,
              matchStatus: workerId
                ? r.matchStatus === 'unknown'
                  ? 'exact'
                  : r.matchStatus
                : 'unknown',
            }
          : r
      )
    );
  };

  const updateRowStatusSelection = (
    sourceList: 'whatsapp' | 'excel',
    index: number,
    status: AttendanceStatus
  ) => {
    const setter = sourceList === 'whatsapp' ? setParsedRows : setExcelRows;
    setter((prev) =>
      prev.map((r, i) => (i === index ? { ...r, extractedStatus: status } : r))
    );
  };

  const removePreviewRow = (sourceList: 'whatsapp' | 'excel', index: number) => {
    const setter = sourceList === 'whatsapp' ? setParsedRows : setExcelRows;
    setter((prev) => prev.filter((_, i) => i !== index));
    if (editingNewNameIdx === index) setEditingNewNameIdx(null);
  };

  // Inline 1-click Name-Only Worker Registration without losing pasted preview state
  const handleInlineAddWorker = async (
    mode: 'whatsapp' | 'excel',
    index: number,
    nameToCreate: string
  ) => {
    const trimmed = nameToCreate.trim();
    if (trimmed.length < 2) {
      notify({
        type: 'warning',
        title: 'Name too short',
        message: 'Worker name must be at least 2 characters.',
      });
      return;
    }
    setCreatingRowIdx(index);
    const res = await apiFetch<{ worker: WorkerDTO }>('/api/workers', {
      method: 'POST',
      body: JSON.stringify({ arabicName: trimmed }),
    });
    setCreatingRowIdx(null);

    if (!res.ok || !res.data) {
      notify({ type: 'error', title: 'Could not add worker', message: res.error });
      return;
    }

    const created = res.data.worker;
    const setter = mode === 'whatsapp' ? setParsedRows : setExcelRows;
    setter((prev) =>
      prev.map((r, i) =>
        i === index
          ? {
              ...r,
              selectedWorkerId: created._id,
              confidence: 'high',
              matchStatus: 'exact',
              bestMatch: {
                workerId: created._id,
                workerCode: created.workerCode,
                arabicName: created.arabicName,
                category: created.category,
                status: created.status,
                matchedAgainst: created.arabicName,
                score: 1,
              },
            }
          : r
      )
    );
    setEditingNewNameIdx(null);
    void queryClient.invalidateQueries({ queryKey: ['workers'] });
    notify({
      type: 'success',
      title: 'Worker added & linked',
      message: `${created.arabicName} (${created.workerCode})`,
    });
  };

  const handleManualCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingManual) return;
    if (!selectedWorkerId) {
      notify({ type: 'warning', title: 'Select a worker first' });
      return;
    }

    setSavingManual(true);
    try {
      const res = await resilientMutate<{ inactiveWorkerWarning?: string | null }>({
        endpoint: '/api/attendance',
        method: 'POST',
        body: {
          operationalDate,
          workerId: selectedWorkerId,
          status: manualStatus,
          arrivalTime: arrivalTime || '',
          source: 'manual',
          notes: manualNotes,
        },
        entityLabel: `Attendance (${operationalDate})`,
        operationalDate,
        allowOfflineQueue: true,
      });

      if (res.ok) {
        notify({
          type: res.data?.inactiveWorkerWarning ? 'warning' : 'success',
          title: 'Attendance recorded',
          message: res.data?.inactiveWorkerWarning || 'Saved to MongoDB.',
        });
        setManualOpen(false);
        setSelectedWorkerId('');
        setArrivalTime('');
        setManualNotes('');
        invalidateAttendanceRelated();
      } else if (res.queuedOffline) {
        notify({ type: 'warning', title: 'Saved offline', message: res.error });
        setManualOpen(false);
      } else {
        notify({ type: 'error', title: 'Could not record attendance', message: res.error });
      }
    } finally {
      setSavingManual(false);
    }
  };

  const handleInlineStatusChange = async (
    row: EnrichedAttendanceRow,
    nextStatus: AttendanceStatus
  ) => {
    const res = await resilientMutate<{ removedDistribution?: boolean }>({
      endpoint: `/api/attendance/${row._id}`,
      method: 'PATCH',
      body: {
        status: nextStatus,
        expectedVersion: row.version,
      },
      entityLabel: `${row.worker?.arabicName || row.workerNameSnapshot || 'Worker'} attendance`,
      operationalDate,
      baseVersion: row.version,
      allowOfflineQueue: true,
    });

    if (res.ok) {
      notify({
        type: res.data?.removedDistribution ? 'warning' : 'success',
        title: 'Attendance updated',
        message: res.data?.removedDistribution
          ? 'Worker marked Absent and removed from today’s distribution group.'
          : undefined,
      });
      invalidateAttendanceRelated();
    } else {
      notify({
        type: res.queuedOffline ? 'warning' : 'error',
        title: res.queuedOffline ? 'Queued offline' : 'Update failed',
        message: res.error,
      });
    }
  };

  const handleDeleteAttendance = async () => {
    if (!deleteTarget || deletingAttendance) return;
    setDeletingAttendance(true);
    try {
      const res = await apiFetch<{ removedDistribution: boolean }>(
        `/api/attendance/${deleteTarget._id}`,
        { method: 'DELETE' }
      );
      if (res.ok) {
        notify({
          type: 'success',
          title: 'Attendance record removed',
          message: res.data?.removedDistribution
            ? 'Associated same-day distribution assignment was also cleared.'
            : undefined,
        });
        invalidateAttendanceRelated();
      } else {
        notify({ type: 'error', title: 'Delete failed', message: res.error });
      }
    } finally {
      setDeletingAttendance(false);
      setDeleteTarget(null);
    }
  };

  const executeBatchCommit = async (mode: 'whatsapp' | 'excel') => {
    const rows = mode === 'whatsapp' ? parsedRows : excelRows;
    const confirmed = rows
      .filter((r) => r.selectedWorkerId && !r.isDuplicateInPaste)
      .map((r) => ({
        workerId: r.selectedWorkerId!,
        status: r.extractedStatus,
        arrivalTime: r.arrivalTime || '',
        notes: r.notes || '',
      }));

    if (confirmed.length === 0) {
      notify({
        type: 'warning',
        title: 'No confirmed worker rows selected',
        message: 'Match, select, or add workers before saving attendance.',
      });
      return;
    }

    setCommittingBatch(true);
    const res = await apiFetch<{
      createdCount: number;
      updatedCount: number;
      skippedDuplicates: number;
      inactiveWarnings: string[];
    }>('/api/attendance/bulk', {
      method: 'POST',
      body: JSON.stringify({
        operationalDate,
        source: mode,
        replaceExisting,
        records: confirmed,
      }),
    });
    setCommittingBatch(false);

    if (!res.ok || !res.data) {
      notify({ type: 'error', title: 'Batch save failed', message: res.error });
      return;
    }

    notify({
      type: res.data.inactiveWarnings.length > 0 ? 'warning' : 'success',
      title: 'Attendance saved',
      message: `Created ${res.data.createdCount}, updated ${res.data.updatedCount}, skipped ${res.data.skippedDuplicates} duplicates.`,
    });

    if (mode === 'whatsapp') {
      await deleteOfflineDraft(`whatsapp:${operationalDate}`);
      setWaText('');
      setParsedRows([]);
    } else {
      setExcelRows([]);
      setExcelOpen(false);
    }
    setSyncStatus('saved');
    invalidateAttendanceRelated();
  };

  const triggerCommit = (mode: 'whatsapp' | 'excel') => {
    const rows = mode === 'whatsapp' ? parsedRows : excelRows;
    const unconfirmedCount = rows.filter(
      (r) => !r.selectedWorkerId && !r.isDuplicateInPaste
    ).length;
    if (replaceExisting || unconfirmedCount > 0) {
      setPendingCommitTarget(mode);
      setConfirmReplaceOpen(true);
      return;
    }
    void executeBatchCommit(mode);
  };

  const filteredModalWorkers = useMemo(() => {
    if (!workerQuery.trim()) return workers;
    const q = workerQuery.toLowerCase();
    return workers.filter(
      (w) =>
        w.workerCode.toLowerCase().includes(q) ||
        w.arabicName.toLowerCase().includes(q) ||
        (w.englishName || '').toLowerCase().includes(q)
    );
  }, [workers, workerQuery]);

  const renderDistributionCell = (r: EnrichedAttendanceRow) => {
    if (r.status === 'absent') {
      return <span className="text-xs text-zinc-500">Not eligible</span>;
    }
    if (r.isDistributed) {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          <span dir="auto" className="font-arabic">
            Distributed ·{' '}
            {r.distributionResponsible || r.distributionGroupName || 'Assigned'}
          </span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-400">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
        <span>Undistributed</span>
      </span>
    );
  };

  const columns: DataColumn<EnrichedAttendanceRow>[] = [
    {
      key: 'name',
      header: 'Worker Name',
      render: (r) => (
        <div className="flex items-center justify-between gap-3">
          <span className="font-mono-tabular text-[11px] text-zinc-500">
            {r.worker?.workerCode || '—'}
          </span>
          <div dir="rtl" lang="ar" className="font-arabic flex-1 text-right">
            <div className="font-medium text-zinc-100">
              {r.worker?.arabicName || r.workerNameSnapshot || 'Unknown'}
            </div>
            {r.worker?.status === 'inactive' ? (
              <div className="text-[11px] font-medium text-amber-400">
                Inactive in Registry
              </div>
            ) : null}
          </div>
        </div>
      ),
    },
    {
      key: 'source',
      header: 'Source',
      render: (r) => (
        <span className="text-xs text-zinc-400">
          {SOURCE_LABELS[r.source] || r.source}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Attendance Status',
      render: (r) =>
        canUpdate ? (
          <select
            value={r.status}
            onChange={(e) =>
              handleInlineStatusChange(r, e.target.value as AttendanceStatus)
            }
            className={selectClass}
          >
            <option value="present">Present</option>
            <option value="late">Late</option>
            <option value="absent">Absent</option>
          </select>
        ) : (
          <StatusBadge status={r.status} />
        ),
    },
    {
      key: 'distribution',
      header: 'Distribution Status',
      render: renderDistributionCell,
    },
    ...(canDelete
      ? [
          {
            key: 'actions',
            header: 'Actions',
            align: 'right' as const,
            render: (r: EnrichedAttendanceRow) => (
              <button
                type="button"
                onClick={() => setDeleteTarget(r)}
                title="Remove attendance record"
                className="rounded p-1.5 text-zinc-400 hover:bg-rose-500/15 hover:text-rose-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            ),
          },
        ]
      : []),
  ];

  const renderInlineMatchControls = (
    row: ParsedWhatsAppRow,
    idx: number,
    mode: 'whatsapp' | 'excel'
  ) => {
    const isEditingThisNewName = mode === 'whatsapp' && editingNewNameIdx === idx;
    return (
      <div className="flex flex-col gap-1.5">
        <select
          value={row.selectedWorkerId || ''}
          onChange={(e) => updateRowWorkerSelection(mode, idx, e.target.value)}
          className="h-8 w-full rounded-md border border-white/[0.09] bg-[#161920] px-2 text-xs text-zinc-100 focus:border-violet-500/70 focus:outline-none md:min-w-[205px] md:max-w-[260px]"
        >
          <option value="">
            {row.confidence === 'unknown'
              ? '— Select existing or add below —'
              : '— Confirm / Select Worker —'}
          </option>
          {row.candidates.length > 0 ? (
            <optgroup label="Suggested Matches">
              {row.candidates.map((c) => (
                <option key={c.workerId} value={c.workerId}>
                  {c.workerCode} · {c.arabicName} ({Math.round(c.score * 100)}%)
                </option>
              ))}
            </optgroup>
          ) : null}
          <optgroup label="All Registered Workers">
            {workers.map((w) => (
              <option key={w._id} value={w._id}>
                {w.workerCode} · {w.arabicName}
              </option>
            ))}
          </optgroup>
        </select>

        {!row.selectedWorkerId && !row.isDuplicateInPaste && canCreateWorker ? (
          isEditingThisNewName ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <input
                type="text"
                dir="rtl"
                lang="ar"
                value={editingNewNameText}
                onChange={(e) => setEditingNewNameText(e.target.value)}
                className="font-arabic h-8 min-w-[140px] flex-1 rounded border border-violet-500/50 bg-[#09090b] px-2 text-right text-xs text-zinc-100 focus:outline-none sm:h-7"
              />
              <button
                type="button"
                disabled={creatingRowIdx === idx}
                onClick={() => handleInlineAddWorker(mode, idx, editingNewNameText)}
                className="h-8 rounded bg-violet-600 px-2.5 text-[11px] font-medium text-white hover:bg-violet-500 disabled:opacity-50 sm:h-7"
              >
                {creatingRowIdx === idx ? 'Adding...' : 'Save'}
              </button>
              <button
                type="button"
                onClick={() => setEditingNewNameIdx(null)}
                className="h-8 rounded border border-white/[0.08] px-2 text-[11px] text-zinc-400 hover:text-zinc-100 sm:h-7"
              >
                Cancel
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={creatingRowIdx === idx}
                onClick={() => handleInlineAddWorker(mode, idx, row.extractedName)}
                className="inline-flex h-7 items-center gap-1 rounded border border-violet-500/35 bg-violet-500/15 px-2 text-[11px] font-medium text-violet-200 hover:bg-violet-500/25 disabled:opacity-50"
              >
                <UserPlus className="h-3 w-3" />
                {creatingRowIdx === idx ? 'Adding...' : 'Add Worker'}
              </button>
              {mode === 'whatsapp' ? (
                <button
                  type="button"
                  onClick={() => {
                    setEditingNewNameIdx(idx);
                    setEditingNewNameText(row.extractedName);
                  }}
                  className="text-[11px] text-zinc-400 hover:text-zinc-200 hover:underline"
                >
                  Edit spelling first
                </button>
              ) : null}
            </div>
          )
        ) : null}
      </div>
    );
  };

  const renderImportPreviewTable = (
    rows: ParsedWhatsAppRow[],
    mode: 'whatsapp' | 'excel'
  ) => (
    <div className="space-y-3">
      {/* Mobile stacked preview cards */}
      <div className="max-h-96 space-y-2 overflow-y-auto md:hidden">
        {rows.map((row, idx) => (
          <div
            key={`${row.lineNumber}-${idx}`}
            className={cn(
              'rounded-lg border p-3 space-y-2.5',
              row.isDuplicateInPaste
                ? 'border-rose-500/30 bg-rose-500/[0.05]'
                : !row.selectedWorkerId
                  ? 'border-amber-500/30 bg-amber-500/[0.04]'
                  : 'border-white/[0.08] bg-[#0c0e12]'
            )}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="font-mono-tabular text-[11px] text-zinc-500">
                  #{idx + 1}
                </span>
                <StatusBadge status={row.matchStatus} />
              </div>
              <button
                type="button"
                onClick={() => removePreviewRow(mode, idx)}
                title="Remove line from preview"
                className="flex h-7 w-7 items-center justify-center rounded text-zinc-500 hover:bg-white/[0.06] hover:text-rose-300"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div
              dir="rtl"
              lang="ar"
              className="font-arabic text-right text-sm font-medium text-zinc-100"
            >
              {row.extractedName}
            </div>

            {row.isDuplicateInPaste ? (
              <div className="text-[11px] font-medium text-rose-400">
                Duplicate in pasted list (skipped on save)
              </div>
            ) : null}
            {row.alreadyRecordedToday ? (
              <div className="text-[11px] font-medium text-violet-300">
                Already recorded on {operationalDate}
              </div>
            ) : null}

            {renderInlineMatchControls(row, idx, mode)}

            <div className="flex items-center justify-between gap-2 border-t border-white/[0.06] pt-2">
              <span className="text-[11px] text-zinc-400">Attendance</span>
              <select
                value={row.extractedStatus}
                onChange={(e) =>
                  updateRowStatusSelection(
                    mode,
                    idx,
                    e.target.value as AttendanceStatus
                  )
                }
                className={selectClass}
              >
                <option value="present">Present</option>
                <option value="late">Late</option>
                <option value="absent">Absent</option>
              </select>
            </div>
          </div>
        ))}
      </div>

      {/* Desktop preview table */}
      <div className="hidden max-h-96 overflow-auto rounded-lg border border-white/[0.08] bg-[#0c0e12] md:block">
        <table className="w-full text-left text-xs">
          <thead className="sticky top-0 z-10 border-b border-white/[0.08] bg-[#151820] text-[11px] uppercase tracking-wider text-zinc-400">
            <tr>
              <th className="px-3 py-2">#</th>
              <th className="px-3 py-2">Original Pasted Name</th>
              <th className="px-3 py-2">Matched Database Name</th>
              <th className="px-3 py-2">Match Status</th>
              <th className="px-3 py-2">Attendance</th>
              <th className="px-3 py-2 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.05]">
            {rows.map((row, idx) => (
              <tr
                key={`${row.lineNumber}-${idx}`}
                className={
                  row.isDuplicateInPaste
                    ? 'bg-rose-500/[0.05]'
                    : !row.selectedWorkerId
                      ? 'bg-amber-500/[0.04]'
                      : 'hover:bg-white/[0.02]'
                }
              >
                <td className="font-mono-tabular px-3 py-2 text-zinc-500">
                  {idx + 1}
                </td>
                <td className="px-3 py-2">
                  <div
                    dir="rtl"
                    lang="ar"
                    className="font-arabic text-right text-[13px] font-medium text-zinc-100"
                  >
                    {row.extractedName}
                  </div>
                  {row.isDuplicateInPaste ? (
                    <div className="mt-0.5 text-[11px] font-medium text-rose-400">
                      Duplicate in pasted list (skipped on save)
                    </div>
                  ) : null}
                  {row.alreadyRecordedToday ? (
                    <div className="mt-0.5 text-[11px] font-medium text-violet-300">
                      Already recorded on {operationalDate}
                    </div>
                  ) : null}
                </td>
                <td className="px-3 py-2">
                  {renderInlineMatchControls(row, idx, mode)}
                </td>
                <td className="px-3 py-2">
                  <StatusBadge status={row.matchStatus} />
                </td>
                <td className="px-3 py-2">
                  <select
                    value={row.extractedStatus}
                    onChange={(e) =>
                      updateRowStatusSelection(
                        mode,
                        idx,
                        e.target.value as AttendanceStatus
                      )
                    }
                    className={selectClass}
                  >
                    <option value="present">Present</option>
                    <option value="late">Late</option>
                    <option value="absent">Absent</option>
                  </select>
                </td>
                <td className="px-3 py-2 text-right">
                  <button
                    type="button"
                    onClick={() => removePreviewRow(mode, idx)}
                    title="Remove line from preview"
                    className="rounded p-1 text-zinc-500 hover:bg-white/[0.06] hover:text-rose-300"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] pt-3">
        <label className="flex cursor-pointer items-start gap-2 text-xs text-zinc-300">
          <input
            type="checkbox"
            checked={replaceExisting}
            onChange={(e) => setReplaceExisting(e.target.checked)}
            className="mt-0.5 h-3.5 w-3.5 rounded border-white/20 bg-[#0c0e12] accent-violet-600"
          />
          <span>
            Overwrite existing records for already-recorded workers on{' '}
            <span className="font-mono-tabular">{operationalDate}</span>
          </span>
        </label>
        <button
          type="button"
          disabled={committingBatch}
          onClick={() => triggerCommit(mode)}
          className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-md bg-violet-600 px-4 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50 sm:w-auto"
        >
          {committingBatch ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <CheckCircle2 className="h-3.5 w-3.5" />
          )}
          {committingBatch
            ? 'Saving...'
            : `Confirm & Save (${
                rows.filter((r) => r.selectedWorkerId && !r.isDuplicateInPaste).length
              })`}
        </button>
      </div>
    </div>
  );

  if (!canView) {
    return (
      <div className="space-y-4">
        <PageHeader
          meta={
            <>
              <span>Authoritative Daily Workforce Availability</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular">{operationalDate}</span>
            </>
          }
          title="Daily Attendance — Morning T2"
          description="Paste the morning WhatsApp roster for instant Arabic matching, or record attendance manually and via Excel."
        />
        <AccessDeniedState
          title="Attendance Access Restricted"
          description="You do not have permission to view daily attendance records."
          requiredPermission="workforce.attendance.view"
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader
        meta={
          <>
            <span>Authoritative Daily Workforce Availability</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-tabular">{operationalDate}</span>
          </>
        }
        title="Daily Attendance — Morning T2"
        description="Paste the morning WhatsApp roster for instant Arabic matching, or record attendance manually and via Excel."
        actions={
          canCreate ? (
            <>
              <button
                type="button"
                onClick={() => setExcelOpen(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-white/[0.09] bg-[#161920] px-3 text-xs font-medium text-zinc-200 hover:bg-white/[0.06] whitespace-nowrap"
              >
                <Upload className="h-3.5 w-3.5" />
                Excel Import
              </button>
              <button
                type="button"
                onClick={() => setManualOpen(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-md bg-violet-600 px-3.5 text-xs font-medium text-white hover:bg-violet-500 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                Manual Entry
              </button>
            </>
          ) : null
        }
      />

      {data ? (
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
          <StatCard
            variant="compact"
            label="Total Recorded"
            value={data.summary.totalRecorded}
          />
          <StatCard
            variant="compact"
            tone="emerald"
            label="Present"
            value={data.summary.present}
          />
          <StatCard
            variant="compact"
            tone="amber"
            label="Late"
            value={data.summary.late}
          />
          <StatCard
            variant="compact"
            tone="rose"
            label="Absent"
            value={data.summary.absent}
          />
          <StatCard
            variant="compact"
            tone="violet"
            className="col-span-2 sm:col-span-1"
            label="Eligible Undistributed"
            value={Math.max(
              0,
              data.summary.presentOrLate - data.summary.distributedCount
            )}
          />
        </div>
      ) : null}

      {/* Prominent Inline Morning Attendance Paste Panel */}
      {canCreate ? (
        <SectionPanel
          title="Morning Attendance List (WhatsApp Paste)"
          subtitle="Paste Arabic or English names line-by-line, process matches, add unknown workers inline, then confirm."
          icon={<MessageSquareText className="h-4 w-4 text-violet-400" />}
          action={
            waText.trim() ? (
              <button
                type="button"
                onClick={handleClearPaste}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-white/[0.08] bg-[#161920] px-2.5 text-xs font-medium text-zinc-300 hover:bg-white/[0.06]"
              >
                <RotateCcw className="h-3 w-3" />
                Clear List
              </button>
            ) : null
          }
        >
          <div className="space-y-3">
            <textarea
              dir="auto"
              rows={4}
              value={waText}
              onChange={(e) => handleWaTextChange(e.target.value)}
              placeholder={`مثال:\n1- أحمد محمد العلي\n2- محمود خالد السعيد 08:15 متأخر\n3- علي حسن غائب`}
              className="font-arabic w-full rounded-md border border-white/[0.09] bg-[#0c0e12] p-3 text-sm leading-relaxed text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500/70 focus:outline-none focus:ring-2 focus:ring-violet-500/20"
            />

            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <span className="text-xs text-zinc-500">
                {waText.trim()
                  ? 'Unsaved paste draft backed up locally in IndexedDB.'
                  : 'Conservative Arabic matching highlights ambiguous or unknown names for your confirmation.'}
              </span>
              <button
                type="button"
                disabled={waParsing || !waText.trim()}
                onClick={handleParseWhatsApp}
                className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-md bg-violet-600 px-4 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-45 sm:w-auto"
              >
                {waParsing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                {waParsing ? 'Processing...' : 'Process List'}
              </button>
            </div>

            {parsedRows.length > 0 ? renderImportPreviewTable(parsedRows, 'whatsapp') : null}
          </div>
        </SectionPanel>
      ) : null}

      <FilterBar>
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="Search recorded attendance by Arabic name, English name, or ID..."
          className="w-full sm:min-w-[240px] sm:flex-1"
        />
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-xs font-medium text-zinc-200 focus:border-violet-500/70 focus:outline-none sm:w-auto"
        >
          <option value="all">All Statuses</option>
          <option value="present">Present</option>
          <option value="late">Late</option>
          <option value="absent">Absent</option>
        </select>
      </FilterBar>

      <SavedFilterBar
        module="attendance"
        currentConfig={{
          search: search.trim() || undefined,
          status: statusFilter as 'all' | 'present' | 'late' | 'absent',
          dateMode: 'fixed',
          fixedDate: operationalDate,
        }}
        hasActiveFilters={Boolean(search.trim()) || statusFilter !== 'all'}
        onApplyFilter={(cfg) => {
          setSearch(typeof cfg.search === 'string' ? cfg.search : '');
          setStatusFilter(
            cfg.status === 'present' || cfg.status === 'late' || cfg.status === 'absent'
              ? cfg.status
              : 'all'
          );
          if (cfg.dateMode === 'today') {
            setOperationalDate(getDamascusToday());
          } else if (
            cfg.dateMode === 'fixed' &&
            typeof cfg.fixedDate === 'string' &&
            isValidDateString(cfg.fixedDate)
          ) {
            setOperationalDate(cfg.fixedDate);
          }
        }}
        onResetFilters={() => {
          setSearch('');
          setStatusFilter('all');
        }}
      />

      {attendanceQuery.isLoading && !data ? (
        <LoadingState rows={6} />
      ) : attendanceQuery.isError && !data ? (
        <ErrorState
          error={attendanceQuery.error}
          onRetry={() => attendanceQuery.refetch()}
        />
      ) : !data || data.records.length === 0 ? (
        <EmptyState
          title={`No attendance recorded for ${operationalDate}`}
          description="Only explicitly entered or imported records count. Paste a morning list above or record workers manually."
          action={
            canCreate ? (
              <button
                type="button"
                onClick={() => setManualOpen(true)}
                className="h-9 rounded-md bg-violet-600 px-3.5 text-xs font-medium text-white hover:bg-violet-500"
              >
                Manual Entry
              </button>
            ) : undefined
          }
        />
      ) : (
        <>
          {attendanceQuery.isError ? (
            <ErrorState
              title="Background refresh delayed"
              error={attendanceQuery.error}
              onRetry={() => attendanceQuery.refetch()}
            />
          ) : null}
          <DataTable
            compact
            columns={columns}
            data={data.records}
            rowKey={(r) => r._id}
            mobileRender={(r) => (
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-500">
                    <span className="font-mono-tabular font-medium text-zinc-400">
                      {r.worker?.workerCode || '—'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{SOURCE_LABELS[r.source] || r.source}</span>
                  </div>
                  {canDelete ? (
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(r)}
                      title="Remove attendance record"
                      className="flex h-7 w-7 items-center justify-center rounded text-zinc-400 hover:bg-rose-500/15 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                </div>

                <div dir="rtl" lang="ar" className="font-arabic text-right">
                  <div className="text-sm font-medium text-zinc-100">
                    {r.worker?.arabicName || r.workerNameSnapshot || 'Unknown'}
                  </div>
                  {r.worker?.status === 'inactive' ? (
                    <div className="text-[11px] font-medium text-amber-400">
                      Inactive in Registry
                    </div>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-2">
                  <div>{renderDistributionCell(r)}</div>
                  {canUpdate ? (
                    <select
                      value={r.status}
                      onChange={(e) =>
                        handleInlineStatusChange(r, e.target.value as AttendanceStatus)
                      }
                      className={selectClass}
                    >
                      <option value="present">Present</option>
                      <option value="late">Late</option>
                      <option value="absent">Absent</option>
                    </select>
                  ) : (
                    <StatusBadge status={r.status} />
                  )}
                </div>
              </div>
            )}
          />
        </>
      )}

      {/* Manual Entry Modal */}
      <FormDialog
        open={manualOpen}
        onClose={() => setManualOpen(false)}
        title={`Record Attendance (${operationalDate})`}
        description="Select a worker from the central registry. Duplicate entries for the same date are blocked."
      >
        <form onSubmit={handleManualCreate} className="space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-zinc-300">
              Filter Employee
            </label>
            <input
              type="text"
              dir="auto"
              value={workerQuery}
              onChange={(e) => setWorkerQuery(e.target.value)}
              placeholder="Type Worker ID or Arabic/English name..."
              className="mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500/70 focus:outline-none focus:ring-2 focus:ring-violet-500/20"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-300">
              Select Employee *
            </label>
            <select
              required
              value={selectedWorkerId}
              onChange={(e) => setSelectedWorkerId(e.target.value)}
              className="mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100 focus:border-violet-500/70 focus:outline-none"
            >
              <option value="">Choose worker...</option>
              {filteredModalWorkers.map((w) => (
                <option key={w._id} value={w._id}>
                  {w.workerCode} — {w.arabicName} ({w.category}
                  {w.status === 'inactive' ? ' · INACTIVE' : ''})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-zinc-300">
                Status *
              </label>
              <select
                value={manualStatus}
                onChange={(e) => setManualStatus(e.target.value as AttendanceStatus)}
                className="mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100 focus:border-violet-500/70 focus:outline-none"
              >
                <option value="present">Present</option>
                <option value="late">Late</option>
                <option value="absent">Absent</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-300">
                Arrival Time (optional)
              </label>
              <input
                type="time"
                value={arrivalTime}
                onChange={(e) => setArrivalTime(e.target.value)}
                className="font-mono-tabular mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100 focus:border-violet-500/70 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-300">Notes</label>
            <input
              type="text"
              dir="auto"
              value={manualNotes}
              onChange={(e) => setManualNotes(e.target.value)}
              className="mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100 focus:border-violet-500/70 focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2 border-t border-white/[0.08] pt-3">
            <button
              type="button"
              onClick={() => setManualOpen(false)}
              className="h-9 rounded-md border border-white/[0.08] bg-[#161920] px-3.5 text-xs font-medium text-zinc-300 hover:bg-white/[0.06]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingManual}
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-violet-600 px-4 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50"
            >
              {savingManual ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              {savingManual ? 'Saving...' : 'Save Record'}
            </button>
          </div>
        </form>
      </FormDialog>

      {/* Excel Attendance Import Modal */}
      <ImportDialog
        open={excelOpen}
        onClose={() => setExcelOpen(false)}
        title={`Import Daily Attendance Excel (${operationalDate})`}
        description="Columns supported: Worker ID, Name, Status (Present/Late/Absent), Arrival Time, Notes."
      >
        <div className="space-y-4">
          <input
            type="file"
            accept=".xlsx"
            onChange={handleParseExcel}
            className="block w-full text-xs text-zinc-400 file:mr-3 file:rounded-md file:border file:border-white/[0.1] file:bg-[#161920] file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-zinc-200"
          />
          {excelRows.length > 0 ? renderImportPreviewTable(excelRows, 'excel') : null}
        </div>
      </ImportDialog>

      <ConfirmationDialog
        open={Boolean(deleteTarget)}
        onClose={() => !deletingAttendance && setDeleteTarget(null)}
        onConfirm={handleDeleteAttendance}
        loading={deletingAttendance}
        title="Confirm Attendance Record Deletion"
        whatWillHappen="Removes this attendance entry for the selected operational date. If the worker was distributed today, their distribution assignment will also be cleared."
        affectedRecords={
          deleteTarget
            ? `${deleteTarget.worker?.workerCode || ''} · ${
                deleteTarget.worker?.arabicName || deleteTarget.workerNameSnapshot || ''
              } (${operationalDate})`
            : ''
        }
        reversible={true}
        confirmLabel="Remove Attendance"
      />

      <ConfirmationDialog
        open={confirmReplaceOpen}
        onClose={() => setConfirmReplaceOpen(false)}
        onConfirm={() => {
          const target = pendingCommitTarget;
          setConfirmReplaceOpen(false);
          if (target) void executeBatchCommit(target);
        }}
        title="Confirm Batch Attendance Import"
        whatWillHappen={
          replaceExisting
            ? 'Confirmed rows will be saved and any existing attendance records for matched workers on this date will be overwritten.'
            : 'Confirmed rows will be saved. Any unconfirmed or unknown lines will NOT be imported.'
        }
        affectedRecords={`Operational Date: ${operationalDate}`}
        reversible={true}
        danger={replaceExisting}
        confirmLabel="Confirm & Save Attendance"
      />
    </div>
  );
}
