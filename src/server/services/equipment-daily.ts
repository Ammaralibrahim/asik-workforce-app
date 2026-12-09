import crypto from 'node:crypto';
import {
  evaluateEquipmentLog,
  type EquipmentBreakMode,
  type EquipmentWorkState,
  isNonWorkingEquipmentState,
} from '../../core/equipment-calc.ts';
import {
  type EquipmentOrderSnapshotItem,
  getDayEquipmentRoster,
  isEquipmentEffectiveOnDate,
} from '../../core/equipment-fleet.ts';
import { parseTimeInput, todayDamascus, addDays, type DateKey } from '../../core/time.ts';
import { AppError } from '../../lib/errors/catalog.ts';
import { appendAuditLog } from '../audit.ts';
import { emitDomainEvent } from '../events.ts';
import type { DatabaseState, EquipmentItem, EquipmentLog, RoleName } from '../types.ts';

const equipmentUndoStore = new Map<
  string,
  { date: DateKey; previousLogs: EquipmentLog[]; createdBy: string }
>();

export function clearEquipmentUndoStore(): void {
  equipmentUndoStore.clear();
}

export function ensureDailyEquipmentLogs(
  db: DatabaseState,
  date: DateKey,
  actorId: string
): { createdCount: number; logs: EquipmentLog[] } {
  const lifecycle = db.dayLifecycles[date];
  if (lifecycle?.state === 'closed') {
    return {
      createdCount: 0,
      logs: db.equipmentLogs.filter((l) => l.date === date),
    };
  }

  const existingByEq = new Map<string, EquipmentLog>();
  for (const log of db.equipmentLogs) {
    if (log.date === date && !existingByEq.has(log.equipmentId)) {
      existingByEq.set(log.equipmentId, log);
    }
  }

  let createdCount = 0;
  const now = new Date().toISOString();

  for (const eq of db.equipment) {
    if (!isEquipmentEffectiveOnDate(eq, date)) continue;
    if (existingByEq.has(eq.id)) continue;

    const newLog: EquipmentLog = {
      id: crypto.randomUUID(),
      date,
      equipmentId: eq.id,
      workState: 'unset',
      breakMode: eq.defaultBreakMode ?? 'taken',
      version: 1,
      updatedAt: now,
      updatedBy: actorId,
    };
    db.equipmentLogs.push(newLog);
    existingByEq.set(eq.id, newLog);
    createdCount++;
  }

  return {
    createdCount,
    logs: db.equipmentLogs.filter((l) => l.date === date),
  };
}

export function propagateNewDailyEquipmentToOpenDays(
  db: DatabaseState,
  equipment: EquipmentItem,
  fromDate: DateKey,
  actorId: string
): DateKey[] {
  if (!equipment.isDaily || equipment.isTemporary) return [];

  const openDates = new Set<DateKey>();
  for (const [dt, lc] of Object.entries(db.dayLifecycles)) {
    if (dt >= fromDate && lc.state !== 'closed') {
      openDates.add(dt);
    }
  }
  for (const log of db.equipmentLogs) {
    if (log.date >= fromDate && db.dayLifecycles[log.date]?.state !== 'closed') {
      openDates.add(log.date);
    }
  }
  const today = todayDamascus();
  if (fromDate >= today && db.dayLifecycles[fromDate]?.state !== 'closed') {
    openDates.add(fromDate);
  }

  const propagated: DateKey[] = [];
  const now = new Date().toISOString();

  for (const dt of Array.from(openDates).sort()) {
    if (!isEquipmentEffectiveOnDate(equipment, dt)) continue;
    const exists = db.equipmentLogs.some((l) => l.date === dt && l.equipmentId === equipment.id);
    if (!exists) {
      db.equipmentLogs.push({
        id: crypto.randomUUID(),
        date: dt,
        equipmentId: equipment.id,
        workState: 'unset',
        breakMode: equipment.defaultBreakMode ?? 'taken',
        version: 1,
        updatedAt: now,
        updatedBy: actorId,
      });
      propagated.push(dt);
    }
  }

  return propagated;
}

