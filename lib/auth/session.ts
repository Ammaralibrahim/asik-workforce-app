import crypto from 'node:crypto';
import { cookies } from 'next/headers';
import { NextRequest, NextResponse } from 'next/server';
import { SignJWT, jwtVerify } from 'jose';
import {
  connectToDatabase,
  isMongoConfigured,
  withDatabaseRetry,
} from '@/lib/db/mongoose';
import { SystemSecretModel } from '@/lib/db/models/SystemSecret';
import { logStructured } from '@/lib/logger';
import type { UserSession } from '@/types/domain';

export const SESSION_COOKIE_NAME = 'asik_t2_session';
export const SESSION_MAX_AGE_SECONDS = 86_400; // Exact 24-hour absolute session duration
export const SESSION_MAX_AGE_MS = SESSION_MAX_AGE_SECONDS * 1000;
const SIGNING_KEY_DOC_ID = 'session_signing_key';

export const NO_CACHE_AUTH_HEADERS: Record<string, string> = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, private',
  Pragma: 'no-cache',
  Vary: 'Cookie',
};

export class SessionVerificationUnavailableError extends Error {
  constructor(message = 'Session verification service is temporarily unavailable.') {
    super(message);
    this.name = 'SessionVerificationUnavailableError';
  }
}

declare global {
  var __asikSessionSecret: Uint8Array | undefined;
  var __asikSessionSecretPromise: Promise<Uint8Array> | undefined;
}

/**
 * Computes anchored 24-hour absolute expiration bounds so intermediate token
 * re-issuances (e.g. password rotation) NEVER silently extend past authTime + 24h.
 */
export function resolveSessionExpirationBounds(
  session: Pick<UserSession, 'authTime' | 'sessionExpiresAt'>,
  nowMs = Date.now()
): { authTime: number; sessionExpiresAt: number; remainingSeconds: number } {
  const authTime =
    typeof session.authTime === 'number' && Number.isFinite(session.authTime)
      ? session.authTime
      : nowMs;
  const maxAbsoluteExpiresAt = authTime + SESSION_MAX_AGE_MS;
  const requestedExpiresAt =
    typeof session.sessionExpiresAt === 'number' &&
    Number.isFinite(session.sessionExpiresAt)
      ? Math.min(session.sessionExpiresAt, maxAbsoluteExpiresAt)
      : maxAbsoluteExpiresAt;

  const remainingSeconds = Math.max(
    1,
    Math.min(SESSION_MAX_AGE_SECONDS, Math.floor((requestedExpiresAt - nowMs) / 1000))
  );

  return {
    authTime,
    sessionExpiresAt: requestedExpiresAt,
    remainingSeconds,
  };
}

/**
 * Resolves a consistent HS256 signing key across all workers/routes/instances:
 * 1. Explicit SESSION_SECRET env var (>= 16 chars)
 * 2. In-memory global cache (once resolved)
 * 3. Persistent server-only MongoDB SystemSecret singleton (atomic upsert on first use)
 * 4. In-memory random key only when MongoDB is not configured (e.g. offline unit tests)
 */
export async function getSigningSecret(): Promise<Uint8Array> {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return new TextEncoder().encode(envSecret);
  }

  if (global.__asikSessionSecret) {
    return global.__asikSessionSecret;
  }

  if (!isMongoConfigured()) {
    global.__asikSessionSecret = crypto.randomBytes(32);
    return global.__asikSessionSecret;
  }

  if (!global.__asikSessionSecretPromise) {
    global.__asikSessionSecretPromise = (async () => {
      try {
        const doc = await withDatabaseRetry(async () => {
          await connectToDatabase();
          const generatedHex = crypto.randomBytes(32).toString('hex');
          return SystemSecretModel.findOneAndUpdate(
            { _id: SIGNING_KEY_DOC_ID },
            { $setOnInsert: { _id: SIGNING_KEY_DOC_ID, secretHex: generatedHex } },
            { upsert: true, new: true, setDefaultsOnInsert: true }
          )
            .select('secretHex')
            .lean();
        });

        const resolvedHex = doc?.secretHex;
        if (!resolvedHex) {
          throw new Error('SystemSecret document did not yield a signing key.');
        }
        const keyBytes = Uint8Array.from(Buffer.from(resolvedHex, 'hex'));
        global.__asikSessionSecret = keyBytes;
        return keyBytes;
      } catch (err) {
        global.__asikSessionSecretPromise = undefined;
        throw new SessionVerificationUnavailableError(
          err instanceof Error
            ? `Failed to resolve session signing key: ${err.message}`
            : 'Failed to resolve session signing key.'
        );
      }
    })();
  }

  return global.__asikSessionSecretPromise;
}

