import { NextRequest, NextResponse } from 'next/server';
import {
  clearSessionCookie,
  getCurrentSession,
  verifyMutationOrigin,
} from '@/lib/auth/session';
import { connectToDatabase, isMongoConfigured } from '@/lib/db/mongoose';
import { recordActivityLog } from '@/lib/audit';
import { apiError } from '@/lib/api-helpers';

export async function POST(req: NextRequest) {
  if (!verifyMutationOrigin(req)) {
    return apiError('Cross-origin request rejected.', 403);
  }

  const session = await getCurrentSession();
  if (session && isMongoConfigured()) {
    try {
      await connectToDatabase();
      await recordActivityLog({
        session,
        actionType: 'USER_LOGOUT',
        entityType: 'User',
        entityId: session.userId,
      });
    } catch {
      // Proceed with cookie clearing even if audit logging encounters a transient DB error
    }
  }

  const res = NextResponse.json({ ok: true, data: { loggedOut: true } });
  clearSessionCookie(res);
  return res;
}
