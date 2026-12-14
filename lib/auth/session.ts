import crypto from 'node:crypto';
import { cookies } from 'next/headers';
import { NextRequest, NextResponse } from 'next/server';
import { SignJWT, jwtVerify } from 'jose';
import type { UserSession } from '@/types/domain';

export const SESSION_COOKIE_NAME = 'asik_t2_session';
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 12; // 12-hour operational shift session

declare global {
  var __asikSessionSecret: Uint8Array | undefined;
}

function getSigningSecret(): Uint8Array {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return new TextEncoder().encode(envSecret);
  }
  if (!global.__asikSessionSecret) {
    global.__asikSessionSecret = crypto.randomBytes(32);
  }
  return global.__asikSessionSecret;
}

export async function signSessionToken(session: UserSession): Promise<string> {
  return new SignJWT({
    userId: session.userId,
    email: session.email,
    name: session.name,
    role: session.role,
    roleId: session.roleId,
    roleSlug: session.roleSlug,
    authorizationVersion: session.authorizationVersion ?? 1,
    sessionVersion: session.sessionVersion ?? 1,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_MAX_AGE_SECONDS}s`)
    .sign(getSigningSecret());
}

export async function verifySessionToken(token: string): Promise<UserSession | null> {
  try {
    const { payload } = await jwtVerify(token, getSigningSecret());
    if (
      typeof payload.userId !== 'string' ||
      typeof payload.email !== 'string' ||
      typeof payload.name !== 'string' ||
      (payload.role !== 'admin' && payload.role !== 'operator')
    ) {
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

export function attachSessionCookie(res: NextResponse, token: string): void {
  res.headers.append(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${token}; Path=/; Max-Age=${SESSION_MAX_AGE_SECONDS}; HttpOnly; Secure; SameSite=None; Partitioned`
  );
}

export function clearSessionCookie(res: NextResponse): void {
  res.headers.append(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`
  );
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
  const forwardedHost = req.headers.get('x-forwarded-host') || req.headers.get('host');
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
        { ok: false, error: 'Cross-origin request rejected.' },
        { status: 403 }
      ),
    };
  }

  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const session = token ? await verifySessionToken(token) : null;
  if (!session) {
    return {
      errorResponse: NextResponse.json(
        { ok: false, error: 'Authentication required. Please sign in.' },
        { status: 401 }
      ),
    };
  }
  return { session };
}
