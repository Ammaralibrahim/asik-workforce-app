import { NextRequest } from 'next/server';
import { connectToDatabase } from '@/lib/db/mongoose';
import { AttendanceModel } from '@/lib/db/models/Attendance';
import { DistributionAssignmentModel } from '@/lib/db/models/Distribution';
import { WorkerModel } from '@/lib/db/models/Worker';
import { requireAuthenticatedSession } from '@/lib/auth/session';
import { attendanceBulkSchema } from '@/lib/validation/schemas';
import { recordActivityLog } from '@/lib/audit';
import { apiError, apiSuccess, handleRouteError } from '@/lib/api-helpers';

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuthenticatedSession(req);
    if ('errorResponse' in auth) return auth.errorResponse;

    await connectToDatabase();
    const body = await req.json();
    const parsed = attendanceBulkSchema.parse(body);

    // Deduplicate payload by workerId
    const dedupMap = new Map<
      string,
      { workerId: string; status: 'present' | 'absent' | 'late'; arrivalTime?: string; notes?: string }
    >();
    for (const r of parsed.records) {
      dedupMap.set(r.workerId, r);
    }

    const workerIds = Array.from(dedupMap.keys());
    const validWorkers = await WorkerModel.find({ _id: { $in: workerIds } })
      .select('_id workerCode arabicName status')
      .lean();
    const validWorkerMap = new Map(validWorkers.map((w) => [String(w._id), w]));

    if (validWorkers.length === 0) {
      return apiError('No valid workers found in submitted attendance batch.', 400);
    }

    const existingRecords = await AttendanceModel.find({
      operationalDate: parsed.operationalDate,
      workerId: { $in: workerIds },
    });
    const existingByWorker = new Map(
      existingRecords.map((e) => [String(e.workerId), e])
    );

    let createdCount = 0;
    let updatedCount = 0;
    let skippedDuplicates = 0;
    const inactiveWarnings: string[] = [];

    for (const [wId, item] of dedupMap) {
      const worker = validWorkerMap.get(wId);
      if (!worker) continue;

      if (worker.status === 'inactive') {
        inactiveWarnings.push(`${worker.arabicName} (${worker.workerCode})`);
      }

      const existing = existingByWorker.get(wId);
      if (existing) {
        if (!parsed.replaceExisting) {
          skippedDuplicates++;
          continue;
        }
        existing.workerNameSnapshot = worker.arabicName;
        existing.status = item.status;
        existing.arrivalTime = item.arrivalTime || existing.arrivalTime;
        existing.notes = item.notes || existing.notes;
        existing.source = parsed.source;
        existing.version += 1;
        await existing.save();

        if (item.status === 'absent') {
          await DistributionAssignmentModel.deleteOne({
            operationalDate: parsed.operationalDate,
            workerId: worker._id,
          });
        }
        updatedCount++;
      } else {
        await AttendanceModel.create({
          operationalDate: parsed.operationalDate,
          workerId: worker._id,
          workerNameSnapshot: worker.arabicName,
          status: item.status,
          arrivalTime: item.arrivalTime || undefined,
          source: parsed.source,
          notes: item.notes || undefined,
          version: 1,
        });
        createdCount++;
      }
    }

    await recordActivityLog({
      session: auth.session,
      actionType: 'ATTENDANCE_BULK_COMMITTED',
      entityType: 'Attendance',
      entityId: parsed.operationalDate,
      operationalDate: parsed.operationalDate,
      newValues: {
        source: parsed.source,
        createdCount,
        updatedCount,
        skippedDuplicates,
        replaceExisting: parsed.replaceExisting,
      },
    });

    return apiSuccess(
      {
        operationalDate: parsed.operationalDate,
        createdCount,
        updatedCount,
        skippedDuplicates,
        inactiveWarnings,
      },
      201
    );
  } catch (err) {
    return handleRouteError(err, 'POST /api/attendance/bulk');
  }
}
