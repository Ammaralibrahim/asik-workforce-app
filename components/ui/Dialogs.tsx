'use client';

import React, { useEffect } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { cn } from '@/lib/utils';

export function FormDialog({
  open,
  onClose,
  title,
  description,
  children,
  maxWidthClass = 'max-w-lg',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  maxWidthClass?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={cn(
          'flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-white/[0.1] bg-[#111318] shadow-2xl sm:max-h-[90vh] sm:rounded-lg',
          maxWidthClass
        )}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-white/[0.08] px-4 py-3.5 sm:px-5">
          <div className="min-w-0">
            <h2 className="font-display text-sm font-semibold text-zinc-100 sm:text-base">
              {title}
            </h2>
            {description ? (
              <p className="mt-0.5 text-xs text-zinc-400">{description}</p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100 sm:h-8 sm:w-8"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-4 sm:p-5">{children}</div>
      </div>
    </div>
  );
}

export function ConfirmationDialog({
  open,
  onClose,
  onConfirm,
  title,
  whatWillHappen,
  affectedRecords,
  reversible,
  confirmLabel = 'Confirm Action',
  danger = true,
  loading = false,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  whatWillHappen: string;
  affectedRecords: string;
  reversible: boolean;
  confirmLabel?: string;
  danger?: boolean;
  loading?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      role="alertdialog"
      aria-modal="true"
    >
      <div className="w-full max-w-md rounded-t-2xl border border-white/[0.1] bg-[#111318] p-4 shadow-2xl sm:rounded-lg sm:p-5">
        <div className="flex items-start gap-3">
          <div
            className={cn(
              'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border',
              danger
                ? 'border-rose-500/30 bg-rose-500/10 text-rose-400'
                : 'border-amber-500/30 bg-amber-500/10 text-amber-400'
            )}
          >
            <AlertTriangle className="h-4.5 w-4.5" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-sm font-semibold text-zinc-100 sm:text-base">
              {title}
            </h2>
            <div className="mt-2.5 space-y-2 text-xs text-zinc-400">
              <div className="rounded-md border border-white/[0.08] bg-[#0c0e12] p-2.5">
                <div className="font-semibold text-zinc-200">What will happen</div>
                <p className="mt-0.5 leading-relaxed">{whatWillHappen}</p>
              </div>
              <div className="rounded-md border border-white/[0.08] bg-[#0c0e12] p-2.5">
                <div className="font-semibold text-zinc-200">Affected records</div>
                <p className="mt-0.5 leading-relaxed">{affectedRecords}</p>
              </div>
              <div className="flex items-center justify-between px-0.5 text-xs">
                <span className="font-medium text-zinc-300">Reversibility:</span>
                <span
                  className={cn(
                    'font-medium',
                    reversible ? 'text-emerald-400' : 'text-rose-400'
                  )}
                >
                  {reversible
                    ? 'Reversible or logged in Activity Log'
                    : 'Permanent operation'}
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="mt-4 flex flex-col-reverse gap-2 border-t border-white/[0.08] pt-3.5 sm:flex-row sm:items-center sm:justify-end">
          <button
            type="button"
            disabled={loading}
            onClick={onClose}
            className="h-9 rounded-md border border-white/[0.08] bg-[#161920] px-3.5 text-xs font-medium text-zinc-300 hover:bg-white/[0.06] whitespace-nowrap sm:h-8"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={onConfirm}
            className={cn(
              'h-9 rounded-md px-3.5 text-xs font-medium text-white whitespace-nowrap disabled:opacity-50 sm:h-8',
              danger
                ? 'bg-rose-600 hover:bg-rose-500'
                : 'bg-violet-600 hover:bg-violet-500'
            )}
          >
            {loading ? 'Processing...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
