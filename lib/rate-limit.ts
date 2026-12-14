import type { NextRequest } from 'next/server';

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

declare global {
  var __asikRateLimitStore: Map<string, RateLimitBucket> | undefined;
}

function getStore(): Map<string, RateLimitBucket> {
  if (!global.__asikRateLimitStore) {
    global.__asikRateLimitStore = new Map();
  }
  return global.__asikRateLimitStore;
}

export function getClientIp(req: NextRequest): string {
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return req.headers.get('x-real-ip') || 'unknown';
}

export type RateLimitResult =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number };

export function checkRateLimit(params: {
  key: string;
  maxAttempts: number;
  windowMs: number;
}): RateLimitResult;
export function checkRateLimit(
  key: string,
  maxAttempts: number,
  windowMs: number
): RateLimitResult;
export function checkRateLimit(
  keyOrParams: string | { key: string; maxAttempts: number; windowMs: number },
  maxAttemptsArg?: number,
  windowMsArg?: number
): RateLimitResult {
  const params =
    typeof keyOrParams === 'string'
      ? {
          key: keyOrParams,
          maxAttempts: maxAttemptsArg ?? 20,
          windowMs: windowMsArg ?? 60_000,
        }
      : keyOrParams;

  const store = getStore();
  const now = Date.now();

  // Opportunistic cleanup to keep memory bounded
  if (store.size > 2000) {
    for (const [k, v] of store.entries()) {
      if (v.resetAt <= now) store.delete(k);
    }
  }

  const bucket = store.get(params.key);
  if (!bucket || bucket.resetAt <= now) {
    store.set(params.key, { count: 1, resetAt: now + params.windowMs });
    return { allowed: true };
  }

  if (bucket.count >= params.maxAttempts) {
    const retryAfterSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
    return { allowed: false, retryAfterSeconds };
  }

  bucket.count += 1;
  return { allowed: true };
}
