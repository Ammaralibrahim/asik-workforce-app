import React from 'react';
import { TrendingDown, TrendingUp } from 'lucide-react';
import { Chip } from './Chip.tsx';

export type BentoSize = 'sm' | 'md' | 'lg' | 'xl';

export interface BentoCardProps {
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ReactNode;
  action?: React.ReactNode;
  size?: BentoSize;
  glow?: boolean;
  children: React.ReactNode;
  className?: string;
}

const PADDING_BY_SIZE: Record<BentoSize, string> = {
  sm: 'p-4',
  md: 'p-4 sm:p-5',
  lg: 'p-5 sm:p-6',
  xl: 'p-5 sm:p-6',
};

export const BentoCard: React.FC<BentoCardProps> = ({
  title,
  subtitle,
  icon,
  action,
  size = 'md',
  glow = false,
  children,
  className = '',
}) => {
  return (
    <section
      style={{
        backgroundColor: 'var(--surface)',
        borderColor: glow ? 'var(--accent-500)' : 'var(--line)',
      }}
      className={`bento-card border flex flex-col justify-between ${PADDING_BY_SIZE[size]} ${className}`}
    >
      {(title || icon || action) && (
        <header className="flex items-start justify-between gap-3 mb-3.5">
          <div className="flex items-center gap-2.5 min-w-0">
            {icon && (
              <span
                style={{
                  backgroundColor: 'var(--surface-2)',
                  color: 'var(--text-2)',
                  borderColor: 'var(--line)',
                }}
                className="w-8 h-8 rounded-full border flex items-center justify-center shrink-0"
              >
                {icon}
              </span>
            )}
            <div className="min-w-0">
              {title && (
                <h3 className="text-[15px] font-semibold text-[color:var(--text)] truncate">
                  {title}
                </h3>
              )}
              {subtitle && (
                <p className="text-[length:var(--text-caption)] text-[color:var(--text-3)] truncate">
                  {subtitle}
                </p>
              )}
            </div>
          </div>
          {action && <div className="shrink-0 flex items-center gap-1.5">{action}</div>}
        </header>
      )}
      <div className="flex-1 min-w-0">{children}</div>
    </section>
  );
};

export interface HeroStatProps {
  label?: string;
  value: React.ReactNode;
  dimSuffix?: React.ReactNode;
  trend?: {
    text: string;
    positive?: boolean;
    highlight?: boolean;
  };
  caption?: React.ReactNode;
  action?: React.ReactNode;
}

export const HeroStat: React.FC<HeroStatProps> = ({
  label,
  value,
  dimSuffix,
  trend,
  caption,
  action,
}) => {
  return (
    <div className="space-y-2.5">
      {label && (
        <p className="text-[length:var(--text-footnote)] font-medium text-[color:var(--text-2)]">
          {label}
        </p>
      )}

      <div className="flex flex-wrap items-baseline gap-2.5">
        <div
          className="font-mono font-medium tracking-tight tabular-nums leading-none text-[color:var(--text)]"
          style={{ fontSize: 'var(--text-hero)' }}
        >
          <bdi>{value}</bdi>
          {dimSuffix !== undefined && (
            <span className="text-[color:var(--text-3)] text-[0.58em] font-normal ms-1">
              <bdi>{dimSuffix}</bdi>
            </span>
          )}
        </div>

        {trend && (
          <Chip
            tone={trend.highlight ? 'highlight' : trend.positive ? 'success' : 'danger'}
            icon={
              trend.positive ? (
                <TrendingUp className="w-3 h-3" />
              ) : (
                <TrendingDown className="w-3 h-3" />
              )
            }
          >
            <bdi className="tabular-nums">{trend.text}</bdi>
          </Chip>
        )}
      </div>

      {caption && (
        <p className="text-[length:var(--text-caption)] text-[color:var(--text-3)] tabular-nums">
          {caption}
        </p>
      )}

      {action && <div className="pt-1">{action}</div>}
    </div>
  );
};
