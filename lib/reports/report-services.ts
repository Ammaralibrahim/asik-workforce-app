import { evaluateDistributionInvariants } from '@/lib/distribution-rules';
import {
  formatMinutesToDecimalHours,
  formatMinutesToHHMM,
} from '@/lib/machinery-calc';
import { formatDayLabel, getWeekDates } from '@/lib/timezone';
import type {
  AttendanceStatusFilter,
  DistributionStatusFilter,
} from '@/types/domain';
import type {
  ReportDataset,
  ReportExceptionItem,
  ReportGroupedSection,
} from './types';

export interface ReportBaseContext {
  reportType: string;
  companyName: string;
  projectName: string;
  shiftName: string;
  operationalDate: string;
  dateRangeEnd?: string;
  generatedAtText: string;
  preparedBy: string;
  dataRevision?: string;
}

export interface WorkerFixture {
  _id: string;
  workerCode: string;
  arabicName: string;
  normalizedArabicName?: string;
  category: string;
  status: 'active' | 'inactive';
}

export interface AttendanceFixture {
  _id: string;
  operationalDate: string;
  workerId: string;
  workerNameSnapshot?: string;
  status: 'present' | 'absent' | 'late';
  arrivalTime?: string;
  source: 'manual' | 'whatsapp' | 'excel';
  notes?: string;
}

export interface DistributionGroupFixture {
  _id: string;
  operationalDate: string;
  name: string;
  responsiblePerson: string;
  notes?: string;
  sortOrder: number;
}

export interface DistributionAssignmentFixture {
  _id: string;
  operationalDate: string;
  workerId: string;
  workerNameSnapshot?: string;
  groupId: string;
  notes?: string;
}

export interface MachineryFixture {
  _id: string;
  machineryCode: string;
  name: string;
  owningCompany: string;
  category: string;
  driverName?: string;
  defaultOperatorName?: string;
  status: 'active' | 'inactive' | 'maintenance';
}

export interface MachineryDailyFixture {
  _id: string;
  operationalDate: string;
  machineryId: string;
  machineryNameSnapshot?: string;
  owningCompanySnapshot?: string;
  driverNameSnapshot?: string;
  sessionNumber: number;
  dailyStatus: 'working' | 'not_working' | 'maintenance' | 'standby';
  entryTime?: string;
  break1Time?: string;
  break2Time?: string;
  exitTime?: string;
  startTime?: string;
  endTime?: string;
  breakMinutes: number;
  netWorkingMinutes: number | null;
  isComplete: boolean;
  validationNote?: string;
  operatorName?: string;
  notes?: string;
}

export function isSupervisionCategory(category: string): boolean {
  const c = category.trim().toLowerCase();
  if (!c) return false;
  return (
    c.includes('engineer') ||
    c.includes('foreman') ||
    c.includes('supervisor') ||
    c.includes('safety') ||
    c.includes('مهندس') ||
    c.includes('مشرف') ||
    c.includes('مراقب') ||
    c.includes('سلامة')
  );
}

function summarizeCategories(categories: string[]): string {
  if (categories.length === 0) return '—';
  const counts = new Map<string, number>();
  for (const cat of categories) {
    const key = cat.trim() || 'Unspecified';
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([k, v]) => `${k}: ${v}`)
    .join(' · ');
}

/**
 * Pure deterministic builder for the primary Daily Workforce Distribution Report.
 * Ensures Executive Summary (Section B), Worker Details (Section C),
 * Group/Responsible Person Summary (Section D), and Exceptions (Section E)
 * reconcile strictly from the same snapshot.
 */
