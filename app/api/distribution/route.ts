import { NextRequest } from 'next/server';
import { connectToDatabase, withDatabaseRetry } from '@/lib/db/mongoose';
import { AttendanceModel } from '@/lib/db/models/Attendance';
import {
  DistributionAssignmentModel,
  DistributionGroupModel,
} from '@/lib/db/models/Distribution';
import { requirePermission } from '@/lib/rbac/engine';
import { evaluateDistributionInvariants } from '@/lib/distribution-rules';
import { getDamascusToday, isValidDateString } from '@/lib/timezone';
import { apiError, apiSuccess, handleRouteError, withTimedRoute } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withTimedRoute(req, 'GET /api/distribution', async () => {
    try {
    const resolved = await requirePermission(req, [
      'workforce.distribution.view',
      'workforce.distribution.manage',
      'reports.center.view',
      'reports.center.preview',
      'reports.center.generate',
    ]);
    if ('errorResponse' in resolved) return resolved.errorResponse;

    await connectToDatabase();
    const { searchParams } = new URL(req.url);
    const date = searchParams.get('date') || getDamascusToday();
    if (!isValidDateString(date)) {
      return apiError('Invalid operational date (expected YYYY-MM-DD).', 400);
    }

    const [attendanceRows, groups, assignments] = await withDatabaseRetry(() =>
      Promise.all([
        AttendanceModel.find({
          operationalDate: date,
          status: { $in: ['present', 'late'] },
        })
          .populate('workerId', 'workerCode arabicName englishName category status phone')
          .lean(),
        DistributionGroupModel.find({ operationalDate: date })
          .sort({ sortOrder: 1, createdAt: 1 })
          .lean(),
        DistributionAssignmentModel.find({ operationalDate: date }).lean(),
      ])
    );

    const presentWorkersMap = new Map<
      string,
      {
        _id: string;
        workerCode: string;
        arabicName: string;
        englishName?: string;
        category: string;
        status: 'active' | 'inactive';
        attendanceStatus: 'present' | 'late';
        arrivalTime?: string;
      }
    >();

    for (const att of attendanceRows) {
      const w = att.workerId as unknown as {
        _id: unknown;
        workerCode: string;
        arabicName: string;
        englishName?: string;
        category: string;
        status: 'active' | 'inactive';
      } | null;
      if (!w) continue;
      const wId = String(w._id);
      presentWorkersMap.set(wId, {
        _id: wId,
        workerCode: w.workerCode,
        arabicName: w.arabicName,
        englishName: w.englishName,
        category: w.category,
        status: w.status,
        attendanceStatus: att.status as 'present' | 'late',
        arrivalTime: att.arrivalTime,
      });
    }

    const validation = evaluateDistributionInvariants({
      presentWorkerIds: Array.from(presentWorkersMap.keys()),
      assignments: assignments.map((a) => ({
        _id: String(a._id),
        workerId: String(a.workerId),
        groupId: String(a.groupId),
      })),
      validGroupIds: new Set(groups.map((g) => String(g._id))),
    });

    const assignmentByWorker = new Map(
      assignments.map((a) => [String(a.workerId), a])
    );

    const groupsWithWorkers = groups.map((g) => {
      const gId = String(g._id);
      const assigned = assignments
        .filter((a) => String(a.groupId) === gId)
        .map((a) => {
          const w = presentWorkersMap.get(String(a.workerId));
          return w
            ? {
                ...w,
                assignmentId: String(a._id),
                assignedAt: a.assignedAt,
                assignmentNotes: a.notes || '',
              }
            : null;
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      return {
        _id: gId,
        operationalDate: g.operationalDate,
        name: g.name,
        responsiblePerson: g.responsiblePerson,
        notes: g.notes || '',
        sortOrder: g.sortOrder,
        workers: assigned,
      };
    });

    const undistributedWorkers = Array.from(presentWorkersMap.values()).filter(
      (w) => !assignmentByWorker.has(w._id)
    );

    return apiSuccess({
      operationalDate: date,
      groups: groupsWithWorkers,
      undistributedWorkers,
      summary: {
        presentCount: validation.presentCount,
        distributedCount: validation.distributedCount,
        undistributedCount: validation.undistributedCount,
        groupCount: groups.length,
        invariantValid: validation.invariantValid,
        duplicateWorkerIds: validation.duplicateWorkerIds,
        assignmentsWithoutPresentAttendance:
          validation.assignmentsWithoutPresentAttendance,
      },
    });
    } catch (err) {
      return handleRouteError(err, 'GET /api/distribution');
    }
  });
}
