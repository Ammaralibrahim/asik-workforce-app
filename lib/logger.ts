import crypto from 'node:crypto';
import type { NextRequest, NextResponse } from 'next/server';

export const SLOW_OPERATION_THRESHOLD_MS = 500;

const SENSITIVE_KEY_PATTERN =
  /^(password|passwordhash|newpassword|currentpassword|temporarypassword|token|access_token|refresh_token|secret|jwt|cookie|authorization|apikey|api_key|mongodb_uri|uri|passcode)$/i;

const CONNECTION_URI_PATTERN = /mongodb(\+srv)?:\/\/[^\s"'`]+/gi;

export function redactSensitiveFields(value: unknown, depth = 0): unknown {
  if (depth > 8 || value === null || value === undefined) return value;

  if (typeof value === 'string') {
    return value.replace(CONNECTION_URI_PATTERN, '[REDACTED_CONNECTION_URI]');
  }

  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveFields(item, depth + 1));
  }

  if (typeof value === 'object') {
    if (value instanceof Date) return value.toISOString();
    if (value instanceof Error) {
      return {
        name: value.name,
        message: redactSensitiveFields(value.message, depth + 1),
      };
    }

    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactSensitiveFields(v, depth + 1);
      }
    }
    return out;
  }

  return value;
}

export function resolveRequestId(req?: Pick<NextRequest, 'headers'>): string {
  const incoming = req?.headers.get('x-request-id')?.trim();
  if (incoming && incoming.length <= 128) {
    return incoming;
  }
  return crypto.randomUUID();
}

export type LogLevel = 'info' | 'warn' | 'error';

export function logStructured(
  level: LogLevel,
  event: string,
  fields?: Record<string, unknown>
): void {
  const payload = {
    ts: new Date().toISOString(),
    level,
    event,
    ...(fields ? (redactSensitiveFields(fields) as Record<string, unknown>) : {}),
  };

  if (process.env.NODE_ENV === 'test') {
    return;
  }

  const line = JSON.stringify(payload);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.info(line);
  }
}

export function attachTimingHeaders<T extends NextResponse>(
  res: T,
  params: {
    requestId: string;
    durationMs: number;
    dbMs?: number;
  }
): T {
  const roundedMs = Math.max(0, Math.round(params.durationMs * 100) / 100);
  res.headers.set('X-Request-Id', params.requestId);
  res.headers.set('X-Response-Time', `${roundedMs.toFixed(1)}ms`);
  const parts = [`app;dur=${roundedMs.toFixed(1)}`];
  if (typeof params.dbMs === 'number') {
    parts.push(`db;dur=${Math.max(0, Math.round(params.dbMs * 100) / 100).toFixed(1)}`);
  }
  res.headers.set('Server-Timing', parts.join(', '));
  return res;
}

export async function withRouteObservability<T extends NextResponse>(
  req: NextRequest,
  routeLabel: string,
  handler: (requestId: string) => Promise<T>
): Promise<T> {
  const start = performance.now();
  const requestId = resolveRequestId(req);
  const res = await handler(requestId);
  const durationMs = performance.now() - start;

  attachTimingHeaders(res, { requestId, durationMs });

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
