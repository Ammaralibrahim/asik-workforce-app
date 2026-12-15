import { NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { DatabaseConfigurationError } from '@/lib/db/mongoose';

export const NO_CACHE_API_HEADERS: Record<string, string> = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, private',
  Pragma: 'no-cache',
  Vary: 'Cookie',
};

export function apiSuccess<T>(data: T, status = 200): NextResponse {
  return NextResponse.json(
    { ok: true, data },
    { status, headers: NO_CACHE_API_HEADERS }
  );
}

export function apiError(message: string, status = 400, code?: string): NextResponse {
  return NextResponse.json(
    { ok: false, error: message, code },
    { status, headers: NO_CACHE_API_HEADERS }
  );
}

export function handleRouteError(err: unknown, contextLabel: string): NextResponse {
  if (err instanceof DatabaseConfigurationError) {
    return apiError(err.message, 503, 'MISSING_MONGODB_URI');
  }

  if (err instanceof ZodError) {
    const first = err.issues[0];
    const path = first?.path?.join('.') || 'input';
    return apiError(
      `Validation failed (${path}): ${first?.message || 'Invalid data'}`,
      400,
      'VALIDATION_ERROR'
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
      'DUPLICATE_KEY'
    );
  }

  // Mongoose CastError (invalid ObjectId)
  if (
    typeof err === 'object' &&
    err !== null &&
    'name' in err &&
    (err as { name: string }).name === 'CastError'
  ) {
    return apiError('Invalid record identifier format.', 400, 'INVALID_ID');
  }

  console.error(`[ASIK API Error: ${contextLabel}]`, err);
  return apiError(
    'An unexpected server error occurred while processing your request.',
    500,
    'INTERNAL_ERROR'
  );
}
