import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { addDays, DateKey } from '../core/time.ts';
import { Button, Chip, SheetOrDialog } from './ui/index.ts';

export interface CalendarDayMeta {
  state: 'draft' | 'entered' | 'closed' | 'reopened';
  presentCount: number;
  warningsCount: number;
}

interface DateNavigatorProps {
  date: DateKey;
  today: DateKey;
  maxFutureDays?: number;
  dayState: 'draft' | 'entered' | 'closed' | 'reopened';
  calendarSummary?: Record<string, CalendarDayMeta>;
  hasUnsavedDraft?: boolean;
  onChangeDate: (nextDate: DateKey) => void;
}

const WEEKDAYS_AR = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const MONTHS_AR = [
  'كانون الثاني',
  'شباط',
  'آذار',
  'نيسان',
  'أيار',
  'حزيران',
  'تموز',
  'آب',
  'أيلول',
  'تشرين الأول',
  'تشرين الثاني',
  'كانون الأول',
];

function formatArabicWeekday(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return WEEKDAYS_AR[dt.getUTCDay()] ?? '';
}

const DAY_STATE_LABEL: Record<string, string> = {
  draft: 'مسودة',
  entered: 'قيد الإدخال',
  closed: 'مغلق ومعتمد',
  reopened: 'معاد فتحه',
};

const DAY_STATE_TONE: Record<string, 'neutral' | 'info' | 'success' | 'warning'> = {
  draft: 'neutral',
  entered: 'info',
  closed: 'success',
  reopened: 'warning',
};

function dotColor(meta?: CalendarDayMeta): string {
  if (!meta) return 'var(--separator-strong)';
  if (meta.warningsCount > 0) return 'var(--danger)';
  if (meta.state === 'closed') return 'var(--success)';
  if (meta.state === 'reopened') return 'var(--warning)';
  return 'var(--info)';
}