export function syncClosedDayEquipmentSnapshot(
  db: DatabaseState,
  date: DateKey
): EquipmentOrderSnapshotItem[] {
  const contractorMap = new Map(db.contractors.map((c) => [c.id, c.name]));
  const dayLogs = db.equipmentLogs.filter((l) => l.date === date);
  const roster = getDayEquipmentRoster(db.equipment, dayLogs, date);

  const snapshot: EquipmentOrderSnapshotItem[] = roster.map((eq, idx) => ({
    equipmentId: eq.id,
    name: eq.name,
    contractorId: eq.contractorId,
    contractorName: (eq.contractorId && contractorMap.get(eq.contractorId)) || 'بدون مقاول',
    sortOrder: idx + 1,
    groupKey: eq.groupKey ?? eq.contractorId ?? 'unassigned',
    isTemporary: Boolean(eq.isTemporary),
  }));

  if (db.dayLifecycles[date]) {
    db.dayLifecycles[date].equipmentOrderSnapshot = snapshot;
  }

  const snapByEq = new Map(snapshot.map((s) => [s.equipmentId, s]));
  for (const log of db.equipmentLogs) {
    if (log.date !== date) continue;
    const s = snapByEq.get(log.equipmentId);
    if (s) {
      log.daySnapshotName ??= s.name;
      log.daySnapshotContractorName ??= s.contractorName;
    }
  }

  return snapshot;
}

export function upsertEquipmentLogEntry(
  db: DatabaseState,
  params: {
    date: DateKey;
    equipmentId: string;
    workState: EquipmentWorkState;
    breakMode: EquipmentBreakMode;
    notWorkedReason?: string;
    startTime?: string;
    breakStart?: string;
    breakEnd?: string;
    endTime?: string;
    allowOvernight?: boolean;
    overrideReason?: string;
    operatorName?: string;
    areaId?: string;
    tripsCount?: number;
    notes?: string;
    dayType: string;
    actorId: string;
    actorName: string;
    actorRole: RoleName;
  }
): EquipmentLog {
  const lc = db.dayLifecycles[params.date];
  if (lc?.state === 'closed') {
    throw new AppError(
      'DAY_LOCKED',
      `اليوم ${params.date} مغلق ومعتمد`,
      'لا يمكن تعديل سجل آلية في يوم مغلق',
      ['أعد فتح اليوم أولاً مع توثيق السبب'],
      409
    );
  }

  const eq = db.equipment.find((e) => e.id === params.equipmentId);
  if (!eq) {
    throw new AppError('NOT_FOUND', 'الآلية غير موجودة', '', [], 404);
  }

  const normalizeOptionalTime = (raw?: string): string | undefined => {
    if (!raw || !raw.trim()) return undefined;
    const parsed = parseTimeInput(raw);
    return parsed ?? raw.trim();
  };

  const isNonWorking =
    params.workState === 'unset' || isNonWorkingEquipmentState(params.workState);

  const cleanedStart = isNonWorking ? undefined : normalizeOptionalTime(params.startTime);
  const cleanedEnd = isNonWorking ? undefined : normalizeOptionalTime(params.endTime);
  const cleanedBreakMode: EquipmentBreakMode = isNonWorking ? 'taken' : params.breakMode;
  const cleanedBreakStart =
    isNonWorking || cleanedBreakMode === 'none' ? undefined : normalizeOptionalTime(params.breakStart);
  const cleanedBreakEnd =
    isNonWorking || cleanedBreakMode === 'none' ? undefined : normalizeOptionalTime(params.breakEnd);
  const cleanedOvernight = isNonWorking ? false : Boolean(params.allowOvernight);

  const evalRes = evaluateEquipmentLog({
    log: {
      workState: params.workState,
      breakMode: cleanedBreakMode,
      notWorkedReason: params.notWorkedReason,
      startTime: cleanedStart,
      breakStart: cleanedBreakStart,
      breakEnd: cleanedBreakEnd,
      endTime: cleanedEnd,
      allowOvernight: cleanedOvernight,
      overrideReason: params.overrideReason,
      tripsCount: params.tripsCount,
    },
    dayType: params.dayType,
    maxDailyMinutes: db.settings.maxEquipmentDailyMinutes ?? 840,
  });

  if (evalRes.hasCriticalWithoutOverride) {
    const criticalMsgs = evalRes.issues
      .filter((i) => i.level === 'critical')
      .map((i) => i.message);
    throw new AppError(
      'VALIDATION_ERROR',
      criticalMsgs[0] ?? 'بيانات أوقات الآلية تحتوي على أخطاء حرجة',
      criticalMsgs.join(' · '),
      ['صحّح الأوقات المدخلة أو أضف سبب تجاوز موثق'],
      400
    );
  }

  const existingIdx = db.equipmentLogs.findIndex(
    (l) => l.date === params.date && l.equipmentId === params.equipmentId
  );
  const prev = existingIdx >= 0 ? { ...db.equipmentLogs[existingIdx] } : null;

  const updated: EquipmentLog = {
    id: prev?.id ?? crypto.randomUUID(),
    date: params.date,
    equipmentId: params.equipmentId,
    workState: params.workState,
    breakMode: cleanedBreakMode,
    notWorkedReason: isNonWorkingEquipmentState(params.workState)
      ? params.notWorkedReason?.trim() || undefined
      : undefined,
    startTime: cleanedStart,
    breakStart: cleanedBreakStart,
    breakEnd: cleanedBreakEnd,
    endTime: cleanedEnd,
    allowOvernight: cleanedOvernight,
    overrideReason: params.overrideReason?.trim() || undefined,
    operatorName: params.operatorName?.trim() || undefined,
    areaId: params.areaId || undefined,
    tripsCount: params.tripsCount,
    notes: params.notes?.trim() ?? '',
    version: (prev?.version ?? 0) + 1,
    updatedAt: new Date().toISOString(),
    updatedBy: params.actorId,
  };

  if (existingIdx >= 0) db.equipmentLogs[existingIdx] = updated;
  else db.equipmentLogs.push(updated);

  if (!db.dayLifecycles[params.date]) {
    db.dayLifecycles[params.date] = {
      date: params.date,
      state: 'entered',
      rollCallNames: [],
      pasteHashes: [],
      snapshots: [],
    };
  } else if (db.dayLifecycles[params.date].state === 'draft') {
    db.dayLifecycles[params.date].state = 'entered';
  }

  appendAuditLog(db, {
    actorId: params.actorId,
    actorName: params.actorName,
    actorRole: params.actorRole,
    action: 'equipmentLog.upsert',
    entity: 'EquipmentLog',
    entityId: `${params.date}::${params.equipmentId}`,
    before: prev,
    after: updated,
  });

  return updated;
}

