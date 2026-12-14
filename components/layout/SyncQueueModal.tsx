'use client';

import React from 'react';
import { RefreshCw, Trash2, AlertTriangle } from 'lucide-react';
import { useAppStore } from '@/stores/app-store';
import { FormDialog } from '@/components/ui/Dialogs';
import { StatusBadge } from '@/components/ui/StatusBadge';

export function SyncQueueModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const pendingQueue = useAppStore((s) => s.pendingQueue);
  const flushSyncQueue = useAppStore((s) => s.flushSyncQueue);
  const resolveMutationDiscard = useAppStore((s) => s.resolveMutationDiscard);
  const resolveMutationForceOverwrite = useAppStore(
    (s) => s.resolveMutationForceOverwrite
  );

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title="Offline Queue & Sync Conflicts"
      description="Changes created while offline are preserved in IndexedDB until MongoDB confirms persistence."
      maxWidthClass="max-w-2xl"
    >
      {pendingQueue.length === 0 ? (
        <p className="text-sm text-zinc-400">
          All local changes are synchronized with MongoDB.
        </p>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-400">
              {pendingQueue.length} queued operation(s)
            </span>
            <button
              type="button"
              onClick={() => flushSyncQueue()}
              className="inline-flex items-center gap-1.5 rounded-md bg-violet-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-violet-500"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry Sync All
            </button>
          </div>

          <div className="divide-y divide-white/[0.06] rounded-lg border border-white/[0.08] bg-[#0c0e12]">
            {pendingQueue.map((item) => (
              <div key={item.id} className="p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-medium text-zinc-100">
                      {item.entityLabel}
                    </div>
                    <div className="text-xs text-zinc-500">
                      Date: {item.operationalDate} · {item.method} {item.endpoint}
                    </div>
                  </div>
                  <StatusBadge
                    status={item.status === 'conflict' ? 'warning' : item.status === 'failed' ? 'error' : 'info'}
                    label={
                      item.status === 'conflict'
                        ? 'Sync Conflict'
                        : item.status === 'failed'
                        ? 'Save Failed'
                        : 'Sync Pending'
                    }
                  />
                </div>

                {item.errorMessage ? (
                  <div className="mt-2 flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-2 text-xs text-amber-200">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                    <span>{item.errorMessage}</span>
                  </div>
                ) : null}

                <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => resolveMutationDiscard(item.id)}
                    className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-[#161920] px-2.5 py-1 text-xs font-medium text-zinc-300 hover:bg-white/[0.06]"
                  >
                    <Trash2 className="h-3 w-3" />
                    Keep Server Version (Discard Draft)
                  </button>
                  {item.status === 'conflict' ? (
                    <button
                      type="button"
                      onClick={() => resolveMutationForceOverwrite(item.id)}
                      className="rounded-md bg-amber-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-amber-500"
                    >
                      Overwrite Server With My Draft
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </FormDialog>
  );
}
