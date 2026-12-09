import React from 'react';
import { AlertTriangle, Check, RotateCcw, X } from 'lucide-react';
import type { OperationResult } from '../core/operation-result.ts';
import { Button, Chip, GroupedRow, GroupedSection, IconButton } from './ui/index.ts';

interface Props {
  result: OperationResult | null;
  onUndo?: (undoToken: string) => void;
  onDismiss: () => void;
}

export const OperationResultPanel: React.FC<Props> = ({ result, onUndo, onDismiss }) => {
  if (!result) return null;

  const tone =
    result.status === 'success' ? 'success' : result.status === 'partial' ? 'warning' : 'danger';
  const title =
    result.status === 'success'
      ? 'اكتملت العملية بنجاح'
      : result.status === 'partial'
      ? 'اكتملت العملية جزئياً مع ملاحظات'
      : 'تعذر تنفيذ العملية';

  return (
    <div className="mb-4">
      <GroupedSection
        title={title}
        subtitle={`نجح: ${result.summary.ok} · تنبيه: ${result.summary.warn} · فشل: ${result.summary.fail}`}
        action={
          <div className="flex items-center gap-1.5">
            {result.undoToken && onUndo && (
              <Button size="sm" variant="secondary" onClick={() => onUndo(result.undoToken!)}>
                <RotateCcw className="w-3.5 h-3.5" />
                تراجع عن العملية
              </Button>
            )}
            <IconButton size="sm" onClick={onDismiss} aria-label="إخفاء النتيجة">
              <X className="w-4 h-4" />
            </IconButton>
          </div>
        }
      >
        <div className="max-h-56 overflow-y-auto divide-y divide-[color:var(--line)]">
          {result.items.map((item, idx) => (
            <GroupedRow
              key={`${item.id}-${idx}`}
              icon={
                item.status === 'ok' ? (
                  <Check className="w-4 h-4" style={{ color: 'var(--success)' }} />
                ) : item.status === 'warn' ? (
                  <AlertTriangle className="w-4 h-4" style={{ color: 'var(--warning)' }} />
                ) : (
                  <X className="w-4 h-4" style={{ color: 'var(--danger)' }} />
                )
              }
              title={item.label}
              value={
                item.message ? (
                  <Chip tone={item.status === 'ok' ? tone : item.status === 'warn' ? 'warning' : 'danger'} dot>
                    {item.message}
                  </Chip>
                ) : undefined
              }
            />
          ))}
        </div>
      </GroupedSection>
    </div>
  );
};
