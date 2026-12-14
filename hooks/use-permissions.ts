'use client';

import { useCallback, useMemo } from 'react';
import { useAppStore } from '@/stores/app-store';

export function usePermissions() {
  const user = useAppStore((s) => s.user);
  const permissions = useAppStore((s) => s.permissions);

  const isSuperAdmin = user?.roleSlug === 'super_admin';

  const permissionSet = useMemo(() => new Set(permissions), [permissions]);

  const can = useCallback(
    (permission: string): boolean => {
      if (!user) return false;
      if (isSuperAdmin) return true;
      return permissionSet.has(permission);
    },
    [user, isSuperAdmin, permissionSet]
  );

  const canAny = useCallback(
    (requiredPermissions: string[]): boolean => {
      if (!user) return false;
      if (isSuperAdmin) return true;
      if (requiredPermissions.length === 0) return true;
      return requiredPermissions.some((p) => permissionSet.has(p));
    },
    [user, isSuperAdmin, permissionSet]
  );

  const canAll = useCallback(
    (requiredPermissions: string[]): boolean => {
      if (!user) return false;
      if (isSuperAdmin) return true;
      return requiredPermissions.every((p) => permissionSet.has(p));
    },
    [user, isSuperAdmin, permissionSet]
  );

  return {
    user,
    permissions,
    permissionSet,
    isSuperAdmin,
    can,
    canAny,
    canAll,
  };
}
