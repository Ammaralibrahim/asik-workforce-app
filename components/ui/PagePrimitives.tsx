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
    <div className="flex flex-col gap-3 border-b border-white/[0.08] pb-5 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {meta ? (
          <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-zinc-400">
            {meta}
          </div>
        ) : null}
        <h1 className="font-display text-xl font-semibold tracking-tight text-zinc-100 sm:text-2xl">
          {title}
        </h1>
        {description ? (
          <p className="mt-1 max-w-2xl text-sm text-zinc-400">{description}</p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">{actions}</div>
      ) : null}
    </div>
  );
}

export function StatCard({
  label,
  value,
  subtext,
  delta,
  className,
}: {
  label: string;
  value: string | number;
  subtext?: string;
  delta?: { text: string; positive?: boolean } | null;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'rounded-lg border border-white/[0.08] bg-[#111318] p-4 transition-colors hover:border-white/[0.14]',
        className
      )}
    >
      <div className="text-xs font-medium text-zinc-400">{label}</div>
      <div className="mt-1.5 flex items-baseline justify-between gap-2">
        <div className="font-display text-2xl font-semibold tracking-tight text-zinc-100 tabular-nums">
          {value}
        </div>
        {delta ? (
          <span
            className={cn(
              'text-xs font-medium tabular-nums whitespace-nowrap',
              delta.positive ? 'text-emerald-400' : 'text-amber-400'
            )}
          >
            {delta.text}
          </span>
        ) : null}
      </div>
      {subtext ? (
        <div className="mt-1 text-xs text-zinc-500">{subtext}</div>
      ) : null}
    </div>
  );
}
