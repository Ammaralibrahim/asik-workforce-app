'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Edit3,
  ExternalLink,
  Loader2,
  MapPin,
  PauseCircle,
  User,
  Wrench,
  XCircle,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  formatMinutesToDecimalHours,
  formatMinutesToHHMM,
  parseTimeToMinutes,
} from '@/lib/machinery-calc';
import { StatusBadge } from '@/components/ui/StatusBadge';
import type {
  EvaluatedHistoryRecord,
  TimelineDateEvent,
  TimelineYearGroup,
} from '@/lib/reports/machinery-history-service';
import type { MachineryDailyRecordDTO } from '@/types/domain';
import { useAppStore } from '@/stores/app-store';

interface MachineryTimelineProps {
  yearGroups: TimelineYearGroup[];
  pagination: {
    shownEvents: number;
    totalEvents: number;
    hasMore: boolean;
  };
  loadingMore: boolean;
  highlightedDate?: string | null;
  onLoadMore: () => void;
  onEditRecord?: (record: MachineryDailyRecordDTO) => void;
}

function getMarkerAppearance(status: TimelineDateEvent['primaryStatus']) {
  if (status === 'complete') {
    return {
      icon: CheckCircle2,
      ring: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-400',
    };
  }
  if (status === 'incomplete' || status === 'mixed') {
    return {
      icon: AlertTriangle,
      ring: 'border-amber-500/40 bg-amber-500/15 text-amber-400',
    };
  }
  if (status === 'invalid') {
    return {
      icon: XCircle,
      ring: 'border-rose-500/40 bg-rose-500/15 text-rose-400',
    };
  }
  return {
    icon: PauseCircle,
    ring: 'border-white/[0.15] bg-[#161920] text-zinc-400',
  };
}

