import type { NextRequest } from 'next/server';
import { ActivityLogModel } from '@/lib/db/models/ActivityLog';
import type { UserSession } from '@/types/domain';

const REDACTED_KEYS = new Set([
  'password',
  'passwordhash',
  'newpassword',
  'currentpassword',
  'temporarypassword',
  'token',
  'access_token',
  'refresh_token',
  'secret',
  'jwt',
  'cookie',
  'authorization',
  'apikey',
  'api_key',
  'mongodb_uri',
]);

export interface AuditFacetsSnapshot {
  actors: Array<{ userId: string; userName: string }>;
  roles: string[];
  modules: string[];
}

const AUDIT_FACETS_TTL_MS = 30_000;

declare global {
  var __asikAuditFacetsCache:
    | { expiresAt: number; facets: AuditFacetsSnapshot }
    | undefined;
}

export function getCachedAuditFacets(): AuditFacetsSnapshot | null {
  const entry = global.__asikAuditFacetsCache;
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) {
    global.__asikAuditFacetsCache = undefined;
    return null;
  }
  return entry.facets;
}

export function setCachedAuditFacets(facets: AuditFacetsSnapshot): void {
  global.__asikAuditFacetsCache = {
    facets,
    expiresAt: Date.now() + AUDIT_FACETS_TTL_MS,
  };
}

export function invalidateAuditFacetsCache(): void {
  global.__asikAuditFacetsCache = undefined;
}

function sanitizeValue(val: unknown): unknown {
  if (val === null || val === undefined) return val;
  if (Array.isArray(val)) return val.map(sanitizeValue);
  if (typeof val === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (REDACTED_KEYS.has(k.toLowerCase())) continue;
      clean[k] = sanitizeValue(v);
    }
    return clean;
  }
  return val;
}

export function sanitizeForAudit(
  obj?: Record<string, unknown> | null
): Record<string, unknown> | null {
  if (!obj) return null;
  return sanitizeValue(obj) as Record<string, unknown>;
}

export function extractRequestContext(req?: NextRequest): {
  ip?: string;
  userAgent?: string;
  method?: string;
  path?: string;
} | null {
  if (!req) return null;
  const ip =
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip') ||
    undefined;
  const userAgent = req.headers.get('user-agent')?.slice(0, 180) || undefined;
  return {
    ip,
    userAgent,
    method: req.method,
    path: req.nextUrl?.pathname,
  };
}

export interface AuditEntryInput {
  session: Pick<UserSession, 'userId' | 'name'>;
  actionType: string;
  entityType: string;
  entityId: string;
  targetType?: string;
  targetId?: string;
  module?: string;
  roleName?: string;
  operationalDate?: string;
  reason?: string;
  req?: NextRequest;
  previousValues?: Record<string, unknown> | null;
  newValues?: Record<string, unknown> | null;
}

/**
 * Appends an immutable audit entry to ActivityLog and invalidates facet cache.
 */
export async function recordActivityLog(entry: AuditEntryInput): Promise<void> {
  await ActivityLogModel.create({
    userId: entry.session.userId,
    actorId: entry.session.userId,
    userName: entry.session.name,
    actionType: entry.actionType,
    entityType: entry.entityType,
    targetType: entry.targetType || entry.entityType,
    entityId: entry.entityId,
    targetId: entry.targetId || entry.entityId,
    module: entry.module,
    roleName: entry.roleName,
    operationalDate: entry.operationalDate,
    reason: entry.reason,
    requestContext: extractRequestContext(entry.req),
    previousValues: sanitizeForAudit(entry.previousValues),
    newValues: sanitizeForAudit(entry.newValues),
    timestamp: new Date(),
  });
  invalidateAuditFacetsCache();
}

export function buildAuditFilter(searchParams: URLSearchParams): Record<string, unknown> {
  const entityType = searchParams.get('entityType')?.trim();
  const actionType = searchParams.get('actionType')?.trim();
  const operationalDate = searchParams.get('date')?.trim();
  const userId = searchParams.get('userId')?.trim();
  const auditModule = searchParams.get('module')?.trim();
  const roleName = searchParams.get('roleName')?.trim();
  const startDate = searchParams.get('startDate')?.trim();
  const endDate = searchParams.get('endDate')?.trim();
  const search = searchParams.get('search')?.trim();

  const andClauses: Record<string, unknown>[] = [];

  if (entityType && entityType !== 'all') {
    andClauses.push({ entityType });
  }
  if (actionType && actionType !== 'all') {
    andClauses.push({ actionType });
  }
  if (operationalDate) {
    andClauses.push({ operationalDate });
  }
  if (userId && userId !== 'all') {
    andClauses.push({ $or: [{ actorId: userId }, { userId }] });
  }
  if (auditModule && auditModule !== 'all') {
    andClauses.push({ module: auditModule });
  }
  if (roleName && roleName !== 'all') {
    andClauses.push({ roleName });
  }
  if (startDate || endDate) {
    const tsRange: Record<string, Date> = {};
    if (startDate) {
      const parsedStart = new Date(`${startDate}T00:00:00.000Z`);
      if (!Number.isNaN(parsedStart.getTime())) {
        tsRange.$gte = parsedStart;
      }
    }
    if (endDate) {
      const parsedEnd = new Date(`${endDate}T23:59:59.999Z`);
      if (!Number.isNaN(parsedEnd.getTime())) {
        tsRange.$lte = parsedEnd;
      }
    }
    if (Object.keys(tsRange).length > 0) {
      andClauses.push({ timestamp: tsRange });
    }
  }
  if (search) {
    const regex = { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
    andClauses.push({
      $or: [
        { userName: regex },
        { actionType: regex },
        { entityType: regex },
        { entityId: regex },
        { targetId: regex },
        { roleName: regex },
        { module: regex },
        { reason: regex },
      ],
    });
  }

  if (andClauses.length === 0) return {};
  if (andClauses.length === 1) return andClauses[0];
  return { $and: andClauses };
}
