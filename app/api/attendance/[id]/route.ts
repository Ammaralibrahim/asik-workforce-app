import { NextRequest } from 'next/server';
import { connectToDatabase } from '@/lib/db/mongoose';
import { AttendanceModel } from '@/lib/db/models/Attendance';
import { DistributionAssignmentModel } from '@/lib/db/models/Distribution';
import { requirePermission } from '@/lib/rbac/engine';
import { attendanceUpdateSchema } from '@/lib/validation/schemas';
import { recordActivityLog } from '@/lib/audit';
import { apiError, apiSuccess, handleRouteError } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const resolved = await requirePermission(req, 'workforce.attendance.update');
    if ('errorResponse' in resolved) return resolved.errorResponse;
    const { auth } = resolved;

    await connectToDatabase();
    const { id } = await context.params;
    const body = await req.json();
    const parsed = attendanceUpdateSchema.parse(body);

    const record = await AttendanceModel.findById(id);
    if (!record) {
      return apiError('Attendance record not found.', 404);
    }

    if (
      parsed.expectedVersion !== undefined &&
      record.version !== parsed.expectedVersion
    ) {
      return apiError(
        'Sync conflict: this attendance record was modified on the server since your draft was created.',
        409,
        'SYNC_CONFLICT'
      );
    }

    const prevSnapshot = {
      status: record.status,
      arrivalTime: record.arrivalTime,
      departureTime: record.departureTime,
      notes: record.notes,
    };

    if (parsed.status !== undefined) record.status = parsed.status;
    if (parsed.arrivalTime !== undefined)
      record.arrivalTime = parsed.arrivalTime || undefined;
    if (parsed.departureTime !== undefined)
      record.departureTime = parsed.departureTime || undefined;
    if (parsed.notes !== undefined) record.notes = parsed.notes || undefined;
    record.version += 1;

    await record.save();

    // Enforce invariant: if worker is no longer Present/Late, remove same-day distribution assignment
    let removedDistribution = false;
    if (record.status === 'absent') {
      const del = await DistributionAssignmentModel.deleteOne({
        operationalDate: record.operationalDate,
        workerId: record.workerId,
      });
      removedDistribution = del.deletedCount > 0;
    }

    await recordActivityLog({
      session: auth.session,
      actionType: 'ATTENDANCE_UPDATED',
      entityType: 'Attendance',
      entityId: String(record._id),
      module: 'workforce',
      roleName: auth.roleName,
      operationalDate: record.operationalDate,
      req,
      previousValues: prevSnapshot,
      newValues: {
        status: record.status,
        arrivalTime: record.arrivalTime,
        departureTime: record.departureTime,
        notes: record.notes,
        removedDistribution,
      },
    });

    return apiSuccess({ record, removedDistribution });
  } catch (err) {
    return handleRouteError(err, 'PATCH /api/attendance/[id]');
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const resolved = await requirePermission(req, 'workforce.attendance.delete');
    if ('errorResponse' in resolved) return resolved.errorResponse;
    const { auth } = resolved;

    await connectToDatabase();
    const { id } = await context.params;
    const record = await AttendanceModel.findById(id);
    if (!record) return apiError('Attendance record not found.', 404);

    // Clean up any distribution assignment on that operational date for this worker
    const distDel = await DistributionAssignmentModel.deleteOne({
      operationalDate: record.operationalDate,
      workerId: record.workerId,
    });

    await AttendanceModel.deleteOne({ _id: record._id });

    await recordActivityLog({
      session: auth.session,
      actionType: 'ATTENDANCE_DELETED',
      entityType: 'Attendance',
      entityId: String(record._id),
      module: 'workforce',
      roleName: auth.roleName,
      operationalDate: record.operationalDate,
      req,
      previousValues: {
        workerId: String(record.workerId),
        status: record.status,
        removedDistribution: distDel.deletedCount > 0,
      },
    });

    return apiSuccess({
      deleted: true,
      removedDistribution: distDel.deletedCount > 0,
    });
  } catch (err) {
    return handleRouteError(err, 'DELETE /api/attendance/[id]');
  }
}
