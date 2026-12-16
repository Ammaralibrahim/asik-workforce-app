import { NextRequest, NextResponse } from 'next/server';
import {
  connectToDatabase,
  isMongoConfigured,
  withDatabaseRetry,
} from '@/lib/db/mongoose';
import { UserModel, type UserAccountStatus } from '@/lib/db/models/User';
import {
  clearSessionCookie,
  NO_CACHE_AUTH_HEADERS,
  SESSION_COOKIE_NAME,
  verifySessionToken,
} from '@/lib/auth/session';
import { ensureRbacInitialized } from '@/lib/rbac/bootstrap';
import { getEffectivePermissions } from '@/lib/rbac/engine';
import { withTimedRoute } from '@/lib/api-helpers';
import { logStructured } from '@/lib/logger';
import type { UserSession } from '@/types/domain';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withTimedRoute(req, 'GET /api/auth/session', async () => {
    if (!isMongoConfigured()) {
      return NextResponse.json(
        {
          ok: true,
          data: {
            authenticated: false,
            user: null,
            permissions: [],
            requiresSetup: false,
            dbConfigured: false,
            dbConnected: false,
          },
        },
        { headers: NO_CACHE_AUTH_HEADERS }
      );
    }

    try {
      await withDatabaseRetry(async () => {
        await connectToDatabase();
        await ensureRbacInitialized();
      });

      const userCount = await withDatabaseRetry(() => UserModel.countDocuments());
      const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
      const session = token ? await verifySessionToken(token) : null;

      if (!session) {
        return NextResponse.json(
          {
            ok: true,
            data: {
              authenticated: false,
              user: null,
              permissions: [],
              requiresSetup: userCount === 0,
              dbConfigured: true,
              dbConnected: true,
            },
          },
          { headers: NO_CACHE_AUTH_HEADERS }
        );
      }

      const dbUser = await withDatabaseRetry(() =>
        UserModel.findById(session.userId)
          .select(
            '_id email name role roleId isActive status authorizationVersion sessionVersion mustResetPassword'
          )
          .lean()
      );

      const status: UserAccountStatus =
        dbUser?.status ?? (dbUser?.isActive === false ? 'inactive' : 'active');
      const sessionRevoked =
        dbUser &&
        typeof session.sessionVersion === 'number' &&
        session.sessionVersion !== (dbUser.sessionVersion ?? 1);

      if (!dbUser || !dbUser.isActive || status !== 'active' || sessionRevoked) {
        const res = NextResponse.json(
          {
            ok: true,
            data: {
              authenticated: false,
              user: null,
              permissions: [],
              requiresSetup: userCount === 0,
              dbConfigured: true,
              dbConnected: true,
            },
          },
          { headers: NO_CACHE_AUTH_HEADERS }
        );
        clearSessionCookie(res, req);
        return res;
      }

      const effective = await getEffectivePermissions(String(dbUser._id));
      if (!effective) {
        return NextResponse.json(
          {
            ok: true,
            data: {
              authenticated: false,
              user: null,
              permissions: [],
              requiresSetup: false,
              dbConfigured: true,
              dbConnected: true,
            },
          },
          { headers: NO_CACHE_AUTH_HEADERS }
        );
      }

      const legacyRole: 'admin' | 'operator' =
        effective.roleSlug === 'super_admin' || effective.roleSlug === 'administrator'
          ? 'admin'
          : 'operator';

      const resolvedUser: UserSession = {
        userId: String(dbUser._id),
        email: dbUser.email,
        name: dbUser.name,
        role: legacyRole,
        roleId: effective.roleId,
        roleSlug: effective.roleSlug,
        roleName: effective.roleName,
        status,
        authorizationVersion: effective.authorizationVersion,
        sessionVersion: dbUser.sessionVersion ?? 1,
        mustResetPassword: Boolean(dbUser.mustResetPassword),
        authTime: session.authTime,
        sessionExpiresAt: session.sessionExpiresAt,
      };

      return NextResponse.json(
        {
          ok: true,
          data: {
            authenticated: true,
            user: resolvedUser,
            permissions: effective.effectivePermissions,
            requiresSetup: false,
            dbConfigured: true,
            dbConnected: true,
          },
        },
        { headers: NO_CACHE_AUTH_HEADERS }
      );
    } catch (err) {
      logStructured('error', 'auth_session_check_error', {
        error: err instanceof Error ? err.message : String(err),
      });
      return NextResponse.json(
        {
          ok: false,
          error: 'Unable to reach MongoDB Atlas. Check MONGODB_URI configuration.',
          data: {
            authenticated: false,
            user: null,
            permissions: [],
            requiresSetup: false,
            dbConfigured: true,
            dbConnected: false,
          },
        },
        { status: 503, headers: NO_CACHE_AUTH_HEADERS }
      );
    }
  });
}
