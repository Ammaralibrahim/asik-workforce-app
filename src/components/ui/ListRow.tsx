import React from 'react';
import { Chip, type ChipTone } from './Chip.tsx';
import { MenuButton } from './Button.tsx';

export interface ListRowProps {
  icon?: React.ReactNode;
  avatarText?: string;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  chip?: {
    label: string;
    tone?: ChipTone;
    dot?: boolean;
  };
  amount?: React.ReactNode;
  amountTone?: 'default' | 'positive' | 'negative' | 'warning';
  onMenuClick?: () => void;
  menuLabel?: string;
  trailingAction?: React.ReactNode;
  onClick?: () => void;
  className?: string;
}

export const ListRow: React.FC<ListRowProps> = ({
  icon,
  avatarText,
  title,
  subtitle,
  chip,
  amount,
  amountTone = 'default',
  onMenuClick,
  menuLabel,
  trailingAction,
  onClick,
  className = '',
}) => {
  const amountColor =
    amountTone === 'positive'
      ? 'var(--success)'
      : amountTone === 'negative'
      ? 'var(--danger)'
      : amountTone === 'warning'
      ? 'var(--warning)'
      : 'var(--text)';

  return (
    <div
      className={`min-h-[48px] px-3 py-2.5 squircle-md flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 transition-colors duration-[var(--dur-fast)] ${
        onClick ? 'hover:bg-[color:var(--surface-hover)] cursor-pointer' : 'hover:bg-[color:var(--surface-2)]'
      } ${className}`}
      onClick={onClick}
    >
      {/* Start: Circular Avatar/Icon + Title + Subtitle */}
      <div className="flex items-center gap-3 min-w-0 flex-1">
        {(icon || avatarText) && (
          <span
            style={{
              backgroundColor: 'var(--surface-2)',
              color: 'var(--text)',
              borderColor: 'var(--line)',
            }}
            className="w-9 h-9 rounded-full border shrink-0 flex items-center justify-center text-[length:var(--text-caption)] font-semibold"
          >
            {icon ?? avatarText}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="text-[length:var(--text-body)] font-medium text-[color:var(--text)] truncate">
            {title}
          </div>
          {subtitle && (
            <div className="text-[length:var(--text-caption)] text-[color:var(--text-3)] truncate">
              {subtitle}
            </div>
          )}
        </div>
      </div>

      {/* Middle: Category / Status Chip with colored dot */}
      {chip && (
        <div className="shrink-0">
          <Chip tone={chip.tone ?? 'neutral'} dot={chip.dot ?? true}>
            {chip.label}
          </Chip>
        </div>
      )}

      {/* End: Tabular Amount + Action/3-dots Circle Menu */}
      {(amount !== undefined || trailingAction || onMenuClick) && (
        <div
          className="flex items-center gap-2 shrink-0"
          onClick={(e) => {
            if (onMenuClick || trailingAction) e.stopPropagation();
          }}
        >
          {amount !== undefined && (
            <span
              style={{ color: amountColor }}
              className="font-mono font-semibold text-[length:var(--text-footnote)] tabular-nums"
            >
              <bdi>{amount}</bdi>
            </span>
          )}
          {trailingAction}
          {onMenuClick && (
            <MenuButton
              size="sm"
              aria-label={menuLabel ?? 'خيارات السجل'}
              onClick={onMenuClick}
            />
          )}
        </div>
      )}
    </div>
  );
};
