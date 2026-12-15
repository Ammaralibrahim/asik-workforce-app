import { NextRequest } from 'next/server';
import { Types } from 'mongoose';
import { connectToDatabase } from '@/lib/db/mongoose';
import { RoleModel } from '@/lib/db/models/Role';
import { UserModel, type UserAccountStatus } from '@/lib/db/models/User';
import { UserPermissionOverrideModel } from '@/lib/db/models/UserPermissionOverride';
import { isValidPermissionKey } from '@/lib/rbac/catalog';
import {
  countActiveSuperAdmins,
  getEffectivePermissions,
  invalidateUserPermissionCache,
  requirePermission,
} from '@/lib/rbac/engine';
import { validateUserGovernancePolicy } from '@/lib/rbac/policy';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';
import { rbacBatchOverridesSchema } from '@/lib/validation/schemas';
import { recordActivityLog } from '@/lib/audit';
import { apiError, apiSuccess, handleRouteError } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

export async function PUT(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const resolved = await requirePermission(req, 'users.permissions.override');
    if ('errorResponse' in resolved) return resolved.errorResponse;
    const { auth } = resolved;

    const ip = getClientIp(req);
    const limit = checkRateLimit(`rbac:overrides:${auth.userId}:${ip}`, 40, 60_000);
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

    const targetRole = targetUser.roleId
      ? await RoleModel.findById(targetUser.roleId).lean()
      : null;
    const targetIsSuperAdmin = targetRole?.slug === 'super_admin';
    const currentStatus: UserAccountStatus =
      targetUser.status ?? (targetUser.isActive === false ? 'inactive' : 'active');

    const activeSuperAdminCount = await countActiveSuperAdmins();
    const policy = validateUserGovernancePolicy({
      actorUserId: auth.userId,
      actorIsSuperAdmin: auth.isSuperAdmin,
      targetUserId: String(targetUser._id),
      targetIsSuperAdmin,
      targetCurrentStatus: currentStatus,
      modifyingOverrides: true,
      activeSuperAdminCount,
    });
    if (!policy.ok) {
      return apiError(policy.error, policy.status, policy.code);
    }

    const body = await req.json();
    const parsed = rbacBatchOverridesSchema.parse(body);

    const invalidKeys = parsed.overrides
      .map((o) => o.permission)
      .filter((p) => !isValidPermissionKey(p));
    if (invalidKeys.length > 0) {
      return apiError(
        `Invalid permission key(s): ${invalidKeys.slice(0, 5).join(', ')}`,
        400,
        'INVALID_PERMISSION_KEYS'
      );
    }

    const existingOverrides = await UserPermissionOverrideModel.find({
      userId: targetUser._id,
    }).lean();
    const prevMap = Object.fromEntries(
      existingOverrides.map((o) => [o.permission, o.effect])
    );

    const changes: Array<{
      permission: string;
      previous: string;
      next: string;
      reason?: string;
    }> = [];

    for (const item of parsed.overrides) {
      const prevEffect = prevMap[item.permission] || 'INHERIT';
      if (item.effect === 'INHERIT') {
        await UserPermissionOverrideModel.deleteOne({
          userId: targetUser._id,
          permission: item.permission,
        });
      } else {
        await UserPermissionOverrideModel.findOneAndUpdate(
          { userId: targetUser._id, permission: item.permission },
          {
            $set: {
              effect: item.effect,
              reason: item.reason?.trim() || parsed.reason?.trim() || undefined,
              grantedBy: new Types.ObjectId(auth.userId),
            },
          },
          { upsert: true, new: true }
        );
      }

      if (prevEffect !== item.effect) {
        changes.push({
          permission: item.permission,
          previous: prevEffect,
          next: item.effect,
          reason: item.reason || parsed.reason,
        });
      }
    }

    targetUser.authorizationVersion = (targetUser.authorizationVersion ?? 1) + 1;
    targetUser.updatedBy = new Types.ObjectId(auth.userId);
    await targetUser.save();
    invalidateUserPermissionCache(String(targetUser._id));

    await recordActivityLog({
      session: auth.session,
      actionType: 'USER_PERMISSIONS_OVERRIDDEN',
      entityType: 'User',
      entityId: String(targetUser._id),
      module: 'users',
      roleName: auth.roleName,
      reason: parsed.reason,
      req,
      previousValues: { overrides: prevMap },
      newValues: {
        targetUserEmail: targetUser.email,
        targetUserName: targetUser.name,
        changesCount: changes.length,
        changes,
      },
    });

    const [effective, updatedOverrides] = await Promise.all([
      getEffectivePermissions(String(targetUser._id)),
      UserPermissionOverrideModel.find({ userId: targetUser._id })
        .populate('grantedBy', 'name')
        .lean(),
    ]);

    return apiSuccess({
      effectivePermissions: effective?.effectivePermissions ?? [],
      entries: effective?.entries ?? [],
      overrides: updatedOverrides.map((o) => {
        const gb = o.grantedBy as unknown as { name?: string } | null;
        return {
          _id: String(o._id),
          userId: String(o.userId),
          permission: o.permission,
          effect: o.effect,
          reason: o.reason || '',
          grantedByName: gb?.name || auth.name,
          updatedAt: o.updatedAt ? new Date(o.updatedAt).toISOString() : '',
        };
      }),
    });
  } catch (err) {
    return handleRouteError(err, 'PUT /api/rbac/users/[id]/overrides');
  }
}
