import { NextRequest } from 'next/server';
import { connectToDatabase } from '@/lib/db/mongoose';
import { requirePermission } from '@/lib/rbac/engine';
import { getDamascusToday, isValidDateString } from '@/lib/timezone';
import { runOperationalValidation } from '@/lib/validation-engine';
import { apiError, apiSuccess, handleRouteError } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const resolved = await requirePermission(req, [
      'dashboard.overview.view',
      'reports.center.view',
      'reports.center.preview',
    ]);
    if ('errorResponse' in resolved) return resolved.errorResponse;

    await connectToDatabase();
    const { searchParams } = new URL(req.url);
    const date = searchParams.get('date') || getDamascusToday();

    if (!isValidDateString(date)) {
      return apiError('Invalid date parameter (expected YYYY-MM-DD).', 400);
    }

    const issues = await runOperationalValidation(date);
    return apiSuccess({ operationalDate: date, issues });
  } catch (err) {
    return handleRouteError(err, 'GET /api/validation');
  }
}
