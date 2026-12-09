import { evaluateAttendance, ShiftTemplateRef, BreakItem, Segment, AttendanceOverride } from './attendance-calc.ts';
import { evaluateEquipmentLog, EquipmentBreakMode, EquipmentWorkState } from './equipment-calc.ts';
import { DateKey, HHmm, roundMinutes } from './time.ts';

export type HoursSummaryScopeType =
  | 'worker'
  | 'group'
  | 'contractor'
  | 'equipment'
  | 'area'
  | 'project';

export interface HoursSummaryQuery {
  type: HoursSummaryScopeType;
  targetIds?: string[];
  from: DateKey;
  to: DateKey;
  includeEquipment?: boolean;
}

export interface HoursSummaryWorkerRow {
  seq: number;
  workerId: string;
  employeeNo: string;
  workerName: string;
  trade: string;
  groupName: string;
  daysRecorded: number;
  daysPresent: number;
  daysAbsent: number;
  daysNonWorking: number;
  grossMinutes: number;
  breakMinutes: number;
  netMinutes: number;
  netHours: number;
  lateMinutes: number;
  earlyExitMinutes: number;
  fridayMinutes: number;
  holidayMinutes: number;
  manualEntries: number;
  overrideEntries: number;
}

export interface HoursSummaryEquipmentRow {
  seq: number;
  equipmentId: string;
  code: string;
  name: string;
  kind: string;
  contractorName: string;
  daysRecorded: number;
  daysWorked: number;
  daysStandby: number;
  daysBreakdownOrStopped: number;
  grossMinutes: number;
  breakMinutes: number;
  netMinutes: number;
  netHours: number;
  standbyMinutes: number;
  tripsCount: number;
}

export interface HoursSummaryTotals {
  workerCount: number;
  totalDaysRecorded: number;
  totalPresentDays: number;
  totalAbsentDays: number;
  totalNonWorkingDays: number;
  totalWorkerGrossMinutes: number;
  totalWorkerBreakMinutes: number;
  totalWorkerNetMinutes: number;
  totalWorkerNetHours: number;
  totalLateMinutes: number;
  totalEarlyExitMinutes: number;
  totalFridayMinutes: number;
  totalHolidayMinutes: number;
  equipmentCount: number;
  totalEquipmentWorkedDays: number;
  totalEquipmentStandbyDays: number;
  totalEquipmentGrossMinutes: number;
  totalEquipmentBreakMinutes: number;
  totalEquipmentNetMinutes: number;
  totalEquipmentNetHours: number;
  totalEquipmentStandbyMinutes: number;
  totalTrips: number;
}

export interface HoursSummaryResult {
  type: HoursSummaryScopeType;
  scopeLabelAr: string;
  targetLabelAr: string;
  from: DateKey;
  to: DateKey;
  daysCount: number;
  openDaysInRange: DateKey[];
  workerRows: HoursSummaryWorkerRow[];
  equipmentRows: HoursSummaryEquipmentRow[];
  totals: HoursSummaryTotals;
}

export interface HoursSummaryBuildInput {
  query: HoursSummaryQuery;
  projectName: string;
  workers: {
    id: string;
    employeeNo: string;
    fullName: string;
    trade: string;
    defaultGroupId?: string;
    defaultShiftId?: string;
    status: string;
  }[];
  groups: {
    id: string;
    name: string;
    defaultAreaId?: string;
  }[];
  workAreas: {
    id: string;
    name: string;
  }[];
  contractors: {
    id: string;
    name: string;
  }[];
  equipments: {
    id: string;
    code: string;
    name: string;
    kind: string;
    contractorId: string;
    defaultAreaId?: string;
  }[];
  shifts: {
    id: string;
    start: HHmm;
    end: HHmm;
    lunchStart?: HHmm;
    lunchEnd?: HHmm;
    graceMinutes: number;
    autoLunchDeduct: boolean;
    maxMinutes: number;
  }[];
  attendance: {
    date: DateKey;
    workerId: string;
    status: string;
    groupId?: string;
    areaId?: string;
    shiftId?: string;
    segments: Segment[];
    breaks: BreakItem[];
    manualMinutes?: number;
    manualReason?: string;
    overrides?: AttendanceOverride[];
  }[];
  equipmentLogs: {
    date: DateKey;
    equipmentId: string;
    areaId?: string;
    workState: EquipmentWorkState;
    breakMode: EquipmentBreakMode;
    startTime?: HHmm;
    breakStart?: HHmm;
    breakEnd?: HHmm;
    endTime?: HHmm;
    tripsCount?: number;
  }[];
  dayRecords: {
    date: DateKey;
    dayType: string;
    status: 'open' | 'closed' | 'reopened';
  }[];
  nonWorkingStatuses?: string[];
  roundingRule?: 'none' | 'nearest_5' | 'nearest_15' | 'floor_15' | 'ceil_15';
}

