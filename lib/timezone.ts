import { addDays, format, parseISO, startOfWeek } from 'date-fns';
import { formatInTimeZone, toZonedTime } from 'date-fns-tz';

export const OPERATIONAL_TIMEZONE = 'Asia/Damascus';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Returns today's operational date (YYYY-MM-DD) in Asia/Damascus local time.
 */
export function getDamascusToday(referenceDate: Date = new Date()): string {
  return formatInTimeZone(referenceDate, OPERATIONAL_TIMEZONE, 'yyyy-MM-dd');
}

/**
 * Formats an instant into a readable Asia/Damascus timestamp string.
 */
export function formatDamascusTimestamp(date: Date | string = new Date()): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  return formatInTimeZone(d, OPERATIONAL_TIMEZONE, 'yyyy-MM-dd HH:mm:ss zzz');
}

/**
 * Formats an instant into a compact human-readable Asia/Damascus date & time string.
 */
export function formatDateTimeDamascus(date: Date | string): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return '—';
  return formatInTimeZone(d, OPERATIONAL_TIMEZONE, 'yyyy-MM-dd HH:mm');
}

/**
 * Validates that a string is a real YYYY-MM-DD calendar date.
 */
export function isValidDateString(dateStr: string): boolean {
  if (!DATE_RE.test(dateStr)) return false;
  const [y, m, d] = dateStr.split('-').map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d));
  return (
    utc.getUTCFullYear() === y &&
    utc.getUTCMonth() === m - 1 &&
    utc.getUTCDate() === d
  );
}

/**
 * Shifts a YYYY-MM-DD operational date by deltaDays without local-timezone drift.
 */
export function shiftDateString(dateStr: string, deltaDays: number): string {
  if (!isValidDateString(dateStr)) {
    throw new Error(`Invalid operational date: ${dateStr}`);
  }
  const parsed = parseISO(`${dateStr}T12:00:00Z`);
  return format(addDays(parsed, deltaDays), 'yyyy-MM-dd');
}

/**
 * Returns the 7-day operational week (Saturday-Friday or Monday-Sunday).
 * Standard engineering week in Syria starts on Saturday (weekStartsOn: 6).
 */
export function getWeekDates(
  anchorDateStr: string,
  weekStartsOn: 0 | 1 | 6 = 6
): { weekStartDate: string; weekEndDate: string; dates: string[] } {
  if (!isValidDateString(anchorDateStr)) {
    throw new Error(`Invalid operational date: ${anchorDateStr}`);
  }
  const anchor = parseISO(`${anchorDateStr}T12:00:00Z`);
  const start = startOfWeek(anchor, { weekStartsOn });
  const dates: string[] = [];
  for (let i = 0; i < 7; i++) {
    dates.push(format(addDays(start, i), 'yyyy-MM-dd'));
  }
  return {
    weekStartDate: dates[0],
    weekEndDate: dates[6],
    dates,
  };
}

/**
 * Formats YYYY-MM-DD into a readable day label in English (e.g., "Sat, Dec 12").
 */
export function formatDayLabel(dateStr: string): string {
  if (!isValidDateString(dateStr)) return dateStr;
  const parsed = parseISO(`${dateStr}T12:00:00Z`);
  const zoned = toZonedTime(parsed, 'UTC');
  return format(zoned, 'EEE, MMM dd');
}
