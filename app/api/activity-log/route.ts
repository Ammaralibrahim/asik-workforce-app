import { NextRequest } from 'next/server';
import { connectToDatabase, withDatabaseRetry } from '@/lib/db/mongoose';
import { ActivityLogModel } from '@/lib/db/models/ActivityLog';
import { buildAuditFilter, getCachedAuditFacets, setCachedAuditFacets } from '@/lib/audit';
import { requirePermission } from '@/lib/rbac/engine';
import { apiSuccess, handleRouteError, withTimedRoute } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

async function resolveAuditFacets() {
  const cached = getCachedAuditFacets();
  if (cached) return cached;

  const [facetDoc] = await ActivityLogModel.aggregate<{
    actors: Array<{ _id: unknown; userName?: string }>;
    roles: Array<{ _id: string }>;
    modules: Array<{ _id: string }>;
  }>([
    {
      $facet: {
        actors: [
          { $match: { userId: { $ne: null } } },
          { $group: { _id: '$userId', userName: { $first: '$userName' } } },
          { $sort: { userName: 1 } },
        ],
        roles: [
          { $match: { roleName: { $nin: [null, ''] } } },
          { $group: { _id: '$roleName' } },
          { $sort: { _id: 1 } },
        ],
        modules: [
          { $match: { module: { $nin: [null, ''] } } },
          { $group: { _id: '$module' } },
          { $sort: { _id: 1 } },
        ],
      },
    },
  ]);

  const facets = {
    actors: (facetDoc?.actors ?? []).map((a) => ({
      userId: String(a._id),
      userName: String(a.userName || 'Unknown'),
    })),
    roles: (facetDoc?.roles ?? []).map((r) => String(r._id)).filter(Boolean),
    modules: (facetDoc?.modules ?? []).map((m) => String(m._id)).filter(Boolean),
  };

  setCachedAuditFacets(facets);
  return facets;
}

export async function GET(req: NextRequest) {
  return withTimedRoute(req, 'GET /api/activity-log', async () => {
    try {
      const resolved = await requirePermission(req, 'audit.logs.view');
      if ('errorResponse' in resolved) return resolved.errorResponse;

      await connectToDatabase();
      const { searchParams } = new URL(req.url);
      const page = Math.max(1, Number(searchParams.get('page') || '1'));
      const limit = Math.min(100, Math.max(1, Number(searchParams.get('limit') || '25')));

      const filter = buildAuditFilter(searchParams);

      const [logs, total, facets] = await withDatabaseRetry(() =>
        Promise.all([
          ActivityLogModel.find(filter)
            .sort({ timestamp: -1 })
            .skip((page - 1) * limit)
            .limit(limit)
            .lean(),
          ActivityLogModel.countDocuments(filter),
          resolveAuditFacets(),
        ])
      );

      return apiSuccess({
        logs,
        facets,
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
  });
}