export function computeDailyDistributionReport(params: {
  base: ReportBaseContext;
  workers: WorkerFixture[];
  attendance: AttendanceFixture[];
  groups: DistributionGroupFixture[];
  assignments: DistributionAssignmentFixture[];
  filters?: {
    responsiblePerson?: string;
    attendanceStatus?: AttendanceStatusFilter;
    distributionStatus?: DistributionStatusFilter;
  };
}): ReportDataset {
  const workerMap = new Map(params.workers.map((w) => [w._id, w]));
  const groupMap = new Map(params.groups.map((g) => [g._id, g]));

  // Deduplicate attendance by workerId while detecting unexpected duplicates
  const attendanceByWorker = new Map<string, AttendanceFixture>();
  const duplicateAttendanceWorkerIds: string[] = [];
  for (const att of params.attendance) {
    if (attendanceByWorker.has(att.workerId)) {
      duplicateAttendanceWorkerIds.push(att.workerId);
      continue;
    }
    attendanceByWorker.set(att.workerId, att);
  }

  const uniqueAttendance = Array.from(attendanceByWorker.values());
  const presentRecords = uniqueAttendance.filter(
    (a) => a.status === 'present' || a.status === 'late'
  );
  const lateRecords = uniqueAttendance.filter((a) => a.status === 'late');
  const absentRecords = uniqueAttendance.filter((a) => a.status === 'absent');

  const distEval = evaluateDistributionInvariants({
    presentWorkerIds: presentRecords.map((a) => a.workerId),
    assignments: params.assignments.map((a) => ({
      _id: a._id,
      workerId: a.workerId,
      groupId: a.groupId,
    })),
    validGroupIds: new Set(params.groups.map((g) => g._id)),
  });

  // Map assignments by workerId (preserving conflict list if duplicated)
  const assignmentsByWorker = new Map<string, DistributionAssignmentFixture[]>();
  for (const asg of params.assignments) {
    const list = assignmentsByWorker.get(asg.workerId) ?? [];
    list.push(asg);
    assignmentsByWorker.set(asg.workerId, list);
  }

  // Exceptions & validation (Section E)
  const exceptions: ReportExceptionItem[] = [];
  const unresolvedWorkerIds = new Set<string>();

  if (duplicateAttendanceWorkerIds.length > 0) {
    for (const wid of duplicateAttendanceWorkerIds) unresolvedWorkerIds.add(wid);
    exceptions.push({
      id: `dup-att-${params.base.operationalDate}`,
      severity: 'blocking',
      title: 'Duplicate attendance entries detected',
      detail: `${duplicateAttendanceWorkerIds.length} duplicate attendance row(s) found on ${params.base.operationalDate}.`,
      suggestedResolution: 'Remove duplicate attendance records in Attendance.',
      actionHref: '/attendance',
    });
  }

  for (const att of uniqueAttendance) {
    const w = workerMap.get(att.workerId);
    if (!w) {
      unresolvedWorkerIds.add(att.workerId);
      exceptions.push({
        id: `orphan-att-${att._id}`,
        severity: 'blocking',
        title: 'Unknown or unlinked worker in attendance',
        detail: `${att.workerNameSnapshot || 'Unidentified entry'} on ${params.base.operationalDate} references a worker not found in Workers Registry.`,
        suggestedResolution: 'Link or remove the unreferenced attendance entry.',
        actionHref: '/attendance',
      });
    } else if (w.status === 'inactive') {
      unresolvedWorkerIds.add(att.workerId);
      exceptions.push({
        id: `inactive-att-${att._id}`,
        severity: 'warning',
        title: 'Inactive worker recorded on shift',
        detail: `${w.arabicName} (${w.workerCode}) is Inactive in Workers Registry but recorded as ${att.status.toUpperCase()}.`,
        suggestedResolution: 'Confirm worker active status in Workers Registry.',
        actionHref: '/workers',
      });
    }
  }

  if (distEval.duplicateWorkerIds.length > 0) {
    for (const wid of distEval.duplicateWorkerIds) unresolvedWorkerIds.add(wid);
    const names = distEval.duplicateWorkerIds
      .map((id) => workerMap.get(id)?.arabicName || 'Unlinked Worker')
      .join('، ');
    exceptions.push({
      id: `dup-dist-${params.base.operationalDate}`,
      severity: 'blocking',
      title: 'Worker assigned to multiple groups',
      detail: `${distEval.duplicateWorkerIds.length} worker(s) appear in multiple distribution assignments: ${names}.`,
      suggestedResolution: 'Keep strictly one assignment per worker in Distribution.',
      actionHref: '/distribution',
    });
  }

  if (distEval.assignmentsWithoutPresentAttendance.length > 0) {
    for (const wid of distEval.assignmentsWithoutPresentAttendance) {
      unresolvedWorkerIds.add(wid);
    }
    const names = distEval.assignmentsWithoutPresentAttendance
      .map((id) => workerMap.get(id)?.arabicName || 'Unlinked Worker')
      .join('، ');
    exceptions.push({
      id: `dist-no-att-${params.base.operationalDate}`,
      severity: 'blocking',
      title: 'Assigned worker is not marked Present/Late',
      detail: `${distEval.assignmentsWithoutPresentAttendance.length} assigned worker(s) lack Present/Late attendance on ${params.base.operationalDate}: ${names}.`,
      suggestedResolution: 'Update Attendance or unassign from Distribution.',
      actionHref: '/distribution',
    });
  }

  if (distEval.assignmentsWithMissingGroup.length > 0) {
    exceptions.push({
      id: `dist-missing-group-${params.base.operationalDate}`,
      severity: 'blocking',
      title: 'Assignment references missing distribution group',
      detail: `${distEval.assignmentsWithMissingGroup.length} assignment(s) point to a deleted or missing group.`,
      suggestedResolution: 'Reassign affected workers to an active group.',
      actionHref: '/distribution',
    });
  }

  // Detect potential duplicate normalized names among active workers in today's attendance
  const normBuckets = new Map<string, WorkerFixture[]>();
  for (const att of uniqueAttendance) {
    const w = workerMap.get(att.workerId);
    if (!w || !w.normalizedArabicName) continue;
    const list = normBuckets.get(w.normalizedArabicName) ?? [];
    list.push(w);
    normBuckets.set(w.normalizedArabicName, list);
  }
  for (const [, dupWorkers] of normBuckets) {
    if (dupWorkers.length > 1) {
      for (const dw of dupWorkers) unresolvedWorkerIds.add(dw._id);
      exceptions.push({
        id: `dup-name-${dupWorkers.map((x) => x.workerCode).join('-')}`,
        severity: 'warning',
        title: 'Potential duplicate worker name in today’s list',
        detail: `${dupWorkers.length} records share normalized name "${dupWorkers[0].arabicName}" (${dupWorkers.map((x) => x.workerCode).join(', ')}).`,
        suggestedResolution: 'Review and merge if needed in Workers Management.',
        actionHref: '/workers',
      });
    }
  }

  if (distEval.undistributedCount > 0) {
    exceptions.push({
      id: `undistributed-${params.base.operationalDate}`,
      severity: 'warning',
      title: 'Undistributed present workers',
      detail: `${distEval.undistributedCount} of ${distEval.presentCount} present worker(s) have not been assigned to a responsible engineer or group.`,
      suggestedResolution: 'Assign remaining present workers in Distribution.',
      actionHref: '/distribution',
    });
  }

  const allWorkerIdsForDay = new Set<string>([
    ...uniqueAttendance.map((a) => a.workerId),
    ...params.assignments.map((a) => a.workerId),
  ]);

  const duplicateWorkerSet = new Set(distEval.duplicateWorkerIds);
  const noPresentSet = new Set(distEval.assignmentsWithoutPresentAttendance);

  type DetailEntry = {
    workerId: string;
    workerCode: string;
    workerName: string;
    classification: string;
    isSupervision: boolean;
    attendanceCode: 'present' | 'late' | 'absent' | 'not_recorded';
    attendanceLabel: string;
    responsiblePerson: string;
    distributionCode: 'distributed' | 'undistributed' | 'absent' | 'conflict';
    distributionLabel: string;
    groupName: string;
    notes: string;
    sortRank: number;
  };

  const detailEntries: DetailEntry[] = [];

  for (const workerId of allWorkerIdsForDay) {
    const w = workerMap.get(workerId);
    const att = attendanceByWorker.get(workerId);
    const workerAsgs = assignmentsByWorker.get(workerId) ?? [];

    const workerName =
      w?.arabicName ||
      att?.workerNameSnapshot ||
      workerAsgs[0]?.workerNameSnapshot ||
      'Unknown Worker';
    const workerCode = w?.workerCode || 'UNLINKED';
    const classification = w?.category || 'Unmatched Worker';
    const isSupervision = w ? isSupervisionCategory(w.category) : false;

    const attendanceCode: DetailEntry['attendanceCode'] = att
      ? att.status
      : 'not_recorded';
    const attendanceLabel =
      attendanceCode === 'present'
        ? 'Present'
        : attendanceCode === 'late'
          ? 'Late'
          : attendanceCode === 'absent'
            ? 'Absent'
            : 'Not Recorded';

    const primaryAsg = workerAsgs[0];
    const group = primaryAsg ? groupMap.get(primaryAsg.groupId) : undefined;

    let distributionCode: DetailEntry['distributionCode'];
    let distributionLabel: string;
    let responsiblePerson: string;
    let groupName: string;
    let sortRank: number;

    const hasConflict =
      duplicateWorkerSet.has(workerId) ||
      noPresentSet.has(workerId) ||
      (primaryAsg !== undefined && !group);

    if (hasConflict) {
      distributionCode = 'conflict';
      const reasons: string[] = [];
      if (duplicateWorkerSet.has(workerId)) reasons.push('Duplicate Assignment');
      if (noPresentSet.has(workerId)) reasons.push('No Present Attendance');
      if (primaryAsg && !group) reasons.push('Missing Group');
      distributionLabel = `Conflict (${reasons.join(', ')})`;
      responsiblePerson = group?.responsiblePerson || 'Unresolved';
      groupName = group?.name || '—';
      sortRank = 2;
    } else if (att && (att.status === 'present' || att.status === 'late') && primaryAsg && group) {
      distributionCode = 'distributed';
      distributionLabel = isSupervision ? 'Distributed (Supervision)' : 'Distributed';
      responsiblePerson = group.responsiblePerson;
      groupName = group.name;
      sortRank = 0;
    } else if (att && (att.status === 'present' || att.status === 'late')) {
      distributionCode = 'undistributed';
      distributionLabel = 'Undistributed';
      responsiblePerson = 'Unassigned';
      groupName = '—';
      sortRank = 1;
    } else {
      distributionCode = 'absent';
      distributionLabel = 'Absent (Not Distributed)';
      responsiblePerson = '—';
      groupName = '—';
      sortRank = 3;
    }

    const noteParts: string[] = [];
    if (!w) noteParts.push('Unmatched in Workers Registry');
    if (w?.status === 'inactive') noteParts.push('Inactive in Registry');
    if (att?.arrivalTime && att.status === 'late') {
      noteParts.push(`Arrived ${att.arrivalTime}`);
    }
    if (primaryAsg?.notes) noteParts.push(primaryAsg.notes);
    if (att?.notes && att.notes !== primaryAsg?.notes) noteParts.push(att.notes);

    detailEntries.push({
      workerId,
      workerCode,
      workerName,
      classification,
      isSupervision,
      attendanceCode,
      attendanceLabel,
      responsiblePerson,
      distributionCode,
      distributionLabel,
      groupName,
      notes: noteParts.join(' · '),
      sortRank,
    });
  }

  detailEntries.sort((a, b) => {
    if (a.sortRank !== b.sortRank) return a.sortRank - b.sortRank;
    const respCmp = a.responsiblePerson.localeCompare(b.responsiblePerson, 'ar');
    if (respCmp !== 0) return respCmp;
    return a.workerName.localeCompare(b.workerName, 'ar');
  });

  // Apply user-selected display filters cleanly (while preserving reconciled Executive Summary)
  const filterLabels: string[] = [];
  let filteredEntries = detailEntries;
  if (params.filters?.responsiblePerson && params.filters.responsiblePerson !== 'all') {
    const target = params.filters.responsiblePerson;
    filteredEntries = filteredEntries.filter(
      (e) => e.responsiblePerson === target
    );
    filterLabels.push(`Responsible: ${target}`);
  }
  if (params.filters?.attendanceStatus && params.filters.attendanceStatus !== 'all') {
    const target = params.filters.attendanceStatus;
    filteredEntries = filteredEntries.filter((e) => e.attendanceCode === target);
    filterLabels.push(`Attendance: ${target.toUpperCase()}`);
  }
  if (
    params.filters?.distributionStatus &&
    params.filters.distributionStatus !== 'all'
  ) {
    const target = params.filters.distributionStatus;
    filteredEntries = filteredEntries.filter((e) => e.distributionCode === target);
    filterLabels.push(`Distribution: ${target.toUpperCase()}`);
  }

  const rows = filteredEntries.map((entry, idx) => ({
    seq: idx + 1,
    workerCode: entry.workerCode,
    workerName: entry.workerName,
    attendanceStatus: entry.attendanceLabel,
    responsiblePerson: entry.responsiblePerson,
    distributionStatus: entry.distributionLabel,
    classification: `${entry.classification}${entry.groupName !== '—' ? ` · ${entry.groupName}` : ''}`,
    notes: entry.notes,
  }));

  // Section B — Executive Summary metrics (unique workers for selected operationalDate)
  const supervisionPresentCount = presentRecords.filter((att) => {
    const w = workerMap.get(att.workerId);
    return w ? isSupervisionCategory(w.category) : false;
  }).length;

  const summaryPairs = [
    {
      label: 'Attendance Recorded',
      value: String(uniqueAttendance.length),
      description: 'Unique workers with an attendance record on this working date',
    },
    {
      label: 'Present Workers',
      value: String(distEval.presentCount),
      description:
        lateRecords.length > 0
          ? `Includes ${lateRecords.length} late arrival(s)`
          : 'Present on Morning T2 shift',
    },
    {
      label: 'Absent (Recorded)',
      value: String(absentRecords.length),
      description: 'Explicitly marked absent on this date (excludes unrecorded workers)',
    },
    {
      label: 'Distributed Workers',
      value: String(distEval.distributedCount),
      description: 'Unique present workers validly assigned to a responsible engineer',
    },
    {
      label: 'Undistributed Workers',
      value: String(distEval.undistributedCount),
      description: 'Present workers awaiting assignment (Present - Distributed)',
    },
    {
      label: 'Supervision (Present)',
      value: String(supervisionPresentCount),
      description: 'Present Engineers, Foremen, Safety Officers & Surveyors',
    },
    {
      label: 'Unresolved Records',
      value: String(unresolvedWorkerIds.size),
      description: 'Unmatched, inactive-on-shift, or conflicting worker entries',
    },
    {
      label: 'Validation Issues',
      value: String(exceptions.length),
      description: `${exceptions.filter((e) => e.severity === 'blocking').length} blocking · ${exceptions.filter((e) => e.severity === 'warning').length} warning`,
    },
  ];

  // Section D — Group / Responsible Person Summary (reconciles strictly to distributedCount)
  const groupSummaryRows: Array<Record<string, string | number>> = [];
  let sumGroupedWorkers = 0;
  let sumGroupedSupervision = 0;
  let sumGroupedTrades = 0;

  for (const g of params.groups) {
    const validAssignedForGroup = detailEntries.filter(
      (e) => e.distributionCode === 'distributed' && e.groupName === g.name && e.responsiblePerson === g.responsiblePerson
    );
    const supCount = validAssignedForGroup.filter((e) => e.isSupervision).length;
    const tradeCount = validAssignedForGroup.length - supCount;
    sumGroupedWorkers += validAssignedForGroup.length;
    sumGroupedSupervision += supCount;
    sumGroupedTrades += tradeCount;

    groupSummaryRows.push({
      responsiblePerson: g.responsiblePerson,
      groupName: g.name,
      workerCount: validAssignedForGroup.length,
      supervisionCount: supCount,
      tradesCount: tradeCount,
      classifications: summarizeCategories(
        validAssignedForGroup.map((e) => e.classification)
      ),
    });
  }

  // If there are undistributed workers, list them in a separate reconciliation note rather than mixing them into engineer groups
  const reconciliationNote =
    distEval.undistributedCount > 0
      ? `Distributed Total: ${sumGroupedWorkers} workers across ${params.groups.length} group(s) + ${distEval.undistributedCount} undistributed = ${distEval.presentCount} total present workers.`
      : `All ${sumGroupedWorkers} present worker(s) are reconciled across ${params.groups.length} distribution group(s).`;

  const isEmpty = detailEntries.length === 0;

  return {
    ...params.base,
    title: 'Daily Workforce Distribution Report',
    subtitle: `${params.base.shiftName} — Reconciled Attendance & Crew Allocation`,
    filterSummary: filterLabels.length > 0 ? filterLabels.join(' · ') : undefined,
    summarySheetName: 'Daily Summary',
    detailSheetName: 'Worker Distribution',
    summaryPairs,
    columns: [
      { key: 'seq', header: 'No.', width: 6, isNumeric: true, align: 'center', dataType: 'seq', numberFormat: '#,##0' },
      { key: 'workerCode', header: 'Worker ID', width: 12, align: 'center', dataType: 'code' },
      { key: 'workerName', header: 'Worker Name', width: 28, dataType: 'text' },
      { key: 'attendanceStatus', header: 'Attendance Status', width: 16, align: 'center', dataType: 'status' },
      { key: 'responsiblePerson', header: 'Assigned Engineer / Responsible', width: 24, dataType: 'text' },
      { key: 'distributionStatus', header: 'Distribution Status', width: 22, align: 'center', dataType: 'status' },
      { key: 'classification', header: 'Group / Classification', width: 26, dataType: 'text' },
      { key: 'notes', header: 'Notes', width: 26, dataType: 'text' },
    ],
    rows,
    groupSummary: {
      title: 'Group & Responsible Person Summary',
      columns: [
        { key: 'responsiblePerson', header: 'Responsible Person / Engineer', width: 26, dataType: 'text' },
        { key: 'groupName', header: 'Distribution Group', width: 24, dataType: 'text' },
        { key: 'workerCount', header: 'Workers', width: 11, isNumeric: true, align: 'right', dataType: 'integer', numberFormat: '#,##0' },
        { key: 'supervisionCount', header: 'Supervision', width: 12, isNumeric: true, align: 'right', dataType: 'integer', numberFormat: '#,##0' },
        { key: 'tradesCount', header: 'Trades & Labor', width: 14, isNumeric: true, align: 'right', dataType: 'integer', numberFormat: '#,##0' },
        { key: 'classifications', header: 'Classification Breakdown', width: 34, dataType: 'text' },
      ],
      rows: groupSummaryRows,
      totalsRow: {
        responsiblePerson: 'DISTRIBUTED TOTAL',
        groupName: `${params.groups.length} group(s)`,
        workerCount: sumGroupedWorkers,
        supervisionCount: sumGroupedSupervision,
        tradesCount: sumGroupedTrades,
        classifications: reconciliationNote,
      },
      sumColumnKeys: ['workerCount', 'supervisionCount', 'tradesCount'],
    },
    exceptions,
    totalsRow:
      rows.length > 0
        ? {
            seq: '',
            workerCode: 'TOTAL',
            workerName: `${rows.length} row(s) shown`,
            attendanceStatus: `${distEval.presentCount} Present / ${absentRecords.length} Absent`,
            responsiblePerson: `${params.groups.length} Group(s)`,
            distributionStatus: `${distEval.distributedCount} Distributed / ${distEval.undistributedCount} Undistributed`,
            classification: '',
            notes: '',
          }
        : undefined,
    includeSignatures: true,
    notes: isEmpty ? undefined : reconciliationNote,
    isEmpty,
    emptyMessage: isEmpty
      ? `No attendance or workforce distribution records exist for ${params.base.operationalDate}.`
      : undefined,
  };
}

