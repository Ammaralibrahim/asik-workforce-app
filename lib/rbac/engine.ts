import { NextRequest, NextResponse } from 'next/server';
import { Types } from 'mongoose';
import {
  connectToDatabase,
  isTransientDatabaseError,
  withDatabaseRetry,
} from '@/lib/db/mongoose';
import { RoleModel, type IRole } from '@/lib/db/models/Role';
import { UserModel, type UserAccountStatus } from '@/lib/db/models/User';
import { UserPermissionOverrideModel } from '@/lib/db/models/UserPermissionOverride';
import {
  SESSION_COOKIE_NAME,
  verifyMutationOrigin,
  verifySessionToken,
} from '@/lib/auth/session';
import { ensureRbacInitialized } from '@/lib/rbac/bootstrap';
import {
  computeEffectivePermissions,
  type ComputedPermissionsResult,
} from '@/lib/rbac/policy';
import { logStructured } from '@/lib/logger';
import type { EffectivePermissionEntryDTO, UserSession } from '@/types/domain';

export interface ResolvedAuthContext {
  session: UserSession;
  userId: string;
  email: string;
  name: string;
  status: UserAccountStatus;
  roleId: string;
  roleName: string;
  roleSlug: string;
  isSuperAdmin: boolean;
  roleIsActive: boolean;
  authorizationVersion: number;
  sessionVersion: number;
  mustResetPassword: boolean;
  permissions: string[];
  permissionSet: Set<string>;
  entries: EffectivePermissionEntryDTO[];
}

interface CachedComputedAuth {
  cacheKey: string;
  computed: ComputedPermissionsResult;
  roleName: string;
  roleSlug: string;
  roleIsActive: boolean;
  isSuperAdmin: boolean;
}

declare global {
  var __asikAuthPermCache: Map<string, CachedComputedAuth> | undefined;
}

function getCache(): Map<string, CachedComputedAuth> {
  if (!global.__asikAuthPermCache) {
    global.__asikAuthPermCache = new Map();
  }
  return global.__asikAuthPermCache;
}

export function invalidateUserPermissionCache(userId?: string): void {
  const cache = getCache();
  if (!userId) {
    cache.clear();
    return;
  }
  cache.delete(userId);
}

export function invalidateAllPermissionCaches(): void {
  getCache().clear();
}

export interface EffectivePermissionsLookup extends ComputedPermissionsResult {
  userId: string;
  status: UserAccountStatus;
  roleId: string;
  roleName: string;
  roleSlug: string;
  isSuperAdmin: boolean;
  roleIsActive: boolean;
  authorizationVersion: number;
}

/**
 * Authoritative MongoDB-backed permission resolution.
 * Always reads current User status, authorizationVersion, and Role.updatedAt from MongoDB
 * so permission revocations and role updates apply immediately across all instances.
 */
export async function getEffectivePermissions(
  userId: string
): Promise<EffectivePermissionsLookup | null> {
  if (!Types.ObjectId.isValid(userId)) {
    return null;
  }

  await ensureRbacInitialized();

  let user = await withDatabaseRetry(() =>
    UserModel.findById(userId)
      .select(
        '_id email name role roleId isActive status authorizationVersion sessionVersion mustResetPassword'
      )
      .lean()
  );

  if (!user) return null;

  if (!user.roleId) {
    await ensureRbacInitialized();
    user = await withDatabaseRetry(() =>
      UserModel.findById(userId)
        .select(
          '_id email name role roleId isActive status authorizationVersion sessionVersion mustResetPassword'
        )
        .lean()
    );
    if (!user || !user.roleId) return null;
  }

  const roleIdRef = user.roleId;
  const role = await withDatabaseRetry(() =>
    RoleModel.findById(roleIdRef)
      .select('_id slug name permissions isActive updatedAt')
      .lean()
  );
  if (!role) return null;

  const status: UserAccountStatus =
    user.status ?? (user.isActive === false ? 'inactive' : 'active');
  const authVersion = user.authorizationVersion ?? 1;
  const roleUpdatedMs = role.updatedAt ? new Date(role.updatedAt).getTime() : 0;
  const cacheKey = `${userId}:${authVersion}:${String(role._id)}:${roleUpdatedMs}:${role.isActive}`;

  const cache = getCache();
  const cached = cache.get(userId);
  if (cached && cached.cacheKey === cacheKey) {
    return {
      userId,
      status,
      roleId: String(role._id),
      roleName: cached.roleName,
      roleSlug: cached.roleSlug,
      isSuperAdmin: cached.isSuperAdmin,
      roleIsActive: cached.roleIsActive,
      authorizationVersion: authVersion,
      ...cached.computed,
    };
  }

  const overrides = await withDatabaseRetry(() =>
    UserPermissionOverrideModel.find({ userId })
      .select('permission effect reason')
      .lean()
  );

  const computed = computeEffectivePermissions({
    roleSlug: role.slug,
    rolePermissions: role.permissions || [],
    roleIsActive: role.isActive,
    overrides: overrides.map((o) => ({
      permission: o.permission,
      effect: o.effect,
      reason: o.reason,
    })),
  });

  const isSuperAdmin = role.slug === 'super_admin';
  cache.set(userId, {
    cacheKey,
    computed,
    roleName: role.name,
    roleSlug: role.slug,
    roleIsActive: role.isActive,
    isSuperAdmin,
  });

  return {
    userId,
    status,
    roleId: String(role._id),
    roleName: role.name,
    roleSlug: role.slug,
    isSuperAdmin,
    roleIsActive: role.isActive,
    authorizationVersion: authVersion,
    ...computed,
  };
}

