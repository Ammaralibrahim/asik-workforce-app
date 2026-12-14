import {
  addDays,
  differenceInCalendarDays,
  endOfMonth,
  format,
  getDaysInMonth,
  parseISO,
} from 'date-fns';
import {
  calculateMachineryWorkingMinutes,
  formatMinutesToDecimalHours,
  formatMinutesToHHMM,
} from '@/lib/machinery-calc';
import { formatDayLabel, getDamascusToday, isValidDateString } from '@/lib/timezone';
import type {
  MachineryDTO,
  MachineryDailyRecordDTO,
  MachineryDailyStatus,
  MachineryRecordStatus,
} from '@/types/domain';
import type { ReportDataset, ReportExceptionItem } from './types';

export type HistoryPeriodPreset =
  | 'all_time'
  | 'this_month'
  | 'previous_month'
  | 'this_year'
  | 'custom';

export type HistoryStatusFilter =
  | 'all'
  | 'complete'
  | 'incomplete'
  | 'maintenance'
  | 'standby'
  | 'not_working'
  | 'invalid';

export interface HistoryPeriodRange {
  preset: HistoryPeriodPreset;
  label: string;
  startDate?: string;
  endDate?: string;
}

export interface EvaluatedHistoryRecord {
  record: MachineryDailyRecordDTO;
  entryTime: string;
  break1Time: string;
  break2Time: string;
  exitTime: string;
  breakMinutes: number;
  netWorkingMinutes: number | null;
  elapsedMinutes: number | null;
  isComplete: boolean;
  isValid: boolean;
  recordStatus: MachineryRecordStatus;
  validationNote?: string;
  driverDisplay: string;
}

export interface TimelineDateEvent {
  operationalDate: string;
  dayLabel: string;
  year: string;
  month: string; // YYYY-MM
  monthLabel: string;
  primaryStatus: MachineryRecordStatus | 'mixed';
  dailyStatuses: MachineryDailyStatus[];
  totalNetWorkingMinutes: number | null;
  hasValidWorking: boolean;
  hasIncomplete: boolean;
  hasInvalid: boolean;
  entriesCount: number;
  entries: EvaluatedHistoryRecord[];
  gapDaysBefore?: number;
  gapRangeLabel?: string;
}

export interface TimelineMonthGroup {
  monthKey: string; // YYYY-MM
  monthLabel: string;
  workingDays: number;
  totalWorkingMinutes: number;
  incompleteDays: number;
  events: TimelineDateEvent[];
}

export interface TimelineYearGroup {
  year: string;
  workingDays: number;
  totalWorkingMinutes: number;
  incompleteDays: number;
  months: TimelineMonthGroup[];
}

export interface MachineryHistoryStats {
  periodLabel: string;
  startDate?: string;
  endDate?: string;
  totalRecordedWorkingDays: number;
  totalRecordedWorkingMinutes: number;
  averageWorkingMinutesPerDay: number | null;
  mostRecentWorkingDate: string | null;
  mostRecentWorkingMinutes: number | null;
  latestRecordedActivityDate: string | null;
  longestWorkingDay: { date: string; minutes: number } | null;
  shortestWorkingDay: { date: string; minutes: number } | null;
  totalEntriesCount: number;
  daysWithIncompleteRecords: number;
  daysWithInvalidRecords: number;
  nonWorkingDaysCount: number;
}

export interface MonthlyHoursPoint {
  monthIndex: number; // 1..12
  monthKey: string; // YYYY-MM
  monthShort: string;
  monthLabel: string;
  totalWorkingMinutes: number;
  workingDays: number;
  incompleteDays: number;
  entriesCount: number;
}

export interface DailyHoursPoint {
  operationalDate: string;
  dayLabel: string;
  netWorkingMinutes: number;
  hasIncomplete: boolean;
  isHighOutlier: boolean;
  isLowOutlier: boolean;
  entriesCount: number;
}

export interface CalendarDayCell {
  date: string;
  dayNumber: number;
  status:
    | 'working'
    | 'incomplete'
    | 'maintenance'
    | 'standby'
    | 'not_working'
    | 'invalid'
    | 'no_record';
  netWorkingMinutes: number | null;
  entryTime?: string;
  exitTime?: string;
  entriesCount: number;
}

