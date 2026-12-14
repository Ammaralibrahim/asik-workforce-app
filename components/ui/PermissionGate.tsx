'use client';

import React from 'react';
import { ShieldAlert } from 'lucide-react';
import { usePermissions } from '@/hooks/use-permissions';

export function PermissionGate({
  permission,
  anyOf,
  allOf,
  fallback = null,
  children,
}: {
  permission?: string;
  anyOf?: string[];
  allOf?: string[];
  fallback?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { can, canAny, canAll } = usePermissions();

  let allowed = true;
  if (permission) allowed = allowed && can(permission);
  if (anyOf) allowed = allowed && canAny(anyOf);
  if (allOf) allowed = allowed && canAll(allOf);

  if (!allowed) return <>{fallback}</>;
  return <>{children}</>;
}

export function AccessDeniedState({
  title = 'Access Restricted',
  description = 'Your current role and permission overrides do not grant access to this module.',
  requiredPermission,
}: {
  title?: string;
  description?: string;
  requiredPermission?: string;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-amber-500/25 bg-[#111318] px-6 py-12 text-center">
      <div className="flex h-11 w-11 items-center justify-center rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-400">
        <ShieldAlert className="h-5 w-5" aria-hidden="true" />
      </div>
      <h3 className="mt-3 font-display text-sm font-semibold text-zinc-100">{title}</h3>
      <p className="mt-1 max-w-md text-xs text-zinc-400">{description}</p>
      {requiredPermission ? (
        <div className="mt-3 rounded border border-white/[0.08] bg-[#0c0e12] px-2.5 py-1 font-mono-tabular text-[11px] text-zinc-400">
          Required: {requiredPermission}
        </div>
      ) : null}
    </div>
  );
}
