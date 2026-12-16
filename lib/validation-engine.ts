import { withDatabaseRetry } from '@/lib/db/mongoose';
import { WorkerModel } from '@/lib/db/models/Worker';
import { AttendanceModel } from '@/lib/db/models/Attendance';
import {
  DistributionAssignmentModel,
  DistributionGroupModel,
} from '@/lib/db/models/Distribution';
import { MachineryDailyRecordModel, MachineryModel } from '@/lib/db/models/Machinery';
import { MachineryTimesheetModel } from '@/lib/db/models/MachineryTimesheet';
import { evaluateDistributionInvariants } from '@/lib/distribution-rules';
import { getWeekDates } from '@/lib/timezone';
import type { ValidationIssue } from '@/types/domain';

export interface ValidationWorkerSlice {
  _id: unknown;
  workerCode: string;
  arabicName: string;
  normalizedArabicName: string;
  status: string;
}

export interface ValidationAttendanceSlice {
  _id: unknown;
  workerId: unknown;
  status: string;
}

export interface ValidationGroupSlice {
  _id: unknown;
}

export interface ValidationAssignmentSlice {
  _id: unknown;
  workerId: unknown;
  groupId: unknown;
}

export interface ValidationMachinerySlice {
  _id: unknown;
  machineryCode: string;
  name: string;
  status: string;
}

export interface ValidationMachineryDailySlice {
  _id: unknown;
  machineryId: unknown;
  machineryNameSnapshot?: string;
  dailyStatus: string;
  isComplete: boolean;
  validationNote?: string;
}

export interface ValidationTimesheetSlice {
  _id: unknown;
  timesheetCode: string;
  machineryName: string;
  dailyRows: Array<{
    dailyStatus: string;
    isComplete: boolean;
  }>;
}

export interface PreloadedValidationInputs {
  workers?: ValidationWorkerSlice[];
  attendanceRows?: ValidationAttendanceSlice[];
  groups?: ValidationGroupSlice[];
  assignments?: ValidationAssignmentSlice[];
  machines?: ValidationMachinerySlice[];
  machineryDailyRows?: ValidationMachineryDailySlice[];
  weekTimesheets?: ValidationTimesheetSlice[];
}

