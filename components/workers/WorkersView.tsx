'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import {
  Plus,
  ListPlus,
  Download,
  GitMerge,
  Eye,
  Edit3,
  Trash2,
  X,
  CheckCircle2,
  Loader2,
} from 'lucide-react';
import {
  apiFetch,
  downloadAuthenticatedFile,
  throwApiError,
} from '@/lib/client-api';
import { CACHE_POLICY } from '@/lib/cache-policy';
import { useAppStore } from '@/stores/app-store';
import { usePermissions } from '@/hooks/use-permissions';
import { PageHeader } from '@/components/ui/PagePrimitives';
import { DataTable, DataColumn, Pagination } from '@/components/ui/DataTable';
import {
  EmptyState,
  ErrorState,
  FilterBar,
  LoadingState,
  SearchInput,
} from '@/components/ui/DataStates';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { ConfirmationDialog, FormDialog } from '@/components/ui/Dialogs';
import { AccessDeniedState } from '@/components/ui/PermissionGate';
import { SavedFilterBar } from '@/components/filters/SavedFilterBar';
import type { WorkerDTO } from '@/types/domain';
import type { ParsedWorkerPasteRow } from '@/app/api/workers/bulk-paste/route';

interface WorkerProfilePayload {
  worker: WorkerDTO;
  attendanceHistory: Array<{
    _id: string;
    operationalDate: string;
    status: string;
    arrivalTime?: string;
    source: string;
  }>;
  distributionHistory: Array<{
    _id: string;
    operationalDate: string;
    groupId?: { name?: string; responsiblePerson?: string };
  }>;
}


interface WorkersResponse {
  workers: WorkerDTO[];
  pagination: { page: number; totalPages: number; total: number };
}

const DEFAULT_CATEGORIES = [
  'General',
  'Site Engineer',
  'Foreman',
  'Steel Fixer',
  'Carpenter',
  'Mason',
  'Electrician',
  'Plumber',
  'Equipment Operator',
  'General Laborer',
  'Safety Officer',
  'Surveyor',
];

const inputClass =
  'mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500/70 focus:outline-none focus:ring-2 focus:ring-violet-500/20';