/**
 * Pure builder for Daily or Date-Range Attendance Report (never equates Not Recorded with Absent).
 */
export function computeAttendanceReport(params: {
  base: ReportBaseContext;
  workers: WorkerFixture[];
  attendance: AttendanceFixture[];
  attendanceStatus?: AttendanceStatusFilter;
}): ReportDataset {
  const workerMap = new Map(params.workers.map((w) => [w._id, w]));
  const activeWorkers = params.workers.filter((w) => w.status === 'active');
  const isSingleDay =
    !params.base.dateRangeEnd ||
    params.base.dateRangeEnd === params.base.operationalDate;

  const exceptions: ReportExceptionItem[] = [];
  const seenKeys = new Set<string>();
  const dedupedAttendance: AttendanceFixture[] = [];

  for (const r of params.attendance) {
    const key = `${r.operationalDate}::${r.workerId}`;
    if (seenKeys.has(key)) {
      exceptions.push({
        id: `att-dup-${r._id}`,
        severity: 'blocking',
        title: 'Duplicate attendance record',
        detail: `Duplicate attendance entry detected for ${r.workerNameSnapshot || r.workerId} on ${r.operationalDate}.`,
        actionHref: '/attendance',
      });
      continue;
    }
    seenKeys.add(key);
    dedupedAttendance.push(r);
  }

  for (const r of dedupedAttendance) {
    const w = workerMap.get(r.workerId);
    if (!w) {
      exceptions.push({
        id: `att-orphan-${r._id}`,
        severity: 'blocking',
        title: 'Attendance references unknown worker',
        detail: `${r.workerNameSnapshot || 'Unidentified attendance entry'} on ${r.operationalDate} has no matching worker in Registry.`,
        actionHref: '/attendance',
      });
    } else if (w.status === 'inactive') {
      exceptions.push({
        id: `att-inactive-${r._id}`,
        severity: 'warning',
        title: 'Inactive worker in attendance',
        detail: `${w.arabicName} (${w.workerCode}) is Inactive in Registry (${r.operationalDate}).`,
        actionHref: '/workers',
      });
    }
  }

  const present = dedupedAttendance.filter((r) => r.status === 'present').length;
  const late = dedupedAttendance.filter((r) => r.status === 'late').length;
  const absent = dedupedAttendance.filter((r) => r.status === 'absent').length;

  // On a single day, compute how many active registry workers have NO attendance record (Not Recorded != Absent)
  const recordedWorkerIds = new Set(dedupedAttendance.map((r) => r.workerId));
  const notRecordedActive = isSingleDay
    ? activeWorkers.filter((w) => !recordedWorkerIds.has(w._id))
    : [];

  let filtered = dedupedAttendance;
  const filterLabels: string[] = [];
  if (params.attendanceStatus && params.attendanceStatus !== 'all') {
    filtered = filtered.filter((r) => r.status === params.attendanceStatus);
    filterLabels.push(`Status: ${params.attendanceStatus.toUpperCase()}`);
  }

  const rows: Array<Record<string, string | number>> = filtered.map((r, i) => {
    const w = workerMap.get(r.workerId);
    return {
      seq: i + 1,
      operationalDate: r.operationalDate,
      workerCode: w?.workerCode || 'UNLINKED',
      workerName: w?.arabicName || r.workerNameSnapshot || 'Unknown',
      classification: w?.category || 'Unmatched',
      status:
        r.status === 'present'
          ? 'Present'
          : r.status === 'late'
            ? 'Late'
            : 'Absent (Recorded)',
      arrivalTime: r.arrivalTime || '—',
      source: r.source.toUpperCase(),
      notes: r.notes || '',
    };
  });

  const summaryPairs = [
    { label: 'Total Recorded', value: String(dedupedAttendance.length) },
    { label: 'Present', value: String(present) },
    { label: 'Late', value: String(late) },
    { label: 'Absent (Recorded)', value: String(absent) },
    ...(isSingleDay
      ? [
          {
            label: 'Not Recorded (Active)',
            value: String(notRecordedActive.length),
            description: 'Active registry workers with no entry on this date (not counted as absent)',
          },
        ]
      : []),
  ];

  const isEmpty = dedupedAttendance.length === 0;

  return {
    ...params.base,
    title: isSingleDay ? 'Daily Attendance Report' : 'Attendance Range Report',
    subtitle: isSingleDay
      ? `${params.base.shiftName} — Explicit Attendance Statuses (Not Recorded is not counted as Absent)`
      : `${params.base.shiftName} — ${params.base.operationalDate} to ${params.base.dateRangeEnd}`,
    filterSummary: filterLabels.length > 0 ? filterLabels.join(' · ') : undefined,
    summaryPairs,
    columns: [
      { key: 'seq', header: 'No.', width: 6, isNumeric: true, align: 'center', dataType: 'seq', numberFormat: '#,##0' },
      { key: 'operationalDate', header: 'Working Date', width: 13, align: 'center', dataType: 'date' },
      { key: 'workerCode', header: 'Worker ID', width: 12, align: 'center', dataType: 'code' },
      { key: 'workerName', header: 'Worker Name', width: 28, dataType: 'text' },
      { key: 'classification', header: 'Classification', width: 18, dataType: 'text' },
      { key: 'status', header: 'Attendance Status', width: 18, align: 'center', dataType: 'status' },
      { key: 'arrivalTime', header: 'Arrival', width: 10, align: 'center', dataType: 'time' },
      { key: 'source', header: 'Source', width: 11, align: 'center', dataType: 'status' },
      { key: 'notes', header: 'Notes', width: 24, dataType: 'text' },
    ],
    rows,
    exceptions,
    totalsRow:
      rows.length > 0
        ? {
            seq: '',
            operationalDate: isSingleDay ? params.base.operationalDate : 'RANGE TOTAL',
            workerCode: 'TOTAL',
            workerName: `${rows.length} record(s)`,
            classification: '',
            status: `${present + late} Present/Late · ${absent} Absent`,
            arrivalTime: '',
            source: '',
            notes: isSingleDay ? `${notRecordedActive.length} active worker(s) not recorded` : '',
          }
        : undefined,
    includeSignatures: true,
    isEmpty,
    emptyMessage: isEmpty
      ? `No attendance records saved for ${isSingleDay ? params.base.operationalDate : `${params.base.operationalDate} to ${params.base.dateRangeEnd}`}.`
      : undefined,
  };
}