export async function runOperationalValidation(
  operationalDate: string,
  preloaded?: PreloadedValidationInputs
): Promise<ValidationIssue[]> {
  const issues: ValidationIssue[] = [];
  const { weekStartDate } = getWeekDates(operationalDate);

  const [
    workers,
    attendanceRows,
    groups,
    assignments,
    machines,
    machineryDailyRows,
    weekTimesheets,
  ] = await withDatabaseRetry(() =>
    Promise.all([
      preloaded?.workers
        ? Promise.resolve(preloaded.workers)
        : WorkerModel.find({ mergedIntoId: { $exists: false } })
            .select('_id workerCode arabicName normalizedArabicName status')
            .lean(),
      preloaded?.attendanceRows
        ? Promise.resolve(preloaded.attendanceRows)
        : AttendanceModel.find({ operationalDate })
            .select('_id workerId status')
            .lean(),
      preloaded?.groups
        ? Promise.resolve(preloaded.groups)
        : DistributionGroupModel.find({ operationalDate })
            .select('_id')
            .lean(),
      preloaded?.assignments
        ? Promise.resolve(preloaded.assignments)
        : DistributionAssignmentModel.find({ operationalDate })
            .select('_id workerId groupId')
            .lean(),
      preloaded?.machines
        ? Promise.resolve(preloaded.machines)
        : MachineryModel.find()
            .select('_id machineryCode name status')
            .lean(),
      preloaded?.machineryDailyRows
        ? Promise.resolve(preloaded.machineryDailyRows)
        : MachineryDailyRecordModel.find({ operationalDate })
            .select('_id machineryId machineryNameSnapshot dailyStatus isComplete validationNote')
            .lean(),
      preloaded?.weekTimesheets
        ? Promise.resolve(preloaded.weekTimesheets)
        : MachineryTimesheetModel.find({ weekStartDate })
            .select('_id timesheetCode machineryName dailyRows.dailyStatus dailyRows.isComplete')
            .lean(),
    ])
  );

  const workerMap = new Map(workers.map((w) => [String(w._id), w]));

  // 1. Detect duplicate normalized worker names in registry
  const nameBuckets = new Map<string, ValidationWorkerSlice[]>();
  for (const w of workers) {
    const bucket = nameBuckets.get(w.normalizedArabicName) ?? [];
    bucket.push(w);
    nameBuckets.set(w.normalizedArabicName, bucket);
  }
  for (const [, list] of nameBuckets) {
    if (list.length > 1) {
      issues.push({
        id: `dup-worker-${list.map((x) => x.workerCode).join('-')}`,
        module: 'workers',
        severity: 'warning',
        title: 'Potential duplicate worker records',
        description: `${list.length} workers share the normalized Arabic name "${list[0].arabicName}" (${list
          .map((x) => x.workerCode)
          .join(', ')}).`,
        relatedLabel: list[0].arabicName,
        suggestedResolution:
          'Review these records in Workers Management and use Safe Merge if they represent the same person.',
        actionHref: '/workers',
      });
    }
  }

  // 2. Inactive workers recorded in attendance
  for (const att of attendanceRows) {
    const worker = workerMap.get(String(att.workerId));
    if (!worker) {
      issues.push({
        id: `orphan-att-${att._id}`,
        module: 'attendance',
        severity: 'error',
        title: 'Attendance references missing worker',
        description: `Attendance record ${att._id} references a worker ID that no longer exists.`,
        relatedRecordId: String(att._id),
        suggestedResolution: 'Remove or reassign this attendance record.',
        actionHref: '/attendance',
      });
    } else if (worker.status === 'inactive') {
      issues.push({
        id: `inactive-att-${att._id}`,
        module: 'attendance',
        severity: 'warning',
        title: 'Inactive worker marked in attendance',
        description: `${worker.arabicName} (${worker.workerCode}) has status Inactive in Workers Registry but appears in ${operationalDate} attendance.`,
        relatedRecordId: String(worker._id),
        relatedLabel: worker.arabicName,
        suggestedResolution:
          'Verify whether the worker has returned to active duty or update attendance.',
        actionHref: '/attendance',
      });
    }
  }

  // 3. Distribution invariant checks
  const presentIds = attendanceRows
    .filter((a) => a.status === 'present' || a.status === 'late')
    .map((a) => String(a.workerId));

  const distEval = evaluateDistributionInvariants({
    presentWorkerIds: presentIds,
    assignments: assignments.map((a) => ({
      _id: String(a._id),
      workerId: String(a.workerId),
      groupId: String(a.groupId),
    })),
    validGroupIds: new Set(groups.map((g) => String(g._id))),
  });

  if (distEval.assignmentsWithoutPresentAttendance.length > 0) {
    issues.push({
      id: `dist-no-att-${operationalDate}`,
      module: 'distribution',
      severity: 'error',
      title: 'Distribution without Present attendance',
      description: `${distEval.assignmentsWithoutPresentAttendance.length} worker(s) are assigned to distribution groups without being Present/Late in today's attendance.`,
      suggestedResolution:
        'Remove invalid assignments in Distribution or update Attendance first.',
      actionHref: '/distribution',
    });
  }

  if (distEval.duplicateWorkerIds.length > 0) {
    issues.push({
      id: `dist-dup-${operationalDate}`,
      module: 'distribution',
      severity: 'error',
      title: 'Duplicate daily distribution assignment',
      description: `${distEval.duplicateWorkerIds.length} worker(s) have multiple assignments on ${operationalDate}.`,
      suggestedResolution: 'Remove duplicate assignments in Distribution.',
      actionHref: '/distribution',
    });
  }

  if (distEval.undistributedCount > 0) {
    issues.push({
      id: `dist-undistributed-${operationalDate}`,
      module: 'distribution',
      severity: 'warning',
      title: 'Undistributed present workers remaining',
      description: `${distEval.undistributedCount} of ${distEval.presentCount} present workers are not yet assigned to an engineer or group.`,
      suggestedResolution:
        'Open Distribution to assign remaining workers to groups before finalizing reports.',
      actionHref: '/distribution',
    });
  }

  // 4. Machinery daily validation
  const machineMap = new Map(machines.map((m) => [String(m._id), m]));
  for (const rec of machineryDailyRows) {
    const machine = machineMap.get(String(rec.machineryId));
    const displayName = rec.machineryNameSnapshot || machine?.name || 'Unknown machine';
    if (rec.dailyStatus === 'working' && !rec.isComplete) {
      issues.push({
        id: `mach-incomplete-${rec._id}`,
        module: 'machinery',
        severity: 'error',
        title: 'Incomplete working-hours record',
        description: `${displayName} (${machine?.machineryCode ?? ''}) on ${operationalDate}: ${rec.validationNote || 'Missing Entry, Exit, or Break 2 time.'}`,
        relatedRecordId: String(rec._id),
        relatedLabel: displayName,
        suggestedResolution:
          'Enter complete Entry / Exit (and both Break times if a break was taken) in the Machinery Sheet.',
        actionHref: '/machinery',
      });
    }
    if (machine && machine.status === 'inactive' && rec.dailyStatus === 'working') {
      issues.push({
        id: `mach-inactive-working-${rec._id}`,
        module: 'machinery',
        severity: 'warning',
        title: 'Inactive machine logged as Working',
        description: `${displayName} (${machine.machineryCode}) has permanent status Inactive in registry.`,
        relatedRecordId: String(machine._id),
        relatedLabel: displayName,
        suggestedResolution: 'Update permanent machinery status or verify daily log.',
        actionHref: '/machinery',
      });
    }
  }

  // 5. Weekly timesheet completeness check for active machines in current week
  for (const ts of weekTimesheets) {
    const incompleteDays = ts.dailyRows.filter(
      (r) => r.dailyStatus === 'working' && !r.isComplete
    ).length;
    if (incompleteDays > 0) {
      issues.push({
        id: `ts-incomplete-${ts._id}`,
        module: 'timesheets',
        severity: 'warning',
        title: 'Timesheet contains incomplete working days',
        description: `Weekly timesheet ${ts.timesheetCode} (${ts.machineryName}) has ${incompleteDays} working day(s) missing time bounds.`,
        relatedRecordId: String(ts._id),
        relatedLabel: ts.timesheetCode,
        suggestedResolution:
          'Complete the daily machinery records and regenerate the weekly timesheet.',
        actionHref: '/machinery',
      });
    }
  }

  return issues;
}
