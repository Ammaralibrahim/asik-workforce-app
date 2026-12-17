'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bookmark,
  ChevronDown,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  Star,
  Trash2,
  AlertTriangle,
} from 'lucide-react';
import { apiFetch, throwApiError } from '@/lib/client-api';
import { CACHE_POLICY } from '@/lib/cache-policy';
import { useAppStore } from '@/stores/app-store';
import { FormDialog } from '@/components/ui/Dialogs';
import { cn } from '@/lib/utils';
import type { SavedFilterDTO, SavedFilterModuleType } from '@/types/domain';

interface SavedFilterBarProps {
  module: SavedFilterModuleType;
  currentConfig: Record<string, unknown>;
  onApplyFilter: (config: Record<string, unknown>, filterName: string) => void;
  onResetFilters: () => void;
  hasActiveFilters: boolean;
  compact?: boolean;
}

export function SavedFilterBar({
  module,
  currentConfig,
  onApplyFilter,
  onResetFilters,
  hasActiveFilters,
  compact = false,
}: SavedFilterBarProps) {
  const queryClient = useQueryClient();
  const notify = useAppStore((s) => s.notify);

  const [menuOpen, setMenuOpen] = useState(false);
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [editingFilter, setEditingFilter] = useState<SavedFilterDTO | null>(null);

  const [presetName, setPresetName] = useState('');
  const [presetFavorite, setPresetFavorite] = useState(false);
  const [updateWithCurrentConfig, setUpdateWithCurrentConfig] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [pendingActionId, setPendingActionId] = useState<string | null>(null);

  const dropdownRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(e.target as Node)
      ) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [menuOpen]);

  const filtersQuery = useQuery({
    queryKey: ['saved-filters', module],
    staleTime: CACHE_POLICY.savedFilters.staleTime,
    gcTime: CACHE_POLICY.savedFilters.gcTime,
    queryFn: async () => {
      const res = await apiFetch<{ filters: SavedFilterDTO[] }>(
        `/api/saved-filters?module=${encodeURIComponent(module)}`
      );
      if (!res.ok || !res.data) {
        throwApiError(res, 'Failed to load saved filters.');
      }
      return res.data.filters;
    },
  });

  const filters = filtersQuery.data ?? [];
  const favoriteFilters = filters.filter((f) => f.isFavorite).slice(0, 4);

  const saveMutation = useMutation({
    mutationFn: async (payload: {
      id?: string;
      name: string;
      isFavorite: boolean;
      config?: Record<string, unknown>;
    }) => {
      if (payload.id) {
        const res = await apiFetch<{ filter: SavedFilterDTO }>(
          `/api/saved-filters/${encodeURIComponent(payload.id)}`,
          {
            method: 'PATCH',
            body: JSON.stringify({
              name: payload.name,
              isFavorite: payload.isFavorite,
              ...(payload.config ? { config: payload.config } : {}),
            }),
          }
        );
        if (!res.ok || !res.data) throwApiError(res, 'Could not update preset.');
        return res.data.filter;
      }

      const res = await apiFetch<{ filter: SavedFilterDTO }>('/api/saved-filters', {
        method: 'POST',
        body: JSON.stringify({
          name: payload.name,
          module,
          isFavorite: payload.isFavorite,
          config: payload.config ?? currentConfig,
        }),
      });
      if (!res.ok || !res.data) throwApiError(res, 'Could not save filter preset.');
      return res.data.filter;
    },
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: ['saved-filters', module] });
      setActivePresetId(saved._id);
      setSaveDialogOpen(false);
      setEditingFilter(null);
      setPresetName('');
      setFormError(null);
      notify({
        type: 'success',
        title: editingFilter ? 'Filter preset updated' : 'Filter preset saved',
        message: `"${saved.name}" is ready in your saved presets.`,
      });
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : 'Unable to save filter preset.');
    },
  });

  const handleToggleFavorite = async (filter: SavedFilterDTO) => {
    if (pendingActionId) return;
    setPendingActionId(`fav-${filter._id}`);
    try {
      const res = await apiFetch<{ filter: SavedFilterDTO }>(
        `/api/saved-filters/${encodeURIComponent(filter._id)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ isFavorite: !filter.isFavorite }),
        }
      );
      if (!res.ok) {
        notify({
          type: 'error',
          title: 'Could not update favorite',
          message: res.error,
        });
        return;
      }
      void queryClient.invalidateQueries({ queryKey: ['saved-filters', module] });
    } finally {
      setPendingActionId(null);
    }
  };

  const handleDelete = async (filter: SavedFilterDTO) => {
    if (pendingActionId) return;
    setPendingActionId(`del-${filter._id}`);
    try {
      const res = await apiFetch<{ deleted: boolean }>(
        `/api/saved-filters/${encodeURIComponent(filter._id)}`,
        { method: 'DELETE' }
      );
      if (!res.ok) {
        notify({
          type: 'error',
          title: 'Could not delete preset',
          message: res.error,
        });
        return;
      }
      if (activePresetId === filter._id) setActivePresetId(null);
      void queryClient.invalidateQueries({ queryKey: ['saved-filters', module] });
      notify({
        type: 'info',
        title: 'Filter preset deleted',
        message: `"${filter.name}" was removed.`,
      });
    } finally {
      setPendingActionId(null);
    }
  };

  const applyPreset = (filter: SavedFilterDTO) => {
    setActivePresetId(filter._id);
    setMenuOpen(false);
    if (filter.warnings && filter.warnings.length > 0) {
      notify({
        type: 'warning',
        title: 'Saved filter partially adjusted',
        message: filter.warnings[0],
      });
    }
    onApplyFilter(filter.config, filter.name);
  };

  const openCreateModal = () => {
    setEditingFilter(null);
    setPresetName('');
    setPresetFavorite(false);
    setUpdateWithCurrentConfig(true);
    setFormError(null);
    setSaveDialogOpen(true);
    setMenuOpen(false);
  };

  const openEditModal = (filter: SavedFilterDTO) => {
    setEditingFilter(filter);
    setPresetName(filter.name);
    setPresetFavorite(filter.isFavorite);
    setUpdateWithCurrentConfig(false);
    setFormError(null);
    setSaveDialogOpen(true);
    setMenuOpen(false);
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const trimmed = presetName.trim();
    if (trimmed.length < 2) {
      setFormError('Preset name must be at least 2 characters.');
      return;
    }
    saveMutation.mutate({
      id: editingFilter?._id,
      name: trimmed,
      isFavorite: presetFavorite,
      config: editingFilter
        ? updateWithCurrentConfig
          ? currentConfig
          : undefined
        : currentConfig,
    });
  };

  return (
    <>
      <div
        className={cn(
          'flex flex-wrap items-center gap-1.5 sm:gap-2',
          !compact && 'rounded-lg border border-white/[0.08] bg-[#0e1015] px-2.5 py-2 sm:px-3'
        )}
      >
        <div className="relative" ref={dropdownRef}>
          <button
            type="button"
            onClick={() => setMenuOpen((p) => !p)}
            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-white/[0.09] bg-[#161920] px-2.5 text-xs font-medium text-zinc-200 hover:border-white/[0.16] hover:bg-white/[0.05] whitespace-nowrap"
          >
            <Bookmark className="h-3.5 w-3.5 text-violet-400" />
            <span>Saved Presets</span>
            {filters.length > 0 ? (
              <span className="font-mono-tabular text-[11px] text-zinc-400">
                ({filters.length})
              </span>
            ) : null}
            <ChevronDown className="h-3 w-3 text-zinc-500" />
          </button>

          {menuOpen ? (
            <div className="fixed inset-x-3 z-40 mt-1.5 rounded-lg border border-white/[0.1] bg-[#111318] p-2 shadow-2xl sm:inset-x-auto sm:absolute sm:left-0 sm:top-full sm:w-80">
              <div className="mb-1.5 flex items-center justify-between border-b border-white/[0.08] px-2 pb-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                  My {module.replace('_', ' ')} Presets
                </span>
                <button
                  type="button"
                  onClick={openCreateModal}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-violet-300 hover:text-violet-200"
                >
                  <Plus className="h-3 w-3" />
                  Save Current
                </button>
              </div>

              {filtersQuery.isLoading ? (
                <div className="flex items-center gap-2 px-2 py-4 text-xs text-zinc-400">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-400" />
                  Loading presets...
                </div>
              ) : filtersQuery.isError ? (
                <div className="p-2 text-xs text-rose-300">
                  Failed to load saved presets.
                </div>
              ) : filters.length === 0 ? (
                <div className="px-2 py-4 text-center text-xs text-zinc-500">
                  No saved filter presets for this module yet.
                </div>
              ) : (
                <div className="max-h-64 space-y-1 overflow-y-auto">
                  {filters.map((f) => {
                    const isDeleting = pendingActionId === `del-${f._id}`;
                    const isTogglingFav = pendingActionId === `fav-${f._id}`;
                    const hasWarnings = (f.warnings?.length ?? 0) > 0;
                    return (
                      <div
                        key={f._id}
                        className={cn(
                          'flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs',
                          activePresetId === f._id
                            ? 'border-violet-500/40 bg-violet-500/15'
                            : 'border-white/[0.06] bg-[#161920]/70 hover:border-white/[0.12]'
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => applyPreset(f)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="flex items-center gap-1.5">
                            <span
                              dir="auto"
                              className="truncate font-medium text-zinc-200"
                            >
                              {f.name}
                            </span>
                            {hasWarnings ? (
                              <AlertTriangle
                                className="h-3 w-3 shrink-0 text-amber-400"
                                aria-label="Filter has obsolete fields"
                              />
                            ) : null}
                          </div>
                        </button>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            disabled={Boolean(pendingActionId)}
                            onClick={() => void handleToggleFavorite(f)}
                            title={
                              f.isFavorite
                                ? 'Remove from quick bar'
                                : 'Pin to quick bar'
                            }
                            className="rounded p-1 text-zinc-400 hover:bg-white/[0.06] hover:text-amber-300 disabled:opacity-50"
                          >
                            {isTogglingFav ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Star
                                className={cn(
                                  'h-3 w-3',
                                  f.isFavorite
                                    ? 'fill-amber-400 text-amber-400'
                                    : ''
                                )}
                              />
                            )}
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(pendingActionId)}
                            onClick={() => openEditModal(f)}
                            title="Edit preset"
                            className="rounded p-1 text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200 disabled:opacity-50"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(pendingActionId)}
                            onClick={() => void handleDelete(f)}
                            title="Delete preset"
                            className="rounded p-1 text-zinc-400 hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-50"
                          >
                            {isDeleting ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Trash2 className="h-3 w-3" />
                            )}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : null}
        </div>

        {/* Favorite quick-apply buttons */}
        {favoriteFilters.map((fav) => (
          <button
            key={fav._id}
            type="button"
            onClick={() => applyPreset(fav)}
            className={cn(
              'inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs font-medium whitespace-nowrap transition-colors',
              activePresetId === fav._id
                ? 'border-violet-500/45 bg-violet-500/20 text-violet-200'
                : 'border-white/[0.08] bg-[#161920] text-zinc-300 hover:border-white/[0.15] hover:text-zinc-100'
            )}
          >
            <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
            <span dir="auto" className="max-w-[140px] truncate">
              {fav.name}
            </span>
          </button>
        ))}

        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex h-7 items-center gap-1 rounded-md border border-white/[0.08] bg-[#161920] px-2.5 text-xs font-medium text-zinc-300 hover:border-violet-500/40 hover:text-violet-200 whitespace-nowrap"
        >
          <Plus className="h-3.5 w-3.5 text-violet-400" />
          <span>Save Filter</span>
        </button>

        {hasActiveFilters ? (
          <button
            type="button"
            onClick={() => {
              setActivePresetId(null);
              onResetFilters();
            }}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-white/[0.08] bg-[#161920] px-2.5 text-xs font-medium text-zinc-400 hover:border-white/[0.16] hover:text-zinc-100 whitespace-nowrap"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Reset</span>
          </button>
        ) : null}
      </div>

      <FormDialog
        open={saveDialogOpen}
        onClose={() => {
          if (!saveMutation.isPending) setSaveDialogOpen(false);
        }}
        title={editingFilter ? 'Edit Saved Filter' : 'Save Filter Preset'}
        description="Filter presets are private to your account and validate strictly against module conditions."
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleFormSubmit} className="space-y-4">
          {formError ? (
            <div className="rounded-md border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-300">
              {formError}
            </div>
          ) : null}
          <div>
            <label className="block text-xs font-medium text-zinc-300">
              Preset Name
            </label>
            <input
              type="text"
              dir="auto"
              required
              minLength={2}
              maxLength={80}
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              placeholder="e.g. ASIK Incomplete Shifts / العمال المتأخرين"
              className="mt-1 h-9 w-full rounded-md border border-white/[0.1] bg-[#0c0e12] px-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500 focus:outline-none"
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={presetFavorite}
              onChange={(e) => setPresetFavorite(e.target.checked)}
              className="h-4 w-4 rounded border-white/20 bg-[#0c0e12] text-violet-600 focus:ring-violet-500"
            />
            <span>Pin to quick favorites bar</span>
          </label>

          {editingFilter ? (
            <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={updateWithCurrentConfig}
                onChange={(e) => setUpdateWithCurrentConfig(e.target.checked)}
                className="h-4 w-4 rounded border-white/20 bg-[#0c0e12] text-violet-600 focus:ring-violet-500"
              />
              <span>Overwrite preset conditions with currently active filters</span>
            </label>
          ) : null}

          <div className="flex items-center justify-end gap-2 border-t border-white/[0.08] pt-3">
            <button
              type="button"
              disabled={saveMutation.isPending}
              onClick={() => setSaveDialogOpen(false)}
              className="rounded-md border border-white/[0.08] bg-[#161920] px-3 py-1.5 text-xs font-medium text-zinc-300 hover:bg-white/[0.06]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saveMutation.isPending}
              className="inline-flex items-center gap-1.5 rounded-md bg-violet-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50"
            >
              {saveMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : null}
              <span>
                {saveMutation.isPending
                  ? 'Saving...'
                  : editingFilter
                    ? 'Save Changes'
                    : 'Save Preset'}
              </span>
            </button>
          </div>
        </form>
      </FormDialog>
    </>
  );
}
