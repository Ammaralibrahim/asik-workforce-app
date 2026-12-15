import { NextRequest } from 'next/server';
import { Types } from 'mongoose';
import { connectToDatabase } from '@/lib/db/mongoose';
import { RoleModel } from '@/lib/db/models/Role';
import { UserModel, type UserAccountStatus } from '@/lib/db/models/User';
import { UserPermissionOverrideModel } from '@/lib/db/models/UserPermissionOverride';
import { hashPasswordArgon2id } from '@/lib/auth/password';
import { ensureRbacInitialized } from '@/lib/rbac/bootstrap';
import { requirePermission } from '@/lib/rbac/engine';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';
import { rbacCreateUserSchema } from '@/lib/validation/schemas';
import { recordActivityLog } from '@/lib/audit';
import { apiError, apiSuccess, handleRouteError } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const resolved = await requirePermission(req, 'users.accounts.view');
    if ('errorResponse' in resolved) return resolved.errorResponse;

    await connectToDatabase();
    await ensureRbacInitialized();

    const { searchParams } = new URL(req.url);
    const search = searchParams.get('search')?.trim().toLowerCase() || '';
    const roleId = searchParams.get('roleId')?.trim() || '';
    const statusFilter = searchParams.get('status')?.trim() || '';
    const sortBy = searchParams.get('sortBy')?.trim() || 'createdAt';
    const sortDir = searchParams.get('sortDir') === 'asc' ? 1 : -1;
    const page = Math.max(1, Number(searchParams.get('page') || '1'));
    const limit = Math.min(100, Math.max(1, Number(searchParams.get('limit') || '20')));

    const [users, roles, overrideCounts] = await Promise.all([
      UserModel.find()
        .select('_id name email role roleId status isActive mustResetPassword lastLoginAt createdAt updatedAt')
        .lean(),
      RoleModel.find().select('_id name slug isActive').lean(),
      UserPermissionOverrideModel.aggregate([
        {
          $group: {
            _id: '$userId',
            allowCount: { $sum: { $cond: [{ $eq: ['$effect', 'ALLOW'] }, 1, 0] } },
            denyCount: { $sum: { $cond: [{ $eq: ['$effect', 'DENY'] }, 1, 0] } },
          },
        },
      ]),
    ]);

    const roleMap = new Map(roles.map((r) => [String(r._id), r]));
    const overrideMap = new Map(
      overrideCounts.map((o) => [
        String(o._id),
        { allowCount: Number(o.allowCount || 0), denyCount: Number(o.denyCount || 0) },
      ])
    );

    const mapped = users.map((u) => {
      const r = u.roleId ? roleMap.get(String(u.roleId)) : undefined;
      const status: UserAccountStatus =
        u.status ?? (u.isActive === false ? 'inactive' : 'active');
      const ov = overrideMap.get(String(u._id)) ?? { allowCount: 0, denyCount: 0 };

      return {
        _id: String(u._id),
        name: u.name,
        email: u.email,
        roleId: r ? String(r._id) : String(u.roleId || ''),
        roleName: r?.name || (u.role === 'admin' ? 'Super Admin' : 'Manager'),
        roleSlug: r?.slug || (u.role === 'admin' ? 'super_admin' : 'manager'),
        roleIsActive: r ? Boolean(r.isActive) : true,
        status,
        isActive: status === 'active',
        mustResetPassword: Boolean(u.mustResetPassword),
        overrideCounts: ov,
        lastLoginAt: u.lastLoginAt ? new Date(u.lastLoginAt).toISOString() : null,
        createdAt: u.createdAt ? new Date(u.createdAt).toISOString() : '',
        updatedAt: u.updatedAt ? new Date(u.updatedAt).toISOString() : '',
      };
    });

    const filtered = mapped.filter((u) => {
      if (roleId && roleId !== 'all' && u.roleId !== roleId) return false;
      if (statusFilter && statusFilter !== 'all' && u.status !== statusFilter) return false;
      if (search) {
        const match =
          u.name.toLowerCase().includes(search) ||
          u.email.toLowerCase().includes(search) ||
          u.roleName.toLowerCase().includes(search);
        if (!match) return false;
      }
      return true;
    });

    filtered.sort((a, b) => {
      let cmp = 0;
      if (sortBy === 'name') cmp = a.name.localeCompare(b.name);
      else if (sortBy === 'email') cmp = a.email.localeCompare(b.email);
      else if (sortBy === 'roleName') cmp = a.roleName.localeCompare(b.roleName);
      else if (sortBy === 'status') cmp = a.status.localeCompare(b.status);
      else if (sortBy === 'lastLoginAt') {
        const ta = a.lastLoginAt ? new Date(a.lastLoginAt).getTime() : 0;
        const tb = b.lastLoginAt ? new Date(b.lastLoginAt).getTime() : 0;
        cmp = ta - tb;
      } else {
        const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
        const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
        cmp = ta - tb;
      }
      return cmp * sortDir;
    });

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.min(page, totalPages);
    const paged = filtered.slice((safePage - 1) * limit, safePage * limit);

    return apiSuccess({
      users: paged,
      summary: {
        totalUsers: mapped.length,
        activeUsers: mapped.filter((u) => u.status === 'active').length,
        inactiveUsers: mapped.filter((u) => u.status === 'inactive').length,
        suspendedUsers: mapped.filter((u) => u.status === 'suspended').length,
        withOverrides: mapped.filter(
          (u) => u.overrideCounts.allowCount > 0 || u.overrideCounts.denyCount > 0
        ).length,
      },
      pagination: {
        page: safePage,
        limit,
        total,
        totalPages,
      },
    });
  } catch (err) {
    return handleRouteError(err, 'GET /api/rbac/users');
  }
}