export function bulkUpdateEquipmentLogs(
  db: DatabaseState,
  params: {
    date: DateKey;
    equipmentIds: string[];
    action: 'set_times' | 'copy_yesterday' | 'mark_not_worked' | 'clear';
    startTime?: string;
    breakStart?: string;
    breakEnd?: string;
    endTime?: string;
    breakMode?: EquipmentBreakMode;
    notWorkedReason?: string;
    sourceDate?: DateKey;
    actorId: string;
    actorName: string;
    actorRole: RoleName;
  }
): {
  undoToken: string;
  updatedCount: number;
  skippedCount: number;
  items: { equipmentId: string; name: string; status: 'ok' | 'skipped'; message: string }[];
} {
  const lc = db.dayLifecycles[params.date];
  if (lc?.state === 'closed') {
    throw new AppError('DAY_LOCKED', `اليوم ${params.date} مغلق ومعتمد`, '', [], 409);
  }

  const undoToken = crypto.randomUUID();
  const prevLogs = db.equipmentLogs
    .filter((l) => l.date === params.date)
    .map((l) => structuredClone(l));
  equipmentUndoStore.set(undoToken, {
    date: params.date,
    previousLogs: prevLogs,
    createdBy: params.actorId,
  });

  const targetIds =
    params.equipmentIds.length > 0
      ? params.equipmentIds
      : getDayEquipmentRoster(
          db.equipment,
          db.equipmentLogs.filter((l) => l.date === params.date),
          params.date
        ).map((e) => e.id);

  let sourceDate = params.sourceDate;
  if (params.action === 'copy_yesterday' && !sourceDate) {
    for (let i = 1; i <= 14; i++) {
      const cand = addDays(params.date, -i);
      if (db.equipmentLogs.some((l) => l.date === cand && l.workState !== 'unset')) {
        sourceDate = cand;
        break;
      }
    }
  }

  const items: { equipmentId: string; name: string; status: 'ok' | 'skipped'; message: string }[] = [];
  let updatedCount = 0;
  let skippedCount = 0;
  const now = new Date().toISOString();

  for (const eqId of targetIds) {
    const eq = db.equipment.find((e) => e.id === eqId);
    if (!eq) {
      skippedCount++;
      continue;
    }

    const idx = db.equipmentLogs.findIndex((l) => l.date === params.date && l.equipmentId === eqId);
    const curr: EquipmentLog =
      idx >= 0
        ? { ...db.equipmentLogs[idx] }
        : {
            id: crypto.randomUUID(),
            date: params.date,
            equipmentId: eqId,
            workState: 'unset',
            breakMode: eq.defaultBreakMode ?? 'taken',
            version: 0,
            updatedAt: now,
            updatedBy: params.actorId,
          };

    if (params.action === 'set_times') {
      curr.workState = 'worked';
      curr.breakMode = params.breakMode ?? 'taken';
      curr.startTime = params.startTime || curr.startTime;
      curr.endTime = params.endTime || curr.endTime;
      if (curr.breakMode === 'none') {
        curr.breakStart = undefined;
        curr.breakEnd = undefined;
      } else {
        curr.breakStart = params.breakStart ?? curr.breakStart;
        curr.breakEnd = params.breakEnd ?? curr.breakEnd;
      }
      curr.notWorkedReason = undefined;
      items.push({ equipmentId: eqId, name: eq.name, status: 'ok', message: 'تعيين الأوقات' });
    } else if (params.action === 'copy_yesterday') {
      if (!sourceDate) {
        skippedCount++;
        items.push({ equipmentId: eqId, name: eq.name, status: 'skipped', message: 'لا يوجد يوم سابق مسجل' });
        continue;
      }
      const prevDay = db.equipmentLogs.find((l) => l.date === sourceDate && l.equipmentId === eqId);
      if (!prevDay || prevDay.workState === 'unset') {
        skippedCount++;
        items.push({ equipmentId: eqId, name: eq.name, status: 'skipped', message: 'غير مسجل في اليوم السابق' });
        continue;
      }
      curr.workState = prevDay.workState;
      curr.breakMode = prevDay.breakMode;
      curr.notWorkedReason = prevDay.notWorkedReason;
      curr.startTime = prevDay.startTime;
      curr.breakStart = prevDay.breakStart;
      curr.breakEnd = prevDay.breakEnd;
      curr.endTime = prevDay.endTime;
      curr.allowOvernight = prevDay.allowOvernight;
      curr.notes = prevDay.notes;
      items.push({ equipmentId: eqId, name: eq.name, status: 'ok', message: `نسخ من ${sourceDate}` });
    } else if (params.action === 'mark_not_worked') {
      curr.workState = 'not_worked';
      curr.notWorkedReason = params.notWorkedReason || 'لا عمل مطلوب';
      curr.startTime = undefined;
      curr.breakStart = undefined;
      curr.breakEnd = undefined;
      curr.endTime = undefined;
      curr.allowOvernight = false;
      items.push({ equipmentId: eqId, name: eq.name, status: 'ok', message: 'تحديد لم تعمل' });
    } else if (params.action === 'clear') {
      curr.workState = 'unset';
      curr.notWorkedReason = undefined;
      curr.startTime = undefined;
      curr.breakStart = undefined;
      curr.breakEnd = undefined;
      curr.endTime = undefined;
      curr.allowOvernight = false;
      curr.notes = '';
      items.push({ equipmentId: eqId, name: eq.name, status: 'ok', message: 'تفريغ الحقول' });
    }

    curr.version = (curr.version ?? 0) + 1;
    curr.updatedAt = now;
    curr.updatedBy = params.actorId;
    if (idx >= 0) db.equipmentLogs[idx] = curr;
    else db.equipmentLogs.push(curr);
    updatedCount++;
  }

  if (!db.dayLifecycles[params.date]) {
    db.dayLifecycles[params.date] = {
      date: params.date,
      state: 'entered',
      rollCallNames: [],
      pasteHashes: [],
      snapshots: [],
    };
  }

  appendAuditLog(db, {
    actorId: params.actorId,
    actorName: params.actorName,
    actorRole: params.actorRole,
    action: `equipmentLog.bulk.${params.action}`,
    entity: 'EquipmentLog',
    entityId: params.date,
    before: null,
    after: { updatedCount, skippedCount, undoToken },
  });

  return { undoToken, updatedCount, skippedCount, items };
}

