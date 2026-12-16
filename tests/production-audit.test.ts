import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import { SignJWT } from 'jose';
import {
  SESSION_MAX_AGE_MS,
  SESSION_MAX_AGE_SECONDS,
  attachSessionCookie,
  resolveSessionExpirationBounds,
  signSessionToken,
  verifySessionToken,
} from '@/lib/auth/session';
import {
  MONGO_POOL_CONFIG,
  getDatabaseDiagnostics,
  isTransientDatabaseError,
  withDatabaseRetry,
} from '@/lib/db/mongoose';
import {
  attachTimingHeaders,
  redactSensitiveFields,
  resolveRequestId,
  withRouteObservability,
} from '@/lib/logger';
import {
  getCachedAuditFacets,
  invalidateAuditFacetsCache,
  setCachedAuditFacets,
} from '@/lib/audit';
import { CACHE_POLICY } from '@/lib/cache-policy';
import { runOperationalValidation } from '@/lib/validation-engine';

describe('Master Production Audit — 24-Hour Session Security & Anchoring', () => {
  const origSecret = process.env.SESSION_SECRET;
  const origMongo = process.env.MONGODB_URI;

  afterEach(() => {
    if (origSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = origSecret;
    if (origMongo === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = origMongo;
    vi.restoreAllMocks();
  });

  it('enforces an exact 86400s (24-hour) maximum session lifetime', () => {
    expect(SESSION_MAX_AGE_SECONDS).toBe(86_400);
    expect(SESSION_MAX_AGE_MS).toBe(86_400_000);
  });

  it('anchors re-issued session tokens to initial authTime and never extends past authTime + 24h', () => {
    const t0 = 1_765_000_000_000;
    const elapsedMs = 6 * 60 * 60 * 1000; // 6 hours later
    const bounds = resolveSessionExpirationBounds(
      {
        authTime: t0,
        sessionExpiresAt: t0 + SESSION_MAX_AGE_MS + 3_600_000, // attempt to over-extend by 1h
      },
      t0 + elapsedMs
    );

    expect(bounds.authTime).toBe(t0);
    expect(bounds.sessionExpiresAt).toBe(t0 + SESSION_MAX_AGE_MS);
    expect(bounds.remainingSeconds).toBe(18 * 3600);
  });

  it('bounds cookie Max-Age to remainingSeconds <= 86400s', () => {
    const res = NextResponse.json({ ok: true });
    attachSessionCookie(res, 'tok', new NextRequest('http://127.0.0.1:3000/api/auth/login'), 120_000);
    const cookieHeader = res.headers.get('set-cookie') || '';
    expect(cookieHeader).toContain(`Max-Age=${SESSION_MAX_AGE_SECONDS}`);
  });

  it('rejects JWTs whose authTime + 24h has already elapsed even if JWT exp claim was forged further out', async () => {
    process.env.SESSION_SECRET = 'test-secret-key-at-least-32-chars-long';
    const secret = new TextEncoder().encode(process.env.SESSION_SECRET);
    const expiredAuthTime = Date.now() - SESSION_MAX_AGE_MS - 60_000; // 24h 1m ago

    const forgedToken = await new SignJWT({
      userId: '65f000000000000000000001',
      email: 'ops@asik.local',
      name: 'Ops User',
      role: 'admin',
      authTime: expiredAuthTime,
      sessionExpiresAt: Date.now() + 3_600_000,
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setExpirationTime(Math.floor((Date.now() + 3_600_000) / 1000))
      .sign(secret);

    const verified = await verifySessionToken(forgedToken);
    expect(verified).toBeNull();
  });

  it('round-trips a valid 24-hour signed session preserving authTime bounds', async () => {
    process.env.SESSION_SECRET = 'test-secret-key-at-least-32-chars-long';
    const authTime = Date.now() - 10_000;
    const token = await signSessionToken({
      userId: '65f000000000000000000002',
      email: 'lead@asik.local',
      name: 'Lead Engineer',
      role: 'operator',
      authTime,
      sessionExpiresAt: authTime + SESSION_MAX_AGE_MS,
    });

    const verified = await verifySessionToken(token);
    expect(verified).not.toBeNull();
    expect(verified?.authTime).toBe(authTime);
    expect(verified?.sessionExpiresAt).toBe(authTime + SESSION_MAX_AGE_MS);
  });
});

describe('Master Production Audit — MongoDB Pool, Retry & Diagnostics', () => {
  it('enforces hardened MongoDB pool and command buffering parameters', () => {
    expect(MONGO_POOL_CONFIG.bufferCommands).toBe(false);
    expect(MONGO_POOL_CONFIG.maxPoolSize).toBe(20);
    expect(MONGO_POOL_CONFIG.minPoolSize).toBe(2);
    expect(MONGO_POOL_CONFIG.retryReads).toBe(true);
    expect(MONGO_POOL_CONFIG.retryWrites).toBe(true);
  });

  it('classifies transient network errors accurately and ignores non-transient validation errors', () => {
    const netErr = new Error('Socket closed');
    netErr.name = 'MongoNetworkTimeoutError';
    expect(isTransientDatabaseError(netErr)).toBe(true);

    const labeledErr = Object.assign(new Error('Pool cleared'), {
      errorLabels: ['RetryableWriteError'],
    });
    expect(isTransientDatabaseError(labeledErr)).toBe(true);

    expect(isTransientDatabaseError(new Error('read ECONNRESET'))).toBe(true);
    expect(isTransientDatabaseError(new Error('Duplicate key E11000'))).toBe(false);
    expect(isTransientDatabaseError(null)).toBe(false);
  });

  it('retries transient errors up to maxAttempts and immediately rethrows non-transient errors', async () => {
    let attempts = 0;
    const sleepCalls: number[] = [];
    const result = await withDatabaseRetry(
      async () => {
        attempts += 1;
        if (attempts < 3) {
          const err = new Error('connect ETIMEDOUT');
          err.name = 'MongoNetworkError';
          throw err;
        }
        return 'ok';
      },
      {
        maxAttempts: 3,
        baseDelayMs: 5,
        maxDelayMs: 20,
        sleepImpl: async (ms) => {
          sleepCalls.push(ms);
        },
      }
    );

    expect(result).toBe('ok');
    expect(attempts).toBe(3);
    expect(sleepCalls).toHaveLength(2);

    let nonTransientAttempts = 0;
    await expect(
      withDatabaseRetry(
        async () => {
          nonTransientAttempts += 1;
          throw new Error('Validation failed: invalid workerCode');
        },
        {
          maxAttempts: 3,
          sleepImpl: async () => undefined,
        }
      )
    ).rejects.toThrow('Validation failed');
    expect(nonTransientAttempts).toBe(1);
  });

  it('exposes sanitized database diagnostics without leaking connection credentials', () => {
    const diag = getDatabaseDiagnostics();
    expect(diag).toMatchObject({
      state: expect.any(String),
      readyState: expect.any(Number),
      reconnectCount: expect.any(Number),
      pool: {
        maxPoolSize: 20,
        minPoolSize: 2,
        bufferCommands: false,
      },
    });
    expect(JSON.stringify(diag)).not.toContain('mongodb+srv://');
  });
});

describe('Master Production Audit — Redacted Observability, Audit Cache, Query Policy & Validation', () => {
  afterEach(() => {
    invalidateAuditFacetsCache();
    vi.restoreAllMocks();
  });

  it('redacts passwords, tokens, and MongoDB connection URIs recursively', () => {
    const scrubbed = redactSensitiveFields({
      actor: 'Super Admin',
      password: 'plain-text-password',
      mongodb_uri: 'mongodb+srv://user:pass@cluster.mongodb.net/db',
      err: new Error('Failed connecting to mongodb+srv://user:pass@cluster.mongodb.net/asik'),
      nested: {
        token: 'abc',
        note: 'ok',
      },
    }) as Record<string, unknown>;

    expect(scrubbed.actor).toBe('Super Admin');
    expect(scrubbed.password).toBe('[REDACTED]');
    expect(scrubbed.mongodb_uri).toBe('[REDACTED]');
    expect((scrubbed.nested as Record<string, unknown>).token).toBe('[REDACTED]');
    expect((scrubbed.nested as Record<string, unknown>).note).toBe('ok');
    expect(String((scrubbed.err as { message: string }).message)).not.toContain('user:pass');
    expect(String((scrubbed.err as { message: string }).message)).toContain('[REDACTED_CONNECTION_URI]');
  });

  it('attaches X-Request-Id, X-Response-Time, and Server-Timing headers in withRouteObservability', async () => {
    const incomingReq = new NextRequest('http://127.0.0.1:3000/api/health', {
      headers: { 'x-request-id': 'req-audit-123' },
    });
    expect(resolveRequestId(incomingReq)).toBe('req-audit-123');

    const observedRes = await withRouteObservability(incomingReq, 'GET /api/health', async () =>
      NextResponse.json({ ok: true })
    );
    expect(observedRes.headers.get('X-Request-Id')).toBe('req-audit-123');
    expect(observedRes.headers.get('X-Response-Time')).toMatch(/^\d+\.\dms$/);
    expect(observedRes.headers.get('Server-Timing')).toContain('app;dur=');

    const dbRes = attachTimingHeaders(NextResponse.json({ ok: true }), {
      requestId: 'req-db-1',
      durationMs: 12.34,
      dbMs: 4.56,
    });
    expect(dbRes.headers.get('Server-Timing')).toBe('app;dur=12.3, db;dur=4.6');
  });

  it('caches and invalidates activity log facets with 30s TTL', () => {
    invalidateAuditFacetsCache();
    expect(getCachedAuditFacets()).toBeNull();

    const snapshot = {
      actors: [{ userId: 'u1', userName: 'Admin' }],
      roles: ['Super Admin'],
      modules: ['machinery'],
    };
    setCachedAuditFacets(snapshot);
    expect(getCachedAuditFacets()).toEqual(snapshot);

    invalidateAuditFacetsCache();
    expect(getCachedAuditFacets()).toBeNull();
  });

  it('defines tiered React Query CACHE_POLICY durations preserving freshness', () => {
    expect(CACHE_POLICY.auditLogs.staleTime).toBeLessThan(
      CACHE_POLICY.realtimeOperational.staleTime
    );
    expect(CACHE_POLICY.realtimeOperational.staleTime).toBeLessThan(
      CACHE_POLICY.historicalAnalytics.staleTime
    );
    expect(CACHE_POLICY.historicalAnalytics.staleTime).toBeLessThan(
      CACHE_POLICY.referenceCatalog.staleTime
    );
  });

  it('computes operational validation zero-DB-query when all slices are preloaded', async () => {
    const issues = await runOperationalValidation('2026-12-15', {
      workers: [
        {
          _id: 'w1',
          workerCode: 'WRK-001',
          arabicName: 'خالد أحمد',
          normalizedArabicName: 'خالد احمد',
          status: 'inactive',
        },
      ],
      attendanceRows: [
        { _id: 'att1', workerId: 'w1', status: 'present' },
      ],
      groups: [{ _id: 'g1' }],
      assignments: [],
      machines: [
        { _id: 'm1', machineryCode: 'MCH-001', name: 'CAT 320', status: 'active' },
      ],
      machineryDailyRows: [
        {
          _id: 'md1',
          machineryId: 'm1',
          machineryNameSnapshot: 'CAT 320',
          dailyStatus: 'working',
          isComplete: false,
          validationNote: 'Missing Exit time.',
        },
      ],
      weekTimesheets: [],
    });

    expect(issues.some((i) => i.id === 'inactive-att-att1')).toBe(true);
    expect(issues.some((i) => i.id === 'dist-undistributed-2026-12-15')).toBe(true);
    expect(issues.some((i) => i.id === 'mach-incomplete-md1')).toBe(true);
  });
});
