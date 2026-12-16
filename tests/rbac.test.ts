import { describe, expect, it, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import {
  ALL_PERMISSION_KEYS,
  PERMISSION_CATALOG,
  PERMISSION_CATEGORIES,
  SYSTEM_ROLE_SEEDS,
  isValidPermissionKey,
} from '@/lib/rbac/catalog';
import {
  computeEffectivePermissions,
  diffPermissions,
  validateRoleDeletePolicy,
  validateRoleUpdatePolicy,
  validateUserGovernancePolicy,
} from '@/lib/rbac/policy';
import { sanitizeForAudit } from '@/lib/audit';
import { buildAuditFilter } from '@/app/api/activity-log/route';
import {
  rbacBatchOverridesSchema,
  rbacCreateRoleSchema,
  rbacCreateUserSchema,
  rbacUpdateUserSchema,
} from '@/lib/validation/schemas';

describe('Dynamic RBAC Permission Catalog & System Role Seeds', () => {
  it('defines unique module.resource.action keys across real operational categories', () => {
    expect(PERMISSION_CATALOG.length).toBeGreaterThanOrEqual(40);
    expect(PERMISSION_CATEGORIES.length).toBe(13);

    const uniqueKeys = new Set(ALL_PERMISSION_KEYS);
    expect(uniqueKeys.size).toBe(PERMISSION_CATALOG.length);

    for (const def of PERMISSION_CATALOG) {
      expect(def.key).toMatch(/^[a-z_]+\.[a-z_]+\.[a-z_]+$/);
      expect(def.key).toBe(`${def.module}.${def.resource}.${def.action}`);
      expect(isValidPermissionKey(def.key)).toBe(true);
    }
  });

  it('seeds all 6 built-in roles with only valid catalog permissions and full Super Admin authority', () => {
    expect(SYSTEM_ROLE_SEEDS.map((r) => r.slug)).toEqual([
      'super_admin',
      'administrator',
      'manager',
      'supervisor',
      'data_entry',
      'viewer',
    ]);

    for (const seed of SYSTEM_ROLE_SEEDS) {
      for (const p of seed.permissions) {
        expect(isValidPermissionKey(p)).toBe(true);
      }
    }

    const superAdmin = SYSTEM_ROLE_SEEDS.find((r) => r.slug === 'super_admin');
    expect(superAdmin).toBeDefined();
    expect(superAdmin?.isProtected).toBe(true);
    expect(new Set(superAdmin?.permissions).size).toBe(ALL_PERMISSION_KEYS.length);

    const viewer = SYSTEM_ROLE_SEEDS.find((r) => r.slug === 'viewer');
    expect(viewer?.permissions).not.toContain('workforce.workers.create');
    expect(viewer?.permissions).not.toContain('workforce.workers.delete');
    expect(viewer?.permissions).toContain('dashboard.overview.view');
  });
});

describe('Effective Permission Resolution & Override Precedence', () => {
  it('inherits permissions from an active role and blocks non-granted permissions', () => {
    const res = computeEffectivePermissions({
      roleSlug: 'viewer',
      rolePermissions: ['dashboard.overview.view', 'workforce.workers.view'],
      roleIsActive: true,
      overrides: [],
    });

    expect(res.effectiveSet.has('dashboard.overview.view')).toBe(true);
    expect(res.effectiveSet.has('workforce.workers.view')).toBe(true);
    expect(res.effectiveSet.has('workforce.workers.create')).toBe(false);

    const workersViewEntry = res.entries.find((e) => e.permission === 'workforce.workers.view');
    expect(workersViewEntry?.source).toBe('role_inherited');
    expect(workersViewEntry?.granted).toBe(true);
  });

  it('applies user ALLOW overrides beyond role and prioritizes DENY over role inheritance', () => {
    const res = computeEffectivePermissions({
      roleSlug: 'supervisor',
      rolePermissions: [
        'workforce.workers.view',
        'workforce.attendance.view',
        'workforce.attendance.update',
      ],
      roleIsActive: true,
      overrides: [
        {
          permission: 'reports.center.generate',
          effect: 'ALLOW',
          reason: 'Temporary reporting coverage',
        },
        {
          permission: 'workforce.attendance.update',
          effect: 'DENY',
          reason: 'Restricted from editing finalized attendance',
        },
      ],
    });

    expect(res.effectiveSet.has('reports.center.generate')).toBe(true);
    expect(res.effectiveSet.has('workforce.attendance.update')).toBe(false);
    expect(res.effectiveSet.has('workforce.workers.view')).toBe(true);

    const allowEntry = res.entries.find((e) => e.permission === 'reports.center.generate');
    expect(allowEntry).toMatchObject({
      granted: true,
      source: 'user_allow',
      inheritedFromRole: false,
      overrideEffect: 'ALLOW',
    });

    const denyEntry = res.entries.find((e) => e.permission === 'workforce.attendance.update');
    expect(denyEntry).toMatchObject({
      granted: false,
      source: 'user_deny',
      inheritedFromRole: true,
      overrideEffect: 'DENY',
    });
  });

  it('revokes all inherited role permissions when roleIsActive is false', () => {
    const res = computeEffectivePermissions({
      roleSlug: 'custom_hr',
      rolePermissions: ['workforce.workers.view', 'workforce.workers.export'],
      roleIsActive: false,
      overrides: [{ permission: 'dashboard.overview.view', effect: 'ALLOW' }],
    });

    expect(res.inheritedPermissions).toEqual([]);
    expect(res.effectiveSet.has('workforce.workers.view')).toBe(false);
    expect(res.effectiveSet.has('dashboard.overview.view')).toBe(true);
  });

  it('enforces full system permissions for super_admin policy unconditionally', () => {
    const res = computeEffectivePermissions({
      roleSlug: 'super_admin',
      rolePermissions: [],
      roleIsActive: true,
      overrides: [{ permission: 'users.accounts.create', effect: 'DENY' }],
    });

    expect(res.effectivePermissions.length).toBe(ALL_PERMISSION_KEYS.length);
    expect(res.effectiveSet.has('users.accounts.create')).toBe(true);
    expect(res.entries[0]?.source).toBe('super_admin_policy');
  });
});

describe('Role Protection & User Governance Policies', () => {
  it('blocks renaming, deactivating, or reducing permissions on protected Super Admin role', () => {
    expect(
      validateRoleUpdatePolicy({
        roleSlug: 'super_admin',
        isSystemRole: true,
        isProtected: true,
        currentName: 'Super Admin',
        nextIsActive: false,
      })
    ).toMatchObject({ ok: false, code: 'PROTECTED_ROLE', status: 403 });

    expect(
      validateRoleUpdatePolicy({
        roleSlug: 'super_admin',
        isSystemRole: true,
        isProtected: true,
        currentName: 'Super Admin',
        nextName: 'Renamed Admin',
      })
    ).toMatchObject({ ok: false, code: 'PROTECTED_ROLE', status: 403 });

    expect(
      validateRoleUpdatePolicy({
        roleSlug: 'super_admin',
        isSystemRole: true,
        isProtected: true,
        currentName: 'Super Admin',
        nextPermissions: ALL_PERMISSION_KEYS.slice(0, 5),
      })
    ).toMatchObject({ ok: false, code: 'SUPER_ADMIN_PRIVILEGE_REDUCTION_BLOCKED', status: 403 });

    expect(
      validateRoleUpdatePolicy({
        roleSlug: 'super_admin',
        isSystemRole: true,
        isProtected: true,
        currentName: 'Super Admin',
        nextPermissions: [...ALL_PERMISSION_KEYS],
      })
    ).toEqual({ ok: true });
  });

  it('prevents deleting protected, system, or in-use roles while allowing unused custom roles', () => {
    expect(
      validateRoleDeletePolicy({
        roleSlug: 'super_admin',
        isSystemRole: true,
        isProtected: true,
        assignedUsersCount: 0,
      })
    ).toMatchObject({ ok: false, code: 'PROTECTED_ROLE' });

    expect(
      validateRoleDeletePolicy({
        roleSlug: 'manager',
        isSystemRole: true,
        isProtected: false,
        assignedUsersCount: 0,
      })
    ).toMatchObject({ ok: false, code: 'SYSTEM_ROLE_LOCKED' });

    expect(
      validateRoleDeletePolicy({
        roleSlug: 'hr_viewer',
        isSystemRole: false,
        isProtected: false,
        assignedUsersCount: 3,
      })
    ).toMatchObject({ ok: false, code: 'ROLE_IN_USE', status: 409 });

    expect(
      validateRoleDeletePolicy({
        roleSlug: 'hr_viewer',
        isSystemRole: false,
        isProtected: false,
        assignedUsersCount: 0,
      })
    ).toEqual({ ok: true });
  });

  it('blocks privilege escalation, self-tampering, and removing the last active Super Admin', () => {
    // Non-Super-Admin trying to assign super_admin
    expect(
      validateUserGovernancePolicy({
        actorUserId: 'admin-1',
        actorIsSuperAdmin: false,
        targetUserId: 'user-2',
        targetIsSuperAdmin: false,
        targetCurrentStatus: 'active',
        nextRoleSlug: 'super_admin',
        activeSuperAdminCount: 1,
      })
    ).toMatchObject({ ok: false, code: 'PRIVILEGE_ESCALATION_BLOCKED', status: 403 });

    // Non-Super-Admin trying to edit a Super Admin
    expect(
      validateUserGovernancePolicy({
        actorUserId: 'admin-1',
        actorIsSuperAdmin: false,
        targetUserId: 'sa-1',
        targetIsSuperAdmin: true,
        targetCurrentStatus: 'active',
        nextStatus: 'inactive',
        activeSuperAdminCount: 2,
      })
    ).toMatchObject({ ok: false, code: 'SUPER_ADMIN_REQUIRED', status: 403 });

    // Self role change blocked
    expect(
      validateUserGovernancePolicy({
        actorUserId: 'admin-1',
        actorIsSuperAdmin: false,
        targetUserId: 'admin-1',
        targetIsSuperAdmin: false,
        targetCurrentStatus: 'active',
        nextRoleSlug: 'manager',
        activeSuperAdminCount: 1,
      })
    ).toMatchObject({ ok: false, code: 'SELF_ROLE_MODIFICATION_BLOCKED', status: 403 });

    // Self deactivation blocked
    expect(
      validateUserGovernancePolicy({
        actorUserId: 'sa-1',
        actorIsSuperAdmin: true,
        targetUserId: 'sa-1',
        targetIsSuperAdmin: true,
        targetCurrentStatus: 'active',
        nextStatus: 'inactive',
        activeSuperAdminCount: 2,
      })
    ).toMatchObject({ ok: false, code: 'SELF_STATUS_MODIFICATION_BLOCKED', status: 403 });

    // Self override modification blocked
    expect(
      validateUserGovernancePolicy({
        actorUserId: 'admin-1',
        actorIsSuperAdmin: false,
        targetUserId: 'admin-1',
        targetIsSuperAdmin: false,
        targetCurrentStatus: 'active',
        modifyingOverrides: true,
        activeSuperAdminCount: 1,
      })
    ).toMatchObject({ ok: false, code: 'SELF_OVERRIDE_MODIFICATION_BLOCKED', status: 403 });

    // Protecting the last active Super Admin
    expect(
      validateUserGovernancePolicy({
        actorUserId: 'sa-2',
        actorIsSuperAdmin: true,
        targetUserId: 'sa-1',
        targetIsSuperAdmin: true,
        targetCurrentStatus: 'active',
        nextStatus: 'suspended',
        activeSuperAdminCount: 1,
      })
    ).toMatchObject({ ok: false, code: 'LAST_SUPER_ADMIN_PROTECTED', status: 409 });

    expect(
      validateUserGovernancePolicy({
        actorUserId: 'sa-2',
        actorIsSuperAdmin: true,
        targetUserId: 'sa-1',
        targetIsSuperAdmin: true,
        targetCurrentStatus: 'active',
        nextRoleSlug: 'administrator',
        activeSuperAdminCount: 1,
      })
    ).toMatchObject({ ok: false, code: 'LAST_SUPER_ADMIN_PROTECTED', status: 409 });
  });

  it('tracks added, removed, and dangerous permission changes', () => {
    const diff = diffPermissions(
      ['dashboard.overview.view', 'workforce.workers.delete'],
      ['dashboard.overview.view', 'roles.definitions.update']
    );
    expect(diff.added).toEqual(['roles.definitions.update']);
    expect(diff.removed).toEqual(['workforce.workers.delete']);
    expect(diff.dangerousChanges).toEqual([
      'roles.definitions.update',
      'workforce.workers.delete',
    ]);
  });
});

describe('Audit Security Redaction, Filter Builder & RBAC Validation Schemas', () => {
  it('recursively strips secrets and password fields from audit payloads', () => {
    const cleaned = sanitizeForAudit({
      email: 'ops@asik.local',
      password: 'plain-password',
      passwordHash: 'argon2id$...',
      temporaryPassword: 'Temp!123456',
      nested: {
        token: 'jwt-secret',
        mongodb_uri: 'mongodb+srv://secret',
        safeField: 'Role reassigned',
      },
      items: [{ cookie: 'asik_session=123', action: 'updated' }],
    });

    expect(cleaned).toEqual({
      email: 'ops@asik.local',
      nested: {
        safeField: 'Role reassigned',
      },
      items: [{ action: 'updated' }],
    });
  });

  it('builds combined MongoDB filters for audit search, actor, module, role, and date range', () => {
    const params = new URLSearchParams({
      userId: '65f000000000000000000001',
      module: 'rbac_user',
      roleName: 'Administrator',
      actionType: 'USER_ROLE_CHANGED',
      startDate: '2026-12-01',
      endDate: '2026-12-14',
      search: 'ops@asik',
    });
    const filter = buildAuditFilter(params);
    expect(filter).toHaveProperty('$and');
    const clauses = (filter as { $and: Array<Record<string, unknown>> }).$and;
    expect(clauses.some((c) => c.actionType === 'USER_ROLE_CHANGED')).toBe(true);
    expect(clauses.some((c) => c.module === 'rbac_user')).toBe(true);
    expect(clauses.some((c) => c.roleName === 'Administrator')).toBe(true);
    expect(clauses.some((c) => '$or' in c)).toBe(true);
    expect(clauses.some((c) => 'timestamp' in c)).toBe(true);
  });

  it('validates RBAC user, role, and override request payloads', () => {
    expect(
      rbacCreateUserSchema.safeParse({
        name: 'Tariq Hassan',
        email: 'tariq@asik.local',
        password: 'StrongPassword#2026',
        roleId: 'role-123',
        status: 'active',
      }).success
    ).toBe(true);

    expect(
      rbacCreateUserSchema.safeParse({
        name: 'T',
        email: 'not-an-email',
        password: 'short',
        roleId: '',
      }).success
    ).toBe(false);

    expect(
      rbacUpdateUserSchema.safeParse({
        status: 'suspended',
        reason: 'Contract paused',
      }).success
    ).toBe(true);

    expect(
      rbacCreateRoleSchema.safeParse({
        name: 'Machinery Supervisor',
        description: 'Manages daily machinery sheet',
        permissions: ['machinery.daily.view', 'machinery.daily.update'],
      }).success
    ).toBe(true);

    expect(
      rbacBatchOverridesSchema.safeParse({
        overrides: [{ permission: 'reports.center.generate', effect: 'ALLOW' }],
        reason: 'Month-end export',
      }).success
    ).toBe(true);
  });
});

describe('API Authorization Middleware Deny-By-Default Enforcement', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('rejects unauthenticated requests with 401 UNAUTHORIZED', async () => {
    const { requirePermission } = await import('@/lib/rbac/engine');
    const req = new NextRequest('http://localhost:3000/api/workers', {
      method: 'GET',
    });

    const result = await requirePermission(req, 'workforce.workers.view');
    expect('errorResponse' in result).toBe(true);
    if ('errorResponse' in result) {
      expect(result.errorResponse.status).toBe(401);
      const body = await result.errorResponse.json();
      expect(body).toMatchObject({ ok: false, code: 'UNAUTHORIZED' });
    }
  });

  it('rejects cross-origin mutating requests with 403 FORBIDDEN_ORIGIN', async () => {
    const { requirePermission } = await import('@/lib/rbac/engine');
    const req = new NextRequest('http://localhost:3000/api/rbac/roles', {
      method: 'POST',
      headers: {
        origin: 'https://evil-attacker.example',
        host: 'localhost:3000',
      },
    });

    const result = await requirePermission(req, 'roles.definitions.create');
    expect('errorResponse' in result).toBe(true);
    if ('errorResponse' in result) {
      expect(result.errorResponse.status).toBe(403);
      const body = await result.errorResponse.json();
      expect(body).toMatchObject({ ok: false, code: 'FORBIDDEN_ORIGIN' });
    }
  });

  it('denies access with 403 FORBIDDEN when user lacks permission and enforces immediate revocation', async () => {
    const userObjectId = '65f000000000000000000011';
    const roleObjectId = '65f000000000000000000022';

    let currentRolePerms = ['workforce.workers.view', 'workforce.workers.create'];
    let currentRoleUpdatedAt = new Date('2026-12-14T00:00:00.000Z');
    let currentUserStatus: 'active' | 'inactive' | 'suspended' = 'active';
    let currentAuthVersion = 1;

    vi.doMock('@/lib/auth/session', () => ({
      SESSION_COOKIE_NAME: 'asik_session',
      verifyMutationOrigin: () => true,
      verifySessionToken: async () => ({
        userId: userObjectId,
        email: 'entry@asik.local',
        name: 'Entry User',
        role: 'operator',
        sessionVersion: 1,
      }),
    }));
    vi.doMock('@/lib/db/mongoose', () => ({
      connectToDatabase: async () => undefined,
      withDatabaseRetry: async (fn: () => Promise<unknown>) => fn(),
      isTransientDatabaseError: () => false,
    }));
    vi.doMock('@/lib/rbac/bootstrap', () => ({
      ensureRbacInitialized: async () => undefined,
    }));
    vi.doMock('@/lib/db/models/User', () => ({
      UserModel: {
        findById: () => ({
          select: () => ({
            lean: async () => ({
              _id: userObjectId,
              email: 'entry@asik.local',
              name: 'Entry User',
              role: 'operator',
              roleId: roleObjectId,
              isActive: currentUserStatus === 'active',
              status: currentUserStatus,
              authorizationVersion: currentAuthVersion,
              sessionVersion: 1,
              mustResetPassword: false,
            }),
          }),
        }),
      },
    }));
    vi.doMock('@/lib/db/models/Role', () => ({
      RoleModel: {
        findById: () => {
          const doc = {
            _id: roleObjectId,
            slug: 'data_entry',
            name: 'Data Entry',
            isActive: true,
            permissions: currentRolePerms,
            updatedAt: currentRoleUpdatedAt,
          };
          return {
            select: () => ({
              lean: async () => doc,
            }),
            lean: async () => doc,
          };
        },
      },
    }));
    vi.doMock('@/lib/db/models/UserPermissionOverride', () => ({
      UserPermissionOverrideModel: {
        find: () => ({
          select: () => ({
            lean: async () => [],
          }),
        }),
      },
    }));

    const { requirePermission, invalidateUserPermissionCache } = await import('@/lib/rbac/engine');
    invalidateUserPermissionCache();

    const makeReq = () =>
      new NextRequest('http://localhost:3000/api/workers', {
        method: 'GET',
        headers: { cookie: 'asik_session=mock-jwt' },
      });

    // Allowed initially
    const allowedRes = await requirePermission(makeReq(), 'workforce.workers.create');
    expect('auth' in allowedRes).toBe(true);

    // Denied when lacking permission
    const deniedRes = await requirePermission(makeReq(), 'workforce.workers.delete');
    expect('errorResponse' in deniedRes).toBe(true);
    if ('errorResponse' in deniedRes) {
      expect(deniedRes.errorResponse.status).toBe(403);
      expect(await deniedRes.errorResponse.json()).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    }

    // Immediate revocation without new login (role updatedAt & authorizationVersion bumped)
    currentRolePerms = ['workforce.workers.view'];
    currentRoleUpdatedAt = new Date('2026-12-14T00:05:00.000Z');
    currentAuthVersion = 2;

    const revokedRes = await requirePermission(makeReq(), 'workforce.workers.create');
    expect('errorResponse' in revokedRes).toBe(true);
    if ('errorResponse' in revokedRes) {
      expect(revokedRes.errorResponse.status).toBe(403);
    }

    // Immediate block on suspended user
    currentUserStatus = 'suspended';
    const suspendedRes = await requirePermission(makeReq(), 'workforce.workers.view');
    expect('errorResponse' in suspendedRes).toBe(true);
    if ('errorResponse' in suspendedRes) {
      expect(suspendedRes.errorResponse.status).toBe(403);
      expect(await suspendedRes.errorResponse.json()).toMatchObject({
        ok: false,
        code: 'ACCOUNT_SUSPENDED',
      });
    }
  });
});
