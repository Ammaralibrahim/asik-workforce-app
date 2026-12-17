'use client';

import React, { useState } from 'react';
import { useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import {
  Copy,
  Edit3,
  Loader2,
  Lock,
  Plus,
  Shield,
  SlidersHorizontal,
  Trash2,
  Users,
} from 'lucide-react';
import { CACHE_POLICY } from '@/lib/cache-policy';
import { useAppStore } from '@/stores/app-store';
import { usePermissions } from '@/hooks/use-permissions';
import { apiFetch, throwApiError } from '@/lib/client-api';
import { ALL_PERMISSION_KEYS } from '@/lib/rbac/catalog';
import { formatDateTimeDamascus } from '@/lib/timezone';
import { ConfirmationDialog, FormDialog } from '@/components/ui/Dialogs';
import { ErrorState, LoadingState } from '@/components/ui/DataStates';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { PermissionMatrixEditor } from './PermissionMatrixEditor';
import type { RoleDTO } from '@/types/domain';

interface ExtendedRoleDTO extends RoleDTO {
  createdByName?: string;
  updatedByName?: string;
}

const inputClass =
  'mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500/70 focus:outline-none focus:ring-2 focus:ring-violet-500/20';

export function RolesManagementTab() {
  const queryClient = useQueryClient();
  const notify = useAppStore((s) => s.notify);
  const { can } = usePermissions();

  const canCreate = can('roles.definitions.create');
  const canUpdate = can('roles.definitions.update');
  const canDelete = can('roles.definitions.delete');

  const rolesQuery = useQuery({
    queryKey: ['rbac', 'roles'],
    queryFn: async () => {
      const res = await apiFetch<{ roles: ExtendedRoleDTO[] }>('/api/rbac/roles');
      if (!res.ok || !res.data) {
        throwApiError(res, 'Could not load roles.');
      }
      return res.data.roles;
    },
    ...CACHE_POLICY.referenceCatalog,
    placeholderData: keepPreviousData,
  });

  const roles = rolesQuery.data ?? [];

  // Create / Duplicate modal
  const [createOpen, setCreateOpen] = useState(false);
  const [duplicateSource, setDuplicateSource] = useState<ExtendedRoleDTO | null>(null);
  const [newName, setNewName] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newIsActive, setNewIsActive] = useState(true);
  const [newTemplateId, setNewTemplateId] = useState('');
  const [newReason, setNewReason] = useState('');
  const [creating, setCreating] = useState(false);

  // Edit metadata modal
  const [editingMetaRole, setEditingMetaRole] = useState<ExtendedRoleDTO | null>(null);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editActive, setEditActive] = useState(true);
  const [editReason, setEditReason] = useState('');
  const [savingMeta, setSavingMeta] = useState(false);

  // Permission editor modal
  const [matrixRole, setMatrixRole] = useState<ExtendedRoleDTO | null>(null);
  const [savingMatrix, setSavingMatrix] = useState(false);

  // Delete confirmation modal
  const [deletingRole, setDeletingRole] = useState<ExtendedRoleDTO | null>(null);
  const [deleting, setDeleting] = useState(false);

  const invalidateRbac = () => {
    void queryClient.invalidateQueries({ queryKey: ['rbac'] });
    void queryClient.invalidateQueries({ queryKey: ['activity-log'] });
  };

  const openCreateModal = (source?: ExtendedRoleDTO) => {
    setDuplicateSource(source ?? null);
    setNewName(source ? `${source.name} Copy` : '');
    setNewDescription(source ? source.description : '');
    setNewIsActive(true);
    setNewTemplateId(source ? source._id : '');
    setNewReason('');
    setCreateOpen(true);
  };

  const handleCreateRole = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const res = await apiFetch<{ role: ExtendedRoleDTO }>('/api/rbac/roles', {
        method: 'POST',
        body: JSON.stringify({
          name: newName.trim(),
          description: newDescription.trim(),
          isActive: newIsActive,
          duplicateFromRoleId: newTemplateId || undefined,
          permissions: [],
          reason: newReason.trim() || undefined,
        }),
      });
      if (!res.ok || !res.data) {
        notify({ type: 'error', title: 'Could not create role', message: res.error });
        return;
      }
      notify({
        type: 'success',
        title: duplicateSource ? 'Role duplicated' : 'Custom role created',
        message: `Role "${res.data.role.name}" is ready for permission assignment.`,
      });
      setCreateOpen(false);
      invalidateRbac();
      // Open matrix editor right away so admin can tune permissions smoothly
      setMatrixRole(res.data.role);
    } finally {
      setCreating(false);
    }
  };

  const openEditMeta = (role: ExtendedRoleDTO) => {
    setEditingMetaRole(role);
    setEditName(role.name);
    setEditDesc(role.description);
    setEditActive(role.isActive);
    setEditReason('');
  };

  const handleSaveMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMetaRole) return;
    setSavingMeta(true);
    try {
      const res = await apiFetch<{ role: ExtendedRoleDTO }>(
        `/api/rbac/roles/${editingMetaRole._id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            name: editingMetaRole.isProtected ? undefined : editName.trim(),
            description: editDesc.trim(),
            isActive: editingMetaRole.isProtected ? undefined : editActive,
            reason: editReason.trim() || undefined,
          }),
        }
      );
      if (!res.ok) {
        notify({ type: 'error', title: 'Role update failed', message: res.error });
        return;
      }
      notify({ type: 'success', title: 'Role updated' });
      setEditingMetaRole(null);
      invalidateRbac();
    } finally {
      setSavingMeta(false);
    }
  };

  const handleSaveMatrix = async (permissions: string[], reason?: string) => {
    if (!matrixRole) return;
    setSavingMatrix(true);
    try {
      const res = await apiFetch<{ role: ExtendedRoleDTO }>(
        `/api/rbac/roles/${matrixRole._id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ permissions, reason }),
        }
      );
      if (!res.ok) {
        notify({ type: 'error', title: 'Permission update failed', message: res.error });
        return;
      }
      notify({
        type: 'success',
        title: 'Role permissions updated',
        message: `Changes applied immediately for "${matrixRole.name}".`,
      });
      setMatrixRole(null);
      invalidateRbac();
    } finally {
      setSavingMatrix(false);
    }
  };

  const handleDeleteRole = async () => {
    if (!deletingRole) return;
    setDeleting(true);
    try {
      const res = await apiFetch(`/api/rbac/roles/${deletingRole._id}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        notify({ type: 'error', title: 'Cannot delete role', message: res.error });
        return;
      }
      notify({
        type: 'success',
        title: 'Custom role deleted',
        message: `Role "${deletingRole.name}" was permanently removed.`,
      });
      setDeletingRole(null);
      invalidateRbac();
    } finally {
      setDeleting(false);
    }
  };

  if (rolesQuery.isLoading && !rolesQuery.data) return <LoadingState rows={6} />;
  if (rolesQuery.isError && !rolesQuery.data) {
    return (
      <ErrorState
        error={rolesQuery.error}
        onRetry={() => rolesQuery.refetch()}
      />
    );
  }

  return (
    <div className="space-y-4">
      {rolesQuery.isError && rolesQuery.data ? (
        <ErrorState
          title="Background refresh delayed"
          error={rolesQuery.error}
          onRetry={() => void rolesQuery.refetch()}
        />
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/[0.08] bg-[#111318] p-4">
        <div>
          <h3 className="font-display text-sm font-semibold text-zinc-100">
            Role Definitions &amp; Permission Sets ({roles.length})
          </h3>
          <p className="mt-0.5 text-xs text-zinc-400">
            Configure granular permissions per role. Changes propagate immediately to assigned users without redeployment.
          </p>
        </div>
        {canCreate ? (
          <button
            type="button"
            onClick={() => openCreateModal()}
            className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-md bg-violet-600 px-3.5 text-xs font-medium text-white hover:bg-violet-500 sm:w-auto whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            Create Custom Role
          </button>
        ) : null}
      </div>

      {/* Mobile Role Cards */}
      <div className="space-y-2.5 md:hidden">
        {roles.map((role) => {
          const canDeleteThis =
            canDelete &&
            !role.isProtected &&
            !role.isSystemRole &&
            (role.assignedUsersCount ?? 0) === 0;
          return (
            <div
              key={role._id}
              className="rounded-lg border border-white/[0.08] bg-[#111318] p-3.5 space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    {role.isProtected ? (
                      <Lock className="h-3.5 w-3.5 shrink-0 text-violet-400" />
                    ) : (
                      <Shield className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                    )}
                    <span className="text-sm font-medium text-zinc-100">{role.name}</span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-zinc-500">
                    {role.isProtected
                      ? 'Protected System Role'
                      : role.isSystemRole
                      ? 'Built-in Role'
                      : 'Custom Role'}
                  </div>
                </div>
                <StatusBadge status={role.isActive ? 'active' : 'inactive'} />
              </div>

              {role.description ? (
                <p className="text-xs text-zinc-400 leading-relaxed">{role.description}</p>
              ) : null}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.05] pt-2 text-xs">
                <div className="flex items-center gap-3 font-mono-tabular text-zinc-300">
                  <span className="inline-flex items-center gap-1">
                    <Users className="h-3.5 w-3.5 text-zinc-500" />
                    {role.assignedUsersCount ?? 0} users
                  </span>
                  <span>
                    {role.enabledPermissionsCount ?? role.permissions.length} /{' '}
                    {ALL_PERMISSION_KEYS.length} perms
                  </span>
                </div>
                {role.updatedAt ? (
                  <span className="font-mono-tabular text-[11px] text-zinc-500">
                    {formatDateTimeDamascus(role.updatedAt)}
                  </span>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-1.5 border-t border-white/[0.05] pt-2">
                <button
                  type="button"
                  onClick={() => setMatrixRole(role)}
                  className="inline-flex h-8 items-center gap-1 rounded-md border border-violet-500/30 bg-violet-500/10 px-2.5 text-xs font-medium text-violet-200 hover:bg-violet-500/20"
                >
                  <SlidersHorizontal className="h-3 w-3" />
                  {canUpdate && !role.isProtected ? 'Permissions' : 'Inspect'}
                </button>
                {canUpdate ? (
                  <button
                    type="button"
                    onClick={() => openEditMeta(role)}
                    className="inline-flex h-8 items-center gap-1 rounded-md border border-white/[0.08] bg-[#161920] px-2.5 text-xs text-zinc-300 hover:bg-white/[0.06]"
                  >
                    <Edit3 className="h-3 w-3" />
                    Edit
                  </button>
                ) : null}
                {canCreate ? (
                  <button
                    type="button"
                    onClick={() => openCreateModal(role)}
                    className="inline-flex h-8 items-center gap-1 rounded-md border border-white/[0.08] bg-[#161920] px-2.5 text-xs text-zinc-300 hover:bg-white/[0.06]"
                  >
                    <Copy className="h-3 w-3" />
                    Duplicate
                  </button>
                ) : null}
                {canDelete && !role.isSystemRole && !role.isProtected ? (
                  <button
                    type="button"
                    disabled={!canDeleteThis}
                    onClick={() => setDeletingRole(role)}
                    title={
                      canDeleteThis
                        ? 'Delete unused custom role'
                        : 'Reassign assigned users before deleting'
                    }
                    className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-rose-500/25 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>

      <div className="hidden overflow-x-auto rounded-lg border border-white/[0.08] bg-[#111318] md:block">
        <table className="w-full border-collapse text-left text-xs">
          <thead className="border-b border-white/[0.08] bg-[#161920] text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
            <tr>
              <th className="px-4 py-3">Role Name</th>
              <th className="px-4 py-3">Description</th>
              <th className="px-4 py-3 text-center">Users</th>
              <th className="px-4 py-3 text-center">Permissions</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Last Updated</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06]">
            {roles.map((role) => {
              const canDeleteThis =
                canDelete &&
                !role.isProtected &&
                !role.isSystemRole &&
                (role.assignedUsersCount ?? 0) === 0;
              return (
                <tr key={role._id} className="hover:bg-white/[0.02]">
                  <td className="px-4 py-3 align-top">
                    <div className="flex items-center gap-2">
                      {role.isProtected ? (
                        <Lock className="h-3.5 w-3.5 shrink-0 text-violet-400" />
                      ) : (
                        <Shield className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                      )}
                      <span className="font-medium text-zinc-100">{role.name}</span>
                    </div>
                    <div className="mt-0.5 pl-5.5 text-[11px] text-zinc-500">
                      {role.isProtected
                        ? 'Protected System Role'
                        : role.isSystemRole
                        ? 'Built-in Role'
                        : 'Custom Role'}
                    </div>
                  </td>
                  <td className="max-w-xs px-4 py-3 align-top text-zinc-400">
                    {role.description || '—'}
                  </td>
                  <td className="px-4 py-3 text-center align-top">
                    <span className="inline-flex items-center gap-1 font-mono-tabular text-zinc-200">
                      <Users className="h-3.5 w-3.5 text-zinc-500" />
                      {role.assignedUsersCount ?? 0}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-center align-top">
                    <span className="font-mono-tabular text-zinc-200">
                      {role.enabledPermissionsCount ?? role.permissions.length} /{' '}
                      {ALL_PERMISSION_KEYS.length}
                    </span>
                  </td>
                  <td className="px-4 py-3 align-top">
                    <StatusBadge status={role.isActive ? 'active' : 'inactive'} />
                  </td>
                  <td className="px-4 py-3 align-top text-zinc-400">
                    <div className="font-mono-tabular text-[11px]">
                      {role.updatedAt ? formatDateTimeDamascus(role.updatedAt) : '—'}
                    </div>
                    {role.updatedByName ? (
                      <div className="text-[11px] text-zinc-500">
                        by {role.updatedByName}
                      </div>
                    ) : null}
                  </td>
                  <td className="px-4 py-3 text-right align-top">
                    <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setMatrixRole(role)}
                        className="inline-flex items-center gap-1 rounded border border-violet-500/30 bg-violet-500/10 px-2.5 py-1 text-[11px] font-medium text-violet-200 hover:bg-violet-500/20"
                      >
                        <SlidersHorizontal className="h-3 w-3" />
                        {canUpdate && !role.isProtected ? 'Permissions' : 'Inspect'}
                      </button>

                      {canUpdate ? (
                        <button
                          type="button"
                          onClick={() => openEditMeta(role)}
                          title="Edit role details"
                          className="inline-flex items-center gap-1 rounded border border-white/[0.08] bg-[#161920] px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/[0.06]"
                        >
                          <Edit3 className="h-3 w-3" />
                          Edit
                        </button>
                      ) : null}

                      {canCreate ? (
                        <button
                          type="button"
                          onClick={() => openCreateModal(role)}
                          title="Duplicate role"
                          className="inline-flex items-center gap-1 rounded border border-white/[0.08] bg-[#161920] px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/[0.06]"
                        >
                          <Copy className="h-3 w-3" />
                          Duplicate
                        </button>
                      ) : null}

                      {canDelete && !role.isSystemRole && !role.isProtected ? (
                        <button
                          type="button"
                          disabled={!canDeleteThis}
                          onClick={() => setDeletingRole(role)}
                          title={
                            canDeleteThis
                              ? 'Delete unused custom role'
                              : 'Reassign assigned users before deleting'
                          }
                          className="inline-flex items-center gap-1 rounded border border-rose-500/25 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-300 hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Create / Duplicate Role Modal */}
      <FormDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={duplicateSource ? `Duplicate Role: ${duplicateSource.name}` : 'Create Custom Role'}
        description="Define a role name, description, and optional permission template. You can customize individual permissions immediately after creation."
      >
        <form onSubmit={handleCreateRole} className="space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-zinc-300">Role Name</label>
            <input
              type="text"
              required
              minLength={2}
              maxLength={60}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="e.g., Machinery Supervisor"
              className={inputClass}
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-300">Description</label>
            <textarea
              rows={2}
              maxLength={300}
              value={newDescription}
              onChange={(e) => setNewDescription(e.target.value)}
              placeholder="Operational scope and responsibilities..."
              className="mt-1 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] p-2.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500/70 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-300">
              Clone Permissions From Template (optional)
            </label>
            <select
              value={newTemplateId}
              onChange={(e) => setNewTemplateId(e.target.value)}
              className={inputClass}
            >
              <option value="">Start with empty permission set (0 permissions)</option>
              {roles.map((r) => (
                <option key={r._id} value={r._id}>
                  {r.name} ({r.enabledPermissionsCount ?? r.permissions.length} permissions)
                </option>
              ))}
            </select>
          </div>

          <label className="flex items-center gap-2 text-xs text-zinc-300">
            <input
              type="checkbox"
              checked={newIsActive}
              onChange={(e) => setNewIsActive(e.target.checked)}
              className="rounded border-white/[0.2] bg-[#0c0e12]"
            />
            Role is active immediately upon creation
          </label>

          <div>
            <label className="block text-xs font-medium text-zinc-300">
              Audit Reason (optional)
            </label>
            <input
              type="text"
              value={newReason}
              onChange={(e) => setNewReason(e.target.value)}
              placeholder="e.g., Added shift review role for T2 night handover"
              className={inputClass}
            />
          </div>

          <div className="flex justify-end gap-2 border-t border-white/[0.08] pt-3">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="h-9 rounded-md border border-white/[0.08] bg-[#161920] px-3.5 text-xs font-medium text-zinc-300 hover:bg-white/[0.06]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creating}
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-violet-600 px-4 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50"
            >
              {creating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              {creating ? 'Creating...' : duplicateSource ? 'Duplicate & Configure' : 'Create & Configure'}
            </button>
          </div>
        </form>
      </FormDialog>

      {/* Edit Role Metadata Modal */}
      <FormDialog
        open={Boolean(editingMetaRole)}
        onClose={() => setEditingMetaRole(null)}
        title={`Edit Role: ${editingMetaRole?.name ?? ''}`}
        description={
          editingMetaRole?.isProtected
            ? 'Super Admin name and active state are protected; description remains editable.'
            : 'Update role metadata or toggle active status.'
        }
      >
        {editingMetaRole ? (
          <form onSubmit={handleSaveMeta} className="space-y-3.5">
            <div>
              <label className="block text-xs font-medium text-zinc-300">Role Name</label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={60}
                disabled={editingMetaRole.isProtected}
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className={`${inputClass} disabled:opacity-50`}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-300">Description</label>
              <textarea
                rows={2}
                maxLength={300}
                value={editDesc}
                onChange={(e) => setEditDesc(e.target.value)}
                className="mt-1 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] p-2.5 text-xs text-zinc-100 focus:border-violet-500/70 focus:outline-none"
              />
            </div>

            {!editingMetaRole.isProtected ? (
              <label className="flex items-center gap-2 text-xs text-zinc-300">
                <input
                  type="checkbox"
                  checked={editActive}
                  onChange={(e) => setEditActive(e.target.checked)}
                />
                Role is active (deactivating revokes inherited role permissions)
              </label>
            ) : null}

            <div>
              <label className="block text-xs font-medium text-zinc-300">
                Audit Reason (optional)
              </label>
              <input
                type="text"
                value={editReason}
                onChange={(e) => setEditReason(e.target.value)}
                placeholder="Reason for metadata update..."
                className={inputClass}
              />
            </div>

            <div className="flex justify-end gap-2 border-t border-white/[0.08] pt-3">
              <button
                type="button"
                onClick={() => setEditingMetaRole(null)}
                className="h-9 rounded-md border border-white/[0.08] bg-[#161920] px-3.5 text-xs font-medium text-zinc-300 hover:bg-white/[0.06]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingMeta}
                className="inline-flex h-9 items-center gap-1.5 rounded-md bg-violet-600 px-4 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50"
              >
                {savingMeta ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                {savingMeta ? 'Saving...' : 'Save Role'}
              </button>
            </div>
          </form>
        ) : null}
      </FormDialog>

      {/* Permission Matrix Editor Modal */}
      <FormDialog
        open={Boolean(matrixRole)}
        onClose={() => setMatrixRole(null)}
        title={`Configure Permissions — ${matrixRole?.name ?? ''}`}
        description="Toggle permissions by category or in the cross-module matrix. Changes take effect immediately."
        maxWidthClass="max-w-4xl"
      >
        {matrixRole ? (
          <PermissionMatrixEditor
            key={`${matrixRole._id}-${matrixRole.updatedAt}`}
            role={matrixRole}
            canEdit={canUpdate}
            saving={savingMatrix}
            onSave={handleSaveMatrix}
            onCancel={() => setMatrixRole(null)}
          />
        ) : null}
      </FormDialog>

      {/* Delete Role Confirmation */}
      <ConfirmationDialog
        open={Boolean(deletingRole)}
        onClose={() => setDeletingRole(null)}
        onConfirm={() => void handleDeleteRole()}
        title={`Delete Custom Role "${deletingRole?.name ?? ''}"?`}
        whatWillHappen="This unused custom role definition will be permanently deleted from MongoDB."
        affectedRecords={`Role "${deletingRole?.name ?? ''}" (0 assigned users)`}
        reversible={false}
        danger={true}
        confirmLabel="Delete Role"
        loading={deleting}
      />
    </div>
  );
}
