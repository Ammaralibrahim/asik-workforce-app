import React, { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Button, Input, SheetOrDialog } from './ui/index.ts';

interface ConfirmModalProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  danger?: boolean;
  typeToConfirmWord?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmModal: React.FC<ConfirmModalProps> = ({
  open,
  title,
  description,
  confirmLabel = 'تأكيد التنفيذ',
  danger = false,
  typeToConfirmWord,
  onConfirm,
  onCancel,
}) => {
  const [typed, setTyped] = useState('');

  useEffect(() => {
    if (open) setTyped('');
  }, [open]);

  const canConfirm = !typeToConfirmWord || typed.trim() === typeToConfirmWord;

  return (
    <SheetOrDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
      title={title}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onCancel}>
            إلغاء
          </Button>
          <Button
            variant={danger ? 'destructive' : 'primary'}
            disabled={!canConfirm}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="flex items-start gap-2.5">
          <AlertTriangle
            className="w-5 h-5 shrink-0 mt-0.5"
            style={{ color: danger ? 'var(--danger)' : 'var(--warning)' }}
          />
          <p className="text-[length:var(--text-body)] text-[color:var(--text-2)] leading-relaxed">
            {description}
          </p>
        </div>

        {typeToConfirmWord && (
          <Input
            label={`اكتب «${typeToConfirmWord}» للتأكيد`}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder={typeToConfirmWord}
          />
        )}
      </div>
    </SheetOrDialog>
  );
};
