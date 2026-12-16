import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { connectToDatabase } from '@/lib/db/mongoose';
import { RoleModel } from '@/lib/db/models/Role';
import { UserModel } from '@/lib/db/models/User';
import {
  attachSessionCookie,
  resolveSessionExpirationBounds,
  signSessionToken,
} from '@/lib/auth/session';
import { hashPasswordArgon2id, verifyPasswordArgon2id } from '@/lib/auth/password';
import { resolveAuthContext } from '@/lib/rbac/engine';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';
import { recordActivityLog } from '@/lib/audit';
import {
  NO_CACHE_API_HEADERS,
  apiError,
  apiSuccess,
  handleRouteError,
  withTimedRoute,
} from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

const changePasswordSchema = z.object({
  action: z.literal('change_password'),
  currentPassword: z.string().min(1),
  newPassword: z.string().min(10, 'New password must be at least 10 characters').max(128),
});

const createUserSchema = z.object({
  action: z.literal('create_user'),
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(120),
  password: z.string().min(10).max(128),
  role: z.enum(['admin', 'operator']).default('operator'),
});

export async function GET(req: NextRequest) {
  return withTimedRoute(req, 'GET /api/auth/account', async () => {
    try {
      const resolved = await resolveAuthContext(req);
      if ('errorResponse' in resolved) return resolved.errorResponse;
      const { auth } = resolved;

      await connectToDatabase();
      const canViewAll = auth.permissionSet.has('users.accounts.view');
      const users = canViewAll
        ? await UserModel.find()
            .select('_id name email role roleId status isActive lastLoginAt createdAt')
            .sort({ createdAt: 1 })
            .lean()
        : await UserModel.find({ _id: auth.userId })
            .select('_id name email role roleId status isActive lastLoginAt createdAt')
            .lean();

      return apiSuccess({ users });
    } catch (err) {
      return handleRouteError(err, 'GET /api/auth/account');
    }
  });
}

export async function POST(req: NextRequest) {
  return withTimedRoute(req, 'POST /api/auth/account', async () => {
    try {
      const resolved = await resolveAuthContext(req);
      if ('errorResponse' in resolved) return resolved.errorResponse;
      const { auth } = resolved;

      const ip = getClientIp(req);
      const limit = checkRateLimit(`auth:account:${auth.userId}:${ip}`, 20, 60_000);
      if (!limit.allowed) {
        return apiError(
          `Rate limit exceeded. Retry in ${limit.retryAfterSeconds}s.`,
          429,
          'RATE_LIMITED'
        );
      }

      await connectToDatabase();
      const body = await req.json();

      if (body?.action === 'change_password') {
        const parsed = changePasswordSchema.parse(body);
        const user = await UserModel.findById(auth.userId);
        if (!user) return apiError('Account not found.', 404);

        if (!verifyPasswordArgon2id(parsed.currentPassword, user.passwordHash)) {
          return apiError('Current password is incorrect.', 400, 'INVALID_PASSWORD');
        }

        if (parsed.currentPassword === parsed.newPassword) {
          return apiError(
            'New password must differ from your current password.',
            400,
            'PASSWORD_UNCHANGED'
          );
        }

        user.passwordHash = hashPasswordArgon2id(parsed.newPassword);
        user.mustResetPassword = false;
        user.sessionVersion = (user.sessionVersion ?? 1) + 1;
        await user.save();

        const bounds = resolveSessionExpirationBounds(auth.session);
        const updatedSession = {
          ...auth.session,
          sessionVersion: user.sessionVersion,
          mustResetPassword: false,
          authTime: bounds.authTime,
          sessionExpiresAt: bounds.sessionExpiresAt,
        };
        const newToken = await signSessionToken(updatedSession);

        await recordActivityLog({
          session: auth.session,
          actionType: 'PASSWORD_CHANGED',
          entityType: 'User',
          entityId: String(user._id),
          module: 'auth',
          roleName: auth.roleName,
          req,
        });

        const res = NextResponse.json(
          {
            ok: true,
            data: { updated: true, user: updatedSession },
          },
          { headers: NO_CACHE_API_HEADERS }
        );
        attachSessionCookie(res, newToken, req, bounds.remainingSeconds);
        return res;
      }

      if (body?.action === 'create_user') {
        if (!auth.permissionSet.has('users.accounts.create')) {
          return apiError(
            'Access denied. Missing required permission (users.accounts.create).',
            403,
            'FORBIDDEN'
          );
        }
        const parsed = createUserSchema.parse(body);
        if (parsed.role === 'admin' && !auth.isSuperAdmin) {
          return apiError(
            'Privilege escalation blocked: only a Super Admin can create administrator accounts via legacy route.',
            403,
            'PRIVILEGE_ESCALATION_BLOCKED'
          );
        }

        const targetRole = await RoleModel.findOne({
          slug: parsed.role === 'admin' ? 'administrator' : 'manager',
        });
        if (!targetRole) {
          return apiError('Target role could not be resolved.', 400);
        }

        const created = await UserModel.create({
          name: parsed.name,
          email: parsed.email.toLowerCase(),
          role: parsed.role,
          roleId: targetRole._id,
          status: 'active',
          passwordHash: hashPasswordArgon2id(parsed.password),
          isActive: true,
          authorizationVersion: 1,
          sessionVersion: 1,
          mustResetPassword: false,
          createdBy: auth.userId,
          updatedBy: auth.userId,
        });

        await recordActivityLog({
          session: auth.session,
          actionType: 'USER_CREATED',
          entityType: 'User',
          entityId: String(created._id),
          module: 'users',
          roleName: targetRole.name,
          req,
          newValues: {
            name: created.name,
            email: created.email,
            role: targetRole.name,
            status: 'active',
          },
        });

        return apiSuccess(
          {
            user: {
              _id: String(created._id),
              name: created.name,
              email: created.email,
              role: created.role,
              roleId: String(targetRole._id),
              roleName: targetRole.name,
              isActive: created.isActive,
            },
          },
          201
        );
      }

      return apiError('Unsupported account operation.', 400);
    } catch (err) {
      return handleRouteError(err, 'POST /api/auth/account');
    }
  });
}
