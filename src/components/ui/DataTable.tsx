import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Columns3, Inbox } from 'lucide-react';
import { Button } from './Button.tsx';

export interface DataColumn<T> {
  key: string;
  header: string;
  align?: 'start' | 'end';
  sortable?: boolean;
  sortValue?: (row: T) => string | number;
  hideable?: boolean;
  render: (row: T) => React.ReactNode;
}

export function DataTable<T>({
  rows,
  columns,
  rowKey,
  emptyTitle = 'لا توجد بيانات لعرضها',
  emptySubtitle,
  emptyAction,
  selectable = false,
  selectedIds,
  onToggleRow,
  onToggleAll,
  bulkBar,
  renderMobileCard,
  enableColumnToggle = false,
}: {
  rows: T[];
  columns: DataColumn<T>[];
  rowKey: (row: T) => string;
  emptyTitle?: string;
  emptySubtitle?: string;
  emptyAction?: React.ReactNode;
  selectable?: boolean;
  selectedIds?: Set<string>;
  onToggleRow?: (id: string) => void;
  onToggleAll?: () => void;
  bulkBar?: React.ReactNode;
  renderMobileCard?: (row: T) => React.ReactNode;
  enableColumnToggle?: boolean;
}) {
  const [sortCol, setSortCol] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [hiddenCols, setHiddenCols] = useState<Set<string>>(new Set());
  const [colsOpen, setColsOpen] = useState(false);

  const visibleColumns = useMemo(
    () => columns.filter((c) => !hiddenCols.has(c.key)),
    [columns, hiddenCols]
  );

  const sortedRows = useMemo(() => {
    if (!sortCol) return rows;
    const col = columns.find((c) => c.key === sortCol);
    if (!col?.sortValue) return rows;
    const getter = col.sortValue;
    return [...rows].sort((a, b) => {
      const va = getter(a);
      const vb = getter(b);
      const cmp =
        typeof va === 'number' && typeof vb === 'number'
          ? va - vb
          : String(va).localeCompare(String(vb), 'ar');
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [rows, columns, sortCol, sortDir]);

  if (rows.length === 0) {
    return <EmptyState title={emptyTitle} subtitle={emptySubtitle} action={emptyAction} />;
  }

  const allSelected = Boolean(
    selectable && selectedIds && rows.length > 0 && rows.every((r) => selectedIds.has(rowKey(r)))
  );

  return (
    <div className="space-y-3">
      {(bulkBar || enableColumnToggle) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex-1 min-w-0">{bulkBar}</div>
          {enableColumnToggle && (
            <div className="relative shrink-0">
              <Button size="sm" variant="secondary" onClick={() => setColsOpen((o) => !o)}>
                <Columns3 className="w-3.5 h-3.5" />
                الأعمدة
              </Button>
              {colsOpen && (
                <div
                  style={{
                    zIndex: 'var(--z-dropdown)' as unknown as number,
                    backgroundColor: 'var(--surface-2)',
                    borderColor: 'var(--line)',
                    boxShadow: 'var(--shadow-md)',
                  }}
                  className="squircle-lg border absolute end-0 mt-1.5 w-48 p-2 space-y-1"
                >
                  {columns
                    .filter((c) => c.hideable !== false)
                    .map((c) => {
                      const visible = !hiddenCols.has(c.key);
                      return (
                        <label
                          key={c.key}
                          className="flex items-center gap-2 px-2.5 py-1.5 text-[length:var(--text-caption)] text-[color:var(--text)] cursor-pointer hover:bg-[color:var(--surface-3)] rounded-lg"
                        >
                          <input
                            type="checkbox"
                            checked={visible}
                            onChange={() => {
                              setHiddenCols((prev) => {
                                const next = new Set(prev);
                                if (visible) next.add(c.key);
                                else next.delete(c.key);
                                return next;
                              });
                            }}
                          />
                          <span className="truncate">{c.header}</span>
                        </label>
                      );
                    })}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Desktop Bento Table */}
      <div
        style={{
          backgroundColor: 'var(--surface)',
          borderColor: 'var(--line)',
        }}
        className={`${renderMobileCard ? 'hidden md:block' : 'block'} bento-card border overflow-hidden`}
      >
        <div className="overflow-x-auto">
          <table className="w-full text-[length:var(--text-footnote)] border-collapse">
            <thead>
              <tr
                style={{
                  backgroundColor: 'var(--surface-2)',
                  borderColor: 'var(--line)',
                }}
                className="border-b text-[color:var(--text-2)]"
              >
                {selectable && (
                  <th className="w-10 px-3.5 py-2.5 text-start">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={onToggleAll}
                      aria-label="تحديد الكل"
                    />
                  </th>
                )}
                {visibleColumns.map((col) => (
                  <th
                    key={col.key}
                    className={`px-3.5 py-2.5 font-medium whitespace-nowrap text-[length:var(--text-caption)] ${
                      col.align === 'end' ? 'text-end' : 'text-start'
                    }`}
                  >
                    {col.sortable && col.sortValue ? (
                      <button
                        type="button"
                        onClick={() => {
                          if (sortCol === col.key) {
                            setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
                          } else {
                            setSortCol(col.key);
                            setSortDir('asc');
                          }
                        }}
                        className="inline-flex items-center gap-1 hover:text-[color:var(--text)]"
                      >
                        <span>{col.header}</span>
                        {sortCol === col.key &&
                          (sortDir === 'asc' ? (
                            <ArrowUp className="w-3 h-3" />
                          ) : (
                            <ArrowDown className="w-3 h-3" />
                          ))}
                      </button>
                    ) : (
                      col.header
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[color:var(--line)]">
              {sortedRows.map((row) => {
                const key = rowKey(row);
                const checked = Boolean(selectedIds?.has(key));
                return (
                  <tr
                    key={key}
                    style={{
                      height: 'var(--row-h)',
                      backgroundColor: checked ? 'var(--accent-soft)' : undefined,
                    }}
                    className="hover:bg-[color:var(--surface-hover)] transition-colors duration-[var(--dur-fast)]"
                  >
                    {selectable && (
                      <td className="px-3.5 py-2">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => onToggleRow?.(key)}
                          aria-label="تحديد الصف"
                        />
                      </td>
                    )}
                    {visibleColumns.map((col) => (
                      <td
                        key={col.key}
                        className={`px-3.5 py-2 tabular-nums ${
                          col.align === 'end' ? 'text-end' : 'text-start'
                        }`}
                      >
                        {col.render(row)}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Mobile Bento Card List (Zero Horizontal Scroll) */}
      {renderMobileCard && (
        <div
          style={{
            backgroundColor: 'var(--surface)',
            borderColor: 'var(--line)',
          }}
          className="md:hidden bento-card border overflow-hidden divide-y divide-[color:var(--line)]"
        >
          {sortedRows.map((row) => (
            <div key={rowKey(row)} className="p-3.5">
              {renderMobileCard(row)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export const EmptyState: React.FC<{
  icon?: React.ReactNode;
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
}> = ({ icon, title, subtitle, action }) => (
  <div
    style={{
      backgroundColor: 'var(--surface)',
      borderColor: 'var(--line)',
    }}
    className="bento-card border py-10 px-4 text-center space-y-2.5"
  >
    <div
      style={{ backgroundColor: 'var(--surface-2)', color: 'var(--text-3)', borderColor: 'var(--line)' }}
      className="w-11 h-11 rounded-full border mx-auto flex items-center justify-center"
    >
      {icon ?? <Inbox className="w-5 h-5" />}
    </div>
    <p className="text-[length:var(--text-body)] font-semibold text-[color:var(--text)]">{title}</p>
    {subtitle && (
      <p className="text-[length:var(--text-caption)] text-[color:var(--text-3)] max-w-md mx-auto">
        {subtitle}
      </p>
    )}
    {action && <div className="pt-1 flex justify-center">{action}</div>}
  </div>
);

export const SkeletonBlock: React.FC<{ className?: string }> = ({ className = 'h-10 w-full' }) => (
  <div
    style={{ backgroundColor: 'var(--surface-2)' }}
    className={`squircle-lg animate-pulse ${className}`}
  />
);
