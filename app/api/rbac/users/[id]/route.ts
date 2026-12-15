import { NextRequest } from 'next/server';
import { Types } from 'mongoose';
import { connectToDatabase } from '@/lib/db/mongoose';
import { RoleModel } from '@/lib/db/models/Role';
import { UserModel, type UserAccountStatus } from '@/lib/db/models/User';
import { UserPermissionOverrideModel } from '@/lib/db/models/UserPermissionOverride';
import {
  countActiveSuperAdmins,
  getEffectivePermissions,
  invalidateUserPermissionCache,
  requirePermission,
  resolveAuthContext,
} from '@/lib/rbac/engine';
import { validateUserGovernancePolicy } from '@/lib/rbac/policy';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';
import { rbacUpdateUserSchema } from '@/lib/validation/schemas';
import { recordActivityLog } from '@/lib/audit';
import { apiError, apiSuccess, handleRouteError } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const resolved = await requirePermission(req, 'users.accounts.view');
    if ('errorResponse' in resolved) return resolved.errorResponse;

    const { id } = await context.params;
    if (!Types.ObjectId.isValid(id)) {
      return apiError('Invalid user identifier.', 400, 'INVALID_ID');
    }

    await connectToDatabase();
    const [userDoc, effective, overrides] = await Promise.all([
      UserModel.findById(id)
        .select('_id name email role roleId status isActive mustResetPassword lastLoginAt createdAt updatedAt')
        .lean(),
      getEffectivePermissions(id),
      UserPermissionOverrideModel.find({ userId: id })
        .populate('grantedBy', 'name')
        .sort({ updatedAt: -1 })
        .lean(),
    ]);

    if (!userDoc || !effective) {
      return apiError('User not found.', 404);
    }

    const status: UserAccountStatus =
      userDoc.status ?? (userDoc.isActive === false ? 'inactive' : 'active');

    return apiSuccess({
      user: {
        _id: String(userDoc._id),
        name: userDoc.name,
        email: userDoc.email,
        roleId: effective.roleId,
        roleName: effective.roleName,
        roleSlug: effective.roleSlug,
        roleIsActive: effective.roleIsActive,
        status,
        isActive: status === 'active',
        mustResetPassword: Boolean(userDoc.mustResetPassword),
        authorizationVersion: effective.authorizationVersion,
        lastLoginAt: userDoc.lastLoginAt
          ? new Date(userDoc.lastLoginAt).toISOString()
          : null,
        createdAt: userDoc.createdAt
          ? new Date(userDoc.createdAt).toISOString()
          : '',
        updatedAt: userDoc.updatedAt
          ? new Date(userDoc.updatedAt).toISOString()
          : '',
      },
      effectivePermissions: effective.effectivePermissions,
      inheritedPermissions: effective.inheritedPermissions,
      entries: effective.entries,
      overrides: overrides.map((o) => {
        const gb = o.grantedBy as unknown as { name?: string } | null;
        return {
          _id: String(o._id),
          userId: String(o.userId),
          permission: o.permission,
          effect: o.effect,
          reason: o.reason || '',
          grantedByName: gb?.name || 'System',
          updatedAt: o.updatedAt ? new Date(o.updatedAt).toISOString() : '',
        };
      }),
    });
  } catch (err) {
    return handleRouteError(err, 'GET /api/rbac/users/[id]');
  }
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const resolved = await resolveAuthContext(req);
    if ('errorResponse' in resolved) return resolved.errorResponse;
    const { auth } = resolved;

    const ip = getClientIp(req);
    const limit = checkRateLimit(`rbac:users:update:${auth.userId}:${ip}`, 40, 60_000);
    if (!limit.allowed) {
      return apiError(
        `Rate limit exceeded. Retry in ${limit.retryAfterSeconds}s.`,
        429,
        'RATE_LIMITED'
      );
    }

    const { id } = await context.params;
    if (!Types.ObjectId.isValid(id)) {
      return apiError('Invalid user identifier.', 400, 'INVALID_ID');
    }

    await connectToDatabase();
    const targetUser = await UserModel.findById(id);
    if (!targetUser) return apiError('User not found.', 404);

    const body = await req.json();
    const parsed = rbacUpdateUserSchema.parse(body);

    const currentRole = targetUser.roleId
      ? await RoleModel.findById(targetUser.roleId).lean()
      : null;
    const targetIsSuperAdmin = currentRole?.slug === 'super_admin';
    const currentStatus: UserAccountStatus =
      targetUser.status ?? (targetUser.isActive === false ? 'inactive' : 'active');

    const profileChanged =
      parsed.name !== undefined ||
      parsed.email !== undefined ||
      parsed.mustResetPassword !== undefined;
    const roleChanged =
      parsed.roleId !== undefined &&
      parsed.roleId !== String(targetUser.roleId || '');
    const statusChanged =
      parsed.status !== undefined && parsed.status !== currentStatus;

    if (profileChanged && !auth.permissionSet.has('users.accounts.update')) {
      return apiError(
        'Access denied. Editing user details requires users.accounts.update permission.',
        403,
        'FORBIDDEN'
      );
    }
    if (roleChanged && !auth.permissionSet.has('users.accounts.change_role')) {
      return apiError(
        'Access denied. Changing user roles requires users.accounts.change_role permission.',
        403,
        'FORBIDDEN'
      );
    }
    if (statusChanged && !auth.permissionSet.has('users.accounts.change_status')) {
      return apiError(
        'Access denied. Changing account status requires users.accounts.change_status permission.',
        403,
        'FORBIDDEN'
      );
    }
    if (!profileChanged && !roleChanged && !statusChanged) {
      if (
        !auth.permissionSet.has('users.accounts.update') &&
        !auth.permissionSet.has('users.accounts.change_role') &&
        !auth.permissionSet.has('users.accounts.change_status')
      ) {
        return apiError('Access denied.', 403, 'FORBIDDEN');
      }
    }

    let nextRole = currentRole;
    if (roleChanged && parsed.roleId) {
      if (!Types.ObjectId.isValid(parsed.roleId)) {
        return apiError('Invalid target role identifier.', 400, 'INVALID_ROLE_ID');
      }
      nextRole = await RoleModel.findById(parsed.roleId).lean();
      if (!nextRole) {
        return apiError('Target role not found.', 404, 'ROLE_NOT_FOUND');
      }
    }

    const activeSuperAdminCount = await countActiveSuperAdmins();
    const policy = validateUserGovernancePolicy({
      actorUserId: auth.userId,
      actorIsSuperAdmin: auth.isSuperAdmin,
      targetUserId: String(targetUser._id),
      targetIsSuperAdmin,
      targetCurrentStatus: currentStatus,
      nextStatus: statusChanged ? parsed.status : undefined,
      nextRoleSlug: roleChanged && nextRole ? nextRole.slug : undefined,
      activeSuperAdminCount,
    });
    if (!policy.ok) {
      return apiError(policy.error, policy.status, policy.code);
    }

    if (parsed.email !== undefined) {
      const nextEmail = parsed.email.trim().toLowerCase();
      if (nextEmail !== targetUser.email) {
        const duplicate = await UserModel.findOne({
          email: nextEmail,
          _id: { $ne: targetUser._id },
        }).lean();
        if (duplicate) {
          return apiError(
            `Email "${nextEmail}" is already in use by another account.`,
            409,
            'DUPLICATE_EMAIL'
          );
        }
      }
    }

    const prevSnapshot = {
      name: targetUser.name,
      email: targetUser.email,
      roleId: targetUser.roleId ? String(targetUser.roleId) : null,
      roleName: currentRole?.name || null,
      status: currentStatus,
      mustResetPassword: Boolean(targetUser.mustResetPassword),
    };

    if (parsed.name !== undefined) targetUser.name = parsed.name.trim();
    if (parsed.email !== undefined) targetUser.email = parsed.email.trim().toLowerCase();
    if (parsed.mustResetPassword !== undefined) {
      targetUser.mustResetPassword = parsed.mustResetPassword;
    }

    if (roleChanged && nextRole) {
      targetUser.roleId = nextRole._id;
      targetUser.role =
        nextRole.slug === 'super_admin' || nextRole.slug === 'administrator'
          ? 'admin'
          : 'operator';
      targetUser.authorizationVersion = (targetUser.authorizationVersion ?? 1) + 1;
    }

    if (statusChanged && parsed.status) {
      targetUser.status = parsed.status;
      targetUser.isActive = parsed.status === 'active';
      targetUser.authorizationVersion = (targetUser.authorizationVersion ?? 1) + 1;
      if (parsed.status !== 'active') {
        targetUser.sessionVersion = (targetUser.sessionVersion ?? 1) + 1;
      }
    }

    targetUser.updatedBy = new Types.ObjectId(auth.userId);
    await targetUser.save();
    invalidateUserPermissionCache(String(targetUser._id));

    let actionType = 'USER_UPDATED';
    if (roleChanged && !statusChanged) actionType = 'USER_ROLE_CHANGED';
    else if (statusChanged && !roleChanged) actionType = 'USER_STATUS_CHANGED';
    else if (roleChanged && statusChanged) actionType = 'USER_ACCESS_UPDATED';

    await recordActivityLog({
      session: auth.session,
      actionType,
      entityType: 'User',
      entityId: String(targetUser._id),
      module: 'users',
      roleName: auth.roleName,
      reason: parsed.reason,
      req,
      previousValues: prevSnapshot,
      newValues: {
        name: targetUser.name,
        email: targetUser.email,
        roleId: String(targetUser.roleId),
        roleName: nextRole?.name || currentRole?.name || null,
        status: targetUser.status,
        mustResetPassword: Boolean(targetUser.mustResetPassword),
      },
    });

    const effective = await getEffectivePermissions(String(targetUser._id));

    return apiSuccess({
      user: {
        _id: String(targetUser._id),
        name: targetUser.name,
        email: targetUser.email,
        roleId: effective?.roleId || String(targetUser.roleId),
        roleName: effective?.roleName || nextRole?.name || '',
        roleSlug: effective?.roleSlug || nextRole?.slug || '',
        roleIsActive: effective?.roleIsActive ?? true,
        status: targetUser.status,
        isActive: targetUser.isActive,
        mustResetPassword: Boolean(targetUser.mustResetPassword),
        authorizationVersion: targetUser.authorizationVersion,
      },
      effectivePermissions: effective?.effectivePermissions ?? [],
    });
  } catch (err) {
    return handleRouteError(err, 'PATCH /api/rbac/users/[id]');
  }
}
