import { resolveDayType } from './domain.ts';
import { normalizeArabic } from '../../core/arabic.ts';
import { addDays, DateKey, todayDamascus } from '../../core/time.ts';
import type { DatabaseState } from '../types.ts';

export interface DataHealthIssue {
  severity: 'blocker' | 'high' | 'medium' | 'low';
  code: string;
  title: string;
  details: string;
  count: number;
  samples: string[];
}

export interface DuplicateWorkerCandidate {
  reason: string;
  workerA: { id: string; employeeNo: string; fullName: string; status: string };
  workerB: { id: string; employeeNo: string; fullName: string; status: string };
}

export interface DataHealthReport {
  checkedAt: string;
  healthy: boolean;
  summary: {
    totalDaysTracked: number;
    closedDays: number;
    openOrDraftDays: number;
    earliestDate: string | null;
    latestEnteredDate: string | null;
    gapDatesCount: number;
    workersTotal: number;
    workersActive: number;
    workersDisabledOrArchived: number;
    groupsTotal: number;
    groupsActive: number;
    attendanceActiveRecords: number;
    attendanceSoftDeletedRecords: number;
    equipmentTotal: number;
    equipmentLogsTotal: number;
    abortedWorksActive: number;
    reportArchiveCount: number;
    auditLogsCount: number;
    lastBackupAt: string | null;
    backupHistoryCount: number;
  };
  gapDates: string[];
  duplicateWorkers: DuplicateWorkerCandidate[];
  issues: DataHealthIssue[];
}

