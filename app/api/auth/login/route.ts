import { NextRequest, NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/db/mongoose';
import { UserModel, type UserAccountStatus } from '@/lib/db/models/User';
import { loginSchema } from '@/lib/validation/schemas';
import { verifyPasswordArgon2id } from '@/lib/auth/password';
import {
  SESSION_MAX_AGE_MS,
  attachSessionCookie,
  signSessionToken,
  verifyMutationOrigin,
} from '@/lib/auth/session';
import { ensureRbacInitialized } from '@/lib/rbac/bootstrap';
import { getEffectivePermissions } from '@/lib/rbac/engine';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';
import { recordActivityLog } from '@/lib/audit';
import {
  NO_CACHE_API_HEADERS,
  apiError,
  handleRouteError,
  withTimedRoute,
} from '@/lib/api-helpers';
import type { UserSession } from '@/types/domain';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  return withTimedRoute(req, 'POST /api/auth/login', async () => {
    try {
      if (!verifyMutationOrigin(req)) {
        return apiError('Cross-origin request rejected.', 403);
      }

      const ip = getClientIp(req);
      const limit = checkRateLimit(`auth:login:${ip}`, 20, 60_000);
      if (!limit.allowed) {
        return apiError(
          `Too many login attempts. Please retry in ${limit.retryAfterSeconds}s.`,
          429,
          'RATE_LIMITED'
        );
      }

      await connectToDatabase();
      await ensureRbacInitialized();

      const body = await req.json();
      const parsed = loginSchema.parse(body);

      const user = await UserModel.findOne({ email: parsed.email.toLowerCase() });
      if (!user) {
        return apiError('Invalid email or password.', 401, 'INVALID_CREDENTIALS');
      }

      const valid = verifyPasswordArgon2id(parsed.password, user.passwordHash);
      if (!valid) {
        return apiError('Invalid email or password.', 401, 'INVALID_CREDENTIALS');
      }

      const status: UserAccountStatus =
        user.status ?? (user.isActive === false ? 'inactive' : 'active');
      if (status !== 'active' || !user.isActive) {
        return apiError(
          status === 'suspended'
            ? 'This account has been suspended. Contact a Super Admin.'
            : 'This account is deactivated. Contact an administrator.',
          403,
          status === 'suspended' ? 'ACCOUNT_SUSPENDED' : 'ACCOUNT_INACTIVE'
        );
      }

      user.lastLoginAt = new Date();
      await user.save();

      const effective = await getEffectivePermissions(String(user._id));
      if (!effective) {
        return apiError('Account role configuration is missing.', 403, 'ROLE_MISSING');
      }

      const legacyRole: 'admin' | 'operator' =
        effective.roleSlug === 'super_admin' || effective.roleSlug === 'administrator'
          ? 'admin'
          : 'operator';

      const authTime = Date.now();
      const sessionPayload: UserSession = {
        userId: String(user._id),
        email: user.email,
        name: user.name,
        role: legacyRole,
        roleId: effective.roleId,
        roleSlug: effective.roleSlug,
        roleName: effective.roleName,
        status,
        authorizationVersion: user.authorizationVersion ?? 1,
        sessionVersion: user.sessionVersion ?? 1,
        mustResetPassword: Boolean(user.mustResetPassword),
        authTime,
        sessionExpiresAt: authTime + SESSION_MAX_AGE_MS,
      };

      const token = await signSessionToken(sessionPayload);

      await recordActivityLog({
        session: sessionPayload,
        actionType: 'USER_LOGIN',
        entityType: 'User',
        entityId: String(user._id),
        module: 'auth',
        roleName: effective.roleName,
        req,
      });

      const res = NextResponse.json(
        {
          ok: true,
          data: {
            user: sessionPayload,
            permissions: effective.effectivePermissions,
          },
        },
        { headers: NO_CACHE_API_HEADERS }
      );
      attachSessionCookie(res, token, req);
      return res;
    } catch (err) {
      return handleRouteError(err, 'POST /api/auth/login');
    }
  });
}