/**
 * Pure builder for Live Weekly Machinery Timesheet Matrix across matching machinery
 * when no specific saved MachineryTimesheet snapshot ID is selected.
 * Days without recorded entries remain blank ("—") and are never fabricated as 00:00.
 */
export function computeWeeklyMachineryMatrixReport(params: {
  base: ReportBaseContext;
  machines: MachineryFixture[];
  dailyRecords: MachineryDailyFixture[];
  company?: string;
  machineryId?: string;
}): ReportDataset {
  const { weekStartDate, weekEndDate, dates } = getWeekDates(
    params.base.operationalDate
  );

  const filteredMachines = params.machines.filter((m) => {
    if (params.machineryId && params.machineryId !== 'all' && m._id !== params.machineryId) {
      return false;
    }
    if (params.company && params.company !== 'all' && (m.owningCompany || 'ASIK') !== params.company) {
      return false;
    }
    return true;
  });

  const machineIdSet = new Set(filteredMachines.map((m) => m._id));
  const byMachineAndDate = new Map<string, MachineryDailyFixture[]>();
  const exceptions: ReportExceptionItem[] = [];

  for (const rec of params.dailyRecords) {
    if (!machineIdSet.has(rec.machineryId)) continue;
    if (rec.operationalDate < weekStartDate || rec.operationalDate > weekEndDate) {
      continue;
    }
    const key = `${rec.machineryId}::${rec.operationalDate}`;
    const list = byMachineAndDate.get(key) ?? [];
    list.push(rec);
    byMachineAndDate.set(key, list);

    if (rec.dailyStatus === 'working' && !rec.isComplete) {
      exceptions.push({
        id: `weekly-inc-${rec._id}`,
        severity: 'warning',
        title: 'Incomplete working day in week',
        detail: `${rec.machineryNameSnapshot || 'Machine'} on ${rec.operationalDate}: ${rec.validationNote || 'Missing Entry/Exit/Break 2 time.'}`,
        actionHref: '/machinery',
      });
    }
  }

  let overallWeeklyMinutes = 0;
  const dayTotalMinutes = new Array<number>(dates.length).fill(0);
  const dayHasAnyRecord = new Array<boolean>(dates.length).fill(false);

  const rows = filteredMachines.map((m, idx) => {
    let machineWeeklyMinutes = 0;
    let recordedDays = 0;
    let incompleteDays = 0;

    const row: Record<string, string | number> = {
      seq: idx + 1,
      machineryCode: m.machineryCode,
      machineryName: m.name,
      owningCompany: m.owningCompany || 'ASIK',
    };

    dates.forEach((d, dIdx) => {
      const recs = byMachineAndDate.get(`${m._id}::${d}`) ?? [];
      const dayKey = `day_${dIdx}`;
      if (recs.length === 0) {
        // Leave blank / unrecorded — never fabricate 00:00
        row[dayKey] = '—';
        return;
      }

      dayHasAnyRecord[dIdx] = true;
      recordedDays++;

      const allComplete = recs.every((r) => r.isComplete);
      if (!allComplete) {
        incompleteDays++;
        row[dayKey] = 'Incomplete';
        return;
      }

      const allNonWorking = recs.every((r) => r.dailyStatus !== 'working');
      if (allNonWorking) {
        const statusCode = recs[0].dailyStatus;
        row[dayKey] =
          statusCode === 'maintenance'
            ? 'Maint.'
            : statusCode === 'standby'
              ? 'Standby'
              : 'Off';
        return;
      }

      const mins = recs.reduce(
        (sum, r) =>
          sum +
          (r.dailyStatus === 'working' && r.isComplete && r.netWorkingMinutes
            ? r.netWorkingMinutes
            : 0),
        0
      );
      machineWeeklyMinutes += mins;
      dayTotalMinutes[dIdx] += mins;
      row[dayKey] = formatMinutesToHHMM(mins);
    });

    overallWeeklyMinutes += machineWeeklyMinutes;
    row.weeklyHHMM = recordedDays > 0 ? formatMinutesToHHMM(machineWeeklyMinutes) : '—';
    row.weeklyDecimal =
      recordedDays > 0 ? Number(formatMinutesToDecimalHours(machineWeeklyMinutes)) : '—';
    row.incompleteDays = incompleteDays;
    return row;
  });

  const totalsRow: Record<string, string | number> = {
    seq: '',
    machineryCode: 'TOTAL',
    machineryName: `${rows.length} machine(s)`,
    owningCompany: '',
  };
  dates.forEach((_, dIdx) => {
    totalsRow[`day_${dIdx}`] = dayHasAnyRecord[dIdx]
      ? formatMinutesToHHMM(dayTotalMinutes[dIdx])
      : '—';
  });
  totalsRow.weeklyHHMM = formatMinutesToHHMM(overallWeeklyMinutes);
  totalsRow.weeklyDecimal = Number(formatMinutesToDecimalHours(overallWeeklyMinutes));
  totalsRow.incompleteDays = rows.reduce(
    (s, r) => s + Number(r.incompleteDays || 0),
    0
  );

  const dayColumns = dates.map((d, dIdx) => ({
    key: `day_${dIdx}`,
    header: formatDayLabel(d),
    width: 12,
    align: 'center' as const,
    dataType: 'duration_minutes' as const,
  }));

  const hasAnyLogsInWeek = dayHasAnyRecord.some(Boolean);

  return {
    ...params.base,
    operationalDate: weekStartDate,
    dateRangeEnd: weekEndDate,
    title: 'Weekly Machinery Timesheet',
    subtitle: `Week ${weekStartDate} to ${weekEndDate} (Unrecorded days marked "—")`,
    summaryPairs: [
      { label: 'Week Range', value: `${weekStartDate} to ${weekEndDate}` },
      { label: 'Machinery Count', value: String(filteredMachines.length) },
      { label: 'Overall Weekly Total', value: formatMinutesToHHMM(overallWeeklyMinutes) },
      {
        label: 'Decimal Hours',
        value: `${formatMinutesToDecimalHours(overallWeeklyMinutes)} hrs`,
      },
    ],
    columns: [
      { key: 'seq', header: 'No.', width: 6, isNumeric: true, align: 'center', dataType: 'seq', numberFormat: '#,##0' },
      { key: 'machineryCode', header: 'ID', width: 10, align: 'center', dataType: 'code' },
      { key: 'machineryName', header: 'Machinery Name', width: 24, dataType: 'text' },
      { key: 'owningCompany', header: 'Company', width: 16, dataType: 'text' },
      ...dayColumns,
      { key: 'weeklyHHMM', header: 'Weekly Total', width: 13, align: 'center', dataType: 'duration_minutes' },
      { key: 'weeklyDecimal', header: 'Decimal Hrs', width: 12, isNumeric: true, align: 'right', dataType: 'decimal', numberFormat: '0.00' },
      { key: 'incompleteDays', header: 'Incomplete', width: 10, isNumeric: true, align: 'center', dataType: 'integer', numberFormat: '#,##0' },
    ],
    rows,
    exceptions,
    totalsRow: rows.length > 0 ? totalsRow : undefined,
    includeSignatures: true,
    isEmpty: !hasAnyLogsInWeek && rows.length === 0,
    emptyMessage:
      rows.length === 0
        ? 'No machinery matched the selected filters.'
        : !hasAnyLogsInWeek
          ? `No daily machinery logs have been recorded for week ${weekStartDate} to ${weekEndDate}.`
          : undefined,
  };
}

