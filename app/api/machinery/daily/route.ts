import { NextRequest } from 'next/server';
import { connectToDatabase, withDatabaseRetry } from '@/lib/db/mongoose';
import { MachineryDailyRecordModel, MachineryModel } from '@/lib/db/models/Machinery';
import { requirePermission } from '@/lib/rbac/engine';
import { machineryDailyCreateSchema } from '@/lib/validation/schemas';
import { calculateMachineryWorkingMinutes } from '@/lib/machinery-calc';
import { getDamascusToday, isValidDateString } from '@/lib/timezone';
import { recordActivityLog } from '@/lib/audit';
import { apiError, apiSuccess, handleRouteError, withTimedRoute } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withTimedRoute(req, 'GET /api/machinery/daily', async () => {
    try {
    const resolved = await requirePermission(req, [
      'machinery.daily.view',
      'machinery.daily.create',
      'machinery.daily.update',
      'machinery.timesheets.generate',
    ]);
    if ('errorResponse' in resolved) return resolved.errorResponse;

    await connectToDatabase();
    const { searchParams } = new URL(req.url);
    const date = searchParams.get('date') || getDamascusToday();
    if (!isValidDateString(date)) {
      return apiError('Invalid operational date (expected YYYY-MM-DD).', 400);
    }

    const statusFilter = searchParams.get('status')?.trim();
    const categoryFilter = searchParams.get('category')?.trim();
    const companyFilter = searchParams.get('company')?.trim();
    const search = searchParams.get('search')?.trim().toLowerCase();

    const records = await withDatabaseRetry(() =>
      MachineryDailyRecordModel.find({ operationalDate: date })
        .populate(
          'machineryId',
          'machineryCode name owningCompany driverName category plateNumber defaultOperatorName responsibleEngineer status'
        )
        .sort({ owningCompanySnapshot: 1, createdAt: 1 })
        .lean()
    );

    const mapped = records.map((r) => {
      const m = r.machineryId as unknown as {
        _id: unknown;
        machineryCode: string;
        name: string;
        owningCompany?: string;
        driverName?: string;
        category: string;
        plateNumber?: string;
        defaultOperatorName?: string;
        responsibleEngineer?: string;
        status: string;
      } | null;

      const entryTime = r.entryTime || r.startTime || '';
      const exitTime = r.exitTime || r.endTime || '';
      const break1Time = r.break1Time || '';
      const break2Time = r.break2Time || '';
      const owningCompanySnapshot =
        r.owningCompanySnapshot || m?.owningCompany || 'ASIK';
      const machineryNameSnapshot =
        r.machineryNameSnapshot || m?.name || 'Unknown';
      const driverNameSnapshot =
        r.driverNameSnapshot ||
        r.operatorName ||
        m?.driverName ||
        m?.defaultOperatorName ||
        '';
      const recordStatus =
        r.recordStatus ||
        (r.dailyStatus !== 'working'
          ? 'non_working'
          : r.isComplete
            ? 'complete'
            : 'incomplete');

      return {
        _id: String(r._id),
        operationalDate: r.operationalDate,
        machineryId: m ? String(m._id) : String(r.machineryId),
        machinery: m
          ? {
              _id: String(m._id),
              machineryCode: m.machineryCode,
              name: m.name,
              owningCompany: m.owningCompany || 'ASIK',
              driverName: m.driverName || m.defaultOperatorName || '',
              category: m.category,
              plateNumber: m.plateNumber,
              status: m.status,
            }
          : null,
        machineryNameSnapshot,
        owningCompanySnapshot,
        driverNameSnapshot,
        sessionNumber: r.sessionNumber,
        dailyStatus: r.dailyStatus,
        entryTime,
        break1Time,
        break2Time,
        exitTime,
        allowOvernight: Boolean(r.allowOvernight),
        startTime: entryTime,
        endTime: exitTime,
        breakMinutes: r.breakMinutes,
        netWorkingMinutes: r.netWorkingMinutes,
        isComplete: r.isComplete,
        recordStatus,
        validationNote: r.validationNote || '',
        operatorName: r.operatorName || driverNameSnapshot,
        workLocation: r.workLocation || '',
        responsiblePerson: r.responsiblePerson || '',
        notes: r.notes || '',
        version: r.version,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      };
    });

    const companiesSet = new Set<string>();
    for (const row of mapped) {
      if (row.owningCompanySnapshot) companiesSet.add(row.owningCompanySnapshot);
    }

    const enriched = mapped.filter((row) => {
      if (statusFilter && statusFilter !== 'all' && row.dailyStatus !== statusFilter) {
        return false;
      }
      if (
        categoryFilter &&
        categoryFilter !== 'all' &&
        row.machinery?.category !== categoryFilter
      ) {
        return false;
      }
      if (
        companyFilter &&
        companyFilter !== 'all' &&
        row.owningCompanySnapshot !== companyFilter
      ) {
        return false;
      }
      if (search) {
        const code = row.machinery?.machineryCode?.toLowerCase() || '';
        const name = row.machineryNameSnapshot.toLowerCase();
        const comp = row.owningCompanySnapshot.toLowerCase();
        const drv = row.driverNameSnapshot.toLowerCase();
        const notes = row.notes.toLowerCase();
        if (
          !code.includes(search) &&
          !name.includes(search) &&
          !comp.includes(search) &&
          !drv.includes(search) &&
          !notes.includes(search)
        ) {
          return false;
        }
      }
      return true;
    });

    const totalWorkingMinutes = records.reduce(
      (sum, r) =>
        sum +
        (r.dailyStatus === 'working' && r.isComplete && r.netWorkingMinutes
          ? r.netWorkingMinutes
          : 0),
      0
    );

    return apiSuccess({
      operationalDate: date,
      records: enriched,
      companies: Array.from(companiesSet).sort((a, b) => a.localeCompare(b, 'ar')),
      summary: {
        totalLogged: records.length,
        workingCount: records.filter((r) => r.dailyStatus === 'working').length,
        notWorkingCount: records.filter((r) => r.dailyStatus === 'not_working').length,
        maintenanceCount: records.filter((r) => r.dailyStatus === 'maintenance').length,
        standbyCount: records.filter((r) => r.dailyStatus === 'standby').length,
        incompleteCount: records.filter((r) => r.dailyStatus === 'working' && !r.isComplete)
          .length,
        totalWorkingMinutes,
      },
    });
    } catch (err) {
      return handleRouteError(err, 'GET /api/machinery/daily');
    }
  });
}

