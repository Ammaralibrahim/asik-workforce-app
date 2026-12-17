'use client';

import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import {
  ArrowUpDown,
  Check,
  Copy,
  Edit3,
  Eye,
  KeyRound,
  Loader2,
  Lock,
  Plus,
  Shield,
  ShieldAlert,
  SlidersHorizontal,
  UserCheck,
  UserCog,
  UserX,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { CACHE_POLICY } from '@/lib/cache-policy';
import { useAppStore } from '@/stores/app-store';
import { usePermissions } from '@/hooks/use-permissions';
import { apiFetch, throwApiError } from '@/lib/client-api';
import {
  ALL_PERMISSION_KEYS,
  PERMISSION_BY_KEY,
  PERMISSION_CATEGORIES,
  isDangerousPermission,
} from '@/lib/rbac/catalog';
import { formatDateTimeDamascus } from '@/lib/timezone';
import { ConfirmationDialog, FormDialog } from '@/components/ui/Dialogs';
import { ErrorState, LoadingState, SearchInput } from '@/components/ui/DataStates';
import { StatusBadge } from '@/components/ui/StatusBadge';
import type {
  EffectivePermissionEntryDTO,
  RoleDTO,
  UserAccountStatus,
} from '@/types/domain';

interface UserRow {
  _id: string;
  name: string;
  email: string;
  roleId: string;
  roleName: string;
  roleSlug: string;
  roleIsActive: boolean;
  status: UserAccountStatus;
  isActive: boolean;
  mustResetPassword: boolean;
  overrideCounts: { allowCount: number; denyCount: number };
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface UsersApiResponse {
  users: UserRow[];
  summary: {
    totalUsers: number;
    activeUsers: number;
    inactiveUsers: number;
    suspendedUsers: number;
    withOverrides: number;
  };
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

interface UserInspectResponse {
  user: UserRow & { authorizationVersion: number };
  effectivePermissions: string[];
  inheritedPermissions: string[];
  entries: EffectivePermissionEntryDTO[];
  overrides: Array<{
    _id: string;
    userId: string;
    permission: string;
    effect: 'ALLOW' | 'DENY';
    reason: string;
    grantedByName: string;
    updatedAt: string;
  }>;
}

const inputClass =
  'mt-1 h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500/70 focus:outline-none focus:ring-2 focus:ring-violet-500/20';

const SOURCE_LABELS: Record<
  EffectivePermissionEntryDTO['source'],
  { label: string; tone: string }
> = {
  super_admin_policy: {
    label: 'Super Admin Policy',
    tone: 'border-violet-500/30 bg-violet-500/10 text-violet-300',
  },
  role_inherited: {
    label: 'Inherited from Role',
    tone: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300',
  },
  user_allow: {
    label: 'User ALLOW Override',
    tone: 'border-sky-500/30 bg-sky-500/10 text-sky-300',
  },
  user_deny: {
    label: 'User DENY Override',
    tone: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
  },
  not_granted: {
    label: 'Not Granted',
    tone: 'border-white/[0.08] bg-[#161920] text-zinc-500',
  },
};

export function UsersManagementTab() {
  const queryClient = useQueryClient();
  const notify = useAppStore((s) => s.notify);
  const { user: currentUser, isSuperAdmin, can } = usePermissions();

  const canCreate = can('users.accounts.create');
  const canUpdate = can('users.accounts.update');
  const canChangeRole = can('users.accounts.change_role');
  const canChangeStatus = can('users.accounts.change_status');
  const canOverride = can('users.permissions.override');

  // Query state
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sortBy, setSortBy] = useState('createdAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);

  const rolesQuery = useQuery({
    queryKey: ['rbac', 'roles'],
    queryFn: async () => {
      const res = await apiFetch<{ roles: RoleDTO[] }>('/api/rbac/roles');
      if (!res.ok || !res.data) return [];
      return res.data.roles;
    },
    ...CACHE_POLICY.referenceCatalog,
    placeholderData: keepPreviousData,
  });

  const usersQuery = useQuery({
    queryKey: ['rbac', 'users', search, roleFilter, statusFilter, sortBy, sortDir, page],
    queryFn: async () => {
      const params = new URLSearchParams({
        page: String(page),
        limit: '15',
        sortBy,
        sortDir,
      });
      if (search.trim()) params.set('search', search.trim());
      if (roleFilter !== 'all') params.set('roleId', roleFilter);
      if (statusFilter !== 'all') params.set('status', statusFilter);

      const res = await apiFetch<UsersApiResponse>(`/api/rbac/users?${params.toString()}`);
      if (!res.ok || !res.data) {
        throwApiError(res, 'Could not load user accounts.');
      }
      return res.data;
    },
    ...CACHE_POLICY.realtimeOperational,
    placeholderData: keepPreviousData,
  });

  const roles = useMemo(() => rolesQuery.data ?? [], [rolesQuery.data]);
  const assignableRoles = useMemo(
    () => roles.filter((r) => isSuperAdmin || r.slug !== 'super_admin'),
    [roles, isSuperAdmin]
  );

  // Create User Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState('');
  const [createEmail, setCreateEmail] = useState('');
  const [createPassword, setCreatePassword] = useState('');
  const [createRoleId, setCreateRoleId] = useState('');
  const [createStatus, setCreateStatus] = useState<UserAccountStatus>('active');
  const [createMustReset, setCreateMustReset] = useState(true);
  const [createReason, setCreateReason] = useState('');
  const [creating, setCreating] = useState(false);

  // Edit User Modal
  const [editingUser, setEditingUser] = useState<UserRow | null>(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editReason, setEditReason] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Change Role Modal
  const [roleModalUser, setRoleModalUser] = useState<UserRow | null>(null);
  const [nextRoleId, setNextRoleId] = useState('');
  const [roleReason, setRoleReason] = useState('');
  const [savingRole, setSavingRole] = useState(false);

  // Status Change Confirmation
  const [statusTarget, setStatusTarget] = useState<{
    user: UserRow;
    nextStatus: UserAccountStatus;
  } | null>(null);
  const [statusReason, setStatusReason] = useState('');
  const [savingStatus, setSavingStatus] = useState(false);

  // Reset Password Modal
  const [resetTarget, setResetTarget] = useState<UserRow | null>(null);
  const [resetReason, setResetReason] = useState('');
  const [resetting, setResetting] = useState(false);
  const [issuedTempPassword, setIssuedTempPassword] = useState<string | null>(null);
  const [copiedTemp, setCopiedTemp] = useState(false);

  // Inspect Profile / Effective Permissions / Overrides Modal
  const [inspectUser, setInspectUser] = useState<UserRow | null>(null);
  const [inspectTab, setInspectTab] = useState<'effective' | 'overrides'>('effective');
  const [permSearch, setPermSearch] = useState('');
  const [effectiveFilter, setEffectiveFilter] = useState<'all' | 'granted' | 'denied' | 'overridden'>('all');
  const [overrideDraft, setOverrideDraft] = useState<Record<string, 'INHERIT' | 'ALLOW' | 'DENY'>>({});
  const [overrideReason, setOverrideReason] = useState('');
  const [savingOverrides, setSavingOverrides] = useState(false);
  const [dangerousOverrideConfirm, setDangerousOverrideConfirm] = useState(false);

  const inspectQuery = useQuery({
    queryKey: ['rbac', 'user-detail', inspectUser?._id],
    enabled: Boolean(inspectUser),
    queryFn: async () => {
      if (!inspectUser) return null;
      const res = await apiFetch<UserInspectResponse>(`/api/rbac/users/${inspectUser._id}`);
      if (!res.ok || !res.data) {
        throwApiError(res, 'Could not load user permissions.');
      }
      return res.data;
    },
  });

  const invalidateUsers = () => {
    void queryClient.invalidateQueries({ queryKey: ['rbac'] });
    void queryClient.invalidateQueries({ queryKey: ['activity-log'] });
  };

  const openCreateModal = () => {
    setCreateName('');
    setCreateEmail('');
    setCreatePassword('');
    const defaultRole =
      assignableRoles.find((r) => r.slug === 'viewer') || assignableRoles[0];
    setCreateRoleId(defaultRole?._id || '');
    setCreateStatus('active');
    setCreateMustReset(true);
    setCreateReason('');
    setCreateOpen(true);
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const res = await apiFetch<{ user: UserRow }>('/api/rbac/users', {
        method: 'POST',
        body: JSON.stringify({
          name: createName.trim(),
          email: createEmail.trim(),
          password: createPassword,
          roleId: createRoleId,
          status: createStatus,
          mustResetPassword: createMustReset,
          reason: createReason.trim() || undefined,
        }),
      });
      if (!res.ok) {
        notify({ type: 'error', title: 'Could not create user', message: res.error });
        return;
      }
      notify({
        type: 'success',
        title: 'User account created',
        message: `${createEmail.trim()} assigned role and saved.`,
      });
      setCreateOpen(false);
      invalidateUsers();
    } finally {
      setCreating(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    setSavingEdit(true);
    try {
      const res = await apiFetch(`/api/rbac/users/${editingUser._id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editName.trim(),
          email: editEmail.trim(),
          reason: editReason.trim() || undefined,
        }),
      });
      if (!res.ok) {
        notify({ type: 'error', title: 'Update failed', message: res.error });
        return;
      }
      notify({ type: 'success', title: 'User details updated' });
      setEditingUser(null);
      invalidateUsers();
    } finally {
      setSavingEdit(false);
    }
  };

  const handleSaveRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roleModalUser) return;
    setSavingRole(true);
    try {
      const res = await apiFetch(`/api/rbac/users/${roleModalUser._id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          roleId: nextRoleId,
          reason: roleReason.trim() || undefined,
        }),
      });
      if (!res.ok) {
        notify({ type: 'error', title: 'Role assignment failed', message: res.error });
        return;
      }
      notify({
        type: 'success',
        title: 'User role updated',
        message: `Permissions updated immediately for ${roleModalUser.name}.`,
      });
      setRoleModalUser(null);
      invalidateUsers();
    } finally {
      setSavingRole(false);
    }
  };

  const handleConfirmStatusChange = async () => {
    if (!statusTarget) return;
    setSavingStatus(true);
    try {
      const res = await apiFetch(`/api/rbac/users/${statusTarget.user._id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: statusTarget.nextStatus,
          reason: statusReason.trim() || undefined,
        }),
      });
      if (!res.ok) {
        notify({ type: 'error', title: 'Status change rejected', message: res.error });
        return;
      }
      notify({
        type: 'success',
        title: `Account marked ${statusTarget.nextStatus}`,
        message:
          statusTarget.nextStatus === 'active'
            ? `${statusTarget.user.name} can now access the workspace.`
            : `${statusTarget.user.name}'s active sessions were immediately revoked.`,
      });
      setStatusTarget(null);
      setStatusReason('');
      invalidateUsers();
    } finally {
      setSavingStatus(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setResetting(true);
    try {
      const res = await apiFetch<{ temporaryPassword: string }>(
        `/api/rbac/users/${resetTarget._id}/reset-password`,
        {
          method: 'POST',
          body: JSON.stringify({
            mustResetPassword: true,
            reason: resetReason.trim() || undefined,
          }),
        }
      );
      if (!res.ok || !res.data) {
        notify({ type: 'error', title: 'Credential reset failed', message: res.error });
        return;
      }
      setIssuedTempPassword(res.data.temporaryPassword);
      setCopiedTemp(false);
      invalidateUsers();
    } finally {
      setResetting(false);
    }
  };

  const openInspector = (u: UserRow, tab: 'effective' | 'overrides') => {
    setInspectUser(u);
    setInspectTab(tab);
    setPermSearch('');
    setEffectiveFilter('all');
    setOverrideDraft({});
    setOverrideReason('');
  };

  const currentOverrideState = (permission: string): 'INHERIT' | 'ALLOW' | 'DENY' => {
    if (overrideDraft[permission]) return overrideDraft[permission];
    const entry = inspectQuery.data?.entries.find((e) => e.permission === permission);
    return entry?.overrideEffect ?? 'INHERIT';
  };

  const changedOverrides = useMemo(() => {
    if (!inspectQuery.data) return [];
    const list: Array<{ permission: string; effect: 'INHERIT' | 'ALLOW' | 'DENY' }> = [];
    for (const [permission, effect] of Object.entries(overrideDraft)) {
      const entry = inspectQuery.data.entries.find((e) => e.permission === permission);
      const original = entry?.overrideEffect ?? 'INHERIT';
      if (original !== effect) {
        list.push({ permission, effect });
      }
    }
    return list;
  }, [overrideDraft, inspectQuery.data]);

  const executeSaveOverrides = async () => {
    if (!inspectUser || changedOverrides.length === 0) return;
    setSavingOverrides(true);
    try {
      const res = await apiFetch(`/api/rbac/users/${inspectUser._id}/overrides`, {
        method: 'PUT',
        body: JSON.stringify({
          overrides: changedOverrides,
          reason: overrideReason.trim() || undefined,
        }),
      });
      if (!res.ok) {
        notify({ type: 'error', title: 'Failed to save overrides', message: res.error });
        return;
      }
      notify({
        type: 'success',
        title: 'User permission overrides applied',
        message: `${changedOverrides.length} permission rule(s) updated immediately.`,
      });
      setOverrideDraft({});
      setOverrideReason('');
      invalidateUsers();
      void queryClient.invalidateQueries({
        queryKey: ['rbac', 'user-detail', inspectUser._id],
      });
    } finally {
      setSavingOverrides(false);
    }
  };

  const handleSaveOverridesClick = () => {
    if (changedOverrides.length === 0) return;
    const touchesDangerous = changedOverrides.some((c) =>
      isDangerousPermission(c.permission)
    );
    if (touchesDangerous) {
      setDangerousOverrideConfirm(true);
      return;
    }
    void executeSaveOverrides();
  };

  const filteredEntries = useMemo(() => {
    const entries = inspectQuery.data?.entries ?? [];
    const q = permSearch.trim().toLowerCase();
    return entries.filter((entry) => {
      if (effectiveFilter === 'granted' && !entry.granted) return false;
      if (effectiveFilter === 'denied' && entry.granted) return false;
      if (effectiveFilter === 'overridden' && !entry.overrideEffect) return false;
      if (!q) return true;
      const meta = PERMISSION_BY_KEY.get(entry.permission);
      return (
        entry.permission.toLowerCase().includes(q) ||
        (meta?.label.toLowerCase().includes(q) ?? false) ||
        (meta?.category.toLowerCase().includes(q) ?? false)
      );
    });
  }, [inspectQuery.data, permSearch, effectiveFilter]);

  if (usersQuery.isLoading && !usersQuery.data) return <LoadingState rows={6} />;
  if (usersQuery.isError && !usersQuery.data) {
    return (
      <ErrorState
        error={usersQuery.error}
        onRetry={() => usersQuery.refetch()}
      />
    );
  }

  const users = usersQuery.data?.users ?? [];
  const pagination = usersQuery.data?.pagination ?? {
    page: 1,
    limit: 15,
    total: 0,
    totalPages: 1,
  };

  const inspectDetail = inspectQuery.data?.user;
  const inspectLocked =
    inspectDetail?.roleSlug === 'super_admin' ||
    inspectDetail?._id === currentUser?.userId ||
    !canOverride;

  return (
    <div className="space-y-4">
      {usersQuery.isError && usersQuery.data ? (
        <ErrorState
          title="Background refresh delayed"
          error={usersQuery.error}
          onRetry={() => void usersQuery.refetch()}
        />
      ) : null}
      {/* Filter & Actions Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-white/[0.08] bg-[#111318] p-3.5">
        <div className="flex w-full flex-1 flex-wrap items-center gap-2 sm:w-auto">
          <SearchInput
            value={search}
            onChange={(val) => {
              setSearch(val);
              setPage(1);
            }}
            placeholder="Search name, email, or role..."
            className="w-full sm:min-w-[200px] sm:flex-1 sm:max-w-xs"
          />

          <select
            value={roleFilter}
            onChange={(e) => {
              setRoleFilter(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by role"
            className="h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-2.5 text-xs text-zinc-200 focus:border-violet-500/70 focus:outline-none sm:w-auto"
          >
            <option value="all">All Roles</option>
            {roles.map((r) => (
              <option key={r._id} value={r._id}>
                {r.name}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by account status"
            className="h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-2.5 text-xs text-zinc-200 focus:border-violet-500/70 focus:outline-none sm:w-auto"
          >
            <option value="all">All Statuses</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
            <option value="suspended">Suspended</option>
          </select>

          <div className="flex w-full items-center gap-1 sm:w-auto">
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              aria-label="Sort users"
              className="h-9 flex-1 rounded-md border border-white/[0.09] bg-[#0c0e12] px-2.5 text-xs text-zinc-200 focus:border-violet-500/70 focus:outline-none sm:flex-initial"
            >
              <option value="createdAt">Sort: Created Date</option>
              <option value="name">Sort: Full Name</option>
              <option value="email">Sort: Email</option>
              <option value="roleName">Sort: Role</option>
              <option value="status">Sort: Status</option>
              <option value="lastLoginAt">Sort: Last Login</option>
            </select>
            <button
              type="button"
              onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
              title={`Toggle sort direction (${sortDir})`}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-white/[0.09] bg-[#0c0e12] text-zinc-300 hover:bg-white/[0.06]"
            >
              <ArrowUpDown className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {canCreate ? (
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-md bg-violet-600 px-3.5 text-xs font-medium text-white hover:bg-violet-500 sm:w-auto whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            Create User
          </button>
        ) : null}
      </div>

      {/* Mobile User Cards */}
      <div className="space-y-2.5 md:hidden">
        {users.length === 0 ? (
          <div className="rounded-lg border border-white/[0.08] bg-[#111318] px-4 py-10 text-center text-xs text-zinc-500">
            No user accounts match the active filters.
          </div>
        ) : (
          users.map((u) => {
            const isSelf = u._id === currentUser?.userId;
            const isTargetSuperAdmin = u.roleSlug === 'super_admin';
            const canTouchTarget = !isTargetSuperAdmin || isSuperAdmin;
            const overrideTotal =
              u.overrideCounts.allowCount + u.overrideCounts.denyCount;

            return (
              <div
                key={u._id}
                className="rounded-lg border border-white/[0.08] bg-[#111318] p-3.5 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-medium text-zinc-100">{u.name}</span>
                      {isSelf ? (
                        <span className="text-[11px] font-medium text-violet-300">
                          (You)
                        </span>
                      ) : null}
                    </div>
                    <div className="font-mono-tabular text-[11px] text-zinc-400 truncate">
                      {u.email}
                    </div>
                    {u.mustResetPassword ? (
                      <div className="mt-0.5 text-[11px] font-medium text-amber-400">
                        Password reset pending
                      </div>
                    ) : null}
                  </div>
                  <StatusBadge status={u.status} />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.05] pt-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 font-medium text-zinc-200">
                      {isTargetSuperAdmin ? (
                        <Lock className="h-3 w-3 text-violet-400" />
                      ) : null}
                      {u.roleName}
                    </span>
                    {!u.roleIsActive ? (
                      <span className="text-[11px] text-amber-400">(Role inactive)</span>
                    ) : null}
                    {overrideTotal > 0 ? (
                      <span className="font-mono-tabular text-[11px] text-zinc-400">
                        {u.overrideCounts.allowCount > 0
                          ? `+${u.overrideCounts.allowCount} allow `
                          : ''}
                        {u.overrideCounts.denyCount > 0
                          ? `-${u.overrideCounts.denyCount} deny`
                          : ''}
                      </span>
                    ) : null}
                  </div>
                  <span className="font-mono-tabular text-[11px] text-zinc-500">
                    Login: {u.lastLoginAt ? formatDateTimeDamascus(u.lastLoginAt) : 'Never'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-1.5 border-t border-white/[0.05] pt-2">
                  <button
                    type="button"
                    onClick={() => openInspector(u, 'effective')}
                    className="inline-flex h-8 items-center gap-1 rounded-md border border-white/[0.08] bg-[#161920] px-2.5 text-xs text-zinc-200 hover:bg-white/[0.06]"
                  >
                    <Eye className="h-3 w-3" />
                    Effective
                  </button>
                  {canOverride && canTouchTarget && !isTargetSuperAdmin && !isSelf ? (
                    <button
                      type="button"
                      onClick={() => openInspector(u, 'overrides')}
                      className="inline-flex h-8 items-center gap-1 rounded-md border border-violet-500/30 bg-violet-500/10 px-2.5 text-xs text-violet-200 hover:bg-violet-500/20"
                    >
                      <SlidersHorizontal className="h-3 w-3" />
                      Overrides
                    </button>
                  ) : null}
                  {canUpdate && canTouchTarget ? (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingUser(u);
                        setEditName(u.name);
                        setEditEmail(u.email);
                        setEditReason('');
                      }}
                      title="Edit profile"
                      aria-label="Edit profile"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-white/[0.08] bg-[#161920] text-zinc-300 hover:bg-white/[0.06]"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                  {canChangeRole && canTouchTarget && !isSelf ? (
                    <button
                      type="button"
                      onClick={() => {
                        setRoleModalUser(u);
                        setNextRoleId(u.roleId);
                        setRoleReason('');
                      }}
                      title="Change user role"
                      aria-label="Change user role"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-white/[0.08] bg-[#161920] text-zinc-300 hover:bg-white/[0.06]"
                    >
                      <UserCog className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                  {canUpdate && canTouchTarget && !isSelf ? (
                    <button
                      type="button"
                      onClick={() => {
                        setResetTarget(u);
                        setResetReason('');
                        setIssuedTempPassword(null);
                      }}
                      title="Reset access credentials"
                      aria-label="Reset access credentials"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-white/[0.08] bg-[#161920] text-amber-300 hover:bg-white/[0.06]"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                  {canChangeStatus && canTouchTarget && !isSelf ? (
                    u.status === 'active' ? (
                      <button
                        type="button"
                        onClick={() => {
                          setStatusReason('');
                          setStatusTarget({ user: u, nextStatus: 'inactive' });
                        }}
                        title="Deactivate account"
                        aria-label="Deactivate account"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-rose-500/25 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20"
                      >
                        <UserX className="h-3.5 w-3.5" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setStatusReason('');
                          setStatusTarget({ user: u, nextStatus: 'active' });
                        }}
                        title="Reactivate account"
                        aria-label="Reactivate account"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-emerald-500/25 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
                      >
                        <UserCheck className="h-3.5 w-3.5" />
                      </button>
                    )
                  ) : null}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Users Table */}
      <div className="hidden overflow-x-auto rounded-lg border border-white/[0.08] bg-[#111318] md:block">
        <table className="w-full border-collapse text-left text-xs">
          <thead className="border-b border-white/[0.08] bg-[#161920] text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
            <tr>
              <th className="px-4 py-3">User</th>
              <th className="px-4 py-3">Assigned Role</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Last Login</th>
              <th className="px-4 py-3">Created</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06]">
            {users.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-zinc-500">
                  No user accounts match the active filters.
                </td>
              </tr>
            ) : (
              users.map((u) => {
                const isSelf = u._id === currentUser?.userId;
                const isTargetSuperAdmin = u.roleSlug === 'super_admin';
                const canTouchTarget = !isTargetSuperAdmin || isSuperAdmin;
                const overrideTotal =
                  u.overrideCounts.allowCount + u.overrideCounts.denyCount;

                return (
                  <tr key={u._id} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-3 align-top">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-zinc-100">{u.name}</span>
                        {isSelf ? (
                          <span className="rounded border border-violet-500/30 bg-violet-500/10 px-1.5 py-0.5 text-[10px] font-medium text-violet-300">
                            You
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-0.5 font-mono-tabular text-[11px] text-zinc-400">
                        {u.email}
                      </div>
                      {u.mustResetPassword ? (
                        <div className="mt-1 text-[10px] font-medium text-amber-400">
                          Password reset pending
                        </div>
                      ) : null}
                    </td>

                    <td className="px-4 py-3 align-top">
                      <div className="flex items-center gap-1.5 font-medium text-zinc-200">
                        {isTargetSuperAdmin ? (
                          <Lock className="h-3 w-3 text-violet-400" />
                        ) : null}
                        <span>{u.roleName}</span>
                      </div>
                      {!u.roleIsActive ? (
                        <div className="mt-0.5 text-[10px] text-amber-400">
                          Role inactive
                        </div>
                      ) : null}
                      {overrideTotal > 0 ? (
                        <div className="mt-1 flex items-center gap-1.5 text-[10px]">
                          {u.overrideCounts.allowCount > 0 ? (
                            <span className="rounded border border-sky-500/25 bg-sky-500/10 px-1.5 py-0.5 text-sky-300">
                              +{u.overrideCounts.allowCount} allow
                            </span>
                          ) : null}
                          {u.overrideCounts.denyCount > 0 ? (
                            <span className="rounded border border-rose-500/25 bg-rose-500/10 px-1.5 py-0.5 text-rose-300">
                              -{u.overrideCounts.denyCount} deny
                            </span>
                          ) : null}
                        </div>
                      ) : null}
                    </td>

                    <td className="px-4 py-3 align-top">
                      <StatusBadge status={u.status} />
                    </td>

                    <td className="px-4 py-3 align-top font-mono-tabular text-[11px] text-zinc-400">
                      {u.lastLoginAt ? formatDateTimeDamascus(u.lastLoginAt) : 'Never'}
                    </td>

                    <td className="px-4 py-3 align-top font-mono-tabular text-[11px] text-zinc-400">
                      {u.createdAt ? formatDateTimeDamascus(u.createdAt) : '—'}
                    </td>

                    <td className="px-4 py-3 text-right align-top">
                      <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => openInspector(u, 'effective')}
                          title="Inspect profile & effective permissions"
                          className="inline-flex items-center gap-1 rounded border border-white/[0.08] bg-[#161920] px-2 py-1 text-[11px] text-zinc-200 hover:bg-white/[0.06]"
                        >
                          <Eye className="h-3 w-3" />
                          Effective
                        </button>

                        {canOverride && canTouchTarget && !isTargetSuperAdmin && !isSelf ? (
                          <button
                            type="button"
                            onClick={() => openInspector(u, 'overrides')}
                            title="Configure individual permission overrides"
                            className="inline-flex items-center gap-1 rounded border border-violet-500/30 bg-violet-500/10 px-2 py-1 text-[11px] text-violet-200 hover:bg-violet-500/20"
                          >
                            <SlidersHorizontal className="h-3 w-3" />
                            Overrides
                          </button>
                        ) : null}

                        {canUpdate && canTouchTarget ? (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingUser(u);
                              setEditName(u.name);
                              setEditEmail(u.email);
                              setEditReason('');
                            }}
                            title="Edit profile"
                            className="inline-flex items-center gap-1 rounded border border-white/[0.08] bg-[#161920] px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/[0.06]"
                          >
                            <Edit3 className="h-3 w-3" />
                          </button>
                        ) : null}

                        {canChangeRole && canTouchTarget && !isSelf ? (
                          <button
                            type="button"
                            onClick={() => {
                              setRoleModalUser(u);
                              setNextRoleId(u.roleId);
                              setRoleReason('');
                            }}
                            title="Change user role"
                            className="inline-flex items-center gap-1 rounded border border-white/[0.08] bg-[#161920] px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/[0.06]"
                          >
                            <UserCog className="h-3 w-3" />
                          </button>
                        ) : null}

                        {canUpdate && canTouchTarget && !isSelf ? (
                          <button
                            type="button"
                            onClick={() => {
                              setResetTarget(u);
                              setResetReason('');
                              setIssuedTempPassword(null);
                            }}
                            title="Reset access credentials"
                            className="inline-flex items-center gap-1 rounded border border-white/[0.08] bg-[#161920] px-2 py-1 text-[11px] text-amber-300 hover:bg-white/[0.06]"
                          >
                            <KeyRound className="h-3 w-3" />
                          </button>
                        ) : null}

                        {canChangeStatus && canTouchTarget && !isSelf ? (
                          u.status === 'active' ? (
                            <button
                              type="button"
                              onClick={() => {
                                setStatusReason('');
                                setStatusTarget({ user: u, nextStatus: 'inactive' });
                              }}
                              title="Deactivate account"
                              className="inline-flex items-center gap-1 rounded border border-rose-500/25 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-300 hover:bg-rose-500/20"
                            >
                              <UserX className="h-3 w-3" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setStatusReason('');
                                setStatusTarget({ user: u, nextStatus: 'active' });
                              }}
                              title="Reactivate account"
                              className="inline-flex items-center gap-1 rounded border border-emerald-500/25 bg-emerald-500/10 px-2 py-1 text-[11px] text-emerald-300 hover:bg-emerald-500/20"
                            >
                              <UserCheck className="h-3 w-3" />
                            </button>
                          )
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {pagination.totalPages > 1 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
          <span>
            Showing page {pagination.page} of {pagination.totalPages} ({pagination.total}{' '}
            users)
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={pagination.page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="rounded border border-white/[0.08] bg-[#161920] px-3 py-1.5 text-xs text-zinc-300 disabled:opacity-40"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={pagination.page >= pagination.totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="rounded border border-white/[0.08] bg-[#161920] px-3 py-1.5 text-xs text-zinc-300 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      ) : null}

      {/* Create User Modal */}
      <FormDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create Authorized User"
        description="Provision a new operator account with an explicit role assignment."
      >
        <form onSubmit={handleCreateUser} className="space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-zinc-300">Full Name</label>
            <input
              type="text"
              required
              minLength={2}
              value={createName}
              onChange={(e) => setCreateName(e.target.value)}
              placeholder="e.g., Eng. Samer Khoury"
              className={inputClass}
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-300">Email Address</label>
            <input
              type="email"
              required
              value={createEmail}
              onChange={(e) => setCreateEmail(e.target.value)}
              placeholder="samer@asik-engineering.com"
              className={inputClass}
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-300">
              Initial Password (minimum 10 characters)
            </label>
            <input
              type="password"
              required
              minLength={10}
              value={createPassword}
              onChange={(e) => setCreatePassword(e.target.value)}
              className={inputClass}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-zinc-300">Assigned Role</label>
              <select
                required
                value={createRoleId}
                onChange={(e) => setCreateRoleId(e.target.value)}
                className={inputClass}
              >
                {assignableRoles.map((r) => (
                  <option key={r._id} value={r._id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-300">Initial Status</label>
              <select
                value={createStatus}
                onChange={(e) => setCreateStatus(e.target.value as UserAccountStatus)}
                className={inputClass}
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs text-zinc-300">
            <input
              type="checkbox"
              checked={createMustReset}
              onChange={(e) => setCreateMustReset(e.target.checked)}
            />
            Require password change on first sign in
          </label>

          <div>
            <label className="block text-xs font-medium text-zinc-300">
              Audit Reason (optional)
            </label>
            <input
              type="text"
              value={createReason}
              onChange={(e) => setCreateReason(e.target.value)}
              placeholder="e.g., Assigned to T2 Morning shift machinery review"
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
              {creating ? 'Creating...' : 'Create User'}
            </button>
          </div>
        </form>
      </FormDialog>

      {/* Edit User Modal */}
      <FormDialog
        open={Boolean(editingUser)}
        onClose={() => setEditingUser(null)}
        title={`Edit User: ${editingUser?.name ?? ''}`}
        description="Update user identity metadata."
      >
        <form onSubmit={handleSaveEdit} className="space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-zinc-300">Full Name</label>
            <input
              type="text"
              required
              minLength={2}
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-300">Email Address</label>
            <input
              type="email"
              required
              value={editEmail}
              onChange={(e) => setEditEmail(e.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-300">
              Audit Reason (optional)
            </label>
            <input
              type="text"
              value={editReason}
              onChange={(e) => setEditReason(e.target.value)}
              className={inputClass}
            />
          </div>
          <div className="flex justify-end gap-2 border-t border-white/[0.08] pt-3">
            <button
              type="button"
              onClick={() => setEditingUser(null)}
              className="h-9 rounded-md border border-white/[0.08] bg-[#161920] px-3.5 text-xs font-medium text-zinc-300 hover:bg-white/[0.06]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingEdit}
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-violet-600 px-4 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50"
            >
              {savingEdit ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              {savingEdit ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </FormDialog>

      {/* Change Role Modal */}
      <FormDialog
        open={Boolean(roleModalUser)}
        onClose={() => setRoleModalUser(null)}
        title={`Change Role: ${roleModalUser?.name ?? ''}`}
        description="Reassign role immediately. Existing individual permission overrides remain intact unless cleared."
      >
        <form onSubmit={handleSaveRole} className="space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-zinc-300">Target Role</label>
            <select
              value={nextRoleId}
              onChange={(e) => setNextRoleId(e.target.value)}
              className={inputClass}
            >
              {assignableRoles.map((r) => (
                <option key={r._id} value={r._id}>
                  {r.name} ({r.enabledPermissionsCount ?? r.permissions.length} perms)
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-300">
              Audit Reason (optional)
            </label>
            <input
              type="text"
              value={roleReason}
              onChange={(e) => setRoleReason(e.target.value)}
              placeholder="e.g., Promoted to Operations Supervisor"
              className={inputClass}
            />
          </div>
          <div className="flex justify-end gap-2 border-t border-white/[0.08] pt-3">
            <button
              type="button"
              onClick={() => setRoleModalUser(null)}
              className="h-9 rounded-md border border-white/[0.08] bg-[#161920] px-3.5 text-xs font-medium text-zinc-300 hover:bg-white/[0.06]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingRole}
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-violet-600 px-4 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50"
            >
              {savingRole ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              {savingRole ? 'Applying...' : 'Apply Role'}
            </button>
          </div>
        </form>
      </FormDialog>

      {/* Reset Credentials Modal */}
      <FormDialog
        open={Boolean(resetTarget)}
        onClose={() => {
          setResetTarget(null);
          setIssuedTempPassword(null);
        }}
        title={`Reset Access Credentials: ${resetTarget?.name ?? ''}`}
        description="Generates a strong one-time temporary password, revokes active sessions, and enforces password rotation on next login."
      >
        {issuedTempPassword ? (
          <div className="space-y-4">
            <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
              Share this temporary password securely out-of-band. It will not be displayed again or recorded in audit logs.
            </div>
            <div className="flex items-center justify-between gap-2 rounded-md border border-white/[0.1] bg-[#0c0e12] px-3.5 py-2.5">
              <code className="font-mono-tabular text-sm font-semibold text-violet-300">
                {issuedTempPassword}
              </code>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(issuedTempPassword);
                  setCopiedTemp(true);
                }}
                className="inline-flex items-center gap-1 rounded border border-white/[0.08] bg-[#161920] px-2.5 py-1 text-xs text-zinc-200 hover:bg-white/[0.06]"
              >
                {copiedTemp ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Copy
                  </>
                )}
              </button>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => {
                  setResetTarget(null);
                  setIssuedTempPassword(null);
                }}
                className="h-9 rounded-md bg-violet-600 px-4 text-xs font-medium text-white hover:bg-violet-500"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleResetPassword} className="space-y-3.5">
            <div>
              <label className="block text-xs font-medium text-zinc-300">
                Audit Reason (optional)
              </label>
              <input
                type="text"
                value={resetReason}
                onChange={(e) => setResetReason(e.target.value)}
                placeholder="e.g., Operator locked out / credential rotation"
                className={inputClass}
              />
            </div>
            <div className="flex justify-end gap-2 border-t border-white/[0.08] pt-3">
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="h-9 rounded-md border border-white/[0.08] bg-[#161920] px-3.5 text-xs font-medium text-zinc-300 hover:bg-white/[0.06]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={resetting}
                className="inline-flex h-9 items-center gap-1.5 rounded-md bg-amber-600 px-4 text-xs font-medium text-white hover:bg-amber-500 disabled:opacity-50"
              >
                {resetting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                {resetting ? 'Generating...' : 'Reset & Revoke Sessions'}
              </button>
            </div>
          </form>
        )}
      </FormDialog>

      {/* Account Status Confirmation */}
      <FormDialog
        open={Boolean(statusTarget)}
        onClose={() => setStatusTarget(null)}
        title={
          statusTarget?.nextStatus === 'active'
            ? `Reactivate ${statusTarget.user.name}?`
            : `Deactivate ${statusTarget?.user.name ?? ''}?`
        }
        description={
          statusTarget?.nextStatus === 'active'
            ? 'The user will regain sign-in access with their assigned role permissions.'
            : 'All active sessions for this user will be immediately invalidated and API requests rejected.'
        }
      >
        {statusTarget ? (
          <div className="space-y-4">
            {statusTarget.nextStatus !== 'active' ? (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() =>
                    setStatusTarget({ ...statusTarget, nextStatus: 'inactive' })
                  }
                  className={cn(
                    'rounded-md border px-3 py-2 text-xs font-medium',
                    statusTarget.nextStatus === 'inactive'
                      ? 'border-violet-500/40 bg-violet-500/15 text-violet-200'
                      : 'border-white/[0.08] bg-[#0c0e12] text-zinc-400'
                  )}
                >
                  Mark Inactive
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setStatusTarget({ ...statusTarget, nextStatus: 'suspended' })
                  }
                  className={cn(
                    'rounded-md border px-3 py-2 text-xs font-medium',
                    statusTarget.nextStatus === 'suspended'
                      ? 'border-rose-500/40 bg-rose-500/15 text-rose-200'
                      : 'border-white/[0.08] bg-[#0c0e12] text-zinc-400'
                  )}
                >
                  Suspend Account
                </button>
              </div>
            ) : null}

            <div>
              <label className="block text-xs font-medium text-zinc-300">
                Audit Reason (optional)
              </label>
              <input
                type="text"
                value={statusReason}
                onChange={(e) => setStatusReason(e.target.value)}
                placeholder="Reason for status change..."
                className={inputClass}
              />
            </div>

            <div className="flex justify-end gap-2 border-t border-white/[0.08] pt-3">
              <button
                type="button"
                onClick={() => setStatusTarget(null)}
                className="h-9 rounded-md border border-white/[0.08] bg-[#161920] px-3.5 text-xs font-medium text-zinc-300 hover:bg-white/[0.06]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingStatus}
                onClick={() => void handleConfirmStatusChange()}
                className={cn(
                  'inline-flex h-9 items-center gap-1.5 rounded-md px-4 text-xs font-medium text-white disabled:opacity-50',
                  statusTarget.nextStatus === 'active'
                    ? 'bg-emerald-600 hover:bg-emerald-500'
                    : 'bg-rose-600 hover:bg-rose-500'
                )}
              >
                {savingStatus ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                {savingStatus
                  ? 'Updating...'
                  : statusTarget.nextStatus === 'active'
                  ? 'Reactivate User'
                  : `Confirm ${statusTarget.nextStatus}`}
              </button>
            </div>
          </div>
        ) : null}
      </FormDialog>

      {/* Effective Permissions & User Overrides Modal */}
      <FormDialog
        open={Boolean(inspectUser)}
        onClose={() => setInspectUser(null)}
        title={`User Access Inspector — ${inspectUser?.name ?? ''}`}
        description={`${inspectUser?.email ?? ''} · Assigned Role: ${inspectUser?.roleName ?? ''}`}
        maxWidthClass="max-w-4xl"
      >
        {inspectQuery.isLoading && !inspectQuery.data ? (
          <LoadingState rows={5} />
        ) : inspectQuery.isError && !inspectQuery.data ? (
          <ErrorState
            error={inspectQuery.error}
            onRetry={() => inspectQuery.refetch()}
          />
        ) : inspectQuery.data ? (
          <div className="space-y-4">
            {/* Summary strip */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/[0.08] bg-[#0c0e12] p-3 text-xs">
              <div className="flex flex-wrap items-center gap-4">
                <div>
                  <span className="text-zinc-500">Effective Granted: </span>
                  <strong className="font-mono-tabular text-violet-300">
                    {inspectQuery.data.effectivePermissions.length} /{' '}
                    {ALL_PERMISSION_KEYS.length}
                  </strong>
                </div>
                <div>
                  <span className="text-zinc-500">Inherited from Role: </span>
                  <strong className="font-mono-tabular text-zinc-200">
                    {inspectQuery.data.inheritedPermissions.length}
                  </strong>
                </div>
                <div>
                  <span className="text-zinc-500">Overrides: </span>
                  <strong className="font-mono-tabular text-zinc-200">
                    {inspectQuery.data.overrides.length}
                  </strong>
                </div>
              </div>

              <div className="flex w-full items-center overflow-x-auto rounded-md border border-white/[0.08] bg-[#161920] p-0.5 sm:inline-flex sm:w-auto">
                <button
                  type="button"
                  onClick={() => setInspectTab('effective')}
                  className={cn(
                    'inline-flex flex-1 sm:flex-initial items-center justify-center gap-1.5 rounded px-3 py-1 text-xs font-medium whitespace-nowrap',
                    inspectTab === 'effective'
                      ? 'bg-violet-600 text-white'
                      : 'text-zinc-400 hover:text-zinc-200'
                  )}
                >
                  <Shield className="h-3.5 w-3.5" />
                  Effective Permissions
                </button>
                <button
                  type="button"
                  onClick={() => setInspectTab('overrides')}
                  className={cn(
                    'inline-flex flex-1 sm:flex-initial items-center justify-center gap-1.5 rounded px-3 py-1 text-xs font-medium whitespace-nowrap',
                    inspectTab === 'overrides'
                      ? 'bg-violet-600 text-white'
                      : 'text-zinc-400 hover:text-zinc-200'
                  )}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  Individual Overrides
                </button>
              </div>
            </div>

            {/* Search & Filter */}
            <div className="flex flex-wrap items-center gap-2.5">
              <SearchInput
                value={permSearch}
                onChange={setPermSearch}
                placeholder="Search permissions..."
                className="w-full sm:flex-1 sm:min-w-[200px]"
              />
              {inspectTab === 'effective' ? (
                <select
                  value={effectiveFilter}
                  onChange={(e) =>
                    setEffectiveFilter(
                      e.target.value as 'all' | 'granted' | 'denied' | 'overridden'
                    )
                  }
                  className="h-9 w-full rounded-md border border-white/[0.09] bg-[#0c0e12] px-2.5 text-xs text-zinc-200 focus:border-violet-500/70 focus:outline-none sm:w-auto"
                >
                  <option value="all">All Permissions</option>
                  <option value="granted">Allowed Only</option>
                  <option value="denied">Denied / Not Granted</option>
                  <option value="overridden">Overridden Only</option>
                </select>
              ) : null}
            </div>

            {inspectTab === 'effective' ? (
              <div className="max-h-[44vh] overflow-auto rounded-lg border border-white/[0.08] bg-[#0c0e12]">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="sticky top-0 border-b border-white/[0.08] bg-[#161920] text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                    <tr>
                      <th className="px-3.5 py-2.5">Permission</th>
                      <th className="px-3.5 py-2.5">Result</th>
                      <th className="px-3.5 py-2.5">Source / Origin</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {filteredEntries.map((entry) => {
                      const def = PERMISSION_BY_KEY.get(entry.permission);
                      const src = SOURCE_LABELS[entry.source];
                      return (
                        <tr key={entry.permission} className="hover:bg-white/[0.02]">
                          <td className="px-3.5 py-2.5">
                            <div className="font-medium text-zinc-100">
                              {def?.label || entry.permission}
                            </div>
                            <div className="font-mono-tabular text-[11px] text-zinc-500">
                              {entry.permission} · {def?.category}
                            </div>
                          </td>
                          <td className="px-3.5 py-2.5">
                            <StatusBadge
                              status={entry.granted ? 'active' : 'absent'}
                              label={entry.granted ? 'Allowed' : 'Denied'}
                              tone={entry.granted ? 'success' : 'neutral'}
                            />
                          </td>
                          <td className="px-3.5 py-2.5">
                            <span
                              className={cn(
                                'inline-flex rounded border px-2 py-0.5 text-[11px] font-medium',
                                src.tone
                              )}
                            >
                              {src.label}
                            </span>
                            {entry.overrideReason ? (
                              <div className="mt-1 text-[11px] text-zinc-400">
                                Reason: {entry.overrideReason}
                              </div>
                            ) : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              /* Overrides Editor */
              <div className="space-y-3">
                {inspectLocked ? (
                  <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                    {inspectDetail?.roleSlug === 'super_admin'
                      ? 'Super Admin accounts follow protected system authorization and cannot be overridden.'
                      : inspectDetail?._id === currentUser?.userId
                      ? 'You cannot modify your own individual permission overrides.'
                      : 'Read-only view: you lack users.permissions.override permission.'}
                  </div>
                ) : null}

                <div className="max-h-[40vh] space-y-2 overflow-y-auto pr-1">
                  {PERMISSION_CATEGORIES.map((cat) => {
                    const q = permSearch.trim().toLowerCase();
                    const perms = cat.permissions.filter(
                      (p) =>
                        !q ||
                        p.key.toLowerCase().includes(q) ||
                        p.label.toLowerCase().includes(q) ||
                        cat.category.toLowerCase().includes(q)
                    );
                    if (perms.length === 0) return null;

                    return (
                      <div
                        key={cat.category}
                        className="overflow-hidden rounded-lg border border-white/[0.08] bg-[#0c0e12]"
                      >
                        <div className="border-b border-white/[0.06] bg-[#161920]/70 px-3.5 py-2 text-xs font-semibold text-zinc-200">
                          {cat.category}
                        </div>
                        <div className="divide-y divide-white/[0.05]">
                          {perms.map((perm) => {
                            const entry = inspectQuery.data?.entries.find(
                              (e) => e.permission === perm.key
                            );
                            const mode = currentOverrideState(perm.key);
                            return (
                              <div
                                key={perm.key}
                                className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-2">
                                    <span className="text-xs font-medium text-zinc-100">
                                      {perm.label}
                                    </span>
                                    {perm.dangerous ? (
                                      <ShieldAlert className="h-3.5 w-3.5 text-amber-400" />
                                    ) : null}
                                  </div>
                                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-zinc-500">
                                    <span className="font-mono-tabular">{perm.key}</span>
                                    <span>·</span>
                                    <span>
                                      Role default:{' '}
                                      <strong
                                        className={
                                          entry?.inheritedFromRole
                                            ? 'text-emerald-400'
                                            : 'text-zinc-400'
                                        }
                                      >
                                        {entry?.inheritedFromRole ? 'Granted' : 'None'}
                                      </strong>
                                    </span>
                                  </div>
                                </div>

                                <div className="inline-flex rounded-md border border-white/[0.08] bg-[#161920] p-0.5">
                                  {(['INHERIT', 'ALLOW', 'DENY'] as const).map((opt) => (
                                    <button
                                      key={opt}
                                      type="button"
                                      disabled={inspectLocked}
                                      onClick={() =>
                                        setOverrideDraft((prev) => ({
                                          ...prev,
                                          [perm.key]: opt,
                                        }))
                                      }
                                      className={cn(
                                        'rounded px-2.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-50',
                                        mode === opt
                                          ? opt === 'ALLOW'
                                            ? 'bg-sky-600 text-white'
                                            : opt === 'DENY'
                                            ? 'bg-rose-600 text-white'
                                            : 'bg-zinc-700 text-zinc-100'
                                          : 'text-zinc-400 hover:text-zinc-200'
                                      )}
                                    >
                                      {opt === 'INHERIT'
                                        ? 'Inherit'
                                        : opt === 'ALLOW'
                                        ? 'Allow'
                                        : 'Deny'}
                                    </button>
                                  ))}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {!inspectLocked ? (
                  <div className="flex flex-col gap-2 border-t border-white/[0.08] pt-3 sm:flex-row sm:items-center sm:justify-between">
                    <input
                      type="text"
                      value={overrideReason}
                      onChange={(e) => setOverrideReason(e.target.value)}
                      placeholder="Audit reason for individual permission overrides..."
                      className="h-9 flex-1 rounded-md border border-white/[0.09] bg-[#0c0e12] px-3 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-violet-500/70 focus:outline-none"
                    />
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setInspectUser(null)}
                        className="h-9 rounded-md border border-white/[0.08] bg-[#161920] px-3.5 text-xs font-medium text-zinc-300 hover:bg-white/[0.06]"
                      >
                        Close
                      </button>
                      <button
                        type="button"
                        disabled={savingOverrides || changedOverrides.length === 0}
                        onClick={handleSaveOverridesClick}
                        className="inline-flex h-9 items-center gap-1.5 rounded-md bg-violet-600 px-4 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50"
                      >
                        {savingOverrides ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                        {savingOverrides
                          ? 'Applying...'
                          : `Save Overrides (${changedOverrides.length})`}
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        ) : null}
      </FormDialog>

      <ConfirmationDialog
        open={dangerousOverrideConfirm}
        onClose={() => setDangerousOverrideConfirm(false)}
        onConfirm={() => {
          setDangerousOverrideConfirm(false);
          void executeSaveOverrides();
        }}
        title="Confirm High-Impact User Permission Override"
        whatWillHappen={`You are modifying individual ALLOW/DENY overrides involving administrative or destructive permissions for "${inspectUser?.name ?? ''}".`}
        affectedRecords={`${changedOverrides.length} permission rule(s)`}
        reversible={true}
        danger={false}
        confirmLabel="Apply Overrides"
        loading={savingOverrides}
      />
    </div>
  );
}
