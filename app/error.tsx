'use client';

import React, { useEffect } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('ASIK workspace route error:', error);
  }, [error]);

  return (
    <div className="flex min-h-[60vh] items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-md rounded-lg border border-white/[0.08] bg-[#111318] p-5 shadow-2xl sm:p-6">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-400">
            <AlertTriangle className="h-4.5 w-4.5" />
          </div>
          <div>
            <h2 className="font-display text-sm font-semibold text-zinc-100 sm:text-base">
              Workspace View Interrupted
            </h2>
            <p className="text-xs text-zinc-400">
              ASIK Workforce &amp; Machinery Management · Morning T2
            </p>
          </div>
        </div>
        <p className="mt-3.5 text-xs leading-relaxed text-zinc-400">
          {error?.message || 'An unexpected rendering error occurred.'}
        </p>
        <div className="mt-4 flex justify-end">
          <button
            type="button"
            onClick={reset}
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-violet-600 px-3.5 text-xs font-medium text-white transition-colors hover:bg-violet-500"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Retry View</span>
          </button>
        </div>
      </div>
    </div>
  );
}
