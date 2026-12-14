import { NextRequest } from 'next/server';
import { connectToDatabase } from '@/lib/db/mongoose';
import { DistributionGroupModel } from '@/lib/db/models/Distribution';
import { requireAuthenticatedSession } from '@/lib/auth/session';
import { distributionGroupCreateSchema } from '@/lib/validation/schemas';
import { recordActivityLog } from '@/lib/audit';
import { apiSuccess, handleRouteError } from '@/lib/api-helpers';

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuthenticatedSession(req);
    if ('errorResponse' in auth) return auth.errorResponse;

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
      operationalDate: parsed.operationalDate,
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
