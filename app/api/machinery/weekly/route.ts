import { NextRequest } from 'next/server';
import { connectToDatabase, withDatabaseRetry } from '@/lib/db/mongoose';
import { MachineryDailyRecordModel, MachineryModel } from '@/lib/db/models/Machinery';
import { requirePermission } from '@/lib/rbac/engine';
import { formatDayLabel, getDamascusToday, getWeekDates, isValidDateString } from '@/lib/timezone';
import { apiError, apiSuccess, handleRouteError, withTimedRoute } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withTimedRoute(req, 'GET /api/machinery/weekly', async () => {
    try {
    const resolved = await requirePermission(req, [
      'machinery.daily.view',
      'machinery.timesheets.view',
      'machinery.timesheets.generate',
    ]);
    if ('errorResponse' in resolved) return resolved.errorResponse;

    await connectToDatabase();
    const { searchParams } = new URL(req.url);
    const anchorDate = searchParams.get('anchorDate') || getDamascusToday();
    if (!isValidDateString(anchorDate)) {
      return apiError('Invalid anchorDate (expected YYYY-MM-DD).', 400);
    }

    const companyFilter = searchParams.get('company')?.trim();
    const machineryIdFilter = searchParams.get('machineryId')?.trim();

    const { weekStartDate, weekEndDate, dates } = getWeekDates(anchorDate);

    const [machines, records] = await withDatabaseRetry(() =>
      Promise.all([
        MachineryModel.find()
          .select('_id machineryCode name owningCompany driverName defaultOperatorName status')
          .sort({ owningCompany: 1, name: 1, machineryCode: 1 })
          .lean(),
        MachineryDailyRecordModel.find({
          operationalDate: { $gte: weekStartDate, $lte: weekEndDate },
        })
          .select(
            '_id machineryId operationalDate sessionNumber dailyStatus entryTime startTime break1Time break2Time exitTime endTime breakMinutes netWorkingMinutes isComplete owningCompanySnapshot machineryNameSnapshot driverNameSnapshot notes'
          )
          .sort({ operationalDate: 1, sessionNumber: 1 })
          .lean(),
      ])
    );

    const machineById = new Map(machines.map((m) => [String(m._id), m]));

    // Group records by machineryId -> operationalDate
    const recMap = new Map<string, Map<string, typeof records>>();
    const seenMachineIds = new Set<string>(machines.map((m) => String(m._id)));

    for (const r of records) {
      const mId = String(r.machineryId);
      seenMachineIds.add(mId);
      let dateMap = recMap.get(mId);
      if (!dateMap) {
        dateMap = new Map();
        recMap.set(mId, dateMap);
      }
      const list = dateMap.get(r.operationalDate) ?? [];
      list.push(r);
      dateMap.set(r.operationalDate, list);
    }

    const companiesSet = new Set<string>();
    const rows = Array.from(seenMachineIds)
      .map((mId) => {
        const m = machineById.get(mId);
        const dateMap = recMap.get(mId) ?? new Map<string, typeof records>();

        // Pick company from active machine or latest snapshot in the week
        let firstSnapshotCompany = '';
        let firstSnapshotName = '';
        let firstSnapshotDriver = '';
        for (const list of dateMap.values()) {
          if (list[0]) {
            firstSnapshotCompany = list[0].owningCompanySnapshot || firstSnapshotCompany;
            firstSnapshotName = list[0].machineryNameSnapshot || firstSnapshotName;
            firstSnapshotDriver = list[0].driverNameSnapshot || firstSnapshotDriver;
          }
        }

        const owningCompany = m?.owningCompany || firstSnapshotCompany || 'ASIK';
        const name = m?.name || firstSnapshotName || 'Unknown';
        const machineryCode = m?.machineryCode || '—';
        const driverName =
          m?.driverName || m?.defaultOperatorName || firstSnapshotDriver || '';

        if (owningCompany) companiesSet.add(owningCompany);

        let totalWorkingMinutes = 0;
        let workingDaysCount = 0;
        let incompleteDaysCount = 0;

        const days = dates.map((d) => {
          const dayRecs = dateMap.get(d) ?? [];
          if (dayRecs.length === 0) {
            return {
              date: d,
              dayLabel: formatDayLabel(d),
              hasRecord: false,
              dailyStatus: 'no_record',
              entryTime: '',
              break1Time: '',
              break2Time: '',
              exitTime: '',
              breakMinutes: 0,
              netWorkingMinutes: null as number | null,
              isComplete: true,
              recordStatus: 'no_record',
              notes: '',
            };
          }

          const first = dayRecs[0];
          const allComplete = dayRecs.every((x) => x.isComplete);
          const hasWorking = dayRecs.some((x) => x.dailyStatus === 'working');
          if (hasWorking) workingDaysCount += 1;
          if (!allComplete) incompleteDaysCount += 1;

          const dayMins = dayRecs.reduce(
            (sum, x) =>
              sum +
              (x.dailyStatus === 'working' && x.isComplete && x.netWorkingMinutes
                ? x.netWorkingMinutes
                : 0),
            0
          );
          if (allComplete) totalWorkingMinutes += dayMins;

          return {
            date: d,
            dayLabel: formatDayLabel(d),
            hasRecord: true,
            dailyStatus: first.dailyStatus,
            entryTime: dayRecs
              .map((x) => x.entryTime || x.startTime || '')
              .filter(Boolean)
              .join(' / '),
            break1Time: dayRecs
              .map((x) => x.break1Time || '')
              .filter(Boolean)
              .join(' / '),
            break2Time: dayRecs
              .map((x) => x.break2Time || '')
              .filter(Boolean)
              .join(' / '),
            exitTime: dayRecs
              .map((x) => x.exitTime || x.endTime || '')
              .filter(Boolean)
              .join(' / '),
            breakMinutes: dayRecs.reduce((s, x) => s + (x.breakMinutes || 0), 0),
            netWorkingMinutes: allComplete ? dayMins : null,
            isComplete: allComplete,
            recordStatus: allComplete ? 'complete' : 'incomplete',
            notes: dayRecs
              .map((x) => x.notes)
              .filter(Boolean)
              .join(' · '),
          };
        });

        return {
          machineryId: mId,
          machineryCode,
          name,
          owningCompany,
          driverName,
          status: m?.status || 'active',
          totalWorkingMinutes,
          workingDaysCount,
          incompleteDaysCount,
          hasIncomplete: incompleteDaysCount > 0,
          days,
        };
      })
      .filter((row) => {
        if (
          companyFilter &&
          companyFilter !== 'all' &&
          row.owningCompany !== companyFilter
        ) {
          return false;
        }
        if (
          machineryIdFilter &&
          machineryIdFilter !== 'all' &&
          row.machineryId !== machineryIdFilter
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const cmp = a.owningCompany.localeCompare(b.owningCompany, 'ar');
        if (cmp !== 0) return cmp;
        return a.name.localeCompare(b.name, 'ar');
      });

    const grandTotalMinutes = rows.reduce((s, r) => s + r.totalWorkingMinutes, 0);
    const totalIncompleteDays = rows.reduce((s, r) => s + r.incompleteDaysCount, 0);

    return apiSuccess({
      anchorDate,
      weekStartDate,
      weekEndDate,
      dates: dates.map((d) => ({ date: d, dayLabel: formatDayLabel(d) })),
      companies: Array.from(companiesSet).sort((a, b) => a.localeCompare(b, 'ar')),
      rows,
      summary: {
        machinesCount: rows.length,
        grandTotalMinutes,
        totalIncompleteDays,
      },
    });
    } catch (err) {
      return handleRouteError(err, 'GET /api/machinery/weekly');
    }
  });
}
