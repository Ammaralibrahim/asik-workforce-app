import { NextRequest } from 'next/server';
import { connectToDatabase } from '@/lib/db/mongoose';
import { MachineryDailyRecordModel } from '@/lib/db/models/Machinery';
import { requirePermission } from '@/lib/rbac/engine';
import { machineryDailyUpdateSchema } from '@/lib/validation/schemas';
import { calculateMachineryWorkingMinutes } from '@/lib/machinery-calc';
import { recordActivityLog } from '@/lib/audit';
import { apiError, apiSuccess, handleRouteError } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const resolved = await requirePermission(req, 'machinery.daily.update');
    if ('errorResponse' in resolved) return resolved.errorResponse;
    const { auth } = resolved;

    await connectToDatabase();
    const { id } = await context.params;
    const body = await req.json();
    const parsed = machineryDailyUpdateSchema.parse(body);

    const record = await MachineryDailyRecordModel.findById(id);
    if (!record) return apiError('Daily machinery record not found.', 404);

    if (
      parsed.expectedVersion !== undefined &&
      record.version !== parsed.expectedVersion
    ) {
      return apiError(
        'Sync conflict: this machinery record was updated on the server since your draft was created.',
        409,
        'SYNC_CONFLICT'
      );
    }

    const prevSnapshot = {
      dailyStatus: record.dailyStatus,
      entryTime: record.entryTime || record.startTime,
      break1Time: record.break1Time,
      break2Time: record.break2Time,
      exitTime: record.exitTime || record.endTime,
      breakMinutes: record.breakMinutes,
      netWorkingMinutes: record.netWorkingMinutes,
    };

    const nextStatus = parsed.dailyStatus ?? record.dailyStatus;
    const nextEntry =
      parsed.entryTime !== undefined
        ? (parsed.entryTime ?? '').trim()
        : parsed.startTime !== undefined
          ? (parsed.startTime ?? '').trim()
          : record.entryTime || record.startTime || '';
    const nextExit =
      parsed.exitTime !== undefined
        ? (parsed.exitTime ?? '').trim()
        : parsed.endTime !== undefined
          ? (parsed.endTime ?? '').trim()
          : record.exitTime || record.endTime || '';
    const nextBreak1 =
      parsed.break1Time !== undefined
        ? (parsed.break1Time ?? '').trim()
        : record.break1Time || '';
    const nextBreak2 =
      parsed.break2Time !== undefined
        ? (parsed.break2Time ?? '').trim()
        : record.break2Time || '';
    const nextAllowOvernight =
      parsed.allowOvernight !== undefined
        ? parsed.allowOvernight
        : Boolean(record.allowOvernight);

    const nextBreakMins = parsed.breakMinutes ?? record.breakMinutes;

    const calc = calculateMachineryWorkingMinutes({
      dailyStatus: nextStatus,
      entryTime: nextEntry,
      break1Time: nextBreak1,
      break2Time: nextBreak2,
      exitTime: nextExit,
      breakMinutes: nextBreakMins,
      allowOvernight: nextAllowOvernight,
    });

    if (!calc.isValid) {
      return apiError(calc.error || 'Invalid working hours input.', 400, 'INVALID_HOURS');
    }

    record.dailyStatus = nextStatus;
    record.entryTime = nextEntry;
    record.break1Time = nextBreak1;
    record.break2Time = nextBreak2;
    record.exitTime = nextExit;
    record.allowOvernight = nextAllowOvernight;
    record.startTime = nextEntry || undefined;
    record.endTime = nextExit || undefined;
    record.breakMinutes = calc.breakMinutes;
    record.netWorkingMinutes = calc.netWorkingMinutes;
    record.isComplete = calc.isComplete;
    record.recordStatus = calc.recordStatus;
    record.validationNote = calc.validationNote;
    if (parsed.operatorName !== undefined) {
      record.operatorName = parsed.operatorName || undefined;
      if (parsed.operatorName) record.driverNameSnapshot = parsed.operatorName;
    }
    if (parsed.workLocation !== undefined)
      record.workLocation = parsed.workLocation || undefined;
    if (parsed.responsiblePerson !== undefined)
      record.responsiblePerson = parsed.responsiblePerson || undefined;
    if (parsed.notes !== undefined) record.notes = parsed.notes || undefined;
    record.version += 1;

    await record.save();

    await recordActivityLog({
      session: auth.session,
      actionType: 'MACHINERY_DAILY_UPDATED',
      entityType: 'MachineryDailyRecord',
      entityId: String(record._id),
      module: 'machinery',
      roleName: auth.roleName,
      operationalDate: record.operationalDate,
      req,
      previousValues: prevSnapshot,
      newValues: {
        dailyStatus: record.dailyStatus,
        entryTime: record.entryTime,
        break1Time: record.break1Time,
        break2Time: record.break2Time,
        exitTime: record.exitTime,
        breakMinutes: record.breakMinutes,
        netWorkingMinutes: record.netWorkingMinutes,
        recordStatus: record.recordStatus,
      },
    });

    return apiSuccess({ record });
  } catch (err) {
    return handleRouteError(err, 'PATCH /api/machinery/daily/[id]');
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const resolved = await requirePermission(req, 'machinery.daily.delete');
    if ('errorResponse' in resolved) return resolved.errorResponse;
    const { auth } = resolved;

    await connectToDatabase();
    const { id } = await context.params;
    const record = await MachineryDailyRecordModel.findById(id);
    if (!record) return apiError('Daily machinery record not found.', 404);

    await MachineryDailyRecordModel.deleteOne({ _id: record._id });

    await recordActivityLog({
      session: auth.session,
      actionType: 'MACHINERY_DAILY_DELETED',
      entityType: 'MachineryDailyRecord',
      entityId: String(record._id),
      module: 'machinery',
      roleName: auth.roleName,
      operationalDate: record.operationalDate,
      req,
      previousValues: {
        machineryId: String(record.machineryId),
        machineryName: record.machineryNameSnapshot,
        dailyStatus: record.dailyStatus,
        netWorkingMinutes: record.netWorkingMinutes,
      },
    });

    return apiSuccess({ deleted: true });
  } catch (err) {
    return handleRouteError(err, 'DELETE /api/machinery/daily/[id]');
  }
}
