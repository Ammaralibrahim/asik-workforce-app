import crypto from 'node:crypto';
import { AppError } from '../../lib/errors/catalog.ts';
import { appendAuditLog } from '../audit.ts';
import { emitDomainEvent } from '../events.ts';
import { DatabaseState, LifecycleState, RoleName } from '../types.ts';
import { todayDamascus } from '../../core/time.ts';

export type LifecycleEntityType = 'worker' | 'group' | 'contractor' | 'equipment' | 'work_area';

export interface EntityReferenceReport {
  canHardDelete: boolean;
  referenceCount: number;
  references: string[];
}

export function inspectEntityReferences(
  db: DatabaseState,
  entityType: LifecycleEntityType,
  entityId: string
): EntityReferenceReport {
  const references: string[] = [];

  if (entityType === 'worker') {
    const attCount = db.attendance.filter((a) => a.workerId === entityId).length;
    if (attCount > 0) references.push(`${attCount} سجل حضور`);
    const grpLeaderCount = db.groups.filter((g) => g.leaderWorkerId === entityId).length;
    if (grpLeaderCount > 0) references.push(`${grpLeaderCount} قيادة مجموعة`);
  } else if (entityType === 'group') {
    const attCount = db.attendance.filter((a) => a.groupId === entityId).length;
    if (attCount > 0) references.push(`${attCount} سجل توزيع يومي`);
    const subCount = db.groups.filter((g) => g.parentId === entityId).length;
    if (subCount > 0) references.push(`${subCount} مجموعة فرعية`);
    const wrkCount = db.workers.filter((w) => w.defaultGroupId === entityId).length;
    if (wrkCount > 0) references.push(`${wrkCount} عامل مرتبط افتراضياً`);
    const standCount = db.standingAssignments.filter((s) => s.groupId === entityId && s.active).length;
    if (standCount > 0) references.push(`${standCount} تكليف ثابت`);
  } else if (entityType === 'contractor') {
    const eqCount = db.equipment.filter((e) => e.contractorId === entityId).length;
    if (eqCount > 0) references.push(`${eqCount} آلية مرتبطة`);
  } else if (entityType === 'equipment') {
    const logCount = db.equipmentLogs.filter((l) => l.equipmentId === entityId).length;
    if (logCount > 0) references.push(`${logCount} سجل تشغيل`);
  } else if (entityType === 'work_area') {
    const grpCount = db.groups.filter((g) => g.workAreaId === entityId).length;
    if (grpCount > 0) references.push(`${grpCount} مجموعة`);
    const attCount = db.attendance.filter((a) => a.areaId === entityId).length;
    if (attCount > 0) references.push(`${attCount} سجل حضور`);
  }

  return {
    canHardDelete: references.length === 0,
    referenceCount: references.length,
    references,
  };
}

