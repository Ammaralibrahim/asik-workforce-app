import { NextRequest } from 'next/server';
import { connectToDatabase } from '@/lib/db/mongoose';
import { requirePermission } from '@/lib/rbac/engine';
import { AttendanceModel } from '@/lib/db/models/Attendance';
import {
  DistributionAssignmentModel,
  DistributionGroupModel,
} from '@/lib/db/models/Distribution';
import { MachineryDailyRecordModel, MachineryModel } from '@/lib/db/models/Machinery';
import { ActivityLogModel } from '@/lib/db/models/ActivityLog';
import { GeneratedReportModel } from '@/lib/db/models/GeneratedReport';
import { WorkerModel } from '@/lib/db/models/Worker';
import { evaluateDistributionInvariants } from '@/lib/distribution-rules';
import { runOperationalValidation } from '@/lib/validation-engine';
import {
  getDamascusToday,
  isValidDateString,
  shiftDateString,
} from '@/lib/timezone';
import { apiError, apiSuccess, handleRouteError } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const resolved = await requirePermission(req, 'dashboard.overview.view');
    if ('errorResponse' in resolved) return resolved.errorResponse;
    const { auth } = resolved;

    await connectToDatabase();
    const { searchParams } = new URL(req.url);
    const date = searchParams.get('date') || getDamascusToday();
    if (!isValidDateString(date)) {
      return apiError('Invalid operational date.', 400);
    }

    const prevDate = shiftDateString(date, -1);
    const canViewAudit = auth.permissionSet.has('audit.logs.view');
    const canViewReports = auth.permissionSet.has('reports.center.view');

    const [
      totalActiveWorkers,
      attendanceToday,
      attendancePrev,
      groupsToday,
      assignmentsToday,
      assignmentsPrev,
      activeMachines,
      machineryDailyToday,
      machineryDailyPrev,
      recentActivity,
      recentReports,
      validationIssues,
    ] = await Promise.all([
      WorkerModel.countDocuments({ status: 'active', mergedIntoId: { $exists: false } }),
      AttendanceModel.find({ operationalDate: date }).lean(),
      AttendanceModel.find({ operationalDate: prevDate }).lean(),
      DistributionGroupModel.find({ operationalDate: date }).sort({ sortOrder: 1 }).lean(),
      DistributionAssignmentModel.find({ operationalDate: date }).lean(),
      DistributionAssignmentModel.find({ operationalDate: prevDate }).lean(),
      MachineryModel.find({ status: { $ne: 'inactive' } }).lean(),
      MachineryDailyRecordModel.find({ operationalDate: date })
        .populate('machineryId', 'machineryCode name owningCompany category')
        .lean(),
      MachineryDailyRecordModel.find({ operationalDate: prevDate }).lean(),
      canViewAudit
        ? ActivityLogModel.find().sort({ timestamp: -1 }).limit(8).lean()
        : Promise.resolve([]),
      canViewReports
        ? GeneratedReportModel.find()
            .select('_id reportType title format operationalDate fileName recordCount generatedByName createdAt')
            .sort({ createdAt: -1 })
            .limit(6)
            .lean()
        : Promise.resolve([]),
      runOperationalValidation(date),
    ]);

    const presentToday = attendanceToday.filter(
      (a) => a.status === 'present' || a.status === 'late'
    );
    const absentToday = attendanceToday.filter((a) => a.status === 'absent');
    const lateToday = attendanceToday.filter((a) => a.status === 'late');

    const presentPrev = attendancePrev.filter(
      (a) => a.status === 'present' || a.status === 'late'
    );

    const distEval = evaluateDistributionInvariants({
      presentWorkerIds: presentToday.map((a) => String(a.workerId)),
      assignments: assignmentsToday.map((a) => ({
        _id: String(a._id),
        workerId: String(a.workerId),
        groupId: String(a.groupId),
      })),
      validGroupIds: new Set(groupsToday.map((g) => String(g._id))),
    });

    const uniqueResponsiblePersons = new Set(
      groupsToday.map((g) => g.responsiblePerson.trim()).filter(Boolean)
    );

    // Group breakdown
    const groupCounts = new Map<string, number>();
    for (const a of assignmentsToday) {
      const gid = String(a.groupId);
      groupCounts.set(gid, (groupCounts.get(gid) ?? 0) + 1);
    }
    const distributionSummary = groupsToday.map((g) => ({
      groupId: String(g._id),
      groupName: g.name,
      responsiblePerson: g.responsiblePerson,
      workerCount: groupCounts.get(String(g._id)) ?? 0,
    }));

    // Machinery calculations
    const workingRecords = machineryDailyToday.filter((r) => r.dailyStatus === 'working');
    const notWorkingRecords = machineryDailyToday.filter(
      (r) => r.dailyStatus === 'not_working' || r.dailyStatus === 'maintenance' || r.dailyStatus === 'standby'
    );
    const totalMachineryMinutes = workingRecords.reduce(
      (sum, r) => sum + (r.isComplete && r.netWorkingMinutes ? r.netWorkingMinutes : 0),
      0
    );

    const prevWorkingMinutes = machineryDailyPrev
      .filter((r) => r.dailyStatus === 'working' && r.isComplete && r.netWorkingMinutes)
      .reduce((sum, r) => sum + (r.netWorkingMinutes ?? 0), 0);

    return apiSuccess({
      operationalDate: date,
      previousDate: prevDate,
      hasPreviousDayData:
        attendancePrev.length > 0 ||
        assignmentsPrev.length > 0 ||
        machineryDailyPrev.length > 0,
      stats: {
        totalActiveWorkersInRegistry: totalActiveWorkers,
        totalWorkersPresent: distEval.presentCount,
        totalWorkersAbsent: absentToday.length,
        totalWorkersLate: lateToday.length,
        totalWorkersDistributed: distEval.distributedCount,
        undistributedWorkers: distEval.undistributedCount,
        totalEngineers: uniqueResponsiblePersons.size,
        totalActiveMachinery: activeMachines.length,
        machineryWorking: workingRecords.length,
        machineryNotWorking: notWorkingRecords.length,
        totalMachineryMinutes,
      },
      comparisons: {
        presentDelta:
          attendancePrev.length > 0 ? distEval.presentCount - presentPrev.length : null,
        distributedDelta:
          assignmentsPrev.length > 0
            ? distEval.distributedCount - assignmentsPrev.length
            : null,
        machineryMinutesDelta:
          machineryDailyPrev.length > 0
            ? totalMachineryMinutes - prevWorkingMinutes
            : null,
      },
      attendanceOverview: {
        totalRecorded: attendanceToday.length,
        presentCount: presentToday.filter((a) => a.status === 'present').length,
        lateCount: lateToday.length,
        absentCount: absentToday.length,
        bySource: {
          manual: attendanceToday.filter((a) => a.source === 'manual').length,
          whatsapp: attendanceToday.filter((a) => a.source === 'whatsapp').length,
          excel: attendanceToday.filter((a) => a.source === 'excel').length,
        },
      },
      distributionSummary,
      machineryOverview: {
        loggedToday: machineryDailyToday.length,
        workingCount: workingRecords.length,
        notWorkingCount: machineryDailyToday.filter((r) => r.dailyStatus === 'not_working')
          .length,
        maintenanceCount: machineryDailyToday.filter((r) => r.dailyStatus === 'maintenance')
          .length,
        standbyCount: machineryDailyToday.filter((r) => r.dailyStatus === 'standby').length,
        incompleteWorkingCount: workingRecords.filter((r) => !r.isComplete).length,
      },
      validationIssues,
      recentActivity,
      recentReports,
    });
  } catch (err) {
    return handleRouteError(err, 'GET /api/dashboard');
  }
}
