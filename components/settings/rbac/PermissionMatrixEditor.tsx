'use client';

import React, { useMemo, useState } from 'react';
import {
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Grid3X3,
  ListChecks,
  Lock,
  Save,
  ShieldAlert,
  Square,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  ALL_PERMISSION_KEYS,
  PERMISSION_CATALOG,
  PERMISSION_CATEGORIES,
  type PermissionDefinition,
  type PermissionMatrixColumn,
  type PermissionRiskLevel,
} from '@/lib/rbac/catalog';
import { diffPermissions } from '@/lib/rbac/policy';
import { ConfirmationDialog } from '@/components/ui/Dialogs';
import { SearchInput } from '@/components/ui/DataStates';
import type { RoleDTO } from '@/types/domain';

const MATRIX_COLUMNS: Array<{ key: PermissionMatrixColumn; label: string }> = [
  { key: 'view', label: 'View' },
  { key: 'create', label: 'Create' },
  { key: 'update', label: 'Update' },
  { key: 'delete', label: 'Delete' },
  { key: 'export', label: 'Export' },
  { key: 'special', label: 'Special' },
];

const RISK_STYLES: Record<PermissionRiskLevel, string> = {
  read: 'border-zinc-500/25 bg-zinc-500/10 text-zinc-300',
  write: 'border-violet-500/25 bg-violet-500/10 text-violet-300',
  destructive: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
  admin: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
};

const RISK_LABELS: Record<PermissionRiskLevel, string> = {
  read: 'Read',
  write: 'Write',
  destructive: 'Destructive',
  admin: 'Admin',
};

