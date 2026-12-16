import { NextRequest } from 'next/server';
import { Types } from 'mongoose';
import { connectToDatabase, withDatabaseRetry } from '@/lib/db/mongoose';
import { SavedFilterModel, type SavedFilterModule } from '@/lib/db/models/SavedFilter';
import { resolveAuthContext } from '@/lib/rbac/engine';
import {
  MODULE_REQUIRED_PERMISSIONS,
  inspectStoredFilterConfig,
  savedFilterCreateSchema,
  savedFilterModuleSchema,
  validateSavedFilterConfig,
} from '@/lib/saved-filters';
import { recordActivityLog } from '@/lib/audit';
import {
  apiError,
  apiSuccess,
  handleRouteError,
  withTimedRoute,
} from '@/lib/api-helpers';
import type { SavedFilterDTO } from '@/types/domain';

export const dynamic = 'force-dynamic';

function hasModuleAccess(permSet: Set<string>, mod: SavedFilterModule): boolean {
  const required = MODULE_REQUIRED_PERMISSIONS[mod];
  return required.some((perm) => permSet.has(perm));
}

function serializeSavedFilter(doc: {
  _id: unknown;
  ownerUserId: unknown;
  name: string;
  module: SavedFilterModule;
  config: unknown;
  isFavorite: boolean;
  createdAt: Date;
  updatedAt: Date;
}): SavedFilterDTO {
  const inspected = inspectStoredFilterConfig(doc.module, doc.config);
  return {
    _id: String(doc._id),
    ownerUserId: String(doc.ownerUserId),
    name: doc.name,
    module: doc.module,
    config: inspected.config,
    isFavorite: Boolean(doc.isFavorite),
    warnings: inspected.warnings.length > 0 ? inspected.warnings : undefined,
    createdAt: new Date(doc.createdAt).toISOString(),
    updatedAt: new Date(doc.updatedAt).toISOString(),
  };
}

export async function GET(req: NextRequest) {
  return withTimedRoute(req, 'GET /api/saved-filters', async () => {
    try {
      const resolved = await resolveAuthContext(req);
      if ('errorResponse' in resolved) return resolved.errorResponse;
      const { auth } = resolved;

      const { searchParams } = new URL(req.url);
      const modParam = searchParams.get('module')?.trim();

      let moduleFilter: SavedFilterModule | undefined;
      if (modParam) {
        const parsedMod = savedFilterModuleSchema.safeParse(modParam);
        if (!parsedMod.success) {
          return apiError('Invalid saved filter module.', 400, 'INVALID_MODULE');
        }
        if (!hasModuleAccess(auth.permissionSet, parsedMod.data)) {
          return apiError(
            `Access denied. Missing permission for ${parsedMod.data} filters.`,
            403,
            'FORBIDDEN'
          );
        }
        moduleFilter = parsedMod.data;
      }

      await connectToDatabase();
      const query: Record<string, unknown> = {
        ownerUserId: new Types.ObjectId(auth.userId),
      };
      if (moduleFilter) {
        query.module = moduleFilter;
      }

      const docs = await withDatabaseRetry(() =>
        SavedFilterModel.find(query)
          .sort({ isFavorite: -1, updatedAt: -1 })
          .limit(100)
          .lean()
      );

      const filters = docs
        .filter((d) => hasModuleAccess(auth.permissionSet, d.module))
        .map(serializeSavedFilter);

      return apiSuccess({ filters });
    } catch (err) {
      return handleRouteError(err, 'GET /api/saved-filters');
    }
  });
}

export async function POST(req: NextRequest) {
  return withTimedRoute(req, 'POST /api/saved-filters', async () => {
    try {
      const resolved = await resolveAuthContext(req);
      if ('errorResponse' in resolved) return resolved.errorResponse;
      const { auth } = resolved;

      const body = await req.json();
      const parsed = savedFilterCreateSchema.parse(body);

      if (!hasModuleAccess(auth.permissionSet, parsed.module)) {
        return apiError(
          `Access denied. Missing view permission for ${parsed.module}.`,
          403,
          'FORBIDDEN'
        );
      }

      const validatedConfig = validateSavedFilterConfig(parsed.module, parsed.config);
      if (!validatedConfig.ok) {
        return apiError(validatedConfig.error, 400, 'INVALID_FILTER_CONFIG');
      }

      await connectToDatabase();
      const ownerId = new Types.ObjectId(auth.userId);
      const nameLower = parsed.name.toLowerCase();

      const existing = await SavedFilterModel.findOne({
        ownerUserId: ownerId,
        module: parsed.module,
        nameLower,
      }).lean();

      if (existing) {
        return apiError(
          `A saved filter named "${parsed.name}" already exists for this view.`,
          409,
          'DUPLICATE_SAVED_FILTER'
        );
      }

      const created = await SavedFilterModel.create({
        ownerUserId: ownerId,
        name: parsed.name,
        nameLower,
        module: parsed.module,
        config: validatedConfig.config,
        isFavorite: parsed.isFavorite,
      });

      await recordActivityLog({
        session: auth.session,
        actionType: 'SAVED_FILTER_CREATED',
        entityType: 'SavedFilter',
        entityId: String(created._id),
        module: parsed.module,
        roleName: auth.roleName,
        req,
        newValues: {
          name: created.name,
          module: created.module,
          isFavorite: created.isFavorite,
        },
      });

      return apiSuccess({ filter: serializeSavedFilter(created) }, 201);
    } catch (err) {
      return handleRouteError(err, 'POST /api/saved-filters');
    }
  });
}