export async function hasPermission(
  userId: string,
  permission: string
): Promise<boolean> {
  const resolved = await getEffectivePermissions(userId);
  if (!resolved || resolved.status !== 'active') return false;
  return resolved.effectiveSet.has(permission);
}

export async function hasAnyPermission(
  userId: string,
  permissions: string[]
): Promise<boolean> {
  const resolved = await getEffectivePermissions(userId);
  if (!resolved || resolved.status !== 'active') return false;
  return permissions.some((p) => resolved.effectiveSet.has(p));
}

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, private',
  Pragma: 'no-cache',
  Vary: 'Cookie',
};

export async function resolveAuthContext(
  req: NextRequest
): Promise<
  | { auth: ResolvedAuthContext }
  | { errorResponse: NextResponse }
> {
  if (!verifyMutationOrigin(req)) {
    return {
      errorResponse: NextResponse.json(
        { ok: false, error: 'Cross-origin request rejected.', code: 'FORBIDDEN_ORIGIN' },
        { status: 403, headers: NO_CACHE_HEADERS }
      ),
    };
  }

  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  let session: UserSession | null = null;
  if (token) {
    try {
      session = await verifySessionToken(token);
    } catch (err) {
      if (err instanceof Error && err.name === 'SessionVerificationUnavailableError') {
        return {
          errorResponse: NextResponse.json(
            {
              ok: false,
              error: 'Authentication verification service temporarily unavailable. Please retry.',
              code: 'SERVICE_UNAVAILABLE',
            },
            { status: 503, headers: NO_CACHE_HEADERS }
          ),
        };
      }
      throw err;
    }
  }

  if (!session) {
    return {
      errorResponse: NextResponse.json(
        { ok: false, error: 'Authentication required. Please sign in.', code: 'UNAUTHORIZED' },
        { status: 401, headers: NO_CACHE_HEADERS }
      ),
    };
  }

  let dbUser;
  let effective;
  try {
    await withDatabaseRetry(async () => {
      await connectToDatabase();
      await ensureRbacInitialized();
    });

    dbUser = await withDatabaseRetry(() =>
      UserModel.findById(session.userId)
        .select(
          '_id email name role roleId isActive status authorizationVersion sessionVersion mustResetPassword'
        )
        .lean()
    );

    if (!dbUser) {
      return {
        errorResponse: NextResponse.json(
          { ok: false, error: 'Session is no longer valid.', code: 'SESSION_INVALID' },
          { status: 401, headers: NO_CACHE_HEADERS }
        ),
      };
    }

    const status: UserAccountStatus =
      dbUser.status ?? (dbUser.isActive === false ? 'inactive' : 'active');
    if (status !== 'active' || !dbUser.isActive) {
      return {
        errorResponse: NextResponse.json(
          {
            ok: false,
            error:
              status === 'suspended'
                ? 'Your account has been suspended. Contact a Super Admin.'
                : 'Your account is inactive. Contact an administrator.',
            code: status === 'suspended' ? 'ACCOUNT_SUSPENDED' : 'ACCOUNT_INACTIVE',
          },
          { status: 403, headers: NO_CACHE_HEADERS }
        ),
      };
    }

    const dbSessionVersion = dbUser.sessionVersion ?? 1;
    if (
      typeof session.sessionVersion === 'number' &&
      session.sessionVersion !== dbSessionVersion
    ) {
      return {
        errorResponse: NextResponse.json(
          {
            ok: false,
            error: 'Your session expired due to a security or credential update. Please sign in again.',
            code: 'SESSION_REVOKED',
          },
          { status: 401, headers: NO_CACHE_HEADERS }
        ),
      };
    }

    effective = await getEffectivePermissions(String(dbUser._id));
  } catch (err) {
    if (isTransientDatabaseError(err)) {
      logStructured('warn', 'auth_context_db_unavailable', {
        path: req.nextUrl?.pathname,
        error: err instanceof Error ? err.message : String(err),
      });
      return {
        errorResponse: NextResponse.json(
          {
            ok: false,
            error: 'Database connection temporarily unavailable. Please retry.',
            code: 'DB_TEMPORARILY_UNAVAILABLE',
          },
          { status: 503, headers: NO_CACHE_HEADERS }
        ),
      };
    }
    throw err;
  }

  if (!effective) {
    return {
      errorResponse: NextResponse.json(
        { ok: false, error: 'User role configuration not found.', code: 'ROLE_MISSING' },
        { status: 403, headers: NO_CACHE_HEADERS }
      ),
    };
  }

  const status: UserAccountStatus = 'active';
  const dbSessionVersion = dbUser.sessionVersion ?? 1;

  const legacyRole: 'admin' | 'operator' =
    effective.roleSlug === 'super_admin' || effective.roleSlug === 'administrator'
      ? 'admin'
      : 'operator';

  const updatedSession: UserSession = {
    userId: String(dbUser._id),
    email: dbUser.email,
    name: dbUser.name,
    role: legacyRole,
    roleId: effective.roleId,
    roleSlug: effective.roleSlug,
    roleName: effective.roleName,
    status,
    authorizationVersion: effective.authorizationVersion,
    sessionVersion: dbSessionVersion,
    mustResetPassword: Boolean(dbUser.mustResetPassword),
    authTime: session.authTime,
    sessionExpiresAt: session.sessionExpiresAt,
  };

  return {
    auth: {
      session: updatedSession,
      userId: String(dbUser._id),
      email: dbUser.email,
      name: dbUser.name,
      status,
      roleId: effective.roleId,
      roleName: effective.roleName,
      roleSlug: effective.roleSlug,
      isSuperAdmin: effective.isSuperAdmin,
      roleIsActive: effective.roleIsActive,
      authorizationVersion: effective.authorizationVersion,
      sessionVersion: dbSessionVersion,
      mustResetPassword: Boolean(dbUser.mustResetPassword),
      permissions: effective.effectivePermissions,
      permissionSet: effective.effectiveSet,
      entries: effective.entries,
    },
  };
}

