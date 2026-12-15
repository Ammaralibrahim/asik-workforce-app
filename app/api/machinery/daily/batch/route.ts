import { NextRequest } from 'next/server';
import { connectToDatabase } from '@/lib/db/mongoose';
import { MachineryDailyRecordModel } from '@/lib/db/models/Machinery';
import { requirePermission } from '@/lib/rbac/engine';
import { machineryDailyBatchSchema } from '@/lib/validation/schemas';
import { calculateMachineryWorkingMinutes } from '@/lib/machinery-calc';
import { recordActivityLog } from '@/lib/audit';
import { apiError, apiSuccess, handleRouteError } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const resolved = await requirePermission(req, 'machinery.daily.update');
    if ('errorResponse' in resolved) return resolved.errorResponse;
    const { auth } = resolved;

    await connectToDatabase();
    const body = await req.json();
    const parsed = machineryDailyBatchSchema.parse(body);

    const ids = parsed.records.map((r) => r.id);
    const existingDocs = await MachineryDailyRecordModel.find({
      _id: { $in: ids },
      operationalDate: parsed.operationalDate,
    });
    const docMap = new Map(existingDocs.map((d) => [String(d._id), d]));

    // Pre-validate every item before applying updates
    const prepared: Array<{
      doc: (typeof existingDocs)[number];
      entryTime: string;
      break1Time: string;
      break2Time: string;
      exitTime: string;
      allowOvernight: boolean;
      dailyStatus: 'working' | 'not_working' | 'maintenance' | 'standby';
      notes?: string;
      calc: ReturnType<typeof calculateMachineryWorkingMinutes>;
    }> = [];

    for (const item of parsed.records) {
      const doc = docMap.get(item.id);
      if (!doc) {
        return apiError(`Machinery record ${item.id} not found for ${parsed.operationalDate}.`, 404);
      }

      if (
        item.expectedVersion !== undefined &&
        doc.version !== item.expectedVersion
      ) {
        return apiError(
          `Sync conflict on ${doc.machineryNameSnapshot || 'machinery record'}: updated on server since loaded.`,
          409,
          'SYNC_CONFLICT'
        );
      }

      const entryTime = (item.entryTime ?? '').trim();
      const break1Time = (item.break1Time ?? '').trim();
      const break2Time = (item.break2Time ?? '').trim();
      const exitTime = (item.exitTime ?? '').trim();
      const allowOvernight = Boolean(item.allowOvernight);

      const calc = calculateMachineryWorkingMinutes({
        dailyStatus: item.dailyStatus,
        entryTime,
        break1Time,
        break2Time,
        exitTime,
        allowOvernight,
      });

      if (!calc.isValid) {
        return apiError(
          `${doc.machineryNameSnapshot || 'Row'}: ${calc.error || 'Invalid time values.'}`,
          400,
          'INVALID_HOURS'
        );
      }

      prepared.push({
        doc,
        entryTime,
        break1Time,
        break2Time,
        exitTime,
        allowOvernight,
        dailyStatus: item.dailyStatus,
        notes: item.notes === null ? undefined : item.notes,
        calc,
      });
    }

    const updatedIds: string[] = [];
    for (const row of prepared) {
      const { doc, calc } = row;
      doc.dailyStatus = row.dailyStatus;
      doc.entryTime = row.entryTime;
      doc.break1Time = row.break1Time;
      doc.break2Time = row.break2Time;
      doc.exitTime = row.exitTime;
      doc.allowOvernight = row.allowOvernight;
      doc.startTime = row.entryTime || undefined;
      doc.endTime = row.exitTime || undefined;
      doc.breakMinutes = calc.breakMinutes;
      doc.netWorkingMinutes = calc.netWorkingMinutes;
      doc.isComplete = calc.isComplete;
      doc.recordStatus = calc.recordStatus;
      doc.validationNote = calc.validationNote;
      if (row.notes !== undefined) {
        doc.notes = row.notes || undefined;
      }
      doc.version += 1;
      await doc.save();
      updatedIds.push(String(doc._id));
    }

    await recordActivityLog({
      session: auth.session,
      actionType: 'MACHINERY_DAILY_BATCH_UPDATED',
      entityType: 'MachineryDailyRecord',
      entityId: parsed.operationalDate,
      module: 'machinery',
      roleName: auth.roleName,
      operationalDate: parsed.operationalDate,
      req,
      newValues: {
        updatedCount: updatedIds.length,
        recordIds: updatedIds,
      },
    });

    return apiSuccess({
      operationalDate: parsed.operationalDate,
      updatedCount: updatedIds.length,
      updatedIds,
    });
  } catch (err) {
    return handleRouteError(err, 'POST /api/machinery/daily/batch');
  }
}
