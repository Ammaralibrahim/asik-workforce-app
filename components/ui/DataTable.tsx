'use client';

import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface DataColumn<T> {
  key: string;
  header: string;
  align?: 'left' | 'center' | 'right';
  className?: string;
  render: (row: T) => React.ReactNode;
}

export function DataTable<T>({
  columns,
  data,
  rowKey,
  onRowClick,
  stickyHeader = true,
  compact = false,
  mobileRender,
  className,
}: {
  columns: DataColumn<T>[];
  data: T[];
  rowKey: (row: T) => string;
  onRowClick?: (row: T) => void;
  stickyHeader?: boolean;
  compact?: boolean;
  mobileRender?: (row: T) => React.ReactNode;
  className?: string;
}) {
  return (
    <>
      {mobileRender ? (
        <div className="space-y-2 md:hidden">
          {data.map((row) => (
            <div
              key={rowKey(row)}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              className={cn(
                'rounded-lg border border-white/[0.08] bg-[#111318] p-3 transition-colors',
                onRowClick && 'cursor-pointer active:bg-white/[0.04]'
              )}
            >
              {mobileRender(row)}
            </div>
          ))}
        </div>
      ) : null}

      <div
        className={cn(
          'overflow-x-auto rounded-lg border border-white/[0.08] bg-[#111318]',
          mobileRender && 'hidden md:block',
          className
        )}
      >
        <table className="w-full border-collapse text-left text-[13px]">
          <thead
            className={cn(
              'border-b border-white/[0.08] bg-[#151820] text-[11px] font-medium uppercase tracking-wider text-zinc-400',
              stickyHeader && 'sticky top-0 z-10'
            )}
          >
            <tr>
              {columns.map((col) => (
                <th
                  key={col.key}
                  className={cn(
                    compact ? 'px-3 py-2 whitespace-nowrap' : 'px-3.5 py-2.5 whitespace-nowrap',
                    col.align === 'right' && 'text-right',
                    col.align === 'center' && 'text-center',
                    col.className
                  )}
                >
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.05]">
            {data.map((row) => (
              <tr
                key={rowKey(row)}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                className={cn(
                  'transition-colors hover:bg-white/[0.03]',
                  onRowClick && 'cursor-pointer'
                )}
              >
                {columns.map((col) => (
                  <td
                    key={col.key}
                    className={cn(
                      compact ? 'px-3 py-2 align-middle text-zinc-200' : 'px-3.5 py-2.5 align-middle text-zinc-200',
                      col.align === 'right' && 'text-right tabular-nums',
                      col.align === 'center' && 'text-center',
                      col.className
                    )}
                  >
                    {col.render(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function Pagination({
  page,
  totalPages,
  totalItems,
  onPageChange,
}: {
  page: number;
  totalPages: number;
  totalItems: number;
  onPageChange: (page: number) => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1.5 text-xs text-zinc-400">
      <div className="font-mono-tabular text-[11px] tabular-nums">
        Page {page} of {totalPages} · {totalItems} records
      </div>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          className="inline-flex h-9 items-center gap-1 rounded-md border border-white/[0.08] bg-[#161920] px-3 text-xs font-medium text-zinc-300 hover:bg-white/[0.06] disabled:cursor-not-allowed disabled:opacity-40 sm:h-8 sm:px-2.5"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          Previous
        </button>
        <button
          type="button"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          className="inline-flex h-9 items-center gap-1 rounded-md border border-white/[0.08] bg-[#161920] px-3 text-xs font-medium text-zinc-300 hover:bg-white/[0.06] disabled:cursor-not-allowed disabled:opacity-40 sm:h-8 sm:px-2.5"
        >
          Next
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
