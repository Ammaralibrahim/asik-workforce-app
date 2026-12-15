import { NextRequest } from 'next/server';
import crypto from 'node:crypto';
import { Types } from 'mongoose';
import { connectToDatabase } from '@/lib/db/mongoose';
import { RoleModel } from '@/lib/db/models/Role';
import { UserModel, type UserAccountStatus } from '@/lib/db/models/User';
import { hashPasswordArgon2id } from '@/lib/auth/password';
import {
  countActiveSuperAdmins,
  invalidateUserPermissionCache,
  requirePermission,
} from '@/lib/rbac/engine';
import { validateUserGovernancePolicy } from '@/lib/rbac/policy';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';
import { rbacResetPasswordSchema } from '@/lib/validation/schemas';
import { recordActivityLog } from '@/lib/audit';
import { apiError, apiSuccess, handleRouteError } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

function generateTemporaryPassword(): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%^&*-_';
  const all = upper + lower + digits + symbols;

  const chars = [
    upper[crypto.randomInt(upper.length)],
    lower[crypto.randomInt(lower.length)],
    digits[crypto.randomInt(digits.length)],
    symbols[crypto.randomInt(symbols.length)],
  ];
  for (let i = 0; i < 10; i++) {
    chars.push(all[crypto.randomInt(all.length)]);
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join('');
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const resolved = await requirePermission(req, 'users.accounts.update');
    if ('errorResponse' in resolved) return resolved.errorResponse;
    const { auth } = resolved;

    const ip = getClientIp(req);
    const limit = checkRateLimit(`rbac:reset-pw:${auth.userId}:${ip}`, 15, 60_000);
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
      activeSuperAdminCount,
    });
    if (!policy.ok) {
      return apiError(policy.error, policy.status, policy.code);
    }

    const rawBody = await req.json().catch(() => ({}));
    const parsed = rbacResetPasswordSchema.parse(rawBody);
    const temporaryPassword =
      parsed.temporaryPassword?.trim() || generateTemporaryPassword();

    targetUser.passwordHash = hashPasswordArgon2id(temporaryPassword);
    targetUser.mustResetPassword = parsed.mustResetPassword ?? true;
    targetUser.sessionVersion = (targetUser.sessionVersion ?? 1) + 1;
    targetUser.authorizationVersion = (targetUser.authorizationVersion ?? 1) + 1;
    targetUser.updatedBy = new Types.ObjectId(auth.userId);
    await targetUser.save();

    invalidateUserPermissionCache(String(targetUser._id));

    await recordActivityLog({
      session: auth.session,
      actionType: 'USER_PASSWORD_RESET',
      entityType: 'User',
      entityId: String(targetUser._id),
      module: 'users',
      roleName: auth.roleName,
      reason: parsed.reason,
      req,
      newValues: {
        targetUserEmail: targetUser.email,
        targetUserName: targetUser.name,
        mustResetPassword: targetUser.mustResetPassword,
        sessionsRevoked: true,
      },
    });

    return apiSuccess({
      userId: String(targetUser._id),
      temporaryPassword,
      mustResetPassword: targetUser.mustResetPassword,
    });
  } catch (err) {
    return handleRouteError(err, 'POST /api/rbac/users/[id]/reset-password');
  }
}
