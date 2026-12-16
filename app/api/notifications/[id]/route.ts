import { NextRequest } from 'next/server';
import { Types } from 'mongoose';
import { z } from 'zod';
import { connectToDatabase } from '@/lib/db/mongoose';
import { ActivityNotificationModel } from '@/lib/db/models/ActivityNotification';
import { resolveAuthContext } from '@/lib/rbac/engine';
import {
  apiError,
  apiSuccess,
  handleRouteError,
  withTimedRoute,
} from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

const updateNotificationSchema = z
  .object({
    isRead: z.boolean().optional(),
    isDismissed: z.boolean().optional(),
  })
  .strict();

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  return withTimedRoute(req, 'PATCH /api/notifications/[id]', async () => {
    try {
      const resolved = await resolveAuthContext(req);
      if ('errorResponse' in resolved) return resolved.errorResponse;
      const { auth } = resolved;

      const { id } = await context.params;
      if (!Types.ObjectId.isValid(id)) {
        return apiError('Invalid notification ID.', 400, 'INVALID_ID');
      }

      const body = await req.json();
      const parsed = updateNotificationSchema.parse(body);

      await connectToDatabase();
      const doc = await ActivityNotificationModel.findById(id);
      if (!doc) {
        return apiError('Notification not found.', 404, 'NOT_FOUND');
      }

      if (String(doc.recipientUserId) !== auth.userId) {
        return apiError(
          'Access denied. Notification belongs to another account.',
          403,
          'FORBIDDEN'
        );
      }

      if (parsed.isRead !== undefined) {
        doc.isRead = parsed.isRead;
        doc.readAt = parsed.isRead ? new Date() : null;
      }
      if (parsed.isDismissed !== undefined) {
        doc.isDismissed = parsed.isDismissed;
        if (parsed.isDismissed && !doc.isRead) {
          doc.isRead = true;
          doc.readAt = new Date();
        }
      }

      await doc.save();

      return apiSuccess({
        notification: {
          _id: String(doc._id),
          isRead: doc.isRead,
          readAt: doc.readAt ? doc.readAt.toISOString() : null,
          isDismissed: doc.isDismissed,
        },
      });
    } catch (err) {
      return handleRouteError(err, 'PATCH /api/notifications/[id]');
    }
  });
}
