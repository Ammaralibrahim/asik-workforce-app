import React from 'react';
import { CheckCircle2, RotateCcw, X } from 'lucide-react';
import { AR_MESSAGES } from '../../client/messages.ar.ts';

export const TopToast: React.FC<{
  message: string | null;
  onUndo?: () => void;
  onDismiss?: () => void;
}> = ({ message, onUndo, onDismiss }) => {
  if (!message) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        zIndex: 'var(--z-toast)' as unknown as number,
        borderColor: 'var(--line)',
        boxShadow: 'var(--shadow-lg)',
      }}
      className="apple-glass rounded-full border fixed top-16 inset-x-4 md:inset-x-auto md:start-1/2 md:-translate-x-1/2 md:rtl:translate-x-1/2 md:min-w-[320px] md:max-w-lg px-4 py-2 flex items-center justify-between gap-3 text-[length:var(--text-footnote)] no-print"
    >
      <div className="flex items-center gap-2 min-w-0">
        <CheckCircle2 className="w-4 h-4 shrink-0" style={{ color: 'var(--success)' }} />
        <span className="font-medium text-[color:var(--text)] truncate">{message}</span>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        {onUndo && (
          <button
            type="button"
            onClick={onUndo}
            style={{ color: 'var(--accent)' }}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-medium hover:bg-[color:var(--surface-3)]"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            {AR_MESSAGES.common.undo}
          </button>
        )}
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            className="w-6 h-6 rounded-full flex items-center justify-center text-[color:var(--text-3)] hover:text-[color:var(--text)] hover:bg-[color:var(--surface-3)]"
            aria-label={AR_MESSAGES.common.close}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
};
