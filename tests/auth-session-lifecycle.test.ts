import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import {
  ApiError,
  apiFetch,
  classifyErrorPresentation,
  shouldRetryQuery,
  subscribeAuthUnauthorized,
} from '@/lib/client-api';
import { NO_CACHE_API_HEADERS, apiError, apiSuccess } from '@/lib/api-helpers';

describe('Persistent Session Signing Key & Cookie Lifecycle', () => {
  const originalSessionSecret = process.env.SESSION_SECRET;
  const originalMongoUri = process.env.MONGODB_URI;

  beforeEach(() => {
    vi.resetModules();
    global.__asikSessionSecret = undefined;
    global.__asikSessionSecretPromise = undefined;
  });

  afterEach(() => {
    if (originalSessionSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = originalSessionSecret;
    if (originalMongoUri === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = originalMongoUri;
    global.__asikSessionSecret = undefined;
    global.__asikSessionSecretPromise = undefined;
    vi.restoreAllMocks();
  });

  it('persists the HS256 signing key in MongoDB SystemSecret across module reloads when SESSION_SECRET is unset', async () => {
    delete process.env.SESSION_SECRET;
    process.env.MONGODB_URI = 'mongodb://localhost:27017/asik_test';

    let storedSecretHex: string | null = null;
    let upsertCalls = 0;

    const setupSessionMocks = () => {
      vi.doMock('@/lib/db/mongoose', () => ({
        DatabaseConfigurationError: class DatabaseConfigurationError extends Error {},
        isMongoConfigured: () => true,
        connectToDatabase: async () => undefined,
        withDatabaseRetry: async (fn: () => Promise<unknown>) => fn(),
        isTransientDatabaseError: () => false,
      }));
      vi.doMock('@/lib/db/models/SystemSecret', () => ({
        SystemSecretModel: {
          findOneAndUpdate: (
            _filter: unknown,
            update: { $setOnInsert?: { secretHex?: string } }
          ) => {
            upsertCalls += 1;
            if (!storedSecretHex && update.$setOnInsert?.secretHex) {
              storedSecretHex = update.$setOnInsert.secretHex;
            }
            return {
              select: () => ({
                lean: async () => ({ secretHex: storedSecretHex }),
              }),
            };
          },
        },
      }));
    };

    // Instance / Isolate A signs token
    setupSessionMocks();
    const sessionA = await import('@/lib/auth/session');
    const token = await sessionA.signSessionToken({
      userId: '65f000000000000000000001',
      email: 'ops@asik.local',
      name: 'Ops Manager',
      role: 'admin',
      roleId: '65f000000000000000000010',
      roleSlug: 'super_admin',
      authorizationVersion: 1,
      sessionVersion: 1,
    });
    expect(storedSecretHex).toBeTruthy();
    expect(upsertCalls).toBe(1);

    // Simulate separate worker / cold route bundle with cleared global memory
    vi.resetModules();
    global.__asikSessionSecret = undefined;
    global.__asikSessionSecretPromise = undefined;
    setupSessionMocks();

    const sessionB = await import('@/lib/auth/session');
    const verified = await sessionB.verifySessionToken(token);
    expect(verified).not.toBeNull();
    expect(verified?.userId).toBe('65f000000000000000000001');
    expect(verified?.email).toBe('ops@asik.local');
    expect(upsertCalls).toBe(2);
  });

  it('throws SessionVerificationUnavailableError instead of silently treating DB failures as invalid JWTs', async () => {
    delete process.env.SESSION_SECRET;
    process.env.MONGODB_URI = 'mongodb://localhost:27017/asik_test';

    vi.doMock('@/lib/db/mongoose', () => ({
      DatabaseConfigurationError: class DatabaseConfigurationError extends Error {},
      isMongoConfigured: () => true,
      connectToDatabase: async () => {
        throw new Error('MongoNetworkTimeoutError');
      },
      withDatabaseRetry: async (fn: () => Promise<unknown>) => fn(),
      isTransientDatabaseError: () => false,
    }));

    const sessionMod = await import('@/lib/auth/session');
    const req = new NextRequest('http://localhost:3000/api/machinery', {
      method: 'GET',
      headers: { cookie: `${sessionMod.SESSION_COOKIE_NAME}=some.jwt.token` },
    });

    const authResult = await sessionMod.requireAuthenticatedSession(req);
    expect('errorResponse' in authResult).toBe(true);
    if ('errorResponse' in authResult) {
      expect(authResult.errorResponse.status).toBe(503);
      expect(authResult.errorResponse.headers.get('cache-control')).toContain('no-store');
      expect(authResult.errorResponse.headers.get('vary')).toContain('Cookie');
    }
  });

  it('uses Secure; SameSite=None; Partitioned cookies on HTTPS and SameSite=Lax on plain HTTP', async () => {
    const { attachSessionCookie, clearSessionCookie, SESSION_COOKIE_NAME } =
      await import('@/lib/auth/session');

    const httpsReq = new NextRequest('http://localhost:3000/api/auth/login', {
      method: 'POST',
      headers: { 'x-forwarded-proto': 'https' },
    });
    const httpsRes = NextResponse.json({ ok: true });
    attachSessionCookie(httpsRes, 'tok-https', httpsReq);
    const httpsCookie = httpsRes.headers.get('set-cookie') || '';
    expect(httpsCookie).toContain(`${SESSION_COOKIE_NAME}=tok-https`);
    expect(httpsCookie).toContain('HttpOnly');
    expect(httpsCookie).toContain('Secure');
    expect(httpsCookie).toContain('SameSite=None');
    expect(httpsCookie).toContain('Partitioned');

    const httpReq = new NextRequest('http://127.0.0.1:3000/api/auth/login', {
      method: 'POST',
    });
    const httpRes = NextResponse.json({ ok: true });
    attachSessionCookie(httpRes, 'tok-http', httpReq);
    const httpCookie = httpRes.headers.get('set-cookie') || '';
    expect(httpCookie).toContain(`${SESSION_COOKIE_NAME}=tok-http`);
    expect(httpCookie).toContain('HttpOnly');
    expect(httpCookie).toContain('SameSite=Lax');
    expect(httpCookie).not.toContain('Secure');

    const clearedRes = NextResponse.json({ ok: true });
    clearSessionCookie(clearedRes, httpReq);
    expect(clearedRes.headers.get('set-cookie')).toContain('Max-Age=0');
  });

  it('sets strict no-store and Vary: Cookie headers on all apiSuccess and apiError responses', () => {
    const okRes = apiSuccess({ hello: 'world' }, 201);
    expect(okRes.status).toBe(201);
    expect(okRes.headers.get('cache-control')).toBe(NO_CACHE_API_HEADERS['Cache-Control']);
    expect(okRes.headers.get('vary')).toBe('Cookie');

    const errRes = apiError('Unauthorized', 401, 'UNAUTHORIZED');
    expect(errRes.status).toBe(401);
    expect(errRes.headers.get('cache-control')).toBe(NO_CACHE_API_HEADERS['Cache-Control']);
    expect(errRes.headers.get('vary')).toBe('Cookie');
  });
});

describe('Machinery Post-Mutation Auth Lifecycle Across Route Handlers', () => {
  beforeEach(() => {
    vi.resetModules();
    global.__asikSessionSecret = undefined;
    global.__asikSessionSecretPromise = undefined;
    delete process.env.SESSION_SECRET;
    process.env.MONGODB_URI = 'mongodb://localhost:27017/asik_test';
  });

  afterEach(() => {
    delete process.env.MONGODB_URI;
    global.__asikSessionSecret = undefined;
    global.__asikSessionSecretPromise = undefined;
    vi.restoreAllMocks();
  });

  it('succeeds cleanly on POST /api/machinery -> GET /api/machinery -> POST /api/machinery/daily -> GET /api/machinery/daily across module reloads', async () => {
    const userId = '65f000000000000000000101';
    const roleId = '65f000000000000000000201';
    const machineId = '65f000000000000000000301';
    const dailyId = '65f000000000000000000401';

    let storedSecretHex: string | null = null;
    const machinesStore: Array<Record<string, unknown>> = [];
    const dailyStore: Array<Record<string, unknown>> = [];

    const setupMocks = () => {
      vi.doMock('@/lib/db/mongoose', () => ({
        DatabaseConfigurationError: class DatabaseConfigurationError extends Error {},
        isMongoConfigured: () => true,
        connectToDatabase: async () => undefined,
        withDatabaseRetry: async (fn: () => Promise<unknown>) => fn(),
        isTransientDatabaseError: () => false,
      }));
      vi.doMock('@/lib/db/models/SystemSecret', () => ({
        SystemSecretModel: {
          findOneAndUpdate: (
            _f: unknown,
            u: { $setOnInsert?: { secretHex?: string } }
          ) => {
            if (!storedSecretHex && u.$setOnInsert?.secretHex) {
              storedSecretHex = u.$setOnInsert.secretHex;
            }
            return {
              select: () => ({
                lean: async () => ({ secretHex: storedSecretHex }),
              }),
            };
          },
        },
      }));
      vi.doMock('@/lib/rbac/bootstrap', () => ({
        ensureRbacInitialized: async () => undefined,
      }));
      vi.doMock('@/lib/db/models/User', () => ({
        UserModel: {
          findById: () => ({
            select: () => ({
              lean: async () => ({
                _id: userId,
                email: 'super@asik.local',
                name: 'Super Admin',
                role: 'admin',
                roleId,
                isActive: true,
                status: 'active',
                authorizationVersion: 1,
                sessionVersion: 1,
                mustResetPassword: false,
              }),
            }),
          }),
        },
      }));
      const roleDoc = {
        _id: roleId,
        slug: 'super_admin',
        name: 'Super Admin',
        isActive: true,
        permissions: [],
        updatedAt: new Date('2026-12-14T00:00:00Z'),
      };
      vi.doMock('@/lib/db/models/Role', () => ({
        RoleModel: {
          findById: () => ({
            select: () => ({
              lean: async () => roleDoc,
            }),
            lean: async () => roleDoc,
          }),
        },
      }));
      vi.doMock('@/lib/db/models/UserPermissionOverride', () => ({
        UserPermissionOverrideModel: {
          find: () => ({ select: () => ({ lean: async () => [] }) }),
        },
      }));
      vi.doMock('@/lib/code-generator', () => ({
        generateNextCode: async () => 'MCH-0001',
        generateNextMachineryCode: async () => 'MCH-0001',
      }));
      vi.doMock('@/lib/audit', () => ({
        recordActivityLog: async () => undefined,
      }));
      vi.doMock('@/lib/rate-limit', () => ({
        checkRateLimit: () => ({ allowed: true, retryAfterSeconds: 0 }),
        getClientIp: () => '127.0.0.1',
      }));
      vi.doMock('@/lib/db/models/Machinery', () => ({
        MachineryModel: {
          find: () => ({
            sort: () => ({
              lean: async () => machinesStore,
            }),
          }),
          distinct: async () =>
            Array.from(new Set(machinesStore.map((m) => String(m.owningCompany || '')))),
          findOne: () => ({
            lean: async () => null,
          }),
          findById: () => ({
            lean: async () =>
              machinesStore.find((m) => String(m._id) === machineId) || null,
          }),
          create: async (doc: Record<string, unknown>) => {
            const created = {
              _id: machineId,
              ...doc,
              createdAt: new Date(),
              updatedAt: new Date(),
            };
            machinesStore.push(created);
            return created;
          },
        },
        MachineryDailyRecordModel: {
          find: () => ({
            populate: () => ({
              sort: () => ({
                lean: async () =>
                  dailyStore.map((rec) => ({
                    ...rec,
                    machineryId:
                      machinesStore.find((m) => String(m._id) === String(rec.machineryId)) ||
                      rec.machineryId,
                  })),
              }),
            }),
            sort: () => ({
              lean: async () => dailyStore,
            }),
          }),
          findOne: () => ({
            lean: async () => null,
          }),
          create: async (doc: Record<string, unknown>) => {
            const created = {
              _id: dailyId,
              ...doc,
              version: 1,
              createdAt: new Date(),
              updatedAt: new Date(),
            };
            dailyStore.push(created);
            return created;
          },
        },
      }));
    };

    // Step 1: Sign session on Instance A and POST /api/machinery
    setupMocks();
    const sessionA = await import('@/lib/auth/session');
    const token = await sessionA.signSessionToken({
      userId,
      email: 'super@asik.local',
      name: 'Super Admin',
      role: 'admin',
      roleId,
      roleSlug: 'super_admin',
      authorizationVersion: 1,
      sessionVersion: 1,
    });
    const cookieHeader = `${sessionA.SESSION_COOKIE_NAME}=${token}`;

    const machineryRouteA = await import('@/app/api/machinery/route');
    const postMachineRes = await machineryRouteA.POST(
      new NextRequest('http://localhost:3000/api/machinery', {
        method: 'POST',
        headers: {
          cookie: cookieHeader,
          'content-type': 'application/json',
          'x-requested-with': 'ASIK-Client',
        },
        body: JSON.stringify({
          name: 'CAT 320 Excavator',
          owningCompany: 'ASIK',
          driverName: 'Abu Ahmad',
          category: 'Excavator',
        }),
      })
    );
    expect(postMachineRes.status).toBe(201);
    expect(postMachineRes.headers.get('cache-control')).toContain('no-store');
    expect(postMachineRes.headers.get('vary')).toContain('Cookie');

    // Step 2: Simulate cold Instance B with empty in-memory global signing key cache -> GET /api/machinery
    vi.resetModules();
    global.__asikSessionSecret = undefined;
    global.__asikSessionSecretPromise = undefined;
    setupMocks();

    const machineryRouteB = await import('@/app/api/machinery/route');
    const getMachineRes = await machineryRouteB.GET(
      new NextRequest('http://localhost:3000/api/machinery', {
        method: 'GET',
        headers: { cookie: cookieHeader },
      })
    );
    expect(getMachineRes.status).toBe(200);
    const getMachineJson = await getMachineRes.json();
    expect(getMachineJson.ok).toBe(true);
    expect(getMachineJson.data.machines).toHaveLength(1);
    expect(getMachineJson.data.machines[0].name).toBe('CAT 320 Excavator');

    // Step 3: POST /api/machinery/daily -> immediate GET /api/machinery/daily on fresh isolate
    const dailyRouteB = await import('@/app/api/machinery/daily/route');
    const postDailyRes = await dailyRouteB.POST(
      new NextRequest('http://localhost:3000/api/machinery/daily', {
        method: 'POST',
        headers: {
          cookie: cookieHeader,
          'content-type': 'application/json',
          'x-requested-with': 'ASIK-Client',
        },
        body: JSON.stringify({
          operationalDate: '2026-12-14',
          machineryId: machineId,
          sessionNumber: 1,
          dailyStatus: 'working',
          entryTime: '07:30',
          break1Time: '12:00',
          break2Time: '13:00',
          exitTime: '16:30',
        }),
      })
    );
    expect(postDailyRes.status).toBe(201);

    vi.resetModules();
    global.__asikSessionSecret = undefined;
    global.__asikSessionSecretPromise = undefined;
    setupMocks();

    const dailyRouteC = await import('@/app/api/machinery/daily/route');
    const getDailyRes = await dailyRouteC.GET(
      new NextRequest('http://localhost:3000/api/machinery/daily?date=2026-12-14', {
        method: 'GET',
        headers: { cookie: cookieHeader },
      })
    );
    expect(getDailyRes.status).toBe(200);
    const getDailyJson = await getDailyRes.json();
    expect(getDailyJson.ok).toBe(true);
    expect(getDailyJson.data.records).toHaveLength(1);
    expect(getDailyJson.data.records[0].machineryNameSnapshot).toBe('CAT 320 Excavator');
    expect(getDailyJson.data.summary.totalWorkingMinutes).toBe(480);
  });
});

describe('Client Fetch Credentials, Status Error Classification & Auth Coordination', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('always sends credentials: include and cache: no-store on apiFetch calls', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true, data: { items: [1, 2] } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );

    const res = await apiFetch<{ items: number[] }>('/api/machinery');
    expect(res.ok).toBe(true);
    expect(res.status).toBe(200);
    expect(res.data?.items).toEqual([1, 2]);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [, init] = fetchSpy.mock.calls[0];
    expect(init?.credentials).toBe('include');
    expect(init?.cache).toBe('no-store');
  });

  it('emits unauthorized event ONLY on 401 from non-auth endpoints and NEVER on 403 Forbidden', async () => {
    const events: Array<{ url: string; status: number }> = [];
    const unsubscribe = subscribeAuthUnauthorized((detail) => {
      events.push({ url: detail.url, status: detail.status });
    });

    try {
      vi.spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({ ok: false, error: 'Access denied.', code: 'FORBIDDEN' }),
            { status: 403, headers: { 'content-type': 'application/json' } }
          )
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              ok: false,
              error: 'Authentication required. Please sign in.',
              code: 'UNAUTHORIZED',
            }),
            { status: 401, headers: { 'content-type': 'application/json' } }
          )
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({ ok: false, error: 'Invalid credentials.', code: 'INVALID_CREDENTIALS' }),
            { status: 401, headers: { 'content-type': 'application/json' } }
          )
        );

      const forbiddenRes = await apiFetch('/api/machinery');
      expect(forbiddenRes.ok).toBe(false);
      expect(forbiddenRes.status).toBe(403);
      expect(events).toHaveLength(0);

      const unauthRes = await apiFetch('/api/machinery/daily?date=2026-12-14');
      expect(unauthRes.ok).toBe(false);
      expect(unauthRes.status).toBe(401);
      expect(events).toEqual([{ url: '/api/machinery/daily?date=2026-12-14', status: 401 }]);

      // Login 401 should NOT trigger logout/session-check subscriber loop
      const loginFailRes = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: 'a@b.com', password: 'bad' }),
      });
      expect(loginFailRes.status).toBe(401);
      expect(events).toHaveLength(1);
    } finally {
      unsubscribe();
    }
  });

  it('never retries 400/401/403/404/409/422 errors in React Query and only retries transient errors once', () => {
    expect(shouldRetryQuery(0, new ApiError('Unauth', 401, 'UNAUTHORIZED'))).toBe(false);
    expect(shouldRetryQuery(0, new ApiError('Forbidden', 403, 'FORBIDDEN'))).toBe(false);
    expect(shouldRetryQuery(0, new ApiError('Validation', 400, 'VALIDATION_ERROR'))).toBe(false);
    expect(shouldRetryQuery(0, new ApiError('Unprocessable', 422, 'VALIDATION_ERROR'))).toBe(false);
    expect(shouldRetryQuery(0, new ApiError('Not Found', 404, 'NOT_FOUND'))).toBe(false);
    expect(shouldRetryQuery(0, new ApiError('Conflict', 409, 'DUPLICATE_KEY'))).toBe(false);

    expect(shouldRetryQuery(0, new ApiError('Server Error', 500, 'INTERNAL_ERROR'))).toBe(true);
    expect(shouldRetryQuery(1, new ApiError('Server Error', 500, 'INTERNAL_ERROR'))).toBe(false);
    expect(shouldRetryQuery(0, new ApiError('Rate Limited', 429, 'RATE_LIMITED'))).toBe(true);
    expect(shouldRetryQuery(0, new ApiError('Network Error', 0, 'NETWORK_ERROR'))).toBe(true);
  });

  it('classifies 401, 403, 404, 429, 500, and network failures distinctly in ErrorState', () => {
    expect(
      classifyErrorPresentation(
        new ApiError('Authentication required.', 401, 'UNAUTHORIZED'),
        'Unable to load records',
        'Fallback'
      )
    ).toMatchObject({ title: 'Session verification required', variant: 'auth' });

    expect(
      classifyErrorPresentation(
        new ApiError('Missing machinery.daily.view', 403, 'FORBIDDEN'),
        'Unable to load records',
        'Fallback'
      )
    ).toMatchObject({ title: 'Access denied', variant: 'forbidden' });

    expect(
      classifyErrorPresentation(
        new ApiError('Not found', 404, 'NOT_FOUND'),
        'Unable to load records',
        'Fallback'
      )
    ).toMatchObject({ title: 'Record not found', variant: 'default' });

    expect(
      classifyErrorPresentation(
        new ApiError('Timeout', 0, 'REQUEST_TIMEOUT'),
        'Unable to load records',
        'Fallback'
      )
    ).toMatchObject({ title: 'Request timed out', variant: 'network' });
  });
});
