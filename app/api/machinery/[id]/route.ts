import { NextRequest } from 'next/server';
import { connectToDatabase } from '@/lib/db/mongoose';
import { MachineryDailyRecordModel, MachineryModel } from '@/lib/db/models/Machinery';
import { requirePermission } from '@/lib/rbac/engine';
import { machineryUpdateSchema } from '@/lib/validation/schemas';
import { recordActivityLog } from '@/lib/audit';
import { apiError, apiSuccess, handleRouteError } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const resolved = await requirePermission(req, 'machinery.fleet.update');
    if ('errorResponse' in resolved) return resolved.errorResponse;
    const { auth } = resolved;

    await connectToDatabase();
    const { id } = await context.params;
    const body = await req.json();
    const parsed = machineryUpdateSchema.parse(body);

    const machine = await MachineryModel.findById(id);
    if (!machine) return apiError('Machinery record not found.', 404);

    const prev = {
      machineryCode: machine.machineryCode,
      name: machine.name,
      owningCompany: machine.owningCompany,
      driverName: machine.driverName,
      category: machine.category,
      status: machine.status,
      defaultOperatorName: machine.defaultOperatorName,
    };

    if (parsed.machineryCode !== undefined && parsed.machineryCode.trim())
      machine.machineryCode = parsed.machineryCode.trim();
    if (parsed.name !== undefined) machine.name = parsed.name;
    if (parsed.owningCompany !== undefined) machine.owningCompany = parsed.owningCompany;
    if (parsed.driverName !== undefined) {
      machine.driverName = parsed.driverName || '';
      if (parsed.defaultOperatorName === undefined) {
        machine.defaultOperatorName = parsed.driverName || undefined;
      }
    }
    if (parsed.category !== undefined) machine.category = parsed.category || 'General';
    if (parsed.plateNumber !== undefined)
      machine.plateNumber = parsed.plateNumber || undefined;
    if (parsed.defaultOperatorName !== undefined)
      machine.defaultOperatorName = parsed.defaultOperatorName || undefined;
    if (parsed.operatorWorkerId !== undefined)
      machine.operatorWorkerId = parsed.operatorWorkerId
        ? (parsed.operatorWorkerId as unknown as typeof machine.operatorWorkerId)
        : undefined;
    if (parsed.responsibleEngineer !== undefined)
      machine.responsibleEngineer = parsed.responsibleEngineer || undefined;
    if (parsed.status !== undefined) machine.status = parsed.status;
    if (parsed.notes !== undefined) machine.notes = parsed.notes || undefined;

    await machine.save();

    await recordActivityLog({
      session: auth.session,
      actionType: 'MACHINERY_UPDATED',
      entityType: 'Machinery',
      entityId: String(machine._id),
      module: 'machinery',
      roleName: auth.roleName,
      req,
      previousValues: prev,
      newValues: {
        machineryCode: machine.machineryCode,
        name: machine.name,
        owningCompany: machine.owningCompany,
        driverName: machine.driverName,
        category: machine.category,
        status: machine.status,
        defaultOperatorName: machine.defaultOperatorName,
      },
    });

    // Historical MachineryDailyRecord snapshots are intentionally never overwritten
    return apiSuccess({ machine });
  } catch (err) {
    return handleRouteError(err, 'PATCH /api/machinery/[id]');
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const resolved = await requirePermission(req, 'machinery.fleet.delete');
    if ('errorResponse' in resolved) return resolved.errorResponse;
    const { auth } = resolved;

    await connectToDatabase();
    const { id } = await context.params;
    const machine = await MachineryModel.findById(id);
    if (!machine) return apiError('Machinery not found.', 404);

    const historyCount = await MachineryDailyRecordModel.countDocuments({
      machineryId: machine._id,
    });
    if (historyCount > 0) {
      return apiError(
        `Cannot remove "${machine.name}" because it has ${historyCount} historical daily record(s). Change its permanent status to Inactive instead.`,
        409,
        'HAS_HISTORICAL_RECORDS'
      );
    }

    await MachineryModel.deleteOne({ _id: machine._id });

    await recordActivityLog({
      session: auth.session,
      actionType: 'MACHINERY_DELETED',
      entityType: 'Machinery',
      entityId: String(machine._id),
      module: 'machinery',
      roleName: auth.roleName,
      req,
      previousValues: {
        machineryCode: machine.machineryCode,
        name: machine.name,
        owningCompany: machine.owningCompany,
      },
    });

    return apiSuccess({ deleted: true });
  } catch (err) {
    return handleRouteError(err, 'DELETE /api/machinery/[id]');
  }
}
