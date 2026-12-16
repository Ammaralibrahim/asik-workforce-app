import { NextRequest } from 'next/server';
import { Types } from 'mongoose';
import { connectToDatabase } from '@/lib/db/mongoose';
import { SavedFilterModel } from '@/lib/db/models/SavedFilter';
import { resolveAuthContext } from '@/lib/rbac/engine';
import {
  inspectStoredFilterConfig,
  savedFilterUpdateSchema,
  validateSavedFilterConfig,
} from '@/lib/saved-filters';
import { recordActivityLog } from '@/lib/audit';
import {
  apiError,
  apiSuccess,
  handleRouteError,
  withTimedRoute,
} from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  return withTimedRoute(req, 'PATCH /api/saved-filters/[id]', async () => {
    try {
      const resolved = await resolveAuthContext(req);
      if ('errorResponse' in resolved) return resolved.errorResponse;
      const { auth } = resolved;

      const { id } = await context.params;
      if (!Types.ObjectId.isValid(id)) {
        return apiError('Invalid saved filter ID.', 400, 'INVALID_ID');
      }

      const body = await req.json();
      const parsed = savedFilterUpdateSchema.parse(body);

      await connectToDatabase();
      const doc = await SavedFilterModel.findById(id);
      if (!doc) {
        return apiError('Saved filter not found.', 404, 'NOT_FOUND');
      }

      if (String(doc.ownerUserId) !== auth.userId) {
        return apiError(
          'Access denied. Saved filters belong exclusively to their owner.',
          403,
          'FORBIDDEN'
        );
      }

      if (parsed.name !== undefined) {
        const nextLower = parsed.name.toLowerCase();
        const dup = await SavedFilterModel.findOne({
          _id: { $ne: doc._id },
          ownerUserId: doc.ownerUserId,
          module: doc.module,
          nameLower: nextLower,
        }).lean();
        if (dup) {
          return apiError(
            `Another filter named "${parsed.name}" already exists for this module.`,
            409,
            'DUPLICATE_SAVED_FILTER'
          );
        }
        doc.name = parsed.name;
        doc.nameLower = nextLower;
      }

      if (parsed.config !== undefined) {
        const validated = validateSavedFilterConfig(doc.module, parsed.config);
        if (!validated.ok) {
          return apiError(validated.error, 400, 'INVALID_FILTER_CONFIG');
        }
        doc.config = validated.config;
      }

      if (parsed.isFavorite !== undefined) {
        doc.isFavorite = parsed.isFavorite;
      }

      await doc.save();

      await recordActivityLog({
        session: auth.session,
        actionType: 'SAVED_FILTER_UPDATED',
        entityType: 'SavedFilter',
        entityId: String(doc._id),
        module: doc.module,
        roleName: auth.roleName,
        req,
        newValues: {
          name: doc.name,
          isFavorite: doc.isFavorite,
        },
      });

      const inspected = inspectStoredFilterConfig(doc.module, doc.config);
      return apiSuccess({
        filter: {
          _id: String(doc._id),
          ownerUserId: String(doc.ownerUserId),
          name: doc.name,
          module: doc.module,
          config: inspected.config,
          isFavorite: doc.isFavorite,
          warnings: inspected.warnings.length > 0 ? inspected.warnings : undefined,
          createdAt: doc.createdAt.toISOString(),
          updatedAt: doc.updatedAt.toISOString(),
        },
      });
    } catch (err) {
      return handleRouteError(err, 'PATCH /api/saved-filters/[id]');
    }
  });
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  return withTimedRoute(req, 'DELETE /api/saved-filters/[id]', async () => {
    try {
      const resolved = await resolveAuthContext(req);
      if ('errorResponse' in resolved) return resolved.errorResponse;
      const { auth } = resolved;

      const { id } = await context.params;
      if (!Types.ObjectId.isValid(id)) {
        return apiError('Invalid saved filter ID.', 400, 'INVALID_ID');
      }

      await connectToDatabase();
      const doc = await SavedFilterModel.findById(id);
      if (!doc) {
        return apiError('Saved filter not found.', 404, 'NOT_FOUND');
      }

      if (String(doc.ownerUserId) !== auth.userId) {
        return apiError(
          'Access denied. Saved filters belong exclusively to their owner.',
          403,
          'FORBIDDEN'
        );
      }

      await SavedFilterModel.deleteOne({ _id: doc._id });

      await recordActivityLog({
        session: auth.session,
        actionType: 'SAVED_FILTER_DELETED',
        entityType: 'SavedFilter',
        entityId: String(doc._id),
        module: doc.module,
        roleName: auth.roleName,
        req,
        previousValues: { name: doc.name, module: doc.module },
      });

      return apiSuccess({ deleted: true, id });
    } catch (err) {
      return handleRouteError(err, 'DELETE /api/saved-filters/[id]');
    }
  });
}
