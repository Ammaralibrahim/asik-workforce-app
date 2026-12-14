import { ActivityLogModel } from '@/lib/db/models/ActivityLog';
import type { UserSession } from '@/types/domain';

const REDACTED_KEYS = new Set(['password', 'passwordHash', 'token', 'secret']);

function sanitizeForAudit(
  obj?: Record<string, unknown> | null
): Record<string, unknown> | null {
  if (!obj) return null;
  const clean: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(obj)) {
    if (REDACTED_KEYS.has(key)) continue;
    clean[key] = val;
  }
  return clean;
}

export interface AuditEntryInput {
  session: UserSession;
  actionType: string;
  entityType: string;
  entityId: string;
  operationalDate?: string;
  previousValues?: Record<string, unknown> | null;
  newValues?: Record<string, unknown> | null;
}

/**
 * Appends an immutable audit entry to ActivityLog.
 */
export async function recordActivityLog(entry: AuditEntryInput): Promise<void> {
  await ActivityLogModel.create({
    userId: entry.session.userId,
    userName: entry.session.name,
    actionType: entry.actionType,
    entityType: entry.entityType,
    entityId: entry.entityId,
    operationalDate: entry.operationalDate,
    previousValues: sanitizeForAudit(entry.previousValues),
    newValues: sanitizeForAudit(entry.newValues),
    timestamp: new Date(),
  });
}
