'use client';

import React, { useMemo, useState } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { History, Shield, Users } from 'lucide-react';
import { cn } from '@/lib/utils';
import { usePermissions } from '@/hooks/use-permissions';
import { apiFetch } from '@/lib/client-api';
import { AccessDeniedState } from '@/components/ui/PermissionGate';
import { UsersManagementTab } from './UsersManagementTab';
import { RolesManagementTab } from './RolesManagementTab';
import { RbacAuditTab } from './RbacAuditTab';
import type { RoleDTO } from '@/types/domain';

interface UsersSummaryResponse {
  summary: {
    totalUsers: number;
    activeUsers: number;
    inactiveUsers: number;
    suspendedUsers: number;
    withOverrides: number;
  };
}

export function AccessControlHub() {
  const { can } = usePermissions();

  const canUsers = can('users.accounts.view');
  const canRoles = can('roles.definitions.view');
  const canAudit = can('audit.logs.view');

  const availableTabs = useMemo(() => {
    const list: Array<{
      id: 'users' | 'roles' | 'audit';
      label: string;
      icon: React.ComponentType<{ className?: string }>;
    }> = [];
    if (canUsers) list.push({ id: 'users', label: 'Users', icon: Users });
    if (canRoles) list.push({ id: 'roles', label: 'Roles & Permissions', icon: Shield });
    if (canAudit) list.push({ id: 'audit', label: 'Permission Audit', icon: History });
    return list;
  }, [canUsers, canRoles, canAudit]);

  const [selectedTab, setSelectedTab] = useState<'users' | 'roles' | 'audit'>(
    () => availableTabs[0]?.id ?? 'users'
  );
  const activeTab = availableTabs.some((t) => t.id === selectedTab)
    ? selectedTab
    : availableTabs[0]?.id ?? 'users';

  const summaryUsersQuery = useQuery({
    queryKey: ['rbac', 'users', 'summary-kpi'],
    enabled: canUsers,
    queryFn: async () => {
      const res = await apiFetch<UsersSummaryResponse>('/api/rbac/users?limit=1');
      return res.data?.summary ?? null;
    },
    placeholderData: keepPreviousData,
  });

  const summaryRolesQuery = useQuery({
    queryKey: ['rbac', 'roles'],
    enabled: canRoles,
    queryFn: async () => {
      const res = await apiFetch<{ roles: RoleDTO[] }>('/api/rbac/roles');
      return res.data?.roles ?? [];
    },
    placeholderData: keepPreviousData,
  });

  if (availableTabs.length === 0) {
    return (
      <AccessDeniedState
        title="Users & Access Control Restricted"
        description="You need users.accounts.view, roles.definitions.view, or audit.logs.view permission to administer access control."
      />
    );
  }

  const userSummary = summaryUsersQuery.data;
  const roles = summaryRolesQuery.data ?? [];
  const customRolesCount = roles.filter((r) => !r.isSystemRole).length;

  return (
    <div className="space-y-5">
      {/* KPI Header */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border border-white/[0.08] bg-[#111318] p-3.5">
          <div className="text-[11px] font-medium text-zinc-400">Total Users</div>
          <div className="mt-1 font-mono-tabular text-xl font-semibold text-zinc-100">
            {userSummary ? userSummary.totalUsers : '—'}
          </div>
        </div>
        <div className="rounded-lg border border-white/[0.08] bg-[#111318] p-3.5">
          <div className="text-[11px] font-medium text-zinc-400">Active Accounts</div>
          <div className="mt-1 font-mono-tabular text-xl font-semibold text-emerald-400">
            {userSummary ? userSummary.activeUsers : '—'}
          </div>
        </div>
        <div className="rounded-lg border border-white/[0.08] bg-[#111318] p-3.5">
          <div className="text-[11px] font-medium text-zinc-400">Defined Roles</div>
          <div className="mt-1 font-mono-tabular text-xl font-semibold text-zinc-100">
            {roles.length > 0 ? roles.length : '—'}
            {customRolesCount > 0 ? (
              <span className="ml-1.5 text-xs font-normal text-violet-300">
                ({customRolesCount} custom)
              </span>
            ) : null}
          </div>
        </div>
        <div className="rounded-lg border border-white/[0.08] bg-[#111318] p-3.5">
          <div className="text-[11px] font-medium text-zinc-400">Per-User Overrides</div>
          <div className="mt-1 font-mono-tabular text-xl font-semibold text-violet-300">
            {userSummary ? userSummary.withOverrides : '—'}
          </div>
        </div>
      </div>

      {/* Sub-tabs */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-white/[0.08] pb-2">
        {availableTabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSelectedTab(tab.id)}
              className={cn(
                'inline-flex items-center gap-2 rounded-md border px-3.5 py-2 text-xs font-medium transition-colors',
                active
                  ? 'border-violet-500/30 bg-violet-500/15 text-violet-200'
                  : 'border-transparent text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-100'
              )}
            >
              <Icon className={cn('h-3.5 w-3.5', active ? 'text-violet-400' : 'text-zinc-500')} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {activeTab === 'users' && canUsers ? <UsersManagementTab /> : null}
      {activeTab === 'roles' && canRoles ? <RolesManagementTab /> : null}
      {activeTab === 'audit' && canAudit ? <RbacAuditTab /> : null}
    </div>
  );
}
