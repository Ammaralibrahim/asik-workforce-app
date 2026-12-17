'use client';

import React, { useState } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { Download, Loader2, ShieldCheck } from 'lucide-react';
import { CACHE_POLICY } from '@/lib/cache-policy';
import { useAppStore } from '@/stores/app-store';
import { usePermissions } from '@/hooks/use-permissions';
import {
  apiFetch,
  downloadAuthenticatedFile,
  throwApiError,
} from '@/lib/client-api';
import { formatDateTimeDamascus } from '@/lib/timezone';
import { ErrorState, LoadingState, SearchInput } from '@/components/ui/DataStates';

interface AuditRow {
  _id: string;
  userId: string;
  userName: string;
  actionType: string;
  entityType: string;
  entityId?: string;
  module?: string;
  roleName?: string;
  reason?: string;
  timestamp: string;
  newValues?: Record<string, unknown>;
}

interface AuditResponse {
  logs: AuditRow[];
  facets?: {
    actors: Array<{ userId: string; userName: string }>;
    roles: string[];
    modules: string[];
  };
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export function RbacAuditTab() {
  const notify = useAppStore((s) => s.notify);
  const { can } = usePermissions();
  const canExport = can('audit.logs.export');

  const [moduleFilter, setModuleFilter] = useState('users');
  const [userIdFilter, setUserIdFilter] = useState('all');
  const [roleFilter, setRoleFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [exportingCsv, setExportingCsv] = useState(false);

  const query = useQuery({
    queryKey: ['rbac', 'audit', moduleFilter, userIdFilter, roleFilter, search, page],
    queryFn: async () => {
      const params = new URLSearchParams({
        page: String(page),
        limit: '20',
      });
      if (moduleFilter !== 'all') params.set('module', moduleFilter);
      if (userIdFilter !== 'all') params.set('userId', userIdFilter);
      if (roleFilter !== 'all') params.set('roleName', roleFilter);
      if (search.trim()) params.set('search', search.trim());

      const res = await apiFetch<AuditResponse>(`/api/activity-log?${params.toString()}`);
      if (!res.ok || !res.data) {
        throwApiError(res, 'Could not load security audit logs.');
      }
      return res.data;
    },
    ...CACHE_POLICY.auditLogs,
    placeholderData: keepPreviousData,
  });

  const exportUrl = (format: 'csv' | 'json') => {
    const params = new URLSearchParams({ format });
    if (moduleFilter !== 'all') params.set('module', moduleFilter);
    if (userIdFilter !== 'all') params.set('userId', userIdFilter);
    if (roleFilter !== 'all') params.set('roleName', roleFilter);
    if (search.trim()) params.set('search', search.trim());
    return `/api/activity-log/export?${params.toString()}`;
  };

  if (query.isLoading && !query.data) return <LoadingState rows={6} />;
  if (query.isError && !query.data) {
    return (
      <ErrorState
        error={query.error}
        onRetry={() => query.refetch()}
      />
    );
  }

  const logs = query.data?.logs ?? [];
  const facets = query.data?.facets ?? { actors: [], roles: [], modules: [] };
  const pagination = query.data?.pagination ?? { page: 1, limit: 20, total: 0, totalPages: 1 };

  return (
    <div className="space-y-4">
      {query.isError && query.data ? (
        <ErrorState
          title="Background refresh delayed"
          error={query.error}
          onRetry={() => void query.refetch()}
        />
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-white/[0.08] bg-[#111318] p-3.5">
        <div className="flex w-full flex-1 flex-wrap items-center gap-2 sm:w-auto">
          <SearchInput
            value={search}
            onChange={(val) => {
              setSearch(val);
              setPage(1);
            }}
            placeholder="Search actor, action, target ID, or reason..."
            className="w-full sm:min-w-[200px] sm:flex-1 sm:max-w-xs"
          />

          <select
            value={moduleFilter}
            onChange={(e) => {
              setModuleFilter(e.target.value);
              setPage(1);
            }}
            className="h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-2.5 text-xs text-zinc-200 focus:border-violet-500/70 focus:outline-none sm:w-auto"
          >
            <option value="all">All Modules</option>
            <option value="users">Users</option>
            <option value="roles">Roles</option>
            <option value="auth">Authentication</option>
            {facets.modules
              .filter((m) => !['users', 'roles', 'auth'].includes(m))
              .map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
          </select>

          <select
            value={userIdFilter}
            onChange={(e) => {
              setUserIdFilter(e.target.value);
              setPage(1);
            }}
            className="h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-2.5 text-xs text-zinc-200 focus:border-violet-500/70 focus:outline-none sm:w-auto"
          >
            <option value="all">All Actors</option>
            {facets.actors.map((a) => (
              <option key={a.userId} value={a.userId}>
                {a.userName}
              </option>
            ))}
          </select>

          <select
            value={roleFilter}
            onChange={(e) => {
              setRoleFilter(e.target.value);
              setPage(1);
            }}
            className="h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-2.5 text-xs text-zinc-200 focus:border-violet-500/70 focus:outline-none sm:w-auto"
          >
            <option value="all">All Roles</option>
            {facets.roles.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </div>

        {canExport ? (
          <div className="flex w-full items-center gap-2 sm:w-auto">
            <button
              type="button"
              disabled={exportingCsv}
              onClick={async () => {
                if (exportingCsv) return;
                setExportingCsv(true);
                try {
                  const dl = await downloadAuthenticatedFile({
                    url: exportUrl('csv'),
                    fallbackFileName: 'ASIK-Audit-Log.csv',
                    acceptMime: 'text/csv',
                  });
                  if (!dl.ok) {
                    notify({
                      type: 'error',
                      title: 'Audit export failed',
                      message: dl.error,
                    });
                  }
                } finally {
                  setExportingCsv(false);
                }
              }}
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-md border border-white/[0.08] bg-[#161920] px-3 text-xs font-medium text-zinc-200 hover:bg-white/[0.06] disabled:opacity-50 sm:w-auto whitespace-nowrap"
            >
              {exportingCsv ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              {exportingCsv ? 'Exporting...' : 'Export CSV'}
            </button>
          </div>
        ) : null}
      </div>

      <div className="flex items-center gap-2 rounded-md border border-white/[0.06] bg-[#0c0e12] px-3.5 py-2 text-[11px] text-zinc-400">
        <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
        <span>
          Immutable security &amp; access trail: entries are append-only with secret fields automatically redacted.
        </span>
      </div>

      {/* Mobile Audit Cards */}
      <div className="space-y-2.5 md:hidden">
        {logs.length === 0 ? (
          <div className="rounded-lg border border-white/[0.08] bg-[#111318] px-4 py-10 text-center text-xs text-zinc-500">
            No audit events match the active filters.
          </div>
        ) : (
          logs.map((log) => (
            <div
              key={log._id}
              className="rounded-lg border border-white/[0.08] bg-[#111318] p-3.5 space-y-2"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-mono-tabular text-xs font-semibold text-violet-300 truncate">
                    {log.actionType}
                  </div>
                  <div className="text-xs text-zinc-200">
                    <span className="font-medium">{log.userName}</span>
                    {log.roleName ? (
                      <span className="text-zinc-500"> · {log.roleName}</span>
                    ) : null}
                  </div>
                </div>
                <span className="font-mono-tabular text-[11px] text-zinc-500 shrink-0">
                  {formatDateTimeDamascus(log.timestamp)}
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.05] pt-2 text-[11px] text-zinc-400">
                <span>
                  {log.module || 'system'} · {log.entityType}
                </span>
                {log.entityId ? (
                  <span className="font-mono-tabular text-zinc-500 truncate max-w-[140px]">
                    ID: {log.entityId}
                  </span>
                ) : null}
              </div>
              {log.reason ? (
                <div dir="auto" className="text-xs text-zinc-300">
                  {log.reason}
                </div>
              ) : null}
              {log.newValues ? (
                <div className="truncate font-mono-tabular text-[10px] text-zinc-500">
                  {JSON.stringify(log.newValues).slice(0, 120)}
                </div>
              ) : null}
            </div>
          ))
        )}
      </div>

      <div className="hidden overflow-x-auto rounded-lg border border-white/[0.08] bg-[#111318] md:block">
        <table className="w-full border-collapse text-left text-xs">
          <thead className="border-b border-white/[0.08] bg-[#161920] text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
            <tr>
              <th className="px-4 py-3">Timestamp</th>
              <th className="px-4 py-3">Actor &amp; Role</th>
              <th className="px-4 py-3">Action</th>
              <th className="px-4 py-3">Module / Target</th>
              <th className="px-4 py-3">Reason / Details</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06]">
            {logs.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-zinc-500">
                  No audit events match the active filters.
                </td>
              </tr>
            ) : (
              logs.map((log) => (
                <tr key={log._id} className="hover:bg-white/[0.02]">
                  <td className="px-4 py-3 align-top font-mono-tabular text-[11px] text-zinc-400 whitespace-nowrap">
                    {formatDateTimeDamascus(log.timestamp)}
                  </td>
                  <td className="px-4 py-3 align-top">
                    <div className="font-medium text-zinc-100">{log.userName}</div>
                    {log.roleName ? (
                      <div className="text-[11px] text-violet-300/80">{log.roleName}</div>
                    ) : null}
                  </td>
                  <td className="px-4 py-3 align-top">
                    <span className="font-mono-tabular text-[11px] font-medium text-zinc-200">
                      {log.actionType}
                    </span>
                  </td>
                  <td className="px-4 py-3 align-top">
                    <div className="text-zinc-200">
                      {log.module || 'system'} · {log.entityType}
                    </div>
                    {log.entityId ? (
                      <div className="font-mono-tabular text-[10px] text-zinc-500">
                        ID: {log.entityId}
                      </div>
                    ) : null}
                  </td>
                  <td className="max-w-sm px-4 py-3 align-top text-zinc-400">
                    {log.reason ? (
                      <div className="text-zinc-200">{log.reason}</div>
                    ) : null}
                    {log.newValues ? (
                      <div className="mt-0.5 truncate font-mono-tabular text-[10px] text-zinc-500">
                        {JSON.stringify(log.newValues).slice(0, 140)}
                      </div>
                    ) : (
                      !log.reason && '—'
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {pagination.totalPages > 1 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
          <span>
            Page {pagination.page} of {pagination.totalPages} ({pagination.total} events)
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={pagination.page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="rounded border border-white/[0.08] bg-[#161920] px-3 py-1.5 text-xs text-zinc-300 disabled:opacity-40"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={pagination.page >= pagination.totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="rounded border border-white/[0.08] bg-[#161920] px-3 py-1.5 text-xs text-zinc-300 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