export const DateNavigator: React.FC<DateNavigatorProps> = ({
  date,
  today,
  maxFutureDays = 1,
  dayState,
  calendarSummary = {},
  hasUnsavedDraft = false,
  onChangeDate,
}) => {
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [viewMonth, setViewMonth] = useState(() => date.slice(0, 7));
  const [pendingConfirmDate, setPendingConfirmDate] = useState<DateKey | null>(null);
  const longPressTimer = useRef<number | null>(null);

  const maxAllowedDate = useMemo(() => addDays(today, maxFutureDays), [today, maxFutureDays]);

  useEffect(() => {
    setViewMonth(date.slice(0, 7));
  }, [date]);

  const requestDateChange = (target: DateKey) => {
    if (target > maxAllowedDate || target === date) return;
    if (hasUnsavedDraft) {
      setPendingConfirmDate(target);
      return;
    }
    onChangeDate(target);
    setCalendarOpen(false);
  };

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === 'ArrowRight') {
        e.preventDefault();
        requestDateChange(addDays(date, e.shiftKey ? -7 : -1));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        requestDateChange(addDays(date, e.shiftKey ? 7 : 1));
      } else if (e.key === 't' || e.key === 'T') {
        e.preventDefault();
        requestDateChange(today);
      } else if (e.key === 'PageUp') {
        e.preventDefault();
        requestDateChange(addDays(date, -7));
      } else if (e.key === 'PageDown') {
        e.preventDefault();
        requestDateChange(addDays(date, 7));
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  });

  const startHold = (delta: number) => {
    if (longPressTimer.current) window.clearTimeout(longPressTimer.current);
    longPressTimer.current = window.setTimeout(() => {
      requestDateChange(addDays(date, delta * 7));
      longPressTimer.current = null;
    }, 520);
  };

  const endHold = () => {
    if (longPressTimer.current) {
      window.clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  };

  const weekStrip = useMemo(
    () => [-3, -2, -1, 0, 1, 2, 3].map((offset) => addDays(date, offset)),
    [date]
  );

  const lastUnclosedDate = useMemo(() => {
    const keys = Object.keys(calendarSummary).sort().reverse();
    return keys.find((k) => k <= maxAllowedDate && calendarSummary[k].state !== 'closed') ?? null;
  }, [calendarSummary, maxAllowedDate]);

  const firstWarningDate = useMemo(() => {
    const keys = Object.keys(calendarSummary).sort();
    return keys.find((k) => calendarSummary[k].warningsCount > 0) ?? null;
  }, [calendarSummary]);

  const monthGrid = useMemo(() => {
    const [y, m] = viewMonth.split('-').map(Number);
    const firstDay = new Date(Date.UTC(y, m - 1, 1));
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const startWeekday = firstDay.getUTCDay();
    const cells: (DateKey | null)[] = [];
    for (let i = 0; i < startWeekday; i++) cells.push(null);
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push(`${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
    }
    return { year: y, month: m, cells };
  }, [viewMonth]);

  const shiftMonth = (delta: number) => {
    const [y, m] = viewMonth.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1 + delta, 1));
    setViewMonth(`${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`);
  };

  const canGoNext = addDays(date, 1) <= maxAllowedDate;

  return (
    <>
      <div className="flex items-center gap-2">
        {/* Thin Glass Date Capsule (RTL: Right = Prev, Left = Next) */}
        <div
          style={{
            backgroundColor: 'var(--surface-2)',
            borderColor: 'var(--line)',
          }}
          className="rounded-full inline-flex items-center border p-0.5 h-[36px]"
        >
          <button
            type="button"
            title="اليوم السابق (Shift أو ضغط مطول = أسبوع سابق)"
            aria-label="اليوم السابق"
            onClick={(e) => requestDateChange(addDays(date, e.shiftKey ? -7 : -1))}
            onMouseDown={() => startHold(-1)}
            onMouseUp={endHold}
            onMouseLeave={endHold}
            onTouchStart={() => startHold(-1)}
            onTouchEnd={endHold}
            className="h-[30px] w-[30px] rounded-full flex items-center justify-center text-[color:var(--text-2)] hover:bg-[color:var(--surface-3)] transition-colors touch-target-hit"
          >
            <ChevronRight className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setCalendarOpen(true)}
            aria-label={`${formatArabicWeekday(date)} ${date.replace(/-/g, '/')} — فتح التقويم`}
            title="فتح التقويم"
            className="h-[30px] px-2.5 rounded-full flex items-center gap-1.5 text-[length:var(--text-caption)] font-medium text-[color:var(--text)] hover:bg-[color:var(--surface)] transition-colors whitespace-nowrap touch-target-hit"
          >
            <Calendar className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
            <span>{formatArabicWeekday(date)}</span>
            <bdi className="font-mono tabular-nums">{date.replace(/-/g, '/')}</bdi>
            <ChevronDown className="w-3 h-3 text-[color:var(--text-3)]" />
          </button>

          <button
            type="button"
            disabled={!canGoNext}
            title="اليوم التالي (Shift أو ضغط مطول = أسبوع تالٍ)"
            aria-label="اليوم التالي"
            onClick={(e) => requestDateChange(addDays(date, e.shiftKey ? 7 : 1))}
            onMouseDown={() => startHold(1)}
            onMouseUp={endHold}
            onMouseLeave={endHold}
            onTouchStart={() => startHold(1)}
            onTouchEnd={endHold}
            className="h-[30px] w-[30px] rounded-full flex items-center justify-center text-[color:var(--text-2)] hover:bg-[color:var(--surface)] disabled:opacity-35 disabled:pointer-events-none transition-colors touch-target-hit"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
        </div>

        {date !== today && (
          <Button size="sm" variant="secondary" onClick={() => requestDateChange(today)}>
            اليوم
          </Button>
        )}

        <div className="hidden lg:flex">
          <Chip tone={DAY_STATE_TONE[dayState] ?? 'neutral'} dot>
            {DAY_STATE_LABEL[dayState] ?? dayState}
          </Chip>
        </div>
      </div>

      {/* Calendar Modal */}
      <SheetOrDialog
        open={calendarOpen}
        onOpenChange={setCalendarOpen}
        title="التنقل بالتقويم"
        size="md"
      >
        <div className="space-y-4">
          {/* 7-day strip */}
          <div>
            <p className="text-[length:var(--text-caption)] text-[color:var(--text-3)] mb-2">
              شريط الأيام السبعة المحيطة
            </p>
            <div className="grid grid-cols-7 gap-1">
              {weekStrip.map((d) => {
                const disabled = d > maxAllowedDate;
                const meta = calendarSummary[d];
                const active = d === date;
                return (
                  <button
                    key={d}
                    type="button"
                    disabled={disabled}
                    onClick={() => requestDateChange(d)}
                    style={
                      active
                        ? {
                            backgroundColor: 'var(--accent-solid)',
                            color: 'var(--accent-solid-fg)',
                            borderColor: 'transparent',
                          }
                        : {
                            backgroundColor: 'var(--surface-2)',
                            borderColor: 'var(--line)',
                            color: 'var(--text)',
                          }
                    }
                    className="squircle-md py-2 px-1 border text-center min-h-[52px] flex flex-col items-center justify-center gap-1 transition-colors disabled:opacity-35"
                  >
                    <span className="text-[10px] opacity-80">
                      {formatArabicWeekday(d).slice(0, 5)}
                    </span>
                    <bdi className="text-[length:var(--text-caption)] font-mono font-semibold tabular-nums">
                      {d.slice(8)}
                    </bdi>
                    {meta && (
                      <span
                        className="w-1.5 h-1.5 rounded-full"
                        style={{ backgroundColor: active ? 'var(--accent-fg)' : dotColor(meta) }}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Quick jumps */}
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="secondary" onClick={() => requestDateChange(today)}>
              القفز لليوم (<bdi>{today}</bdi>)
            </Button>
            {lastUnclosedDate && (
              <Button size="sm" variant="secondary" onClick={() => requestDateChange(lastUnclosedDate)}>
                آخر يوم غير مغلق (<bdi>{lastUnclosedDate}</bdi>)
              </Button>
            )}
            {firstWarningDate && (
              <Button size="sm" variant="destructive" onClick={() => requestDateChange(firstWarningDate)}>
                أول يوم به تحذيرات (<bdi>{firstWarningDate}</bdi>)
              </Button>
            )}
          </div>

          {/* Month Grid */}
          <div>
            <div className="flex items-center justify-between mb-3">
              <Button
                variant="icon"
                size="sm"
                onClick={() => shiftMonth(-1)}
                aria-label="الشهر السابق"
              >
                <ChevronRight className="w-4 h-4" />
              </Button>
              <span className="text-[length:var(--text-body)] font-semibold text-[color:var(--text)]">
                {MONTHS_AR[monthGrid.month - 1]}{' '}
                <bdi className="font-mono tabular-nums">{monthGrid.year}</bdi>
              </span>
              <Button
                variant="icon"
                size="sm"
                onClick={() => shiftMonth(1)}
                aria-label="الشهر التالي"
              >
                <ChevronLeft className="w-4 h-4" />
              </Button>
            </div>

            <div className="grid grid-cols-7 gap-1 text-center text-[length:var(--text-caption)] text-[color:var(--text-3)] mb-1">
              {WEEKDAYS_AR.map((w) => (
                <div key={w} className="py-1">
                  {w.slice(0, 4)}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-1">
              {monthGrid.cells.map((cellDate, idx) => {
                if (!cellDate) return <div key={idx} />;
                const disabled = cellDate > maxAllowedDate;
                const meta = calendarSummary[cellDate];
                const active = cellDate === date;
                const isToday = cellDate === today;
                return (
                  <button
                    key={cellDate}
                    type="button"
                    disabled={disabled}
                    onClick={() => requestDateChange(cellDate)}
                    style={
                      active
                        ? {
                            backgroundColor: 'var(--accent-solid)',
                            color: 'var(--accent-solid-fg)',
                            borderColor: 'transparent',
                          }
                        : isToday
                        ? {
                            backgroundColor: 'var(--accent-soft)',
                            color: 'var(--accent)',
                            borderColor: 'var(--accent-500)',
                          }
                        : {
                            backgroundColor: 'var(--surface-2)',
                            borderColor: 'var(--line)',
                            color: 'var(--text)',
                          }
                    }
                    className="squircle-sm h-10 border text-[length:var(--text-caption)] font-mono tabular-nums flex flex-col items-center justify-center gap-0.5 transition-colors disabled:opacity-30 disabled:pointer-events-none"
                  >
                    <span>{Number(cellDate.slice(8))}</span>
                    {meta && (
                      <span
                        className="w-1.5 h-1.5 rounded-full"
                        style={{ backgroundColor: active ? 'var(--accent-solid-fg)' : dotColor(meta) }}
                      />
                    )}
                  </button>
                );
              })}
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-3 text-[length:var(--text-caption)] text-[color:var(--text-3)]">
              <Chip tone="success" dot>
                مغلق
              </Chip>
              <Chip tone="info" dot>
                قيد الإدخال
              </Chip>
              <Chip tone="warning" dot>
                معاد فتحه
              </Chip>
              <Chip tone="danger" dot>
                تنبيهات حضور
              </Chip>
            </div>
          </div>
        </div>
      </SheetOrDialog>

      {/* Unsaved Draft Confirmation */}
      <SheetOrDialog
        open={Boolean(pendingConfirmDate)}
        onOpenChange={(next) => {
          if (!next) setPendingConfirmDate(null);
        }}
        title="مسودة غير محفوظة"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setPendingConfirmDate(null)}>
              البقاء هنا
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                const target = pendingConfirmDate!;
                setPendingConfirmDate(null);
                setCalendarOpen(false);
                onChangeDate(target);
              }}
            >
              نعم، انتقل
            </Button>
          </>
        }
      >
        <p className="text-[length:var(--text-body)] text-[color:var(--text-2)]">
          يوجد نص ملصوق أو تعديل قيد التحرير لهذا اليوم. هل تريد الانتقال إلى{' '}
          <bdi className="font-mono font-semibold text-[color:var(--text)]">
            {pendingConfirmDate}
          </bdi>{' '}
          مع الاحتفاظ بالمسودة تلقائياً؟
        </p>
      </SheetOrDialog>
    </>
  );
};
