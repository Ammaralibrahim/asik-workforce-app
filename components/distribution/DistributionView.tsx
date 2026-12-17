'use client';

import React, { useState } from 'react';
import dynamic from 'next/dynamic';
import { useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import {
  DndContext,
  DragEndEvent,
  DragOverlay,
  DragStartEvent,
  KeyboardSensor,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  Plus,
  Edit3,
  Trash2,
  GripVertical,
  ArrowRight,
  X,
  CheckCircle2,
  AlertTriangle,
  ClipboardPaste,
  Loader2,
} from 'lucide-react';
import { useAppStore } from '@/stores/app-store';
import { apiFetch, throwApiError } from '@/lib/client-api';
import { CACHE_POLICY } from '@/lib/cache-policy';
import { cn } from '@/lib/utils';
import { PageHeader, StatCard } from '@/components/ui/PagePrimitives';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  SearchInput,
} from '@/components/ui/DataStates';
import { ConfirmationDialog, FormDialog } from '@/components/ui/Dialogs';
import { AccessDeniedState } from '@/components/ui/PermissionGate';
import { SavedFilterBar } from '@/components/filters/SavedFilterBar';
import { usePermissions } from '@/hooks/use-permissions';
import { getDamascusToday, isValidDateString } from '@/lib/timezone';

const PasteWorkersToGroupDialog = dynamic(
  () =>
    import('@/components/distribution/PasteWorkersToGroupDialog').then(
      (m) => m.PasteWorkersToGroupDialog
    ),
  { ssr: false }
);

interface DistWorker {
  _id: string;
  workerCode: string;
  arabicName: string;
  englishName?: string;
  category: string;
  status: 'active' | 'inactive';
  attendanceStatus: 'present' | 'late';
  arrivalTime?: string;
  assignmentId?: string;
}

interface DistGroup {
  _id: string;
  operationalDate: string;
  name: string;
  responsiblePerson: string;
  notes: string;
  sortOrder: number;
  workers: DistWorker[];
}

interface DistributionPayload {
  operationalDate: string;
  groups: DistGroup[];
  undistributedWorkers: DistWorker[];
  summary: {
    presentCount: number;
    distributedCount: number;
    undistributedCount: number;
    groupCount: number;
    invariantValid: boolean;
    duplicateWorkerIds: string[];
    assignmentsWithoutPresentAttendance: string[];
  };
}