export async function POST(req: NextRequest) {
  try {
    const resolved = await requirePermission(req, 'users.accounts.create');
    if ('errorResponse' in resolved) return resolved.errorResponse;
    const { auth } = resolved;

    const ip = getClientIp(req);
    const limit = checkRateLimit(`rbac:users:create:${auth.userId}:${ip}`, 30, 60_000);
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
    const parsed = rbacCreateUserSchema.parse(body);

    if (!Types.ObjectId.isValid(parsed.roleId)) {
      return apiError('Invalid assigned role identifier.', 400, 'INVALID_ROLE_ID');
    }

    const targetRole = await RoleModel.findById(parsed.roleId).lean();
    if (!targetRole) {
      return apiError('Assigned role does not exist.', 404, 'ROLE_NOT_FOUND');
    }

    if (targetRole.slug === 'super_admin' && !auth.isSuperAdmin) {
      return apiError(
        'Privilege escalation blocked: only a Super Admin can create Super Admin accounts.',
        403,
        'PRIVILEGE_ESCALATION_BLOCKED'
      );
    }

    const normalizedEmail = parsed.email.toLowerCase();
    const existingEmail = await UserModel.findOne({ email: normalizedEmail }).lean();
    if (existingEmail) {
      return apiError(
        `An account with email "${normalizedEmail}" already exists.`,
        409,
        'DUPLICATE_EMAIL'
      );
    }

    const legacyRole: 'admin' | 'operator' =
      targetRole.slug === 'super_admin' || targetRole.slug === 'administrator'
        ? 'admin'
        : 'operator';

    const created = await UserModel.create({
      name: parsed.name.trim(),
      email: normalizedEmail,
      role: legacyRole,
      roleId: targetRole._id,
      status: parsed.status,
      isActive: parsed.status === 'active',
      passwordHash: hashPasswordArgon2id(parsed.password),
      authorizationVersion: 1,
      sessionVersion: 1,
      mustResetPassword: parsed.mustResetPassword ?? true,
      createdBy: new Types.ObjectId(auth.userId),
      updatedBy: new Types.ObjectId(auth.userId),
    });

    await recordActivityLog({
      session: auth.session,
      actionType: 'USER_CREATED',
      entityType: 'User',
      entityId: String(created._id),
      module: 'users',
      roleName: targetRole.name,
      reason: parsed.reason,
      req,
      newValues: {
        name: created.name,
        email: created.email,
        roleId: String(targetRole._id),
        roleName: targetRole.name,
        status: created.status,
        mustResetPassword: created.mustResetPassword,
      },
    });

    return apiSuccess(
      {
        user: {
          _id: String(created._id),
          name: created.name,
          email: created.email,
          roleId: String(targetRole._id),
          roleName: targetRole.name,
          roleSlug: targetRole.slug,
          roleIsActive: Boolean(targetRole.isActive),
          status: created.status,
          isActive: created.isActive,
          mustResetPassword: created.mustResetPassword,
          overrideCounts: { allowCount: 0, denyCount: 0 },
          lastLoginAt: null,
          createdAt: created.createdAt.toISOString(),
          updatedAt: created.updatedAt.toISOString(),
        },
      },
      201
    );
  } catch (err) {
    return handleRouteError(err, 'POST /api/rbac/users');
  }
}
