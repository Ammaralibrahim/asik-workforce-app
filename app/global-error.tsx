'use client';

import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#09090b] text-zinc-100 antialiased">
        <div className="flex min-h-screen items-center justify-center p-6">
          <div className="w-full max-w-md rounded-lg border border-white/[0.08] bg-[#111318] p-6 shadow-2xl">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-400">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h1 className="font-display text-base font-semibold text-zinc-100">
                  Workspace Recovery Required
                </h1>
                <p className="text-xs text-zinc-400">
                  ASIK Morning T2 · Damascus International Airport
                </p>
              </div>
            </div>
            <p className="mt-4 text-xs text-zinc-400">
              {error?.message || 'A critical workspace error interrupted the session.'}
            </p>
            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={reset}
                className="inline-flex items-center gap-1.5 rounded-md bg-violet-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-violet-500"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Reload Workspace</span>
              </button>
            </div>
          </div>
        </div>
      </body>
    </html>
  );
}
