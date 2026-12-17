'use client';

import React from 'react';
import {
  AlertCircle,
  Inbox,
  RefreshCw,
  Search,
  ShieldAlert,
  WifiOff,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { classifyErrorPresentation } from '@/lib/client-api';

export function SearchInput({
  value,
  onChange,
  placeholder = 'Search...',
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
}) {
  return (
    <div className={cn('relative flex items-center', className)}>
      <Search
        className="pointer-events-none absolute start-3 h-3.5 w-3.5 text-zinc-500"
        aria-hidden="true"
      />
      <input
        type="text"
        dir="auto"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] ps-8.5 pe-8 text-[13px] text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500/70 focus:outline-none focus:ring-2 focus:ring-violet-500/20"
      />
      {value ? (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="Clear search"
          className="absolute end-1.5 rounded p-1 text-zinc-500 hover:bg-white/[0.06] hover:text-zinc-200"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      ) : null}
    </div>
  );
}

export function FilterBar({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-2 rounded-lg border border-white/[0.08] bg-[#111318] p-2.5 sm:gap-2.5 sm:p-3',
        className
      )}
    >
      {children}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
  icon: Icon = Inbox,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
  icon?: React.ComponentType<{ className?: string }>;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-white/[0.11] bg-[#111318] px-5 py-10 text-center">
      <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/[0.08] bg-[#161920] text-zinc-400">
        <Icon className="h-4.5 w-4.5" aria-hidden="true" />
      </div>
      <h3 className="mt-3 font-display text-sm font-semibold text-zinc-100">
        {title}
      </h3>
      <p className="mt-1 max-w-md text-xs leading-relaxed text-zinc-400">
        {description}
      </p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function LoadingState({ rows = 5 }: { rows?: number }) {
  return (
    <div className="overflow-hidden rounded-lg border border-white/[0.08] bg-[#111318]">
      <div className="border-b border-white/[0.08] bg-[#151820] px-3.5 py-2.5">
        <div className="h-3.5 w-44 animate-pulse rounded bg-white/[0.08]" />
      </div>
      <div className="divide-y divide-white/[0.05]">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="flex items-center gap-3.5 px-3.5 py-3">
            <div className="h-3.5 w-16 animate-pulse rounded bg-white/[0.08]" />
            <div className="h-3.5 flex-1 animate-pulse rounded bg-white/[0.05]" />
            <div className="hidden h-3.5 w-20 animate-pulse rounded bg-white/[0.05] sm:block" />
            <div className="h-5 w-14 animate-pulse rounded bg-white/[0.08]" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function ErrorState({
  title = 'Unable to load records',
  message,
  error,
  onRetry,
}: {
  title?: string;
  message?: string;
  error?: unknown;
  onRetry?: () => void;
}) {
  const presentation = classifyErrorPresentation(
    error,
    title,
    message || 'An unexpected error occurred while loading records.'
  );
  const displayMessage = message && !error ? message : presentation.message;

  const isForbidden = presentation.variant === 'forbidden';
  const isNetwork = presentation.variant === 'network';

  const containerClasses = isForbidden
    ? 'border-amber-500/30 bg-amber-500/10'
    : 'border-rose-500/30 bg-rose-500/10';
  const titleClasses = isForbidden ? 'text-amber-200' : 'text-rose-200';
  const msgClasses = isForbidden ? 'text-amber-300/90' : 'text-rose-300/90';
  const btnClasses = isForbidden
    ? 'border-amber-500/30 text-amber-200'
    : 'border-rose-500/30 text-rose-200';

  const Icon = isForbidden
    ? ShieldAlert
    : isNetwork
      ? WifiOff
      : AlertCircle;

  return (
    <div
      className={cn(
        'flex flex-col items-start justify-between gap-3 rounded-lg border p-3.5 sm:flex-row sm:items-center',
        containerClasses
      )}
    >
      <div className="flex items-start gap-2.5">
        <Icon
          className={cn(
            'mt-0.5 h-4.5 w-4.5 shrink-0',
            isForbidden ? 'text-amber-400' : 'text-rose-400'
          )}
        />
        <div>
          <h3 className={cn('text-xs font-semibold sm:text-[13px]', titleClasses)}>
            {presentation.title}
          </h3>
          <p className={cn('mt-0.5 text-xs', msgClasses)}>{displayMessage}</p>
        </div>
      </div>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className={cn(
            'inline-flex h-8 items-center gap-1.5 rounded-md border bg-[#161920] px-3 text-xs font-medium hover:bg-white/[0.06] whitespace-nowrap shrink-0',
            btnClasses
          )}
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Retry
        </button>
      ) : null}
    </div>
  );
}
