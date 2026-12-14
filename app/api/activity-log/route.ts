import { NextRequest } from 'next/server';
import { connectToDatabase } from '@/lib/db/mongoose';
import { ActivityLogModel } from '@/lib/db/models/ActivityLog';
import { requireAuthenticatedSession } from '@/lib/auth/session';
import { apiSuccess, handleRouteError } from '@/lib/api-helpers';

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuthenticatedSession(req);
    if ('errorResponse' in auth) return auth.errorResponse;

    await connectToDatabase();
    const { searchParams } = new URL(req.url);
    const page = Math.max(1, Number(searchParams.get('page') || '1'));
    const limit = Math.min(100, Math.max(1, Number(searchParams.get('limit') || '25')));
    const entityType = searchParams.get('entityType')?.trim();
    const actionType = searchParams.get('actionType')?.trim();
    const operationalDate = searchParams.get('date')?.trim();
    const search = searchParams.get('search')?.trim();

    const filter: Record<string, unknown> = {};
    if (entityType && entityType !== 'all') filter.entityType = entityType;
    if (actionType && actionType !== 'all') filter.actionType = actionType;
    if (operationalDate) filter.operationalDate = operationalDate;
    if (search) {
      filter.$or = [
        { userName: { $regex: search, $options: 'i' } },
        { actionType: { $regex: search, $options: 'i' } },
        { entityType: { $regex: search, $options: 'i' } },
        { entityId: { $regex: search, $options: 'i' } },
      ];
    }

    const [logs, total] = await Promise.all([
      ActivityLogModel.find(filter)
        .sort({ timestamp: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      ActivityLogModel.countDocuments(filter),
    ]);

    return apiSuccess({
      logs,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  } catch (err) {
    return handleRouteError(err, 'GET /api/activity-log');
  }
}
