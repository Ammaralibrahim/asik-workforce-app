import { evaluateAttendance, ShiftTemplateRef } from '../../core/attendance-calc.ts';
import { getDormancyAlerts } from '../../core/dormancy.ts';
import { evaluateEquipmentLog } from '../../core/equipment-calc.ts';
import { getDayEquipmentRoster } from '../../core/equipment-fleet.ts';
import { buildHoursSummary, HoursSummaryQuery, HoursSummaryResult } from '../../core/hours-summary.ts';
import {
  buildDayModel,
  buildEquipmentPeriodReport,
  buildEquipmentReportModel,
  DayReportModel,
  type EquipmentDailyReportModel,
  type EquipmentPeriodReportResult,
} from '../../core/report-model.ts';
import { addDays, DateKey, diffDays, isFriday, todayDamascus } from '../../core/time.ts';
import { AttendanceRecord, DatabaseState, ShiftTemplate, Worker } from '../types.ts';

/**
 * Resolves a worker's suggested group ONLY when explicitly marking attendance on a specific date.
 * Never creates attendance rows on its own.
 */
export function resolveEffectiveGroupForWorker(
  db: DatabaseState,
  worker: Pick<Worker, 'id' | 'defaultGroupId'>,
  date: DateKey
): string | undefined {
  const standing = db.standingAssignments.find(
    (sa) =>
      sa.workerId === worker.id &&
      sa.active &&
      sa.effectiveFrom <= date &&
      (!sa.effectiveTo || sa.effectiveTo >= date)
  );
  if (standing) return standing.groupId;
  return worker.defaultGroupId;
}

/**
 * Resolves the engineer name for a group on a specific date, checking single-day overrides first,
 * then falling back to the persistent WorkGroup.engineerName.
 */
export function resolveEffectiveGroupEngineer(
  db: DatabaseState,
  groupId: string | undefined,
  date: DateKey
): string | undefined {
  if (!groupId) return undefined;
  const lc = db.dayLifecycles[date];
  const dayOverride = lc?.groupEngineerOverrides?.[groupId]?.engineerName;
  if (dayOverride) return dayOverride;
  return db.groups.find((g) => g.id === groupId)?.engineerName;
}

/**
 * Populates frozen snapshot names onto an AttendanceRecord and builds snapshot dictionaries for day close.
 */
export function stampAttendanceSnapshots(db: DatabaseState, rec: AttendanceRecord, date: DateKey) {
  const w = db.workers.find((x) => x.id === rec.workerId);
  const g = rec.groupId ? db.groups.find((x) => x.id === rec.groupId) : undefined;
  if (w) {
    rec.workerSnapshotName = w.fullName;
    rec.workerSnapshotTrade = w.trade;
  }
  if (g) {
    rec.groupSnapshotName = g.name;
    rec.engineerSnapshotName = resolveEffectiveGroupEngineer(db, g.id, date);
  }
}

/**
 * Enforces database-level per-day invariants before saving:
 * 1. Unique {date, workerId} across active (!deletedAt) rows
 * 2. Valid workerId reference
 * 3. Valid groupId reference (when specified)
 */
