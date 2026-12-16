'use client';

import React from 'react';
import Link from 'next/link';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import {
  ArrowRight,
  ClipboardCheck,
  UsersRound,
  Truck,
  FileSpreadsheet,
  RefreshCw,
  Loader2,
} from 'lucide-react';
import { useAppStore } from '@/stores/app-store';
import { usePermissions } from '@/hooks/use-permissions';
import {
  apiFetch,
  downloadReportFile,
  throwApiError,
} from '@/lib/client-api';
import { CACHE_POLICY } from '@/lib/cache-policy';
import { formatMinutesToHHMM } from '@/lib/machinery-calc';
import { PageHeader, StatCard } from '@/components/ui/PagePrimitives';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/DataStates';
import { AccessDeniedState } from '@/components/ui/PermissionGate';
import type { ValidationIssue } from '@/types/domain';

interface DashboardData {
  operationalDate: string;
  previousDate: string;
  hasPreviousDayData: boolean;
  stats: {
    totalActiveWorkersInRegistry: number;
    totalWorkersPresent: number;
    totalWorkersAbsent: number;
    totalWorkersLate: number;
    totalWorkersDistributed: number;
    undistributedWorkers: number;
    totalEngineers: number;
    totalActiveMachinery: number;
    machineryWorking: number;
    machineryNotWorking: number;
    totalMachineryMinutes: number;
  };
  comparisons: {
    presentDelta: number | null;
    distributedDelta: number | null;
    machineryMinutesDelta: number | null;
  };
  attendanceOverview: {
    totalRecorded: number;
    presentCount: number;
    lateCount: number;
    absentCount: number;
    bySource: { manual: number; whatsapp: number; excel: number };
  };
  distributionSummary: Array<{
    groupId: string;
    groupName: string;
    responsiblePerson: string;
    workerCount: number;
  }>;
  machineryOverview: {
    loggedToday: number;
    workingCount: number;
    notWorkingCount: number;
    maintenanceCount: number;
    standbyCount: number;
    incompleteWorkingCount: number;
  };
  validationIssues: ValidationIssue[];
  recentActivity: Array<{
    _id: string;
    userName: string;
    actionType: string;
    entityType: string;
    operationalDate?: string;
    timestamp: string;
  }>;
  recentReports: Array<{
    _id: string;
    title: string;
    format: string;
    operationalDate: string;
    fileName: string;
    recordCount: number;
    generatedByName: string;
    createdAt: string;
  }>;
}

