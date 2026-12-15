import { NextRequest } from 'next/server';
import { connectToDatabase } from '@/lib/db/mongoose';
import { DistributionGroupModel } from '@/lib/db/models/Distribution';
import { requirePermission } from '@/lib/rbac/engine';
import { distributionGroupCreateSchema } from '@/lib/validation/schemas';
import { recordActivityLog } from '@/lib/audit';
import { apiSuccess, handleRouteError } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const resolved = await requirePermission(req, 'workforce.distribution.manage');
    if ('errorResponse' in resolved) return resolved.errorResponse;
    const { auth } = resolved;

    await connectToDatabase();
    const body = await req.json();
    const parsed = distributionGroupCreateSchema.parse(body);

    const existingCount = await DistributionGroupModel.countDocuments({
      operationalDate: parsed.operationalDate,
    });

    const groupName = parsed.name?.trim() || parsed.responsiblePerson;

    const group = await DistributionGroupModel.create({
      operationalDate: parsed.operationalDate,
      name: groupName,
      responsiblePerson: parsed.responsiblePerson,
      notes: parsed.notes || undefined,
      sortOrder: existingCount,
    });

    await recordActivityLog({
      session: auth.session,
      actionType: 'DISTRIBUTION_GROUP_CREATED',
      entityType: 'DistributionGroup',
      entityId: String(group._id),
      module: 'workforce',
      roleName: auth.roleName,
      operationalDate: parsed.operationalDate,
      req,
      newValues: {
        name: group.name,
        responsiblePerson: group.responsiblePerson,
      },
    });

    return apiSuccess({ group }, 201);
  } catch (err) {
    return handleRouteError(err, 'POST /api/distribution/groups');
  }
}
