import { NextRequest } from 'next/server';
import { Types } from 'mongoose';
import { connectToDatabase } from '@/lib/db/mongoose';
import { RoleModel } from '@/lib/db/models/Role';
import { UserModel } from '@/lib/db/models/User';
import { isValidPermissionKey } from '@/lib/rbac/catalog';
import {
  bumpRoleUsersAuthorizationVersion,
  requirePermission,
} from '@/lib/rbac/engine';
import {
  diffPermissions,
  validateRoleDeletePolicy,
  validateRoleUpdatePolicy,
} from '@/lib/rbac/policy';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';
import { rbacUpdateRoleSchema } from '@/lib/validation/schemas';
import { recordActivityLog } from '@/lib/audit';
import { apiError, apiSuccess, handleRouteError } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const resolved = await requirePermission(req, 'roles.definitions.view');
    if ('errorResponse' in resolved) return resolved.errorResponse;

    const { id } = await context.params;
    if (!Types.ObjectId.isValid(id)) {
      return apiError('Invalid role identifier.', 400, 'INVALID_ID');
    }

    await connectToDatabase();
    const role = await RoleModel.findById(id)
      .populate('createdBy', 'name')
      .populate('updatedBy', 'name')
      .lean();
    if (!role) return apiError('Role not found.', 404);

    const assignedUsers = await UserModel.find({ roleId: role._id })
      .select('_id name email status isActive lastLoginAt')
      .sort({ name: 1 })
      .lean();

    const createdByObj = role.createdBy as unknown as { name?: string } | null;
    const updatedByObj = role.updatedBy as unknown as { name?: string } | null;

    return apiSuccess({
      role: {
        _id: String(role._id),
        name: role.name,
        slug: role.slug,
        description: role.description || '',
        permissions: role.permissions || [],
        enabledPermissionsCount: (role.permissions || []).length,
        assignedUsersCount: assignedUsers.length,
        isSystemRole: Boolean(role.isSystemRole),
        isProtected: Boolean(role.isProtected),
        isActive: Boolean(role.isActive),
        createdByName: createdByObj?.name || 'System',
        updatedByName: updatedByObj?.name || 'System',
        createdAt: role.createdAt ? new Date(role.createdAt).toISOString() : '',
        updatedAt: role.updatedAt ? new Date(role.updatedAt).toISOString() : '',
      },
      assignedUsers: assignedUsers.map((u) => ({
        _id: String(u._id),
        name: u.name,
        email: u.email,
        status: u.status ?? (u.isActive === false ? 'inactive' : 'active'),
        lastLoginAt: u.lastLoginAt ? new Date(u.lastLoginAt).toISOString() : null,
      })),
    });
  } catch (err) {
    return handleRouteError(err, 'GET /api/rbac/roles/[id]');
  }
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const resolved = await requirePermission(req, 'roles.definitions.update');
    if ('errorResponse' in resolved) return resolved.errorResponse;
    const { auth } = resolved;

    const ip = getClientIp(req);
    const limit = checkRateLimit(`rbac:roles:update:${auth.userId}:${ip}`, 40, 60_000);
    if (!limit.allowed) {
      return apiError(
        `Rate limit exceeded. Retry in ${limit.retryAfterSeconds}s.`,
        429,
        'RATE_LIMITED'
      );
    }

    const { id } = await context.params;
    if (!Types.ObjectId.isValid(id)) {
      return apiError('Invalid role identifier.', 400, 'INVALID_ID');
    }

    await connectToDatabase();
    const role = await RoleModel.findById(id);
    if (!role) return apiError('Role not found.', 404);

    const body = await req.json();
    const parsed = rbacUpdateRoleSchema.parse(body);

    let nextPermissions: string[] | undefined;
    if (parsed.permissions !== undefined) {
      const invalidKeys = parsed.permissions.filter((p) => !isValidPermissionKey(p));
      if (invalidKeys.length > 0) {
        return apiError(
          `Invalid permission key(s): ${invalidKeys.slice(0, 5).join(', ')}`,
          400,
          'INVALID_PERMISSION_KEYS'
        );
      }
      nextPermissions = Array.from(new Set(parsed.permissions));
    }

    const policy = validateRoleUpdatePolicy({
      roleSlug: role.slug,
      isSystemRole: role.isSystemRole,
      isProtected: role.isProtected,
      nextName: parsed.name,
      currentName: role.name,
      nextIsActive: parsed.isActive,
      nextPermissions,
    });
    if (!policy.ok) {
      return apiError(policy.error, policy.status, policy.code);
    }

    if (parsed.name !== undefined) {
      const nextLower = parsed.name.trim().toLowerCase();
      if (nextLower !== role.nameLower) {
        const conflict = await RoleModel.findOne({
          nameLower: nextLower,
          _id: { $ne: role._id },
        }).lean();
        if (conflict) {
          return apiError(
            `Another role named "${conflict.name}" already exists.`,
            409,
            'DUPLICATE_ROLE_NAME'
          );
        }
      }
    }

    const prevSnapshot = {
      name: role.name,
      description: role.description,
      isActive: role.isActive,
      permissions: [...role.permissions],
    };

    if (parsed.name !== undefined) {
      role.name = parsed.name.trim();
      role.nameLower = role.name.toLowerCase();
    }
    if (parsed.description !== undefined) {
      role.description = parsed.description.trim();
    }
    if (parsed.isActive !== undefined) {
      role.isActive = parsed.isActive;
    }
    if (nextPermissions !== undefined) {
      role.permissions = nextPermissions;
    }
    role.updatedBy = new Types.ObjectId(auth.userId);

    await role.save();
    await bumpRoleUsersAuthorizationVersion(String(role._id));

    const diff = diffPermissions(prevSnapshot.permissions, role.permissions);
    const permissionsChanged = diff.added.length > 0 || diff.removed.length > 0;

    await recordActivityLog({
      session: auth.session,
      actionType: permissionsChanged ? 'ROLE_PERMISSIONS_UPDATED' : 'ROLE_UPDATED',
      entityType: 'Role',
      entityId: String(role._id),
      module: 'roles',
      roleName: auth.roleName,
      reason: parsed.reason,
      req,
      previousValues: {
        name: prevSnapshot.name,
        description: prevSnapshot.description,
        isActive: prevSnapshot.isActive,
        permissionCount: prevSnapshot.permissions.length,
      },
      newValues: {
        name: role.name,
        description: role.description,
        isActive: role.isActive,
        permissionCount: role.permissions.length,
        addedPermissions: diff.added,
        removedPermissions: diff.removed,
        dangerousChanges: diff.dangerousChanges,
      },
    });

    const assignedUsersCount = await UserModel.countDocuments({ roleId: role._id });

    return apiSuccess({
      role: {
        _id: String(role._id),
        name: role.name,
        slug: role.slug,
        description: role.description,
        permissions: role.permissions,
        enabledPermissionsCount: role.permissions.length,
        assignedUsersCount,
        isSystemRole: role.isSystemRole,
        isProtected: role.isProtected,
        isActive: role.isActive,
        updatedByName: auth.name,
        createdAt: role.createdAt.toISOString(),
        updatedAt: role.updatedAt.toISOString(),
      },
      diff,
    });
  } catch (err) {
    return handleRouteError(err, 'PATCH /api/rbac/roles/[id]');
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const resolved = await requirePermission(req, 'roles.definitions.delete');
    if ('errorResponse' in resolved) return resolved.errorResponse;
    const { auth } = resolved;

    const { id } = await context.params;
    if (!Types.ObjectId.isValid(id)) {
      return apiError('Invalid role identifier.', 400, 'INVALID_ID');
    }

    await connectToDatabase();
    const role = await RoleModel.findById(id);
    if (!role) return apiError('Role not found.', 404);

    const assignedUsersCount = await UserModel.countDocuments({ roleId: role._id });
    const policy = validateRoleDeletePolicy({
      roleSlug: role.slug,
      isSystemRole: role.isSystemRole,
      isProtected: role.isProtected,
      assignedUsersCount,
    });
    if (!policy.ok) {
      return apiError(policy.error, policy.status, policy.code);
    }

    await RoleModel.deleteOne({ _id: role._id });

    await recordActivityLog({
      session: auth.session,
      actionType: 'ROLE_DELETED',
      entityType: 'Role',
      entityId: String(role._id),
      module: 'roles',
      roleName: auth.roleName,
      req,
      previousValues: {
        name: role.name,
        slug: role.slug,
        description: role.description,
        permissions: role.permissions,
      },
    });

    return apiSuccess({ deleted: true });
  } catch (err) {
    return handleRouteError(err, 'DELETE /api/rbac/roles/[id]');
  }
}
