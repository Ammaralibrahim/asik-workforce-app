import { NextRequest } from 'next/server';
import { connectToDatabase } from '@/lib/db/mongoose';
import { ActivityLogModel } from '@/lib/db/models/ActivityLog';
import { requirePermission } from '@/lib/rbac/engine';
import { apiSuccess, handleRouteError } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

export function buildAuditFilter(searchParams: URLSearchParams): Record<string, unknown> {
  const entityType = searchParams.get('entityType')?.trim();
  const actionType = searchParams.get('actionType')?.trim();
  const operationalDate = searchParams.get('date')?.trim();
  const userId = searchParams.get('userId')?.trim();
  const auditModule = searchParams.get('module')?.trim();
  const roleName = searchParams.get('roleName')?.trim();
  const startDate = searchParams.get('startDate')?.trim();
  const endDate = searchParams.get('endDate')?.trim();
  const search = searchParams.get('search')?.trim();

  const andClauses: Record<string, unknown>[] = [];

  if (entityType && entityType !== 'all') {
    andClauses.push({ entityType });
  }
  if (actionType && actionType !== 'all') {
    andClauses.push({ actionType });
  }
  if (operationalDate) {
    andClauses.push({ operationalDate });
  }
  if (userId && userId !== 'all') {
    andClauses.push({ $or: [{ actorId: userId }, { userId }] });
  }
  if (auditModule && auditModule !== 'all') {
    andClauses.push({ module: auditModule });
  }
  if (roleName && roleName !== 'all') {
    andClauses.push({ roleName });
  }
  if (startDate || endDate) {
    const tsRange: Record<string, Date> = {};
    if (startDate) {
      const parsedStart = new Date(`${startDate}T00:00:00.000Z`);
      if (!Number.isNaN(parsedStart.getTime())) {
        tsRange.$gte = parsedStart;
      }
    }
    if (endDate) {
      const parsedEnd = new Date(`${endDate}T23:59:59.999Z`);
      if (!Number.isNaN(parsedEnd.getTime())) {
        tsRange.$lte = parsedEnd;
      }
    }
    if (Object.keys(tsRange).length > 0) {
      andClauses.push({ timestamp: tsRange });
    }
  }
  if (search) {
    const regex = { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
    andClauses.push({
      $or: [
        { userName: regex },
        { actionType: regex },
        { entityType: regex },
        { entityId: regex },
        { targetId: regex },
        { roleName: regex },
        { module: regex },
        { reason: regex },
      ],
    });
  }

  if (andClauses.length === 0) return {};
  if (andClauses.length === 1) return andClauses[0];
  return { $and: andClauses };
}

export async function GET(req: NextRequest) {
  try {
    const resolved = await requirePermission(req, 'audit.logs.view');
    if ('errorResponse' in resolved) return resolved.errorResponse;

    await connectToDatabase();
    const { searchParams } = new URL(req.url);
    const page = Math.max(1, Number(searchParams.get('page') || '1'));
    const limit = Math.min(100, Math.max(1, Number(searchParams.get('limit') || '25')));

    const filter = buildAuditFilter(searchParams);

    const [logs, total, distinctActors, distinctRoles, distinctModules] = await Promise.all([
      ActivityLogModel.find(filter)
        .sort({ timestamp: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      ActivityLogModel.countDocuments(filter),
      ActivityLogModel.aggregate([
        { $group: { _id: '$userId', userName: { $first: '$userName' } } },
        { $sort: { userName: 1 } },
      ]),
      ActivityLogModel.distinct('roleName'),
      ActivityLogModel.distinct('module'),
    ]);

    return apiSuccess({
      logs,
      facets: {
        actors: distinctActors
          .filter((a) => a._id)
          .map((a) => ({ userId: String(a._id), userName: String(a.userName || 'Unknown') })),
        roles: distinctRoles.filter(Boolean).map(String).sort(),
        modules: distinctModules.filter(Boolean).map(String).sort(),
      },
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
