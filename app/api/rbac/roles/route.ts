import { NextRequest } from 'next/server';
import crypto from 'node:crypto';
import { Types } from 'mongoose';
import { connectToDatabase } from '@/lib/db/mongoose';
import { RoleModel } from '@/lib/db/models/Role';
import { UserModel } from '@/lib/db/models/User';
import { isValidPermissionKey } from '@/lib/rbac/catalog';
import { ensureRbacInitialized } from '@/lib/rbac/bootstrap';
import { requirePermission } from '@/lib/rbac/engine';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';
import { rbacCreateRoleSchema } from '@/lib/validation/schemas';
import { recordActivityLog } from '@/lib/audit';
import { apiError, apiSuccess, handleRouteError } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

function slugifyRoleName(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const suffix = crypto.randomBytes(2).toString('hex');
  return `custom_${base || 'role'}_${suffix}`;
}

const SYSTEM_ORDER: Record<string, number> = {
  super_admin: 1,
  administrator: 2,
  manager: 3,
  supervisor: 4,
  data_entry: 5,
  viewer: 6,
};

export async function GET(req: NextRequest) {
  try {
    const resolved = await requirePermission(req, [
      'roles.definitions.view',
      'users.accounts.view',
      'users.accounts.create',
      'users.accounts.change_role',
    ]);
    if ('errorResponse' in resolved) return resolved.errorResponse;

    await connectToDatabase();
    await ensureRbacInitialized();

    const [roles, userCounts] = await Promise.all([
      RoleModel.find()
        .populate('createdBy', 'name')
        .populate('updatedBy', 'name')
        .lean(),
      UserModel.aggregate([
        { $group: { _id: '$roleId', count: { $sum: 1 } } },
      ]),
    ]);

    const countMap = new Map<string, number>(
      userCounts
        .filter((c) => c._id)
        .map((c) => [String(c._id), Number(c.count || 0)])
    );

    const formatted = roles
      .map((role) => {
        const createdByObj = role.createdBy as unknown as { name?: string } | null;
        const updatedByObj = role.updatedBy as unknown as { name?: string } | null;
        const validPerms = (role.permissions || []).filter((p) => isValidPermissionKey(p));
        return {
          _id: String(role._id),
          name: role.name,
          slug: role.slug,
          description: role.description || '',
          permissions: validPerms,
          enabledPermissionsCount: validPerms.length,
          assignedUsersCount: countMap.get(String(role._id)) ?? 0,
          isSystemRole: Boolean(role.isSystemRole),
          isProtected: Boolean(role.isProtected),
          isActive: Boolean(role.isActive),
          createdByName: createdByObj?.name || 'System',
          updatedByName: updatedByObj?.name || 'System',
          createdAt: role.createdAt ? new Date(role.createdAt).toISOString() : '',
          updatedAt: role.updatedAt ? new Date(role.updatedAt).toISOString() : '',
        };
      })
      .sort((a, b) => {
        const oa = SYSTEM_ORDER[a.slug] ?? 100;
        const ob = SYSTEM_ORDER[b.slug] ?? 100;
        if (oa !== ob) return oa - ob;
        return a.name.localeCompare(b.name);
      });

    return apiSuccess({ roles: formatted });
  } catch (err) {
    return handleRouteError(err, 'GET /api/rbac/roles');
  }
}

export async function POST(req: NextRequest) {
  try {
    const resolved = await requirePermission(req, 'roles.definitions.create');
    if ('errorResponse' in resolved) return resolved.errorResponse;
    const { auth } = resolved;

    const ip = getClientIp(req);
    const limit = checkRateLimit(`rbac:roles:create:${auth.userId}:${ip}`, 30, 60_000);
    if (!limit.allowed) {
      return apiError(
        `Rate limit exceeded. Retry in ${limit.retryAfterSeconds}s.`,
        429,
        'RATE_LIMITED'
      );
    }

    await connectToDatabase();
    await ensureRbacInitialized();

    const body = await req.json();
    const parsed = rbacCreateRoleSchema.parse(body);

    const nameLower = parsed.name.trim().toLowerCase();
    const existingName = await RoleModel.findOne({ nameLower }).lean();
    if (existingName) {
      return apiError(
        `A role named "${existingName.name}" already exists.`,
        409,
        'DUPLICATE_ROLE_NAME'
      );
    }

    let sourcePermissions: string[] = parsed.permissions;
    let duplicatedFromName: string | undefined;

    if (parsed.duplicateFromRoleId) {
      if (!Types.ObjectId.isValid(parsed.duplicateFromRoleId)) {
        return apiError('Invalid source role identifier for duplication.', 400);
      }
      const sourceRole = await RoleModel.findById(parsed.duplicateFromRoleId).lean();
      if (!sourceRole) {
        return apiError('Source role to duplicate was not found.', 404);
      }
      duplicatedFromName = sourceRole.name;
      if (parsed.permissions.length === 0) {
        sourcePermissions = sourceRole.permissions || [];
      }
    }

    const invalidKeys = sourcePermissions.filter((p) => !isValidPermissionKey(p));
    if (invalidKeys.length > 0) {
      return apiError(
        `Invalid permission key(s): ${invalidKeys.slice(0, 5).join(', ')}`,
        400,
        'INVALID_PERMISSION_KEYS'
      );
    }

    const cleanPermissions = Array.from(new Set(sourcePermissions));
    const slug = slugifyRoleName(parsed.name);

    const created = await RoleModel.create({
      name: parsed.name.trim(),
      nameLower,
      slug,
      description: parsed.description?.trim() || '',
      permissions: cleanPermissions,
      isSystemRole: false,
      isProtected: false,
      isActive: parsed.isActive ?? true,
      createdBy: new Types.ObjectId(auth.userId),
      updatedBy: new Types.ObjectId(auth.userId),
    });

    await recordActivityLog({
      session: auth.session,
      actionType: duplicatedFromName ? 'ROLE_DUPLICATED' : 'ROLE_CREATED',
      entityType: 'Role',
      entityId: String(created._id),
      module: 'roles',
      roleName: auth.roleName,
      reason: parsed.reason,
      req,
      newValues: {
        name: created.name,
        slug: created.slug,
        isActive: created.isActive,
        permissionCount: cleanPermissions.length,
        permissions: cleanPermissions,
        duplicatedFrom: duplicatedFromName,
      },
    });

    return apiSuccess(
      {
        role: {
          _id: String(created._id),
          name: created.name,
          slug: created.slug,
          description: created.description,
          permissions: cleanPermissions,
          enabledPermissionsCount: cleanPermissions.length,
          assignedUsersCount: 0,
          isSystemRole: false,
          isProtected: false,
          isActive: created.isActive,
          createdByName: auth.name,
          updatedByName: auth.name,
          createdAt: created.createdAt.toISOString(),
          updatedAt: created.updatedAt.toISOString(),
        },
      },
      201
    );
  } catch (err) {
    return handleRouteError(err, 'POST /api/rbac/roles');
  }
}