/**
 * Pure builder for Daily Machinery Working Hours Report (Arabic RTL paper timesheet layout).
 */
export function computeDailyMachineryReport(params: {
  base: ReportBaseContext;
  records: MachineryDailyFixture[];
  machines: MachineryFixture[];
  company?: string;
  machineryId?: string;
}): ReportDataset {
  const machineMap = new Map(params.machines.map((m) => [m._id, m]));
  const exceptions: ReportExceptionItem[] = [];

  const filtered = params.records.filter((r) => {
    const m = machineMap.get(r.machineryId);
    const comp = r.owningCompanySnapshot || m?.owningCompany || 'ASIK';
    if (params.company && params.company !== 'all' && comp !== params.company) {
      return false;
    }
    if (params.machineryId && params.machineryId !== 'all' && r.machineryId !== params.machineryId) {
      return false;
    }
    return true;
  });

  const groupMap = new Map<string, MachineryDailyFixture[]>();
  for (const r of filtered) {
    const m = machineMap.get(r.machineryId);
    const company = r.owningCompanySnapshot || m?.owningCompany || 'ASIK';
    const list = groupMap.get(company) ?? [];
    list.push(r);
    groupMap.set(company, list);
  }

  const sortedCompanies = Array.from(groupMap.keys()).sort((a, b) =>
    a.localeCompare(b, 'ar')
  );

  let totalMins = 0;
  let incompleteCount = 0;
  const flatRows: Array<Record<string, string | number>> = [];
  const groupedSections: ReportGroupedSection[] = [];

  for (const company of sortedCompanies) {
    const list = groupMap.get(company) ?? [];
    const sectionRows = list.map((r, idx) => {
      const m = machineMap.get(r.machineryId);
      const name = r.machineryNameSnapshot || m?.name || 'Unknown';
      const machineType = m?.category || '—';
      const driverName =
        r.driverNameSnapshot ||
        r.operatorName ||
        m?.driverName ||
        m?.defaultOperatorName ||
        '—';
      const entry = r.entryTime || r.startTime || '';
      const break1 = r.break1Time || '';
      const break2 = r.break2Time || '';
      const exit = r.exitTime || r.endTime || '';

      let netLabel = '—';
      if (r.dailyStatus === 'working') {
        if (r.isComplete && r.netWorkingMinutes !== null) {
          totalMins += r.netWorkingMinutes;
          netLabel = formatMinutesToHHMM(r.netWorkingMinutes);
        } else {
          incompleteCount += 1;
          netLabel = 'غير مكتمل';
          exceptions.push({
            id: `mach-inc-${r._id}`,
            severity: 'warning',
            title: 'Incomplete machinery working record',
            detail: `${name} (${company}): ${r.validationNote || 'Missing Entry, Exit, or Break 2 time.'}`,
            actionHref: '/machinery',
          });
        }
      } else {
        netLabel = '00:00';
      }

      if (!m) {
        exceptions.push({
          id: `mach-orphan-${r._id}`,
          severity: 'blocking',
          title: 'Daily log references missing machine',
          detail: `Daily log for ${name} on ${r.operationalDate} points to a machine missing from Registry.`,
          actionHref: '/machinery',
        });
      }

      const noteParts: string[] = [];
      if (r.dailyStatus !== 'working') {
        noteParts.push(
          r.dailyStatus === 'maintenance'
            ? 'صيانة'
            : r.dailyStatus === 'standby'
              ? 'احتياط'
              : 'متوقفة'
        );
      } else if (!r.isComplete) {
        noteParts.push('غير مكتمل');
      }
      if (r.notes) noteParts.push(r.notes);

      const rowObj = {
        seq: idx + 1,
        company,
        machineryName: name,
        machineType,
        driverName,
        entryTime: entry || '—',
        break1Time: break1 || '—',
        break2Time: break2 || '—',
        exitTime: exit || '—',
        netHours: netLabel,
        notes: noteParts.join(' · '),
      };
      flatRows.push(rowObj);
      return rowObj;
    });

    groupedSections.push({
      title: company,
      rows: sectionRows,
    });
  }

  const dayArabicLabel = formatDayLabel(params.base.operationalDate);
  const filterParts: string[] = [];
  if (params.company && params.company !== 'all') {
    filterParts.push(`الشركة: ${params.company}`);
  }

  return {
    ...params.base,
    rtl: true,
    title: 'تسجيل عمل الآليات - موقع المطار',
    subtitle: `التاريخ: ${params.base.operationalDate} (${dayArabicLabel})${
      filterParts.length > 0 ? ` · ${filterParts.join(' · ')}` : ''
    }`,
    filterSummary: filterParts.length > 0 ? filterParts.join(' · ') : undefined,
    summaryPairs: [
      { label: 'الشركات', value: String(sortedCompanies.length) },
      { label: 'إجمالي الآليات', value: String(flatRows.length) },
      { label: 'صافي الساعات', value: formatMinutesToHHMM(totalMins) },
      { label: 'سجلات غير مكتملة', value: String(incompleteCount) },
    ],
    columns: [
      { key: 'seq', header: 'التسلسل', width: 7, isNumeric: true, align: 'center', dataType: 'seq', numberFormat: '#,##0' },
      { key: 'machineryName', header: 'الآلية', width: 22, dataType: 'arabic_text' },
      { key: 'machineType', header: 'النوع', width: 14, dataType: 'text' },
      { key: 'driverName', header: 'السائق', width: 16, dataType: 'text' },
      { key: 'entryTime', header: 'دخول', width: 9, align: 'center', dataType: 'time' },
      { key: 'break1Time', header: 'استراحة', width: 9, align: 'center', dataType: 'time' },
      { key: 'break2Time', header: 'استراحة', width: 9, align: 'center', dataType: 'time' },
      { key: 'exitTime', header: 'خروج', width: 9, align: 'center', dataType: 'time' },
      { key: 'netHours', header: 'الصافي', width: 10, align: 'center', dataType: 'duration_minutes' },
      { key: 'notes', header: 'ملاحظات', width: 22, dataType: 'text' },
    ],
    rows: flatRows,
    groupedSections,
    exceptions,
    totalsRow:
      flatRows.length > 0
        ? {
            seq: '',
            machineryName: `المجموع (${flatRows.length})`,
            machineType: '',
            driverName: '',
            entryTime: '',
            break1Time: '',
            break2Time: '',
            exitTime: '',
            netHours: formatMinutesToHHMM(totalMins),
            notes: `إجمالي الساعات: ${formatMinutesToDecimalHours(totalMins)} س`,
          }
        : undefined,
    includeSignatures: true,
    isEmpty: flatRows.length === 0,
    emptyMessage:
      flatRows.length === 0
        ? `لا توجد سجلات عمل آليات مسجلة بتاريخ ${params.base.operationalDate}.`
        : undefined,
  };
}