export function undoEquipmentBulk(
  db: DatabaseState,
  params: { undoToken: string; actorId: string; actorName: string; actorRole: RoleName }
): DateKey {
  const snap = equipmentUndoStore.get(params.undoToken);
  if (!snap) {
    throw new AppError('NOT_FOUND', 'انتهت صلاحية التراجع أو غير موجود', '', [], 404);
  }
  if (db.dayLifecycles[snap.date]?.state === 'closed') {
    throw new AppError('DAY_LOCKED', `اليوم ${snap.date} مغلق`, '', [], 409);
  }

  db.equipmentLogs = db.equipmentLogs
    .filter((l) => l.date !== snap.date)
    .concat(snap.previousLogs);
  equipmentUndoStore.delete(params.undoToken);

  appendAuditLog(db, {
    actorId: params.actorId,
    actorName: params.actorName,
    actorRole: params.actorRole,
    action: 'equipmentLog.undo',
    entity: 'EquipmentLog',
    entityId: snap.date,
    before: null,
    after: { restoredCount: snap.previousLogs.length },
  });

  return snap.date;
}

export function reorderEquipmentFleet(
  db: DatabaseState,
  params: {
    orderedIds: string[];
    contractorOrderIds?: string[];
    actorId: string;
    actorName: string;
    actorRole: RoleName;
  }
) {
  const before = db.equipment.map((e) => ({ id: e.id, sortOrder: e.sortOrder }));
  const orderMap = new Map(params.orderedIds.map((id, idx) => [id, idx + 1]));
  let tail = params.orderedIds.length + 1;
  for (const eq of db.equipment) {
    const newOrder = orderMap.get(eq.id);
    if (newOrder !== undefined) {
      eq.sortOrder = newOrder;
    } else {
      eq.sortOrder = tail++;
    }
  }
  db.equipment.sort((a, b) => (a.sortOrder ?? 9999) - (b.sortOrder ?? 9999));

  if (params.contractorOrderIds && params.contractorOrderIds.length > 0) {
    const cMap = new Map(params.contractorOrderIds.map((id, idx) => [id, idx + 1]));
    let cTail = params.contractorOrderIds.length + 1;
    for (const c of db.contractors) {
      c.sortOrder = cMap.get(c.id) ?? cTail++;
    }
    db.contractors.sort((a, b) => (a.sortOrder ?? 9999) - (b.sortOrder ?? 9999));
  }

  appendAuditLog(db, {
    actorId: params.actorId,
    actorName: params.actorName,
    actorRole: params.actorRole,
    action: 'equipment.reorder',
    entity: 'EquipmentItem',
    entityId: 'fleet',
    before,
    after: params.orderedIds,
  });
}

