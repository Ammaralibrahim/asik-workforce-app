import {
  ALL_PERMISSION_KEYS,
  isDangerousPermission,
  isValidPermissionKey,
} from '@/lib/rbac/catalog';
import type {
  EffectivePermissionEntryDTO,
  UserAccountStatus,
} from '@/types/domain';

export interface PolicyOverrideInput {
  permission: string;
  effect: 'ALLOW' | 'DENY';
  reason?: string;
}

export interface ComputeEffectivePermissionsInput {
  roleSlug: string;
  rolePermissions: string[];
  roleIsActive: boolean;
  overrides: PolicyOverrideInput[];
}

export interface ComputedPermissionsResult {
  effectivePermissions: string[];
  effectiveSet: Set<string>;
  inheritedPermissions: string[];
  entries: EffectivePermissionEntryDTO[];
}

export function computeEffectivePermissions(
  input: ComputeEffectivePermissionsInput
): ComputedPermissionsResult {
  const isSuperAdmin = input.roleSlug === 'super_admin';

  if (isSuperAdmin) {
    const entries: EffectivePermissionEntryDTO[] = ALL_PERMISSION_KEYS.map((key) => ({
      permission: key,
      granted: true,
      source: 'super_admin_policy',
      inheritedFromRole: true,
      overrideEffect: null,
    }));
    return {
      effectivePermissions: [...ALL_PERMISSION_KEYS],
      effectiveSet: new Set(ALL_PERMISSION_KEYS),
      inheritedPermissions: [...ALL_PERMISSION_KEYS],
      entries,
    };
  }

  const inheritedSet = new Set(
    input.roleIsActive
      ? input.rolePermissions.filter((p) => isValidPermissionKey(p))
      : []
  );

  const overrideMap = new Map<string, PolicyOverrideInput>();
  for (const ov of input.overrides) {
    if (isValidPermissionKey(ov.permission)) {
      overrideMap.set(ov.permission, ov);
    }
  }

  const effectivePermissions: string[] = [];
  const entries: EffectivePermissionEntryDTO[] = [];

  for (const key of ALL_PERMISSION_KEYS) {
    const inherited = inheritedSet.has(key);
    const ov = overrideMap.get(key);

    if (ov?.effect === 'DENY') {
      entries.push({
        permission: key,
        granted: false,
        source: 'user_deny',
        inheritedFromRole: inherited,
        overrideEffect: 'DENY',
        overrideReason: ov.reason || undefined,
      });
      continue;
    }

    if (ov?.effect === 'ALLOW') {
      effectivePermissions.push(key);
      entries.push({
        permission: key,
        granted: true,
        source: 'user_allow',
        inheritedFromRole: inherited,
        overrideEffect: 'ALLOW',
        overrideReason: ov.reason || undefined,
      });
      continue;
    }

    if (inherited) {
      effectivePermissions.push(key);
      entries.push({
        permission: key,
        granted: true,
        source: 'role_inherited',
        inheritedFromRole: true,
        overrideEffect: null,
      });
      continue;
    }

    entries.push({
      permission: key,
      granted: false,
      source: 'not_granted',
      inheritedFromRole: false,
      overrideEffect: null,
    });
  }

  return {
    effectivePermissions,
    effectiveSet: new Set(effectivePermissions),
    inheritedPermissions: Array.from(inheritedSet),
    entries,
  };
}

export function validateRoleUpdatePolicy(params: {
  roleSlug: string;
  isSystemRole: boolean;
  isProtected: boolean;
  nextName?: string;
  currentName: string;
  nextIsActive?: boolean;
  nextPermissions?: string[];
}): { ok: true } | { ok: false; error: string; code: string; status: number } {
  if (params.isProtected || params.roleSlug === 'super_admin') {
    if (params.nextIsActive === false) {
      return {
        ok: false,
        error: 'The Super Admin role is protected and cannot be deactivated.',
        code: 'PROTECTED_ROLE',
        status: 403,
      };
    }
    if (
      params.nextName !== undefined &&
      params.nextName.trim() !== params.currentName.trim()
    ) {
      return {
        ok: false,
        error: 'The Super Admin role name is protected and cannot be renamed.',
        code: 'PROTECTED_ROLE',
        status: 403,
      };
    }
    if (params.nextPermissions !== undefined) {
      const nextSet = new Set(params.nextPermissions);
      const missing = ALL_PERMISSION_KEYS.filter((k) => !nextSet.has(k));
      if (missing.length > 0) {
        return {
          ok: false,
          error:
            'Cannot reduce Super Admin privileges. All system permissions must remain enabled for Super Admin.',
          code: 'SUPER_ADMIN_PRIVILEGE_REDUCTION_BLOCKED',
          status: 403,
        };
      }
    }
  }
  return { ok: true };
}

