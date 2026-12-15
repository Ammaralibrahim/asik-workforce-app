import { NextRequest } from 'next/server';
import { connectToDatabase } from '@/lib/db/mongoose';
import { requirePermission } from '@/lib/rbac/engine';
import { getOrCreateSettings } from '@/lib/settings-service';
import { settingsUpdateSchema } from '@/lib/validation/schemas';
import { recordActivityLog } from '@/lib/audit';
import { apiSuccess, handleRouteError } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const resolved = await requirePermission(req, [
      'settings.general.view',
      'workforce.workers.view',
      'workforce.workers.create',
      'workforce.workers.update',
      'machinery.fleet.view',
      'reports.center.view',
    ]);
    if ('errorResponse' in resolved) return resolved.errorResponse;

    await connectToDatabase();
    const settings = await getOrCreateSettings();
    return apiSuccess({ settings });
  } catch (err) {
    return handleRouteError(err, 'GET /api/settings');
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const resolved = await requirePermission(req, 'settings.general.update');
    if ('errorResponse' in resolved) return resolved.errorResponse;
    const { auth } = resolved;

    await connectToDatabase();
    const body = await req.json();
    const parsed = settingsUpdateSchema.parse(body);

    const existing = await getOrCreateSettings();
    const prevSnapshot = existing.toObject();

    if (parsed.companyName !== undefined) existing.companyName = parsed.companyName;
    if (parsed.projectName !== undefined) existing.projectName = parsed.projectName;
    if (parsed.shiftName !== undefined) existing.shiftName = parsed.shiftName;
    if (parsed.timezone !== undefined) existing.timezone = parsed.timezone;
    if (parsed.workerCategories !== undefined)
      existing.workerCategories = parsed.workerCategories;
    if (parsed.machineryCategories !== undefined)
      existing.machineryCategories = parsed.machineryCategories;
    if (parsed.reportHeaderNote !== undefined)
      existing.reportHeaderNote = parsed.reportHeaderNote;
    if (parsed.preparedByDefault !== undefined)
      existing.preparedByDefault = parsed.preparedByDefault;

    await existing.save();

    await recordActivityLog({
      session: auth.session,
      actionType: 'SETTINGS_UPDATED',
      entityType: 'ApplicationSettings',
      entityId: String(existing._id),
      module: 'settings',
      roleName: auth.roleName,
      req,
      previousValues: {
        companyName: prevSnapshot.companyName,
        projectName: prevSnapshot.projectName,
        shiftName: prevSnapshot.shiftName,
        timezone: prevSnapshot.timezone,
        workerCategories: prevSnapshot.workerCategories,
        machineryCategories: prevSnapshot.machineryCategories,
      },
      newValues: {
        companyName: existing.companyName,
        projectName: existing.projectName,
        shiftName: existing.shiftName,
        timezone: existing.timezone,
        workerCategories: existing.workerCategories,
        machineryCategories: existing.machineryCategories,
      },
    });

    return apiSuccess({ settings: existing });
  } catch (err) {
    return handleRouteError(err, 'PATCH /api/settings');
  }
}