export async function signSessionToken(session: UserSession): Promise<string> {
  const secret = await getSigningSecret();
  const { authTime, sessionExpiresAt } = resolveSessionExpirationBounds(session);
  const expSeconds = Math.floor(sessionExpiresAt / 1000);

  return new SignJWT({
    userId: session.userId,
    email: session.email,
    name: session.name,
    role: session.role,
    roleId: session.roleId,
    roleSlug: session.roleSlug,
    authorizationVersion: session.authorizationVersion ?? 1,
    sessionVersion: session.sessionVersion ?? 1,
    authTime,
    sessionExpiresAt,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(expSeconds)
    .sign(secret);
}

export async function verifySessionToken(token: string): Promise<UserSession | null> {
  const secret = await getSigningSecret();
  try {
    const { payload } = await jwtVerify(token, secret);
    if (
      typeof payload.userId !== 'string' ||
      typeof payload.email !== 'string' ||
      typeof payload.name !== 'string' ||
      (payload.role !== 'admin' && payload.role !== 'operator')
    ) {
      return null;
    }

    const nowMs = Date.now();
    const authTime =
      typeof payload.authTime === 'number'
        ? payload.authTime
        : typeof payload.iat === 'number'
          ? payload.iat * 1000
          : nowMs;
    const hardCapExpiresAt = authTime + SESSION_MAX_AGE_MS;
    const sessionExpiresAt =
      typeof payload.sessionExpiresAt === 'number'
        ? Math.min(payload.sessionExpiresAt, hardCapExpiresAt)
        : hardCapExpiresAt;

    if (nowMs >= sessionExpiresAt) {
      return null;
    }

    return {
      userId: payload.userId,
      email: payload.email,
      name: payload.name,
      role: payload.role,
      roleId: typeof payload.roleId === 'string' ? payload.roleId : undefined,
      roleSlug: typeof payload.roleSlug === 'string' ? payload.roleSlug : undefined,
      authorizationVersion:
        typeof payload.authorizationVersion === 'number'
          ? payload.authorizationVersion
          : undefined,
      sessionVersion:
        typeof payload.sessionVersion === 'number'
          ? payload.sessionVersion
          : undefined,
      authTime,
      sessionExpiresAt,
    };
  } catch {
    return null;
  }
}

export async function getCurrentSession(): Promise<UserSession | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;
  return verifySessionToken(token);
}

function isSecureRequest(req?: NextRequest): boolean {
  if (req) {
    const forwardedProto = req.headers
      .get('x-forwarded-proto')
      ?.split(',')[0]
      ?.trim()
      .toLowerCase();
    if (forwardedProto === 'https') return true;
    if (forwardedProto === 'http') return false;
    if (req.nextUrl?.protocol === 'https:') return true;
    if (req.nextUrl?.protocol === 'http:') return false;
    return req.url.startsWith('https://');
  }
  const appUrl = (process.env.APP_URL || '').trim().toLowerCase();
  return appUrl.startsWith('https://') || process.env.NODE_ENV === 'production';
}

function formatCookieAttributes(secure: boolean, maxAge: number): string {
  // Cross-site iframe (HTTPS via Cloud Run / proxy) requires Secure; SameSite=None; Partitioned.
  // Plain HTTP local dev / direct loopback uses SameSite=Lax so browsers & curl do not drop Secure cookies.
  if (secure) {
    return `Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=None; Partitioned`;
  }
  return `Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax`;
}

export function attachSessionCookie(
  res: NextResponse,
  token: string,
  req?: NextRequest,
  maxAgeSeconds = SESSION_MAX_AGE_SECONDS
): void {
  const boundedMaxAge = Math.max(
    1,
    Math.min(SESSION_MAX_AGE_SECONDS, Math.floor(maxAgeSeconds))
  );
  const attrs = formatCookieAttributes(isSecureRequest(req), boundedMaxAge);
  res.headers.append('Set-Cookie', `${SESSION_COOKIE_NAME}=${token}; ${attrs}`);
}

export function clearSessionCookie(res: NextResponse, req?: NextRequest): void {
  const attrs = formatCookieAttributes(isSecureRequest(req), 0);
  res.headers.append('Set-Cookie', `${SESSION_COOKIE_NAME}=; ${attrs}`);
}

/**
 * Verifies Origin / X-Forwarded-Host or X-Requested-With on cookie-authenticated mutations.
 */
export function verifyMutationOrigin(req: NextRequest): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return true;
  }

  const origin = req.headers.get('origin');
  const rawForwardedHost =
    req.headers.get('x-forwarded-host') || req.headers.get('host');
  const forwardedHost = rawForwardedHost?.split(',')[0]?.trim();
  const xRequestedWith = req.headers.get('x-requested-with');

  if (origin && forwardedHost) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === forwardedHost) return true;
    } catch {
      return false;
    }
  }

  if (xRequestedWith === 'XMLHttpRequest' || xRequestedWith === 'ASIK-Client') {
    return true;
  }

  // Same-origin server calls without Origin header in non-browser tests
  if (!origin && !req.headers.get('sec-fetch-site')) {
    return true;
  }

  return req.headers.get('sec-fetch-site') === 'same-origin';
}

export async function requireAuthenticatedSession(
  req: NextRequest
): Promise<{ session: UserSession } | { errorResponse: NextResponse }> {
  if (!verifyMutationOrigin(req)) {
    return {
      errorResponse: NextResponse.json(
        { ok: false, error: 'Cross-origin request rejected.', code: 'FORBIDDEN_ORIGIN' },
        { status: 403, headers: NO_CACHE_AUTH_HEADERS }
      ),
    };
  }

  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!token) {
    return {
      errorResponse: NextResponse.json(
        { ok: false, error: 'Authentication required. Please sign in.', code: 'UNAUTHORIZED' },
        { status: 401, headers: NO_CACHE_AUTH_HEADERS }
      ),
    };
  }

  try {
    const session = await verifySessionToken(token);
    if (!session) {
      return {
        errorResponse: NextResponse.json(
          { ok: false, error: 'Authentication required. Please sign in.', code: 'UNAUTHORIZED' },
          { status: 401, headers: NO_CACHE_AUTH_HEADERS }
        ),
      };
    }
    return { session };
  } catch (err) {
    logStructured('error', 'session_verification_error', {
      path: req.nextUrl?.pathname,
      error: err instanceof Error ? err.message : String(err),
    });
    if (err instanceof Error && err.name === 'SessionVerificationUnavailableError') {
      return {
        errorResponse: NextResponse.json(
          {
            ok: false,
            error: 'Authentication verification service temporarily unavailable. Please retry.',
            code: 'SERVICE_UNAVAILABLE',
          },
          { status: 503, headers: NO_CACHE_AUTH_HEADERS }
        ),
      };
    }
    throw err;
  }
}
