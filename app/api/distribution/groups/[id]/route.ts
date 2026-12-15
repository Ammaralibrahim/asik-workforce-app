import { NextRequest } from 'next/server';
import { connectToDatabase } from '@/lib/db/mongoose';
import {
  DistributionAssignmentModel,
  DistributionGroupModel,
} from '@/lib/db/models/Distribution';
import { requirePermission } from '@/lib/rbac/engine';
import { distributionGroupUpdateSchema } from '@/lib/validation/schemas';
import { recordActivityLog } from '@/lib/audit';
import { apiError, apiSuccess, handleRouteError } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const resolved = await requirePermission(req, 'workforce.distribution.manage');
    if ('errorResponse' in resolved) return resolved.errorResponse;
    const { auth } = resolved;

    await connectToDatabase();
    const { id } = await context.params;
    const body = await req.json();
    const parsed = distributionGroupUpdateSchema.parse(body);

    const group = await DistributionGroupModel.findById(id);
    if (!group) return apiError('Distribution group not found.', 404);

    const prev = {
      name: group.name,
      responsiblePerson: group.responsiblePerson,
      notes: group.notes,
    };

    if (parsed.name !== undefined) group.name = parsed.name;
    if (parsed.responsiblePerson !== undefined)
      group.responsiblePerson = parsed.responsiblePerson;
    if (parsed.notes !== undefined) group.notes = parsed.notes || undefined;
    if (parsed.sortOrder !== undefined) group.sortOrder = parsed.sortOrder;

    await group.save();

    await recordActivityLog({
      session: auth.session,
      actionType: 'DISTRIBUTION_GROUP_UPDATED',
      entityType: 'DistributionGroup',
      entityId: String(group._id),
      module: 'workforce',
      roleName: auth.roleName,
      operationalDate: group.operationalDate,
      req,
      previousValues: prev,
      newValues: {
        name: group.name,
        responsiblePerson: group.responsiblePerson,
        notes: group.notes,
      },
    });

    return apiSuccess({ group });
  } catch (err) {
    return handleRouteError(err, 'PATCH /api/distribution/groups/[id]');
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const resolved = await requirePermission(req, 'workforce.distribution.manage');
    if ('errorResponse' in resolved) return resolved.errorResponse;
    const { auth } = resolved;

    await connectToDatabase();
    const { id } = await context.params;
    const group = await DistributionGroupModel.findById(id);
    if (!group) return apiError('Distribution group not found.', 404);

    // Return any assigned workers to the Undistributed pool rather than deleting worker records
    const unassignedResult = await DistributionAssignmentModel.deleteMany({
      groupId: group._id,
    });

    await DistributionGroupModel.deleteOne({ _id: group._id });

    await recordActivityLog({
      session: auth.session,
      actionType: 'DISTRIBUTION_GROUP_DELETED',
      entityType: 'DistributionGroup',
      entityId: String(group._id),
      module: 'workforce',
      roleName: auth.roleName,
      operationalDate: group.operationalDate,
      req,
      previousValues: {
        name: group.name,
        responsiblePerson: group.responsiblePerson,
        returnedWorkersToUndistributed: unassignedResult.deletedCount,
      },
    });

    return apiSuccess({
      deleted: true,
      returnedToUndistributedCount: unassignedResult.deletedCount,
    });
  } catch (err) {
    return handleRouteError(err, 'DELETE /api/distribution/groups/[id]');
  }
}
