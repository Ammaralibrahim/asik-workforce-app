import { NextRequest } from 'next/server';
import { connectToDatabase } from '@/lib/db/mongoose';
import { WorkerModel } from '@/lib/db/models/Worker';
import { AttendanceModel } from '@/lib/db/models/Attendance';
import { DistributionAssignmentModel } from '@/lib/db/models/Distribution';
import { requirePermission } from '@/lib/rbac/engine';
import { workerUpdateSchema } from '@/lib/validation/schemas';
import { normalizeArabicStrict } from '@/lib/arabic';
import { recordActivityLog } from '@/lib/audit';
import { apiError, apiSuccess, handleRouteError } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const resolved = await requirePermission(req, 'workforce.workers.view');
    if ('errorResponse' in resolved) return resolved.errorResponse;

    await connectToDatabase();
    const { id } = await context.params;

    const worker = await WorkerModel.findById(id).lean();
    if (!worker) {
      return apiError('Worker not found.', 404);
    }

    const [attendanceHistory, distributionHistory] = await Promise.all([
      AttendanceModel.find({ workerId: worker._id })
        .sort({ operationalDate: -1 })
        .limit(90)
        .lean(),
      DistributionAssignmentModel.find({ workerId: worker._id })
        .populate('groupId', 'name responsiblePerson operationalDate')
        .sort({ operationalDate: -1 })
        .limit(90)
        .lean(),
    ]);

    return apiSuccess({
      worker,
      attendanceHistory,
      distributionHistory,
    });
  } catch (err) {
    return handleRouteError(err, 'GET /api/workers/[id]');
  }
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const resolved = await requirePermission(req, 'workforce.workers.update');
    if ('errorResponse' in resolved) return resolved.errorResponse;
    const { auth } = resolved;

    await connectToDatabase();
    const { id } = await context.params;
    const body = await req.json();
    const parsed = workerUpdateSchema.parse(body);

    const worker = await WorkerModel.findById(id);
    if (!worker) {
      return apiError('Worker not found.', 404);
    }

    const prevSnapshot = {
      workerCode: worker.workerCode,
      arabicName: worker.arabicName,
      englishName: worker.englishName,
      category: worker.category,
      status: worker.status,
      aliases: worker.aliases,
    };

    if (parsed.workerCode !== undefined) worker.workerCode = parsed.workerCode;
    if (parsed.arabicName !== undefined) {
      worker.arabicName = parsed.arabicName;
      worker.normalizedArabicName = normalizeArabicStrict(parsed.arabicName);
    }
    if (parsed.aliases !== undefined) worker.aliases = parsed.aliases;
    if (parsed.englishName !== undefined)
      worker.englishName = parsed.englishName || undefined;
    if (parsed.phone !== undefined) worker.phone = parsed.phone || undefined;
    if (parsed.category !== undefined) worker.category = parsed.category;
    if (parsed.status !== undefined) worker.status = parsed.status;
    if (parsed.registrationDate !== undefined)
      worker.registrationDate = parsed.registrationDate;
    if (parsed.notes !== undefined) worker.notes = parsed.notes || undefined;

    await worker.save();

    await recordActivityLog({
      session: auth.session,
      actionType: 'WORKER_UPDATED',
      entityType: 'Worker',
      entityId: String(worker._id),
      module: 'workforce',
      roleName: auth.roleName,
      req,
      previousValues: prevSnapshot,
      newValues: {
        workerCode: worker.workerCode,
        arabicName: worker.arabicName,
        englishName: worker.englishName,
        category: worker.category,
        status: worker.status,
        aliases: worker.aliases,
      },
    });

    return apiSuccess({ worker });
  } catch (err) {
    return handleRouteError(err, 'PATCH /api/workers/[id]');
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const resolved = await requirePermission(req, 'workforce.workers.delete');
    if ('errorResponse' in resolved) return resolved.errorResponse;
    const { auth } = resolved;

    await connectToDatabase();
    const { id } = await context.params;
    const worker = await WorkerModel.findById(id);
    if (!worker) return apiError('Worker not found.', 404);

    const [attCount, distCount] = await Promise.all([
      AttendanceModel.countDocuments({ workerId: worker._id }),
      DistributionAssignmentModel.countDocuments({ workerId: worker._id }),
    ]);

    if (attCount > 0 || distCount > 0) {
      return apiError(
        `Cannot permanently delete "${worker.arabicName}" because they have ${attCount} attendance and ${distCount} distribution historical record(s). Mark them Inactive instead to preserve company history.`,
        409,
        'HAS_HISTORICAL_RECORDS'
      );
    }

    await WorkerModel.deleteOne({ _id: worker._id });

    await recordActivityLog({
      session: auth.session,
      actionType: 'WORKER_DELETED',
      entityType: 'Worker',
      entityId: String(worker._id),
      module: 'workforce',
      roleName: auth.roleName,
      req,
      previousValues: {
        workerCode: worker.workerCode,
        arabicName: worker.arabicName,
      },
    });

    return apiSuccess({ deleted: true });
  } catch (err) {
    return handleRouteError(err, 'DELETE /api/workers/[id]');
  }
}
