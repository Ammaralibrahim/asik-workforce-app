import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { connectToDatabase } from '@/lib/db/mongoose';
import { UserModel } from '@/lib/db/models/User';
import { setupAdminSchema } from '@/lib/validation/schemas';
import { hashPasswordArgon2id } from '@/lib/auth/password';
import {
  attachSessionCookie,
  signSessionToken,
  verifyMutationOrigin,
} from '@/lib/auth/session';
import { getSuperAdminRole } from '@/lib/rbac/bootstrap';
import { ALL_PERMISSION_KEYS } from '@/lib/rbac/catalog';
import { checkRateLimit, getClientIp } from '@/lib/rate-limit';
import { recordActivityLog } from '@/lib/audit';
import { apiError, handleRouteError, NO_CACHE_API_HEADERS } from '@/lib/api-helpers';
import type { UserSession } from '@/types/domain';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    if (!verifyMutationOrigin(req)) {
      return apiError('Cross-origin request rejected.', 403);
    }

    const ip = getClientIp(req);
    const limit = checkRateLimit(`auth:setup:${ip}`, 10, 60_000);
    if (!limit.allowed) {
      return apiError(
        `Too many setup attempts. Retry in ${limit.retryAfterSeconds}s.`,
        429,
        'RATE_LIMITED'
      );
    }

    await connectToDatabase();

    // Lock first-run bootstrap once any user exists in the database
    const existingCount = await UserModel.countDocuments();
    if (existingCount > 0) {
      return apiError(
        'Initial administrator setup is already completed. Please sign in.',
        409,
        'SETUP_LOCKED'
      );
    }

    const body = await req.json();
    const parsed = setupAdminSchema.parse(body);

    const envPasscode = process.env.ADMIN_BOOTSTRAP_PASSCODE?.trim();
    if (envPasscode) {
      const provided = parsed.bootstrapPasscode?.trim() || '';
      const a = Buffer.from(provided);
      const b = Buffer.from(envPasscode);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return apiError(
          'Invalid administrator bootstrap passcode.',
          403,
          'INVALID_PASSCODE'
        );
      }
    }

    const superAdminRole = await getSuperAdminRole();
    const passwordHash = hashPasswordArgon2id(parsed.password);
    const created = await UserModel.create({
      name: parsed.name,
      email: parsed.email.toLowerCase(),
      role: 'admin',
      roleId: superAdminRole._id,
      status: 'active',
      passwordHash,
      isActive: true,
      authorizationVersion: 1,
      sessionVersion: 1,
      mustResetPassword: false,
      lastLoginAt: new Date(),
    });

    const sessionPayload: UserSession = {
      userId: String(created._id),
      email: created.email,
      name: created.name,
      role: 'admin',
      roleId: String(superAdminRole._id),
      roleSlug: superAdminRole.slug,
      roleName: superAdminRole.name,
      status: 'active',
      authorizationVersion: 1,
      sessionVersion: 1,
      mustResetPassword: false,
    };

    const token = await signSessionToken(sessionPayload);

    await recordActivityLog({
      session: sessionPayload,
      actionType: 'ADMIN_BOOTSTRAP_SETUP',
      entityType: 'User',
      entityId: String(created._id),
      module: 'auth',
      roleName: superAdminRole.name,
      req,
      newValues: {
        email: created.email,
        name: created.name,
        role: superAdminRole.name,
      },
    });

    const res = NextResponse.json(
      {
        ok: true,
        data: {
          user: sessionPayload,
          permissions: [...ALL_PERMISSION_KEYS],
        },
      },
      { headers: NO_CACHE_API_HEADERS }
    );
    attachSessionCookie(res, token, req);
    return res;
  } catch (err) {
    return handleRouteError(err, 'POST /api/auth/setup');
  }
}
