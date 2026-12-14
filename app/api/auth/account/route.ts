import { NextRequest } from 'next/server';
import { z } from 'zod';
import { connectToDatabase } from '@/lib/db/mongoose';
import { UserModel } from '@/lib/db/models/User';
import { requireAuthenticatedSession } from '@/lib/auth/session';
import { hashPasswordArgon2id, verifyPasswordArgon2id } from '@/lib/auth/password';
import { recordActivityLog } from '@/lib/audit';
import { apiError, apiSuccess, handleRouteError } from '@/lib/api-helpers';

const changePasswordSchema = z.object({
  action: z.literal('change_password'),
  currentPassword: z.string().min(1),
  newPassword: z.string().min(10, 'New password must be at least 10 characters').max(128),
});

const createUserSchema = z.object({
  action: z.literal('create_user'),
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(120),
  password: z.string().min(10).max(128),
  role: z.enum(['admin', 'operator']).default('operator'),
});

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuthenticatedSession(req);
    if ('errorResponse' in auth) return auth.errorResponse;

    await connectToDatabase();
    const users =
      auth.session.role === 'admin'
        ? await UserModel.find()
            .select('_id name email role isActive lastLoginAt createdAt')
            .sort({ createdAt: 1 })
            .lean()
        : await UserModel.find({ _id: auth.session.userId })
            .select('_id name email role isActive lastLoginAt createdAt')
            .lean();

    return apiSuccess({ users });
  } catch (err) {
    return handleRouteError(err, 'GET /api/auth/account');
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuthenticatedSession(req);
    if ('errorResponse' in auth) return auth.errorResponse;

    await connectToDatabase();
    const body = await req.json();

    if (body?.action === 'change_password') {
      const parsed = changePasswordSchema.parse(body);
      const user = await UserModel.findById(auth.session.userId);
      if (!user) return apiError('Account not found.', 404);

      if (!verifyPasswordArgon2id(parsed.currentPassword, user.passwordHash)) {
        return apiError('Current password is incorrect.', 400, 'INVALID_PASSWORD');
      }

      user.passwordHash = hashPasswordArgon2id(parsed.newPassword);
      await user.save();

      await recordActivityLog({
        session: auth.session,
        actionType: 'PASSWORD_CHANGED',
        entityType: 'User',
        entityId: String(user._id),
      });

      return apiSuccess({ updated: true });
    }

    if (body?.action === 'create_user') {
      if (auth.session.role !== 'admin') {
        return apiError('Only administrators can create operator accounts.', 403);
      }
      const parsed = createUserSchema.parse(body);
      const created = await UserModel.create({
        name: parsed.name,
        email: parsed.email.toLowerCase(),
        role: parsed.role,
        passwordHash: hashPasswordArgon2id(parsed.password),
        isActive: true,
      });

      await recordActivityLog({
        session: auth.session,
        actionType: 'USER_CREATED',
        entityType: 'User',
        entityId: String(created._id),
        newValues: { name: created.name, email: created.email, role: created.role },
      });

      return apiSuccess(
        {
          user: {
            _id: String(created._id),
            name: created.name,
            email: created.email,
            role: created.role,
            isActive: created.isActive,
          },
        },
        201
      );
    }

    return apiError('Unsupported account operation.', 400);
  } catch (err) {
    return handleRouteError(err, 'POST /api/auth/account');
  }
}