export function mergeEquipmentEntities(
  db: DatabaseState,
  params: {
    sourceEquipmentId: string;
    targetEquipmentId: string;
    reason: string;
    actorId: string;
    actorName: string;
    actorRole: RoleName;
  }
): EquipmentItem {
  if (params.sourceEquipmentId === params.targetEquipmentId) {
    throw new AppError('VALIDATION_ERROR', 'لا يمكن دمج الآلية مع نفسها', '', [], 400);
  }
  const src = db.equipment.find((e) => e.id === params.sourceEquipmentId);
  const tgt = db.equipment.find((e) => e.id === params.targetEquipmentId);
  if (!src || !tgt) {
    throw new AppError('NOT_FOUND', 'إحدى الآليتين غير موجودة', '', [], 404);
  }

  const snapshot = structuredClone({ src, tgt });
  const contractorMap = new Map(db.contractors.map((c) => [c.id, c.name]));
  const targetDates = new Set(
    db.equipmentLogs.filter((l) => l.equipmentId === tgt.id).map((l) => l.date)
  );

  for (const log of db.equipmentLogs) {
    if (log.equipmentId !== src.id) continue;
    const isClosed = db.dayLifecycles[log.date]?.state === 'closed';
    if (isClosed) continue; // preserve closed days immutably
    if (!targetDates.has(log.date)) {
      log.daySnapshotName ??= src.name;
      log.daySnapshotContractorName ??=
        (src.contractorId && contractorMap.get(src.contractorId)) || 'بدون مقاول';
      log.equipmentId = tgt.id;
      targetDates.add(log.date);
    }
  }

  src.active = false;
  src.status = 'archived';
  src.lifecycleState = 'archived';
  src.mergedIntoId = tgt.id;

  db.mergeLogs.push({
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    entityType: 'equipment',
    sourceId: src.id,
    targetId: tgt.id,
    reason: params.reason,
    byUserId: params.actorId,
    snapshot,
  });

  appendAuditLog(db, {
    actorId: params.actorId,
    actorName: params.actorName,
    actorRole: params.actorRole,
    action: 'equipment.merge',
    entity: 'EquipmentItem',
    entityId: tgt.id,
    before: { sourceId: src.id, sourceName: src.name },
    after: { targetId: tgt.id, targetName: tgt.name, reason: params.reason },
  });
  emitDomainEvent(db, 'equipment.merged', params.actorId, {
    sourceId: src.id,
    targetId: tgt.id,
    reason: params.reason,
  });

  return tgt;
}
