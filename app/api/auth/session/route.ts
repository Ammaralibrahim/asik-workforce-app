import { NextResponse } from 'next/server';
import { connectToDatabase, isMongoConfigured } from '@/lib/db/mongoose';
import { UserModel, type UserAccountStatus } from '@/lib/db/models/User';
import { clearSessionCookie, getCurrentSession } from '@/lib/auth/session';
import { ensureRbacInitialized } from '@/lib/rbac/bootstrap';
import { getEffectivePermissions } from '@/lib/rbac/engine';
import type { UserSession } from '@/types/domain';

export const dynamic = 'force-dynamic';

export async function GET() {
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
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }

  try {
    await connectToDatabase();
    await ensureRbacInitialized();

    const userCount = await UserModel.countDocuments();
    const session = await getCurrentSession();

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
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const dbUser = await UserModel.findById(session.userId)
      .select('_id email name role roleId isActive status authorizationVersion sessionVersion mustResetPassword')
      .lean();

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
        { headers: { 'Cache-Control': 'no-store' } }
      );
      clearSessionCookie(res);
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
        { headers: { 'Cache-Control': 'no-store' } }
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
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('[ASIK session check error]', err);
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
      { status: 503 }
    );
  }
}
