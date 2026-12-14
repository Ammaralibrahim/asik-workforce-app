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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
    >
      <div
        className={cn(
          'max-h-[90vh] w-full overflow-y-auto rounded-lg border border-white/[0.1] bg-[#111318] shadow-2xl',
          maxWidthClass
        )}
      >
        <div className="flex items-start justify-between gap-4 border-b border-white/[0.08] px-5 py-4">
          <div>
            <h2 className="font-display text-base font-semibold text-zinc-100">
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
            className="rounded-md p-1 text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-5">{children}</div>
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
      role="alertdialog"
      aria-modal="true"
    >
      <div className="w-full max-w-md rounded-lg border border-white/[0.1] bg-[#111318] p-5 shadow-2xl">
        <div className="flex items-start gap-3">
          <div
            className={cn(
              'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border',
              danger
                ? 'border-rose-500/30 bg-rose-500/10 text-rose-400'
                : 'border-amber-500/30 bg-amber-500/10 text-amber-400'
            )}
          >
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-base font-semibold text-zinc-100">
              {title}
            </h2>
            <div className="mt-3 space-y-2 text-xs text-zinc-400">
              <div className="rounded-md border border-white/[0.08] bg-[#0c0e12] p-2.5">
                <div className="font-semibold text-zinc-200">What will happen</div>
                <p className="mt-0.5">{whatWillHappen}</p>
              </div>
              <div className="rounded-md border border-white/[0.08] bg-[#0c0e12] p-2.5">
                <div className="font-semibold text-zinc-200">Affected records</div>
                <p className="mt-0.5">{affectedRecords}</p>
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
                    : 'Permanent operation (cannot be undone)'}
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="mt-5 flex items-center justify-end gap-2.5 border-t border-white/[0.08] pt-4">
          <button
            type="button"
            disabled={loading}
            onClick={onClose}
            className="rounded-md border border-white/[0.08] bg-[#161920] px-3.5 py-2 text-xs font-medium text-zinc-300 hover:bg-white/[0.06] whitespace-nowrap"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={onConfirm}
            className={cn(
              'rounded-md px-3.5 py-2 text-xs font-medium text-white whitespace-nowrap disabled:opacity-50',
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
