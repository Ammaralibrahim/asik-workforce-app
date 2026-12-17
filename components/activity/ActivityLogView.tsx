'use client';

import React, { useMemo, useState } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { Download, Eye, Loader2, RotateCcw, ShieldCheck } from 'lucide-react';
import {
  apiFetch,
  downloadAuthenticatedFile,
  throwApiError,
} from '@/lib/client-api';
import { CACHE_POLICY } from '@/lib/cache-policy';
import { useAppStore } from '@/stores/app-store';
import { usePermissions } from '@/hooks/use-permissions';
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
import { AccessDeniedState } from '@/components/ui/PermissionGate';
import { SavedFilterBar } from '@/components/filters/SavedFilterBar';

interface ActivityRow {
  _id: string;
  userId: string;
  userName: string;
  actionType: string;
  entityType: string;
  entityId: string;
  module?: string;
  roleName?: string;
  reason?: string;
  operationalDate?: string;
  previousValues?: Record<string, unknown> | null;
  newValues?: Record<string, unknown> | null;
  requestContext?: {
    ip?: string;
    userAgent?: string;
  };
  timestamp: string;
}

interface ActivityResponse {
  logs: ActivityRow[];
  facets?: {
    actors: Array<{ userId: string; userName: string }>;
    roles: string[];
    modules: string[];
  };
  pagination: { page: number; totalPages: number; total: number };
}

