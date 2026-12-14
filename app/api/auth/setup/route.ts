import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { connectToDatabase } from '@/lib/db/mongoose';
import { UserModel } from '@/lib/db/models/User';
import { setupAdminSchema } from '@/lib/validation/schemas';
import { hashPasswordArgon2id } from '@/lib/auth/password';
import {
  attachSessionCookie,
  signSessionToken,
  verifyMutationOrigin,
} from '@/lib/auth/session';
import { recordActivityLog } from '@/lib/audit';
import { apiError, handleRouteError } from '@/lib/api-helpers';

export async function POST(req: NextRequest) {
  try {
    if (!verifyMutationOrigin(req)) {
      return apiError('Cross-origin request rejected.', 403);
    }

    await connectToDatabase();

    // Lock first-run bootstrap once any user exists in the database
    const existingCount = await UserModel.countDocuments();
    if (existingCount > 0) {
      return apiError(
        'Initial administrator setup is already completed. Please sign in.',
        409,
        'SETUP_LOCKED'
      );
    }

    const body = await req.json();
    const parsed = setupAdminSchema.parse(body);

    const envPasscode = process.env.ADMIN_BOOTSTRAP_PASSCODE?.trim();
    if (envPasscode) {
      const provided = parsed.bootstrapPasscode?.trim() || '';
      const a = Buffer.from(provided);
      const b = Buffer.from(envPasscode);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return apiError(
          'Invalid administrator bootstrap passcode.',
          403,
          'INVALID_PASSCODE'
        );
      }
    }

    const passwordHash = hashPasswordArgon2id(parsed.password);
    const created = await UserModel.create({
      name: parsed.name,
      email: parsed.email.toLowerCase(),
      role: 'admin',
      passwordHash,
      isActive: true,
      lastLoginAt: new Date(),
    });

    const sessionPayload = {
      userId: String(created._id),
      email: created.email,
      name: created.name,
      role: created.role,
    };

    const token = await signSessionToken(sessionPayload);

    await recordActivityLog({
      session: sessionPayload,
      actionType: 'ADMIN_BOOTSTRAP_SETUP',
      entityType: 'User',
      entityId: String(created._id),
      newValues: {
        email: created.email,
        name: created.name,
        role: created.role,
      },
    });

    const res = NextResponse.json({
      ok: true,
      data: { user: sessionPayload },
    });
    attachSessionCookie(res, token);
    return res;
  } catch (err) {
    return handleRouteError(err, 'POST /api/auth/setup');
  }
}
