import { NextRequest, NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/db/mongoose';
import { UserModel } from '@/lib/db/models/User';
import { loginSchema } from '@/lib/validation/schemas';
import { verifyPasswordArgon2id } from '@/lib/auth/password';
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
    const body = await req.json();
    const parsed = loginSchema.parse(body);

    const user = await UserModel.findOne({ email: parsed.email.toLowerCase() });
    if (!user || !user.isActive) {
      return apiError('Invalid email or password.', 401, 'INVALID_CREDENTIALS');
    }

    const valid = verifyPasswordArgon2id(parsed.password, user.passwordHash);
    if (!valid) {
      return apiError('Invalid email or password.', 401, 'INVALID_CREDENTIALS');
    }

    user.lastLoginAt = new Date();
    await user.save();

    const sessionPayload = {
      userId: String(user._id),
      email: user.email,
      name: user.name,
      role: user.role,
    };

    const token = await signSessionToken(sessionPayload);

    await recordActivityLog({
      session: sessionPayload,
      actionType: 'USER_LOGIN',
      entityType: 'User',
      entityId: String(user._id),
    });

    const res = NextResponse.json({
      ok: true,
      data: { user: sessionPayload },
    });
    attachSessionCookie(res, token);
    return res;
  } catch (err) {
    return handleRouteError(err, 'POST /api/auth/login');
  }
}