export async function POST(req: NextRequest) {
  return withTimedRoute(req, 'POST /api/machinery/daily', async () => {
    try {
    const resolved = await requirePermission(req, 'machinery.daily.create');
    if ('errorResponse' in resolved) return resolved.errorResponse;
    const { auth } = resolved;

    await connectToDatabase();
    const body = await req.json();
    const parsed = machineryDailyCreateSchema.parse(body);

    const machine = await MachineryModel.findById(parsed.machineryId).lean();
    if (!machine) return apiError('Referenced machinery does not exist.', 404);

    const entryTime = (parsed.entryTime ?? parsed.startTime ?? '').trim();
    const exitTime = (parsed.exitTime ?? parsed.endTime ?? '').trim();
    const break1Time = (parsed.break1Time ?? '').trim();
    const break2Time = (parsed.break2Time ?? '').trim();

    const calc = calculateMachineryWorkingMinutes({
      dailyStatus: parsed.dailyStatus,
      entryTime,
      break1Time,
      break2Time,
      exitTime,
      breakMinutes: parsed.breakMinutes,
      allowOvernight: parsed.allowOvernight,
    });

    if (!calc.isValid) {
      return apiError(calc.error || 'Invalid working hours input.', 400, 'INVALID_HOURS');
    }

    const existing = await MachineryDailyRecordModel.findOne({
      operationalDate: parsed.operationalDate,
      machineryId: machine._id,
      sessionNumber: parsed.sessionNumber,
    }).lean();

    if (existing) {
      return apiError(
        `Session ${parsed.sessionNumber} for ${machine.name} (${machine.machineryCode}) already exists on ${parsed.operationalDate}. Edit the existing entry or increment session number if logging a second work session.`,
        409,
        'DUPLICATE_MACHINERY_ENTRY'
      );
    }

    const driverSnapshot =
      parsed.operatorName?.trim() ||
      machine.driverName?.trim() ||
      machine.defaultOperatorName?.trim() ||
      '';

    const record = await MachineryDailyRecordModel.create({
      operationalDate: parsed.operationalDate,
      machineryId: machine._id,
      machineryNameSnapshot: machine.name,
      owningCompanySnapshot: machine.owningCompany || 'ASIK',
      driverNameSnapshot: driverSnapshot,
      sessionNumber: parsed.sessionNumber,
      dailyStatus: parsed.dailyStatus,
      entryTime,
      break1Time,
      break2Time,
      exitTime,
      allowOvernight: Boolean(parsed.allowOvernight),
      startTime: entryTime || undefined,
      endTime: exitTime || undefined,
      breakMinutes: calc.breakMinutes,
      netWorkingMinutes: calc.netWorkingMinutes,
      isComplete: calc.isComplete,
      recordStatus: calc.recordStatus,
      validationNote: calc.validationNote,
      operatorName: driverSnapshot || undefined,
      workLocation: parsed.workLocation || undefined,
      responsiblePerson:
        parsed.responsiblePerson || machine.responsibleEngineer || undefined,
      notes: parsed.notes || undefined,
      version: 1,
    });

    await recordActivityLog({
      session: auth.session,
      actionType: 'MACHINERY_DAILY_CREATED',
      entityType: 'MachineryDailyRecord',
      entityId: String(record._id),
      module: 'machinery',
      roleName: auth.roleName,
      operationalDate: parsed.operationalDate,
      req,
      newValues: {
        machineryCode: machine.machineryCode,
        machineryName: machine.name,
        owningCompany: record.owningCompanySnapshot,
        dailyStatus: record.dailyStatus,
        entryTime,
        break1Time,
        break2Time,
        exitTime,
        netWorkingMinutes: record.netWorkingMinutes,
        isComplete: record.isComplete,
      },
    });

    return apiSuccess({ record }, 201);
    } catch (err) {
      return handleRouteError(err, 'POST /api/machinery/daily');
    }
  });
}
