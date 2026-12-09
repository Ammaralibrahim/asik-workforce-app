import React, { useEffect, useMemo, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { ArrowLeft, Command, FileText, Search, Sparkles, Truck, Users, X } from 'lucide-react';
import { normalizeArabic } from '../core/arabic.ts';
import type { BootstrapData } from '../views/TodayAndWorkersViews.tsx';
import { Button, Chip } from './ui/index.ts';

interface CommandPaletteProps {
  open: boolean;
  data: BootstrapData | null;
  canWriteAttendance: boolean;
  onClose: () => void;
  onNavigate: (tab: string) => void;
  onOpenSmartPaste: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  data,
  canWriteAttendance,
  onClose,
  onNavigate,
  onOpenSmartPaste,
}) => {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIdx(0);
    }
  }, [open]);

  const items = useMemo(() => {
    const res: {
      id: string;
      category: string;
      label: string;
      sub?: string;
      icon: React.ReactNode;
      action: () => void;
    }[] = [];

    if (canWriteAttendance) {
      res.push({
        id: 'act-smartpaste',
        category: 'إجراء سريع',
        label: 'فتح معالج اللصق الذكي (واتساب)',
        sub: 'لصق قوائم التفقد أو التوزيع اليومي',
        icon: <Sparkles className="w-4 h-4" style={{ color: 'var(--accent)' }} />,
        action: () => {
          onClose();
          onOpenSmartPaste();
        },
      });
    }

    res.push({
      id: 'act-today',
      category: 'تنقل',
      label: 'لوحة اليوم وإغلاق اليوم',
      icon: <ArrowLeft className="w-4 h-4 text-[color:var(--text-3)]" />,
      action: () => {
        onNavigate('today');
        onClose();
      },
    });

    res.push({
      id: 'act-reports',
      category: 'التقارير',
      label: 'التقارير وملخص الحضور والساعات',
      icon: <FileText className="w-4 h-4" style={{ color: 'var(--success)' }} />,
      action: () => {
        onNavigate('reports');
        onClose();
      },
    });

    if (data) {
      for (const w of data.workers.slice(0, 120)) {
        res.push({
          id: `w-${w.id}`,
          category: 'عامل',
          label: w.fullName,
          sub: `${w.employeeNo} · ${w.trade}`,
          icon: <Users className="w-4 h-4 text-[color:var(--text-3)]" />,
          action: () => {
            onNavigate('workers');
            onClose();
          },
        });
      }
      for (const g of data.groups) {
        res.push({
          id: `g-${g.id}`,
          category: 'مجموعة / مشرف',
          label: g.name,
          sub: g.kind,
          icon: <Users className="w-4 h-4" style={{ color: 'var(--accent)' }} />,
          action: () => {
            onNavigate('distribution');
            onClose();
          },
        });
      }
      for (const eq of data.equipment) {
        res.push({
          id: `eq-${eq.id}`,
          category: 'آلية',
          label: eq.name,
          sub: eq.code,
          icon: <Truck className="w-4 h-4 text-[color:var(--text-3)]" />,
          action: () => {
            onNavigate('equipment');
            onClose();
          },
        });
      }
      for (const c of data.contractors) {
        res.push({
          id: `c-${c.id}`,
          category: 'مقاول',
          label: c.name,
          icon: <Truck className="w-4 h-4 text-[color:var(--text-3)]" />,
          action: () => {
            onNavigate('equipment');
            onClose();
          },
        });
      }
    }

    const q = normalizeArabic(query);
    if (!q) return res.slice(0, 12);
    return res
      .filter(
        (item) =>
          normalizeArabic(item.label).includes(q) || normalizeArabic(item.sub ?? '').includes(q)
      )
      .slice(0, 15);
  }, [data, query, canWriteAttendance, onClose, onNavigate, onOpenSmartPaste]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay
          style={{ zIndex: 'var(--z-sheet)' as unknown as number }}
          className="fixed inset-0 bg-black/65 backdrop-blur-[4px]"
        />
        <Dialog.Content
          style={{
            zIndex: 'var(--z-sheet)' as unknown as number,
            backgroundColor: 'var(--surface)',
            borderColor: 'var(--line)',
            boxShadow: 'var(--shadow-lg)',
          }}
          className="bento-dialog border fixed top-12 md:top-20 inset-x-4 md:inset-x-auto md:start-1/2 md:-translate-x-1/2 md:rtl:translate-x-1/2 md:w-full md:max-w-lg overflow-hidden focus:outline-none"
        >
          <Dialog.Title className="sr-only">لوحة الأوامر السريعة</Dialog.Title>
          <div
            style={{ borderColor: 'var(--line)' }}
            className="flex items-center gap-2 px-4 py-3 border-b"
          >
            <Search className="w-4 h-4 text-[color:var(--text-3)] shrink-0" />
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setActiveIdx((i) => Math.min(items.length - 1, i + 1));
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setActiveIdx((i) => Math.max(0, i - 1));
                } else if (e.key === 'Enter' && items[activeIdx]) {
                  e.preventDefault();
                  items[activeIdx].action();
                }
              }}
              placeholder="ابحث عن عامل، مشرف، آلية، مقاول، أو إجراء..."
              className="flex-1 bg-transparent text-[length:var(--text-body)] text-[color:var(--text)] placeholder:text-[color:var(--text-3)] focus:outline-none"
            />
            <Button variant="icon" size="sm" onClick={onClose} aria-label="إغلاق">
              <X className="w-4 h-4" />
            </Button>
          </div>

          <div className="max-h-80 overflow-y-auto divide-y divide-[color:var(--line)]">
            {items.length === 0 ? (
              <p className="p-6 text-center text-[length:var(--text-caption)] text-[color:var(--text-3)]">
                لا توجد نتائج مطابقة.
              </p>
            ) : (
              items.map((it, idx) => (
                <button
                  key={it.id}
                  type="button"
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={it.action}
                  style={{
                    backgroundColor: idx === activeIdx ? 'var(--surface-2)' : 'transparent',
                  }}
                  className="w-full px-4 py-2.5 flex items-center justify-between gap-3 text-start transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {it.icon}
                    <div className="min-w-0">
                      <p className="text-[length:var(--text-body)] font-medium text-[color:var(--text)] truncate">
                        {it.label}
                      </p>
                      {it.sub && (
                        <p className="text-[length:var(--text-caption)] text-[color:var(--text-3)] truncate">
                          <bdi>{it.sub}</bdi>
                        </p>
                      )}
                    </div>
                  </div>
                  <Chip tone="neutral">{it.category}</Chip>
                </button>
              ))
            )}
          </div>

          <div
            style={{
              backgroundColor: 'var(--surface-2)',
              borderColor: 'var(--line)',
            }}
            className="px-4 py-2.5 border-t flex items-center justify-between text-[length:var(--text-caption)] text-[color:var(--text-3)]"
          >
            <span className="inline-flex items-center gap-1">
              <Command className="w-3 h-3" /> <bdi>Ctrl/⌘ + K</bdi> للفتح من أي شاشة
            </span>
            <span>
              <bdi>Esc</bdi> للإغلاق
            </span>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
