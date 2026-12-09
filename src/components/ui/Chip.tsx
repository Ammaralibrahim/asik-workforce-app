import React from 'react';

export type ChipTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info' | 'highlight';

export interface ChipProps {
  tone?: ChipTone;
  icon?: React.ReactNode;
  dot?: boolean;
  selected?: boolean;
  onClick?: () => void;
  children: React.ReactNode;
  className?: string;
}

const TONE_MAP: Record<ChipTone, { bg: string; fg: string; dot: string }> = {
  neutral: { bg: 'var(--surface-3)', fg: 'var(--text-2)', dot: 'var(--text-3)' },
  accent: { bg: 'var(--accent-soft)', fg: 'var(--accent)', dot: 'var(--accent-500)' },
  success: { bg: 'var(--success-soft)', fg: 'var(--success)', dot: 'var(--success)' },
  warning: { bg: 'var(--warning-soft)', fg: 'var(--warning)', dot: 'var(--warning)' },
  danger: { bg: 'var(--danger-soft)', fg: 'var(--danger)', dot: 'var(--danger)' },
  info: { bg: 'var(--info-soft)', fg: 'var(--info)', dot: 'var(--info)' },
  highlight: { bg: 'var(--highlight)', fg: 'var(--on-highlight)', dot: 'var(--on-highlight)' },
};

export const Chip: React.FC<ChipProps> = ({
  tone = 'neutral',
  icon,
  dot = false,
  selected = false,
  onClick,
  children,
  className = '',
}) => {
  // Interactive Filter Chip (bordered capsule that fills with --accent-solid when selected)
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-pressed={selected}
        data-ui-tool="filter-chip"
        style={
          selected
            ? {
                backgroundColor: 'var(--accent-solid)',
                color: 'var(--accent-solid-fg)',
                borderColor: 'var(--accent-solid)',
              }
            : {
                backgroundColor: 'var(--surface-2)',
                color: 'var(--text-2)',
                borderColor: 'var(--line)',
              }
        }
        className={`rounded-full border h-[30px] px-3 inline-flex items-center gap-1.5 text-[length:var(--text-caption)] font-medium whitespace-nowrap shrink-0 transition-[background-color,color,border-color,transform] duration-[var(--dur-fast)] active:scale-[0.97] touch-target-hit hover:text-[color:var(--text)] ${className}`}
      >
        {dot && (
          <span
            aria-hidden="true"
            style={{ backgroundColor: selected ? 'var(--accent-solid-fg)' : TONE_MAP[tone].dot }}
            className="w-1.5 h-1.5 rounded-full shrink-0"
          />
        )}
        {icon && <span className="shrink-0 flex items-center">{icon}</span>}
        <span>{children}</span>
      </button>
    );
  }

  // Static Status / Category Chip (§3.8: borderless, shadowless, subtle tinted surface + colored dot)
  const colors = TONE_MAP[tone];
  return (
    <span
      data-ui-tool="status-chip"
      style={{ backgroundColor: colors.bg, color: colors.fg }}
      className={`rounded-full inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[length:var(--text-caption)] font-medium whitespace-nowrap shrink-0 ${className}`}
    >
      {dot && (
        <span
          aria-hidden="true"
          style={{ backgroundColor: colors.dot }}
          className="w-1.5 h-1.5 rounded-full shrink-0"
        />
      )}
      {icon && <span className="shrink-0 flex items-center">{icon}</span>}
      <span>{children}</span>
    </span>
  );
};
