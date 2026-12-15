import { NextRequest } from 'next/server';
import { connectToDatabase } from '@/lib/db/mongoose';
import { WorkerModel } from '@/lib/db/models/Worker';
import { AttendanceModel } from '@/lib/db/models/Attendance';
import { DistributionAssignmentModel } from '@/lib/db/models/Distribution';
import { requirePermission } from '@/lib/rbac/engine';
import { workerMergeSchema } from '@/lib/validation/schemas';
import { recordActivityLog } from '@/lib/audit';
import { apiError, apiSuccess, handleRouteError } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const resolved = await requirePermission(req, 'workforce.workers.merge');
    if ('errorResponse' in resolved) return resolved.errorResponse;
    const { auth } = resolved;

    await connectToDatabase();
    const body = await req.json();
    const parsed = workerMergeSchema.parse(body);

    if (parsed.sourceWorkerId === parsed.targetWorkerId) {
      return apiError('Source and target workers must be different.', 400);
    }

    const [source, target] = await Promise.all([
      WorkerModel.findById(parsed.sourceWorkerId),
      WorkerModel.findById(parsed.targetWorkerId),
    ]);

    if (!source || !target) {
      return apiError('One or both selected workers could not be found.', 404);
    }
    if (source.mergedIntoId) {
      return apiError('Source worker has already been merged.', 409);
    }

    // Migrate attendance records safely without violating (operationalDate, workerId) uniqueness
    const sourceAttendance = await AttendanceModel.find({ workerId: source._id });
    for (const att of sourceAttendance) {
      const targetHasDate = await AttendanceModel.findOne({
        operationalDate: att.operationalDate,
        workerId: target._id,
      }).lean();

      if (targetHasDate) {
        await AttendanceModel.deleteOne({ _id: att._id });
      } else {
        att.workerId = target._id;
        await att.save();
      }
    }

    // Migrate distribution assignments safely
    const sourceDist = await DistributionAssignmentModel.find({ workerId: source._id });
    for (const dist of sourceDist) {
      const targetHasDate = await DistributionAssignmentModel.findOne({
        operationalDate: dist.operationalDate,
        workerId: target._id,
      }).lean();

      if (targetHasDate) {
        await DistributionAssignmentModel.deleteOne({ _id: dist._id });
      } else {
        dist.workerId = target._id;
        await dist.save();
      }
    }

    // Preserve source's Arabic name and aliases as aliases on target
    const mergedAliases = Array.from(
      new Set([
        ...(target.aliases || []),
        source.arabicName,
        ...(source.aliases || []),
      ])
    ).filter((a) => a && a !== target.arabicName);

    target.aliases = mergedAliases;
    await target.save();

    source.status = 'inactive';
    source.mergedIntoId = target._id;
    source.notes = `${source.notes ? source.notes + ' | ' : ''}Merged into ${target.workerCode} (${target.arabicName})`;
    await source.save();

    await recordActivityLog({
      session: auth.session,
      actionType: 'WORKERS_MERGED',
      entityType: 'Worker',
      entityId: String(target._id),
      module: 'workforce',
      roleName: auth.roleName,
      req,
      previousValues: {
        sourceWorkerCode: source.workerCode,
        sourceArabicName: source.arabicName,
      },
      newValues: {
        targetWorkerCode: target.workerCode,
        targetArabicName: target.arabicName,
        mergedAliases,
      },
    });

    return apiSuccess({ target, mergedSourceId: String(source._id) });
  } catch (err) {
    return handleRouteError(err, 'POST /api/workers/merge');
  }
}
