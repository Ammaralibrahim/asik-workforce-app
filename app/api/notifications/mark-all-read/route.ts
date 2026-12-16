import { NextRequest } from 'next/server';
import { Types } from 'mongoose';
import { z } from 'zod';
import { connectToDatabase } from '@/lib/db/mongoose';
import { ActivityNotificationModel } from '@/lib/db/models/ActivityNotification';
import { resolveAuthContext } from '@/lib/rbac/engine';
import {
  apiSuccess,
  handleRouteError,
  withTimedRoute,
} from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

const markAllSchema = z
  .object({
    category: z.string().trim().optional(),
  })
  .optional();

export async function POST(req: NextRequest) {
  return withTimedRoute(req, 'POST /api/notifications/mark-all-read', async () => {
    try {
      const resolved = await resolveAuthContext(req);
      if ('errorResponse' in resolved) return resolved.errorResponse;
      const { auth } = resolved;

      const raw = await req.json().catch(() => undefined);
      const parsed = markAllSchema.parse(raw);

      await connectToDatabase();
      const filter: Record<string, unknown> = {
        recipientUserId: new Types.ObjectId(auth.userId),
        isDismissed: false,
        isRead: false,
      };
      if (parsed?.category && parsed.category !== 'all') {
        filter.category = parsed.category;
      }

      const result = await ActivityNotificationModel.updateMany(filter, {
        $set: { isRead: true, readAt: new Date() },
      });

      return apiSuccess({
        updatedCount: result.modifiedCount ?? 0,
      });
    } catch (err) {
      return handleRouteError(err, 'POST /api/notifications/mark-all-read');
    }
  });
}
