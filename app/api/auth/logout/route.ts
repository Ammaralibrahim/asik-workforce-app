import { NextRequest, NextResponse } from 'next/server';
import {
  clearSessionCookie,
  NO_CACHE_AUTH_HEADERS,
  SESSION_COOKIE_NAME,
  verifyMutationOrigin,
  verifySessionToken,
} from '@/lib/auth/session';
import { connectToDatabase, isMongoConfigured } from '@/lib/db/mongoose';
import { recordActivityLog } from '@/lib/audit';
import { apiError } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  if (!verifyMutationOrigin(req)) {
    return apiError('Cross-origin request rejected.', 403);
  }

  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (token && isMongoConfigured()) {
    try {
      const session = await verifySessionToken(token);
      if (session) {
        await connectToDatabase();
        await recordActivityLog({
          session,
          actionType: 'USER_LOGOUT',
          entityType: 'User',
          entityId: session.userId,
        });
      }
    } catch {
      // Proceed with cookie clearing even if session check or audit logging hits a transient DB error
    }
  }

  const res = NextResponse.json(
    { ok: true, data: { loggedOut: true } },
    { headers: NO_CACHE_AUTH_HEADERS }
  );
  clearSessionCookie(res, req);
  return res;
}
