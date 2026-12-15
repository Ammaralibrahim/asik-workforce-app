import { NextRequest } from 'next/server';
import { connectToDatabase } from '@/lib/db/mongoose';
import { MachineryTimesheetModel } from '@/lib/db/models/MachineryTimesheet';
import { requirePermission } from '@/lib/rbac/engine';
import { timesheetUpdateSchema } from '@/lib/validation/schemas';
import { recordActivityLog } from '@/lib/audit';
import { apiError, apiSuccess, handleRouteError } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const resolved = await requirePermission(req, 'machinery.timesheets.review');
    if ('errorResponse' in resolved) return resolved.errorResponse;
    const { auth } = resolved;

    await connectToDatabase();
    const { id } = await context.params;
    const body = await req.json();
    const parsed = timesheetUpdateSchema.parse(body);

    const ts = await MachineryTimesheetModel.findById(id);
    if (!ts) return apiError('Timesheet not found.', 404);

    if (ts.status === 'approved') {
      return apiError(
        'Approved timesheets are locked to preserve historical audit integrity.',
        409,
        'TIMESHEET_LOCKED'
      );
    }

    const prevStatus = ts.status;
    ts.status = parsed.status;
    if (parsed.status === 'reviewed') {
      ts.reviewedBy = parsed.reviewedBy || auth.name;
    }
    if (parsed.status === 'approved') {
      if (!ts.reviewedBy) ts.reviewedBy = parsed.reviewedBy || auth.name;
      ts.approvedBy = parsed.approvedBy || auth.name;
    }

    await ts.save();

    await recordActivityLog({
      session: auth.session,
      actionType: 'TIMESHEET_STATUS_UPDATED',
      entityType: 'MachineryTimesheet',
      entityId: String(ts._id),
      module: 'machinery',
      roleName: auth.roleName,
      operationalDate: ts.weekStartDate,
      req,
      previousValues: { status: prevStatus },
      newValues: {
        status: ts.status,
        reviewedBy: ts.reviewedBy,
        approvedBy: ts.approvedBy,
      },
    });

    return apiSuccess({ timesheet: ts });
  } catch (err) {
    return handleRouteError(err, 'PATCH /api/timesheets/[id]');
  }
}
