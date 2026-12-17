import React from 'react';
import { cn } from '@/lib/utils';

export function PageHeader({
  title,
  description,
  actions,
  meta,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  meta?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2.5 border-b border-white/[0.08] pb-3.5 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {meta ? (
          <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-medium text-zinc-400">
            {meta}
          </div>
        ) : null}
        <h1 className="font-display text-lg font-semibold tracking-tight text-zinc-100 sm:text-xl">
          {title}
        </h1>
        {description ? (
          <p className="mt-0.5 max-w-2xl text-xs leading-relaxed text-zinc-400 sm:text-[13px]">
            {description}
          </p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>
      ) : null}
    </div>
  );
}

type StatTone = 'default' | 'violet' | 'emerald' | 'amber' | 'rose' | 'sky';

const TONE_ACCENT_BAR: Record<StatTone, string> = {
  default: 'bg-zinc-600/40',
  violet: 'bg-violet-500/80',
  emerald: 'bg-emerald-500/80',
  amber: 'bg-amber-500/80',
  rose: 'bg-rose-500/80',
  sky: 'bg-sky-500/80',
};

const TONE_VALUE_COLOR: Record<StatTone, string> = {
  default: 'text-zinc-100',
  violet: 'text-violet-200',
  emerald: 'text-emerald-300',
  amber: 'text-amber-300',
  rose: 'text-rose-300',
  sky: 'text-sky-300',
};

export function StatCard({
  label,
  value,
  subtext,
  delta,
  tone = 'default',
  variant = 'default',
  icon,
  className,
}: {
  label: string;
  value: string | number;
  subtext?: string;
  delta?: { text: string; positive?: boolean } | null;
  tone?: StatTone;
  variant?: 'default' | 'hero' | 'compact';
  icon?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'relative overflow-hidden rounded-lg border border-white/[0.08] bg-[#111318] transition-colors hover:border-white/[0.14]',
        variant === 'compact' ? 'p-3' : 'p-3.5',
        variant === 'hero' && 'bg-gradient-to-b from-[#141720] to-[#111318]',
        className
      )}
    >
      {tone !== 'default' || variant === 'hero' ? (
        <div
          className={cn(
            'absolute inset-x-0 top-0 h-[2px]',
            TONE_ACCENT_BAR[tone]
          )}
          aria-hidden="true"
        />
      ) : null}

      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[11px] font-medium text-zinc-400">
          {label}
        </span>
        {icon ? (
          <span className="shrink-0 text-zinc-500">{icon}</span>
        ) : null}
      </div>

      <div className="mt-1 flex items-baseline justify-between gap-2">
        <div
          className={cn(
            'font-display font-semibold tracking-tight tabular-nums',
            variant === 'compact' ? 'text-lg sm:text-xl' : 'text-xl sm:text-2xl',
            TONE_VALUE_COLOR[tone]
          )}
        >
          {value}
        </div>
        {delta ? (
          <span
            className={cn(
              'text-[11px] font-medium tabular-nums whitespace-nowrap',
              delta.positive ? 'text-emerald-400' : 'text-amber-400'
            )}
          >
            {delta.text}
          </span>
        ) : null}
      </div>
      {subtext ? (
        <div className="mt-1 truncate text-[11px] text-zinc-500">{subtext}</div>
      ) : null}
    </div>
  );
}

export function SectionPanel({
  title,
  subtitle,
  icon,
  action,
  children,
  className,
  contentClassName,
  noPadding = false,
}: {
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  contentClassName?: string;
  noPadding?: boolean;
}) {
  return (
    <section
      className={cn(
        'rounded-lg border border-white/[0.08] bg-[#111318]',
        className
      )}
    >
      {title || action ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] px-3.5 py-2.5 sm:px-4">
          <div className="flex min-w-0 items-center gap-2">
            {icon ? <span className="shrink-0">{icon}</span> : null}
            <div className="min-w-0">
              {title ? (
                <h2 className="font-display truncate text-xs font-semibold text-zinc-100 sm:text-[13px]">
                  {title}
                </h2>
              ) : null}
              {subtitle ? (
                <p className="truncate text-[11px] text-zinc-500">{subtitle}</p>
              ) : null}
            </div>
          </div>
          {action ? <div className="shrink-0">{action}</div> : null}
        </div>
      ) : null}
      <div className={cn(!noPadding && 'p-3.5 sm:p-4', contentClassName)}>
        {children}
      </div>
    </section>
  );
}