export function DashboardView() {
  const operationalDate = useAppStore((s) => s.operationalDate);
  const { can, canAny } = usePermissions();
  const canViewDashboard = can('dashboard.overview.view');
  const canRecordAttendance = can('workforce.attendance.create');
  const canViewAttendance = canAny([
    'workforce.attendance.view',
    'workforce.attendance.create',
  ]);
  const canViewDistribution = canAny([
    'workforce.distribution.view',
    'workforce.distribution.manage',
  ]);
  const canViewMachinery = canAny([
    'machinery.daily.view',
    'machinery.fleet.view',
    'machinery.timesheets.view',
  ]);
  const canViewReports = canAny(['reports.center.view', 'reports.center.preview']);
  const canDownloadReports = can('reports.center.download');
  const canViewAudit = can('audit.logs.view');

  const notify = useAppStore((s) => s.notify);
  const [downloadingReportId, setDownloadingReportId] = React.useState<string | null>(null);

  const dashboardQuery = useQuery({
    queryKey: ['dashboard', operationalDate],
    enabled: canViewDashboard,
    queryFn: async () => {
      const res = await apiFetch<DashboardData>(
        `/api/dashboard?date=${encodeURIComponent(operationalDate)}`
      );
      if (!res.ok || !res.data) {
        throwApiError(res, 'Could not load operational dashboard.');
      }
      return res.data;
    },
    placeholderData: keepPreviousData,
    ...CACHE_POLICY.realtimeOperational,
  });

  const data = dashboardQuery.data ?? null;

  if (!canViewDashboard) {
    return (
      <div className="space-y-6">
        <PageHeader
          meta={<span>ASIK Engineering Construction · Morning T2</span>}
          title="Morning T2 Operational Overview"
          description="Live summary of daily attendance, workforce distribution, machinery working hours, and data integrity alerts."
        />
        <AccessDeniedState requiredPermission="dashboard.overview.view" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        meta={
          <>
            <span>ASIK Engineering Construction</span>
            <span aria-hidden="true">·</span>
            <span>Damascus International Airport — Terminal 2</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-tabular">Operational Date: {operationalDate}</span>
          </>
        }
        title="Morning T2 Operational Overview"
        description="Live summary of daily attendance, workforce distribution, machinery working hours, and data integrity alerts."
        actions={
          <>
            <button
              type="button"
              onClick={() => dashboardQuery.refetch()}
              disabled={dashboardQuery.isFetching}
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-white/[0.09] bg-[#161920] px-3 text-xs font-medium text-zinc-200 hover:bg-white/[0.06] disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${dashboardQuery.isFetching ? 'animate-spin' : ''}`}
              />
              Refresh
            </button>
            {canRecordAttendance ? (
              <Link
                href="/attendance"
                className="inline-flex h-9 items-center gap-1.5 rounded-md bg-violet-600 px-3.5 text-xs font-medium text-white hover:bg-violet-500 whitespace-nowrap"
              >
                <ClipboardCheck className="h-3.5 w-3.5" />
                Record Attendance
              </Link>
            ) : null}
          </>
        }
      />

      {dashboardQuery.isLoading && !data ? (
        <LoadingState rows={6} />
      ) : dashboardQuery.isError && !data ? (
        <ErrorState
          error={dashboardQuery.error}
          onRetry={() => dashboardQuery.refetch()}
        />
      ) : data ? (
        <>
          {dashboardQuery.isError ? (
            <ErrorState
              title="Background refresh delayed"
              error={dashboardQuery.error}
              onRetry={() => dashboardQuery.refetch()}
            />
          ) : null}
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="Total Workers Present"
              value={data.stats.totalWorkersPresent}
              subtext={`Of ${data.stats.totalActiveWorkersInRegistry} active in registry`}
              delta={
                data.comparisons.presentDelta !== null
                  ? {
                      text: `${data.comparisons.presentDelta >= 0 ? '+' : ''}${data.comparisons.presentDelta} vs prev day`,
                      positive: data.comparisons.presentDelta >= 0,
                    }
                  : null
              }
            />
            <StatCard
              label="Total Workers Distributed"
              value={data.stats.totalWorkersDistributed}
              subtext={`Across ${data.distributionSummary.length} active group(s)`}
              delta={
                data.comparisons.distributedDelta !== null
                  ? {
                      text: `${data.comparisons.distributedDelta >= 0 ? '+' : ''}${data.comparisons.distributedDelta} vs prev day`,
                      positive: data.comparisons.distributedDelta >= 0,
                    }
                  : null
              }
            />
            <StatCard
              label="Undistributed Workers"
              value={data.stats.undistributedWorkers}
              subtext="Present workers awaiting group assignment"
            />
            <StatCard
              label="Supervisors Assigned"
              value={data.stats.totalEngineers}
              subtext="Distinct supervisors active today"
            />
            <StatCard
              label="Total Active Machinery"
              value={data.stats.totalActiveMachinery}
              subtext="Registered machines in service"
            />
            <StatCard
              label="Machinery Working"
              value={data.stats.machineryWorking}
              subtext={`${data.machineryOverview.loggedToday} total daily logs entered`}
            />
            <StatCard
              label="Machinery Not Working"
              value={data.stats.machineryNotWorking}
              subtext={`${data.machineryOverview.maintenanceCount} maintenance · ${data.machineryOverview.standbyCount} standby`}
            />
            <StatCard
              label="Total Machinery Hours"
              value={formatMinutesToHHMM(data.stats.totalMachineryMinutes)}
              subtext="Verified net working HH:MM"
              delta={
                data.comparisons.machineryMinutesDelta !== null
                  ? {
                      text: `${data.comparisons.machineryMinutesDelta >= 0 ? '+' : ''}${Math.round(
                        data.comparisons.machineryMinutesDelta / 60
                      )}h vs prev day`,
                      positive: data.comparisons.machineryMinutesDelta >= 0,
                    }
                  : null
              }
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {canViewAttendance ? (
              <Link
                href="/attendance"
                className="flex items-center justify-between rounded-lg border border-white/[0.08] bg-[#111318] px-4 py-3 text-sm font-medium text-zinc-200 transition-colors hover:border-white/[0.16] hover:bg-[#161920]"
              >
                <span className="flex items-center gap-2">
                  <ClipboardCheck className="h-4 w-4 text-violet-400" />
                  Daily Attendance
                </span>
                <ArrowRight className="h-4 w-4 text-zinc-500" />
              </Link>
            ) : null}
            {canViewDistribution ? (
              <Link
                href="/distribution"
                className="flex items-center justify-between rounded-lg border border-white/[0.08] bg-[#111318] px-4 py-3 text-sm font-medium text-zinc-200 transition-colors hover:border-white/[0.16] hover:bg-[#161920]"
              >
                <span className="flex items-center gap-2">
                  <UsersRound className="h-4 w-4 text-violet-400" />
                  Workforce Distribution
                </span>
                <ArrowRight className="h-4 w-4 text-zinc-500" />
              </Link>
            ) : null}
            {canViewMachinery ? (
              <Link
                href="/machinery"
                className="flex items-center justify-between rounded-lg border border-white/[0.08] bg-[#111318] px-4 py-3 text-sm font-medium text-zinc-200 transition-colors hover:border-white/[0.16] hover:bg-[#161920]"
              >
                <span className="flex items-center gap-2">
                  <Truck className="h-4 w-4 text-violet-400" />
                  Machinery &amp; Timesheets
                </span>
                <ArrowRight className="h-4 w-4 text-zinc-500" />
              </Link>
            ) : null}
            {canViewReports ? (
              <Link
                href="/reports"
                className="flex items-center justify-between rounded-lg border border-white/[0.08] bg-[#111318] px-4 py-3 text-sm font-medium text-zinc-200 transition-colors hover:border-white/[0.16] hover:bg-[#161920]"
              >
                <span className="flex items-center gap-2">
                  <FileSpreadsheet className="h-4 w-4 text-violet-400" />
                  Reporting Center
                </span>
                <ArrowRight className="h-4 w-4 text-zinc-500" />
              </Link>
            ) : null}
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            {/* 1. Attendance Overview */}
            <section className="rounded-lg border border-white/[0.08] bg-[#111318] p-5">
              <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
                <h2 className="font-display text-sm font-semibold text-zinc-100">
                  Attendance Overview
                </h2>
                <Link
                  href="/attendance"
                  className="text-xs font-medium text-violet-300 hover:text-violet-200"
                >
                  Manage
                </Link>
              </div>
              {data.attendanceOverview.totalRecorded === 0 ? (
                <div className="py-6 text-center text-xs text-zinc-500">
                  No attendance recorded for {operationalDate} yet.
                </div>
              ) : (
                <div className="mt-4 space-y-2.5 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-zinc-400">Present</span>
                    <span className="font-mono-tabular font-semibold text-emerald-400">
                      {data.attendanceOverview.presentCount}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-zinc-400">Late</span>
                    <span className="font-mono-tabular font-semibold text-amber-400">
                      {data.attendanceOverview.lateCount}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-zinc-400">Absent</span>
                    <span className="font-mono-tabular font-semibold text-rose-400">
                      {data.attendanceOverview.absentCount}
                    </span>
                  </div>
                  <div className="border-t border-white/[0.08] pt-2.5 text-xs text-zinc-500 tabular-nums">
                    Sources: Manual ({data.attendanceOverview.bySource.manual}) · WhatsApp (
                    {data.attendanceOverview.bySource.whatsapp}) · Excel (
                    {data.attendanceOverview.bySource.excel})
                  </div>
                </div>
              )}
            </section>

            {/* 2. Workforce Distribution Summary */}
            <section className="rounded-lg border border-white/[0.08] bg-[#111318] p-5">
              <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
                <h2 className="font-display text-sm font-semibold text-zinc-100">
                  Distribution Summary
                </h2>
                <Link
                  href="/distribution"
                  className="text-xs font-medium text-violet-300 hover:text-violet-200"
                >
                  Open Board
                </Link>
              </div>
              {data.distributionSummary.length === 0 ? (
                <div className="py-6 text-center text-xs text-zinc-500">
                  No distribution groups created for {operationalDate}.
                </div>
              ) : (
                <div className="mt-3 divide-y divide-white/[0.06]">
                  {data.distributionSummary.slice(0, 6).map((g) => (
                    <div
                      key={g.groupId}
                      className="flex items-center justify-between py-2 text-sm"
                    >
                      <div className="min-w-0 pr-3">
                        <div className="truncate font-medium text-zinc-100">
                          {g.responsiblePerson}
                        </div>
                        {g.groupName && g.groupName !== g.responsiblePerson ? (
                          <div className="truncate text-xs text-zinc-500">
                            {g.groupName}
                          </div>
                        ) : null}
                      </div>
                      <span className="font-mono-tabular text-sm font-semibold text-zinc-200">
                        {g.workerCount}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* 3. Machinery Overview */}
            <section className="rounded-lg border border-white/[0.08] bg-[#111318] p-5">
              <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
                <h2 className="font-display text-sm font-semibold text-zinc-100">
                  Machinery Overview
                </h2>
                <Link
                  href="/machinery"
                  className="text-xs font-medium text-violet-300 hover:text-violet-200"
                >
                  Open Sheet
                </Link>
              </div>
              {data.machineryOverview.loggedToday === 0 ? (
                <div className="py-6 text-center text-xs text-zinc-500">
                  No daily machinery records entered for {operationalDate}.
                </div>
              ) : (
                <div className="mt-4 space-y-2.5 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="text-zinc-400">Working</span>
                    <span className="font-mono-tabular font-semibold text-emerald-400">
                      {data.machineryOverview.workingCount}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-zinc-400">Not Working</span>
                    <span className="font-mono-tabular font-semibold text-rose-400">
                      {data.machineryOverview.notWorkingCount}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-zinc-400">Maintenance / Standby</span>
                    <span className="font-mono-tabular font-semibold text-amber-400">
                      {data.machineryOverview.maintenanceCount +
                        data.machineryOverview.standbyCount}
                    </span>
                  </div>
                  {data.machineryOverview.incompleteWorkingCount > 0 ? (
                    <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-2 text-xs text-amber-300">
                      {data.machineryOverview.incompleteWorkingCount} working record(s) missing entry/exit or break completion.
                    </div>
                  ) : null}
                </div>
              )}
            </section>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* Validation Alerts */}
            <section className="rounded-lg border border-white/[0.08] bg-[#111318] p-5">
              <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
                <h2 className="font-display text-sm font-semibold text-zinc-100">
                  Data Validation Alerts ({data.validationIssues.length})
                </h2>
              </div>
              {data.validationIssues.length === 0 ? (
                <div className="py-8 text-center text-xs text-zinc-500">
                  No data integrity issues detected for {operationalDate}.
                </div>
              ) : (
                <div className="mt-3 divide-y divide-white/[0.06]">
                  {data.validationIssues.slice(0, 6).map((issue) => (
                    <div key={issue.id} className="py-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium text-zinc-100">
                          {issue.title}
                        </span>
                        <StatusBadge status={issue.severity} />
                      </div>
                      <p className="mt-1 text-xs text-zinc-400">{issue.description}</p>
                      <div className="mt-1.5 flex items-center justify-between gap-2 text-xs">
                        <span className="text-zinc-500">{issue.suggestedResolution}</span>
                        {issue.actionHref ? (
                          <Link
                            href={issue.actionHref}
                            className="font-medium text-violet-300 hover:text-violet-200 whitespace-nowrap"
                          >
                            Resolve
                          </Link>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Recent Activity & Recent Reports */}
            <div className="space-y-5">
              {canViewAudit ? (
                <section className="rounded-lg border border-white/[0.08] bg-[#111318] p-5">
                  <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
                    <h2 className="font-display text-sm font-semibold text-zinc-100">
                      Recent Activity
                    </h2>
                    <Link
                      href="/activity-log"
                      className="text-xs font-medium text-violet-300 hover:text-violet-200"
                    >
                      View Audit Log
                    </Link>
                  </div>
                  {data.recentActivity.length === 0 ? (
                    <div className="py-6 text-center text-xs text-zinc-500">
                      No activity recorded yet.
                    </div>
                  ) : (
                    <div className="mt-2 divide-y divide-white/[0.06]">
                      {data.recentActivity.slice(0, 5).map((log) => (
                        <div
                          key={log._id}
                          className="flex items-center justify-between py-2 text-xs"
                        >
                          <div className="min-w-0 pr-3">
                            <span className="font-medium text-zinc-200">
                              {log.actionType}
                            </span>
                            <span className="text-zinc-500">
                              {' '}
                              · {log.entityType} by {log.userName}
                            </span>
                          </div>
                          <span className="font-mono-tabular text-zinc-500 whitespace-nowrap">
                            {new Date(log.timestamp).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              ) : null}

              {canViewReports ? (
                <section className="rounded-lg border border-white/[0.08] bg-[#111318] p-5">
                  <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
                    <h2 className="font-display text-sm font-semibold text-zinc-100">
                      Recent Reports
                    </h2>
                    <Link
                      href="/reports"
                      className="text-xs font-medium text-violet-300 hover:text-violet-200"
                    >
                      Reporting Center
                    </Link>
                  </div>
                  {data.recentReports.length === 0 ? (
                    <EmptyState
                      title="No reports generated yet"
                      description="Export daily attendance, distribution, or machinery timesheets from the Reporting Center."
                    />
                  ) : (
                    <div className="mt-2 divide-y divide-white/[0.06]">
                      {data.recentReports.map((rep) => (
                        <div
                          key={rep._id}
                          className="flex items-center justify-between py-2 text-xs"
                        >
                          <div className="min-w-0 pr-3">
                            <div className="truncate font-medium text-zinc-100">
                              {rep.title}
                            </div>
                            <div className="text-zinc-500 tabular-nums">
                              {rep.operationalDate} · {rep.format.toUpperCase()} ·{' '}
                              {rep.recordCount} rows
                            </div>
                          </div>
                          {canDownloadReports ? (
                            <button
                              type="button"
                              disabled={downloadingReportId === rep._id}
                              onClick={async () => {
                                setDownloadingReportId(rep._id);
                                try {
                                  const dl = await downloadReportFile({
                                    url: `/api/reports/${rep._id}/download`,
                                    format: rep.format === 'pdf' ? 'pdf' : 'xlsx',
                                    fallbackFileName: `ASIK-Report-${rep.operationalDate}.${rep.format}`,
                                  });
                                  if (!dl.ok) {
                                    notify({
                                      type: 'error',
                                      title: 'Report download failed',
                                      message: dl.error,
                                    });
                                  }
                                } finally {
                                  setDownloadingReportId(null);
                                }
                              }}
                              className="inline-flex items-center gap-1 rounded border border-white/[0.08] bg-[#161920] px-2.5 py-1 font-medium text-zinc-200 hover:bg-white/[0.06] disabled:opacity-50 whitespace-nowrap"
                            >
                              {downloadingReportId === rep._id ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : null}
                              {downloadingReportId === rep._id ? 'Saving...' : 'Download'}
                            </button>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              ) : null}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
