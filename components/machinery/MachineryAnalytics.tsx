'use client';

import React, { useState } from 'react';
import {
  BarChart3,
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  TrendingUp,
  AlertTriangle,
} from 'lucide-react';
import { addMonths, format, parseISO } from 'date-fns';
import { cn } from '@/lib/utils';
import {
  formatMinutesToDecimalHours,
  formatMinutesToHHMM,
} from '@/lib/machinery-calc';
import { formatMonthLabel } from '@/lib/reports/machinery-history-service';
import type {
  CalendarDayCell,
  DailyHoursPoint,
  MonthlyHoursPoint,
} from '@/lib/reports/machinery-history-service';

interface MachineryAnalyticsProps {
  availableYears: string[];
  analyticsYear: string;
  onChangeAnalyticsYear: (year: string) => void;
  monthlyHours: MonthlyHoursPoint[];
  dailySeries: DailyHoursPoint[];
  periodLabel: string;
  calendarMonth: string;
  calendarStartOffset: number;
  calendarDays: CalendarDayCell[];
  onChangeCalendarMonth: (monthKey: string) => void;
  onSelectDate?: (dateStr: string) => void;
  onSelectMonthFilter?: (monthKey: string) => void;
}

const WEEKDAY_HEADERS = ['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri'];

export function MachineryAnalytics({
  availableYears,
  analyticsYear,
  onChangeAnalyticsYear,
  monthlyHours,
  dailySeries,
  periodLabel,
  calendarMonth,
  calendarStartOffset,
  calendarDays,
  onChangeCalendarMonth,
  onSelectDate,
  onSelectMonthFilter,
}: MachineryAnalyticsProps) {
  const [hoveredMonth, setHoveredMonth] = useState<MonthlyHoursPoint | null>(null);
  const [hoveredDay, setHoveredDay] = useState<DailyHoursPoint | null>(null);
  const [selectedCalDay, setSelectedCalDay] = useState<CalendarDayCell | null>(null);

  const maxMonthlyMins = Math.max(
    60,
    ...monthlyHours.map((m) => m.totalWorkingMinutes)
  );
  const totalYearMinutes = monthlyHours.reduce(
    (sum, m) => sum + m.totalWorkingMinutes,
    0
  );
  const totalYearDays = monthlyHours.reduce((sum, m) => sum + m.workingDays, 0);

  const visibleDaily = dailySeries.slice(-45);
  const maxDailyMins = Math.max(
    60,
    ...visibleDaily.map((d) => d.netWorkingMinutes)
  );

  const shiftCalMonth = (delta: number) => {
    const base = parseISO(`${calendarMonth}-01T12:00:00Z`);
    const next = format(addMonths(base, delta), 'yyyy-MM');
    setSelectedCalDay(null);
    onChangeCalendarMonth(next);
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Monthly Working Hours Chart */}
        <section className="rounded-lg border border-white/[0.08] bg-[#111318] p-3.5 sm:p-4 xl:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] pb-3">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
                <BarChart3 className="h-4 w-4 text-violet-400" />
                <span>Monthly Working Hours</span>
              </div>
              <div className="mt-0.5 text-xs text-zinc-400 font-mono-tabular">
                {analyticsYear} Total: {formatMinutesToHHMM(totalYearMinutes)} (
                {formatMinutesToDecimalHours(totalYearMinutes)}h across {totalYearDays}{' '}
                day{totalYearDays === 1 ? '' : 's'})
              </div>
            </div>

            {availableYears.length > 0 ? (
              <select
                value={analyticsYear}
                onChange={(e) => onChangeAnalyticsYear(e.target.value)}
                aria-label="Select analytics year"
                className="h-8 rounded-md border border-white/[0.09] bg-[#0c0e12] px-2.5 text-xs font-medium text-zinc-200 font-mono-tabular focus:border-violet-500 focus:outline-none"
              >
                {availableYears.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            ) : null}
          </div>

          {totalYearDays === 0 &&
          monthlyHours.every((m) => m.entriesCount === 0) ? (
            <div className="flex h-48 items-center justify-center text-xs text-zinc-500">
              No working hours recorded in {analyticsYear}.
            </div>
          ) : (
            <div className="mt-4">
              <div className="grid grid-cols-12 items-end gap-1.5 h-44 pt-4">
                {monthlyHours.map((m) => {
                  const pct =
                    m.totalWorkingMinutes > 0
                      ? Math.max(8, Math.round((m.totalWorkingMinutes / maxMonthlyMins) * 100))
                      : 0;
                  const isActive = hoveredMonth?.monthKey === m.monthKey;
                  return (
                    <button
                      key={m.monthKey}
                      type="button"
                      onMouseEnter={() => setHoveredMonth(m)}
                      onMouseLeave={() => setHoveredMonth(null)}
                      onFocus={() => setHoveredMonth(m)}
                      onClick={() => onSelectMonthFilter?.(m.monthKey)}
                      className="group flex h-full flex-col items-center justify-end gap-1.5 focus:outline-none"
                      title={`${m.monthLabel}: ${formatMinutesToHHMM(m.totalWorkingMinutes)} (${m.workingDays} days)`}
                    >
                      <span className="text-[10px] font-mono-tabular text-zinc-400 opacity-0 transition-opacity group-hover:opacity-100">
                        {m.totalWorkingMinutes > 0
                          ? formatMinutesToDecimalHours(m.totalWorkingMinutes)
                          : ''}
                      </span>
                      <div className="flex w-full flex-1 items-end justify-center px-0.5">
                        {m.totalWorkingMinutes > 0 ? (
                          <div
                            style={{ height: `${pct}%` }}
                            className={cn(
                              'w-full max-w-[26px] rounded-t transition-colors',
                              isActive
                                ? 'bg-violet-400'
                                : 'bg-violet-500/75 group-hover:bg-violet-400'
                            )}
                          />
                        ) : m.incompleteDays > 0 ? (
                          <div className="h-2 w-full max-w-[26px] rounded-t border border-dashed border-amber-400/70 bg-amber-500/20" />
                        ) : (
                          <div className="h-[2px] w-full max-w-[26px] bg-white/[0.06]" />
                        )}
                      </div>
                      <span className="text-[10px] font-medium text-zinc-400">
                        {m.monthShort}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5 text-xs text-zinc-400">
                {hoveredMonth ? (
                  <div className="flex flex-wrap items-center gap-2 font-mono-tabular text-zinc-200">
                    <span className="font-semibold">{hoveredMonth.monthLabel}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatMinutesToHHMM(hoveredMonth.totalWorkingMinutes)} hrs</span>
                    <span aria-hidden="true">·</span>
                    <span>{hoveredMonth.workingDays} working day(s)</span>
                    {hoveredMonth.incompleteDays > 0 ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-amber-400">
                          {hoveredMonth.incompleteDays} incomplete
                        </span>
                      </>
                    ) : null}
                  </div>
                ) : (
                  <span className="text-zinc-500">
                    Hover a month bar for breakdown, or click to filter timeline.
                  </span>
                )}
              </div>
            </div>
          )}
        </section>

        {/* Monthly Activity Calendar */}
        <section className="rounded-lg border border-white/[0.08] bg-[#111318] p-3.5 sm:p-4 xl:col-span-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
              <CalendarIcon className="h-4 w-4 text-violet-400" />
              <span>Activity Calendar</span>
            </div>
            <div className="flex items-center gap-1 ml-auto">
              <button
                type="button"
                onClick={() => shiftCalMonth(-1)}
                aria-label="Previous calendar month"
                className="rounded border border-white/[0.08] bg-[#161920] p-1 text-zinc-300 hover:bg-white/[0.06]"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span className="min-w-[100px] sm:min-w-[116px] text-center text-xs font-medium text-zinc-200 font-mono-tabular">
                {formatMonthLabel(calendarMonth)}
              </span>
              <button
                type="button"
                onClick={() => shiftCalMonth(1)}
                aria-label="Next calendar month"
                className="rounded border border-white/[0.08] bg-[#161920] p-1 text-zinc-300 hover:bg-white/[0.06]"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-7 gap-1 text-center text-[10px] font-medium text-zinc-500">
            {WEEKDAY_HEADERS.map((d) => (
              <div key={d} className="py-1">
                {d}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1">
            {Array.from({ length: calendarStartOffset }).map((_, idx) => (
              <div key={`pad-${idx}`} className="h-10 sm:h-11 rounded bg-transparent" />
            ))}
            {calendarDays.map((cell) => {
              const isSelected = selectedCalDay?.date === cell.date;
              const statusTone =
                cell.status === 'working'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200 hover:border-emerald-400/50'
                  : cell.status === 'incomplete'
                    ? 'border-amber-500/35 bg-amber-500/10 text-amber-200 hover:border-amber-400/50'
                    : cell.status === 'invalid'
                      ? 'border-rose-500/35 bg-rose-500/10 text-rose-200'
                      : cell.status === 'maintenance' ||
                          cell.status === 'standby' ||
                          cell.status === 'not_working'
                        ? 'border-white/[0.12] bg-white/[0.04] text-zinc-300'
                        : 'border-white/[0.04] bg-[#0c0e12] text-zinc-600';

              const subLabel =
                cell.status === 'working' && cell.netWorkingMinutes !== null
                  ? formatMinutesToHHMM(cell.netWorkingMinutes)
                  : cell.status === 'incomplete'
                    ? 'Inc.'
                    : cell.status === 'invalid'
                      ? 'Inv.'
                      : cell.status === 'maintenance'
                        ? 'Maint'
                        : cell.status === 'standby'
                          ? 'Stby'
                          : cell.status === 'not_working'
                            ? 'Off'
                            : '—';

              return (
                <button
                  key={cell.date}
                  type="button"
                  onClick={() => {
                    setSelectedCalDay(cell);
                    if (cell.status !== 'no_record') {
                      onSelectDate?.(cell.date);
                    }
                  }}
                  title={
                    cell.status === 'no_record'
                      ? `${cell.date}: No record`
                      : `${cell.date}: ${cell.status} (${subLabel})`
                  }
                  className={cn(
                    'flex h-10 sm:h-11 flex-col items-center justify-between rounded border px-0.5 sm:px-1 py-1 text-center transition-colors',
                    statusTone,
                    isSelected && 'ring-1 ring-violet-400'
                  )}
                >
                  <span className="text-[10px] font-mono-tabular leading-none">
                    {cell.dayNumber}
                  </span>
                  <span className="text-[9px] font-mono-tabular font-semibold leading-none">
                    {subLabel}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5 text-[11px] text-zinc-400">
            {selectedCalDay ? (
              <div className="font-mono-tabular text-zinc-200">
                {selectedCalDay.date}:{' '}
                {selectedCalDay.status === 'no_record' ? (
                  <span className="text-zinc-400">No record</span>
                ) : selectedCalDay.status === 'working' ? (
                  <span className="text-emerald-300">
                    Working {formatMinutesToHHMM(selectedCalDay.netWorkingMinutes)} (
                    {selectedCalDay.entryTime || '—'}–{selectedCalDay.exitTime || '—'})
                  </span>
                ) : (
                  <span className="capitalize">
                    {selectedCalDay.status.replace('_', ' ')}
                  </span>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-3 text-[10px] text-zinc-400">
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-xs bg-emerald-400" /> Working
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-xs bg-amber-400" /> Incomplete
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-xs bg-zinc-400" /> Maint / Off
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-xs bg-zinc-700" /> No record
                </span>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Daily Working Hours Chart for Selected Period */}
      {dailySeries.length > 0 ? (
        <section className="rounded-lg border border-white/[0.08] bg-[#111318] p-3.5 sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] pb-3">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
                <TrendingUp className="h-4 w-4 text-emerald-400" />
                <span>Daily Working Hours ({periodLabel})</span>
              </div>
              <div className="mt-0.5 text-xs text-zinc-400 font-mono-tabular">
                Showing {visibleDaily.length} recorded working/incomplete day(s)
                {dailySeries.length > visibleDaily.length
                  ? ` (latest 45 of ${dailySeries.length})`
                  : ''}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-400">
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-xs bg-emerald-400" /> Peak / High
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-xs bg-violet-500" /> Normal
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-xs bg-amber-400" /> Low / Short
              </span>
            </div>
          </div>

          <div className="mt-4 flex h-36 items-end gap-1 overflow-x-auto pb-1">
            {visibleDaily.map((d) => {
              const pct = d.hasIncomplete && d.netWorkingMinutes === 0
                ? 14
                : Math.max(10, Math.round((d.netWorkingMinutes / maxDailyMins) * 100));

              const barClass =
                d.hasIncomplete && d.netWorkingMinutes === 0
                  ? 'border border-dashed border-amber-400/70 bg-amber-500/20'
                  : d.isHighOutlier
                    ? 'bg-emerald-500/85 hover:bg-emerald-400'
                    : d.isLowOutlier
                      ? 'bg-amber-500/80 hover:bg-amber-400'
                      : 'bg-violet-500/80 hover:bg-violet-400';

              return (
                <button
                  key={d.operationalDate}
                  type="button"
                  onMouseEnter={() => setHoveredDay(d)}
                  onMouseLeave={() => setHoveredDay(null)}
                  onFocus={() => setHoveredDay(d)}
                  onClick={() => onSelectDate?.(d.operationalDate)}
                  className="group flex h-full min-w-[16px] flex-1 max-w-[34px] flex-col items-center justify-end gap-1 focus:outline-none"
                  title={`${d.operationalDate}: ${d.hasIncomplete && d.netWorkingMinutes === 0 ? 'Incomplete' : formatMinutesToHHMM(d.netWorkingMinutes)}`}
                >
                  <div className="flex w-full flex-1 items-end justify-center">
                    <div
                      style={{ height: `${pct}%` }}
                      className={cn('w-full rounded-t transition-colors', barClass)}
                    />
                  </div>
                  <span className="text-[9px] font-mono-tabular text-zinc-500 group-hover:text-zinc-200">
                    {d.operationalDate.slice(8)}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="mt-2.5 flex items-center justify-between border-t border-white/[0.06] pt-2 text-xs text-zinc-400">
            {hoveredDay ? (
              <div className="flex flex-wrap items-center gap-2 font-mono-tabular text-zinc-200">
                <span className="font-semibold">{hoveredDay.operationalDate}</span>
                <span>({hoveredDay.dayLabel})</span>
                <span aria-hidden="true">·</span>
                {hoveredDay.hasIncomplete && hoveredDay.netWorkingMinutes === 0 ? (
                  <span className="inline-flex items-center gap-1 text-amber-300">
                    <AlertTriangle className="h-3 w-3" /> Incomplete record
                  </span>
                ) : (
                  <span>
                    {formatMinutesToHHMM(hoveredDay.netWorkingMinutes)} hrs (
                    {formatMinutesToDecimalHours(hoveredDay.netWorkingMinutes)}h)
                  </span>
                )}
              </div>
            ) : (
              <span className="text-zinc-500">
                Hover any bar to inspect daily hours, or click to locate that date on the timeline.
              </span>
            )}
          </div>
        </section>
      ) : null}
    </div>
  );
}
