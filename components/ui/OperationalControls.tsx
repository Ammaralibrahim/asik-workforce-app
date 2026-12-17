'use client';

import React from 'react';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Info,
  X,
  Download,
  Upload,
} from 'lucide-react';
import { getDamascusToday, shiftDateString } from '@/lib/timezone';
import { useAppStore } from '@/stores/app-store';
import { FormDialog } from './Dialogs';
import { cn } from '@/lib/utils';

export function DateSelector({
  value,
  onChange,
}: {
  value: string;
  onChange: (date: string) => void;
}) {
  const today = getDamascusToday();

  return (
    <div className="inline-flex h-8 max-w-full items-center rounded-md border border-white/[0.09] bg-[#161920]">
      <button
        type="button"
        onClick={() => onChange(shiftDateString(value, -1))}
        title="Previous operational date"
        aria-label="Previous operational date"
        className="flex h-full w-7 shrink-0 items-center justify-center border-r border-white/[0.08] text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-100 sm:w-8"
      >
        <ChevronLeft className="h-3.5 w-3.5" />
      </button>
      <label className="flex min-w-0 items-center gap-1.5 px-2 text-xs font-medium text-zinc-200 sm:px-2.5">
        <Calendar className="hidden h-3.5 w-3.5 shrink-0 text-zinc-400 sm:inline" aria-hidden="true" />
        <input
          type="date"
          value={value}
          aria-label="Operational date"
          onChange={(e) => {
            if (e.target.value) onChange(e.target.value);
          }}
          className="font-mono-tabular w-[108px] bg-transparent text-[11px] font-medium text-zinc-100 focus:outline-none sm:w-auto sm:text-xs"
        />
      </label>
      <button
        type="button"
        onClick={() => onChange(shiftDateString(value, 1))}
        title="Next operational date"
        aria-label="Next operational date"
        className="flex h-full w-7 shrink-0 items-center justify-center border-l border-white/[0.08] text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-100 sm:w-8"
      >
        <ChevronRight className="h-3.5 w-3.5" />
      </button>
      {value !== today ? (
        <button
          type="button"
          onClick={() => onChange(today)}
          className="h-full border-l border-white/[0.08] px-2 text-[11px] font-medium text-violet-300 hover:bg-violet-500/15 whitespace-nowrap sm:px-2.5 sm:text-xs"
        >
          Today
        </button>
      ) : null}
    </div>
  );
}

export function NotificationSystem() {
  const notifications = useAppStore((s) => s.notifications);
  const dismiss = useAppStore((s) => s.dismissNotification);

  if (notifications.length === 0) return null;

  return (
    <div className="fixed inset-x-3 bottom-3 z-50 flex flex-col gap-2 sm:inset-x-auto sm:bottom-4 sm:right-4 sm:w-full sm:max-w-sm">
      {notifications.map((n) => {
        const Icon =
          n.type === 'success'
            ? CheckCircle2
            : n.type === 'warning'
              ? AlertTriangle
              : n.type === 'error'
                ? XCircle
                : Info;
        return (
          <div
            key={n.id}
            className={cn(
              'flex items-start gap-2.5 rounded-lg border bg-[#161920]/95 p-3 shadow-2xl backdrop-blur-sm',
              n.type === 'success' && 'border-emerald-500/35',
              n.type === 'warning' && 'border-amber-500/35',
              n.type === 'error' && 'border-rose-500/35',
              n.type === 'info' && 'border-violet-500/35'
            )}
          >
            <Icon
              className={cn(
                'mt-0.5 h-4 w-4 shrink-0',
                n.type === 'success' && 'text-emerald-400',
                n.type === 'warning' && 'text-amber-400',
                n.type === 'error' && 'text-rose-400',
                n.type === 'info' && 'text-violet-400'
              )}
            />
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-zinc-100">{n.title}</div>
              {n.message ? (
                <div className="mt-0.5 text-[11px] leading-relaxed text-zinc-400">
                  {n.message}
                </div>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => dismiss(n.id)}
              aria-label="Dismiss"
              className="rounded p-1 text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function ImportDialog({
  open,
  onClose,
  title,
  description,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      maxWidthClass="max-w-3xl"
    >
      <div className="mb-3 flex items-center gap-2 rounded-md border border-white/[0.07] bg-[#0c0e12] px-3 py-2 text-xs text-zinc-400">
        <Upload className="h-3.5 w-3.5 shrink-0 text-violet-400" />
        <span>Preview and validate all rows before committing to MongoDB.</span>
      </div>
      {children}
    </FormDialog>
  );
}

export function ExportDialog({
  open,
  onClose,
  title,
  onExportXlsx,
  onExportPdf,
  loading,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  onExportXlsx: () => void;
  onExportPdf?: () => void;
  loading?: boolean;
}) {
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={title}
      description="Choose an export format generated deterministically on the server."
      maxWidthClass="max-w-md"
    >
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <button
          type="button"
          disabled={loading}
          onClick={onExportXlsx}
          className="flex flex-col items-start gap-1 rounded-lg border border-white/[0.08] bg-[#161920] p-3.5 text-left transition-colors hover:border-white/[0.16] hover:bg-white/[0.05] disabled:opacity-50"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
            <Download className="h-4 w-4 text-emerald-400" />
            Excel (.xlsx)
          </div>
          <span className="text-xs leading-relaxed text-zinc-400">
            Freeze panes, filters, tabular columns, Arabic UTF-8
          </span>
        </button>

        {onExportPdf ? (
          <button
            type="button"
            disabled={loading}
            onClick={onExportPdf}
            className="flex flex-col items-start gap-1 rounded-lg border border-white/[0.08] bg-[#161920] p-3.5 text-left transition-colors hover:border-white/[0.16] hover:bg-white/[0.05] disabled:opacity-50"
          >
            <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
              <Download className="h-4 w-4 text-violet-400" />
              PDF Document
            </div>
            <span className="text-xs leading-relaxed text-zinc-400">
              Print-ready A4 layout with Arabic RTL &amp; signatures
            </span>
          </button>
        ) : null}
      </div>
    </FormDialog>
  );
}