export function setEntityLifecycle(
  db: DatabaseState,
  params: {
    entityType: LifecycleEntityType;
    entityId: string;
    targetState: LifecycleState;
    reason: string;
    effectiveDate?: string;
    actorId: string;
    actorName: string;
    actorRole: RoleName;
  }
) {
  const { entityType, entityId, targetState, reason, effectiveDate, actorId, actorName, actorRole } = params;
  let before: unknown = null;
  let after: unknown = null;

  if (entityType === 'worker') {
    const w = db.workers.find((x) => x.id === entityId);
    if (!w) throw new AppError('NOT_FOUND', 'العامل غير موجود', '', [], 404);
    before = { status: w.status };
    w.status = targetState === 'active' ? 'active' : targetState === 'disabled' ? 'disabled' : 'archived';
    w.statusHistory.push({
      status: w.status,
      effectiveDate: effectiveDate ?? todayDamascus(),
      reason,
      byUserId: actorId,
      changedAt: new Date().toISOString(),
    });
    after = { status: w.status };
  } else if (entityType === 'group') {
    const g = db.groups.find((x) => x.id === entityId);
    if (!g) throw new AppError('NOT_FOUND', 'المجموعة غير موجودة', '', [], 404);
    before = { active: g.active, lifecycleState: g.lifecycleState };
    g.lifecycleState = targetState;
    g.active = targetState === 'active';
    after = { active: g.active, lifecycleState: g.lifecycleState };
  } else if (entityType === 'contractor') {
    const c = db.contractors.find((x) => x.id === entityId);
    if (!c) throw new AppError('NOT_FOUND', 'المقاول غير موجود', '', [], 404);
    before = { lifecycleState: c.lifecycleState };
    c.lifecycleState = targetState;
    after = { lifecycleState: c.lifecycleState };
  } else if (entityType === 'equipment') {
    const e = db.equipment.find((x) => x.id === entityId);
    if (!e) throw new AppError('NOT_FOUND', 'الآلية غير موجودة', '', [], 404);
    before = {
      active: e.active,
      status: e.status,
      lifecycleState: e.lifecycleState,
      disabledEffectiveDate: e.disabledEffectiveDate,
    };
    e.status = targetState;
    e.lifecycleState = targetState;
    e.active = targetState === 'active';
    if (targetState === 'active') {
      e.disabledEffectiveDate = undefined;
    } else if (effectiveDate) {
      e.disabledEffectiveDate = effectiveDate;
    } else if (!e.disabledEffectiveDate) {
      e.disabledEffectiveDate = todayDamascus();
    }
    after = {
      active: e.active,
      status: e.status,
      lifecycleState: e.lifecycleState,
      disabledEffectiveDate: e.disabledEffectiveDate,
    };
  } else if (entityType === 'work_area') {
    const wa = db.workAreas.find((x) => x.id === entityId);
    if (!wa) throw new AppError('NOT_FOUND', 'منطقة العمل غير موجودة', '', [], 404);
    before = { active: wa.active, lifecycleState: wa.lifecycleState };
    wa.lifecycleState = targetState;
    wa.active = targetState === 'active';
    after = { active: wa.active, lifecycleState: wa.lifecycleState };
  }

  appendAuditLog(db, {
    actorId,
    actorName,
    actorRole,
    action: `lifecycle.${entityType}.${targetState}`,
    entity: entityType,
    entityId,
    before,
    after: { ...(after as object), reason },
  });
  emitDomainEvent(db, `entity.${targetState}`, actorId, { entityType, entityId, reason });
}

export function hardDeleteEntity(
  db: DatabaseState,
  params: {
    entityType: LifecycleEntityType;
    entityId: string;
    actorId: string;
    actorName: string;
    actorRole: RoleName;
  }
) {
  const ref = inspectEntityReferences(db, params.entityType, params.entityId);
  if (!ref.canHardDelete) {
    throw new AppError(
      'CONFLICT',
      'لا يمكن الحذف النهائي لوجود سجلات مرتبطة',
      `المراجع المرتبطة: ${ref.references.join(' · ')}`,
      ['استخدم خيار «تعطيل» أو «أرشفة» أو «دمج» للحفاظ على سلامة السجل التاريخي'],
      409
    );
  }

  let deleted: unknown = null;
  if (params.entityType === 'worker') {
    deleted = db.workers.find((w) => w.id === params.entityId);
    if (!deleted) throw new AppError('NOT_FOUND', 'العامل غير موجود', '', [], 404);
    db.workers = db.workers.filter((w) => w.id !== params.entityId);
  } else if (params.entityType === 'group') {
    deleted = db.groups.find((g) => g.id === params.entityId);
    if (!deleted) throw new AppError('NOT_FOUND', 'المجموعة غير موجودة', '', [], 404);
    db.groups = db.groups.filter((g) => g.id !== params.entityId);
  } else if (params.entityType === 'contractor') {
    deleted = db.contractors.find((c) => c.id === params.entityId);
    if (!deleted) throw new AppError('NOT_FOUND', 'المقاول غير موجود', '', [], 404);
    db.contractors = db.contractors.filter((c) => c.id !== params.entityId);
  } else if (params.entityType === 'equipment') {
    deleted = db.equipment.find((e) => e.id === params.entityId);
    if (!deleted) throw new AppError('NOT_FOUND', 'الآلية غير موجودة', '', [], 404);
    db.equipment = db.equipment.filter((e) => e.id !== params.entityId);
  } else if (params.entityType === 'work_area') {
    deleted = db.workAreas.find((a) => a.id === params.entityId);
    if (!deleted) throw new AppError('NOT_FOUND', 'منطقة العمل غير موجودة', '', [], 404);
    db.workAreas = db.workAreas.filter((a) => a.id !== params.entityId);
  }

  appendAuditLog(db, {
    actorId: params.actorId,
    actorName: params.actorName,
    actorRole: params.actorRole,
    action: `lifecycle.${params.entityType}.hard_delete`,
    entity: params.entityType,
    entityId: params.entityId,
    before: deleted,
    after: null,
  });
}

