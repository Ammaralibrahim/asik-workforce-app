import { NextRequest } from 'next/server';
import { connectToDatabase } from '@/lib/db/mongoose';
import { AttendanceModel } from '@/lib/db/models/Attendance';
import {
  DistributionAssignmentModel,
  DistributionGroupModel,
} from '@/lib/db/models/Distribution';
import { requirePermission } from '@/lib/rbac/engine';
import { distributionBulkSchema } from '@/lib/validation/schemas';
import { recordActivityLog } from '@/lib/audit';
import { apiError, apiSuccess, handleRouteError } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const resolved = await requirePermission(req, 'workforce.distribution.manage');
    if ('errorResponse' in resolved) return resolved.errorResponse;
    const { auth } = resolved;

    await connectToDatabase();
    const body = await req.json();
    const parsed = distributionBulkSchema.parse(body);

    const uniqueWorkerIds = Array.from(new Set(parsed.workerIds));

    if (parsed.groupId === null) {
      const res = await DistributionAssignmentModel.deleteMany({
        operationalDate: parsed.operationalDate,
        workerId: { $in: uniqueWorkerIds },
      });

      await recordActivityLog({
        session: auth.session,
        actionType: 'DISTRIBUTION_BULK_UNASSIGNED',
        entityType: 'DistributionAssignment',
        entityId: parsed.operationalDate,
        module: 'workforce',
        roleName: auth.roleName,
        operationalDate: parsed.operationalDate,
        req,
        previousValues: { count: res.deletedCount, workerIds: uniqueWorkerIds },
      });

      return apiSuccess({ unassignedCount: res.deletedCount });
    }

    const group = await DistributionGroupModel.findOne({
      _id: parsed.groupId,
      operationalDate: parsed.operationalDate,
    }).lean();
    if (!group) {
      return apiError('Target distribution group not found for this date.', 404);
    }

    const presentRecords = await AttendanceModel.find({
      operationalDate: parsed.operationalDate,
      workerId: { $in: uniqueWorkerIds },
      status: { $in: ['present', 'late'] },
    })
      .populate('workerId', 'arabicName')
      .select('workerId workerNameSnapshot')
      .lean();

    const presentNameMap = new Map<string, string>();
    for (const p of presentRecords) {
      const wObj = p.workerId as unknown as { _id?: unknown; arabicName?: string } | null;
      const id = wObj?._id ? String(wObj._id) : String(p.workerId);
      presentNameMap.set(id, wObj?.arabicName || p.workerNameSnapshot || '');
    }
    const eligibleIds = uniqueWorkerIds.filter((id) => presentNameMap.has(id));

    if (eligibleIds.length === 0) {
      return apiError(
        'None of the selected workers are marked Present/Late in attendance for this date.',
        400
      );
    }

    for (const wId of eligibleIds) {
      await DistributionAssignmentModel.findOneAndUpdate(
        { operationalDate: parsed.operationalDate, workerId: wId },
        {
          $set: {
            groupId: group._id,
            workerNameSnapshot: presentNameMap.get(wId) || '',
            assignedAt: new Date(),
          },
        },
        { upsert: true }
      );
    }

    await recordActivityLog({
      session: auth.session,
      actionType: 'DISTRIBUTION_BULK_ASSIGNED',
      entityType: 'DistributionAssignment',
      entityId: String(group._id),
      module: 'workforce',
      roleName: auth.roleName,
      operationalDate: parsed.operationalDate,
      req,
      newValues: {
        groupName: group.name,
        assignedCount: eligibleIds.length,
        rejectedWithoutAttendance: uniqueWorkerIds.length - eligibleIds.length,
      },
    });

    return apiSuccess({
      assignedCount: eligibleIds.length,
      rejectedCount: uniqueWorkerIds.length - eligibleIds.length,
    });
  } catch (err) {
    return handleRouteError(err, 'POST /api/distribution/bulk');
  }
}
