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
  Users,
  Layers,
  AlertTriangle,
  Clock,
  UserCheck,
  Wrench,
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
import { cn } from '@/lib/utils';
import { PageHeader, SectionPanel, StatCard } from '@/components/ui/PagePrimitives';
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
      <div className="space-y-5">
        <PageHeader
          meta={<span>ASIK Engineering Construction · Morning T2</span>}
          title="Morning T2 Operational Overview"
          description="Live summary of daily attendance, workforce distribution, machinery working hours, and data integrity alerts."
        />
        <AccessDeniedState requiredPermission="dashboard.overview.view" />
      </div>
    );
  }

  const maxGroupWorkers = data
    ? Math.max(1, ...data.distributionSummary.map((g) => g.workerCount))
    : 1;

  const attendanceTotal = data?.attendanceOverview.totalRecorded || 0;
  const attendancePresentPct =
    attendanceTotal > 0
      ? Math.round(((data?.attendanceOverview.presentCount ?? 0) / attendanceTotal) * 100)
      : 0;
  const attendanceLatePct =
    attendanceTotal > 0
      ? Math.round(((data?.attendanceOverview.lateCount ?? 0) / attendanceTotal) * 100)
      : 0;
  const attendanceAbsentPct =
    attendanceTotal > 0
      ? Math.max(0, 100 - attendancePresentPct - attendanceLatePct)
      : 0;

  const machineryLogged = data?.machineryOverview.loggedToday || 0;
  const machineryWorkPct =
    machineryLogged > 0
      ? Math.round(((data?.machineryOverview.workingCount ?? 0) / machineryLogged) * 100)
      : 0;
  const machineryMaintPct =
    machineryLogged > 0
      ? Math.round(
          (((data?.machineryOverview.maintenanceCount ?? 0) +
            (data?.machineryOverview.standbyCount ?? 0)) /
            machineryLogged) *
            100
        )
      : 0;
  const machineryOffPct =
    machineryLogged > 0
      ? Math.max(0, 100 - machineryWorkPct - machineryMaintPct)
      : 0;

  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeader
        meta={
          <>
            <span>ASIK Engineering Construction</span>
            <span aria-hidden="true">·</span>
            <span>Damascus International Airport T2</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-tabular text-zinc-300">{operationalDate}</span>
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
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-white/[0.09] bg-[#161920] px-3 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/[0.06] disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${dashboardQuery.isFetching ? 'animate-spin text-violet-400' : ''}`}
              />
              Refresh
            </button>
            {canRecordAttendance ? (
              <Link
                href="/attendance"
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-violet-600 px-3 text-xs font-medium text-white transition-colors hover:bg-violet-500 whitespace-nowrap"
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

          {/* Tier 1: Primary Operational KPIs */}
          <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4">
            <StatCard
              variant="hero"
              tone="emerald"
              icon={<Users className="h-3.5 w-3.5 text-emerald-400/80" />}
              label="Workers Present"
              value={data.stats.totalWorkersPresent}
              subtext={`Of ${data.stats.totalActiveWorkersInRegistry} active in registry`}
              delta={
                data.comparisons.presentDelta !== null
                  ? {
                      text: `${data.comparisons.presentDelta >= 0 ? '+' : ''}${data.comparisons.presentDelta} vs prev`,
                      positive: data.comparisons.presentDelta >= 0,
                    }
                  : null
              }
            />
            <StatCard
              variant="hero"
              tone="sky"
              icon={<Layers className="h-3.5 w-3.5 text-sky-400/80" />}
              label="Workers Distributed"
              value={data.stats.totalWorkersDistributed}
              subtext={`Across ${data.distributionSummary.length} active group(s)`}
              delta={
                data.comparisons.distributedDelta !== null
                  ? {
                      text: `${data.comparisons.distributedDelta >= 0 ? '+' : ''}${data.comparisons.distributedDelta} vs prev`,
                      positive: data.comparisons.distributedDelta >= 0,
                    }
                  : null
              }
            />
            <StatCard
              variant="hero"
              tone={data.stats.undistributedWorkers > 0 ? 'amber' : 'default'}
              icon={
                <AlertTriangle
                  className={cn(
                    'h-3.5 w-3.5',
                    data.stats.undistributedWorkers > 0
                      ? 'text-amber-400/90'
                      : 'text-zinc-500'
                  )}
                />
              }
              label="Undistributed"
              value={data.stats.undistributedWorkers}
              subtext="Present awaiting assignment"
            />
            <StatCard
              variant="hero"
              tone="violet"
              icon={<Clock className="h-3.5 w-3.5 text-violet-400/80" />}
              label="Machinery Net Hours"
              value={formatMinutesToHHMM(data.stats.totalMachineryMinutes)}
              subtext="Verified working HH:MM"
              delta={
                data.comparisons.machineryMinutesDelta !== null
                  ? {
                      text: `${data.comparisons.machineryMinutesDelta >= 0 ? '+' : ''}${Math.round(
                        data.comparisons.machineryMinutesDelta / 60
                      )}h vs prev`,
                      positive: data.comparisons.machineryMinutesDelta >= 0,
                    }
                  : null
              }
            />
          </div>

          {/* Tier 2: Secondary Fleet & Supervision Metrics */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 sm:gap-3">
            <StatCard
              variant="compact"
              icon={<UserCheck className="h-3.5 w-3.5 text-zinc-500" />}
              label="Supervisors Assigned"
              value={data.stats.totalEngineers}
              subtext="Distinct active today"
            />
            <StatCard
              variant="compact"
              icon={<Truck className="h-3.5 w-3.5 text-zinc-500" />}
              label="Active Fleet"
              value={data.stats.totalActiveMachinery}
              subtext="Registered in service"
            />
            <StatCard
              variant="compact"
              label="Machinery Working"
              value={data.stats.machineryWorking}
              subtext={`${data.machineryOverview.loggedToday} daily logs`}
            />
            <StatCard
              variant="compact"
              icon={<Wrench className="h-3.5 w-3.5 text-zinc-500" />}
              label="Not Working / Maint."
              value={data.stats.machineryNotWorking}
              subtext={`${data.machineryOverview.maintenanceCount} maint · ${data.machineryOverview.standbyCount} standby`}
            />
          </div>

          {/* Quick Operational Navigation */}
          <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
            {canViewAttendance ? (
              <Link
                href="/attendance"
                className="group flex items-center justify-between rounded-lg border border-white/[0.08] bg-[#111318] px-3 py-2.5 text-xs font-medium text-zinc-200 transition-colors hover:border-violet-500/35 hover:bg-[#161920] sm:px-3.5"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <ClipboardCheck className="h-3.5 w-3.5 shrink-0 text-violet-400" />
                  <span className="truncate">Daily Attendance</span>
                </span>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-zinc-500 transition-transform group-hover:translate-x-0.5 group-hover:text-zinc-300" />
              </Link>
            ) : null}
            {canViewDistribution ? (
              <Link
                href="/distribution"
                className="group flex items-center justify-between rounded-lg border border-white/[0.08] bg-[#111318] px-3 py-2.5 text-xs font-medium text-zinc-200 transition-colors hover:border-violet-500/35 hover:bg-[#161920] sm:px-3.5"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <UsersRound className="h-3.5 w-3.5 shrink-0 text-violet-400" />
                  <span className="truncate">Distribution</span>
                </span>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-zinc-500 transition-transform group-hover:translate-x-0.5 group-hover:text-zinc-300" />
              </Link>
            ) : null}
            {canViewMachinery ? (
              <Link
                href="/machinery"
                className="group flex items-center justify-between rounded-lg border border-white/[0.08] bg-[#111318] px-3 py-2.5 text-xs font-medium text-zinc-200 transition-colors hover:border-violet-500/35 hover:bg-[#161920] sm:px-3.5"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Truck className="h-3.5 w-3.5 shrink-0 text-violet-400" />
                  <span className="truncate">Machinery Sheet</span>
                </span>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-zinc-500 transition-transform group-hover:translate-x-0.5 group-hover:text-zinc-300" />
              </Link>
            ) : null}
            {canViewReports ? (
              <Link
                href="/reports"
                className="group flex items-center justify-between rounded-lg border border-white/[0.08] bg-[#111318] px-3 py-2.5 text-xs font-medium text-zinc-200 transition-colors hover:border-violet-500/35 hover:bg-[#161920] sm:px-3.5"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <FileSpreadsheet className="h-3.5 w-3.5 shrink-0 text-violet-400" />
                  <span className="truncate">Reporting Center</span>
                </span>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-zinc-500 transition-transform group-hover:translate-x-0.5 group-hover:text-zinc-300" />
              </Link>
            ) : null}
          </div>

          {/* 3-Column Operational Breakdown */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            {/* 1. Attendance Overview */}
            <SectionPanel
              title="Attendance Overview"
              action={
                <Link
                  href="/attendance"
                  className="text-xs font-medium text-violet-300 hover:text-violet-200"
                >
                  Manage
                </Link>
              }
            >
              {data.attendanceOverview.totalRecorded === 0 ? (
                <div className="py-6 text-center text-xs text-zinc-500">
                  No attendance recorded for {operationalDate} yet.
                </div>
              ) : (
                <div className="space-y-3">
                  {/* Stacked Proportion Bar */}
                  <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                    {attendancePresentPct > 0 ? (
                      <div
                        style={{ width: `${attendancePresentPct}%` }}
                        className="bg-emerald-500"
                      />
                    ) : null}
                    {attendanceLatePct > 0 ? (
                      <div
                        style={{ width: `${attendanceLatePct}%` }}
                        className="bg-amber-400"
                      />
                    ) : null}
                    {attendanceAbsentPct > 0 ? (
                      <div
                        style={{ width: `${attendanceAbsentPct}%` }}
                        className="bg-rose-500"
                      />
                    ) : null}
                  </div>

                  <div className="space-y-2 text-[13px]">
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-zinc-300">
                        <span className="h-2 w-2 rounded-full bg-emerald-400" />
                        Present
                      </span>
                      <span className="font-mono-tabular font-semibold text-emerald-400">
                        {data.attendanceOverview.presentCount}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-zinc-300">
                        <span className="h-2 w-2 rounded-full bg-amber-400" />
                        Late
                      </span>
                      <span className="font-mono-tabular font-semibold text-amber-400">
                        {data.attendanceOverview.lateCount}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-zinc-300">
                        <span className="h-2 w-2 rounded-full bg-rose-400" />
                        Absent
                      </span>
                      <span className="font-mono-tabular font-semibold text-rose-400">
                        {data.attendanceOverview.absentCount}
                      </span>
                    </div>
                  </div>

                  <div className="font-mono-tabular border-t border-white/[0.07] pt-2.5 text-[11px] text-zinc-500">
                    Sources: Manual ({data.attendanceOverview.bySource.manual}) · WhatsApp (
                    {data.attendanceOverview.bySource.whatsapp}) · Excel (
                    {data.attendanceOverview.bySource.excel})
                  </div>
                </div>
              )}
            </SectionPanel>

            {/* 2. Workforce Distribution Summary */}
            <SectionPanel
              title="Distribution Summary"
              action={
                <Link
                  href="/distribution"
                  className="text-xs font-medium text-violet-300 hover:text-violet-200"
                >
                  Open Board
                </Link>
              }
            >
              {data.distributionSummary.length === 0 ? (
                <div className="py-6 text-center text-xs text-zinc-500">
                  No distribution groups created for {operationalDate}.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {data.distributionSummary.slice(0, 6).map((g) => {
                    const pct = Math.max(8, Math.round((g.workerCount / maxGroupWorkers) * 100));
                    return (
                      <div key={g.groupId} className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <div className="min-w-0 flex-1">
                            <span
                              dir="auto"
                              className="block truncate font-medium text-zinc-100"
                            >
                              {g.responsiblePerson}
                            </span>
                            {g.groupName && g.groupName !== g.responsiblePerson ? (
                              <span
                                dir="auto"
                                className="block truncate text-[11px] text-zinc-500"
                              >
                                {g.groupName}
                              </span>
                            ) : null}
                          </div>
                          <span className="font-mono-tabular shrink-0 font-semibold text-zinc-200">
                            {g.workerCount}
                          </span>
                        </div>
                        <div className="h-1 w-full overflow-hidden rounded-full bg-white/[0.06]">
                          <div
                            style={{ width: `${pct}%` }}
                            className="h-full rounded-full bg-sky-500/70"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </SectionPanel>

            {/* 3. Machinery Overview */}
            <SectionPanel
              title="Machinery Overview"
              action={
                <Link
                  href="/machinery"
                  className="text-xs font-medium text-violet-300 hover:text-violet-200"
                >
                  Open Sheet
                </Link>
              }
            >
              {data.machineryOverview.loggedToday === 0 ? (
                <div className="py-6 text-center text-xs text-zinc-500">
                  No daily machinery records entered for {operationalDate}.
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                    {machineryWorkPct > 0 ? (
                      <div
                        style={{ width: `${machineryWorkPct}%` }}
                        className="bg-emerald-500"
                      />
                    ) : null}
                    {machineryMaintPct > 0 ? (
                      <div
                        style={{ width: `${machineryMaintPct}%` }}
                        className="bg-amber-400"
                      />
                    ) : null}
                    {machineryOffPct > 0 ? (
                      <div
                        style={{ width: `${machineryOffPct}%` }}
                        className="bg-rose-500"
                      />
                    ) : null}
                  </div>

                  <div className="space-y-2 text-[13px]">
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-zinc-300">
                        <span className="h-2 w-2 rounded-full bg-emerald-400" />
                        Working
                      </span>
                      <span className="font-mono-tabular font-semibold text-emerald-400">
                        {data.machineryOverview.workingCount}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-zinc-300">
                        <span className="h-2 w-2 rounded-full bg-rose-400" />
                        Not Working
                      </span>
                      <span className="font-mono-tabular font-semibold text-rose-400">
                        {data.machineryOverview.notWorkingCount}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-zinc-300">
                        <span className="h-2 w-2 rounded-full bg-amber-400" />
                        Maintenance / Standby
                      </span>
                      <span className="font-mono-tabular font-semibold text-amber-400">
                        {data.machineryOverview.maintenanceCount +
                          data.machineryOverview.standbyCount}
                      </span>
                    </div>
                  </div>

                  {data.machineryOverview.incompleteWorkingCount > 0 ? (
                    <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-2 text-[11px] leading-relaxed text-amber-300">
                      {data.machineryOverview.incompleteWorkingCount} working record(s) missing entry/exit or break completion.
                    </div>
                  ) : null}
                </div>
              )}
            </SectionPanel>
          </div>

          {/* Alerts + Recent Activity & Reports */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <SectionPanel
              title={`Data Validation Alerts (${data.validationIssues.length})`}
            >
              {data.validationIssues.length === 0 ? (
                <div className="py-7 text-center text-xs text-zinc-500">
                  No data integrity issues detected for {operationalDate}.
                </div>
              ) : (
                <div className="divide-y divide-white/[0.06]">
                  {data.validationIssues.slice(0, 6).map((issue) => (
                    <div
                      key={issue.id}
                      className={cn(
                        'py-2.5 pl-3 border-l-2 first:pt-1 last:pb-1',
                        issue.severity === 'error'
                          ? 'border-l-rose-500/80'
                          : issue.severity === 'warning'
                            ? 'border-l-amber-500/80'
                            : 'border-l-violet-500/70'
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span dir="auto" className="text-[13px] font-medium text-zinc-100">
                          {issue.title}
                        </span>
                        <StatusBadge status={issue.severity} />
                      </div>
                      <p dir="auto" className="mt-1 text-xs leading-relaxed text-zinc-400">
                        {issue.description}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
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
            </SectionPanel>

            <div className="space-y-4">
              {canViewAudit ? (
                <SectionPanel
                  title="Recent Activity"
                  action={
                    <Link
                      href="/activity-log"
                      className="text-xs font-medium text-violet-300 hover:text-violet-200"
                    >
                      View Audit Log
                    </Link>
                  }
                >
                  {data.recentActivity.length === 0 ? (
                    <div className="py-5 text-center text-xs text-zinc-500">
                      No activity recorded yet.
                    </div>
                  ) : (
                    <div className="divide-y divide-white/[0.06]">
                      {data.recentActivity.slice(0, 5).map((log) => (
                        <div
                          key={log._id}
                          className="flex items-center justify-between gap-2 py-2 text-xs first:pt-0.5 last:pb-0.5"
                        >
                          <div className="min-w-0 flex-1 truncate">
                            <span className="font-mono-tabular font-medium text-violet-300">
                              {log.actionType}
                            </span>
                            <span className="text-zinc-500">
                              {' '}
                              · {log.entityType} by{' '}
                              <span className="text-zinc-300">{log.userName}</span>
                            </span>
                          </div>
                          <span className="font-mono-tabular shrink-0 text-[11px] text-zinc-500">
                            {new Date(log.timestamp).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </SectionPanel>
              ) : null}

              {canViewReports ? (
                <SectionPanel
                  title="Recent Reports"
                  action={
                    <Link
                      href="/reports"
                      className="text-xs font-medium text-violet-300 hover:text-violet-200"
                    >
                      Reporting Center
                    </Link>
                  }
                >
                  {data.recentReports.length === 0 ? (
                    <EmptyState
                      title="No reports generated yet"
                      description="Export daily attendance, distribution, or machinery timesheets from the Reporting Center."
                    />
                  ) : (
                    <div className="divide-y divide-white/[0.06]">
                      {data.recentReports.map((rep) => (
                        <div
                          key={rep._id}
                          className="flex items-center justify-between gap-3 py-2 text-xs first:pt-0.5 last:pb-0.5"
                        >
                          <div className="min-w-0 flex-1">
                            <div
                              dir="auto"
                              className="truncate font-medium text-zinc-100"
                            >
                              {rep.title}
                            </div>
                            <div className="font-mono-tabular mt-0.5 text-[11px] text-zinc-500">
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
                              className="inline-flex h-7 items-center gap-1 rounded border border-white/[0.08] bg-[#161920] px-2.5 text-[11px] font-medium text-zinc-200 hover:bg-white/[0.06] disabled:opacity-50 whitespace-nowrap"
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
                </SectionPanel>
              ) : null}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