export function previewGroupDisable(db: DatabaseState, groupId: string) {
  const group = db.groups.find((g) => g.id === groupId);
  if (!group) throw new AppError('NOT_FOUND', 'المجموعة غير موجودة', '', [], 404);

  const standingCount =
    db.standingAssignments.filter((s) => s.groupId === groupId && s.active).length +
    db.workers.filter((w) => w.defaultGroupId === groupId).length;

  const openDates = new Set(
    db.attendance
      .filter((a) => !a.deletedAt && a.groupId === groupId)
      .map((a) => a.date)
      .filter((dt) => db.dayLifecycles[dt]?.state !== 'closed')
  );
  const openDayRecordsCount = db.attendance.filter(
    (a) => !a.deletedAt && a.groupId === groupId && openDates.has(a.date)
  ).length;

  const closedDayRecordsCount = db.attendance.filter(
    (a) => !a.deletedAt && a.groupId === groupId && db.dayLifecycles[a.date]?.state === 'closed'
  ).length;

  const subGroups = db.groups.filter((g) => g.parentId === groupId);

  return {
    group,
    standingCount,
    openDayRecordsCount,
    closedDayRecordsCount,
    subGroups: subGroups.map((s) => ({ id: s.id, name: s.name })),
  };
}

export function executeGroupDisable(
  db: DatabaseState,
  params: {
    groupId: string;
    standingAction: 'reassign' | 'end';
    reassignGroupId?: string;
    openDaysAction: 'move' | 'unassign';
    openDaysTargetGroupId?: string;
    subGroupAction: 'disable_all' | 'promote' | 'move';
    subGroupTargetParentId?: string;
    reason: string;
    actorId: string;
    actorName: string;
    actorRole: RoleName;
  }
) {
  const group = db.groups.find((g) => g.id === params.groupId);
  if (!group) throw new AppError('NOT_FOUND', 'المجموعة غير موجودة', '', [], 404);

  // 1. Standing assignments & default group
  for (const w of db.workers) {
    if (w.defaultGroupId === params.groupId) {
      w.defaultGroupId =
        params.standingAction === 'reassign' && params.reassignGroupId
          ? params.reassignGroupId
          : undefined;
    }
  }
  for (const sa of db.standingAssignments) {
    if (sa.groupId === params.groupId && sa.active) {
      if (params.standingAction === 'reassign' && params.reassignGroupId) {
        sa.groupId = params.reassignGroupId;
      } else {
        sa.active = false;
        sa.effectiveTo = todayDamascus();
      }
    }
  }

  // 2. Open days ONLY (closed days remain untouched!)
  for (const att of db.attendance) {
    if (att.deletedAt || att.groupId !== params.groupId) continue;
    const isClosed = db.dayLifecycles[att.date]?.state === 'closed';
    if (isClosed) continue;
    att.groupId =
      params.openDaysAction === 'move' && params.openDaysTargetGroupId
        ? params.openDaysTargetGroupId
        : undefined;
    att.version += 1;
    att.updatedBy = params.actorId;
    att.updatedAt = new Date().toISOString();
  }

  // 3. Sub-groups cascade
  for (const sub of db.groups) {
    if (sub.parentId !== params.groupId) continue;
    if (params.subGroupAction === 'disable_all') {
      sub.active = false;
      sub.lifecycleState = 'disabled';
    } else if (params.subGroupAction === 'promote') {
      sub.parentId = undefined;
    } else if (params.subGroupAction === 'move' && params.subGroupTargetParentId) {
      sub.parentId = params.subGroupTargetParentId;
    }
  }

  group.active = false;
  group.lifecycleState = 'disabled';

  appendAuditLog(db, {
    actorId: params.actorId,
    actorName: params.actorName,
    actorRole: params.actorRole,
    action: 'group.disable_wizard',
    entity: 'WorkGroup',
    entityId: group.id,
    before: { active: true },
    after: { active: false, params },
  });
  emitDomainEvent(db, 'group.disabled', params.actorId, { groupId: group.id, reason: params.reason });
  return group;
}