const SCOPE_LABELS: Record<HoursSummaryScopeType, string> = {
  worker: 'حسب العامل',
  group: 'حسب المجموعة / المشرف',
  contractor: 'حسب المقاول (صاحب الآليات)',
  equipment: 'حسب الآلية',
  area: 'حسب منطقة العمل',
  project: 'ملخص المشروع الكامل',
};

export function buildHoursSummary(input: HoursSummaryBuildInput): HoursSummaryResult {
  const { query } = input;
  const from = query.from <= query.to ? query.from : query.to;
  const to = query.from <= query.to ? query.to : query.from;
  const targetSet = new Set((query.targetIds ?? []).filter(Boolean));
  const hasTargets = targetSet.size > 0;

  const groupMap = new Map(input.groups.map((g) => [g.id, g]));
  const areaMap = new Map(input.workAreas.map((a) => [a.id, a]));
  const contractorMap = new Map(input.contractors.map((c) => [c.id, c]));
  const workerMap = new Map(input.workers.map((w) => [w.id, w]));
  const equipmentMap = new Map(input.equipments.map((e) => [e.id, e]));
  const defaultShift: ShiftTemplateRef = input.shifts[0] ?? {
    start: '07:00',
    end: '16:00',
    lunchStart: '12:00',
    lunchEnd: '13:00',
    graceMinutes: 15,
    autoLunchDeduct: false,
    maxMinutes: 720,
  };
  const shiftMap = new Map(input.shifts.map((s) => [s.id, s]));
  const dayTypeMap = new Map(input.dayRecords.map((d) => [d.date, d.dayType]));
  const dayStatusMap = new Map(input.dayRecords.map((d) => [d.date, d.status]));

  const daysInRangeSet = new Set<DateKey>();
  const openDaysSet = new Set<DateKey>();

  // Filter attendance records by date & scope
  const matchedAttendance = input.attendance.filter((rec) => {
    if (rec.date < from || rec.date > to) return false;
    if (query.type === 'contractor' || query.type === 'equipment') return false;
    if (!hasTargets || query.type === 'project') return true;
    if (query.type === 'worker') return targetSet.has(rec.workerId);
    if (query.type === 'group') {
      const gid = rec.groupId ?? workerMap.get(rec.workerId)?.defaultGroupId;
      return Boolean(gid && targetSet.has(gid));
    }
    if (query.type === 'area') {
      const grp = rec.groupId ? groupMap.get(rec.groupId) : undefined;
      const aid = rec.areaId ?? grp?.defaultAreaId;
      return Boolean(aid && targetSet.has(aid));
    }
    return true;
  });

  // Filter equipment logs by date & scope
  const includeEquipment =
    query.includeEquipment ??
    (query.type === 'contractor' ||
      query.type === 'equipment' ||
      query.type === 'project' ||
      query.type === 'area');

  const matchedEquipmentLogs = includeEquipment
    ? input.equipmentLogs.filter((log) => {
        if (log.date < from || log.date > to) return false;
        const eq = equipmentMap.get(log.equipmentId);
        if (!eq) return false;
        if (!hasTargets || query.type === 'project') return true;
        if (query.type === 'equipment') return targetSet.has(log.equipmentId);
        if (query.type === 'contractor') return targetSet.has(eq.contractorId);
        if (query.type === 'area') {
          const aid = log.areaId ?? eq.defaultAreaId;
          return Boolean(aid && targetSet.has(aid));
        }
        return false;
      })
    : [];

  for (const r of matchedAttendance) daysInRangeSet.add(r.date);
  for (const l of matchedEquipmentLogs) daysInRangeSet.add(l.date);
  for (const d of daysInRangeSet) {
    const st = dayStatusMap.get(d);
    if (!st || st === 'open' || st === 'reopened') openDaysSet.add(d);
  }

  // Aggregate worker rows
  const workerAgg = new Map<string, HoursSummaryWorkerRow>();
  for (const rec of matchedAttendance) {
    const w = workerMap.get(rec.workerId);
    if (!w) continue;
    const shift =
      shiftMap.get(rec.shiftId ?? w.defaultShiftId ?? '') ?? defaultShift;
    const evalRes = evaluateAttendance({
      status: rec.status,
      segments: rec.segments,
      breaks: rec.breaks,
      shift,
      manualMinutes: rec.manualMinutes,
      manualReason: rec.manualReason,
      overrides: rec.overrides,
      nonWorkingStatuses: input.nonWorkingStatuses,
    });
    const roundedNet =
      input.roundingRule && input.roundingRule !== 'none'
        ? roundMinutes(evalRes.netMinutes, input.roundingRule)
        : evalRes.netMinutes;
    const dayType = dayTypeMap.get(rec.date) ?? 'workday';
    const grp = rec.groupId
      ? groupMap.get(rec.groupId)
      : w.defaultGroupId
      ? groupMap.get(w.defaultGroupId)
      : undefined;

    let row = workerAgg.get(w.id);
    if (!row) {
      row = {
        seq: 0,
        workerId: w.id,
        employeeNo: w.employeeNo,
        workerName: w.fullName,
        trade: w.trade,
        groupName: grp?.name ?? 'بدون مجموعة',
        daysRecorded: 0,
        daysPresent: 0,
        daysAbsent: 0,
        daysNonWorking: 0,
        grossMinutes: 0,
        breakMinutes: 0,
        netMinutes: 0,
        netHours: 0,
        lateMinutes: 0,
        earlyExitMinutes: 0,
        fridayMinutes: 0,
        holidayMinutes: 0,
        manualEntries: 0,
        overrideEntries: 0,
      };
      workerAgg.set(w.id, row);
    }

    row.daysRecorded += 1;
    if (rec.status === 'present') {
      row.daysPresent += 1;
    } else if (rec.status === 'absent') {
      row.daysAbsent += 1;
    } else {
      row.daysNonWorking += 1;
    }

    row.grossMinutes += evalRes.grossMinutes;
    row.breakMinutes += evalRes.breakMinutes;
    row.netMinutes += roundedNet;
    row.lateMinutes += evalRes.lateMinutes;
    row.earlyExitMinutes += evalRes.earlyExitMinutes;
    if (dayType === 'friday') row.fridayMinutes += roundedNet;
    if (dayType === 'holiday') row.holidayMinutes += roundedNet;
    if (evalRes.isManualHours) row.manualEntries += 1;
    if (evalRes.hasOverride) row.overrideEntries += 1;
  }

  const workerRows = [...workerAgg.values()]
    .sort((a, b) => a.workerName.localeCompare(b.workerName, 'ar'))
    .map((r, i) => ({
      ...r,
      seq: i + 1,
      netHours: Math.round((r.netMinutes / 60) * 100) / 100,
    }));

  // Aggregate equipment rows
  const eqAgg = new Map<string, HoursSummaryEquipmentRow>();
  for (const log of matchedEquipmentLogs) {
    const eq = equipmentMap.get(log.equipmentId);
    if (!eq) continue;
    if (log.workState === 'unset') continue;
    const contractor = contractorMap.get(eq.contractorId);
    const dayType = dayTypeMap.get(log.date) ?? 'workday';
    const evalEq = evaluateEquipmentLog({
      log,
      dayType,
    });

    let row = eqAgg.get(eq.id);
    if (!row) {
      row = {
        seq: 0,
        equipmentId: eq.id,
        code: eq.code,
        name: eq.name,
        kind: eq.kind,
        contractorName: contractor?.name ?? '—',
        daysRecorded: 0,
        daysWorked: 0,
        daysStandby: 0,
        daysBreakdownOrStopped: 0,
        grossMinutes: 0,
        breakMinutes: 0,
        netMinutes: 0,
        netHours: 0,
        standbyMinutes: 0,
        tripsCount: 0,
      };
      eqAgg.set(eq.id, row);
    }

    row.daysRecorded += 1;
    if (log.workState === 'worked') row.daysWorked += 1;
    else if (log.workState === 'standby') row.daysStandby += 1;
    else row.daysBreakdownOrStopped += 1;

    row.grossMinutes += evalEq.grossMinutes;
    row.breakMinutes += evalEq.breakMinutes;
    row.netMinutes += evalEq.netMinutes;
    row.standbyMinutes += evalEq.standbyMinutes;
    row.tripsCount += log.tripsCount ?? 0;
  }

  const equipmentRows = [...eqAgg.values()]
    .sort((a, b) => a.name.localeCompare(b.name, 'ar'))
    .map((r, i) => ({
      ...r,
      seq: i + 1,
      netHours: Math.round((r.netMinutes / 60) * 100) / 100,
    }));

  const totalWorkerNetMinutes = workerRows.reduce((s, r) => s + r.netMinutes, 0);
  const totalEquipmentNetMinutes = equipmentRows.reduce((s, r) => s + r.netMinutes, 0);

  const totals: HoursSummaryTotals = {
    workerCount: workerRows.length,
    totalDaysRecorded: workerRows.reduce((s, r) => s + r.daysRecorded, 0),
    totalPresentDays: workerRows.reduce((s, r) => s + r.daysPresent, 0),
    totalAbsentDays: workerRows.reduce((s, r) => s + r.daysAbsent, 0),
    totalNonWorkingDays: workerRows.reduce((s, r) => s + r.daysNonWorking, 0),
    totalWorkerGrossMinutes: workerRows.reduce((s, r) => s + r.grossMinutes, 0),
    totalWorkerBreakMinutes: workerRows.reduce((s, r) => s + r.breakMinutes, 0),
    totalWorkerNetMinutes,
    totalWorkerNetHours: Math.round((totalWorkerNetMinutes / 60) * 100) / 100,
    totalLateMinutes: workerRows.reduce((s, r) => s + r.lateMinutes, 0),
    totalEarlyExitMinutes: workerRows.reduce((s, r) => s + r.earlyExitMinutes, 0),
    totalFridayMinutes: workerRows.reduce((s, r) => s + r.fridayMinutes, 0),
    totalHolidayMinutes: workerRows.reduce((s, r) => s + r.holidayMinutes, 0),
    equipmentCount: equipmentRows.length,
    totalEquipmentWorkedDays: equipmentRows.reduce((s, r) => s + r.daysWorked, 0),
    totalEquipmentStandbyDays: equipmentRows.reduce((s, r) => s + r.daysStandby, 0),
    totalEquipmentGrossMinutes: equipmentRows.reduce((s, r) => s + r.grossMinutes, 0),
    totalEquipmentBreakMinutes: equipmentRows.reduce((s, r) => s + r.breakMinutes, 0),
    totalEquipmentNetMinutes,
    totalEquipmentNetHours: Math.round((totalEquipmentNetMinutes / 60) * 100) / 100,
    totalEquipmentStandbyMinutes: equipmentRows.reduce((s, r) => s + r.standbyMinutes, 0),
    totalTrips: equipmentRows.reduce((s, r) => s + r.tripsCount, 0),
  };

  let targetLabelAr = input.projectName;
  if (hasTargets && query.type !== 'project') {
    const names = [...targetSet].map((id) => {
      if (query.type === 'worker') return workerMap.get(id)?.fullName ?? id;
      if (query.type === 'group') return groupMap.get(id)?.name ?? id;
      if (query.type === 'contractor') return contractorMap.get(id)?.name ?? id;
      if (query.type === 'equipment') return equipmentMap.get(id)?.name ?? id;
      if (query.type === 'area') return areaMap.get(id)?.name ?? id;
      return id;
    });
    targetLabelAr = names.join('، ');
  }

  return {
    type: query.type,
    scopeLabelAr: SCOPE_LABELS[query.type],
    targetLabelAr,
    from,
    to,
    daysCount: daysInRangeSet.size,
    openDaysInRange: [...openDaysSet].sort(),
    workerRows,
    equipmentRows,
    totals,
  };
}