export function validateRoleDeletePolicy(params: {
  roleSlug: string;
  isSystemRole: boolean;
  isProtected: boolean;
  assignedUsersCount: number;
}): { ok: true } | { ok: false; error: string; code: string; status: number } {
  if (params.isProtected || params.roleSlug === 'super_admin') {
    return {
      ok: false,
      error: 'The Super Admin role is protected and cannot be deleted.',
      code: 'PROTECTED_ROLE',
      status: 403,
    };
  }
  if (params.isSystemRole) {
    return {
      ok: false,
      error: 'Built-in system roles cannot be deleted. You may deactivate or customize them instead.',
      code: 'SYSTEM_ROLE_LOCKED',
      status: 403,
    };
  }
  if (params.assignedUsersCount > 0) {
    return {
      ok: false,
      error: `Cannot delete role while ${params.assignedUsersCount} user(s) are assigned to it. Reassign those users first.`,
      code: 'ROLE_IN_USE',
      status: 409,
    };
  }
  return { ok: true };
}

export function validateUserGovernancePolicy(params: {
  actorUserId: string;
  actorIsSuperAdmin: boolean;
  targetUserId: string;
  targetIsSuperAdmin: boolean;
  targetCurrentStatus: UserAccountStatus;
  nextStatus?: UserAccountStatus;
  nextRoleSlug?: string;
  modifyingOverrides?: boolean;
  activeSuperAdminCount: number;
}): { ok: true } | { ok: false; error: string; code: string; status: number } {
  const isSelf = params.actorUserId === params.targetUserId;

  // Privilege escalation & Super Admin protection
  if (!params.actorIsSuperAdmin) {
    if (params.targetIsSuperAdmin) {
      return {
        ok: false,
        error: 'Only a Super Admin can modify a Super Admin account.',
        code: 'SUPER_ADMIN_REQUIRED',
        status: 403,
      };
    }
    if (params.nextRoleSlug === 'super_admin') {
      return {
        ok: false,
        error: 'Privilege escalation blocked: only a Super Admin can assign the Super Admin role.',
        code: 'PRIVILEGE_ESCALATION_BLOCKED',
        status: 403,
      };
    }
  }

  // Prevent self role / status / override tampering
  if (isSelf) {
    if (params.nextRoleSlug !== undefined && !(params.actorIsSuperAdmin && params.nextRoleSlug === 'super_admin')) {
      return {
        ok: false,
        error: 'You cannot change your own role. Another authorized administrator must perform role reassignment.',
        code: 'SELF_ROLE_MODIFICATION_BLOCKED',
        status: 403,
      };
    }
    if (params.nextStatus !== undefined && params.nextStatus !== params.targetCurrentStatus) {
      return {
        ok: false,
        error: 'You cannot deactivate or suspend your own active account.',
        code: 'SELF_STATUS_MODIFICATION_BLOCKED',
        status: 403,
      };
    }
    if (params.modifyingOverrides) {
      return {
        ok: false,
        error: 'You cannot modify your own individual permission overrides.',
        code: 'SELF_OVERRIDE_MODIFICATION_BLOCKED',
        status: 403,
      };
    }
  }

  // Protect the last active Super Admin
  const targetIsActiveSuperAdmin =
    params.targetIsSuperAdmin && params.targetCurrentStatus === 'active';
  if (targetIsActiveSuperAdmin && params.activeSuperAdminCount <= 1) {
    if (params.nextStatus && params.nextStatus !== 'active') {
      return {
        ok: false,
        error: 'Cannot deactivate or suspend the last active Super Admin account.',
        code: 'LAST_SUPER_ADMIN_PROTECTED',
        status: 409,
      };
    }
    if (params.nextRoleSlug && params.nextRoleSlug !== 'super_admin') {
      return {
        ok: false,
        error: 'Cannot remove the Super Admin role from the last active Super Admin.',
        code: 'LAST_SUPER_ADMIN_PROTECTED',
        status: 409,
      };
    }
  }

  if (params.targetIsSuperAdmin && params.modifyingOverrides) {
    return {
      ok: false,
      error: 'Super Admin accounts follow protected system-level authorization and cannot be restricted via per-user overrides.',
      code: 'SUPER_ADMIN_OVERRIDE_BLOCKED',
      status: 403,
    };
  }

  return { ok: true };
}

export function diffPermissions(
  previous: string[],
  next: string[]
): {
  added: string[];
  removed: string[];
  dangerousChanges: string[];
} {
  const prevSet = new Set(previous);
  const nextSet = new Set(next);
  const added = next.filter((p) => !prevSet.has(p));
  const removed = previous.filter((p) => !nextSet.has(p));
  const dangerousChanges = [...added, ...removed].filter((p) =>
    isDangerousPermission(p)
  );
  return { added, removed, dangerousChanges };
}
