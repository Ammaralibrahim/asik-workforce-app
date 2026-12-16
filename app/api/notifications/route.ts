import { NextRequest } from 'next/server';
import { connectToDatabase } from '@/lib/db/mongoose';
import { resolveAuthContext } from '@/lib/rbac/engine';
import { listUserNotifications } from '@/lib/notifications-service';
import { getDamascusToday, isValidDateString } from '@/lib/timezone';
import {
  apiError,
  apiSuccess,
  handleRouteError,
  withTimedRoute,
} from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withTimedRoute(req, 'GET /api/notifications', async () => {
    try {
      const resolved = await resolveAuthContext(req);
      if ('errorResponse' in resolved) return resolved.errorResponse;
      const { auth } = resolved;

      const { searchParams } = new URL(req.url);
      const dateParam = searchParams.get('date')?.trim();
      const operationalDate = dateParam || getDamascusToday();
      if (!isValidDateString(operationalDate)) {
        return apiError('Invalid operational date (expected YYYY-MM-DD).', 400);
      }

      const category = searchParams.get('category')?.trim() || 'all';
      const unreadOnly = searchParams.get('unreadOnly') === 'true';
      const forceSync = searchParams.get('forceSync') === '1';
      const sync = searchParams.get('sync') !== '0';
      const limit = Math.min(50, Math.max(1, Number(searchParams.get('limit') || '30')));

      await connectToDatabase();

      const data = await listUserNotifications(auth, {
        operationalDate,
        category,
        unreadOnly,
        limit,
        sync,
        forceSync,
      });

      return apiSuccess(data);
    } catch (err) {
      return handleRouteError(err, 'GET /api/notifications');
    }
  });
}
