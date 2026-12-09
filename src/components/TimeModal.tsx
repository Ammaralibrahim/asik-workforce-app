import React, { useEffect, useState } from 'react';
import { parseTimeInput, toMinutes } from '../core/time.ts';
import { Button, Input, SheetOrDialog } from './ui/index.ts';

interface TimeModalProps {
  open: boolean;
  title: string;
  initialValue?: string;
  minAllowed?: string;
  minReason?: string;
  onSelect: (time: string) => void;
  onClear?: () => void;
  onClose: () => void;
}

const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
const MINUTES = ['00', '05', '10', '15', '20', '25', '30', '35', '40', '45', '50', '55'];
const QUICK_CHIPS = ['07:00', '07:30', '12:00', '13:00', '15:00', '16:00', '17:00', '18:00'];

export const TimeModal: React.FC<TimeModalProps> = ({
  open,
  title,
  initialValue,
  minAllowed,
  minReason,
  onSelect,
  onClear,
  onClose,
}) => {
  const [step, setStep] = useState<'hour' | 'minute'>('hour');
  const [selectedHour, setSelectedHour] = useState<string>('07');
  const [typed, setTyped] = useState<string>('');
  const [typedError, setTypedError] = useState<string>('');

  useEffect(() => {
    if (open) {
      const init = initialValue && /^\d{2}:\d{2}$/.test(initialValue) ? initialValue : '07:00';
      setSelectedHour(init.slice(0, 2));
      setTyped(initialValue ?? '');
      setStep('hour');
      setTypedError('');
    }
  }, [open, initialValue]);

  const minBound = minAllowed ? toMinutes(minAllowed) : null;

  const isHourDisabled = (hh: string) => {
    if (minBound === null) return false;
    return Number(hh) * 60 + 59 < minBound;
  };

  const isTimeDisabled = (hhmm: string) => {
    if (minBound === null) return false;
    return toMinutes(hhmm) < minBound;
  };

  const handleTypedSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseTimeInput(typed);
    if (!parsed) {
      setTypedError('صيغة غير صالحة — اكتب مثل 07:30 أو 7:30');
      return;
    }
    if (isTimeDisabled(parsed)) {
      setTypedError(minReason ?? `الوقت يجب أن لا يسبق ${minAllowed}`);
      return;
    }
    onSelect(parsed);
    onClose();
  };

  return (
    <SheetOrDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={title}
      size="sm"
      footer={
        <div className="w-full flex items-center justify-between gap-2">
          {onClear ? (
            <Button
              variant="destructive"
              size="sm"
              onClick={() => {
                onClear();
                onClose();
              }}
            >
              مسح الوقت
            </Button>
          ) : (
            <span />
          )}
          <Button variant="secondary" onClick={onClose}>
            إلغاء
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <form onSubmit={handleTypedSubmit} className="flex items-start gap-2">
          <Input
            dir="ltr"
            value={typed}
            onChange={(e) => {
              setTyped(e.target.value);
              setTypedError('');
            }}
            placeholder="07:30"
            error={typedError || undefined}
          />
          <Button type="submit" variant="primary">
            تطبيق
          </Button>
        </form>

        <div>
          <p className="text-[length:var(--text-caption)] text-[color:var(--text-3)] mb-1.5">
            أوقات سريعة
          </p>
          <div className="flex flex-wrap gap-1.5" dir="ltr">
            {QUICK_CHIPS.map((chip) => {
              const disabled = isTimeDisabled(chip);
              return (
                <Button
                  key={chip}
                  size="sm"
                  variant="secondary"
                  disabled={disabled}
                  title={disabled ? minReason : undefined}
                  onClick={() => {
                    onSelect(chip);
                    onClose();
                  }}
                  className="font-mono"
                >
                  {chip}
                </Button>
              );
            })}
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between mb-2">
            <span className="text-[length:var(--text-footnote)] font-medium text-[color:var(--text-2)]">
              {step === 'hour' ? '1. اختر الساعة' : `2. اختر الدقائق (${selectedHour}:__)`}
            </span>
            {step === 'minute' && (
              <Button size="sm" variant="ghost" onClick={() => setStep('hour')}>
                تغيير الساعة
              </Button>
            )}
          </div>

          {step === 'hour' ? (
            <div className="grid grid-cols-6 gap-1.5" dir="ltr">
              {HOURS.map((hh) => {
                const disabled = isHourDisabled(hh);
                const selected = selectedHour === hh;
                return (
                  <button
                    key={hh}
                    type="button"
                    disabled={disabled}
                    onClick={() => {
                      setSelectedHour(hh);
                      setStep('minute');
                    }}
                    style={
                      selected
                        ? { backgroundColor: 'var(--accent-solid)', color: 'var(--accent-solid-fg)' }
                        : { backgroundColor: 'var(--surface-2)', color: 'var(--text)', border: '1px solid var(--line)' }
                    }
                    className="squircle-md h-[36px] text-[length:var(--text-footnote)] font-mono tabular-nums transition-colors disabled:opacity-35 disabled:pointer-events-none touch-target-hit"
                  >
                    {hh}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="grid grid-cols-4 gap-2" dir="ltr">
              {MINUTES.map((mm) => {
                const full = `${selectedHour}:${mm}`;
                const disabled = isTimeDisabled(full);
                return (
                  <button
                    key={mm}
                    type="button"
                    disabled={disabled}
                    onClick={() => {
                      onSelect(full);
                      onClose();
                    }}
                    style={{ backgroundColor: 'var(--surface-2)', color: 'var(--text)', border: '1px solid var(--line)' }}
                    className="squircle-md h-[40px] text-[length:var(--text-footnote)] font-mono tabular-nums hover:bg-[color:var(--surface-hover)] transition-colors disabled:opacity-35 disabled:pointer-events-none touch-target-hit"
                  >
                    {full}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {minReason && minAllowed && (
          <p className="text-[length:var(--text-caption)] text-[color:var(--text-3)]">
            ملاحظة: {minReason}
          </p>
        )}
      </div>
    </SheetOrDialog>
  );
};
