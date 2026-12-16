import { NextRequest } from 'next/server';
import { connectToDatabase, withDatabaseRetry } from '@/lib/db/mongoose';
import { MachineryDailyRecordModel, MachineryModel } from '@/lib/db/models/Machinery';
import { MachineryTimesheetModel } from '@/lib/db/models/MachineryTimesheet';
import { requirePermission } from '@/lib/rbac/engine';
import { timesheetGenerateSchema } from '@/lib/validation/schemas';
import { formatDayLabel, getWeekDates } from '@/lib/timezone';
import { getOrCreateSettings } from '@/lib/settings-service';
import { recordActivityLog } from '@/lib/audit';
import { apiError, apiSuccess, handleRouteError, withTimedRoute } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withTimedRoute(req, 'GET /api/timesheets', async () => {
    try {
    const resolved = await requirePermission(req, [
      'machinery.timesheets.view',
      'machinery.timesheets.generate',
      'reports.center.view',
      'reports.center.preview',
      'reports.center.generate',
    ]);
    if ('errorResponse' in resolved) return resolved.errorResponse;

    await connectToDatabase();
    const { searchParams } = new URL(req.url);
    const machineryId = searchParams.get('machineryId')?.trim();

    const filter: Record<string, unknown> = {};
    if (machineryId && machineryId !== 'all') filter.machineryId = machineryId;

    const timesheets = await withDatabaseRetry(() =>
      MachineryTimesheetModel.find(filter)
        .sort({ generatedAt: -1 })
        .limit(100)
        .lean()
    );

    return apiSuccess({ timesheets });
    } catch (err) {
      return handleRouteError(err, 'GET /api/timesheets');
    }
  });
}

export async function POST(req: NextRequest) {
  return withTimedRoute(req, 'POST /api/timesheets', async () => {
    try {
    const resolved = await requirePermission(req, 'machinery.timesheets.generate');
    if ('errorResponse' in resolved) return resolved.errorResponse;
    const { auth } = resolved;

    await connectToDatabase();
    const body = await req.json();
    const parsed = timesheetGenerateSchema.parse(body);

    const [machine, settings] = await Promise.all([
      MachineryModel.findById(parsed.machineryId).lean(),
      getOrCreateSettings(),
    ]);
    if (!machine) return apiError('Machinery not found.', 404);

    const { weekStartDate, weekEndDate, dates } = getWeekDates(parsed.anchorDate);

    // Pull daily machinery records for this 7-day operational week
    const dailyRecords = await MachineryDailyRecordModel.find({
      machineryId: machine._id,
      operationalDate: { $gte: weekStartDate, $lte: weekEndDate },
    })
      .sort({ operationalDate: 1, sessionNumber: 1 })
      .lean();

    const byDate = new Map<string, typeof dailyRecords>();
    for (const r of dailyRecords) {
      const list = byDate.get(r.operationalDate) ?? [];
      list.push(r);
      byDate.set(r.operationalDate, list);
    }

    let totalWorkingMinutes = 0;
    let incompleteDaysCount = 0;
    let operatorName = machine.driverName || machine.defaultOperatorName || '';
    let responsibleEngineer = machine.responsibleEngineer || '';
    const owningCompany = machine.owningCompany || 'ASIK';

    const dailyRows = dates.map((d) => {
      const recs = byDate.get(d) ?? [];
      if (recs.length === 0) {
        return {
          date: d,
          dayLabel: formatDayLabel(d),
          dailyStatus: 'no_record',
          entryTime: '',
          break1Time: '',
          break2Time: '',
          exitTime: '',
          startTime: '',
          endTime: '',
          breakMinutes: 0,
          netWorkingMinutes: null,
          isComplete: true,
          workLocation: '',
          notes: 'No daily entry logged',
        };
      }

      const first = recs[0];
      if (!operatorName && (first.driverNameSnapshot || first.operatorName)) {
        operatorName = first.driverNameSnapshot || first.operatorName || '';
      }
      if (!responsibleEngineer && first.responsiblePerson)
        responsibleEngineer = first.responsiblePerson;

      const allComplete = recs.every((r) => r.isComplete);
      if (!allComplete) incompleteDaysCount += 1;

      const dayMinutes = recs.reduce(
        (sum, r) =>
          sum +
          (r.dailyStatus === 'working' && r.isComplete && r.netWorkingMinutes
            ? r.netWorkingMinutes
            : 0),
        0
      );

      if (allComplete) totalWorkingMinutes += dayMinutes;

      const entryStr = recs
        .map((r) => r.entryTime || r.startTime || '—')
        .join(' / ');
      const exitStr = recs
        .map((r) => r.exitTime || r.endTime || '—')
        .join(' / ');
      const b1Str = recs
        .map((r) => r.break1Time || '')
        .filter(Boolean)
        .join(' / ');
      const b2Str = recs
        .map((r) => r.break2Time || '')
        .filter(Boolean)
        .join(' / ');

      return {
        date: d,
        dayLabel: formatDayLabel(d),
        dailyStatus: first.dailyStatus,
        entryTime: entryStr,
        break1Time: b1Str,
        break2Time: b2Str,
        exitTime: exitStr,
        startTime: entryStr,
        endTime: exitStr,
        breakMinutes: recs.reduce((s, r) => s + r.breakMinutes, 0),
        netWorkingMinutes: allComplete ? dayMinutes : null,
        isComplete: allComplete,
        workLocation: recs
          .map((r) => r.workLocation)
          .filter(Boolean)
          .join(' · '),
        notes: recs
          .map((r) => r.notes)
          .filter(Boolean)
          .join(' · '),
      };
    });

    // Versioned code so issued historical reports are never silently overwritten
    const existingVersionsCount = await MachineryTimesheetModel.countDocuments({
      machineryId: machine._id,
      weekStartDate,
    });

    const timesheetCode = `TS-${machine.machineryCode}-${weekStartDate.replace(
      /-/g,
      ''
    )}-V${existingVersionsCount + 1}`;

    const timesheet = await MachineryTimesheetModel.create({
      timesheetCode,
      machineryId: machine._id,
      machineryCode: machine.machineryCode,
      machineryName: machine.name,
      owningCompany,
      operatorName,
      responsibleEngineer,
      weekStartDate,
      weekEndDate,
      status: 'generated',
      totalWorkingMinutes,
      incompleteDaysCount,
      preparedBy: parsed.preparedBy || auth.name || settings.preparedByDefault,
      generatedAt: new Date(),
      dailyRows,
    });

    await recordActivityLog({
      session: auth.session,
      actionType: 'TIMESHEET_GENERATED',
      entityType: 'MachineryTimesheet',
      entityId: String(timesheet._id),
      module: 'machinery',
      roleName: auth.roleName,
      operationalDate: weekStartDate,
      req,
      newValues: {
        timesheetCode: timesheet.timesheetCode,
        machineryCode: machine.machineryCode,
        owningCompany,
        weekStartDate,
        weekEndDate,
        totalWorkingMinutes,
        incompleteDaysCount,
      },
    });

    return apiSuccess({ timesheet }, 201);
    } catch (err) {
      return handleRouteError(err, 'POST /api/timesheets');
    }
  });
}
