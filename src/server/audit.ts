import crypto from 'node:crypto';
import { AuditLogEntry, DatabaseState, RoleName } from './types.ts';

function computeEntryHash(entry: Omit<AuditLogEntry, 'hash'>): string {
  const payload = JSON.stringify({
    seq: entry.seq,
    timestamp: entry.timestamp,
    actorId: entry.actorId,
    action: entry.action,
    entity: entry.entity,
    entityId: entry.entityId,
    before: entry.before,
    after: entry.after,
    prevHash: entry.prevHash,
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

export function appendAuditLog(
  db: DatabaseState,
  params: {
    actorId: string;
    actorName: string;
    actorRole: RoleName;
    action: string;
    entity: string;
    entityId: string;
    before: unknown;
    after: unknown;
  }
): AuditLogEntry {
  const prev = db.auditLogs[db.auditLogs.length - 1];
  const prevHash = prev ? prev.hash : 'GENESIS_ASIK_WORKFORCE';
  const seq = prev ? prev.seq + 1 : 1;
  const base: Omit<AuditLogEntry, 'hash'> = {
    id: crypto.randomUUID(),
    seq,
    timestamp: new Date().toISOString(),
    actorId: params.actorId,
    actorName: params.actorName,
    actorRole: params.actorRole,
    action: params.action,
    entity: params.entity,
    entityId: params.entityId,
    before: params.before,
    after: params.after,
    prevHash,
  };
  const entry: AuditLogEntry = {
    ...base,
    hash: computeEntryHash(base),
  };
  db.auditLogs.push(entry);
  return entry;
}

export function verifyAuditChain(logs: AuditLogEntry[]): {
  valid: boolean;
  checkedCount: number;
  brokenAtSeq?: number;
  reason?: string;
} {
  let expectedPrev = 'GENESIS_ASIK_WORKFORCE';
  for (let i = 0; i < logs.length; i++) {
    const entry = logs[i];
    if (entry.prevHash !== expectedPrev) {
      return {
        valid: false,
        checkedCount: i,
        brokenAtSeq: entry.seq,
        reason: `انقطاع سلسلة الهاش عند السجل رقم ${entry.seq}`,
      };
    }
    const { hash, ...rest } = entry;
    const recomputed = computeEntryHash(rest);
    if (recomputed !== hash) {
      return {
        valid: false,
        checkedCount: i,
        brokenAtSeq: entry.seq,
        reason: `تعديل غير مصرح به في محتوى السجل رقم ${entry.seq}`,
      };
    }
    expectedPrev = hash;
  }
  return { valid: true, checkedCount: logs.length };
}
