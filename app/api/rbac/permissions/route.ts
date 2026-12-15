import { NextRequest } from 'next/server';
import {
  PERMISSION_CATALOG,
  PERMISSION_CATEGORIES,
} from '@/lib/rbac/catalog';
import { requirePermission } from '@/lib/rbac/engine';
import { apiSuccess, handleRouteError } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const resolved = await requirePermission(req, [
      'roles.definitions.view',
      'users.accounts.view',
      'users.permissions.override',
    ]);
    if ('errorResponse' in resolved) return resolved.errorResponse;

    return apiSuccess({
      permissions: PERMISSION_CATALOG,
      categories: PERMISSION_CATEGORIES,
      matrixColumns: ['view', 'create', 'update', 'delete', 'export', 'special'],
    });
  } catch (err) {
    return handleRouteError(err, 'GET /api/rbac/permissions');
  }
}
