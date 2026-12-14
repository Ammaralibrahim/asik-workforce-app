import { NextRequest } from 'next/server';
import { connectToDatabase } from '@/lib/db/mongoose';
import { requireAuthenticatedSession } from '@/lib/auth/session';
import { getDamascusToday, isValidDateString } from '@/lib/timezone';
import { runOperationalValidation } from '@/lib/validation-engine';
import { apiError, apiSuccess, handleRouteError } from '@/lib/api-helpers';

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuthenticatedSession(req);
    if ('errorResponse' in auth) return auth.errorResponse;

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
