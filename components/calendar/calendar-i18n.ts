import { addDays, endOfMonth, format, getDay, parseISO, startOfMonth } from 'date-fns';
import type { CalendarCategoryFilter, CalendarViewMode } from '@/types/domain';

export type CalendarLocale = 'en' | 'ar';

export const CALENDAR_COPY = {
  en: {
    dir: 'ltr' as const,
    title: 'Operational Calendar',
    subtitle: 'Terminal 2 · Morning Shift (Asia/Damascus)',
    views: {
      month: 'Month',
      week: 'Week',
      day: 'Day',
      agenda: 'Agenda',
    } as Record<CalendarViewMode, string>,
    categories: {
      attendance: 'Attendance',
      distribution: 'Workforce Distribution',
      machinery: 'Machinery',
      incomplete: 'Incomplete Records',
      review: 'Requires Review',
    } as Record<CalendarCategoryFilter, string>,
    today: 'Today',
    refresh: 'Refresh',
    filters: 'Filters',
    incompleteOnly: 'Incomplete records only',
    reviewOnly: 'Needs review only',
    resetAll: 'Reset filters',
    noActivity: 'No activity record',
    noRecord: 'No record',
    present: 'Present',
    late: 'Late',
    absent: 'Absent',
    recorded: 'Recorded',
    groups: 'Groups',
    assigned: 'Assigned',
    undistributed: 'Undistributed',
    working: 'Working',
    incomplete: 'Incomplete',
    hours: 'Hours',
    timesheets: 'Timesheets',
    needsReview: 'Needs review',
    approved: 'Approved',
    reviewed: 'Reviewed',
    generated: 'Awaiting review',
    activeDaysMetric: 'Active Days',
    loggedMachineryMetric: 'Machinery Shifts',
    incompleteAlertsMetric: 'Incomplete Alerts',
    reviewDaysMetric: 'Days Needing Review',
    filteredOut: 'Filtered out',
    inspectDay: 'Inspect Day',
    openAttendance: 'Open Attendance',
    openDistribution: 'Open Distribution',
    openMachinery: 'Open Machinery',
    openTimesheets: 'Open Timesheets',
    loadMoreAgenda: 'Load older dates',
    noAgendaItems: 'No matching operational records in this date window.',
    loadingCalendar: 'Loading operational calendar...',
    loadingDay: 'Loading daily operational dossier...',
    retry: 'Retry',
    close: 'Close',
    tabs: {
      overview: 'Overview',
      attendance: 'Attendance',
      distribution: 'Distribution',
      machinery: 'Machinery',
      timesheets: 'Timesheets',
    },
    sections: {
      attendance: 'Workforce & Attendance',
      distribution: 'Workforce Distribution',
      machinery: 'Machinery Activity',
      exceptions: 'Incomplete Records & Exceptions',
      review: 'Review & Closure Status',
    },
    noExceptions: 'No unresolved operational exceptions on this date.',
    missingModulePermission: 'Hidden (insufficient permission)',
    weekdaysShort: ['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
  },
  ar: {
    dir: 'rtl' as const,
    title: 'التقويم التشغيلي',
    subtitle: 'مطار دمشق · الصالة الثانية · الوردية الصباحية',
    views: {
      month: 'شهر',
      week: 'أسبوع',
      day: 'يوم',
      agenda: 'الأجندة',
    } as Record<CalendarViewMode, string>,
    categories: {
      attendance: 'الحضور والدوام',
      distribution: 'توزيع العمال',
      machinery: 'الآليات',
      incomplete: 'سجلات غير مكتملة',
      review: 'يتطلب مراجعة',
    } as Record<CalendarCategoryFilter, string>,
    today: 'اليوم',
    refresh: 'تحديث',
    filters: 'تصفية',
    incompleteOnly: 'السجلات غير المكتملة فقط',
    reviewOnly: 'السجلات بانتظار المراجعة فقط',
    resetAll: 'إعادة ضبط التصفية',
    noActivity: 'لا توجد سجلات نشاط',
    noRecord: 'لا يوجد سجل',
    present: 'حاضر',
    late: 'متأخر',
    absent: 'غائب',
    recorded: 'مسجل',
    groups: 'مجموعات',
    assigned: 'موزع',
    undistributed: 'غير موزع',
    working: 'قيد العمل',
    incomplete: 'غير مكتمل',
    hours: 'ساعات',
    timesheets: 'كشوف أسبوعية',
    needsReview: 'يتطلب مراجعة',
    approved: 'معتمد',
    reviewed: 'مراجع',
    generated: 'بانتظار المراجعة',
    activeDaysMetric: 'أيام النشاط',
    loggedMachineryMetric: 'سجلات الآليات',
    incompleteAlertsMetric: 'سجلات غير مكتملة',
    reviewDaysMetric: 'أيام تحتاج مراجعة',
    filteredOut: 'مستبعد بالتصفية',
    inspectDay: 'تفاصيل اليوم',
    openAttendance: 'فتح الحضور',
    openDistribution: 'فتح التوزيع',
    openMachinery: 'فتح الآليات',
    openTimesheets: 'فتح الكشوف',
    loadMoreAgenda: 'تحميل تواريخ أقدم',
    noAgendaItems: 'لا توجد سجلات تشغيلية مطابقة ضمن هذه الفترة الزمنية.',
    loadingCalendar: 'جارٍ تحميل التقويم التشغيلي...',
    loadingDay: 'جارٍ تحميل تفاصيل اليوم التشغيلي...',
    retry: 'إعادة المحاولة',
    close: 'إغلاق',
    tabs: {
      overview: 'ملخص',
      attendance: 'الحضور',
      distribution: 'التوزيع',
      machinery: 'الآليات',
      timesheets: 'الكشوف',
    },
    sections: {
      attendance: 'القوى العاملة والحضور',
      distribution: 'توزيع العمال على المجموعات',
      machinery: 'نشاط الآليات وساعات العمل',
      exceptions: 'السجلات غير المكتملة والتنبيهات',
      review: 'حالة المراجعة والاعتماد',
    },
    noExceptions: 'لا توجد تنبيهات أو سجلات غير مكتملة في هذا التاريخ.',
    missingModulePermission: 'مخفي لعدم توفر الصلاحية',
    weekdaysShort: [
      'السبت',
      'الأحد',
      'الإثنين',
      'الثلاثاء',
      'الأربعاء',
      'الخميس',
      'الجمعة',
    ],
  },
} as const;

export function formatMinutesToHHMM(minutes: number | null | undefined): string {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes < 0) {
    return '—';
  }
  const hrs = Math.floor(minutes / 60);
  const mins = Math.round(minutes % 60);
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

export function formatCalendarMonthHeading(
  anchorDateStr: string,
  locale: CalendarLocale
): string {
  const d = parseISO(`${anchorDateStr}T12:00:00Z`);
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-SY' : 'en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(d);
}

export function formatCalendarFullDate(
  dateStr: string,
  locale: CalendarLocale
): string {
  const d = parseISO(`${dateStr}T12:00:00Z`);
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-SY' : 'en-US', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(d);
}

export function formatCalendarCompactDate(
  dateStr: string,
  locale: CalendarLocale
): string {
  const d = parseISO(`${dateStr}T12:00:00Z`);
  return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-SY' : 'en-US', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(d);
}

/**
 * Returns the Saturday-aligned calendar month grid covering the month containing anchorDateStr.
 * Safe against local browser timezone offsets and handles leap years/rollovers cleanly.
 */
export function getMonthGridBounds(anchorDateStr: string): {
  monthKey: string;
  monthStart: string;
  monthEnd: string;
  gridStart: string;
  gridEnd: string;
} {
  const anchor = parseISO(`${anchorDateStr}T12:00:00Z`);
  const mStart = startOfMonth(anchor);
  const mEnd = endOfMonth(anchor);

  // JS getDay(): 0=Sun..6=Sat. We want Saturday (6) as column index 0.
  const startOffset = (getDay(mStart) + 1) % 7;
  const gStart = addDays(mStart, -startOffset);

  const endOffset = (getDay(mEnd) + 1) % 7;
  const trailingDays = 6 - endOffset;
  const gEnd = addDays(mEnd, trailingDays);

  return {
    monthKey: format(mStart, 'yyyy-MM'),
    monthStart: format(mStart, 'yyyy-MM-dd'),
    monthEnd: format(mEnd, 'yyyy-MM-dd'),
    gridStart: format(gStart, 'yyyy-MM-dd'),
    gridEnd: format(gEnd, 'yyyy-MM-dd'),
  };
}

export function shiftCalendarMonth(anchorDateStr: string, deltaMonths: number): string {
  const [yStr, mStr] = anchorDateStr.split('-');
  const year = Number(yStr);
  const monthIdx = Number(mStr) - 1 + deltaMonths;
  const target = new Date(Date.UTC(year, monthIdx, 1, 12, 0, 0));
  return format(target, 'yyyy-MM-dd');
}
