import { NextRequest } from 'next/server';
import { connectToDatabase, withDatabaseRetry } from '@/lib/db/mongoose';
import { AttendanceModel } from '@/lib/db/models/Attendance';
import { WorkerModel } from '@/lib/db/models/Worker';
import { DistributionAssignmentModel } from '@/lib/db/models/Distribution';
import { requirePermission } from '@/lib/rbac/engine';
import { attendanceCreateSchema } from '@/lib/validation/schemas';
import { getDamascusToday, isValidDateString } from '@/lib/timezone';
import { recordActivityLog } from '@/lib/audit';
import { apiError, apiSuccess, handleRouteError, withTimedRoute } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withTimedRoute(req, 'GET /api/attendance', async () => {
    try {
    const resolved = await requirePermission(req, [
      'workforce.attendance.view',
      'workforce.distribution.view',
      'workforce.distribution.manage',
    ]);
    if ('errorResponse' in resolved) return resolved.errorResponse;

    await connectToDatabase();
    const { searchParams } = new URL(req.url);
    const date = searchParams.get('date') || getDamascusToday();
    if (!isValidDateString(date)) {
      return apiError('Invalid operational date (expected YYYY-MM-DD).', 400);
    }

    const statusFilter = searchParams.get('status')?.trim();
    const search = searchParams.get('search')?.trim().toLowerCase();

    const [records, distributedAssignments] = await withDatabaseRetry(() =>
      Promise.all([
        AttendanceModel.find({ operationalDate: date })
          .populate(
            'workerId',
            'workerCode arabicName englishName category status aliases phone'
          )
          .sort({ createdAt: -1 })
          .lean(),
        DistributionAssignmentModel.find({ operationalDate: date })
          .populate('groupId', 'name responsiblePerson')
          .lean(),
      ])
    );

    const distMap = new Map(
      distributedAssignments.map((d) => [String(d.workerId), d])
    );

    const enriched = records
      .map((rec) => {
        const w = rec.workerId as unknown as {
          _id: unknown;
          workerCode: string;
          arabicName: string;
          englishName?: string;
          category: string;
          status: 'active' | 'inactive';
        } | null;
        const wId = w ? String(w._id) : String(rec.workerId);
        const dist = distMap.get(wId);
        const distGroup = dist?.groupId as unknown as
          | { _id: unknown; name: string; responsiblePerson: string }
          | undefined;

        return {
          _id: String(rec._id),
          operationalDate: rec.operationalDate,
          workerId: wId,
          workerNameSnapshot: rec.workerNameSnapshot || w?.arabicName || '',
          worker: w
            ? {
                _id: wId,
                workerCode: w.workerCode,
                arabicName: w.arabicName,
                englishName: w.englishName,
                category: w.category,
                status: w.status,
              }
            : null,
          status: rec.status,
          arrivalTime: rec.arrivalTime || '',
          departureTime: rec.departureTime || '',
          source: rec.source,
          notes: rec.notes || '',
          version: rec.version,
          isDistributed: Boolean(dist),
          distributionGroupName: distGroup?.name || null,
          distributionResponsible: distGroup?.responsiblePerson || null,
          createdAt: rec.createdAt,
          updatedAt: rec.updatedAt,
        };
      })
      .filter((row) => {
        if (statusFilter && statusFilter !== 'all' && row.status !== statusFilter) {
          return false;
        }
        if (search) {
          const code = row.worker?.workerCode?.toLowerCase() || '';
          const ar = row.worker?.arabicName?.toLowerCase() || '';
          const en = row.worker?.englishName?.toLowerCase() || '';
          if (!code.includes(search) && !ar.includes(search) && !en.includes(search)) {
            return false;
          }
        }
        return true;
      });

    const summary = {
      totalRecorded: records.length,
      present: records.filter((r) => r.status === 'present').length,
      late: records.filter((r) => r.status === 'late').length,
      absent: records.filter((r) => r.status === 'absent').length,
      presentOrLate: records.filter(
        (r) => r.status === 'present' || r.status === 'late'
      ).length,
      distributedCount: distributedAssignments.length,
    };

    return apiSuccess({
      operationalDate: date,
      records: enriched,
      summary,
    });
    } catch (err) {
      return handleRouteError(err, 'GET /api/attendance');
    }
  });
}

export async function POST(req: NextRequest) {
  return withTimedRoute(req, 'POST /api/attendance', async () => {
    try {
    const resolved = await requirePermission(req, 'workforce.attendance.create');
    if ('errorResponse' in resolved) return resolved.errorResponse;
    const { auth } = resolved;

    await connectToDatabase();
    const body = await req.json();
    const parsed = attendanceCreateSchema.parse(body);

    const worker = await WorkerModel.findById(parsed.workerId).lean();
    if (!worker) {
      return apiError('Referenced worker does not exist.', 404);
    }

    const existing = await AttendanceModel.findOne({
      operationalDate: parsed.operationalDate,
      workerId: worker._id,
    }).lean();
    if (existing) {
      return apiError(
        `Duplicate attendance prevented: ${worker.arabicName} (${worker.workerCode}) already has an attendance record for ${parsed.operationalDate}.`,
        409,
        'DUPLICATE_ATTENDANCE'
      );
    }

    const record = await AttendanceModel.create({
      operationalDate: parsed.operationalDate,
      workerId: worker._id,
      workerNameSnapshot: worker.arabicName,
      status: parsed.status,
      arrivalTime: parsed.arrivalTime || undefined,
      departureTime: parsed.departureTime || undefined,
      source: parsed.source,
      notes: parsed.notes || undefined,
      version: 1,
    });

    await recordActivityLog({
      session: auth.session,
      actionType: 'ATTENDANCE_CREATED',
      entityType: 'Attendance',
      entityId: String(record._id),
      module: 'workforce',
      roleName: auth.roleName,
      operationalDate: parsed.operationalDate,
      req,
      newValues: {
        workerCode: worker.workerCode,
        arabicName: worker.arabicName,
        status: record.status,
        source: record.source,
      },
    });

    return apiSuccess(
      {
        record,
        inactiveWorkerWarning:
          worker.status === 'inactive'
            ? `${worker.arabicName} is currently marked Inactive in Workers Registry.`
            : null,
      },
      201
    );
    } catch (err) {
      return handleRouteError(err, 'POST /api/attendance');
    }
  });
}
