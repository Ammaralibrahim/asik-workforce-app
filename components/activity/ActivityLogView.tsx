'use client';

import React, { useMemo, useState } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { Eye } from 'lucide-react';
import { apiFetch } from '@/lib/client-api';
import { formatDamascusTimestamp } from '@/lib/timezone';
import { PageHeader } from '@/components/ui/PagePrimitives';
import { DataTable, DataColumn, Pagination } from '@/components/ui/DataTable';
import {
  EmptyState,
  ErrorState,
  FilterBar,
  LoadingState,
  SearchInput,
} from '@/components/ui/DataStates';
import { FormDialog } from '@/components/ui/Dialogs';

interface ActivityRow {
  _id: string;
  userId: string;
  userName: string;
  actionType: string;
  entityType: string;
  entityId: string;
  operationalDate?: string;
  previousValues?: Record<string, unknown> | null;
  newValues?: Record<string, unknown> | null;
  timestamp: string;
}

interface ActivityResponse {
  logs: ActivityRow[];
  pagination: { page: number; totalPages: number; total: number };
}

export function ActivityLogView() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [entityType, setEntityType] = useState('all');
  const [dateFilter, setDateFilter] = useState('');
  const [inspectLog, setInspectLog] = useState<ActivityRow | null>(null);

  const logsQuery = useQuery({
    queryKey: ['activity-log', page, entityType, dateFilter, search],
    queryFn: async () => {
      const params = new URLSearchParams({ page: String(page), limit: '25' });
      if (entityType !== 'all') params.set('entityType', entityType);
      if (dateFilter) params.set('date', dateFilter);
      if (search.trim()) params.set('search', search.trim());

      const res = await apiFetch<ActivityResponse>(`/api/activity-log?${params.toString()}`);
      if (!res.ok || !res.data) {
        throw new Error(res.error || 'Could not load activity log.');
      }
      return res.data;
    },
    placeholderData: keepPreviousData,
  });

  const logs = useMemo(() => logsQuery.data?.logs ?? [], [logsQuery.data]);
  const totalPages = logsQuery.data?.pagination.totalPages ?? 1;
  const totalItems = logsQuery.data?.pagination.total ?? 0;

  const columns: DataColumn<ActivityRow>[] = [
    {
      key: 'time',
      header: 'Timestamp (Damascus)',
      render: (l) => (
        <span className="font-mono-tabular text-xs text-zinc-400">
          {formatDamascusTimestamp(l.timestamp)}
        </span>
      ),
    },
    {
      key: 'user',
      header: 'Operator',
      render: (l) => <span className="font-medium text-zinc-100">{l.userName}</span>,
    },
    {
      key: 'action',
      header: 'Action',
      render: (l) => (
        <span className="font-mono-tabular text-xs font-medium text-violet-300">
          {l.actionType}
        </span>
      ),
    },
    {
      key: 'entity',
      header: 'Entity',
      render: (l) => (
        <span className="text-xs text-zinc-400">
          {l.entityType} ({l.entityId.slice(-8)})
        </span>
      ),
    },
    {
      key: 'opDate',
      header: 'Operational Date',
      render: (l) => (
        <span className="font-mono-tabular text-xs text-zinc-400">
          {l.operationalDate || '—'}
        </span>
      ),
    },
    {
      key: 'inspect',
      header: 'Details',
      align: 'right',
      render: (l) => (
        <button
          type="button"
          onClick={() => setInspectLog(l)}
          className="inline-flex items-center gap-1 rounded border border-white/[0.09] bg-[#161920] px-2 py-1 text-xs font-medium text-zinc-200 hover:bg-white/[0.06]"
        >
          <Eye className="h-3 w-3" />
          Inspect
        </button>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        meta={<span>Immutable Append-Only Audit Trail</span>}
        title="Activity Log"
        description="Chronological operational audit trail tracking worker edits, attendance imports, distribution moves, machinery records, and reports."
      />

      <FilterBar>
        <SearchInput
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Search operator, action, or entity ID..."
          className="min-w-[240px] flex-1"
        />
        <select
          value={entityType}
          onChange={(e) => {
            setEntityType(e.target.value);
            setPage(1);
          }}
          className="h-9 rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-xs font-medium text-zinc-200 focus:border-violet-500/70 focus:outline-none"
        >
          <option value="all">All Entities</option>
          <option value="Worker">Worker</option>
          <option value="Attendance">Attendance</option>
          <option value="DistributionGroup">Distribution Group</option>
          <option value="DistributionAssignment">Distribution Assignment</option>
          <option value="Machinery">Machinery</option>
          <option value="MachineryDailyRecord">Machinery Daily Record</option>
          <option value="MachineryTimesheet">Weekly Timesheet</option>
          <option value="GeneratedReport">Generated Report</option>
          <option value="ApplicationSettings">Settings</option>
          <option value="User">User Auth</option>
        </select>
        <input
          type="date"
          value={dateFilter}
          onChange={(e) => {
            setDateFilter(e.target.value);
            setPage(1);
          }}
          className="font-mono-tabular h-9 rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-xs text-zinc-200 focus:border-violet-500/70 focus:outline-none"
        />
      </FilterBar>

      {logsQuery.isLoading ? (
        <LoadingState rows={6} />
      ) : logsQuery.isError ? (
        <ErrorState
          message={
            logsQuery.error instanceof Error
              ? logsQuery.error.message
              : 'Could not load activity log.'
          }
          onRetry={() => logsQuery.refetch()}
        />
      ) : logs.length === 0 ? (
        <EmptyState
          title="No audit events match your filter"
          description="Operational mutations across all modules automatically append immutable entries here."
        />
      ) : (
        <>
          <DataTable columns={columns} data={logs} rowKey={(l) => l._id} />
          <Pagination
            page={page}
            totalPages={totalPages}
            totalItems={totalItems}
            onPageChange={setPage}
          />
        </>
      )}

      <FormDialog
        open={Boolean(inspectLog)}
        onClose={() => setInspectLog(null)}
        title="Audit Event Snapshot"
        maxWidthClass="max-w-xl"
      >
        {inspectLog ? (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2 rounded-md border border-white/[0.08] bg-[#0c0e12] p-3">
              <div>
                <span className="text-zinc-500">Action: </span>
                <span className="font-mono-tabular font-semibold text-violet-300">
                  {inspectLog.actionType}
                </span>
              </div>
              <div>
                <span className="text-zinc-500">Operator: </span>
                <span className="font-medium text-zinc-100">{inspectLog.userName}</span>
              </div>
              <div>
                <span className="text-zinc-500">Entity: </span>
                <span className="text-zinc-200">{inspectLog.entityType}</span>
              </div>
              <div>
                <span className="text-zinc-500">Date: </span>
                <span className="font-mono-tabular text-zinc-200">
                  {inspectLog.operationalDate || '—'}
                </span>
              </div>
            </div>

            {inspectLog.previousValues ? (
              <div>
                <div className="mb-1 font-semibold text-zinc-300">Previous Values</div>
                <pre className="font-mono-tabular overflow-x-auto rounded-md border border-white/[0.08] bg-[#0c0e12] p-3 text-[11px] text-zinc-300">
                  {JSON.stringify(inspectLog.previousValues, null, 2)}
                </pre>
              </div>
            ) : null}

            {inspectLog.newValues ? (
              <div>
                <div className="mb-1 font-semibold text-zinc-300">New Values</div>
                <pre className="font-mono-tabular overflow-x-auto rounded-md border border-white/[0.08] bg-[#0c0e12] p-3 text-[11px] text-zinc-300">
                  {JSON.stringify(inspectLog.newValues, null, 2)}
                </pre>
              </div>
            ) : null}
          </div>
        ) : null}
      </FormDialog>
    </div>
  );
}