/**
 * Authorizes an incoming API request against one required permission or ANY of an array of permissions.
 * Deny-by-default: returns 401/403 immediately if unauthenticated, inactive, suspended, or lacking permission.
 */
export async function requirePermission(
  req: NextRequest,
  required: string | string[]
): Promise<
  | { auth: ResolvedAuthContext }
  | { errorResponse: NextResponse }
> {
  const resolved = await resolveAuthContext(req);
  if ('errorResponse' in resolved) return resolved;

  const { auth } = resolved;
  const requiredList = Array.isArray(required) ? required : [required];
  const allowed = requiredList.some((perm) => auth.permissionSet.has(perm));

  if (!allowed) {
    return {
      errorResponse: NextResponse.json(
        {
          ok: false,
          error: `Access denied. Missing required permission (${requiredList.join(' or ')}).`,
          code: 'FORBIDDEN',
        },
        { status: 403, headers: NO_CACHE_HEADERS }
      ),
    };
  }

  return { auth };
}

export async function bumpRoleUsersAuthorizationVersion(roleId: string): Promise<void> {
  if (!Types.ObjectId.isValid(roleId)) return;
  await UserModel.updateMany(
    { roleId: new Types.ObjectId(roleId) },
    { $inc: { authorizationVersion: 1 } }
  );
  invalidateAllPermissionCaches();
}

export async function countActiveSuperAdmins(): Promise<number> {
  const superAdminRole: IRole | null = await RoleModel.findOne({ slug: 'super_admin' })
    .select('_id')
    .lean();
  if (!superAdminRole) return 0;
  return UserModel.countDocuments({
    roleId: superAdminRole._id,
    status: 'active',
    isActive: true,
  });
}
