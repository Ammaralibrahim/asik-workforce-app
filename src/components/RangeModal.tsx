import React, { useEffect, useState } from 'react';
import { Clock, Plus, ShieldAlert, Trash2 } from 'lucide-react';
import type { AttendanceOverride, BreakItem } from '../core/attendance-calc.ts';
import { durationMinutes, formatDuration, toMinutes } from '../core/time.ts';
import { TimeModal } from './TimeModal.tsx';
import {
  Button,
  Chip,
  GroupedRow,
  GroupedSection,
  Input,
  SegmentedControl,
  Select,
  SheetOrDialog,
} from './ui/index.ts';

interface RangeModalProps {
  open: boolean;
  workerName: string;
  initialTab?: 'ranges' | 'manual_hours' | 'override';
  initialBreaks: BreakItem[];
  initialManualMinutes?: number;
  initialManualReason?: string;
  initialOverrides: AttendanceOverride[];
  breakKinds: { code: string; label: string; defaultCounted: boolean }[];
  onSaveRanges: (breaks: BreakItem[]) => Promise<void> | void;
  onSaveManualHours: (minutes: number | null, reason: string) => Promise<void> | void;
  onSaveOverride: (override: AttendanceOverride) => Promise<void> | void;
  onClose: () => void;
}

const PRESET_DURATIONS = [15, 30, 45, 60];