export function runDataHealthCheck(
  db: DatabaseState,
  referenceToday: DateKey = todayDamascus()
): DataHealthReport {
  const activeAttendance = db.attendance.filter((a) => !a.deletedAt);
  const softDeletedAttendance = db.attendance.filter((a) => Boolean(a.deletedAt));
  const activeAbortedWorks = db.abortedWorks.filter((aw) => !(aw as { deletedAt?: string }).deletedAt);

  const workerMap = new Map(db.workers.map((w) => [w.id, w]));
  const groupMap = new Map(db.groups.map((g) => [g.id, g]));

  // Distinct entered dates (attendance or equipmentLogs or non-draft dayLifecycles)
  const enteredDateSet = new Set<string>();
  for (const a of activeAttendance) enteredDateSet.add(a.date);
  for (const eq of db.equipmentLogs) {
    if (eq.workState !== 'unset') enteredDateSet.add(eq.date);
  }
  for (const [dt, lc] of Object.entries(db.dayLifecycles)) {
    if (lc.state !== 'draft' || lc.rollCallNames.length > 0) enteredDateSet.add(dt);
  }
  const sortedEnteredDates = [...enteredDateSet].sort();
  const earliestDate = sortedEnteredDates[0] ?? null;
  const latestEnteredDate = sortedEnteredDates[sortedEnteredDates.length - 1] ?? null;

  // Gap dates between earliest and latestEnteredDate (excluding fridays, holidays, stop_work)
  const gapDates: string[] = [];
  if (earliestDate && latestEnteredDate && earliestDate < latestEnteredDate) {
    let cursor = earliestDate;
    let guard = 0;
    while (cursor <= latestEnteredDate && guard < 1000) {
      if (!enteredDateSet.has(cursor)) {
        const dtType = resolveDayType(db, cursor);
        if (dtType !== 'friday' && dtType !== 'holiday' && dtType !== 'stop_work') {
          gapDates.push(cursor);
        }
      }
      cursor = addDays(cursor, 1);
      guard++;
    }
  }

  // 1. Duplicate active {date, workerId}
  const seenDateWorker = new Map<string, number>();
  const duplicatePairs: string[] = [];
  for (const rec of activeAttendance) {
    const key = `${rec.date}::${rec.workerId}`;
    const c = (seenDateWorker.get(key) ?? 0) + 1;
    seenDateWorker.set(key, c);
    if (c === 2) {
      const wName = workerMap.get(rec.workerId)?.fullName ?? rec.workerId;
      duplicatePairs.push(`${rec.date}: ${wName}`);
    }
  }

  // 2. Orphan attendance (workerId missing or groupId missing)
  const orphanWorkerSamples: string[] = [];
  const orphanGroupSamples: string[] = [];
  for (const rec of activeAttendance) {
    if (!workerMap.has(rec.workerId)) {
      orphanWorkerSamples.push(`${rec.date} -> workerId:${rec.workerId}`);
    }
    if (rec.groupId && !groupMap.has(rec.groupId)) {
      const wName = workerMap.get(rec.workerId)?.fullName ?? rec.workerId;
      orphanGroupSamples.push(`${rec.date} (${wName}) -> groupId:${rec.groupId}`);
    }
  }

  // 3. Closed days missing snapshot integrity
  const closedWithoutSnapshot: string[] = [];
  let closedDays = 0;
  let openOrDraftDays = 0;
  const allLifecycleDates = new Set<string>([...Object.keys(db.dayLifecycles), ...sortedEnteredDates]);
  for (const dt of allLifecycleDates) {
    const lc = db.dayLifecycles[dt];
    if (lc?.state === 'closed') {
      closedDays++;
      const hasRecords = activeAttendance.some((a) => a.date === dt);
      if (hasRecords && (!lc.snapshots || lc.snapshots.length === 0)) {
        closedWithoutSnapshot.push(dt);
      }
    } else {
      openOrDraftDays++;
    }
  }

  // 4. Future dates beyond today
  const futureAttendance = activeAttendance.filter((a) => a.date > referenceToday);

  // 5. Potential duplicate workers in master catalog
  const duplicateWorkers: DuplicateWorkerCandidate[] = [];
  const seenNorm = new Map<string, typeof db.workers[number]>();
  const seenPhone = new Map<string, typeof db.workers[number]>();
  for (const w of db.workers) {
    if (w.status === 'archived') continue;
    const norm = normalizeArabic(w.fullName);
    const prevByName = seenNorm.get(norm);
    if (prevByName && prevByName.id !== w.id) {
      duplicateWorkers.push({
        reason: 'تشابه تام في الاسم المطبع',
        workerA: { id: prevByName.id, employeeNo: prevByName.employeeNo, fullName: prevByName.fullName, status: prevByName.status },
        workerB: { id: w.id, employeeNo: w.employeeNo, fullName: w.fullName, status: w.status },
      });
    } else {
      seenNorm.set(norm, w);
    }

    const cleanPhone = (w.phone ?? '').replace(/\D+/g, '');
    if (cleanPhone.length >= 7) {
      const prevByPhone = seenPhone.get(cleanPhone);
      if (prevByPhone && prevByPhone.id !== w.id) {
        duplicateWorkers.push({
          reason: `رقم الهاتف مطابق (${w.phone})`,
          workerA: { id: prevByPhone.id, employeeNo: prevByPhone.employeeNo, fullName: prevByPhone.fullName, status: prevByPhone.status },
          workerB: { id: w.id, employeeNo: w.employeeNo, fullName: w.fullName, status: w.status },
        });
      } else {
        seenPhone.set(cleanPhone, w);
      }
    }
  }

  // 6. Standing assignments referencing missing worker or inactive/missing group
  const orphanStanding: string[] = [];
  for (const sa of db.standingAssignments) {
    if (!sa.active) continue;
    if (!workerMap.has(sa.workerId) || !groupMap.has(sa.groupId)) {
      orphanStanding.push(`${sa.id} (${sa.workerId} -> ${sa.groupId})`);
    }
  }

  // 7. Backup status
  const backupHistory = db.backupHistory ?? [];
  const lastBackupAt =
    backupHistory.length > 0
      ? backupHistory[backupHistory.length - 1].createdAt
      : db.settings.lastAutoBackupAt ?? null;

  const issues: DataHealthIssue[] = [];
  if (duplicatePairs.length > 0) {
    issues.push({
      severity: 'blocker',
      code: 'DUPLICATE_DAY_WORKER',
      title: 'تكرار سجل حضور لنفس العامل في نفس اليوم',
      details: 'يوجد أكثر من سجل نشط لنفس العامل في تاريخ واحد',
      count: duplicatePairs.length,
      samples: duplicatePairs.slice(0, 10),
    });
  }
  if (orphanWorkerSamples.length > 0) {
    issues.push({
      severity: 'high',
      code: 'ORPHAN_ATTENDANCE_WORKER',
      title: 'سجلات حضور تشير إلى عمال غير موجودين',
      details: 'مراجع workerId مفقودة في دليل العمال',
      count: orphanWorkerSamples.length,
      samples: orphanWorkerSamples.slice(0, 10),
    });
  }
  if (orphanGroupSamples.length > 0) {
    issues.push({
      severity: 'medium',
      code: 'ORPHAN_ATTENDANCE_GROUP',
      title: 'سجلات حضور تشير إلى مجموعات محذوفة',
      details: 'مراجع groupId غير موجودة في قائمة المجموعات',
      count: orphanGroupSamples.length,
      samples: orphanGroupSamples.slice(0, 10),
    });
  }
  if (closedWithoutSnapshot.length > 0) {
    issues.push({
      severity: 'medium',
      code: 'CLOSED_MISSING_SNAPSHOT',
      title: 'أيام مغلقة بدون لقطة محفوظة',
      details: 'أيام حالتها مغلقة وتحتاج لقطة مجمدة لحماية أسماء العمال والمجموعات',
      count: closedWithoutSnapshot.length,
      samples: closedWithoutSnapshot.slice(0, 10),
    });
  }
  if (orphanStanding.length > 0) {
    issues.push({
      severity: 'medium',
      code: 'ORPHAN_STANDING_ASSIGNMENT',
      title: 'تكليفات ثابتة مرتبطة بكيان غير موجود',
      details: 'مراجع غير صالحة في التكليفات الثابتة',
      count: orphanStanding.length,
      samples: orphanStanding.slice(0, 10),
    });
  }
  if (duplicateWorkers.length > 0) {
    issues.push({
      severity: 'low',
      code: 'POTENTIAL_DUPLICATE_WORKERS',
      title: 'عمال محتملو التكرار في القاعدة الدائمة',
      details: 'يمكن مراجعتهم ودمج المكرر من شاشة العمال دون فقدان أي تاريخ',
      count: duplicateWorkers.length,
      samples: duplicateWorkers.slice(0, 10).map((d) => `${d.workerA.fullName} ↔ ${d.workerB.fullName}`),
    });
  }
  if (gapDates.length > 0) {
    issues.push({
      severity: 'low',
      code: 'GAP_WORKING_DATES',
      title: 'أيام عمل فارغة بين أول وآخر يوم مسجل',
      details: 'تواريخ عمل اعتيادية لا تحوي إدخالات حضور أو آليات (قد تكون أيام توقف أو بانتظار الإدخال)',
      count: gapDates.length,
      samples: gapDates.slice(0, 10),
    });
  }
  if (futureAttendance.length > 0) {
    issues.push({
      severity: 'low',
      code: 'FUTURE_RECORDS',
      title: 'سجلات مسجلة بتواريخ مستقبلية',
      details: `تتجاوز تاريخ اليوم المرجعي ${referenceToday}`,
      count: futureAttendance.length,
      samples: futureAttendance.slice(0, 10).map((a) => `${a.date}: ${workerMap.get(a.workerId)?.fullName ?? a.workerId}`),
    });
  }

  const hasHighOrBlocker = issues.some((i) => i.severity === 'blocker' || i.severity === 'high');

  return {
    checkedAt: new Date().toISOString(),
    healthy: !hasHighOrBlocker,
    summary: {
      totalDaysTracked: allLifecycleDates.size,
      closedDays,
      openOrDraftDays,
      earliestDate,
      latestEnteredDate,
      gapDatesCount: gapDates.length,
      workersTotal: db.workers.length,
      workersActive: db.workers.filter((w) => w.status === 'active').length,
      workersDisabledOrArchived: db.workers.filter((w) => w.status !== 'active').length,
      groupsTotal: db.groups.length,
      groupsActive: db.groups.filter((g) => g.active !== false).length,
      attendanceActiveRecords: activeAttendance.length,
      attendanceSoftDeletedRecords: softDeletedAttendance.length,
      equipmentTotal: db.equipment.length,
      equipmentLogsTotal: db.equipmentLogs.length,
      abortedWorksActive: activeAbortedWorks.length,
      reportArchiveCount: db.reportArchive.length,
      auditLogsCount: db.auditLogs.length,
      lastBackupAt,
      backupHistoryCount: backupHistory.length,
    },
    gapDates,
    duplicateWorkers,
    issues,
  };
}
