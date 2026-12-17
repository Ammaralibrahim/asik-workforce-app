'use client';

import React from 'react';
import { Time } from '@internationalized/date';
import {
  DateInput,
  DateSegment,
  Label,
  TimeField,
  type TimeValue,
} from 'react-aria-components';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

const TIME_24H_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

function parseTimeString(value: string | null | undefined): Time | null {
  const trimmed = (value || '').trim();
  const match = trimmed.match(TIME_24H_RE);
  if (!match) return null;
  return new Time(Number(match[1]), Number(match[2]));
}

function formatTimeValue(val: TimeValue | null): string {
  if (!val) return '';
  return `${String(val.hour).padStart(2, '0')}:${String(val.minute).padStart(2, '0')}`;
}

export function TimeField24({
  value,
  onChange,
  label,
  ariaLabel = 'Time',
  disabled = false,
  compact = true,
  className,
  onEnterNext,
}: {
  value: string;
  onChange: (next: string) => void;
  label?: string;
  ariaLabel?: string;
  disabled?: boolean;
  compact?: boolean;
  className?: string;
  onEnterNext?: () => void;
}) {
  const parsed = parseTimeString(value);

  return (
    <TimeField
      hourCycle={24}
      granularity="minute"
      value={parsed}
      onChange={(nextVal) => onChange(formatTimeValue(nextVal))}
      isDisabled={disabled}
      aria-label={label || ariaLabel}
      className={cn('inline-flex flex-col gap-1', className)}
    >
      {label ? (
        <Label className="text-[11px] font-medium text-zinc-400">{label}</Label>
      ) : null}
      <div
        onKeyDown={(e) => {
          if (e.key === 'Enter' && onEnterNext) {
            e.preventDefault();
            onEnterNext();
          }
        }}
        className={cn(
          'group inline-flex w-full items-center justify-between gap-1 rounded-md border border-white/[0.09] bg-[#0c0e12] px-2 font-mono-tabular tabular-nums transition-colors focus-within:border-violet-500/80 focus-within:ring-2 focus-within:ring-violet-500/20',
          compact ? 'h-8 text-xs' : 'h-9 text-sm',
          disabled && 'pointer-events-none opacity-45'
        )}
      >
        <DateInput className="flex items-center text-zinc-100">
          {(segment) => (
            <DateSegment
              segment={segment}
              className={cn(
                'rounded px-0.5 tabular-nums outline-none',
                segment.type === 'literal'
                  ? 'px-0 text-zinc-500'
                  : 'focus:bg-violet-600 focus:text-white',
                segment.isPlaceholder && 'text-zinc-500'
              )}
            />
          )}
        </DateInput>
        {value && !disabled ? (
          <button
            type="button"
            tabIndex={-1}
            onClick={() => onChange('')}
            aria-label={`Clear ${label || ariaLabel}`}
            className="rounded p-0.5 text-zinc-500 hover:bg-white/[0.08] hover:text-zinc-200"
          >
            <X className="h-3 w-3" />
          </button>
        ) : null}
      </div>
    </TimeField>
  );
}
