import { NextRequest } from 'next/server';
import { connectToDatabase } from '@/lib/db/mongoose';
import { resolveAuthContext } from '@/lib/rbac/engine';
import {
  getCalendarDayDetails,
  getCalendarPermissions,
} from '@/lib/calendar-service';
import { getDamascusToday, isValidDateString } from '@/lib/timezone';
import {
  apiError,
  apiSuccess,
  handleRouteError,
  withTimedRoute,
} from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withTimedRoute(req, 'GET /api/calendar/day', async () => {
    try {
      const resolved = await resolveAuthContext(req);
      if ('errorResponse' in resolved) return resolved.errorResponse;
      const { auth } = resolved;

      const perms = getCalendarPermissions(auth);
      if (
        !perms.attendance &&
        !perms.distribution &&
        !perms.machinery &&
        !perms.timesheets &&
        !auth.permissionSet.has('dashboard.overview.view')
      ) {
        return apiError(
          'Access denied. You do not have permission to inspect operational day details.',
          403,
          'FORBIDDEN'
        );
      }

      const { searchParams } = new URL(req.url);
      const date = searchParams.get('date')?.trim() || getDamascusToday();

      if (!isValidDateString(date)) {
        return apiError(
          'Invalid operational date (expected YYYY-MM-DD).',
          400,
          'INVALID_DATE'
        );
      }

      await connectToDatabase();

      const details = await getCalendarDayDetails(auth, date);
      return apiSuccess(details);
    } catch (err) {
      return handleRouteError(err, 'GET /api/calendar/day');
    }
  });
}
