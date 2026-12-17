'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  FileCheck2,
  Loader2,
  RotateCw,
  Truck,
  UsersRound,
  X,
} from 'lucide-react';
import { apiFetch, classifyErrorPresentation, throwApiError } from '@/lib/client-api';
import { CACHE_POLICY } from '@/lib/cache-policy';
import { useAppStore } from '@/stores/app-store';
import { cn } from '@/lib/utils';
import type { CalendarDayDetailsDTO } from '@/types/domain';
import {
  CALENDAR_COPY,
  formatCalendarFullDate,
  formatMinutesToHHMM,
  type CalendarLocale,
} from './calendar-i18n';

type DrawerTab = 'overview' | 'attendance' | 'distribution' | 'machinery' | 'timesheets';

interface CalendarDayDrawerProps {
  date: string;
  locale: CalendarLocale;
  todayStr: string;
  onClose: () => void;
  onOpenFullDayView?: (date: string) => void;
}

export function CalendarDayDrawer({
  date,
  locale,
  todayStr,
  onClose,
  onOpenFullDayView,
}: CalendarDayDrawerProps) {
  const router = useRouter();
  const setOperationalDate = useAppStore((s) => s.setOperationalDate);
  const [activeTab, setActiveTab] = useState<DrawerTab>('overview');
  const copy = CALENDAR_COPY[locale];

  const dayQuery = useQuery({
    queryKey: ['calendar-day', date],
    staleTime: CACHE_POLICY.operationalCalendar.staleTime,
    gcTime: CACHE_POLICY.operationalCalendar.gcTime,
    queryFn: async () => {
      const res = await apiFetch<CalendarDayDetailsDTO>(
        `/api/calendar/day?date=${encodeURIComponent(date)}`
      );
      if (!res.ok || !res.data) {
        throwApiError(res, 'Could not load operational day details.');
      }
      return res.data;
    },
  });

  const navigateWithDateSync = (href: string) => {
    setOperationalDate(date);
    router.push(href);
  };

  const errInfo = dayQuery.isError
    ? classifyErrorPresentation(
        dayQuery.error,
        'Unable to load day details',
        'Please retry fetching records for this operational date.'
      )
    : null;

  const details = dayQuery.data;

  return (
    <aside
      dir={copy.dir}
      className={cn(
        'flex h-full flex-col border-white/[0.08] bg-[#111318] lg:rounded-lg lg:border',
        locale === 'ar' && 'font-arabic'
      )}
    >
      {/* Drawer Header */}
      <div className="flex items-start justify-between gap-2.5 border-b border-white/[0.08] px-3.5 py-3 sm:px-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <CalendarDays className="h-3.5 w-3.5 shrink-0 text-violet-400" />
            <span className="font-mono-tabular text-xs font-semibold text-violet-300">
              {date}
            </span>
            {date === todayStr ? (
              <span className="text-[11px] font-semibold text-emerald-400">
                · {copy.today}
              </span>
            ) : null}
          </div>
          <h2 className="font-display mt-1 truncate text-sm font-semibold text-zinc-100">
            {formatCalendarFullDate(date, locale)}
          </h2>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            disabled={dayQuery.isFetching}
            onClick={() => void dayQuery.refetch()}
            title={copy.refresh}
            className="flex h-8 w-8 items-center justify-center rounded-md border border-white/[0.08] bg-[#161920] text-zinc-400 hover:text-zinc-100 disabled:opacity-50"
          >
            <RotateCw
              className={cn('h-3.5 w-3.5', dayQuery.isFetching && 'animate-spin text-violet-400')}
            />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label={copy.close}
            className="flex h-8 w-8 items-center justify-center rounded-md border border-white/[0.08] bg-[#161920] text-zinc-400 hover:text-zinc-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Section Tabs */}
      <div className="flex items-center gap-1 overflow-x-auto border-b border-white/[0.08] bg-[#0c0e12] px-3 py-2">
        {(
          ['overview', 'attendance', 'distribution', 'machinery', 'timesheets'] as DrawerTab[]
        ).map((tab) => {
          const active = activeTab === tab;
          return (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveTab(tab)}
              className={cn(
                'rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors',
                active
                  ? 'border border-violet-500/35 bg-violet-500/20 text-violet-200'
                  : 'border border-transparent text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-200'
              )}
            >
              {copy.tabs[tab]}
            </button>
          );
        })}
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-4">
        {dayQuery.isLoading ? (
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-xs text-zinc-400">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-400" />
              <span>{copy.loadingDay}</span>
            </div>
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="h-20 animate-pulse rounded-md border border-white/[0.05] bg-[#161920]"
              />
            ))}
          </div>
        ) : errInfo ? (
          <div className="rounded-md border border-rose-500/30 bg-rose-500/10 p-4 text-xs">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <div className="flex-1">
                <div className="font-semibold text-rose-200">{errInfo.title}</div>
                <p className="mt-0.5 text-rose-300/90">{errInfo.message}</p>
                <button
                  type="button"
                  onClick={() => void dayQuery.refetch()}
                  className="mt-3 inline-flex items-center gap-1.5 rounded border border-rose-400/35 bg-rose-500/15 px-3 py-1 font-medium text-rose-200 hover:bg-rose-500/25"
                >
                  <RotateCw className="h-3 w-3" />
                  {copy.retry}
                </button>
              </div>
            </div>
          </div>
        ) : details ? (
          <>
            {activeTab === 'overview' ? (
              <div className="space-y-4">
                {/* Summary KPIs */}
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="rounded-md border border-white/[0.08] bg-[#161920] p-3">
                    <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                      <ClipboardCheck className="h-3.5 w-3.5 text-emerald-400" />
                      <span>{copy.tabs.attendance}</span>
                    </div>
                    {!details.permissions.attendance ? (
                      <div className="mt-1.5 text-xs text-zinc-500">
                        {copy.missingModulePermission}
                      </div>
                    ) : !details.summary.attendance ? (
                      <div className="mt-1.5 text-xs font-medium text-zinc-400">
                        {copy.noRecord}
                      </div>
                    ) : (
                      <div className="mt-1.5">
                        <div className="font-mono-tabular text-base font-semibold text-zinc-100">
                          {details.summary.attendance.present +
                            details.summary.attendance.late}{' '}
                          <span className="text-xs font-normal text-zinc-400">
                            / {details.summary.attendance.totalRecorded}
                          </span>
                        </div>
                        <div className="font-mono-tabular mt-0.5 text-[11px] text-zinc-400">
                          {copy.absent}: {details.summary.attendance.absent} ·{' '}
                          {copy.late}: {details.summary.attendance.late}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="rounded-md border border-white/[0.08] bg-[#161920] p-3">
                    <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                      <UsersRound className="h-3.5 w-3.5 text-sky-400" />
                      <span>{copy.tabs.distribution}</span>
                    </div>
                    {!details.permissions.distribution ? (
                      <div className="mt-1.5 text-xs text-zinc-500">
                        {copy.missingModulePermission}
                      </div>
                    ) : !details.summary.distribution ? (
                      <div className="mt-1.5 text-xs font-medium text-zinc-400">
                        {copy.noRecord}
                      </div>
                    ) : (
                      <div className="mt-1.5">
                        <div className="font-mono-tabular text-base font-semibold text-zinc-100">
                          {details.summary.distribution.assignedCount}{' '}
                          <span className="text-xs font-normal text-zinc-400">
                            ({details.summary.distribution.groupCount} {copy.groups})
                          </span>
                        </div>
                        <div
                          className={cn(
                            'font-mono-tabular mt-0.5 text-[11px]',
                            (details.summary.distribution.undistributedCount ?? 0) > 0
                              ? 'text-amber-300'
                              : 'text-zinc-400'
                          )}
                        >
                          {copy.undistributed}:{' '}
                          {details.summary.distribution.undistributedCount ?? '—'}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="rounded-md border border-white/[0.08] bg-[#161920] p-3">
                    <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                      <Truck className="h-3.5 w-3.5 text-violet-400" />
                      <span>{copy.tabs.machinery}</span>
                    </div>
                    {!details.permissions.machinery ? (
                      <div className="mt-1.5 text-xs text-zinc-500">
                        {copy.missingModulePermission}
                      </div>
                    ) : !details.summary.machinery ? (
                      <div className="mt-1.5 text-xs font-medium text-zinc-400">
                        {copy.noRecord}
                      </div>
                    ) : (
                      <div className="mt-1.5">
                        <div className="font-mono-tabular text-base font-semibold text-zinc-100">
                          {details.summary.machinery.workingCount}{' '}
                          <span className="text-xs font-normal text-zinc-400">
                            · {formatMinutesToHHMM(details.summary.machinery.totalWorkingMinutes)}
                          </span>
                        </div>
                        <div
                          className={cn(
                            'font-mono-tabular mt-0.5 text-[11px]',
                            details.summary.machinery.incompleteCount > 0
                              ? 'text-rose-300'
                              : 'text-zinc-400'
                          )}
                        >
                          {copy.incomplete}: {details.summary.machinery.incompleteCount}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="rounded-md border border-white/[0.08] bg-[#161920] p-3">
                    <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                      <FileCheck2 className="h-3.5 w-3.5 text-amber-400" />
                      <span>{copy.tabs.timesheets}</span>
                    </div>
                    {!details.permissions.timesheets ? (
                      <div className="mt-1.5 text-xs text-zinc-500">
                        {copy.missingModulePermission}
                      </div>
                    ) : !details.summary.review ? (
                      <div className="mt-1.5 text-xs font-medium text-zinc-400">
                        {copy.noRecord}
                      </div>
                    ) : (
                      <div className="mt-1.5">
                        <div className="font-mono-tabular text-base font-semibold text-zinc-100">
                          {details.summary.review.timesheetCount}
                        </div>
                        <div
                          className={cn(
                            'font-mono-tabular mt-0.5 text-[11px]',
                            details.summary.review.needsReviewCount > 0
                              ? 'text-amber-300'
                              : 'text-emerald-400'
                          )}
                        >
                          {copy.needsReview}: {details.summary.review.needsReviewCount}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Exceptions */}
                <div className="rounded-md border border-white/[0.08] bg-[#161920] p-3">
                  <div className="mb-2 flex items-center justify-between text-xs font-semibold text-zinc-200">
                    <span>{copy.sections.exceptions}</span>
                    <span className="font-mono-tabular text-zinc-400">
                      {details.exceptions.length}
                    </span>
                  </div>
                  {details.exceptions.length === 0 ? (
                    <div className="flex items-center gap-2 text-xs text-emerald-400">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      <span>{copy.noExceptions}</span>
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {details.exceptions.map((ex) => (
                        <button
                          key={ex.id}
                          type="button"
                          onClick={() => navigateWithDateSync(ex.href)}
                          className={cn(
                            'flex w-full items-start justify-between gap-2 rounded border p-2 text-start text-xs transition-colors',
                            ex.severity === 'error'
                              ? 'border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/15'
                              : 'border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/15'
                          )}
                        >
                          <div className="min-w-0 flex-1">
                            <div
                              className={cn(
                                'font-semibold',
                                ex.severity === 'error' ? 'text-rose-200' : 'text-amber-200'
                              )}
                            >
                              {ex.title}
                            </div>
                            <div className="mt-0.5 text-[11px] text-zinc-300/80">
                              {ex.description}
                            </div>
                          </div>
                          <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-zinc-400" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Quick Module Jumps */}
                <div className="space-y-1.5">
                  {details.permissions.attendance ? (
                    <button
                      type="button"
                      onClick={() =>
                        navigateWithDateSync(`/attendance?date=${encodeURIComponent(date)}`)
                      }
                      className="flex w-full items-center justify-between rounded-md border border-white/[0.08] bg-[#161920] px-3 py-2 text-xs font-medium text-zinc-200 hover:border-white/[0.16] hover:bg-white/[0.05]"
                    >
                      <span>{copy.openAttendance}</span>
                      <ArrowUpRight className="h-3.5 w-3.5 text-zinc-400" />
                    </button>
                  ) : null}
                  {details.permissions.distribution ? (
                    <button
                      type="button"
                      onClick={() =>
                        navigateWithDateSync(`/distribution?date=${encodeURIComponent(date)}`)
                      }
                      className="flex w-full items-center justify-between rounded-md border border-white/[0.08] bg-[#161920] px-3 py-2 text-xs font-medium text-zinc-200 hover:border-white/[0.16] hover:bg-white/[0.05]"
                    >
                      <span>{copy.openDistribution}</span>
                      <ArrowUpRight className="h-3.5 w-3.5 text-zinc-400" />
                    </button>
                  ) : null}
                  {details.permissions.machinery ? (
                    <button
                      type="button"
                      onClick={() =>
                        navigateWithDateSync(
                          `/machinery?tab=daily&date=${encodeURIComponent(date)}`
                        )
                      }
                      className="flex w-full items-center justify-between rounded-md border border-white/[0.08] bg-[#161920] px-3 py-2 text-xs font-medium text-zinc-200 hover:border-white/[0.16] hover:bg-white/[0.05]"
                    >
                      <span>{copy.openMachinery}</span>
                      <ArrowUpRight className="h-3.5 w-3.5 text-zinc-400" />
                    </button>
                  ) : null}
                  {onOpenFullDayView ? (
                    <button
                      type="button"
                      onClick={() => onOpenFullDayView(date)}
                      className="flex w-full items-center justify-center gap-1.5 rounded-md border border-violet-500/35 bg-violet-500/15 px-3 py-2 text-xs font-medium text-violet-200 hover:bg-violet-500/25"
                    >
                      <span>{copy.inspectDay}</span>
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}

            {activeTab === 'attendance' ? (
              <div className="space-y-2">
                {!details.permissions.attendance ? (
                  <p className="text-xs text-zinc-500">{copy.missingModulePermission}</p>
                ) : details.attendanceRecords.length === 0 ? (
                  <div className="rounded-md border border-white/[0.07] bg-[#161920] p-6 text-center text-xs text-zinc-400">
                    {copy.noActivity}
                  </div>
                ) : (
                  details.attendanceRecords.map((rec) => (
                    <button
                      key={rec._id}
                      type="button"
                      onClick={() => navigateWithDateSync(rec.href)}
                      className="flex w-full items-center justify-between gap-2 rounded-md border border-white/[0.08] bg-[#161920] px-3 py-2 text-start hover:border-white/[0.16]"
                    >
                      <div className="min-w-0">
                        <div dir="auto" className="truncate text-xs font-semibold text-zinc-100">
                          {rec.arabicName}
                        </div>
                        <div className="font-mono-tabular mt-0.5 text-[11px] text-zinc-400">
                          {rec.workerCode} · {rec.status.toUpperCase()}
                          {rec.arrivalTime ? ` · ${rec.arrivalTime}` : ''} · {rec.source}
                        </div>
                      </div>
                      <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                    </button>
                  ))
                )}
              </div>
            ) : null}

            {activeTab === 'distribution' ? (
              <div className="space-y-3">
                {!details.permissions.distribution ? (
                  <p className="text-xs text-zinc-500">{copy.missingModulePermission}</p>
                ) : details.distributionGroups.length === 0 &&
                  details.undistributedWorkers.length === 0 ? (
                  <div className="rounded-md border border-white/[0.07] bg-[#161920] p-6 text-center text-xs text-zinc-400">
                    {copy.noActivity}
                  </div>
                ) : (
                  <>
                    {details.undistributedWorkers.length > 0 ? (
                      <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3">
                        <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-amber-200">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          <span>
                            {copy.undistributed}: {details.undistributedWorkers.length}
                          </span>
                        </div>
                        <div className="space-y-1">
                          {details.undistributedWorkers.map((u) => (
                            <button
                              key={u.workerId}
                              type="button"
                              onClick={() => navigateWithDateSync(u.href)}
                              className="flex w-full items-center justify-between rounded bg-black/25 px-2.5 py-1.5 text-start text-xs text-amber-100 hover:bg-black/40"
                            >
                              <span dir="auto" className="truncate">
                                {u.arabicName} ({u.workerCode})
                              </span>
                              <ArrowUpRight className="h-3 w-3 shrink-0" />
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : null}

                    {details.distributionGroups.map((g) => (
                      <button
                        key={g._id}
                        type="button"
                        onClick={() => navigateWithDateSync(g.href)}
                        className="flex w-full items-center justify-between gap-2 rounded-md border border-white/[0.08] bg-[#161920] px-3 py-2.5 text-start hover:border-white/[0.16]"
                      >
                        <div className="min-w-0">
                          <div dir="auto" className="truncate text-xs font-semibold text-zinc-100">
                            {g.name}
                          </div>
                          <div dir="auto" className="mt-0.5 text-[11px] text-zinc-400">
                            {g.responsiblePerson} ·{' '}
                            <span className="font-mono-tabular text-zinc-300">
                              {g.assignedCount}
                            </span>{' '}
                            {copy.assigned}
                          </div>
                        </div>
                        <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                      </button>
                    ))}
                  </>
                )}
              </div>
            ) : null}

            {activeTab === 'machinery' ? (
              <div className="space-y-2">
                {!details.permissions.machinery ? (
                  <p className="text-xs text-zinc-500">{copy.missingModulePermission}</p>
                ) : details.machineryRecords.length === 0 ? (
                  <div className="rounded-md border border-white/[0.07] bg-[#161920] p-6 text-center text-xs text-zinc-400">
                    {copy.noActivity}
                  </div>
                ) : (
                  details.machineryRecords.map((m) => (
                    <div
                      key={m._id}
                      className={cn(
                        'rounded-md border p-3',
                        m.dailyStatus === 'working' && !m.isComplete
                          ? 'border-rose-500/30 bg-rose-500/[0.06]'
                          : 'border-white/[0.08] bg-[#161920]'
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div dir="auto" className="truncate text-xs font-semibold text-zinc-100">
                            {m.machineryName}
                          </div>
                          <div className="mt-0.5 text-[11px] text-zinc-400">
                            {m.owningCompany} · {m.dailyStatus.replace('_', ' ')}
                            {m.dailyStatus === 'working' && m.isComplete
                              ? ` · ${formatMinutesToHHMM(m.netWorkingMinutes)}`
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
                          onClick={() => navigateWithDateSync(m.href)}
                          className="shrink-0 rounded border border-white/[0.08] bg-[#0c0e12] p-1 text-zinc-400 hover:text-zinc-100"
                          title={copy.openMachinery}
                        >
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            ) : null}

            {activeTab === 'timesheets' ? (
              <div className="space-y-2">
                {!details.permissions.timesheets ? (
                  <p className="text-xs text-zinc-500">{copy.missingModulePermission}</p>
                ) : details.timesheets.length === 0 ? (
                  <div className="rounded-md border border-white/[0.07] bg-[#161920] p-6 text-center text-xs text-zinc-400">
                    {copy.noActivity}
                  </div>
                ) : (
                  details.timesheets.map((t) => (
                    <button
                      key={t._id}
                      type="button"
                      onClick={() => navigateWithDateSync(t.href)}
                      className="flex w-full items-center justify-between gap-2 rounded-md border border-white/[0.08] bg-[#161920] px-3 py-2.5 text-start hover:border-white/[0.16]"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono-tabular text-xs font-semibold text-violet-300">
                            {t.timesheetCode}
                          </span>
                          <span className="text-[11px] capitalize text-zinc-400">
                            · {t.status}
                          </span>
                        </div>
                        <div dir="auto" className="mt-0.5 truncate text-xs text-zinc-200">
                          {t.machineryName}
                        </div>
                        <div className="font-mono-tabular mt-0.5 text-[11px] text-zinc-500">
                          {t.weekStartDate} – {t.weekEndDate}
                          {t.incompleteDaysCount > 0
                            ? ` · ${t.incompleteDaysCount} ${copy.incomplete}`
                            : ''}
                        </div>
                      </div>
                      <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                    </button>
                  ))
                )}
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    </aside>
  );
}