export function WorkersView() {
  const queryClient = useQueryClient();
  const notify = useAppStore((s) => s.notify);
  const { can } = usePermissions();

  const canView = can('workforce.workers.view');
  const canCreate = can('workforce.workers.create');
  const canUpdate = can('workforce.workers.update');
  const canDelete = can('workforce.workers.delete');
  const canExport = can('workforce.workers.export');
  const canMerge = can('workforce.workers.merge');

  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const t = setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      const urlSearch = params.get('search');
      if (urlSearch) setSearch(urlSearch);
    }, 0);
    return () => clearTimeout(t);
  }, []);

  // Create (Name only) / Edit (Full) modal
  const [formOpen, setFormOpen] = useState(false);
  const [editingWorker, setEditingWorker] = useState<WorkerDTO | null>(null);
  const [workerCode, setWorkerCode] = useState('');
  const [arabicName, setArabicName] = useState('');
  const [englishName, setEnglishName] = useState('');
  const [aliasesText, setAliasesText] = useState('');
  const [phone, setPhone] = useState('');
  const [category, setCategory] = useState('General');
  const [status, setStatus] = useState<'active' | 'inactive'>('active');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  // Profile modal
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileData, setProfileData] = useState<WorkerProfilePayload | null>(null);

  // Paste list import modal
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteRows, setPasteRows] = useState<ParsedWorkerPasteRow[]>([]);
  const [pasteParsing, setPasteParsing] = useState(false);
  const [pasteCommitting, setPasteCommitting] = useState(false);

  // Safe merge modal
  const [mergeOpen, setMergeOpen] = useState(false);
  const [sourceId, setSourceId] = useState('');
  const [targetId, setTargetId] = useState('');
  const [mergeConfirmOpen, setMergeConfirmOpen] = useState(false);
  const [merging, setMerging] = useState(false);

  // Delete confirmation
  const [deleteTarget, setDeleteTarget] = useState<WorkerDTO | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [exporting, setExporting] = useState(false);

  const settingsQuery = useQuery({
    queryKey: ['settings'],
    queryFn: async () => {
      const res = await apiFetch<{ settings: { workerCategories: string[] } }>('/api/settings');
      if (!res.ok || !res.data) return { workerCategories: DEFAULT_CATEGORIES };
      return res.data.settings;
    },
    ...CACHE_POLICY.referenceCatalog,
  });

  const categories = useMemo(
    () =>
      settingsQuery.data?.workerCategories?.length
        ? settingsQuery.data.workerCategories
        : DEFAULT_CATEGORIES,
    [settingsQuery.data]
  );

  const workersQuery = useQuery({
    queryKey: ['workers', page, search, categoryFilter, statusFilter],
    enabled: canView,
    queryFn: async () => {
      const params = new URLSearchParams({
        page: String(page),
        limit: '30',
      });
      if (search.trim()) params.set('search', search.trim());
      if (categoryFilter !== 'all') params.set('category', categoryFilter);
      if (statusFilter !== 'all') params.set('status', statusFilter);

      const res = await apiFetch<WorkersResponse>(`/api/workers?${params.toString()}`);
      if (!res.ok || !res.data) {
        throwApiError(res, 'Failed to load workers.');
      }
      return res.data;
    },
    placeholderData: keepPreviousData,
    ...CACHE_POLICY.realtimeOperational,
  });

  const allWorkersForMergeQuery = useQuery({
    queryKey: ['workers', 'merge-list'],
    queryFn: async () => {
      const res = await apiFetch<WorkersResponse>('/api/workers?limit=500');
      if (!res.ok || !res.data) return [];
      return res.data.workers;
    },
    enabled: mergeOpen && canMerge,
    ...CACHE_POLICY.referenceCatalog,
  });

  const workers = useMemo(
    () => workersQuery.data?.workers ?? [],
    [workersQuery.data]
  );
  const totalPages = workersQuery.data?.pagination.totalPages ?? 1;
  const totalItems = workersQuery.data?.pagination.total ?? 0;

  const invalidateAfterMutation = () => {
    void queryClient.invalidateQueries({ queryKey: ['workers'] });
    void queryClient.invalidateQueries({ queryKey: ['attendance'] });
    void queryClient.invalidateQueries({ queryKey: ['distribution'] });
    void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
  };

  const openCreateModal = () => {
    setEditingWorker(null);
    setWorkerCode('');
    setArabicName('');
    setEnglishName('');
    setAliasesText('');
    setPhone('');
    setCategory('General');
    setStatus('active');
    setNotes('');
    setFormOpen(true);
  };

  const openEditModal = (w: WorkerDTO) => {
    setEditingWorker(w);
    setWorkerCode(w.workerCode);
    setArabicName(w.arabicName);
    setEnglishName(w.englishName || '');
    setAliasesText((w.aliases || []).join(', '));
    setPhone(w.phone || '');
    setCategory(w.category || 'General');
    setStatus(w.status);
    setNotes(w.notes || '');
    setFormOpen(true);
  };

  const handleSaveWorker = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = arabicName.trim();
    if (trimmedName.length < 2) {
      notify({
        type: 'warning',
        title: 'Worker name required',
        message: 'Enter at least 2 characters for the worker name.',
      });
      return;
    }

    setSaving(true);
    let res;
    if (editingWorker) {
      const aliases = aliasesText
        .split(/[،,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      res = await apiFetch<{ worker: WorkerDTO }>(`/api/workers/${editingWorker._id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          workerCode,
          arabicName: trimmedName,
          englishName,
          aliases,
          phone,
          category,
          status,
          notes,
        }),
      });
    } else {
      // Simplified creation: Worker Name only (workerCode auto-generated as W-XXXX)
      res = await apiFetch<{ worker: WorkerDTO }>('/api/workers', {
        method: 'POST',
        body: JSON.stringify({
          arabicName: trimmedName,
        }),
      });
    }

    setSaving(false);
    if (!res.ok || !res.data) {
      notify({ type: 'error', title: 'Could not save worker', message: res.error });
      return;
    }

    const saved = res.data.worker;
    notify({
      type: 'success',
      title: editingWorker ? 'Worker updated' : 'Worker registered',
      message: `${saved.arabicName} (${saved.workerCode}) saved to database.`,
    });
    setFormOpen(false);
    invalidateAfterMutation();
  };

  const openProfile = async (w: WorkerDTO) => {
    setProfileOpen(true);
    setProfileLoading(true);
    setProfileData(null);
    const res = await apiFetch<WorkerProfilePayload>(`/api/workers/${w._id}`);
    if (res.ok && res.data) setProfileData(res.data);
    setProfileLoading(false);
  };

  const handleDeleteWorker = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      const res = await apiFetch(`/api/workers/${deleteTarget._id}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        notify({ type: 'error', title: 'Delete blocked', message: res.error });
      } else {
        notify({
          type: 'success',
          title: 'Worker removed',
          message: `${deleteTarget.arabicName} deleted.`,
        });
        invalidateAfterMutation();
      }
    } finally {
      setDeleting(false);
      setDeleteTarget(null);
    }
  };

  const handleParsePastedWorkers = async () => {
    if (!pasteText.trim()) return;
    setPasteParsing(true);
    const res = await apiFetch<{ rows: ParsedWorkerPasteRow[] }>(
      '/api/workers/bulk-paste',
      {
        method: 'POST',
        body: JSON.stringify({ action: 'preview', rawText: pasteText }),
      }
    );
    setPasteParsing(false);
    if (!res.ok || !res.data) {
      notify({ type: 'error', title: 'Could not process list', message: res.error });
      return;
    }
    setPasteRows(res.data.rows);
  };

  const updatePasteRowName = (index: number, nextName: string) => {
    setPasteRows((prev) =>
      prev.map((r, i) =>
        i === index ? { ...r, arabicName: nextName, status: 'ready' } : r
      )
    );
  };

  const removePasteRow = (index: number) => {
    setPasteRows((prev) => prev.filter((_, i) => i !== index));
  };

  const handleCommitPastedWorkers = async () => {
    const readyNames = pasteRows
      .filter((r) => r.status === 'ready' && r.arabicName.trim().length >= 2)
      .map((r) => r.arabicName.trim());

    if (readyNames.length === 0) {
      notify({
        type: 'warning',
        title: 'No new workers to register',
        message: 'All pasted lines are duplicates or already in the registry.',
      });
      return;
    }

    setPasteCommitting(true);
    const res = await apiFetch<{ insertedCount: number; skippedCount: number }>(
      '/api/workers/bulk-paste',
      {
        method: 'POST',
        body: JSON.stringify({ action: 'commit', names: readyNames }),
      }
    );
    setPasteCommitting(false);

    if (!res.ok || !res.data) {
      notify({ type: 'error', title: 'Bulk registration failed', message: res.error });
      return;
    }

    notify({
      type: 'success',
      title: 'Workers registered',
      message: `${res.data.insertedCount} worker(s) added with auto-generated IDs${
        res.data.skippedCount > 0 ? ` (${res.data.skippedCount} skipped)` : ''
      }.`,
    });
    setPasteOpen(false);
    setPasteText('');
    setPasteRows([]);
    invalidateAfterMutation();
  };

  const handleExecuteMerge = async () => {
    if (merging) return;
    setMerging(true);
    try {
      const res = await apiFetch('/api/workers/merge', {
        method: 'POST',
        body: JSON.stringify({ sourceWorkerId: sourceId, targetWorkerId: targetId }),
      });
      setMergeConfirmOpen(false);
      if (!res.ok) {
        notify({ type: 'error', title: 'Merge failed', message: res.error });
        return;
      }
      notify({
        type: 'success',
        title: 'Duplicate workers merged',
        message: 'Historical records migrated and source alias preserved.',
      });
      setMergeOpen(false);
      setSourceId('');
      setTargetId('');
      invalidateAfterMutation();
    } finally {
      setMerging(false);
    }
  };

  const columns: DataColumn<WorkerDTO>[] = [
    {
      key: 'code',
      header: 'Worker ID',
      render: (w) => (
        <span className="font-mono-tabular text-xs font-medium text-zinc-400">
          {w.workerCode}
        </span>
      ),
    },
    {
      key: 'arabicName',
      header: 'Worker Name',
      render: (w) => (
        <div dir="rtl" lang="ar" className="font-arabic text-right font-medium text-zinc-100">
          {w.arabicName}
          {w.aliases && w.aliases.length > 0 ? (
            <div className="mt-0.5 text-[11px] font-normal text-zinc-400">
              الأسماء البديلة: {w.aliases.join(' · ')}
            </div>
          ) : null}
        </div>
      ),
    },
    {
      key: 'englishName',
      header: 'English Name',
      render: (w) => <span className="text-xs text-zinc-400">{w.englishName || '—'}</span>,
    },
    {
      key: 'category',
      header: 'Category',
      render: (w) => <span className="text-xs text-zinc-300">{w.category}</span>,
    },
    {
      key: 'status',
      header: 'Status',
      render: (w) => <StatusBadge status={w.status} />,
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (w) => (
        <div className="inline-flex items-center gap-1">
          <button
            type="button"
            onClick={() => openProfile(w)}
            title="View Profile & History"
            className="rounded p-1.5 text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100"
          >
            <Eye className="h-3.5 w-3.5" />
          </button>
          {canUpdate ? (
            <button
              type="button"
              onClick={() => openEditModal(w)}
              title="Edit Worker"
              className="rounded p-1.5 text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100"
            >
              <Edit3 className="h-3.5 w-3.5" />
            </button>
          ) : null}
          {canDelete ? (
            <button
              type="button"
              onClick={() => setDeleteTarget(w)}
              title="Delete Worker"
              className="rounded p-1.5 text-zinc-400 hover:bg-rose-500/15 hover:text-rose-300"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
      ),
    },
  ];

  const mergeCandidates = allWorkersForMergeQuery.data ?? workers;

  if (!canView) {
    return (
      <div className="space-y-4">
        <PageHeader
          meta={
            <>
              <span>Central Employee Database · Immutable Worker IDs</span>
            </>
          }
          title="Workers Registry"
          description="Manage Morning T2 personnel, Arabic name aliases, trade categories, and historical records."
        />
        <AccessDeniedState requiredPermission="workforce.workers.view" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader
        meta={<span>Central Employee Database · Immutable Worker IDs</span>}
        title="Workers Registry"
        description="Manage Morning T2 personnel, Arabic name aliases, trade categories, and historical records."
        actions={
          <>
            {canMerge ? (
              <button
                type="button"
                onClick={() => setMergeOpen(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-white/[0.09] bg-[#161920] px-3 text-xs font-medium text-zinc-200 hover:bg-white/[0.06] whitespace-nowrap"
              >
                <GitMerge className="h-3.5 w-3.5" />
                Merge Duplicates
              </button>
            ) : null}
            {canCreate ? (
              <button
                type="button"
                onClick={() => setPasteOpen(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-white/[0.09] bg-[#161920] px-3 text-xs font-medium text-zinc-200 hover:bg-white/[0.06] whitespace-nowrap"
              >
                <ListPlus className="h-3.5 w-3.5" />
                Paste List
              </button>
            ) : null}
            {canExport ? (
              <button
                type="button"
                disabled={exporting}
                onClick={async () => {
                  setExporting(true);
                  try {
                    const dl = await downloadAuthenticatedFile({
                      url: '/api/workers/export',
                      fallbackFileName: 'ASIK-T2-Workers.xlsx',
                      acceptMime:
                        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                    });
                    if (!dl.ok) {
                      notify({
                        type: 'error',
                        title: 'Workers export failed',
                        message: dl.error,
                      });
                    }
                  } finally {
                    setExporting(false);
                  }
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-white/[0.09] bg-[#161920] px-3 text-xs font-medium text-zinc-200 hover:bg-white/[0.06] disabled:opacity-50 whitespace-nowrap"
              >
                {exporting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                {exporting ? 'Exporting...' : 'Export Excel'}
              </button>
            ) : null}
            {canCreate ? (
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex h-9 items-center gap-1.5 rounded-md bg-violet-600 px-3.5 text-xs font-medium text-white hover:bg-violet-500 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Worker
              </button>
            ) : null}
          </>
        }
      />

      <FilterBar>
        <SearchInput
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Search Arabic name, English name, or Worker ID..."
          className="w-full sm:min-w-[240px] sm:flex-1"
        />
        <select
          value={categoryFilter}
          onChange={(e) => {
            setCategoryFilter(e.target.value);
            setPage(1);
          }}
          className="h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-xs font-medium text-zinc-200 focus:border-violet-500/70 focus:outline-none sm:w-auto"
        >
          <option value="all">All Categories</option>
          {categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-xs font-medium text-zinc-200 focus:border-violet-500/70 focus:outline-none sm:w-auto"
        >
          <option value="all">All Statuses</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </select>
      </FilterBar>

      <SavedFilterBar
        module="workers"
        currentConfig={{
          search: search.trim() || undefined,
          category: categoryFilter !== 'all' ? categoryFilter : undefined,
          status: statusFilter as 'all' | 'active' | 'inactive',
        }}
        hasActiveFilters={
          Boolean(search.trim()) ||
          categoryFilter !== 'all' ||
          statusFilter !== 'all'
        }
        onApplyFilter={(cfg) => {
          setSearch(typeof cfg.search === 'string' ? cfg.search : '');
          setCategoryFilter(
            typeof cfg.category === 'string' && cfg.category ? cfg.category : 'all'
          );
          setStatusFilter(
            cfg.status === 'active' || cfg.status === 'inactive' ? cfg.status : 'all'
          );
          setPage(1);
        }}
        onResetFilters={() => {
          setSearch('');
          setCategoryFilter('all');
          setStatusFilter('all');
          setPage(1);
        }}
      />

      {workersQuery.isLoading && !workersQuery.data ? (
        <LoadingState rows={6} />
      ) : workersQuery.isError && !workersQuery.data ? (
        <ErrorState
          error={workersQuery.error}
          onRetry={() => workersQuery.refetch()}
        />
      ) : workers.length === 0 ? (
        <EmptyState
          title="No workers found"
          description="Register workers individually or paste a list of names to generate Worker IDs automatically."
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => setPasteOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.09] bg-[#161920] px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-white/[0.06]"
              >
                <ListPlus className="h-3.5 w-3.5" />
                Paste Worker List
              </button>
              <button
                type="button"
                onClick={openCreateModal}
                className="rounded-md bg-violet-600 px-4 py-2 text-xs font-medium text-white hover:bg-violet-500"
              >
                Add First Worker
              </button>
            </div>
          }
        />
      ) : (
        <>
          {workersQuery.isError ? (
            <ErrorState
              title="Background refresh delayed"
              error={workersQuery.error}
              onRetry={() => workersQuery.refetch()}
            />
          ) : null}
          <DataTable
            compact
            columns={columns}
            data={workers}
            rowKey={(w) => w._id}
            mobileRender={(w) => (
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
                    <span className="font-mono-tabular font-medium text-zinc-300">
                      {w.workerCode}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{w.category}</span>
                  </div>
                  <StatusBadge status={w.status} />
                </div>

                <div dir="rtl" lang="ar" className="font-arabic text-right">
                  <div className="text-sm font-semibold text-zinc-100">
                    {w.arabicName}
                  </div>
                  {w.aliases && w.aliases.length > 0 ? (
                    <div className="mt-0.5 text-[11px] text-zinc-400">
                      الأسماء البديلة: {w.aliases.join(' · ')}
                    </div>
                  ) : null}
                </div>

                {w.englishName ? (
                  <div className="text-xs text-zinc-400">{w.englishName}</div>
                ) : null}

                <div className="flex items-center justify-end gap-1.5 border-t border-white/[0.06] pt-2">
                  <button
                    type="button"
                    onClick={() => openProfile(w)}
                    className="inline-flex h-8 items-center gap-1 rounded border border-white/[0.08] bg-[#161920] px-2.5 text-xs font-medium text-zinc-300 hover:bg-white/[0.06]"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    Profile
                  </button>
                  {canUpdate ? (
                    <button
                      type="button"
                      onClick={() => openEditModal(w)}
                      className="inline-flex h-8 items-center gap-1 rounded border border-white/[0.08] bg-[#161920] px-2.5 text-xs font-medium text-zinc-300 hover:bg-white/[0.06]"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      Edit
                    </button>
                  ) : null}
                  {canDelete ? (
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(w)}
                      title="Delete Worker"
                      className="flex h-8 w-8 items-center justify-center rounded border border-white/[0.08] bg-[#161920] text-zinc-400 hover:bg-rose-500/15 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                </div>
              </div>
            )}
          />
          <Pagination
            page={page}
            totalPages={totalPages}
            totalItems={totalItems}
            onPageChange={setPage}
          />
        </>
      )}

      {/* Simplified Create (Name Only) / Full Edit Dialog */}
      <FormDialog
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editingWorker ? 'Edit Worker Record' : 'Add Worker'}
        description={
          editingWorker
            ? 'Worker IDs are permanent identifiers. Editing details never breaks historical attendance.'
            : 'Enter the worker’s full name. An immutable Worker ID (W-XXXX) is generated automatically.'
        }
        maxWidthClass={editingWorker ? 'max-w-lg' : 'max-w-md'}
      >
        <form onSubmit={handleSaveWorker} className="space-y-4">
          {!editingWorker ? (
            <div>
              <label className="block text-xs font-medium text-zinc-300">
                Worker Name *
              </label>
              <input
                type="text"
                dir="rtl"
                lang="ar"
                autoFocus
                required
                value={arabicName}
                onChange={(e) => setArabicName(e.target.value)}
                placeholder="الاسم الكامل للعامل"
                className="font-arabic mt-1.5 h-10 w-full rounded-md border border-white/[0.1] bg-[#0c0e12] px-3 text-right text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500/70 focus:outline-none focus:ring-2 focus:ring-violet-500/20"
              />
              <p className="mt-1.5 text-[11px] text-zinc-500">
                You can optionally add trade category, aliases, or phone later via Edit.
              </p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-zinc-300">
                    Unique Worker ID *
                  </label>
                  <input
                    type="text"
                    required
                    value={workerCode}
                    onChange={(e) => setWorkerCode(e.target.value)}
                    placeholder="e.g., W-0101"
                    className={`font-mono-tabular ${inputClass}`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-300">
                    Category
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className={inputClass}
                  >
                    {!categories.includes(category) ? (
                      <option value={category}>{category}</option>
                    ) : null}
                    {categories.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-300">
                  Full Arabic Name *
                </label>
                <input
                  type="text"
                  dir="rtl"
                  lang="ar"
                  required
                  value={arabicName}
                  onChange={(e) => setArabicName(e.target.value)}
                  placeholder="الاسم الكامل بالعربية"
                  className={`font-arabic text-right ${inputClass}`}
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-300">
                  Alternative Names / Aliases (comma separated)
                </label>
                <input
                  type="text"
                  dir="rtl"
                  lang="ar"
                  value={aliasesText}
                  onChange={(e) => setAliasesText(e.target.value)}
                  placeholder="أبو أحمد، أحمد العلي"
                  className={`font-arabic text-right ${inputClass}`}
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-zinc-300">
                    English Name (optional)
                  </label>
                  <input
                    type="text"
                    value={englishName}
                    onChange={(e) => setEnglishName(e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-300">
                    Phone (optional)
                  </label>
                  <input
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className={`font-mono-tabular ${inputClass}`}
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-300">
                  Employment Status
                </label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as 'active' | 'inactive')}
                  className={inputClass}
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive (preserved in history)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-300">Notes</label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="mt-1 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] p-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500/70 focus:outline-none"
                />
              </div>
            </>
          )}

          <div className="flex justify-end gap-2 border-t border-white/[0.08] pt-3">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="rounded-md border border-white/[0.08] bg-[#161920] px-3.5 py-2 text-xs font-medium text-zinc-300 hover:bg-white/[0.06]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-md bg-violet-600 px-4 py-2 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              {saving ? 'Saving...' : editingWorker ? 'Save Changes' : 'Add Worker'}
            </button>
          </div>
        </form>
      </FormDialog>

      {/* Worker Profile & Historical Attendance / Distribution */}
      <FormDialog
        open={profileOpen}
        onClose={() => setProfileOpen(false)}
        title="Worker Profile & History"
        maxWidthClass="max-w-2xl"
      >
        {profileLoading || !profileData ? (
          <LoadingState rows={4} />
        ) : (
          <div className="space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.08] pb-4">
              <div>
                <div className="font-mono-tabular text-xs text-zinc-400">
                  ID: {profileData.worker.workerCode} · Registered{' '}
                  {profileData.worker.registrationDate}
                </div>
                <h3
                  dir="rtl"
                  lang="ar"
                  className="font-arabic mt-1 text-lg font-semibold text-zinc-100"
                >
                  {profileData.worker.arabicName}
                </h3>
                {profileData.worker.englishName ? (
                  <div className="text-xs text-zinc-400">
                    {profileData.worker.englishName}
                  </div>
                ) : null}
              </div>
              <StatusBadge status={profileData.worker.status} />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <h4 className="mb-2 text-xs font-semibold text-zinc-300">
                  Recent Attendance ({profileData.attendanceHistory.length})
                </h4>
                <div className="max-h-56 divide-y divide-white/[0.06] overflow-y-auto rounded-md border border-white/[0.08] bg-[#0c0e12]">
                  {profileData.attendanceHistory.length === 0 ? (
                    <div className="p-3 text-xs text-zinc-500">
                      No attendance history.
                    </div>
                  ) : (
                    profileData.attendanceHistory.map((a) => (
                      <div
                        key={a._id}
                        className="flex items-center justify-between px-3 py-2 text-xs"
                      >
                        <span className="font-mono-tabular text-zinc-300">
                          {a.operationalDate}
                        </span>
                        <StatusBadge status={a.status} />
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div>
                <h4 className="mb-2 text-xs font-semibold text-zinc-300">
                  Recent Distribution ({profileData.distributionHistory.length})
                </h4>
                <div className="max-h-56 divide-y divide-white/[0.06] overflow-y-auto rounded-md border border-white/[0.08] bg-[#0c0e12]">
                  {profileData.distributionHistory.length === 0 ? (
                    <div className="p-3 text-xs text-zinc-500">
                      No distribution history.
                    </div>
                  ) : (
                    profileData.distributionHistory.map((d) => (
                      <div key={d._id} className="px-3 py-2 text-xs">
                        <div className="font-mono-tabular font-medium text-zinc-200">
                          {d.operationalDate}
                        </div>
                        <div className="text-zinc-400">
                          {d.groupId?.responsiblePerson || d.groupId?.name || 'Supervisor'}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </FormDialog>

      {/* Paste Worker List Dialog */}
      <FormDialog
        open={pasteOpen}
        onClose={() => setPasteOpen(false)}
        title="Paste Worker List"
        description="Paste worker names line-by-line (numbered or plain text). Duplicates are checked automatically and new Worker IDs (W-XXXX) are generated on save."
        maxWidthClass="max-w-2xl"
      >
        <div className="space-y-4">
          <textarea
            dir="auto"
            rows={6}
            value={pasteText}
            onChange={(e) => {
              setPasteText(e.target.value);
              if (pasteRows.length > 0) setPasteRows([]);
            }}
            placeholder={`مثال:\n1- أحمد محمد العلي\n2- محمود خالد السعيد\nخالد عمر الحسن`}
            className="font-arabic w-full rounded-md border border-white/[0.09] bg-[#0c0e12] p-3 text-sm leading-relaxed text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500/70 focus:outline-none focus:ring-2 focus:ring-violet-500/20"
          />

          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <span className="text-xs text-zinc-500">
              One worker name per line. Leading numbers and bullets are stripped automatically.
            </span>
            <button
              type="button"
              disabled={pasteParsing || !pasteText.trim()}
              onClick={handleParsePastedWorkers}
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-md bg-violet-600 px-4 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-45 sm:w-auto whitespace-nowrap"
            >
              {pasteParsing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              {pasteParsing ? 'Checking...' : 'Process List'}
            </button>
          </div>

          {pasteRows.length > 0 ? (
            <>
              {/* Mobile stacked cards for pasted worker list */}
              <div className="max-h-72 space-y-2 overflow-y-auto sm:hidden">
                {pasteRows.map((r, idx) => (
                  <div
                    key={`${r.lineNumber}-${idx}`}
                    className={`space-y-2 rounded-md border p-2.5 ${
                      r.status !== 'ready'
                        ? 'border-amber-500/30 bg-amber-500/[0.04]'
                        : 'border-white/[0.08] bg-[#0c0e12]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono-tabular text-[11px] text-zinc-500">
                          #{idx + 1}
                        </span>
                        {r.status === 'ready' ? (
                          <StatusBadge status="active" label="Ready" />
                        ) : r.status === 'already_registered' ? (
                          <StatusBadge
                            status="warning"
                            label={`Exists (${r.matchedWorkerCode})`}
                          />
                        ) : (
                          <StatusBadge status="duplicate" label="Duplicate" />
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => removePasteRow(idx)}
                        title="Remove line"
                        className="flex h-7 w-7 items-center justify-center rounded text-zinc-500 hover:bg-white/[0.06] hover:text-rose-300"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <input
                      type="text"
                      dir="rtl"
                      lang="ar"
                      value={r.arabicName}
                      onChange={(e) => updatePasteRowName(idx, e.target.value)}
                      className="font-arabic h-8 w-full rounded border border-white/[0.08] bg-[#161920] px-2.5 text-right text-xs text-zinc-100 focus:border-violet-500/70 focus:outline-none"
                    />
                  </div>
                ))}
              </div>

              <div className="hidden max-h-72 overflow-y-auto rounded-md border border-white/[0.08] bg-[#0c0e12] sm:block">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 z-10 border-b border-white/[0.08] bg-[#151820] text-[11px] uppercase tracking-wider text-zinc-400">
                    <tr>
                      <th className="px-3 py-2">#</th>
                      <th className="px-3 py-2">Worker Name</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2 text-right">Remove</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {pasteRows.map((r, idx) => (
                      <tr
                        key={`${r.lineNumber}-${idx}`}
                        className={r.status !== 'ready' ? 'bg-amber-500/[0.04]' : ''}
                      >
                        <td className="font-mono-tabular px-3 py-2 text-zinc-500">
                          {idx + 1}
                        </td>
                        <td className="px-3 py-2">
                          <input
                            type="text"
                            dir="rtl"
                            lang="ar"
                            value={r.arabicName}
                            onChange={(e) => updatePasteRowName(idx, e.target.value)}
                            className="font-arabic h-7 w-full rounded border border-white/[0.08] bg-[#161920] px-2 text-right text-xs text-zinc-100 focus:border-violet-500/70 focus:outline-none"
                          />
                        </td>
                        <td className="px-3 py-2">
                          {r.status === 'ready' ? (
                            <StatusBadge status="active" label="Ready" />
                          ) : r.status === 'already_registered' ? (
                            <StatusBadge
                              status="warning"
                              label={`Exists (${r.matchedWorkerCode})`}
                            />
                          ) : (
                            <StatusBadge status="duplicate" label="Duplicate" />
                          )}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <button
                            type="button"
                            onClick={() => removePasteRow(idx)}
                            title="Remove line"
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
                <span className="text-xs text-zinc-400 tabular-nums">
                  {pasteRows.filter((r) => r.status === 'ready').length} new ready ·{' '}
                  {pasteRows.filter((r) => r.status !== 'ready').length} skipped
                </span>
                <button
                  type="button"
                  disabled={
                    pasteCommitting ||
                    pasteRows.filter((r) => r.status === 'ready').length === 0
                  }
                  onClick={handleCommitPastedWorkers}
                  className="inline-flex h-9 items-center gap-1.5 rounded-md bg-violet-600 px-4 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50"
                >
                  {pasteCommitting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  )}
                  {pasteCommitting
                    ? 'Registering...'
                    : `Register Workers (${
                        pasteRows.filter((r) => r.status === 'ready').length
                      })`}
                </button>
              </div>
            </>
          ) : null}
        </div>
      </FormDialog>

      {/* Safe Merge Duplicate Workers Dialog */}
      <FormDialog
        open={mergeOpen}
        onClose={() => setMergeOpen(false)}
        title="Merge Duplicate Worker Records"
        description="Reassign historical attendance and distribution from a duplicate record into the authoritative worker record."
      >
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-zinc-300">
              Duplicate Record to Merge &amp; Deactivate (Source)
            </label>
            <select
              value={sourceId}
              onChange={(e) => setSourceId(e.target.value)}
              className={inputClass}
            >
              <option value="">Select source worker...</option>
              {mergeCandidates.map((w) => (
                <option key={w._id} value={w._id}>
                  {w.workerCode} — {w.arabicName}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-300">
              Authoritative Record to Keep (Target)
            </label>
            <select
              value={targetId}
              onChange={(e) => setTargetId(e.target.value)}
              className={inputClass}
            >
              <option value="">Select target worker...</option>
              {mergeCandidates.map((w) => (
                <option key={w._id} value={w._id}>
                  {w.workerCode} — {w.arabicName}
                </option>
              ))}
            </select>
          </div>
          <div className="flex justify-end gap-2 border-t border-white/[0.08] pt-3">
            <button
              type="button"
              onClick={() => setMergeOpen(false)}
              className="rounded-md border border-white/[0.08] bg-[#161920] px-3.5 py-2 text-xs font-medium text-zinc-300 hover:bg-white/[0.06]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!sourceId || !targetId || sourceId === targetId}
              onClick={() => setMergeConfirmOpen(true)}
              className="rounded-md bg-violet-600 px-4 py-2 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50"
            >
              Review Merge
            </button>
          </div>
        </div>
      </FormDialog>

      <ConfirmationDialog
        open={mergeConfirmOpen}
        onClose={() => !merging && setMergeConfirmOpen(false)}
        onConfirm={handleExecuteMerge}
        loading={merging}
        title="Confirm Worker Record Merge"
        whatWillHappen="All non-conflicting attendance and distribution records will transfer to the target worker, the source name will become an alias, and the source record will be deactivated."
        affectedRecords="Source worker historical records and target worker aliases."
        reversible={false}
        confirmLabel="Execute Safe Merge"
      />

      <ConfirmationDialog
        open={Boolean(deleteTarget)}
        onClose={() => !deleting && setDeleteTarget(null)}
        onConfirm={handleDeleteWorker}
        loading={deleting}
        title="Confirm Worker Deletion"
        whatWillHappen="Permanently deletes this worker record ONLY if they have zero historical attendance or distribution records. Otherwise deletion is blocked."
        affectedRecords={
          deleteTarget
            ? `${deleteTarget.workerCode} — ${deleteTarget.arabicName}`
            : ''
        }
        reversible={false}
        confirmLabel="Delete Worker"
      />
    </div>
  );
}
