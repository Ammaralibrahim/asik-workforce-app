import { RoleModel, type IRole } from '@/lib/db/models/Role';
import { UserModel } from '@/lib/db/models/User';
import { ALL_PERMISSION_KEYS, SYSTEM_ROLE_SEEDS } from '@/lib/rbac/catalog';

declare global {
  var __asikRbacBootstrappedPromise: Promise<void> | undefined;
}

/**
 * Idempotently seeds the 6 baseline system roles and migrates any legacy users
 * (with only `role: 'admin' | 'operator'`) to `roleId`, `status`, and `authorizationVersion`.
 * Safe to run repeatedly; never overwrites customized permissions on non-protected roles.
 */
export async function ensureRbacInitialized(): Promise<void> {
  if (!global.__asikRbacBootstrappedPromise) {
    global.__asikRbacBootstrappedPromise = runRbacInitialization().catch((err) => {
      global.__asikRbacBootstrappedPromise = undefined;
      throw err;
    });
  }
  await global.__asikRbacBootstrappedPromise;
}

export function resetRbacBootstrapCache(): void {
  global.__asikRbacBootstrappedPromise = undefined;
}

async function runRbacInitialization(): Promise<void> {
  const slugs = SYSTEM_ROLE_SEEDS.map((s) => s.slug);
  const existingRoles = await RoleModel.find({ slug: { $in: slugs } });
  const roleMap = new Map<string, IRole>(existingRoles.map((r) => [r.slug, r]));

  for (const seed of SYSTEM_ROLE_SEEDS) {
    let existing = roleMap.get(seed.slug);
    if (!existing) {
      existing = await RoleModel.create({
        name: seed.name,
        nameLower: seed.name.toLowerCase(),
        slug: seed.slug,
        description: seed.description,
        permissions: seed.permissions,
        isSystemRole: seed.isSystemRole,
        isProtected: seed.isProtected,
        isActive: true,
      });
      roleMap.set(seed.slug, existing);
    } else if (seed.slug === 'super_admin') {
      // Ensure Super Admin always holds every catalog permission and remains active/protected
      const currentSet = new Set(existing.permissions);
      const missing = ALL_PERMISSION_KEYS.some((k) => !currentSet.has(k));
      if (missing || !existing.isActive || !existing.isProtected || !existing.isSystemRole) {
        existing.permissions = [...ALL_PERMISSION_KEYS];
        existing.isActive = true;
        existing.isProtected = true;
        existing.isSystemRole = true;
        await existing.save();
      }
    }
  }

  const superAdminRole = roleMap.get('super_admin');
  const managerRole = roleMap.get('manager');
  if (!superAdminRole || !managerRole) return;

  // Migrate legacy users that do not yet have roleId, status, or authorizationVersion
  const legacyUsers = await UserModel.find({
    $or: [
      { roleId: null },
      { roleId: { $exists: false } },
      { status: { $exists: false } },
      { authorizationVersion: { $exists: false } },
    ],
  });

  for (const user of legacyUsers) {
    let changed = false;

    if (!user.roleId) {
      // Preserve existing access: legacy 'admin' -> Super Admin, legacy 'operator' -> Manager
      user.roleId = user.role === 'admin' ? superAdminRole._id : managerRole._id;
      changed = true;
    }

    if (!user.status) {
      user.status = user.isActive === false ? 'inactive' : 'active';
      changed = true;
    }

    if (typeof user.authorizationVersion !== 'number') {
      user.authorizationVersion = 1;
      changed = true;
    }

    if (typeof user.sessionVersion !== 'number') {
      user.sessionVersion = 1;
      changed = true;
    }

    if (typeof user.mustResetPassword !== 'boolean') {
      user.mustResetPassword = false;
      changed = true;
    }

    if (changed) {
      await user.save();
    }
  }
}

export async function getSuperAdminRole(): Promise<IRole> {
  await ensureRbacInitialized();
  const role = await RoleModel.findOne({ slug: 'super_admin' });
  if (!role) {
    throw new Error('Super Admin role could not be initialized.');
  }
  return role;
}