function DraggableWorkerCard({
  worker,
  sourceGroupId,
  selected,
  onToggleSelect,
  groups,
  onQuickAssign,
  onUnassign,
  canManage,
}: {
  worker: DistWorker;
  sourceGroupId: string | null;
  selected?: boolean;
  onToggleSelect?: (id: string) => void;
  groups: DistGroup[];
  onQuickAssign: (workerId: string, groupId: string | null) => void;
  onUnassign?: (workerId: string) => void;
  canManage: boolean;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: `worker:${worker._id}`,
    data: { worker, sourceGroupId },
    disabled: !canManage,
  });

  const style = transform
    ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` }
    : undefined;

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        'group rounded-md border border-white/[0.08] bg-[#161920] p-2.5 text-xs transition-colors',
        isDragging ? 'opacity-40 shadow-xl' : 'hover:border-white/[0.16]'
      )}
    >
      <div className="flex items-start gap-2">
        {canManage && onToggleSelect ? (
          <input
            type="checkbox"
            checked={Boolean(selected)}
            onChange={() => onToggleSelect(worker._id)}
            aria-label={`Select ${worker.arabicName}`}
            className="mt-1 h-3.5 w-3.5 rounded border-white/20 bg-[#0c0e12] accent-violet-600"
          />
        ) : null}

        {canManage ? (
          <button
            type="button"
            {...listeners}
            {...attributes}
            aria-label={`Drag ${worker.arabicName}`}
            className="mt-0.5 cursor-grab rounded p-0.5 text-zinc-500 hover:bg-white/[0.06] hover:text-zinc-200 active:cursor-grabbing"
          >
            <GripVertical className="h-3.5 w-3.5" />
          </button>
        ) : null}

        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono-tabular text-[11px] font-medium text-zinc-500">
              {worker.workerCode}
            </span>
            {worker.attendanceStatus === 'late' ? (
              <span className="text-[11px] font-medium text-amber-400">Late</span>
            ) : null}
          </div>
          <div
            dir="rtl"
            lang="ar"
            className="font-arabic mt-0.5 text-right text-sm font-medium text-zinc-100"
          >
            {worker.arabicName}
          </div>
        </div>

        {canManage && sourceGroupId && onUnassign ? (
          <button
            type="button"
            onClick={() => onUnassign(worker._id)}
            title="Return to Undistributed"
            className="rounded p-1 text-zinc-500 hover:bg-white/[0.06] hover:text-zinc-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : null}
      </div>

      {/* Quick one-click assignment selector for keyboard/fast operator workflow */}
      {canManage && !sourceGroupId && groups.length > 0 ? (
        <div className="mt-2 flex items-center gap-1.5 border-t border-white/[0.06] pt-1.5">
          <ArrowRight className="h-3 w-3 shrink-0 text-zinc-500" />
          <select
            value=""
            onChange={(e) => {
              if (e.target.value) onQuickAssign(worker._id, e.target.value);
            }}
            className="h-8 w-full rounded border border-white/[0.08] bg-[#0c0e12] px-2 text-[11px] text-zinc-200 focus:border-violet-500/70 focus:outline-none sm:h-7"
          >
            <option value="">Quick assign to supervisor...</option>
            {groups.map((g) => (
              <option key={g._id} value={g._id}>
                {g.responsiblePerson}
              </option>
            ))}
          </select>
        </div>
      ) : null}
    </div>
  );
}

function DroppableContainer({
  id,
  children,
  className,
}: {
  id: string;
  children: React.ReactNode;
  className?: string;
}) {
  const { isOver, setNodeRef } = useDroppable({ id });
  return (
    <div
      ref={setNodeRef}
      className={cn(
        'transition-colors',
        isOver && 'border-violet-500/60 bg-violet-500/[0.06] ring-1 ring-violet-500/40',
        className
      )}
    >
      {children}
    </div>
  );
}

export function DistributionView() {
  const queryClient = useQueryClient();
  const operationalDate = useAppStore((s) => s.operationalDate);
  const notify = useAppStore((s) => s.notify);
  const setSyncStatus = useAppStore((s) => s.setSyncStatus);
  const { can } = usePermissions();

  const canView = can('workforce.distribution.view');
  const canManage = can('workforce.distribution.manage');

  const setOperationalDate = useAppStore((s) => s.setOperationalDate);
  const [search, setSearch] = useState('');
  const [selectedUndistributed, setSelectedUndistributed] = useState<string[]>([]);
  const [bulkTargetGroupId, setBulkTargetGroupId] = useState('');
  const [activeDragWorker, setActiveDragWorker] = useState<DistWorker | null>(null);

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const t = setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      const urlDate = params.get('date');
      const urlSearch = params.get('search');
      if (urlDate && isValidDateString(urlDate)) {
        setOperationalDate(urlDate);
      }
      if (urlSearch) setSearch(urlSearch);
    }, 0);
    return () => clearTimeout(t);
  }, [setOperationalDate]);

  // Simplified Create Group Modal (only responsiblePerson required; Edit also supports optional name)
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<DistGroup | null>(null);
  const [groupName, setGroupName] = useState('');
  const [responsiblePerson, setResponsiblePerson] = useState('');
  const [groupNotes, setGroupNotes] = useState('');

  // Confirmation dialogs
  const [deleteGroupTarget, setDeleteGroupTarget] = useState<DistGroup | null>(null);
  const [bulkRemoveGroupTarget, setBulkRemoveGroupTarget] = useState<DistGroup | null>(
    null
  );
  const [savingGroup, setSavingGroup] = useState(false);
  const [deletingGroup, setDeletingGroup] = useState(false);
  const [bulkAssigning, setBulkAssigning] = useState(false);
  const [bulkRemoving, setBulkRemoving] = useState(false);

  // Paste list into group modal
  const [pasteModalOpen, setPasteModalOpen] = useState(false);
  const [pasteTargetGroup, setPasteTargetGroup] = useState<DistGroup | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor)
  );

  const distQuery = useQuery({
    queryKey: ['distribution', operationalDate],
    queryFn: async () => {
      const res = await apiFetch<DistributionPayload>(
        `/api/distribution?date=${encodeURIComponent(operationalDate)}`
      );
      if (!res.ok || !res.data) {
        throwApiError(res, 'Could not load distribution workspace.');
      }
      return res.data;
    },
    enabled: canView,
    placeholderData: keepPreviousData,
    ...CACHE_POLICY.realtimeOperational,
  });

  const data = distQuery.data ?? null;

  const invalidateDistributionRelated = () => {
    void queryClient.invalidateQueries({ queryKey: ['distribution'] });
    void queryClient.invalidateQueries({ queryKey: ['attendance'] });
    void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
  };

  const handleAssignWorker = async (workerId: string, groupId: string | null) => {
    setSyncStatus('saving');
    const res = await apiFetch('/api/distribution/assign', {
      method: 'POST',
      body: JSON.stringify({ operationalDate, workerId, groupId }),
    });
    if (!res.ok) {
      setSyncStatus('save_failed');
      notify({ type: 'error', title: 'Assignment failed', message: res.error });
      return;
    }
    setSyncStatus('saved');
    setSelectedUndistributed((prev) => prev.filter((id) => id !== workerId));
    invalidateDistributionRelated();
  };

  const handleBulkAssign = async () => {
    if (selectedUndistributed.length === 0 || !bulkTargetGroupId || bulkAssigning) return;
    setBulkAssigning(true);
    setSyncStatus('saving');
    try {
      const res = await apiFetch<{ assignedCount: number }>('/api/distribution/bulk', {
        method: 'POST',
        body: JSON.stringify({
          operationalDate,
          workerIds: selectedUndistributed,
          groupId: bulkTargetGroupId,
        }),
      });
      if (!res.ok) {
        setSyncStatus('save_failed');
        notify({ type: 'error', title: 'Bulk assignment failed', message: res.error });
        return;
      }
      setSyncStatus('saved');
      notify({
        type: 'success',
        title: 'Workers assigned',
        message: `${res.data?.assignedCount || 0} worker(s) distributed.`,
      });
      setSelectedUndistributed([]);
      setBulkTargetGroupId('');
      invalidateDistributionRelated();
    } finally {
      setBulkAssigning(false);
    }
  };

  const handleBulkRemoveFromGroup = async () => {
    if (!bulkRemoveGroupTarget || bulkRemoving) return;
    const workerIds = bulkRemoveGroupTarget.workers.map((w) => w._id);
    if (workerIds.length === 0) {
      setBulkRemoveGroupTarget(null);
      return;
    }
    setBulkRemoving(true);
    try {
      const res = await apiFetch('/api/distribution/bulk', {
        method: 'POST',
        body: JSON.stringify({
          operationalDate,
          workerIds,
          groupId: null,
        }),
      });
      setBulkRemoveGroupTarget(null);
      if (!res.ok) {
        notify({ type: 'error', title: 'Bulk removal failed', message: res.error });
        return;
      }
      notify({
        type: 'success',
        title: 'Workers returned to undistributed pool',
      });
      invalidateDistributionRelated();
    } finally {
      setBulkRemoving(false);
    }
  };

  const handleSaveGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingGroup) return;
    setSavingGroup(true);
    try {
      const res = editingGroup
        ? await apiFetch(`/api/distribution/groups/${editingGroup._id}`, {
            method: 'PATCH',
            body: JSON.stringify({
              name: groupName.trim() || responsiblePerson.trim(),
              responsiblePerson: responsiblePerson.trim(),
              notes: groupNotes,
            }),
          })
        : await apiFetch('/api/distribution/groups', {
            method: 'POST',
            body: JSON.stringify({
              operationalDate,
              responsiblePerson: responsiblePerson.trim(),
              notes: groupNotes,
            }),
          });

      if (!res.ok) {
        notify({ type: 'error', title: 'Could not save group', message: res.error });
        return;
      }

      notify({
        type: 'success',
        title: editingGroup ? 'Group updated' : 'Group created',
        message: responsiblePerson.trim(),
      });
      setGroupModalOpen(false);
      invalidateDistributionRelated();
    } finally {
      setSavingGroup(false);
    }
  };

  const handleDeleteGroup = async () => {
    if (!deleteGroupTarget || deletingGroup) return;
    setDeletingGroup(true);
    try {
      const res = await apiFetch<{ returnedToUndistributedCount: number }>(
        `/api/distribution/groups/${deleteGroupTarget._id}`,
        { method: 'DELETE' }
      );
      setDeleteGroupTarget(null);
      if (!res.ok) {
        notify({ type: 'error', title: 'Could not delete group', message: res.error });
        return;
      }
      notify({
        type: 'success',
        title: 'Distribution group removed',
        message:
          res.data && res.data.returnedToUndistributedCount > 0
            ? `${res.data.returnedToUndistributedCount} worker(s) returned to Undistributed list.`
            : undefined,
      });
      invalidateDistributionRelated();
    } finally {
      setDeletingGroup(false);
    }
  };

  const handleDragStart = (event: DragStartEvent) => {
    const worker = event.active.data.current?.worker as DistWorker | undefined;
    if (worker) setActiveDragWorker(worker);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setActiveDragWorker(null);
    if (!canManage) return;
    const { active, over } = event;
    if (!over) return;

    const workerId = String(active.id).replace('worker:', '');
    const sourceGroupId =
      (active.data.current?.sourceGroupId as string | null) ?? null;
    const targetDropId = String(over.id);

    const targetGroupId =
      targetDropId === 'undistributed'
        ? null
        : targetDropId.replace('group:', '');

    if (sourceGroupId === targetGroupId) return;
    void handleAssignWorker(workerId, targetGroupId);
  };

  const matchesSearch = (w: DistWorker) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      w.workerCode.toLowerCase().includes(q) ||
      w.arabicName.toLowerCase().includes(q) ||
      (w.englishName || '').toLowerCase().includes(q) ||
      w.category.toLowerCase().includes(q)
    );
  };

  const toggleSelectWorker = (id: string) => {
    setSelectedUndistributed((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  if (!canView) {
    return (
      <div className="space-y-4">
        <PageHeader
          meta={
            <>
              <span>Daily Workforce Allocation</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular">{operationalDate}</span>
            </>
          }
          title="Workforce Distribution"
          description="Assign present workers to responsible engineers or supervisors via drag-and-drop or bulk selection."
        />
        <AccessDeniedState
          title="Distribution Access Restricted"
          description="You do not have permission to view daily workforce distribution."
          requiredPermission="workforce.distribution.view"
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader
        meta={
          <>
            <span>Daily Workforce Allocation</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-tabular">{operationalDate}</span>
          </>
        }
        title="Workforce Distribution"
        description="Assign present workers to responsible engineers or supervisors via drag-and-drop or bulk selection."
        actions={
          canManage ? (
            <div className="flex flex-wrap items-center gap-2">
              {data && data.groups.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setPasteTargetGroup(data.groups[0] || null);
                    setPasteModalOpen(true);
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-md border border-white/[0.1] bg-[#161920] px-3 text-xs font-medium text-zinc-200 transition-colors hover:border-violet-500/50 hover:bg-white/[0.06] hover:text-white whitespace-nowrap"
                >
                  <ClipboardPaste className="h-3.5 w-3.5 text-violet-400" />
                  Paste List
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  setEditingGroup(null);
                  setGroupName('');
                  setResponsiblePerson('');
                  setGroupNotes('');
                  setGroupModalOpen(true);
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-md bg-violet-600 px-3.5 text-xs font-medium text-white hover:bg-violet-500 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                Create Group
              </button>
            </div>
          ) : null
        }
      />

      {distQuery.isLoading && !data ? (
        <LoadingState rows={6} />
      ) : distQuery.isError && !data ? (
        <ErrorState
          error={distQuery.error}
          onRetry={() => distQuery.refetch()}
        />
      ) : data ? (
        <>
          {distQuery.isError ? (
            <ErrorState
              title="Background refresh delayed"
              error={distQuery.error}
              onRetry={() => distQuery.refetch()}
            />
          ) : null}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <StatCard
              variant="compact"
              label="Present Workers"
              value={data.summary.presentCount}
            />
            <StatCard
              variant="compact"
              tone="emerald"
              label="Distributed"
              value={data.summary.distributedCount}
            />
            <StatCard
              variant="compact"
              tone={data.summary.undistributedCount > 0 ? 'amber' : 'default'}
              label="Undistributed"
              value={data.summary.undistributedCount}
            />
            <StatCard
              variant="compact"
              tone="violet"
              label="Supervisor Groups"
              value={data.summary.groupCount}
            />
          </div>

          <div
            className={cn(
              'flex flex-wrap items-center justify-between gap-2.5 rounded-lg border px-3.5 py-2.5 text-xs',
              data.summary.invariantValid && data.summary.undistributedCount === 0
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                : data.summary.invariantValid
                  ? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                  : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
            )}
          >
            <div className="flex items-start gap-2 font-medium sm:items-center">
              {data.summary.invariantValid && data.summary.undistributedCount === 0 ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 sm:mt-0" />
              ) : (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 sm:mt-0" />
              )}
              <span className="tabular-nums">
                Present ({data.summary.presentCount}) = Distributed (
                {data.summary.distributedCount}) + Undistributed (
                {data.summary.undistributedCount})
                {data.summary.undistributedCount > 0
                  ? ` · ${data.summary.undistributedCount} present worker(s) awaiting assignment.`
                  : ' · All present workers are distributed.'}
              </span>
            </div>
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Search workers by name or ID..."
              className="w-full sm:w-64"
            />
          </div>

          <SavedFilterBar
            module="distribution"
            currentConfig={{
              search: search.trim() || undefined,
              dateMode: 'fixed',
              fixedDate: operationalDate,
            }}
            hasActiveFilters={Boolean(search.trim())}
            onApplyFilter={(cfg) => {
              setSearch(typeof cfg.search === 'string' ? cfg.search : '');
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
            onResetFilters={() => setSearch('')}
          />

          {data.summary.presentCount === 0 ? (
            <EmptyState
              title={`No Present workers recorded for ${operationalDate}`}
              description="Workers must be marked Present or Late in Daily Attendance before they can be distributed to supervisors."
            />
          ) : (
            <DndContext
              sensors={sensors}
              onDragStart={handleDragStart}
              onDragEnd={handleDragEnd}
            >
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                {/* Undistributed Column */}
                <DroppableContainer
                  id="undistributed"
                  className="rounded-lg border border-white/[0.08] bg-[#111318] p-3.5 lg:col-span-4"
                >
                  <div className="flex items-center justify-between border-b border-white/[0.07] pb-2.5">
                    <div>
                      <h2 className="font-display text-xs font-semibold text-zinc-100 sm:text-[13px]">
                        Undistributed Workers
                      </h2>
                      <p className="text-[11px] text-zinc-400 tabular-nums">
                        {data.undistributedWorkers.filter(matchesSearch).length} available
                      </p>
                    </div>
                    {canManage && data.undistributedWorkers.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => {
                          const visibleIds = data.undistributedWorkers
                            .filter(matchesSearch)
                            .map((w) => w._id);
                          setSelectedUndistributed(
                            selectedUndistributed.length === visibleIds.length
                              ? []
                              : visibleIds
                          );
                        }}
                        className="text-xs font-medium text-violet-300 hover:text-violet-200"
                      >
                        {selectedUndistributed.length > 0 ? 'Clear' : 'Select All'}
                      </button>
                    ) : null}
                  </div>

                  {canManage &&
                  selectedUndistributed.length > 0 &&
                  data.groups.length > 0 ? (
                    <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-md border border-violet-500/30 bg-violet-500/10 p-2.5">
                      <span className="text-xs font-medium text-violet-200 tabular-nums">
                        {selectedUndistributed.length} selected:
                      </span>
                      <select
                        value={bulkTargetGroupId}
                        onChange={(e) => setBulkTargetGroupId(e.target.value)}
                        className="h-8 min-w-[140px] flex-1 rounded border border-white/[0.1] bg-[#0c0e12] px-2 text-xs text-zinc-100"
                      >
                        <option value="">Choose supervisor...</option>
                        {data.groups.map((g) => (
                          <option key={g._id} value={g._id}>
                            {g.responsiblePerson}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!bulkTargetGroupId || bulkAssigning}
                        onClick={handleBulkAssign}
                        className="inline-flex h-8 items-center gap-1 rounded bg-violet-600 px-3 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50"
                      >
                        {bulkAssigning ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                        {bulkAssigning ? 'Assigning...' : 'Assign'}
                      </button>
                    </div>
                  ) : null}

                  <div className="mt-2.5 max-h-[600px] space-y-2 overflow-y-auto pr-1">
                    {data.undistributedWorkers.filter(matchesSearch).length === 0 ? (
                      <div className="py-8 text-center text-xs text-zinc-500">
                        No undistributed workers matching filter.
                      </div>
                    ) : (
                      data.undistributedWorkers
                        .filter(matchesSearch)
                        .map((w) => (
                          <DraggableWorkerCard
                            key={w._id}
                            worker={w}
                            sourceGroupId={null}
                            selected={selectedUndistributed.includes(w._id)}
                            onToggleSelect={toggleSelectWorker}
                            groups={data.groups}
                            onQuickAssign={handleAssignWorker}
                            canManage={canManage}
                          />
                        ))
                    )}
                  </div>
                </DroppableContainer>

                {/* Supervisor / Group Columns */}
                <div className="lg:col-span-8">
                  {data.groups.length === 0 ? (
                    <EmptyState
                      title="No distribution groups for this date"
                      description="Create a supervisor group, then drag or bulk-assign present workers."
                      action={
                        canManage ? (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingGroup(null);
                              setGroupName('');
                              setResponsiblePerson('');
                              setGroupNotes('');
                              setGroupModalOpen(true);
                            }}
                            className="h-9 rounded-md bg-violet-600 px-4 text-xs font-medium text-white hover:bg-violet-500"
                          >
                            Create First Group
                          </button>
                        ) : undefined
                      }
                    />
                  ) : (
                    <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
                      {data.groups.map((group) => {
                        const visibleWorkers = group.workers.filter(matchesSearch);
                        const hasDistinctZoneName =
                          group.name &&
                          group.name.trim() !== group.responsiblePerson.trim();

                        return (
                          <DroppableContainer
                            key={group._id}
                            id={`group:${group._id}`}
                            className="flex flex-col rounded-lg border border-white/[0.08] bg-[#111318] p-3.5"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-white/[0.07] pb-2.5">
                              <div className="min-w-0 flex-1">
                                <h3
                                  dir="auto"
                                  className="font-display font-arabic truncate text-[13px] font-semibold text-zinc-100"
                                >
                                  {group.responsiblePerson}
                                </h3>
                                <div className="mt-0.5 truncate text-[11px] text-zinc-400">
                                  <span className="font-mono-tabular font-semibold text-zinc-200">
                                    {group.workers.length}
                                  </span>{' '}
                                  worker(s)
                                  {hasDistinctZoneName ? (
                                    <span dir="auto"> · {group.name}</span>
                                  ) : null}
                                </div>
                              </div>
                              {canManage ? (
                                <div className="flex shrink-0 flex-wrap items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setPasteTargetGroup(group);
                                      setPasteModalOpen(true);
                                    }}
                                    title={`Paste worker list into ${group.responsiblePerson}`}
                                    className="inline-flex h-7 items-center gap-1 rounded border border-white/[0.08] bg-[#161920] px-2 text-[11px] font-medium text-zinc-300 transition-colors hover:border-violet-500/40 hover:bg-violet-600/20 hover:text-white"
                                  >
                                    <ClipboardPaste className="h-3 w-3 text-violet-400" />
                                    <span>Paste</span>
                                  </button>
                                  {group.workers.length > 0 ? (
                                    <button
                                      type="button"
                                      onClick={() => setBulkRemoveGroupTarget(group)}
                                      title="Unassign all workers in group"
                                      className="h-7 rounded px-2 text-[11px] font-medium text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100"
                                    >
                                      Clear
                                    </button>
                                  ) : null}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingGroup(group);
                                      setGroupName(group.name);
                                      setResponsiblePerson(group.responsiblePerson);
                                      setGroupNotes(group.notes);
                                      setGroupModalOpen(true);
                                    }}
                                    title="Edit Group"
                                    className="flex h-7 w-7 items-center justify-center rounded text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100"
                                  >
                                    <Edit3 className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setDeleteGroupTarget(group)}
                                    title="Remove Group"
                                    className="flex h-7 w-7 items-center justify-center rounded text-zinc-400 hover:bg-rose-500/15 hover:text-rose-300"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              ) : null}
                            </div>

                            <div className="mt-2.5 min-h-[112px] flex-1 space-y-2">
                              {visibleWorkers.length === 0 ? (
                                <div className="flex h-28 items-center justify-center rounded-md border border-dashed border-white/[0.1] text-xs text-zinc-500">
                                  {canManage ? 'Drop workers here' : 'No workers assigned'}
                                </div>
                              ) : (
                                visibleWorkers.map((w) => (
                                  <DraggableWorkerCard
                                    key={w._id}
                                    worker={w}
                                    sourceGroupId={group._id}
                                    groups={data.groups}
                                    onQuickAssign={handleAssignWorker}
                                    onUnassign={(wId) => handleAssignWorker(wId, null)}
                                    canManage={canManage}
                                  />
                                ))
                              )}
                            </div>
                          </DroppableContainer>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              <DragOverlay>
                {activeDragWorker ? (
                  <div className="w-64 rounded-md border border-violet-500/60 bg-[#161920] p-2.5 shadow-2xl">
                    <div className="font-mono-tabular text-[11px] text-zinc-400">
                      {activeDragWorker.workerCode}
                    </div>
                    <div
                      dir="rtl"
                      lang="ar"
                      className="font-arabic text-right text-sm font-semibold text-zinc-100"
                    >
                      {activeDragWorker.arabicName}
                    </div>
                  </div>
                ) : null}
              </DragOverlay>
            </DndContext>
          )}
        </>
      ) : null}

      {/* Simplified Create (Responsible Supervisor Only) / Edit Group Dialog */}
      <FormDialog
        open={groupModalOpen}
        onClose={() => setGroupModalOpen(false)}
        title={
          editingGroup
            ? 'Edit Distribution Group'
            : `Create Distribution Group (${operationalDate})`
        }
        description={
          editingGroup
            ? 'Update the responsible engineer / supervisor or optional notes.'
            : 'Enter the responsible engineer or supervisor leading this team.'
        }
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleSaveGroup} className="space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-zinc-300">
              Responsible Engineer / Supervisor *
            </label>
            <input
              type="text"
              dir="auto"
              autoFocus
              required
              value={responsiblePerson}
              onChange={(e) => setResponsiblePerson(e.target.value)}
              placeholder="e.g., Eng. Omar Al-Khatib"
              className="mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500/70 focus:outline-none focus:ring-2 focus:ring-violet-500/20"
            />
          </div>

          {editingGroup ? (
            <div>
              <label className="block text-xs font-medium text-zinc-300">
                Optional Area / Team Label
              </label>
              <input
                type="text"
                dir="auto"
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                placeholder="Defaults to supervisor name"
                className="mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500/70 focus:outline-none"
              />
            </div>
          ) : null}

          <div>
            <label className="block text-xs font-medium text-zinc-300">
              Notes (optional)
            </label>
            <textarea
              dir="auto"
              rows={2}
              value={groupNotes}
              onChange={(e) => setGroupNotes(e.target.value)}
              className="mt-1 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] p-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500/70 focus:outline-none"
            />
          </div>
          <div className="flex justify-end gap-2 border-t border-white/[0.08] pt-3">
            <button
              type="button"
              onClick={() => setGroupModalOpen(false)}
              className="h-9 rounded-md border border-white/[0.08] bg-[#161920] px-3.5 text-xs font-medium text-zinc-300 hover:bg-white/[0.06]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingGroup}
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-violet-600 px-4 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50"
            >
              {savingGroup ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              {savingGroup ? 'Saving...' : editingGroup ? 'Save Group' : 'Create Group'}
            </button>
          </div>
        </form>
      </FormDialog>

      <ConfirmationDialog
        open={Boolean(deleteGroupTarget)}
        onClose={() => !deletingGroup && setDeleteGroupTarget(null)}
        onConfirm={handleDeleteGroup}
        loading={deletingGroup}
        title="Confirm Group Removal"
        whatWillHappen="Deletes this daily group. Worker records and attendance are NOT deleted; any assigned workers will return to the Undistributed pool."
        affectedRecords={
          deleteGroupTarget
            ? `${deleteGroupTarget.responsiblePerson} (${deleteGroupTarget.workers.length} assigned worker(s))`
            : ''
        }
        reversible={true}
        confirmLabel="Remove Group"
      />

      <ConfirmationDialog
        open={Boolean(bulkRemoveGroupTarget)}
        onClose={() => !bulkRemoving && setBulkRemoveGroupTarget(null)}
        onConfirm={handleBulkRemoveFromGroup}
        loading={bulkRemoving}
        title="Confirm Bulk Unassignment"
        whatWillHappen="Unassigns every worker from this group and returns them to the Undistributed pool for reassignment."
        affectedRecords={
          bulkRemoveGroupTarget
            ? `${bulkRemoveGroupTarget.workers.length} worker(s) under ${bulkRemoveGroupTarget.responsiblePerson}`
            : ''
        }
        reversible={true}
        danger={false}
        confirmLabel="Return Workers to Pool"
      />

      <PasteWorkersToGroupDialog
        open={pasteModalOpen}
        onClose={() => setPasteModalOpen(false)}
        operationalDate={operationalDate}
        groups={(data?.groups || []).map((g) => ({
          _id: g._id,
          name: g.name,
          responsiblePerson: g.responsiblePerson,
          workersCount: g.workers.length,
        }))}
        preselectedGroupId={pasteTargetGroup?._id || data?.groups[0]?._id || null}
        onSuccess={invalidateDistributionRelated}
      />
    </div>
  );
}
