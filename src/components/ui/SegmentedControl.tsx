import React from 'react';

export interface SegmentedOption<T extends string> {
  id: T;
  label: string;
  badge?: string | number;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel = 'اختيار تبويب',
  className = '',
}: {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (next: T) => void;
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      data-ui-tool="segmented-control"
      style={{ backgroundColor: 'var(--surface-2)', borderColor: 'var(--line)' }}
      className={`rounded-full border inline-flex items-center p-1 gap-1 max-w-full overflow-x-auto ${className}`}
    >
      {options.map((opt) => {
        const active = opt.id === value;
        return (
          <button
            key={opt.id}
            role="tab"
            type="button"
            aria-selected={active}
            onClick={() => onChange(opt.id)}
            style={
              active
                ? {
                    backgroundColor: 'var(--surface-3)',
                    color: 'var(--text)',
                    boxShadow: 'var(--shadow-xs)',
                  }
                : { color: 'var(--text-2)' }
            }
            className={`rounded-full h-[30px] px-3.5 text-[length:var(--text-footnote)] whitespace-nowrap shrink-0 inline-flex items-center justify-center gap-1.5 transition-[background-color,color,box-shadow,transform] duration-[var(--dur-fast)] ease-[var(--ease-apple)] active:scale-[0.98] touch-target-hit ${
              active ? 'font-semibold' : 'font-medium hover:text-[color:var(--text)]'
            }`}
          >
            <span>{opt.label}</span>
            {opt.badge !== undefined && (
              <span
                style={{
                  backgroundColor: active ? 'var(--surface-2)' : 'var(--surface-3)',
                  color: 'var(--text-3)',
                }}
                className="rounded-full px-1.5 py-0.2 text-[length:var(--text-caption)] tabular-nums"
              >
                {opt.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
