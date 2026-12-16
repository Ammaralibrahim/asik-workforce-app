import { NextRequest, NextResponse } from 'next/server';
import { ZodError } from 'zod';
import {
  DatabaseConfigurationError,
  isTransientDatabaseError,
} from '@/lib/db/mongoose';
import {
  SLOW_OPERATION_THRESHOLD_MS,
  attachTimingHeaders,
  logStructured,
  resolveRequestId,
} from '@/lib/logger';

export const NO_CACHE_API_HEADERS: Record<string, string> = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, private',
  Pragma: 'no-cache',
  Vary: 'Cookie',
};

export interface ApiResponseTiming {
  requestId?: string;
  durationMs?: number;
  dbMs?: number;
}

export function apiSuccess<T>(
  data: T,
  status = 200,
  timing?: ApiResponseTiming
): NextResponse {
  const res = NextResponse.json(
    { ok: true, data },
    { status, headers: NO_CACHE_API_HEADERS }
  );
  if (timing) {
    attachTimingHeaders(res, {
      requestId: timing.requestId ?? crypto.randomUUID(),
      durationMs: timing.durationMs ?? 0,
      dbMs: timing.dbMs,
    });
  }
  return res;
}

export function apiError(
  message: string,
  status = 400,
  code?: string,
  timing?: ApiResponseTiming
): NextResponse {
  const res = NextResponse.json(
    { ok: false, error: message, code },
    { status, headers: NO_CACHE_API_HEADERS }
  );
  if (timing) {
    attachTimingHeaders(res, {
      requestId: timing.requestId ?? crypto.randomUUID(),
      durationMs: timing.durationMs ?? 0,
      dbMs: timing.dbMs,
    });
  }
  return res;
}

export function handleRouteError(
  err: unknown,
  contextLabel: string,
  timing?: ApiResponseTiming
): NextResponse {
  if (err instanceof DatabaseConfigurationError) {
    return apiError(err.message, 503, 'MISSING_MONGODB_URI', timing);
  }

  if (isTransientDatabaseError(err)) {
    logStructured('warn', 'transient_database_error', {
      context: contextLabel,
      requestId: timing?.requestId,
      error: err instanceof Error ? err.message : String(err),
    });
    return apiError(
      'Database connection temporarily interrupted. Please retry.',
      503,
      'DB_TEMPORARILY_UNAVAILABLE',
      timing
    );
  }

  if (err instanceof ZodError) {
    const first = err.issues[0];
    const path = first?.path?.join('.') || 'input';
    return apiError(
      `Validation failed (${path}): ${first?.message || 'Invalid data'}`,
      400,
      'VALIDATION_ERROR',
      timing
    );
  }

  // MongoDB duplicate key error (E11000)
  if (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code: unknown }).code === 11000
  ) {
    return apiError(
      'Duplicate record conflict: a record with this unique key already exists.',
      409,
      'DUPLICATE_KEY',
      timing
    );
  }

  // Mongoose CastError (invalid ObjectId)
  if (
    typeof err === 'object' &&
    err !== null &&
    'name' in err &&
    (err as { name: string }).name === 'CastError'
  ) {
    return apiError('Invalid record identifier format.', 400, 'INVALID_ID', timing);
  }

  logStructured('error', 'api_route_error', {
    context: contextLabel,
    requestId: timing?.requestId,
    error: err instanceof Error ? err.message : String(err),
  });
  return apiError(
    'An unexpected server error occurred while processing your request.',
    500,
    'INTERNAL_ERROR',
    timing
  );
}

/**
 * Wraps an API route handler with automatic X-Request-Id, X-Response-Time,
 * Server-Timing headers, and structured slow-route warnings (>= 500ms).
 */
export async function withTimedRoute<T extends NextResponse>(
  req: NextRequest,
  routeLabel: string,
  fn: (ctx: { requestId: string; startedAt: number }) => Promise<T>
): Promise<T> {
  const startedAt = performance.now();
  const requestId = resolveRequestId(req);
  const res = await fn({ requestId, startedAt });
  const durationMs = performance.now() - startedAt;

  if (!res.headers.has('X-Request-Id') || !res.headers.has('X-Response-Time')) {
    attachTimingHeaders(res, { requestId, durationMs });
  }

  if (durationMs >= SLOW_OPERATION_THRESHOLD_MS) {
    logStructured('warn', 'slow_api_route', {
      requestId,
      route: routeLabel,
      method: req.method,
      path: req.nextUrl?.pathname,
      status: res.status,
      durationMs: Math.round(durationMs * 100) / 100,
    });
  }

  return res;
}