export interface MachineryHistoryResponse {
  machine: MachineryDTO;
  period: HistoryPeriodRange;
  stats: MachineryHistoryStats;
  availableYears: string[];
  analyticsYear: string;
  monthlyHours: MonthlyHoursPoint[];
  dailySeries: DailyHoursPoint[];
  calendarMonth: string;
  calendarStartOffset: number; // 0 = Sat ... 6 = Fri
  calendarDays: CalendarDayCell[];
  timelineYears: TimelineYearGroup[];
  pagination: {
    page: number;
    limit: number;
    totalEvents: number;
    shownEvents: number;
    hasMore: boolean;
  };
  hasAnyHistoryAtAll: boolean;
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

export function formatMonthLabel(monthKey: string): string {
  const match = monthKey.match(/^(\d{4})-(\d{2})$/);
  if (!match) return monthKey;
  const idx = Number(match[2]) - 1;
  return `${MONTH_NAMES[idx] ?? match[2]} ${match[1]}`;
}

export function resolveMachineryHistoryPeriod(params: {
  preset?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  referenceToday?: string;
}): HistoryPeriodRange {
  const today = params.referenceToday || getDamascusToday();
  const year = today.slice(0, 4);
  const month = today.slice(0, 7);

  const preset = (params.preset || 'all_time') as HistoryPeriodPreset;

  if (preset === 'this_month') {
    const start = `${month}-01`;
    const end = format(endOfMonth(parseISO(`${start}T12:00:00Z`)), 'yyyy-MM-dd');
    return {
      preset: 'this_month',
      label: `This Month (${formatMonthLabel(month)})`,
      startDate: start,
      endDate: end,
    };
  }

  if (preset === 'previous_month') {
    const firstOfThisMonth = parseISO(`${month}-01T12:00:00Z`);
    const prevMonthEnd = addDays(firstOfThisMonth, -1);
    const prevMonthKey = format(prevMonthEnd, 'yyyy-MM');
    const start = `${prevMonthKey}-01`;
    const end = format(prevMonthEnd, 'yyyy-MM-dd');
    return {
      preset: 'previous_month',
      label: `Previous Month (${formatMonthLabel(prevMonthKey)})`,
      startDate: start,
      endDate: end,
    };
  }

  if (preset === 'this_year') {
    return {
      preset: 'this_year',
      label: `This Year (${year})`,
      startDate: `${year}-01-01`,
      endDate: `${year}-12-31`,
    };
  }

  if (preset === 'custom') {
    const validStart =
      params.startDate && isValidDateString(params.startDate)
        ? params.startDate
        : undefined;
    const validEnd =
      params.endDate && isValidDateString(params.endDate)
        ? params.endDate
        : undefined;
    if (validStart && validEnd) {
      const [s, e] = validStart <= validEnd ? [validStart, validEnd] : [validEnd, validStart];
      return {
        preset: 'custom',
        label: `${s} to ${e}`,
        startDate: s,
        endDate: e,
      };
    }
    if (validStart) {
      return {
        preset: 'custom',
        label: `From ${validStart}`,
        startDate: validStart,
      };
    }
    if (validEnd) {
      return {
        preset: 'custom',
        label: `Up to ${validEnd}`,
        endDate: validEnd,
      };
    }
  }

  return {
    preset: 'all_time',
    label: 'All Time',
  };
}

export function evaluateHistoryRecord(
  record: MachineryDailyRecordDTO,
  machineFallbackDriver?: string
): EvaluatedHistoryRecord {
  const entryTime = (record.entryTime ?? record.startTime ?? '').trim();
  const break1Time = (record.break1Time ?? '').trim();
  const break2Time = (record.break2Time ?? '').trim();
  const exitTime = (record.exitTime ?? record.endTime ?? '').trim();

  const calc = calculateMachineryWorkingMinutes({
    dailyStatus: record.dailyStatus,
    entryTime,
    break1Time,
    break2Time,
    exitTime,
    breakMinutes: record.breakMinutes,
    allowOvernight: Boolean(record.allowOvernight),
  });

  const driverDisplay = (
    record.driverNameSnapshot ||
    record.operatorName ||
    machineFallbackDriver ||
    ''
  ).trim();

  return {
    record,
    entryTime,
    break1Time,
    break2Time,
    exitTime,
    breakMinutes: calc.breakMinutes,
    netWorkingMinutes: calc.netWorkingMinutes,
    elapsedMinutes: calc.elapsedMinutes,
    isComplete: calc.isComplete,
    isValid: calc.isValid,
    recordStatus: calc.recordStatus,
    validationNote: calc.validationNote || calc.error || record.validationNote,
    driverDisplay,
  };
}

function summarizeDateEvents(
  evaluated: EvaluatedHistoryRecord[],
  fallbackDriver?: string
): Map<string, TimelineDateEvent> {
  const byDate = new Map<string, EvaluatedHistoryRecord[]>();
  for (const ev of evaluated) {
    const d = ev.record.operationalDate;
    const list = byDate.get(d) ?? [];
    list.push(ev);
    byDate.set(d, list);
  }

  const eventMap = new Map<string, TimelineDateEvent>();
  for (const [date, rawEntries] of byDate.entries()) {
    const entries = [...rawEntries].sort(
      (a, b) => a.record.sessionNumber - b.record.sessionNumber
    );
    let workingMinutes = 0;
    let hasValidWorking = false;
    let hasIncomplete = false;
    let hasInvalid = false;
    const statuses = new Set<MachineryDailyStatus>();

    for (const item of entries) {
      statuses.add(item.record.dailyStatus);
      if (item.recordStatus === 'invalid' || !item.isValid) {
        hasInvalid = true;
      } else if (item.recordStatus === 'incomplete') {
        hasIncomplete = true;
      } else if (
        item.record.dailyStatus === 'working' &&
        item.isComplete &&
        item.netWorkingMinutes !== null
      ) {
        hasValidWorking = true;
        workingMinutes += item.netWorkingMinutes;
      }
    }

    const statusKindSet = new Set(entries.map((e) => e.recordStatus));
    let primaryStatus: TimelineDateEvent['primaryStatus'];
    if (statusKindSet.size === 1) {
      primaryStatus = entries[0].recordStatus;
    } else if (hasInvalid) {
      primaryStatus = 'invalid';
    } else if (hasIncomplete && hasValidWorking) {
      primaryStatus = 'mixed';
    } else if (hasIncomplete) {
      primaryStatus = 'incomplete';
    } else if (hasValidWorking) {
      primaryStatus = 'complete';
    } else {
      primaryStatus = 'non_working';
    }

    void fallbackDriver;

    eventMap.set(date, {
      operationalDate: date,
      dayLabel: formatDayLabel(date),
      year: date.slice(0, 4),
      month: date.slice(0, 7),
      monthLabel: formatMonthLabel(date.slice(0, 7)),
      primaryStatus,
      dailyStatuses: Array.from(statuses),
      totalNetWorkingMinutes: hasValidWorking ? workingMinutes : null,
      hasValidWorking,
      hasIncomplete,
      hasInvalid,
      entriesCount: entries.length,
      entries,
    });
  }

  return eventMap;
}

export function computeMachineryHistoryView(params: {
  machine: MachineryDTO;
  allRecords: MachineryDailyRecordDTO[];
  period?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  yearFilter?: string | null;
  monthFilter?: string | null;
  statusFilter?: string | null;
  search?: string | null;
  sort?: 'desc' | 'asc' | null;
  analyticsYear?: string | null;
  calendarMonth?: string | null;
  page?: number;
  limit?: number;
  referenceToday?: string;
}): MachineryHistoryResponse {
  const today = params.referenceToday || getDamascusToday();
  const fallbackDriver =
    params.machine.driverName || params.machine.defaultOperatorName || '';

  const allEvaluated = params.allRecords.map((r) =>
    evaluateHistoryRecord(r, fallbackDriver)
  );

  // Available years across all saved history
  const yearSet = new Set<string>();
  for (const ev of allEvaluated) {
    yearSet.add(ev.record.operationalDate.slice(0, 4));
  }
  const availableYears = Array.from(yearSet).sort((a, b) => b.localeCompare(a));

  const latestRecordDateAllTime = allEvaluated.reduce<string | null>((max, ev) => {
    if (!max || ev.record.operationalDate > max) return ev.record.operationalDate;
    return max;
  }, null);

  // Period filtering for statistics & daily analytics & base timeline
  const period = resolveMachineryHistoryPeriod({
    preset: params.period,
    startDate: params.startDate,
    endDate: params.endDate,
    referenceToday: today,
  });

  const periodEvaluated = allEvaluated.filter((ev) => {
    const d = ev.record.operationalDate;
    if (period.startDate && d < period.startDate) return false;
    if (period.endDate && d > period.endDate) return false;
    return true;
  });

  const periodEventsMap = summarizeDateEvents(periodEvaluated, fallbackDriver);
  const periodEventsAsc = Array.from(periodEventsMap.values()).sort((a, b) =>
    a.operationalDate.localeCompare(b.operationalDate)
  );

  // Reconcile statistics strictly from real valid records
  let totalWorkingMinutes = 0;
  let workingDays = 0;
  let incompleteDays = 0;
  let invalidDays = 0;
  let nonWorkingDays = 0;
  let mostRecentWorkingDate: string | null = null;
  let mostRecentWorkingMinutes: number | null = null;
  let longestWorkingDay: { date: string; minutes: number } | null = null;
  let shortestWorkingDay: { date: string; minutes: number } | null = null;

  for (const ev of periodEventsAsc) {
    if (ev.hasIncomplete) incompleteDays += 1;
    if (ev.hasInvalid) invalidDays += 1;

    if (ev.hasValidWorking && ev.totalNetWorkingMinutes !== null) {
      workingDays += 1;
      totalWorkingMinutes += ev.totalNetWorkingMinutes;

      // periodEventsAsc is ascending by date, so later valid working dates replace earlier ones
      mostRecentWorkingDate = ev.operationalDate;
      mostRecentWorkingMinutes = ev.totalNetWorkingMinutes;

      if (
        !longestWorkingDay ||
        ev.totalNetWorkingMinutes >= longestWorkingDay.minutes
      ) {
        longestWorkingDay = {
          date: ev.operationalDate,
          minutes: ev.totalNetWorkingMinutes,
        };
      }
      if (
        !shortestWorkingDay ||
        ev.totalNetWorkingMinutes <= shortestWorkingDay.minutes
      ) {
        shortestWorkingDay = {
          date: ev.operationalDate,
          minutes: ev.totalNetWorkingMinutes,
        };
      }
    } else if (!ev.hasIncomplete && !ev.hasInvalid) {
      nonWorkingDays += 1;
    }
  }

  const latestPeriodDate =
    periodEventsAsc.length > 0
      ? periodEventsAsc[periodEventsAsc.length - 1].operationalDate
      : null;

  const stats: MachineryHistoryStats = {
    periodLabel: period.label,
    startDate: period.startDate,
    endDate: period.endDate,
    totalRecordedWorkingDays: workingDays,
    totalRecordedWorkingMinutes: totalWorkingMinutes,
    averageWorkingMinutesPerDay:
      workingDays > 0 ? Math.round(totalWorkingMinutes / workingDays) : null,
    mostRecentWorkingDate,
    mostRecentWorkingMinutes,
    latestRecordedActivityDate: latestPeriodDate,
    longestWorkingDay,
    shortestWorkingDay,
    totalEntriesCount: periodEvaluated.length,
    daysWithIncompleteRecords: incompleteDays,
    daysWithInvalidRecords: invalidDays,
    nonWorkingDaysCount: nonWorkingDays,
  };

  // Monthly Working Hours analytics (for selected analyticsYear or latest available year or current year)
  const resolvedAnalyticsYear =
    (params.analyticsYear && /^\d{4}$/.test(params.analyticsYear)
      ? params.analyticsYear
      : undefined) ||
    availableYears[0] ||
    today.slice(0, 4);

  const allEventsMap = summarizeDateEvents(allEvaluated, fallbackDriver);
  const monthlyHours: MonthlyHoursPoint[] = Array.from({ length: 12 }, (_, idx) => {
    const mNum = idx + 1;
    const mStr = String(mNum).padStart(2, '0');
    const monthKey = `${resolvedAnalyticsYear}-${mStr}`;
    return {
      monthIndex: mNum,
      monthKey,
      monthShort: MONTH_SHORT[idx],
      monthLabel: `${MONTH_NAMES[idx]} ${resolvedAnalyticsYear}`,
      totalWorkingMinutes: 0,
      workingDays: 0,
      incompleteDays: 0,
      entriesCount: 0,
    };
  });

  for (const ev of allEventsMap.values()) {
    if (!ev.operationalDate.startsWith(`${resolvedAnalyticsYear}-`)) continue;
    const mIdx = Number(ev.operationalDate.slice(5, 7)) - 1;
    const bucket = monthlyHours[mIdx];
    if (!bucket) continue;
    bucket.entriesCount += ev.entriesCount;
    if (ev.hasValidWorking && ev.totalNetWorkingMinutes !== null) {
      bucket.workingDays += 1;
      bucket.totalWorkingMinutes += ev.totalNetWorkingMinutes;
    }
    if (ev.hasIncomplete) {
      bucket.incompleteDays += 1;
    }
  }

  // Daily Working Hours analytics over selected period (working & incomplete days only — never fake missing dates)
  const dailyChartCandidates = periodEventsAsc.filter(
    (ev) => ev.hasValidWorking || ev.hasIncomplete
  );
  const avgMins = stats.averageWorkingMinutesPerDay;
  const hasMultipleDistinctDays =
    longestWorkingDay &&
    shortestWorkingDay &&
    longestWorkingDay.minutes > shortestWorkingDay.minutes;

  const dailySeries: DailyHoursPoint[] = dailyChartCandidates.map((ev) => {
    const mins = ev.hasValidWorking && ev.totalNetWorkingMinutes !== null
      ? ev.totalNetWorkingMinutes
      : 0;
    const isHigh =
      Boolean(hasMultipleDistinctDays) &&
      ev.hasValidWorking &&
      avgMins !== null &&
      (mins >= avgMins * 1.2 || mins === longestWorkingDay?.minutes);
    const isLow =
      Boolean(hasMultipleDistinctDays) &&
      ev.hasValidWorking &&
      avgMins !== null &&
      (mins <= avgMins * 0.75 || mins === shortestWorkingDay?.minutes);

    return {
      operationalDate: ev.operationalDate,
      dayLabel: ev.dayLabel,
      netWorkingMinutes: mins,
      hasIncomplete: ev.hasIncomplete,
      isHighOutlier: isHigh && !isLow,
      isLowOutlier: isLow && !isHigh,
      entriesCount: ev.entriesCount,
    };
  });

  // Monthly Activity Calendar
  const resolvedCalendarMonth =
    (params.calendarMonth && /^\d{4}-\d{2}$/.test(params.calendarMonth)
      ? params.calendarMonth
      : undefined) ||
    (period.startDate ? period.startDate.slice(0, 7) : undefined) ||
    (latestRecordDateAllTime ? latestRecordDateAllTime.slice(0, 7) : undefined) ||
    today.slice(0, 7);

  const firstCalendarDay = parseISO(`${resolvedCalendarMonth}-01T12:00:00Z`);
  const daysInMonth = getDaysInMonth(firstCalendarDay);
  // Saturday = 0 ... Friday = 6 (matches Saturday-start operational week)
  const jsWeekday = firstCalendarDay.getUTCDay(); // Sun=0..Sat=6
  const calendarStartOffset = (jsWeekday + 1) % 7;

  const calendarDays: CalendarDayCell[] = [];
  for (let day = 1; day <= daysInMonth; day++) {
    const dateStr = `${resolvedCalendarMonth}-${String(day).padStart(2, '0')}`;
    const ev = allEventsMap.get(dateStr);
    if (!ev) {
      calendarDays.push({
        date: dateStr,
        dayNumber: day,
        status: 'no_record',
        netWorkingMinutes: null,
        entriesCount: 0,
      });
      continue;
    }

    let status: CalendarDayCell['status'];
    if (ev.hasInvalid) status = 'invalid';
    else if (ev.hasIncomplete) status = 'incomplete';
    else if (ev.hasValidWorking) status = 'working';
    else if (ev.dailyStatuses.includes('maintenance')) status = 'maintenance';
    else if (ev.dailyStatuses.includes('standby')) status = 'standby';
    else status = 'not_working';

    const firstWorking =
      ev.entries.find((e) => e.record.dailyStatus === 'working') || ev.entries[0];

    calendarDays.push({
      date: dateStr,
      dayNumber: day,
      status,
      netWorkingMinutes: ev.totalNetWorkingMinutes,
      entryTime: firstWorking?.entryTime || undefined,
      exitTime: firstWorking?.exitTime || undefined,
      entriesCount: ev.entriesCount,
    });
  }

  // Timeline Filtering (Year, Month, Status, Search, Sort) & Pagination
  const searchLower = (params.search || '').trim().toLowerCase();
  const statusFilter = (params.statusFilter || 'all') as HistoryStatusFilter;
  const yearFilter = params.yearFilter && params.yearFilter !== 'all' ? params.yearFilter : null;
  const monthFilter = params.monthFilter && params.monthFilter !== 'all' ? params.monthFilter : null;
  const sortDir = params.sort === 'asc' ? 'asc' : 'desc';

  const filteredEvents = periodEventsAsc.filter((ev) => {
    if (yearFilter && ev.year !== yearFilter) return false;
    if (monthFilter) {
      // supports either YYYY-MM or MM
      if (monthFilter.length === 7 && ev.month !== monthFilter) return false;
      if (monthFilter.length === 2 && ev.operationalDate.slice(5, 7) !== monthFilter) return false;
    }

    if (statusFilter !== 'all') {
      if (statusFilter === 'complete' && !ev.hasValidWorking) return false;
      if (statusFilter === 'incomplete' && !ev.hasIncomplete) return false;
      if (statusFilter === 'invalid' && !ev.hasInvalid) return false;
      if (
        statusFilter === 'maintenance' &&
        !ev.dailyStatuses.includes('maintenance')
      ) {
        return false;
      }
      if (statusFilter === 'standby' && !ev.dailyStatuses.includes('standby')) {
        return false;
      }
      if (
        statusFilter === 'not_working' &&
        !ev.dailyStatuses.includes('not_working')
      ) {
        return false;
      }
    }

    if (searchLower) {
      const matchesAny = ev.entries.some((item) => {
        const hay = [
          ev.operationalDate,
          item.record.notes || '',
          item.driverDisplay || '',
          item.record.workLocation || '',
          item.record.responsiblePerson || '',
          item.record.owningCompanySnapshot || '',
          item.validationNote || '',
        ]
          .join(' ')
          .toLowerCase();
        return hay.includes(searchLower);
      });
      if (!matchesAny) return false;
    }

    return true;
  });

  if (sortDir === 'desc') {
    filteredEvents.sort((a, b) => b.operationalDate.localeCompare(a.operationalDate));
  } else {
    filteredEvents.sort((a, b) => a.operationalDate.localeCompare(b.operationalDate));
  }

  const page = Math.max(1, Math.trunc(params.page || 1));
  const limit = Math.min(200, Math.max(5, Math.trunc(params.limit || 25)));
  const shownCount = Math.min(filteredEvents.length, page * limit);
  const pagedEvents = filteredEvents.slice(0, shownCount);

  // Group paginated events hierarchically by Year -> Month
  const yearGroups: TimelineYearGroup[] = [];
  const yearLookup = new Map<string, TimelineYearGroup>();
  const monthLookup = new Map<string, TimelineMonthGroup>();

  for (const ev of pagedEvents) {
    let yGroup = yearLookup.get(ev.year);
    if (!yGroup) {
      yGroup = {
        year: ev.year,
        workingDays: 0,
        totalWorkingMinutes: 0,
        incompleteDays: 0,
        months: [],
      };
      yearLookup.set(ev.year, yGroup);
      yearGroups.push(yGroup);
    }

    if (ev.hasValidWorking && ev.totalNetWorkingMinutes !== null) {
      yGroup.workingDays += 1;
      yGroup.totalWorkingMinutes += ev.totalNetWorkingMinutes;
    }
    if (ev.hasIncomplete) yGroup.incompleteDays += 1;

    let mGroup = monthLookup.get(ev.month);
    if (!mGroup) {
      mGroup = {
        monthKey: ev.month,
        monthLabel: ev.monthLabel,
        workingDays: 0,
        totalWorkingMinutes: 0,
        incompleteDays: 0,
        events: [],
      };
      monthLookup.set(ev.month, mGroup);
      yGroup.months.push(mGroup);
    }

    if (ev.hasValidWorking && ev.totalNetWorkingMinutes !== null) {
      mGroup.workingDays += 1;
      mGroup.totalWorkingMinutes += ev.totalNetWorkingMinutes;
    }
    if (ev.hasIncomplete) mGroup.incompleteDays += 1;

    const eventCopy: TimelineDateEvent = { ...ev };
    if (!searchLower && statusFilter === 'all' && mGroup.events.length > 0) {
      const prevEv = mGroup.events[mGroup.events.length - 1];
      const dPrev = parseISO(`${prevEv.operationalDate}T12:00:00Z`);
      const dCur = parseISO(`${ev.operationalDate}T12:00:00Z`);
      const span = Math.abs(differenceInCalendarDays(dPrev, dCur));
      if (span > 1) {
        const gapDays = span - 1;
        const low =
          prevEv.operationalDate < ev.operationalDate
            ? prevEv.operationalDate
            : ev.operationalDate;
        const high =
          prevEv.operationalDate > ev.operationalDate
            ? prevEv.operationalDate
            : ev.operationalDate;
        const gapStart = format(
          addDays(parseISO(`${low}T12:00:00Z`), 1),
          'yyyy-MM-dd'
        );
        const gapEnd = format(
          addDays(parseISO(`${high}T12:00:00Z`), -1),
          'yyyy-MM-dd'
        );
        eventCopy.gapDaysBefore = gapDays;
        eventCopy.gapRangeLabel =
          gapStart === gapEnd ? gapStart : `${gapStart} to ${gapEnd}`;
      }
    }

    mGroup.events.push(eventCopy);
  }

  return {
    machine: params.machine,
    period,
    stats,
    availableYears,
    analyticsYear: resolvedAnalyticsYear,
    monthlyHours,
    dailySeries,
    calendarMonth: resolvedCalendarMonth,
    calendarStartOffset,
    calendarDays,
    timelineYears: yearGroups,
    pagination: {
      page,
      limit,
      totalEvents: filteredEvents.length,
      shownEvents: pagedEvents.length,
      hasMore: shownCount < filteredEvents.length,
    },
    hasAnyHistoryAtAll: allEvaluated.length > 0,
  };
}

/**
 * Builds a complete, audited Excel ReportDataset for Machinery History export
 * matching displayed statistics and daily working records 1:1.
 */
export function buildMachineryHistoryReportDataset(params: {
  machine: MachineryDTO;
  records: MachineryDailyRecordDTO[];
  period?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  companyName: string;
  projectName: string;
  shiftName: string;
  generatedAtText: string;
  preparedBy: string;
}): ReportDataset {
  const history = computeMachineryHistoryView({
    machine: params.machine,
    allRecords: params.records,
    period: params.period,
    startDate: params.startDate,
    endDate: params.endDate,
    sort: 'desc',
    page: 1,
    limit: 5000,
  });

  const allEvents = history.timelineYears.flatMap((y) =>
    y.months.flatMap((m) => m.events)
  );
  const flatEntries = allEvents.flatMap((ev) => ev.entries);

  const exceptions: ReportExceptionItem[] = [];
  for (const ev of allEvents) {
    if (ev.hasIncomplete) {
      exceptions.push({
        id: `hist-inc-${ev.operationalDate}`,
        severity: 'warning',
        title: `Incomplete working record (${ev.operationalDate})`,
        detail:
          ev.entries.find((e) => e.recordStatus === 'incomplete')?.validationNote ||
          'Missing Entry, Exit, or Break 2 time bound.',
      });
    }
    if (ev.hasInvalid) {
      exceptions.push({
        id: `hist-inv-${ev.operationalDate}`,
        severity: 'blocking',
        title: `Invalid working record excluded (${ev.operationalDate})`,
        detail:
          ev.entries.find((e) => !e.isValid || e.recordStatus === 'invalid')
            ?.validationNote || 'Time sequence validation error.',
      });
    }
  }

  const rows: Array<Record<string, string | number>> = flatEntries.map((item, idx) => {
    const r = item.record;
    const isWorking = r.dailyStatus === 'working';
    const statusLabel =
      r.dailyStatus === 'working'
        ? item.recordStatus === 'complete'
          ? 'Working (Complete)'
          : item.recordStatus === 'incomplete'
            ? 'Working (Incomplete)'
            : 'Working (Invalid)'
        : r.dailyStatus === 'maintenance'
          ? 'Maintenance'
          : r.dailyStatus === 'standby'
            ? 'Standby'
            : 'Not Working';

    const noteParts: string[] = [];
    if (r.workLocation) noteParts.push(`Location: ${r.workLocation}`);
    if (r.notes) noteParts.push(r.notes);
    if (item.validationNote && item.recordStatus !== 'complete') {
      noteParts.push(item.validationNote);
    }

    return {
      seq: idx + 1,
      operationalDate: r.operationalDate,
      dayLabel: formatDayLabel(r.operationalDate),
      sessionNumber: r.sessionNumber,
      status: statusLabel,
      entryTime: isWorking && item.entryTime ? item.entryTime : '—',
      break1Time: isWorking && item.break1Time ? item.break1Time : '—',
      break2Time: isWorking && item.break2Time ? item.break2Time : '—',
      exitTime: isWorking && item.exitTime ? item.exitTime : '—',
      breakMinutes: isWorking && item.isComplete ? item.breakMinutes : '—',
      netHours:
        item.isValid && item.isComplete && item.netWorkingMinutes !== null
          ? isWorking
            ? formatMinutesToHHMM(item.netWorkingMinutes)
            : '00:00'
          : item.recordStatus === 'incomplete'
            ? 'Incomplete'
            : 'Invalid',
      decimalHours:
        item.isValid && item.isComplete && item.netWorkingMinutes !== null
          ? Number(formatMinutesToDecimalHours(item.netWorkingMinutes))
          : '—',
      driverName: item.driverDisplay || '—',
      notes: noteParts.join(' · '),
    };
  });

  const { stats } = history;
  const driverLabel =
    params.machine.driverName ||
    params.machine.defaultOperatorName ||
    'Not specified';

  return {
    reportType: 'machinery_history',
    title: `Machinery Activity History — ${params.machine.name}`,
    subtitle: `${params.machine.machineryCode} · ${params.machine.category || 'General'} · Owner: ${params.machine.owningCompany || 'ASIK'} · Driver: ${driverLabel}`,
    companyName: params.companyName,
    projectName: params.projectName,
    shiftName: params.shiftName,
    operationalDate: stats.startDate || stats.mostRecentWorkingDate || getDamascusToday(),
    dateRangeEnd: stats.endDate,
    generatedAtText: params.generatedAtText,
    preparedBy: params.preparedBy,
    filterSummary: `Period: ${stats.periodLabel}`,
    summarySheetName: 'History Summary',
    detailSheetName: 'Activity Log',
    summaryPairs: [
      {
        label: 'Total Recorded Working Days',
        value: String(stats.totalRecordedWorkingDays),
        description: 'Unique dates with valid complete working hours',
      },
      {
        label: 'Total Recorded Working Hours',
        value: formatMinutesToHHMM(stats.totalRecordedWorkingMinutes),
        description: `${formatMinutesToDecimalHours(stats.totalRecordedWorkingMinutes)} decimal hours`,
      },
      {
        label: 'Average Hours / Working Day',
        value: formatMinutesToHHMM(stats.averageWorkingMinutesPerDay),
        description: 'Total working hours divided by recorded working days',
      },
      {
        label: 'Most Recent Working Date',
        value: stats.mostRecentWorkingDate || 'None',
        description: stats.mostRecentWorkingMinutes !== null
          ? `${formatMinutesToHHMM(stats.mostRecentWorkingMinutes)} hrs recorded`
          : 'No completed working day in period',
      },
      {
        label: 'Longest Working Day',
        value: stats.longestWorkingDay
          ? `${formatMinutesToHHMM(stats.longestWorkingDay.minutes)} (${stats.longestWorkingDay.date})`
          : '—',
        description: 'Maximum net working duration on a single date',
      },
      {
        label: 'Shortest Working Day',
        value: stats.shortestWorkingDay
          ? `${formatMinutesToHHMM(stats.shortestWorkingDay.minutes)} (${stats.shortestWorkingDay.date})`
          : '—',
        description: 'Minimum net working duration on a valid working date',
      },
      {
        label: 'Recorded Entries',
        value: String(stats.totalEntriesCount),
        description: 'All saved working & non-working log rows in period',
      },
      {
        label: 'Days With Incomplete Records',
        value: String(stats.daysWithIncompleteRecords),
        description: 'Excluded from valid working totals until completed',
      },
    ],
    columns: [
      { key: 'seq', header: 'No.', width: 6, isNumeric: true, align: 'center', dataType: 'seq', numberFormat: '#,##0' },
      { key: 'operationalDate', header: 'Working Date', width: 13, align: 'center', dataType: 'date' },
      { key: 'dayLabel', header: 'Day', width: 13, align: 'center', dataType: 'text' },
      { key: 'sessionNumber', header: 'Sess.', width: 7, isNumeric: true, align: 'center', dataType: 'integer', numberFormat: '#,##0' },
      { key: 'status', header: 'Record Status', width: 20, align: 'center', dataType: 'status' },
      { key: 'entryTime', header: 'Entry', width: 9, align: 'center', dataType: 'time' },
      { key: 'break1Time', header: 'Break 1', width: 9, align: 'center', dataType: 'time' },
      { key: 'break2Time', header: 'Break 2', width: 9, align: 'center', dataType: 'time' },
      { key: 'exitTime', header: 'Exit', width: 9, align: 'center', dataType: 'time' },
      { key: 'breakMinutes', header: 'Break (m)', width: 10, isNumeric: true, align: 'center', dataType: 'integer', numberFormat: '#,##0' },
      { key: 'netHours', header: 'Net Hours', width: 12, align: 'center', dataType: 'duration_minutes' },
      { key: 'decimalHours', header: 'Decimal Hrs', width: 12, isNumeric: true, align: 'right', dataType: 'decimal', numberFormat: '0.00' },
      { key: 'driverName', header: 'Driver / Operator', width: 20, dataType: 'text' },
      { key: 'notes', header: 'Location & Notes', width: 30, dataType: 'text' },
    ],
    rows,
    groupSummary: {
      title: 'Monthly Working Hours Breakdown',
      columns: [
        { key: 'month', header: 'Month', width: 18, dataType: 'text' },
        { key: 'workingDays', header: 'Working Days', width: 14, isNumeric: true, align: 'center', dataType: 'integer', numberFormat: '#,##0' },
        { key: 'totalHHMM', header: 'Total Hours', width: 14, align: 'center', dataType: 'duration_minutes' },
        { key: 'decimalHours', header: 'Decimal Hrs', width: 14, isNumeric: true, align: 'right', dataType: 'decimal', numberFormat: '0.00' },
        { key: 'incompleteDays', header: 'Incomplete Days', width: 16, isNumeric: true, align: 'center', dataType: 'integer', numberFormat: '#,##0' },
      ],
      rows: Array.from(
        allEvents.reduce((map, ev) => {
          const cur = map.get(ev.month) ?? {
            month: ev.monthLabel,
            workingDays: 0,
            minutes: 0,
            incompleteDays: 0,
          };
          if (ev.hasValidWorking && ev.totalNetWorkingMinutes !== null) {
            cur.workingDays += 1;
            cur.minutes += ev.totalNetWorkingMinutes;
          }
          if (ev.hasIncomplete) cur.incompleteDays += 1;
          map.set(ev.month, cur);
          return map;
        }, new Map<string, { month: string; workingDays: number; minutes: number; incompleteDays: number }>())
      ).map(([, v]) => ({
        month: v.month,
        workingDays: v.workingDays,
        totalHHMM: v.workingDays > 0 ? formatMinutesToHHMM(v.minutes) : '—',
        decimalHours:
          v.workingDays > 0 ? Number(formatMinutesToDecimalHours(v.minutes)) : '—',
        incompleteDays: v.incompleteDays,
      })),
      totalsRow: {
        month: 'PERIOD TOTAL',
        workingDays: stats.totalRecordedWorkingDays,
        totalHHMM: formatMinutesToHHMM(stats.totalRecordedWorkingMinutes),
        decimalHours: Number(
          formatMinutesToDecimalHours(stats.totalRecordedWorkingMinutes)
        ),
        incompleteDays: stats.daysWithIncompleteRecords,
      },
      sumColumnKeys: ['workingDays', 'incompleteDays'],
    },
    exceptions,
    totalsRow:
      rows.length > 0
        ? {
            seq: '',
            operationalDate: 'TOTAL',
            dayLabel: `${stats.totalRecordedWorkingDays} work day(s)`,
            sessionNumber: rows.length,
            status: '',
            entryTime: '',
            break1Time: '',
            break2Time: '',
            exitTime: '',
            breakMinutes: '',
            netHours: formatMinutesToHHMM(stats.totalRecordedWorkingMinutes),
            decimalHours: Number(
              formatMinutesToDecimalHours(stats.totalRecordedWorkingMinutes)
            ),
            driverName: '',
            notes: `Average/working day: ${formatMinutesToHHMM(stats.averageWorkingMinutesPerDay)}`,
          }
        : undefined,
    includeSignatures: true,
    isEmpty: rows.length === 0,
    emptyMessage:
      rows.length === 0
        ? 'No working records have been recorded for this machinery in the selected period.'
        : undefined,
  };
}