export function checkDatabaseDayInvariants(
  db: DatabaseState,
  date: DateKey
): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  const workerIds = new Set(db.workers.map((w) => w.id));
  const groupIds = new Set(db.groups.map((g) => g.id));
  const seenWorkers = new Set<string>();

  for (const rec of db.attendance) {
    if (rec.date !== date || rec.deletedAt) continue;
    if (seenWorkers.has(rec.workerId)) {
      errors.push(`تكرار سجل الحضور للعامل ${rec.workerId} في يوم ${date}`);
    }
    seenWorkers.add(rec.workerId);
    if (!workerIds.has(rec.workerId)) {
      errors.push(`مرجع عامل غير صالح (${rec.workerId}) في يوم ${date}`);
    }
    if (rec.groupId && !groupIds.has(rec.groupId)) {
      errors.push(`مرجع مجموعة غير صالح (${rec.groupId}) في يوم ${date}`);
    }
  }

  const overrides = db.dayLifecycles[date]?.groupEngineerOverrides;
  if (overrides) {
    for (const grpId of Object.keys(overrides)) {
      if (!groupIds.has(grpId)) {
        errors.push(`تجاوز مهندس ليوم ${date} يشير لمجموعة غير موجودة (${grpId})`);
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

/**
 * Builds a DayReportModel from DB state, guaranteeing closed days read frozen snapshots
 * and respecting settings.showEmptyGroupsInReport (hidden by default).
 */
export function buildDayReportModelFromDb(
  db: DatabaseState,
  date: DateKey,
  opts?: { showEmptyGroups?: boolean }
): DayReportModel {
  const lc = db.dayLifecycles[date];
  const isClosed = lc?.state === 'closed';
  const latestSnap = lc?.snapshots?.length ? lc.snapshots[lc.snapshots.length - 1] : undefined;
  const activeRecords = db.attendance.filter((a) => a.date === date && !a.deletedAt);
  const showEmptyGroups =
    opts?.showEmptyGroups !== undefined
      ? opts.showEmptyGroups
      : Boolean(db.settings.showEmptyGroupsInReport);

  return buildDayModel({
    date,
    companyName: db.settings.companyName,
    projectName: db.settings.projectName,
    siteName: db.settings.siteName,
    workers: db.workers,
    groups: db.groups,
    records: activeRecords,
    rollCallNames: lc?.rollCallNames ?? [],
    isDraftOrOverridden: !isClosed,
    isClosed,
    showEmptyGroups,
    groupEngineerOverrides:
      (isClosed && latestSnap?.groupEngineerOverrides) || lc?.groupEngineerOverrides,
    snapshotWorkerNames: latestSnap?.workerNames,
    snapshotGroupNames: latestSnap?.groupNames,
  });
}

export function resolveDayType(db: DatabaseState, date: DateKey): string {
  const override = db.dayTypeOverrides.find((d) => d.date === date);
  if (override) return override.dayType;
  if (isFriday(date)) return 'friday';
  return 'normal';
}

export function resolveShiftForDate(db: DatabaseState, date: DateKey, dayType: string): ShiftTemplateRef {
  const candidates = db.shiftTemplates
    .filter((s) => s.effectiveFrom <= date)
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
  const tmpl: ShiftTemplate = candidates[0] ?? db.shiftTemplates[0];
  let start = tmpl.start;
  let end = tmpl.end;
  if (dayType === 'friday' && tmpl.fridayStart && tmpl.fridayEnd) {
    start = tmpl.fridayStart;
    end = tmpl.fridayEnd;
  } else if (dayType === 'ramadan' && tmpl.ramadanStart && tmpl.ramadanEnd) {
    start = tmpl.ramadanStart;
    end = tmpl.ramadanEnd;
  }
  return {
    start,
    end,
    lunchStart: tmpl.lunchStart,
    lunchEnd: tmpl.lunchEnd,
    graceMinutes: tmpl.graceMinutes,
    autoLunchDeduct: tmpl.autoLunchDeduct,
    maxMinutes: tmpl.maxMinutes,
  };
}

function normalizeBreaks(breaks: { start: string; end?: string; kind: string; countedAsWork?: boolean }[]) {
  return (breaks ?? []).map((b) => ({
    start: b.start,
    end: b.end,
    kind: b.kind,
    countedAsWork: Boolean(b.countedAsWork),
  }));
}

export function checkDayClosingReadiness(db: DatabaseState, date: DateKey) {
  const dayType = resolveDayType(db, date);
  const shift = resolveShiftForDate(db, date, dayType);
  const dayRecords = db.attendance.filter((a) => a.date === date && !a.deletedAt);
  const lifecycle = db.dayLifecycles[date];
  const dayInv = checkDatabaseDayInvariants(db, date);

  const blockers: string[] = [...dayInv.errors];
  const warnings: string[] = [];

  for (const rec of dayRecords) {
    const w = db.workers.find((x) => x.id === rec.workerId);
    const name = w?.fullName ?? rec.workerId;
    const evalRes = evaluateAttendance({
      status: rec.status,
      segments: rec.segments,
      breaks: normalizeBreaks(rec.breaks),
      shift,
      manualMinutes: rec.manualMinutes,
      manualReason: rec.manualReason,
      overrides: rec.overrides,
    });
    for (const fl of evalRes.flags) {
      if (fl.level === 'error') {
        blockers.push(`${name}: ${fl.message}`);
      } else if (fl.code === 'MISSING_OUT' && !rec.explicitNoOutAck) {
        blockers.push(`${name}: لم يسجل وقت الخروج — يرجى إدخال الخروج أو تأكيد "لم يسجل خروج"`);
      } else if (fl.code === 'ASSUMED_TIME' && db.settings.requireExplicitTimesToClose) {
        blockers.push(`${name}: وقت الدخول مفترض ومطلوب إدخال وقت صريح حسب الإعدادات`);
      } else if (fl.level === 'warning') {
        warnings.push(`${name}: ${fl.message}`);
      }
    }
    if (rec.status === 'present' && !rec.groupId) {
      warnings.push(`${name}: حاضر ولكنه بانتظار التوزيع على مجموعة`);
    }
  }

  // Reconcile roll call names
  if (lifecycle && lifecycle.rollCallNames.length > 0) {
    const presentNames = new Set(
      dayRecords
        .filter((r) => r.status === 'present')
        .map((r) => db.workers.find((w) => w.id === r.workerId)?.fullName)
        .filter(Boolean)
    );
    const missingFromPresent = lifecycle.rollCallNames.filter((n) => !presentNames.has(n));
    if (missingFromPresent.length > 0) {
      warnings.push(`يوجد ${missingFromPresent.length} أسماء في التفقد الصباحي لم توثق كحضور بعد`);
    }
  }

  // Equipment logs check (using daily effective roster + critical timing validation)
  const dayEquipLogs = db.equipmentLogs.filter((l) => l.date === date);
  const logByEq = new Map(dayEquipLogs.map((l) => [l.equipmentId, l]));
  const dayRoster = getDayEquipmentRoster(
    db.equipment,
    dayEquipLogs,
    date,
    lifecycle?.equipmentOrderSnapshot
  );
  const unsetCount = dayRoster.filter(
    (eq) => (logByEq.get(eq.id)?.workState ?? 'unset') === 'unset'
  ).length;
  if (dayRoster.length > 0 && unsetCount > 0) {
    warnings.push(
      `سجلات الآليات غير مكتملة: ${unsetCount} من أصل ${dayRoster.length} آلية ما زالت «لم يُسجَّل»`
    );
  }
  for (const eq of dayRoster) {
    const log = logByEq.get(eq.id);
    if (!log) continue;
    const ev = evaluateEquipmentLog({
      log: {
        workState: log.workState,
        breakMode: log.breakMode,
        notWorkedReason: log.notWorkedReason,
        startTime: log.startTime,
        breakStart: log.breakStart,
        breakEnd: log.breakEnd,
        endTime: log.endTime,
        allowOvernight: log.allowOvernight,
        overrideReason: log.overrideReason,
      },
      dayType,
      maxDailyMinutes: db.settings.maxEquipmentDailyMinutes ?? 840,
    });
    if (ev.hasCriticalWithoutOverride) {
      const msg = ev.issues.find((i) => i.level === 'critical')?.message ?? 'خطأ حرج في التوقيت';
      blockers.push(`الآلية ${eq.name}: ${msg}`);
    } else if (ev.issues.length > 0) {
      warnings.push(`الآلية ${eq.name}: ${ev.issues[0].message}`);
    }
  }

  return {
    canClose: blockers.length === 0,
    blockers,
    warnings,
    recordCount: dayRecords.length,
  };
}

export function buildDayEquipmentModel(db: DatabaseState, date: DateKey): EquipmentDailyReportModel {
  const lifecycle = db.dayLifecycles[date];
  return buildEquipmentReportModel({
    date,
    companyName: db.settings.companyName,
    projectName: db.settings.projectName,
    siteName: db.settings.siteName,
    footerNote: db.settings.reportFooterNote,
    dayState: lifecycle?.state ?? 'entered',
    dayType: resolveDayType(db, date),
    maxDailyMinutes: db.settings.maxEquipmentDailyMinutes ?? 840,
    contractors: db.contractors,
    equipment: db.equipment,
    logs: db.equipmentLogs,
    dayOrderSnapshot: lifecycle?.equipmentOrderSnapshot,
  });
}

export function computeEquipmentPeriodReport(
  db: DatabaseState,
  query: {
    from: DateKey;
    to: DateKey;
    equipmentIds?: string[];
    contractorIds?: string[];
    types?: string[];
  }
): EquipmentPeriodReportResult {
  const from = query.from <= query.to ? query.from : query.to;
  const to = query.from <= query.to ? query.to : query.from;
  const dates = enumerateDates(from, to);

  const dayStates: Record<string, 'draft' | 'entered' | 'closed' | 'reopened'> = {};
  const daySnapshots: Record<string, NonNullable<DatabaseState['dayLifecycles'][string]['equipmentOrderSnapshot']>> = {};
  for (const dt of dates) {
    const lc = db.dayLifecycles[dt];
    if (lc) {
      dayStates[dt] = lc.state;
      if (lc.equipmentOrderSnapshot) daySnapshots[dt] = lc.equipmentOrderSnapshot;
    }
  }

  return buildEquipmentPeriodReport({
    dates,
    contractors: db.contractors,
    equipment: db.equipment,
    logs: db.equipmentLogs,
    dayStates,
    daySnapshots,
    filterEquipmentIds: query.equipmentIds,
    filterContractorIds: query.contractorIds,
    filterTypes: query.types,
  });
}

export function enumerateDates(from: DateKey, to: DateKey): DateKey[] {
  const dates: DateKey[] = [];
  let cursor = from;
  let guard = 0;
  while (cursor <= to && guard < 400) {
    dates.push(cursor);
    cursor = addDays(cursor, 1);
    guard++;
  }
  return dates;
}

export function computeHoursSummary(
  db: DatabaseState,
  query: HoursSummaryQuery
): HoursSummaryResult {
  const dates = enumerateDates(
    query.from <= query.to ? query.from : query.to,
    query.from <= query.to ? query.to : query.from
  );
  const nonWorkingStatuses = db.settings.vocabularies.attendanceStatuses
    .filter((s) => !s.working)
    .map((s) => s.code);

  const dayRecords = dates.map((dt) => {
    const lc = db.dayLifecycles[dt];
    const status: 'open' | 'closed' | 'reopened' =
      lc?.state === 'closed' ? 'closed' : lc?.state === 'reopened' ? 'reopened' : 'open';
    return {
      date: dt,
      dayType: resolveDayType(db, dt),
      status,
    };
  });

  return buildHoursSummary({
    query,
    projectName: db.settings.projectName,
    workers: db.workers,
    groups: db.groups.map((g) => ({
      id: g.id,
      name: g.name,
      defaultAreaId: g.workAreaId,
    })),
    workAreas: db.workAreas,
    contractors: db.contractors,
    equipments: db.equipment.map((e) => ({
      id: e.id,
      code: e.code,
      name: e.name,
      kind: e.equipmentClass,
      contractorId: e.contractorId ?? '',
    })),
    shifts: db.shiftTemplates,
    attendance: db.attendance
      .filter((a) => !a.deletedAt)
      .map((a) => ({
        ...a,
        breaks: normalizeBreaks(a.breaks),
      })),
    equipmentLogs: db.equipmentLogs,
    dayRecords,
    nonWorkingStatuses,
  });
}

export function computeDashboardAlerts(db: DatabaseState, today: DateKey = todayDamascus()) {
  const lastPresentMap = new Map<string, DateKey>();
  for (const rec of db.attendance) {
    if (!rec.deletedAt && rec.status === 'present') {
      const prev = lastPresentMap.get(rec.workerId);
      if (!prev || rec.date > prev) {
        lastPresentMap.set(rec.workerId, rec.date);
      }
    }
  }

  const excludedDates: DateKey[] = [];
  for (let i = 0; i < 60; i++) {
    const dt = addDays(today, -i);
    const dtType = resolveDayType(db, dt);
    if (dtType === 'friday' || dtType === 'holiday' || dtType === 'stop_work') {
      excludedDates.push(dt);
    }
  }

  const dormancyRaw = getDormancyAlerts({
    workers: db.workers
      .filter((w) => !w.dormancyIgnored && (!w.dormancySnoozedUntil || w.dormancySnoozedUntil <= today))
      .map((w) => ({
        id: w.id,
        status: w.status,
        lastPresent: lastPresentMap.get(w.id) ?? null,
      })),
    today,
    thresholdDays: db.settings.dormancyThresholdDays,
    excludedDates,
  });

  const dormancyAlerts = dormancyRaw.map((a) => {
    const w = db.workers.find((x) => x.id === a.workerId)!;
    return {
      workerId: w.id,
      workerName: w.fullName,
      employeeNo: w.employeeNo,
      daysAbsent: a.daysAbsent,
      lastPresent: lastPresentMap.get(w.id) ?? null,
      message: `العامل ${w.fullName} غائب منذ ${a.daysAbsent} يوماً — هل تريد تعطيله؟`,
    };
  });

  const permitAlerts: {
    workerId: string;
    workerName: string;
    documentLabel: string;
    documentNumber: string;
    expiryDate: DateKey;
    daysRemaining: number;
    expired: boolean;
  }[] = [];

  for (const w of db.workers) {
    if (w.status !== 'active') continue;
    for (const doc of w.documents) {
      if (!doc.expiryDate) continue;
      const daysRem = diffDays(today, doc.expiryDate);
      if (daysRem <= db.settings.permitAlertLeadDays) {
        permitAlerts.push({
          workerId: w.id,
          workerName: w.fullName,
          documentLabel: doc.label,
          documentNumber: doc.number,
          expiryDate: doc.expiryDate,
          daysRemaining: daysRem,
          expired: daysRem < 0,
        });
      }
    }
  }

  return {
    dormancyAlerts,
    permitAlerts: permitAlerts.sort((a, b) => a.daysRemaining - b.daysRemaining),
  };
}