function WorkingPeriodBar({ entry }: { entry: EvaluatedHistoryRecord }) {
  const { record, entryTime, break1Time, break2Time, exitTime, isComplete } = entry;

  if (record.dailyStatus !== 'working') {
    const label =
      record.dailyStatus === 'maintenance'
        ? 'Under Maintenance — 00:00 operational hours'
        : record.dailyStatus === 'standby'
          ? 'Standby — 00:00 operational hours'
          : 'Not Working — 00:00 operational hours';
    return (
      <div className="rounded-md border border-white/[0.06] bg-[#0c0e12] px-3 py-2 text-xs text-zinc-400 flex items-center gap-2">
        {record.dailyStatus === 'maintenance' ? (
          <Wrench className="h-3.5 w-3.5 text-amber-400" />
        ) : (
          <PauseCircle className="h-3.5 w-3.5 text-zinc-400" />
        )}
        <span>{label}</span>
      </div>
    );
  }

  const eMin = entryTime ? parseTimeToMinutes(entryTime) : null;
  const xMinRaw = exitTime ? parseTimeToMinutes(exitTime) : null;
  const b1MinRaw = break1Time ? parseTimeToMinutes(break1Time) : null;
  const b2MinRaw = break2Time ? parseTimeToMinutes(break2Time) : null;

  // Normalize overnight offsets cleanly when allowOvernight is set
  const xMin =
    eMin !== null && xMinRaw !== null && xMinRaw < eMin && record.allowOvernight
      ? xMinRaw + 1440
      : xMinRaw;
  const b1Min =
    eMin !== null && b1MinRaw !== null && b1MinRaw < eMin && record.allowOvernight
      ? b1MinRaw + 1440
      : b1MinRaw;
  const b2Min =
    b1Min !== null && b2MinRaw !== null && b2MinRaw < b1Min && record.allowOvernight
      ? b2MinRaw + 1440
      : b2MinRaw;

  const hasBothBounds = eMin !== null && xMin !== null && xMin > eMin;
  const hasExplicitBreak =
    hasBothBounds &&
    b1Min !== null &&
    b2Min !== null &&
    b1Min >= eMin! &&
    b2Min >= b1Min &&
    b2Min <= xMin!;

  if (!hasBothBounds) {
    return (
      <div className="rounded-md border border-amber-500/25 bg-amber-500/[0.06] p-3">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="font-mono-tabular text-zinc-200">
            {entryTime || 'Missing Entry'} ━━━ {exitTime || 'Missing Exit'}
          </span>
          <span className="text-amber-300 font-medium">
            {entry.validationNote || 'Incomplete working bounds'}
          </span>
        </div>
        <div className="mt-2 h-2 w-full rounded-full border border-dashed border-amber-500/40 bg-amber-500/10" />
      </div>
    );
  }

  const totalSpan = xMin! - eMin!;
  const pct = (m: number) => Math.min(100, Math.max(0, ((m - eMin!) / totalSpan) * 100));

  const b1Pct = hasExplicitBreak ? pct(b1Min!) : 0;
  const b2Pct = hasExplicitBreak ? pct(b2Min!) : 0;

  return (
    <div className="rounded-md border border-white/[0.07] bg-[#0c0e12] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-tabular">
        <div className="flex flex-wrap items-center gap-2 text-zinc-200">
          <span>
            Entry <strong className="text-zinc-100">{entryTime}</strong>
          </span>
          {hasExplicitBreak ? (
            <>
              <span className="text-zinc-600">·</span>
              <span className="text-amber-300">
                Break {break1Time}–{break2Time} ({entry.breakMinutes}m)
              </span>
            </>
          ) : break1Time || break2Time ? (
            <>
              <span className="text-zinc-600">·</span>
              <span className="text-amber-300">
                Incomplete break ({break1Time || '?'}–{break2Time || '?'})
              </span>
            </>
          ) : null}
          <span className="text-zinc-600">·</span>
          <span>
            Exit <strong className="text-zinc-100">{exitTime}</strong>
          </span>
        </div>

        <span className="text-zinc-300 font-semibold">
          {isComplete && entry.netWorkingMinutes !== null
            ? `${formatMinutesToHHMM(entry.netWorkingMinutes)} net`
            : 'Incomplete'}
        </span>
      </div>

      {/* Horizontal Segment Timeline Track */}
      <div className="relative mt-2.5 flex h-2.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
        {hasExplicitBreak ? (
          <>
            <div
              style={{ width: `${b1Pct}%` }}
              className="h-full bg-emerald-500/80"
              title={`Work 1: ${entryTime} – ${break1Time}`}
            />
            <div
              style={{ width: `${Math.max(2, b2Pct - b1Pct)}%` }}
              className="h-full bg-amber-400/50 border-x border-amber-300/60"
              title={`Break: ${break1Time} – ${break2Time}`}
            />
            <div
              style={{ width: `${Math.max(0, 100 - b2Pct)}%` }}
              className="h-full bg-emerald-500/80"
              title={`Work 2: ${break2Time} – ${exitTime}`}
            />
          </>
        ) : (
          <div
            className={cn(
              'h-full w-full',
              isComplete ? 'bg-emerald-500/80' : 'bg-amber-500/50'
            )}
          />
        )}
      </div>
    </div>
  );
}

