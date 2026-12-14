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
    <div className="flex min-h-[60vh] items-center justify-center p-6">
      <div className="w-full max-w-md rounded-lg border border-white/[0.08] bg-[#111318] p-6 shadow-2xl">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-400">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div>
            <h2 className="font-display text-base font-semibold text-zinc-100">
              Workspace View Interrupted
            </h2>
            <p className="text-xs text-zinc-400">
              ASIK Workforce &amp; Machinery Management · Morning T2
            </p>
          </div>
        </div>
        <p className="mt-4 text-xs text-zinc-400">
          {error?.message || 'An unexpected rendering error occurred.'}
        </p>
        <div className="mt-5 flex justify-end">
          <button
            type="button"
            onClick={reset}
            className="inline-flex items-center gap-1.5 rounded-md bg-violet-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-violet-500 transition-colors"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Retry View</span>
          </button>
        </div>
      </div>
    </div>
  );
}