function addMinsToHHmm(hhmm: string, mins: number): string {
  const total = (toMinutes(hhmm) + mins) % 1440;
  const hh = String(Math.floor(total / 60)).padStart(2, '0');
  const mm = String(total % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export const RangeModal: React.FC<RangeModalProps> = ({
  open,
  workerName,
  initialTab = 'ranges',
  initialBreaks,
  initialManualMinutes,
  initialManualReason,
  initialOverrides,
  breakKinds,
  onSaveRanges,
  onSaveManualHours,
  onSaveOverride,
  onClose,
}) => {
  const [tab, setTab] = useState<'ranges' | 'manual_hours' | 'override'>(initialTab);
  const [breaks, setBreaks] = useState<BreakItem[]>(initialBreaks);

  const [newStart, setNewStart] = useState('12:00');
  const [newEnd, setNewEnd] = useState('13:00');
  const [newKind, setNewKind] = useState(breakKinds[0]?.code ?? 'lunch');
  const [newCounted, setNewCounted] = useState(false);
  const [pickingFor, setPickingFor] = useState<'start' | 'end' | null>(null);

  const [manualHoursText, setManualHoursText] = useState('8');
  const [manualReason, setManualReason] = useState('');

  const [ovField, setOvField] = useState<AttendanceOverride['field']>('netMinutes');
  const [ovValue, setOvValue] = useState('480');
  const [ovReason, setOvReason] = useState('');

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setBreaks(initialBreaks);
      setManualHoursText(
        initialManualMinutes !== undefined
          ? String(Math.round((initialManualMinutes / 60) * 100) / 100)
          : '8'
      );
      setManualReason(initialManualReason ?? '');
      setOvReason('');
    }
  }, [open, initialTab, initialBreaks, initialManualMinutes, initialManualReason]);

  const liveMins = newStart && newEnd ? durationMinutes(newStart, newEnd, true) : 0;

  const addBreakItem = () => {
    setBreaks([...breaks, { start: newStart, end: newEnd, kind: newKind, countedAsWork: newCounted }]);
  };

  return (
    <>
      <SheetOrDialog
        open={open}
        onOpenChange={(next) => {
          if (!next) onClose();
        }}
        title={workerName}
        description="إدارة النطاقات الزمنية، الساعات المباشرة، والتجاوزات المبررة"
        size="lg"
        footer={
          tab === 'ranges' ? (
            <>
              <Button variant="secondary" onClick={onClose}>
                إلغاء
              </Button>
              <Button
                variant="primary"
                onClick={async () => {
                  await onSaveRanges(breaks);
                  onClose();
                }}
              >
                حفظ النطاقات
              </Button>
            </>
          ) : tab === 'manual_hours' ? (
            <div className="w-full flex items-center justify-between gap-2">
              {initialManualMinutes !== undefined ? (
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={async () => {
                    await onSaveManualHours(null, '');
                    onClose();
                  }}
                >
                  إلغاء الساعات المباشرة
                </Button>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <Button variant="secondary" onClick={onClose}>
                  إلغاء
                </Button>
                <Button
                  variant="primary"
                  disabled={!manualReason.trim() || Number.isNaN(Number(manualHoursText))}
                  onClick={async () => {
                    const mins = Math.round(Number(manualHoursText) * 60);
                    await onSaveManualHours(mins, manualReason.trim());
                    onClose();
                  }}
                >
                  اعتماد الساعات المباشرة
                </Button>
              </div>
            </div>
          ) : (
            <>
              <Button variant="secondary" onClick={onClose}>
                إلغاء
              </Button>
              <Button
                variant="primary"
                disabled={!ovValue.trim() || ovReason.trim().length < 2}
                onClick={async () => {
                  await onSaveOverride({
                    field: ovField,
                    value: ovValue.trim(),
                    reason: ovReason.trim(),
                    byUserId: 'self',
                    at: new Date().toISOString(),
                  });
                  onClose();
                }}
              >
                <ShieldAlert className="w-4 h-4" />
                تسجيل التجاوز المبرر
              </Button>
            </>
          )
        }
      >
        <div className="space-y-4">
          <SegmentedControl
            value={tab}
            onChange={setTab}
            className="w-full justify-between"
            options={[
              { id: 'ranges', label: 'نطاقات «من … إلى …»' },
              { id: 'manual_hours', label: 'ساعات مباشر' },
              { id: 'override', label: 'تجاوز مبرر' },
            ]}
          />

          {tab === 'ranges' && (
            <div className="space-y-4">
              <GroupedSection title="إضافة نطاق جديد">
                <div className="p-3.5 space-y-3">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 items-end">
                    <div className="space-y-1">
                      <span className="block text-[length:var(--text-footnote)] font-medium text-[color:var(--text-2)]">
                        من الساعة
                      </span>
                      <Button
                        variant="secondary"
                        className="w-full font-mono"
                        onClick={() => setPickingFor('start')}
                      >
                        <bdi>{newStart}</bdi>
                      </Button>
                    </div>

                    <div className="space-y-1">
                      <span className="block text-[length:var(--text-footnote)] font-medium text-[color:var(--text-2)]">
                        إلى الساعة
                      </span>
                      <Button
                        variant="secondary"
                        className="w-full font-mono"
                        onClick={() => setPickingFor('end')}
                      >
                        <bdi>{newEnd}</bdi>
                      </Button>
                    </div>

                    <Select
                      label="النوع"
                      value={newKind}
                      onChange={(code) => {
                        setNewKind(code);
                        const def = breakKinds.find((b) => b.code === code);
                        if (def) setNewCounted(def.defaultCounted);
                      }}
                      options={breakKinds.map((bk) => ({
                        value: bk.code,
                        label: bk.label,
                      }))}
                    />

                    <label className="h-[var(--control-h)] px-2 inline-flex items-center gap-2 text-[length:var(--text-footnote)] text-[color:var(--text)] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={newCounted}
                        onChange={(e) => setNewCounted(e.target.checked)}
                      />
                      <span>تُحتسب ضمن الدوام</span>
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[length:var(--text-caption)] text-[color:var(--text-3)]">
                        مدد جاهزة:
                      </span>
                      {PRESET_DURATIONS.map((m) => (
                        <Chip
                          key={m}
                          onClick={() => setNewEnd(addMinsToHHmm(newStart, m))}
                          selected={liveMins === m}
                        >
                          +{m} د
                        </Chip>
                      ))}
                      <Chip tone="accent" dot>المدة: {formatDuration(liveMins)}</Chip>
                    </div>
                    <Button variant="secondary" size="sm" onClick={addBreakItem}>
                      <Plus className="w-3.5 h-3.5" />
                      إضافة النطاق
                    </Button>
                  </div>
                </div>
              </GroupedSection>

              <GroupedSection title={`النطاقات المسجلة (${breaks.length})`}>
                {breaks.length === 0 ? (
                  <p className="py-5 text-center text-[length:var(--text-caption)] text-[color:var(--text-3)]">
                    لا توجد استراحات أو توقفات مسجلة لهذا العامل.
                  </p>
                ) : (
                  breaks.map((b, idx) => {
                    const kindLabel = breakKinds.find((k) => k.code === b.kind)?.label ?? b.kind;
                    const mins = b.end ? durationMinutes(b.start, b.end, true) : 0;
                    return (
                      <GroupedRow
                        key={idx}
                        icon={<Clock className="w-4 h-4" />}
                        title={
                          <span className="font-mono tabular-nums">
                            <bdi>
                              {b.start} → {b.end ?? '--'}
                            </bdi>{' '}
                            · {kindLabel}
                          </span>
                        }
                        subtitle={formatDuration(mins)}
                        value={
                          <div className="flex items-center gap-2">
                            <Chip tone={b.countedAsWork ? 'success' : 'warning'}>
                              {b.countedAsWork ? 'محتسبة' : 'مستثناة'}
                            </Chip>
                            <Button
                              variant="icon"
                              size="sm"
                              onClick={() => setBreaks(breaks.filter((_, i) => i !== idx))}
                              aria-label="حذف النطاق"
                            >
                              <Trash2 className="w-3.5 h-3.5" style={{ color: 'var(--danger)' }} />
                            </Button>
                          </div>
                        }
                      />
                    );
                  })
                )}
              </GroupedSection>
            </div>
          )}

          {tab === 'manual_hours' && (
            <div className="space-y-4">
              <p className="text-[length:var(--text-footnote)] text-[color:var(--text-2)]">
                استخدم هذا الخيار عندما لا تتوفر ساعات الدخول والخروج بدقة ولكن يُعرف إجمالي ساعات العمل الصافية.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label="إجمالي الساعات الصافية (ساعة)"
                  type="number"
                  step="0.25"
                  min="0"
                  max="24"
                  dir="ltr"
                  value={manualHoursText}
                  onChange={(e) => setManualHoursText(e.target.value)}
                />
                <Input
                  label="السبب (إلزامي للتدقيق)"
                  required
                  value={manualReason}
                  onChange={(e) => setManualReason(e.target.value)}
                  placeholder="مثال: دوام موقع خارجي بدون ساعة دخول"
                />
              </div>
            </div>
          )}

          {tab === 'override' && (
            <div className="space-y-4">
              {initialOverrides.length > 0 && (
                <GroupedSection title="التجاوزات السابقة المسجلة">
                  {initialOverrides.map((ov, i) => (
                    <GroupedRow
                      key={i}
                      title={`${ov.field} = ${ov.value}`}
                      subtitle={ov.reason}
                      value={<Chip tone="warning">تجاوز</Chip>}
                    />
                  ))}
                </GroupedSection>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Select
                  label="الحقل المستهدف بالتجاوز"
                  value={ovField}
                  onChange={(v) => setOvField(v as AttendanceOverride['field'])}
                  options={[
                    { value: 'netMinutes', label: 'الدقائق الصافية المحتسبة (بالدقيقة)' },
                    { value: 'dayType', label: 'نوع اليوم لهذا العامل' },
                    { value: 'statusEffect', label: 'تأثير الحالة التشغيلي' },
                  ]}
                />
                <Input
                  label="القيمة الجديدة"
                  dir="ltr"
                  value={ovValue}
                  onChange={(e) => setOvValue(e.target.value)}
                  placeholder={ovField === 'netMinutes' ? '480' : 'أدخل القيمة'}
                />
              </div>

              <Input
                label="سبب التجاوز (إلزامي ويظهر في التقارير وسجل التدقيق)"
                required
                value={ovReason}
                onChange={(e) => setOvReason(e.target.value)}
                placeholder="مثال: تعويض ساعة انتظار بأمر المهندس المشرف"
              />
            </div>
          )}
        </div>
      </SheetOrDialog>

      <TimeModal
        open={pickingFor !== null}
        title={pickingFor === 'start' ? 'اختر بداية النطاق' : 'اختر نهاية النطاق'}
        initialValue={pickingFor === 'start' ? newStart : newEnd}
        minAllowed={pickingFor === 'end' ? newStart : undefined}
        minReason={pickingFor === 'end' ? 'نهاية النطاق لا تسبق بدايته' : undefined}
        onSelect={(val) => {
          if (pickingFor === 'start') setNewStart(val);
          else if (pickingFor === 'end') setNewEnd(val);
        }}
        onClose={() => setPickingFor(null)}
      />
    </>
  );
};