export function mergeWorkers(
  db: DatabaseState,
  params: {
    sourceWorkerId: string;
    targetWorkerId: string;
    reason: string;
    actorId: string;
    actorName: string;
    actorRole: RoleName;
  }
) {
  if (params.sourceWorkerId === params.targetWorkerId) {
    throw new AppError('VALIDATION_ERROR', 'لا يمكن دمج العامل مع نفسه', '', [], 400);
  }
  const src = db.workers.find((w) => w.id === params.sourceWorkerId);
  const tgt = db.workers.find((w) => w.id === params.targetWorkerId);
  if (!src || !tgt) throw new AppError('NOT_FOUND', 'أحد العاملين غير موجود', '', [], 404);

  const snapshot = structuredClone({ src, tgt });

  // Merge aliases
  const aliasSet = new Set([src.fullName, ...src.aliases, ...tgt.aliases]);
  aliasSet.delete(tgt.fullName);
  tgt.aliases = Array.from(aliasSet);

  // Re-point open attendance (skip duplicates on same date; closed days keep snapshot identity)
  const tgtDates = new Set(
    db.attendance.filter((a) => !a.deletedAt && a.workerId === tgt.id).map((a) => a.date)
  );
  for (const att of db.attendance) {
    if (att.workerId === src.id && !att.deletedAt && !tgtDates.has(att.date)) {
      if (db.dayLifecycles[att.date]?.state === 'closed') {
        att.workerSnapshotName ??= src.fullName;
        att.workerSnapshotTrade ??= src.trade;
      }
      att.workerId = tgt.id;
    }
  }

  src.status = 'archived';
  src.statusHistory.push({
    status: 'archived',
    effectiveDate: todayDamascus(),
    reason: `تم الدمج في ${tgt.fullName}: ${params.reason}`,
    byUserId: params.actorId,
    changedAt: new Date().toISOString(),
  });

  db.mergeLogs.push({
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    entityType: 'worker',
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
    action: 'worker.merge',
    entity: 'Worker',
    entityId: tgt.id,
    before: { source: src.id },
    after: { mergedInto: tgt.id, reason: params.reason },
  });

  return tgt;
}

export function mergeGroups(
  db: DatabaseState,
  params: {
    sourceGroupId: string;
    targetGroupId: string;
    reason: string;
    actorId: string;
    actorName: string;
    actorRole: RoleName;
  }
) {
  if (params.sourceGroupId === params.targetGroupId) {
    throw new AppError('VALIDATION_ERROR', 'لا يمكن دمج المجموعة مع نفسها', '', [], 400);
  }
  const src = db.groups.find((g) => g.id === params.sourceGroupId);
  const tgt = db.groups.find((g) => g.id === params.targetGroupId);
  if (!src || !tgt) throw new AppError('NOT_FOUND', 'إحدى المجموعتين غير موجودة', '', [], 404);

  const snapshot = structuredClone({ src, tgt });
  const aliases = new Set([src.name, ...src.aliases, ...tgt.aliases]);
  aliases.delete(tgt.name);
  tgt.aliases = Array.from(aliases);

  for (const w of db.workers) {
    if (w.defaultGroupId === src.id) w.defaultGroupId = tgt.id;
  }
  for (const sa of db.standingAssignments) {
    if (sa.groupId === src.id) sa.groupId = tgt.id;
  }
  // Open days re-pointed; closed days keep original snapshot
  for (const att of db.attendance) {
    if (att.groupId === src.id && db.dayLifecycles[att.date]?.state !== 'closed') {
      att.groupId = tgt.id;
    }
  }

  src.active = false;
  src.lifecycleState = 'archived';

  db.mergeLogs.push({
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    entityType: 'group',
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
    action: 'group.merge',
    entity: 'WorkGroup',
    entityId: tgt.id,
    before: { source: src.id },
    after: { mergedInto: tgt.id, reason: params.reason },
  });
  return tgt;
}
