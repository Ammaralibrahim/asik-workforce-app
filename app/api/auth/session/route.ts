import { NextResponse } from 'next/server';
import { connectToDatabase, isMongoConfigured } from '@/lib/db/mongoose';
import { UserModel } from '@/lib/db/models/User';
import { getCurrentSession } from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

export async function GET() {
  if (!isMongoConfigured()) {
    return NextResponse.json(
      {
        ok: true,
        data: {
          authenticated: false,
          user: null,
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
    const userCount = await UserModel.countDocuments();
    const session = await getCurrentSession();

    if (!session) {
      return NextResponse.json({
        ok: true,
        data: {
          authenticated: false,
          user: null,
          requiresSetup: userCount === 0,
          dbConfigured: true,
          dbConnected: true,
        },
      });
    }

    const dbUser = await UserModel.findById(session.userId)
      .select('_id email name role isActive')
      .lean();

    if (!dbUser || !dbUser.isActive) {
      return NextResponse.json({
        ok: true,
        data: {
          authenticated: false,
          user: null,
          requiresSetup: userCount === 0,
          dbConfigured: true,
          dbConnected: true,
        },
      });
    }

    return NextResponse.json({
      ok: true,
      data: {
        authenticated: true,
        user: {
          userId: String(dbUser._id),
          email: dbUser.email,
          name: dbUser.name,
          role: dbUser.role,
        },
        requiresSetup: false,
        dbConfigured: true,
        dbConnected: true,
      },
    });
  } catch (err) {
    console.error('[ASIK session check error]', err);
    return NextResponse.json({
      ok: false,
      error: 'Unable to reach MongoDB Atlas. Check MONGODB_URI configuration.',
      data: {
        authenticated: false,
        user: null,
        requiresSetup: false,
        dbConfigured: true,
        dbConnected: false,
      },
    }, { status: 503 });
  }
}
