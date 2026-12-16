import { NextRequest } from 'next/server';
import { connectToDatabase } from '@/lib/db/mongoose';
import { resolveAuthContext } from '@/lib/rbac/engine';
import {
  getCalendarPermissions,
  getCalendarRangeSummary,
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

function hasAnyCalendarAccess(
  auth: { permissionSet: Set<string> },
  perms: ReturnType<typeof getCalendarPermissions>
): boolean {
  return (
    perms.attendance ||
    perms.distribution ||
    perms.machinery ||
    perms.timesheets ||
    auth.permissionSet.has('dashboard.overview.view')
  );
}

export async function GET(req: NextRequest) {
  return withTimedRoute(req, 'GET /api/calendar', async () => {
    try {
      const resolved = await resolveAuthContext(req);
      if ('errorResponse' in resolved) return resolved.errorResponse;
      const { auth } = resolved;

      const perms = getCalendarPermissions(auth);
      if (!hasAnyCalendarAccess(auth, perms)) {
        return apiError(
          'Access denied. You do not have permission to view the operational calendar.',
          403,
          'FORBIDDEN'
        );
      }

      const { searchParams } = new URL(req.url);
      const today = getDamascusToday();
      const defaultStart = `${today.slice(0, 7)}-01`;
      const defaultEnd = shiftDateString(defaultStart, 34);

      const startDate = searchParams.get('startDate')?.trim() || defaultStart;
      const endDate = searchParams.get('endDate')?.trim() || defaultEnd;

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

      const categories = rawCats as CalendarCategoryFilter[];
      const incompleteOnly = searchParams.get('incompleteOnly') === 'true';
      const reviewOnly = searchParams.get('reviewOnly') === 'true';

      await connectToDatabase();

      const summary = await getCalendarRangeSummary(auth, {
        startDate,
        endDate,
        categories,
        incompleteOnly,
        reviewOnly,
      });

      return apiSuccess(summary);
    } catch (err) {
      return handleRouteError(err, 'GET /api/calendar');
    }
  });
}
