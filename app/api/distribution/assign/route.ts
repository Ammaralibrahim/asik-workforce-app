import { NextRequest } from 'next/server';
import { connectToDatabase } from '@/lib/db/mongoose';
import { AttendanceModel } from '@/lib/db/models/Attendance';
import {
  DistributionAssignmentModel,
  DistributionGroupModel,
} from '@/lib/db/models/Distribution';
import { WorkerModel } from '@/lib/db/models/Worker';
import { requirePermission } from '@/lib/rbac/engine';
import { distributionAssignSchema } from '@/lib/validation/schemas';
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
    const parsed = distributionAssignSchema.parse(body);

    const worker = await WorkerModel.findById(parsed.workerId).lean();
    if (!worker) {
      return apiError('Worker not found.', 404);
    }

    // Unassign back to Undistributed
    if (parsed.groupId === null) {
      const existing = await DistributionAssignmentModel.findOneAndDelete({
        operationalDate: parsed.operationalDate,
        workerId: worker._id,
      });

      await recordActivityLog({
        session: auth.session,
        actionType: 'DISTRIBUTION_UNASSIGNED',
        entityType: 'DistributionAssignment',
        entityId: existing ? String(existing._id) : String(worker._id),
        module: 'workforce',
        roleName: auth.roleName,
        operationalDate: parsed.operationalDate,
        req,
        previousValues: existing
          ? {
              workerCode: worker.workerCode,
              arabicName: worker.arabicName,
              groupId: String(existing.groupId),
            }
          : null,
      });

      return apiSuccess({ unassigned: true });
    }

    // Enforce critical rule: Worker MUST be Present or Late on this operationalDate
    const attendance = await AttendanceModel.findOne({
      operationalDate: parsed.operationalDate,
      workerId: worker._id,
      status: { $in: ['present', 'late'] },
    }).lean();

    if (!attendance) {
      return apiError(
        `Cannot distribute ${worker.arabicName} (${worker.workerCode}): worker is not marked Present/Late in ${parsed.operationalDate} attendance.`,
        400,
        'NO_PRESENT_ATTENDANCE'
      );
    }

    const targetGroup = await DistributionGroupModel.findOne({
      _id: parsed.groupId,
      operationalDate: parsed.operationalDate,
    }).lean();
    if (!targetGroup) {
      return apiError(
        'Target distribution group does not exist for this operational date.',
        404
      );
    }

    const previous = await DistributionAssignmentModel.findOne({
      operationalDate: parsed.operationalDate,
      workerId: worker._id,
    }).lean();

    // Atomic upsert enforcing at most one assignment per worker per date
    const assignment = await DistributionAssignmentModel.findOneAndUpdate(
      {
        operationalDate: parsed.operationalDate,
        workerId: worker._id,
      },
      {
        $set: {
          groupId: targetGroup._id,
          workerNameSnapshot: worker.arabicName,
          notes: parsed.notes || undefined,
          assignedAt: new Date(),
        },
      },
      { upsert: true, new: true }
    );

    await recordActivityLog({
      session: auth.session,
      actionType: previous ? 'DISTRIBUTION_MOVED' : 'DISTRIBUTION_ASSIGNED',
      entityType: 'DistributionAssignment',
      entityId: String(assignment._id),
      module: 'workforce',
      roleName: auth.roleName,
      operationalDate: parsed.operationalDate,
      req,
      previousValues: previous ? { groupId: String(previous.groupId) } : null,
      newValues: {
        workerCode: worker.workerCode,
        arabicName: worker.arabicName,
        groupId: String(targetGroup._id),
        groupName: targetGroup.name,
        responsiblePerson: targetGroup.responsiblePerson,
      },
    });

    return apiSuccess({ assignment });
  } catch (err) {
    return handleRouteError(err, 'POST /api/distribution/assign');
  }
}
