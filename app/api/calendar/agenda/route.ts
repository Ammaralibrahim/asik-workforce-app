import { NextRequest } from 'next/server';
import { connectToDatabase } from '@/lib/db/mongoose';
import { resolveAuthContext } from '@/lib/rbac/engine';
import {
  getCalendarAgenda,
  getCalendarPermissions,
  validateCalendarDateRange,
} from '@/lib/calendar-service';
import { getDamascusToday, shiftDateString } from '@/lib/timezone';
import {
  apiError,
  apiSuccess,
  handleRouteError,
  withTimedRoute,
} from '@/lib/api-helpers';
import type { CalendarCategoryFilter } from '@/types/domain';

export const dynamic = 'force-dynamic';

const VALID_CATEGORIES = new Set<CalendarCategoryFilter>([
  'attendance',
  'distribution',
  'machinery',
  'incomplete',
  'review',
]);

export async function GET(req: NextRequest) {
  return withTimedRoute(req, 'GET /api/calendar/agenda', async () => {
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
          'Access denied. You do not have permission to view calendar agenda.',
          403,
          'FORBIDDEN'
        );
      }

      const { searchParams } = new URL(req.url);
      const endDate = searchParams.get('endDate')?.trim() || getDamascusToday();
      const startDate =
        searchParams.get('startDate')?.trim() || shiftDateString(endDate, -44);

      const rangeErr = validateCalendarDateRange(startDate, endDate, 62);
      if (rangeErr) {
        return apiError(rangeErr, 400, 'INVALID_CALENDAR_RANGE');
      }

      const rawCats = (searchParams.get('categories') ?? '')
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean);

      for (const cat of rawCats) {
        if (!VALID_CATEGORIES.has(cat as CalendarCategoryFilter)) {
          return apiError(
            `Invalid calendar category filter: "${cat}".`,
            400,
            'INVALID_CALENDAR_CATEGORY'
          );
        }
      }

      const cursor = searchParams.get('cursor')?.trim() || null;
      const limit = Math.min(25, Math.max(1, Number(searchParams.get('limit') || '12')));
      const incompleteOnly = searchParams.get('incompleteOnly') === 'true';
      const reviewOnly = searchParams.get('reviewOnly') === 'true';

      await connectToDatabase();

      const agenda = await getCalendarAgenda(auth, {
        startDate,
        endDate,
        cursor,
        limit,
        categories: rawCats as CalendarCategoryFilter[],
        incompleteOnly,
        reviewOnly,
      });

      return apiSuccess(agenda);
    } catch (err) {
      return handleRouteError(err, 'GET /api/calendar/agenda');
    }
  });
}
