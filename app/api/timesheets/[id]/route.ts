import { NextRequest } from 'next/server';
import { connectToDatabase } from '@/lib/db/mongoose';
import { MachineryTimesheetModel } from '@/lib/db/models/MachineryTimesheet';
import { requireAuthenticatedSession } from '@/lib/auth/session';
import { timesheetUpdateSchema } from '@/lib/validation/schemas';
import { recordActivityLog } from '@/lib/audit';
import { apiError, apiSuccess, handleRouteError } from '@/lib/api-helpers';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const auth = await requireAuthenticatedSession(req);
    if ('errorResponse' in auth) return auth.errorResponse;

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
      ts.reviewedBy = parsed.reviewedBy || auth.session.name;
    }
    if (parsed.status === 'approved') {
      if (!ts.reviewedBy) ts.reviewedBy = parsed.reviewedBy || auth.session.name;
      ts.approvedBy = parsed.approvedBy || auth.session.name;
    }

    await ts.save();

    await recordActivityLog({
      session: auth.session,
      actionType: 'TIMESHEET_STATUS_UPDATED',
      entityType: 'MachineryTimesheet',
      entityId: String(ts._id),
      operationalDate: ts.weekStartDate,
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