export function PermissionMatrixEditor({
  role,
  canEdit,
  saving,
  onSave,
  onCancel,
}: {
  role: RoleDTO;
  canEdit: boolean;
  saving?: boolean;
  onSave: (permissions: string[], reason?: string) => Promise<void>;
  onCancel: () => void;
}) {
  const isLocked = role.isProtected || role.slug === 'super_admin';
  const readOnly = !canEdit || isLocked;

  const [viewMode, setViewMode] = useState<'categories' | 'matrix'>('categories');
  const [search, setSearch] = useState('');
  const [selectedSet, setSelectedSet] = useState<Set<string>>(
    () => new Set(isLocked ? ALL_PERMISSION_KEYS : role.permissions)
  );
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(
    () => new Set(PERMISSION_CATEGORIES.map((c) => c.category))
  );
  const [reason, setReason] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);

  const normalizedSearch = search.trim().toLowerCase();

  const filteredCategories = useMemo(() => {
    if (!normalizedSearch) return PERMISSION_CATEGORIES;
    return PERMISSION_CATEGORIES.map((cat) => ({
      ...cat,
      permissions: cat.permissions.filter(
        (p) =>
          p.key.toLowerCase().includes(normalizedSearch) ||
          p.label.toLowerCase().includes(normalizedSearch) ||
          p.description.toLowerCase().includes(normalizedSearch) ||
          cat.category.toLowerCase().includes(normalizedSearch)
      ),
    })).filter((cat) => cat.permissions.length > 0);
  }, [normalizedSearch]);

  const matrixRows = useMemo(() => {
    const rowMap = new Map<
      string,
      {
        rowLabel: string;
        category: string;
        cells: Partial<Record<PermissionMatrixColumn, PermissionDefinition>>;
      }
    >();

    for (const perm of PERMISSION_CATALOG) {
      if (
        normalizedSearch &&
        !perm.key.toLowerCase().includes(normalizedSearch) &&
        !perm.label.toLowerCase().includes(normalizedSearch) &&
        !perm.matrixRow.toLowerCase().includes(normalizedSearch)
      ) {
        continue;
      }
      const existing = rowMap.get(perm.matrixRow);
      if (existing) {
        existing.cells[perm.matrixColumn] = perm;
      } else {
        rowMap.set(perm.matrixRow, {
          rowLabel: perm.matrixRow,
          category: perm.category,
          cells: { [perm.matrixColumn]: perm },
        });
      }
    }
    return Array.from(rowMap.values());
  }, [normalizedSearch]);

  const diff = useMemo(
    () => diffPermissions(role.permissions, Array.from(selectedSet)),
    [role.permissions, selectedSet]
  );
  const hasChanges = diff.added.length > 0 || diff.removed.length > 0;

  const togglePermission = (key: string) => {
    if (readOnly) return;
    setSelectedSet((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const setCategoryAll = (perms: PermissionDefinition[], enabled: boolean) => {
    if (readOnly) return;
    setSelectedSet((prev) => {
      const next = new Set(prev);
      for (const p of perms) {
        if (enabled) next.add(p.key);
        else next.delete(p.key);
      }
      return next;
    });
  };

  const toggleCategoryExpand = (cat: string) => {
    setExpandedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  };

  const handleSaveRequest = async () => {
    if (readOnly || !hasChanges) return;
    if (diff.dangerousChanges.length > 0) {
      setConfirmOpen(true);
      return;
    }
    await onSave(Array.from(selectedSet), reason.trim() || undefined);
  };

  return (
    <div className="space-y-4">
      {isLocked ? (
        <div className="flex items-start gap-2.5 rounded-md border border-violet-500/30 bg-violet-500/10 p-3 text-xs text-violet-200">
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-violet-400" />
          <div>
            <div className="font-semibold">Protected Super Admin Role</div>
            <p className="mt-0.5 text-violet-300/90">
              Super Admin enforces full system permissions ({ALL_PERMISSION_KEYS.length}/
              {ALL_PERMISSION_KEYS.length}) and is locked against privilege reduction or
              deactivation.
            </p>
          </div>
        </div>
      ) : null}

      {/* Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-white/[0.08] bg-[#0c0e12] p-3">
        <div className="flex w-full flex-1 flex-wrap items-center gap-2 sm:w-auto">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="Filter permissions by module, key, or action..."
            className="w-full sm:w-64 sm:flex-1 sm:max-w-xs"
          />
          <div className="inline-flex w-full rounded-md border border-white/[0.08] bg-[#161920] p-0.5 sm:w-auto">
            <button
              type="button"
              onClick={() => setViewMode('categories')}
              className={cn(
                'inline-flex flex-1 sm:flex-initial items-center justify-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors',
                viewMode === 'categories'
                  ? 'bg-violet-600 text-white'
                  : 'text-zinc-400 hover:text-zinc-200'
              )}
            >
              <ListChecks className="h-3.5 w-3.5" />
              Categorized
            </button>
            <button
              type="button"
              onClick={() => setViewMode('matrix')}
              className={cn(
                'inline-flex flex-1 sm:flex-initial items-center justify-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors',
                viewMode === 'matrix'
                  ? 'bg-violet-600 text-white'
                  : 'text-zinc-400 hover:text-zinc-200'
              )}
            >
              <Grid3X3 className="h-3.5 w-3.5" />
              Matrix
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono-tabular text-xs text-zinc-300">
            Enabled:{' '}
            <strong className="text-violet-300">{selectedSet.size}</strong> /{' '}
            {ALL_PERMISSION_KEYS.length}
          </span>
          {!readOnly ? (
            <>
              <button
                type="button"
                onClick={() => setSelectedSet(new Set(ALL_PERMISSION_KEYS))}
                className="rounded border border-white/[0.08] bg-[#161920] px-2.5 py-1 text-xs font-medium text-zinc-300 hover:bg-white/[0.06]"
              >
                Select All
              </button>
              <button
                type="button"
                onClick={() => setSelectedSet(new Set())}
                className="rounded border border-white/[0.08] bg-[#161920] px-2.5 py-1 text-xs font-medium text-zinc-300 hover:bg-white/[0.06]"
              >
                Clear All
              </button>
            </>
          ) : null}
        </div>
      </div>

      {/* Categorized View */}
      {viewMode === 'categories' ? (
        <div className="max-h-[46vh] space-y-2.5 overflow-y-auto pr-1">
          {filteredCategories.map((cat) => {
            const expanded = expandedCategories.has(cat.category) || Boolean(normalizedSearch);
            const enabledInCat = cat.permissions.filter((p) =>
              selectedSet.has(p.key)
            ).length;
            return (
              <div
                key={cat.category}
                className="overflow-hidden rounded-lg border border-white/[0.08] bg-[#0c0e12]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] bg-[#161920]/70 px-3.5 py-2.5">
                  <button
                    type="button"
                    onClick={() => toggleCategoryExpand(cat.category)}
                    className="flex items-center gap-2 text-left text-xs font-semibold text-zinc-100"
                  >
                    {expanded ? (
                      <ChevronDown className="h-3.5 w-3.5 text-zinc-400" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 text-zinc-400" />
                    )}
                    <span>{cat.category}</span>
                    <span className="font-mono-tabular text-[11px] font-normal text-zinc-400">
                      ({enabledInCat}/{cat.permissions.length})
                    </span>
                  </button>

                  {!readOnly ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setCategoryAll(cat.permissions, true)}
                        className="rounded border border-white/[0.08] bg-[#111318] px-2 py-0.5 text-[11px] text-zinc-300 hover:bg-white/[0.06]"
                      >
                        Select All
                      </button>
                      <button
                        type="button"
                        onClick={() => setCategoryAll(cat.permissions, false)}
                        className="rounded border border-white/[0.08] bg-[#111318] px-2 py-0.5 text-[11px] text-zinc-400 hover:bg-white/[0.06]"
                      >
                        Clear
                      </button>
                    </div>
                  ) : null}
                </div>

                {expanded ? (
                  <div className="divide-y divide-white/[0.05]">
                    {cat.permissions.map((perm) => {
                      const checked = selectedSet.has(perm.key);
                      return (
                        <label
                          key={perm.key}
                          className={cn(
                            'flex items-start justify-between gap-3 px-3.5 py-2.5 transition-colors',
                            readOnly
                              ? 'cursor-default'
                              : 'cursor-pointer hover:bg-white/[0.025]',
                            checked ? 'bg-violet-500/[0.04]' : ''
                          )}
                        >
                          <div className="flex min-w-0 items-start gap-2.5">
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={readOnly}
                              onChange={() => togglePermission(perm.key)}
                              className="sr-only"
                            />
                            <span className="mt-0.5 shrink-0 text-violet-400">
                              {checked ? (
                                <CheckSquare className="h-4 w-4 text-violet-400" />
                              ) : (
                                <Square className="h-4 w-4 text-zinc-600" />
                              )}
                            </span>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span className="text-xs font-medium text-zinc-100">
                                  {perm.label}
                                </span>
                                <span className="font-mono-tabular break-all text-[11px] text-zinc-500">
                                  {perm.key}
                                </span>
                              </div>
                              <p className="mt-0.5 text-[11px] text-zinc-400">
                                {perm.description}
                              </p>
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            {perm.dangerous ? (
                              <ShieldAlert
                                className="h-3.5 w-3.5 text-amber-400"
                                aria-label="High-impact permission"
                              />
                            ) : null}
                            <span
                              className={cn(
                                'rounded border px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide',
                                RISK_STYLES[perm.riskLevel]
                              )}
                            >
                              {RISK_LABELS[perm.riskLevel]}
                            </span>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : (
        /* Matrix Grid View */
        <div className="max-h-[46vh] overflow-auto rounded-lg border border-white/[0.08] bg-[#0c0e12]">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 z-20 border-b border-white/[0.08] bg-[#161920] text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
              <tr>
                <th className="sticky left-0 z-30 bg-[#161920] px-3.5 py-2.5">
                  Module / Resource
                </th>
                {MATRIX_COLUMNS.map((col) => (
                  <th key={col.key} className="px-2.5 py-2.5 text-center">
                    {col.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {matrixRows.map((row) => (
                <tr key={row.rowLabel} className="hover:bg-white/[0.02]">
                  <td className="sticky left-0 z-10 bg-[#0c0e12] px-3.5 py-2.5 border-r border-white/[0.05]">
                    <div className="font-medium text-zinc-100 whitespace-nowrap">
                      {row.rowLabel}
                    </div>
                    <div className="text-[11px] text-zinc-500 whitespace-nowrap">
                      {row.category}
                    </div>
                  </td>
                  {MATRIX_COLUMNS.map((col) => {
                    const perm = row.cells[col.key];
                    if (!perm) {
                      return (
                        <td
                          key={col.key}
                          className="px-2.5 py-2.5 text-center text-zinc-700"
                        >
                          —
                        </td>
                      );
                    }
                    const checked = selectedSet.has(perm.key);
                    return (
                      <td key={col.key} className="px-2.5 py-2.5 text-center">
                        <button
                          type="button"
                          disabled={readOnly}
                          onClick={() => togglePermission(perm.key)}
                          title={`${perm.label} (${perm.key})`}
                          className={cn(
                            'inline-flex h-7 w-7 items-center justify-center rounded border transition-colors',
                            checked
                              ? 'border-violet-500/50 bg-violet-600/25 text-violet-300'
                              : 'border-white/[0.08] bg-[#111318] text-zinc-600 hover:border-white/[0.18]',
                            readOnly ? 'cursor-default opacity-80' : 'cursor-pointer'
                          )}
                        >
                          {checked ? (
                            <CheckSquare className="h-3.5 w-3.5" />
                          ) : (
                            <Square className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Diff summary & Save Footer */}
      {!readOnly ? (
        <div className="space-y-3 border-t border-white/[0.08] pt-3">
          {hasChanges ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-white/[0.08] bg-[#0c0e12] px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-emerald-400">+{diff.added.length} added</span>
                <span className="text-rose-400">-{diff.removed.length} removed</span>
                {diff.dangerousChanges.length > 0 ? (
                  <span className="inline-flex items-center gap-1 text-amber-300">
                    <ShieldAlert className="h-3.5 w-3.5" />
                    {diff.dangerousChanges.length} high-impact permission change(s)
                  </span>
                ) : null}
              </div>
            </div>
          ) : null}

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Optional audit reason for permission change..."
              className="h-9 flex-1 rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500/70 focus:outline-none"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onCancel}
                className="h-9 rounded-md border border-white/[0.08] bg-[#161920] px-3.5 text-xs font-medium text-zinc-300 hover:bg-white/[0.06]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving || !hasChanges}
                onClick={() => void handleSaveRequest()}
                className="inline-flex h-9 items-center gap-1.5 rounded-md bg-violet-600 px-4 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {saving ? 'Applying...' : 'Save Permissions'}
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex justify-end border-t border-white/[0.08] pt-3">
          <button
            type="button"
            onClick={onCancel}
            className="h-9 rounded-md border border-white/[0.08] bg-[#161920] px-4 text-xs font-medium text-zinc-300 hover:bg-white/[0.06]"
          >
            Close
          </button>
        </div>
      )}

      <ConfirmationDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={() => {
          setConfirmOpen(false);
          void onSave(Array.from(selectedSet), reason.trim() || undefined);
        }}
        title="Confirm High-Impact Permission Changes"
        whatWillHappen={`You are modifying ${diff.dangerousChanges.length} administrative or destructive permission(s) on role "${role.name}". Active users assigned to this role will receive updated effective permissions on their very next API request.`}
        affectedRecords={`${role.assignedUsersCount ?? 0} assigned user(s) · ${diff.dangerousChanges.slice(0, 4).join(', ')}${diff.dangerousChanges.length > 4 ? '…' : ''}`}
        reversible={true}
        danger={false}
        confirmLabel="Apply Permission Changes"
        loading={saving}
      />
    </div>
  );
}