export function ActivityLogView() {
  const notify = useAppStore((s) => s.notify);
  const { can } = usePermissions();
  const canView = can('audit.logs.view');
  const canExport = can('audit.logs.export');

  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [entityType, setEntityType] = useState('all');
  const [moduleFilter, setModuleFilter] = useState('all');
  const [userIdFilter, setUserIdFilter] = useState('all');
  const [roleFilter, setRoleFilter] = useState('all');
  const [actionFilter, setActionFilter] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [inspectLog, setInspectLog] = useState<ActivityRow | null>(null);
  const [exportingType, setExportingType] = useState<'csv' | 'json' | null>(null);

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const t = setTimeout(() => {
      const params = new URLSearchParams(window.location.search);
      const urlSearch = params.get('search');
      if (urlSearch) setSearch(urlSearch);
    }, 0);
    return () => clearTimeout(t);
  }, []);

  const buildParams = (extra?: Record<string, string>) => {
    const params = new URLSearchParams({
      page: String(page),
      limit: '25',
      ...extra,
    });
    if (entityType !== 'all') params.set('entityType', entityType);
    if (moduleFilter !== 'all') params.set('module', moduleFilter);
    if (userIdFilter !== 'all') params.set('userId', userIdFilter);
    if (roleFilter !== 'all') params.set('roleName', roleFilter);
    if (actionFilter.trim()) params.set('actionType', actionFilter.trim());
    if (startDate) params.set('startDate', startDate);
    if (endDate) params.set('endDate', endDate);
    if (search.trim()) params.set('search', search.trim());
    return params;
  };

  const logsQuery = useQuery({
    queryKey: [
      'activity-log',
      page,
      entityType,
      moduleFilter,
      userIdFilter,
      roleFilter,
      actionFilter,
      startDate,
      endDate,
      search,
    ],
    enabled: canView,
    queryFn: async () => {
      const params = buildParams();
      const res = await apiFetch<ActivityResponse>(`/api/activity-log?${params.toString()}`);
      if (!res.ok || !res.data) {
        throwApiError(res, 'Could not load activity log.');
      }
      return res.data;
    },
    placeholderData: keepPreviousData,
    ...CACHE_POLICY.auditLogs,
  });

  const logs = useMemo(() => logsQuery.data?.logs ?? [], [logsQuery.data]);
  const facets = logsQuery.data?.facets ?? { actors: [], roles: [], modules: [] };
  const totalPages = logsQuery.data?.pagination.totalPages ?? 1;
  const totalItems = logsQuery.data?.pagination.total ?? 0;

  if (!canView) {
    return (
      <div className="space-y-5">
        <PageHeader
          meta={<span>Immutable Append-Only Audit Trail</span>}
          title="Activity Log"
          description="Operational and security audit trail."
        />
        <AccessDeniedState requiredPermission="audit.logs.view" />
      </div>
    );
  }

  const resetFilters = () => {
    setSearch('');
    setEntityType('all');
    setModuleFilter('all');
    setUserIdFilter('all');
    setRoleFilter('all');
    setActionFilter('');
    setStartDate('');
    setEndDate('');
    setPage(1);
  };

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
      header: 'Actor & Role',
      render: (l) => (
        <div>
          <div className="font-medium text-zinc-100">{l.userName}</div>
          {l.roleName ? (
            <div className="text-[11px] text-violet-300/80">{l.roleName}</div>
          ) : null}
        </div>
      ),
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
      key: 'module',
      header: 'Module / Entity',
      render: (l) => (
        <div className="text-xs text-zinc-300">
          <span>{l.module || 'system'}</span>
          <span className="text-zinc-500">
            {' '}
            · {l.entityType} ({String(l.entityId || '').slice(-8)})
          </span>
        </div>
      ),
    },
    {
      key: 'reason',
      header: 'Reason / Date',
      render: (l) => (
        <div className="max-w-[220px] truncate text-xs text-zinc-400">
          {l.reason || l.operationalDate || '—'}
        </div>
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

  const csvUrl = `/api/activity-log/export?${buildParams({ format: 'csv' }).toString()}`;
  const jsonUrl = `/api/activity-log/export?${buildParams({ format: 'json' }).toString()}`;

  return (
    <div className="space-y-5">
      <PageHeader
        meta={<span>Immutable Append-Only Audit Trail</span>}
        title="Activity Log"
        description="Chronological operational and security audit trail tracking worker edits, attendance, machinery, roles, user access overrides, and authentication events."
        actions={
          canExport ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={exportingType !== null}
                onClick={async () => {
                  setExportingType('csv');
                  try {
                    const dl = await downloadAuthenticatedFile({
                      url: csvUrl,
                      fallbackFileName: 'ASIK-Audit-Log.csv',
                      acceptMime: 'text/csv',
                    });
                    if (!dl.ok) {
                      notify({
                        type: 'error',
                        title: 'CSV export failed',
                        message: dl.error,
                      });
                    }
                  } finally {
                    setExportingType(null);
                  }
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-white/[0.09] bg-[#161920] px-3 text-xs font-medium text-zinc-200 hover:bg-white/[0.06] disabled:opacity-50 whitespace-nowrap"
              >
                {exportingType === 'csv' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                {exportingType === 'csv' ? 'Exporting CSV...' : 'Export CSV'}
              </button>
              <button
                type="button"
                disabled={exportingType !== null}
                onClick={async () => {
                  setExportingType('json');
                  try {
                    const dl = await downloadAuthenticatedFile({
                      url: jsonUrl,
                      fallbackFileName: 'ASIK-Audit-Log.json',
                      acceptMime: 'application/json',
                    });
                    if (!dl.ok) {
                      notify({
                        type: 'error',
                        title: 'JSON export failed',
                        message: dl.error,
                      });
                    }
                  } finally {
                    setExportingType(null);
                  }
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-white/[0.09] bg-[#161920] px-3 text-xs font-medium text-zinc-200 hover:bg-white/[0.06] disabled:opacity-50 whitespace-nowrap"
              >
                {exportingType === 'json' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                {exportingType === 'json' ? 'Exporting JSON...' : 'Export JSON'}
              </button>
            </div>
          ) : null
        }
      />

      <div className="flex items-center gap-2 rounded-md border border-white/[0.06] bg-[#0c0e12] px-3.5 py-2 text-xs text-zinc-400">
        <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" />
        <span>
          Audit logs are immutable and protected at the database layer. Credentials and secrets are automatically redacted.
        </span>
      </div>

      <FilterBar>
        <SearchInput
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Search operator, role, action, reason, or entity ID..."
          className="w-full sm:min-w-[220px] sm:flex-1"
        />
        <select
          value={userIdFilter}
          onChange={(e) => {
            setUserIdFilter(e.target.value);
            setPage(1);
          }}
          aria-label="Filter by actor"
          className="h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-2.5 text-xs font-medium text-zinc-200 focus:border-violet-500/70 focus:outline-none sm:w-auto"
        >
          <option value="all">All Actors</option>
          {facets.actors.map((a) => (
            <option key={a.userId} value={a.userId}>
              {a.userName}
            </option>
          ))}
        </select>
        <select
          value={moduleFilter}
          onChange={(e) => {
            setModuleFilter(e.target.value);
            setPage(1);
          }}
          aria-label="Filter by module"
          className="h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-2.5 text-xs font-medium text-zinc-200 focus:border-violet-500/70 focus:outline-none sm:w-auto"
        >
          <option value="all">All Modules</option>
          {facets.modules.map((m) => (
            <option key={m} value={m}>
              Module: {m}
            </option>
          ))}
        </select>
        <select
          value={roleFilter}
          onChange={(e) => {
            setRoleFilter(e.target.value);
            setPage(1);
          }}
          aria-label="Filter by role"
          className="h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-2.5 text-xs font-medium text-zinc-200 focus:border-violet-500/70 focus:outline-none sm:w-auto"
        >
          <option value="all">All Roles</option>
          {facets.roles.map((r) => (
            <option key={r} value={r}>
              Role: {r}
            </option>
          ))}
        </select>
        <select
          value={entityType}
          onChange={(e) => {
            setEntityType(e.target.value);
            setPage(1);
          }}
          aria-label="Filter by entity type"
          className="h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-2.5 text-xs font-medium text-zinc-200 focus:border-violet-500/70 focus:outline-none sm:w-auto"
        >
          <option value="all">All Entities</option>
          <option value="User">User &amp; Access</option>
          <option value="Role">Role Definition</option>
          <option value="Worker">Worker</option>
          <option value="Attendance">Attendance</option>
          <option value="DistributionGroup">Distribution Group</option>
          <option value="DistributionAssignment">Distribution Assignment</option>
          <option value="Machinery">Machinery</option>
          <option value="MachineryDailyRecord">Machinery Daily Record</option>
          <option value="MachineryTimesheet">Weekly Timesheet</option>
          <option value="GeneratedReport">Generated Report</option>
          <option value="ApplicationSettings">Settings</option>
        </select>
        <input
          type="date"
          value={startDate}
          onChange={(e) => {
            setStartDate(e.target.value);
            setPage(1);
          }}
          aria-label="Start date"
          title="From date"
          className="font-mono-tabular h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-2.5 text-xs text-zinc-200 focus:border-violet-500/70 focus:outline-none sm:w-auto"
        />
        <input
          type="date"
          value={endDate}
          onChange={(e) => {
            setEndDate(e.target.value);
            setPage(1);
          }}
          aria-label="End date"
          title="To date"
          className="font-mono-tabular h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-2.5 text-xs text-zinc-200 focus:border-violet-500/70 focus:outline-none sm:w-auto"
        />
        <button
          type="button"
          onClick={resetFilters}
          className="inline-flex h-9 w-full items-center justify-center gap-1 rounded-md border border-white/[0.09] bg-[#161920] px-2.5 text-xs text-zinc-300 hover:bg-white/[0.06] sm:w-auto"
        >
          <RotateCcw className="h-3 w-3" />
          Reset
        </button>
      </FilterBar>

      <SavedFilterBar
        module="activity_log"
        currentConfig={{
          search: search.trim() || undefined,
          entityType: entityType !== 'all' ? entityType : undefined,
          module: moduleFilter !== 'all' ? moduleFilter : undefined,
          userId: userIdFilter !== 'all' ? userIdFilter : undefined,
          roleName: roleFilter !== 'all' ? roleFilter : undefined,
          actionType: actionFilter.trim() || undefined,
          startDate: startDate || undefined,
          endDate: endDate || undefined,
        }}
        hasActiveFilters={
          Boolean(search.trim()) ||
          entityType !== 'all' ||
          moduleFilter !== 'all' ||
          userIdFilter !== 'all' ||
          roleFilter !== 'all' ||
          Boolean(actionFilter.trim()) ||
          Boolean(startDate) ||
          Boolean(endDate)
        }
        onApplyFilter={(cfg) => {
          setSearch(typeof cfg.search === 'string' ? cfg.search : '');
          setEntityType(
            typeof cfg.entityType === 'string' && cfg.entityType ? cfg.entityType : 'all'
          );
          setModuleFilter(
            typeof cfg.module === 'string' && cfg.module ? cfg.module : 'all'
          );
          setUserIdFilter(
            typeof cfg.userId === 'string' && cfg.userId ? cfg.userId : 'all'
          );
          setRoleFilter(
            typeof cfg.roleName === 'string' && cfg.roleName ? cfg.roleName : 'all'
          );
          setActionFilter(
            typeof cfg.actionType === 'string' ? cfg.actionType : ''
          );
          setStartDate(typeof cfg.startDate === 'string' ? cfg.startDate : '');
          setEndDate(typeof cfg.endDate === 'string' ? cfg.endDate : '');
          setPage(1);
        }}
        onResetFilters={resetFilters}
      />

      {logsQuery.isLoading && !logsQuery.data ? (
        <LoadingState rows={6} />
      ) : logsQuery.isError && !logsQuery.data ? (
        <ErrorState
          error={logsQuery.error}
          onRetry={() => logsQuery.refetch()}
        />
      ) : logs.length === 0 ? (
        <EmptyState
          title="No audit events match your filter"
          description="Operational and security mutations across all modules automatically append immutable entries here."
        />
      ) : (
        <>
          {logsQuery.isError ? (
            <ErrorState
              title="Background refresh delayed"
              error={logsQuery.error}
              onRetry={() => logsQuery.refetch()}
            />
          ) : null}
          <DataTable
            compact
            columns={columns}
            data={logs}
            rowKey={(l) => l._id}
            mobileRender={(l) => (
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-mono-tabular text-xs font-semibold text-violet-300 truncate">
                      {l.actionType}
                    </div>
                    <div className="text-xs text-zinc-200">
                      <span className="font-medium">{l.userName}</span>
                      {l.roleName ? (
                        <span className="text-zinc-500"> · {l.roleName}</span>
                      ) : null}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setInspectLog(l)}
                    className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-white/[0.09] bg-[#161920] px-2.5 text-xs font-medium text-zinc-200 hover:bg-white/[0.06]"
                  >
                    <Eye className="h-3 w-3" />
                    Inspect
                  </button>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.05] pt-2 text-[11px] text-zinc-400">
                  <span>
                    {l.module || 'system'} · {l.entityType} ({String(l.entityId || '').slice(-8)})
                  </span>
                  <span className="font-mono-tabular text-zinc-500">
                    {formatDamascusTimestamp(l.timestamp)}
                  </span>
                </div>
                {l.reason || l.operationalDate ? (
                  <div dir="auto" className="text-xs text-zinc-400 truncate">
                    {l.reason || l.operationalDate}
                  </div>
                ) : null}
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

      <FormDialog
        open={Boolean(inspectLog)}
        onClose={() => setInspectLog(null)}
        title="Immutable Audit Event Snapshot"
        maxWidthClass="max-w-xl"
      >
        {inspectLog ? (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-1 gap-2 rounded-md border border-white/[0.08] bg-[#0c0e12] p-3 sm:grid-cols-2">
              <div>
                <span className="text-zinc-500">Action: </span>
                <span className="font-mono-tabular font-semibold text-violet-300">
                  {inspectLog.actionType}
                </span>
              </div>
              <div>
                <span className="text-zinc-500">Actor: </span>
                <span className="font-medium text-zinc-100">{inspectLog.userName}</span>
              </div>
              <div>
                <span className="text-zinc-500">Actor Role: </span>
                <span className="text-zinc-200">{inspectLog.roleName || '—'}</span>
              </div>
              <div>
                <span className="text-zinc-500">Module / Entity: </span>
                <span className="text-zinc-200">
                  {inspectLog.module || 'system'} · {inspectLog.entityType}
                </span>
              </div>
              <div>
                <span className="text-zinc-500">Operational Date: </span>
                <span className="font-mono-tabular text-zinc-200">
                  {inspectLog.operationalDate || '—'}
                </span>
              </div>
              <div>
                <span className="text-zinc-500">IP: </span>
                <span className="font-mono-tabular text-zinc-400">
                  {inspectLog.requestContext?.ip || '—'}
                </span>
              </div>
            </div>

            {inspectLog.reason ? (
              <div dir="auto" className="rounded-md border border-white/[0.08] bg-[#0c0e12] p-3">
                <span className="text-zinc-500">Audit Reason: </span>
                <span className="text-zinc-100">{inspectLog.reason}</span>
              </div>
            ) : null}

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
