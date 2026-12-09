import React, { useEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { Button } from './Button.tsx';

export type DialogWidth = 'sm' | 'md' | 'lg';

const WIDTH_CLASS: Record<DialogWidth, string> = {
  sm: 'md:max-w-[440px]',
  md: 'md:max-w-[560px]',
  lg: 'md:max-w-[740px]',
};

export const SheetOrDialog: React.FC<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  size?: DialogWidth;
  footer?: React.ReactNode;
  children: React.ReactNode;
  hasUnsavedChanges?: boolean;
}> = ({
  open,
  onOpenChange,
  title,
  description,
  size = 'md',
  footer,
  children,
  hasUnsavedChanges = false,
}) => {
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [dragY, setDragY] = useState(0);
  const startYRef = useRef<number | null>(null);
  const [vvHeight, setVvHeight] = useState<number | null>(null);

  useEffect(() => {
    if (!open) {
      setConfirmDiscard(false);
      setDragY(0);
    }
  }, [open]);

  useEffect(() => {
    if (!open || typeof window === 'undefined' || !window.visualViewport) return;
    const vv = window.visualViewport;
    const update = () => setVvHeight(vv.height);
    update();
    vv.addEventListener('resize', update);
    return () => vv.removeEventListener('resize', update);
  }, [open]);

  const requestClose = () => {
    if (hasUnsavedChanges && !confirmDiscard) {
      setConfirmDiscard(true);
      return;
    }
    onOpenChange(false);
  };

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) requestClose();
        else onOpenChange(true);
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay
          style={{ zIndex: 'var(--z-sheet)' as unknown as number }}
          className="fixed inset-0 bg-black/65 backdrop-blur-[4px] transition-opacity duration-[var(--dur-base)]"
        />
        <Dialog.Content
          onEscapeKeyDown={(e) => {
            if (hasUnsavedChanges && !confirmDiscard) {
              e.preventDefault();
              setConfirmDiscard(true);
            }
          }}
          onPointerDownOutside={(e) => {
            if (hasUnsavedChanges && !confirmDiscard) {
              e.preventDefault();
              setConfirmDiscard(true);
            }
          }}
          style={{
            zIndex: 'var(--z-sheet)' as unknown as number,
            backgroundColor: 'var(--surface)',
            borderColor: 'var(--line)',
            boxShadow: 'var(--shadow-lg)',
            maxHeight: vvHeight ? `${Math.min(vvHeight - 16, window.innerHeight * 0.9)}px` : '90dvh',
            transform: dragY > 0 ? `translateY(${dragY}px)` : undefined,
          }}
          className={`fixed inset-x-0 bottom-0 md:inset-auto md:top-1/2 md:start-1/2 md:-translate-x-1/2 md:rtl:translate-x-1/2 md:-translate-y-1/2 w-full ${WIDTH_CLASS[size]} rounded-t-[28px] md:bento-dialog border flex flex-col overflow-hidden transition-transform duration-[var(--dur-fast)] ease-[var(--ease-apple)] focus:outline-none`}
        >
          {/* Mobile Drag Handle */}
          <div
            className="md:hidden pt-2.5 pb-1 flex justify-center cursor-grab touch-none shrink-0"
            onTouchStart={(e) => {
              startYRef.current = e.touches[0].clientY;
            }}
            onTouchMove={(e) => {
              if (startYRef.current === null) return;
              const delta = Math.max(0, e.touches[0].clientY - startYRef.current);
              setDragY(delta);
            }}
            onTouchEnd={() => {
              if (dragY > 90) {
                requestClose();
              }
              setDragY(0);
              startYRef.current = null;
            }}
          >
            <span
              style={{ backgroundColor: 'var(--separator-strong)' }}
              className="w-10 h-1 rounded-full"
            />
          </div>

          {/* Sticky Header */}
          <div
            style={{ borderColor: 'var(--line)' }}
            className="px-5 py-3.5 border-b flex items-center justify-between gap-3 shrink-0"
          >
            <div className="min-w-0">
              <Dialog.Title className="text-[length:var(--text-title3)] font-semibold text-[color:var(--text)] truncate">
                {title}
              </Dialog.Title>
              {description && (
                <Dialog.Description className="text-[length:var(--text-caption)] text-[color:var(--text-3)] mt-0.5">
                  {description}
                </Dialog.Description>
              )}
            </div>
            <Button
              variant="icon"
              size="sm"
              onClick={requestClose}
              aria-label="إغلاق"
            >
              <X className="w-4 h-4" />
            </Button>
          </div>

          {/* Unsaved Changes Guard Banner */}
          {confirmDiscard && (
            <div
              style={{ backgroundColor: 'var(--warning-soft)', borderColor: 'var(--line)' }}
              className="px-5 py-2.5 border-b flex items-center justify-between gap-3 text-[length:var(--text-caption)] shrink-0"
            >
              <span className="font-medium text-[color:var(--warning)]">
                توجد بيانات غير محفوظة. هل تريد الإغلاق وتجاهلها؟
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <Button size="sm" variant="secondary" onClick={() => setConfirmDiscard(false)}>
                  متابعة التعديل
                </Button>
                <Button size="sm" variant="destructive" onClick={() => onOpenChange(false)}>
                  تجاهل وإغلاق
                </Button>
              </div>
            </div>
          )}

          {/* Internal Scroll Body */}
          <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>

          {/* Sticky Footer */}
          {footer && (
            <div
              style={{
                borderColor: 'var(--line)',
                backgroundColor: 'var(--surface)',
              }}
              className="px-5 py-3.5 border-t flex items-center justify-end gap-2 shrink-0 pb-safe"
            >
              {footer}
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