export function MachineryTimeline({
  yearGroups,
  pagination,
  loadingMore,
  highlightedDate,
  onLoadMore,
  onEditRecord,
}: MachineryTimelineProps) {
  const setOperationalDate = useAppStore((s) => s.setOperationalDate);
  const [expandedDates, setExpandedDates] = useState<Record<string, boolean>>({});

  const toggleDate = (dateStr: string) => {
    setExpandedDates((prev) => ({
      ...prev,
      [dateStr]: !prev[dateStr],
    }));
  };

  return (
    <div id="timeline-top" className="space-y-6">
      {yearGroups.map((yGroup) => (
        <section key={yGroup.year} className="space-y-4">
          {/* Year Milestone Header */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] pb-2">
            <h3 className="font-display text-base font-semibold text-zinc-100 font-mono-tabular">
              {yGroup.year}
            </h3>
            <div className="flex items-center gap-3 text-xs text-zinc-400 font-mono-tabular">
              <span>{yGroup.workingDays} working day(s)</span>
              <span aria-hidden="true">·</span>
              <span className="font-medium text-zinc-200">
                {formatMinutesToHHMM(yGroup.totalWorkingMinutes)} hrs
              </span>
              {yGroup.incompleteDays > 0 ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-amber-400">
                    {yGroup.incompleteDays} incomplete
                  </span>
                </>
              ) : null}
            </div>
          </div>

          {yGroup.months.map((mGroup) => (
            <div key={mGroup.monthKey} className="space-y-2.5">
              {/* Month Subheader */}
              <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                <div className="flex items-center gap-2 text-xs font-semibold text-violet-300">
                  <Calendar className="h-3.5 w-3.5" />
                  <span>{mGroup.monthLabel}</span>
                </div>
                <div className="text-xs text-zinc-400 font-mono-tabular">
                  {mGroup.workingDays} work day(s) ·{' '}
                  <span className="text-zinc-200">
                    {formatMinutesToHHMM(mGroup.totalWorkingMinutes)}
                  </span>{' '}
                  ({formatMinutesToDecimalHours(mGroup.totalWorkingMinutes)}h)
                </div>
              </div>

              {/* Vertical Timeline Rail */}
              <div className="relative ml-2 border-l border-white/[0.1] pl-4 space-y-2.5 sm:ml-3 sm:pl-5 sm:space-y-3">
                {mGroup.events.map((ev) => {
                  const isExpanded =
                    Boolean(expandedDates[ev.operationalDate]) ||
                    highlightedDate === ev.operationalDate;
                  const marker = getMarkerAppearance(ev.primaryStatus);
                  const MarkerIcon = marker.icon;
                  const primary = ev.entries[0];

                  const compactSpan = (() => {
                    if (!primary) return 'No record bounds';
                    if (primary.record.dailyStatus !== 'working') {
                      const st = primary.record.dailyStatus;
                      return st === 'maintenance'
                        ? 'Confirmed Maintenance (00:00)'
                        : st === 'standby'
                          ? 'Confirmed Standby (00:00)'
                          : 'Confirmed Not Working (00:00)';
                    }
                    if (
                      primary.entryTime &&
                      primary.break1Time &&
                      primary.break2Time &&
                      primary.exitTime
                    ) {
                      return `${primary.entryTime} ━━ ${primary.break1Time}  |  ${primary.break2Time} ━━ ${primary.exitTime}`;
                    }
                    if (primary.entryTime || primary.exitTime) {
                      return `${primary.entryTime || 'Missing'} ━━ ${primary.exitTime || 'Missing'}`;
                    }
                    return 'Missing time bounds';
                  })();

                  return (
                    <React.Fragment key={ev.operationalDate}>
                      {ev.gapDaysBefore && ev.gapDaysBefore > 0 ? (
                        <div className="relative flex items-center gap-2 py-0.5 pl-1 text-[11px] text-zinc-500">
                          <span
                            aria-hidden="true"
                            className="h-px flex-1 border-t border-dashed border-white/[0.08]"
                          />
                          <span className="font-mono-tabular whitespace-nowrap">
                            {ev.gapDaysBefore}{' '}
                            {ev.gapDaysBefore === 1 ? 'day' : 'days'} with no activity record
                            {ev.gapRangeLabel ? ` (${ev.gapRangeLabel})` : ''}
                          </span>
                          <span
                            aria-hidden="true"
                            className="h-px flex-1 border-t border-dashed border-white/[0.08]"
                          />
                        </div>
                      ) : null}

                      <div
                        id={`timeline-date-${ev.operationalDate}`}
                        className="relative"
                      >
                        {/* Timeline Node Marker */}
                        <span
                          aria-hidden="true"
                          className={cn(
                            'absolute -left-[26px] sm:-left-[30px] top-3.5 flex h-5 w-5 items-center justify-center rounded-full border',
                            marker.ring
                          )}
                        >
                          <MarkerIcon className="h-3 w-3" />
                        </span>

                        <div
                          className={cn(
                            'overflow-hidden rounded-lg border bg-[#111318] transition-colors',
                            highlightedDate === ev.operationalDate
                              ? 'border-violet-500/60'
                              : 'border-white/[0.08] hover:border-white/[0.15]'
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => toggleDate(ev.operationalDate)}
                            className="flex w-full flex-col gap-2.5 px-3.5 py-3 text-left sm:flex-row sm:items-center sm:justify-between sm:px-4"
                          >
                            <div className="flex items-start sm:items-center gap-2.5 sm:gap-3 min-w-0">
                              {isExpanded ? (
                                <ChevronDown className="mt-0.5 sm:mt-0 h-4 w-4 shrink-0 text-zinc-400" />
                              ) : (
                                <ChevronRight className="mt-0.5 sm:mt-0 h-4 w-4 shrink-0 text-zinc-400" />
                              )}
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-mono-tabular text-sm font-semibold text-zinc-100">
                                    {ev.operationalDate}
                                  </span>
                                  <span className="text-xs text-zinc-400">
                                    {ev.dayLabel}
                                  </span>
                                  {ev.entriesCount > 1 ? (
                                    <span className="text-[11px] font-mono-tabular text-violet-300">
                                      · {ev.entriesCount} sessions
                                    </span>
                                  ) : null}
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                                  <span className="inline-flex items-center gap-1.5 font-mono-tabular">
                                    <Clock className="h-3 w-3 shrink-0 text-zinc-500" />
                                    {compactSpan}
                                  </span>
                                  {primary?.driverDisplay ? (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span dir="auto" className="truncate max-w-[180px]">
                                        {primary.driverDisplay}
                                      </span>
                                    </>
                                  ) : null}
                                  {primary?.record.notes ? (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span
                                        dir="auto"
                                        className="truncate max-w-[220px] text-zinc-500"
                                      >
                                        {primary.record.notes}
                                      </span>
                                    </>
                                  ) : null}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 pl-6 sm:pl-0 sm:ml-auto">
                              <StatusBadge
                                status={
                                  ev.primaryStatus === 'mixed'
                                    ? 'incomplete'
                                    : ev.primaryStatus
                                }
                              />
                              <div className="text-right font-mono-tabular min-w-[70px]">
                                <div className="text-sm font-semibold text-zinc-100">
                                  {ev.hasValidWorking && ev.totalNetWorkingMinutes !== null
                                    ? formatMinutesToHHMM(ev.totalNetWorkingMinutes)
                                    : ev.hasIncomplete
                                      ? 'Incomplete'
                                      : ev.hasInvalid
                                        ? 'Invalid'
                                        : '00:00'}
                                </div>
                                {ev.hasValidWorking && ev.totalNetWorkingMinutes !== null ? (
                                  <div className="text-[10px] text-zinc-500">
                                    {formatMinutesToDecimalHours(ev.totalNetWorkingMinutes)}h
                                  </div>
                                ) : null}
                              </div>
                            </div>
                          </button>

                          <AnimatePresence initial={false}>
                            {isExpanded ? (
                              <motion.div
                                initial={{ height: 0, opacity: 0 }}
                                animate={{ height: 'auto', opacity: 1 }}
                                exit={{ height: 0, opacity: 0 }}
                                transition={{ duration: 0.18 }}
                                className="overflow-hidden border-t border-white/[0.06]"
                              >
                                <div className="divide-y divide-white/[0.05] px-4 py-3 space-y-3">
                                  {ev.entries.map((item) => {
                                    const r = item.record;
                                    const showValidationWarning =
                                      Boolean(item.validationNote) &&
                                      item.recordStatus !== 'complete';
                                    return (
                                      <div
                                        key={r._id}
                                        className="pt-3 first:pt-0 space-y-3"
                                      >
                                        {ev.entries.length > 1 ? (
                                          <div className="flex items-center justify-between text-xs">
                                            <span className="font-mono-tabular font-semibold text-violet-300">
                                              Session #{r.sessionNumber}
                                            </span>
                                            <StatusBadge status={item.recordStatus} />
                                          </div>
                                        ) : null}

                                        <WorkingPeriodBar entry={item} />

                                        <div className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
                                          <div className="flex items-center gap-2 text-zinc-300">
                                            <User className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                                            <span className="text-zinc-500">Driver:</span>
                                            <span dir="auto" className="truncate">
                                              {item.driverDisplay || 'Not specified'}
                                            </span>
                                          </div>
                                          <div className="flex items-center gap-2 text-zinc-300">
                                            <MapPin className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                                            <span className="text-zinc-500">Location:</span>
                                            <span dir="auto" className="truncate">
                                              {r.workLocation || 'Not specified'}
                                            </span>
                                          </div>
                                        </div>

                                        {r.notes || showValidationWarning ? (
                                          <div className="rounded bg-[#0c0e12] px-3 py-2 text-xs space-y-1">
                                            {r.notes ? (
                                              <div dir="auto" className="text-zinc-200">
                                                <span className="text-zinc-500 mr-1.5">
                                                  Notes:
                                                </span>
                                                {r.notes}
                                              </div>
                                            ) : null}
                                            {showValidationWarning ? (
                                              <div className="text-amber-300">
                                                {item.validationNote}
                                              </div>
                                            ) : null}
                                          </div>
                                        ) : null}

                                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                                          <span className="text-[11px] font-mono-tabular text-zinc-500">
                                            {r.updatedAt
                                              ? `Saved ${r.updatedAt.slice(0, 16).replace('T', ' ')}`
                                              : ''}
                                          </span>
                                          <div className="flex flex-wrap items-center gap-2">
                                            <Link
                                              href="/machinery"
                                              onClick={() =>
                                                setOperationalDate(r.operationalDate)
                                              }
                                              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#161920] px-2.5 text-xs font-medium text-zinc-300 hover:bg-white/[0.06]"
                                            >
                                              <ExternalLink className="h-3 w-3" />
                                              Open Daily Sheet ({r.operationalDate})
                                            </Link>
                                            {onEditRecord ? (
                                              <button
                                                type="button"
                                                onClick={() => onEditRecord(r)}
                                                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-violet-600 px-3 text-xs font-medium text-white hover:bg-violet-500"
                                              >
                                                <Edit3 className="h-3 w-3" />
                                                Edit Record
                                              </button>
                                            ) : null}
                                          </div>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              </motion.div>
                            ) : null}
                          </AnimatePresence>
                        </div>
                      </div>
                    </React.Fragment>
                  );
                })}
              </div>
            </div>
          ))}
        </section>
      ))}

      {/* Incremental Pagination Footer */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] pt-4 text-xs text-zinc-400">
        <div className="font-mono-tabular">
          Showing {pagination.shownEvents} of {pagination.totalEvents} recorded working date(s)
        </div>
        {pagination.hasMore ? (
          <button
            type="button"
            disabled={loadingMore}
            onClick={onLoadMore}
            className="inline-flex h-9 items-center gap-2 rounded-md border border-white/[0.09] bg-[#161920] px-4 text-xs font-medium text-zinc-100 hover:bg-white/[0.06] disabled:opacity-50"
          >
            {loadingMore ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-400" />
                Loading more...
              </>
            ) : (
              'Load More Activity'
            )}
          </button>
        ) : null}
      </div>
    </div>
  );
}
