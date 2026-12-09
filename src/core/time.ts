import { toWesternDigits } from './arabic.ts';

export type HHmm = string;
export type DateKey = string;

export function parseTimeInput(input: string): HHmm | null {
  if (!input) return null;
  const s = toWesternDigits(input).trim();
  const match = s.match(/^(\d{1,2})\s*[:.]\s*(\d{1,2})$/);
  if (match) {
    const hh = Number(match[1]);
    const mm = Number(match[2]);
    if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
      return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
    }
    return null;
  }
  const plain = s.match(/^(\d{1,2})$/);
  if (plain) {
    const hh = Number(plain[1]);
    if (hh >= 0 && hh <= 23) {
      return `${String(hh).padStart(2, '0')}:00`;
    }
  }
  const threeOrFour = s.match(/^(\d{1,2})(\d{2})$/);
  if (threeOrFour) {
    const hh = Number(threeOrFour[1]);
    const mm = Number(threeOrFour[2]);
    if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
      return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
    }
  }
  return null;
}

export function toMinutes(t: HHmm): number {
  const parsed = parseTimeInput(t);
  if (!parsed) return 0;
  const [hh, mm] = parsed.split(':').map(Number);
  return hh * 60 + mm;
}

export function fromMinutes(m: number): HHmm {
  const normalized = ((Math.round(m) % 1440) + 1440) % 1440;
  const hh = Math.floor(normalized / 60);
  const mm = normalized % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function formatDuration(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  if (h === 0) return `${m} د`;
  if (m === 0) return `${h} س`;
  return `${h} س ${m} د`;
}

export function todayDamascus(now: Date = new Date()): DateKey {
  // Asia/Damascus UTC+3
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Damascus',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(now);
}

export function addDays(date: DateKey, delta: number): DateKey {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return dt.toISOString().slice(0, 10);
}

const WEEKDAYS_AR = [
  'الأحد',
  'الاثنين',
  'الثلاثاء',
  'الأربعاء',
  'الخميس',
  'الجمعة',
  'السبت',
];

export function weekdayAr(date: DateKey): string {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return WEEKDAYS_AR[dt.getUTCDay()] ?? '';
}

export function isFriday(date: DateKey): boolean {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCDay() === 5;
}

export function diffDays(from: DateKey, to: DateKey): number {
  const [y1, m1, d1] = from.split('-').map(Number);
  const [y2, m2, d2] = to.split('-').map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((t2 - t1) / 86400000);
}

export function isDateKey(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function durationMinutes(start: HHmm, end: HHmm, overnight = false): number {
  const s = toMinutes(start);
  let e = toMinutes(end);
  if (e < s && overnight) e += 1440;
  return Math.max(0, e - s);
}

export function roundMinutes(
  minutes: number,
  rule: 'none' | 'nearest_5' | 'nearest_15' | 'floor_15' | 'ceil_15' = 'none'
): number {
  const safe = Math.max(0, Math.round(minutes));
  if (rule === 'none') return safe;
  if (rule === 'nearest_5') return Math.round(safe / 5) * 5;
  if (rule === 'nearest_15') return Math.round(safe / 15) * 15;
  if (rule === 'floor_15') return Math.floor(safe / 15) * 15;
  if (rule === 'ceil_15') return Math.ceil(safe / 15) * 15;
  return safe;
}

