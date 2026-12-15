import { NextRequest } from 'next/server';
import { Types } from 'mongoose';
import { connectToDatabase } from '@/lib/db/mongoose';
import { MachineryDailyRecordModel, MachineryModel } from '@/lib/db/models/Machinery';
import { requirePermission } from '@/lib/rbac/engine';
import { computeMachineryHistoryView } from '@/lib/reports/machinery-history-service';
import { apiError, apiSuccess, handleRouteError } from '@/lib/api-helpers';
import type { MachineryDTO, MachineryDailyRecordDTO } from '@/types/domain';

export const dynamic = 'force-dynamic';

function serializeMachine(doc: Record<string, unknown>): MachineryDTO {
  return {
    _id: String(doc._id),
    machineryCode: String(doc.machineryCode || ''),
    name: String(doc.name || ''),
    owningCompany: String(doc.owningCompany || 'ASIK'),
    driverName: doc.driverName ? String(doc.driverName) : '',
    category: doc.category ? String(doc.category) : 'General',
    plateNumber: doc.plateNumber ? String(doc.plateNumber) : undefined,
    defaultOperatorName: doc.defaultOperatorName
      ? String(doc.defaultOperatorName)
      : undefined,
    operatorWorkerId: doc.operatorWorkerId
      ? String(doc.operatorWorkerId)
      : undefined,
    responsibleEngineer: doc.responsibleEngineer
      ? String(doc.responsibleEngineer)
      : undefined,
    status: (doc.status as MachineryDTO['status']) || 'active',
    notes: doc.notes ? String(doc.notes) : undefined,
    createdAt: doc.createdAt ? new Date(doc.createdAt as string).toISOString() : '',
    updatedAt: doc.updatedAt ? new Date(doc.updatedAt as string).toISOString() : '',
  };
}

function serializeDailyRecord(doc: Record<string, unknown>): MachineryDailyRecordDTO {
  return {
    _id: String(doc._id),
    operationalDate: String(doc.operationalDate || ''),
    machineryId: String(doc.machineryId),
    machineryNameSnapshot: String(doc.machineryNameSnapshot || ''),
    owningCompanySnapshot: String(doc.owningCompanySnapshot || ''),
    driverNameSnapshot: String(doc.driverNameSnapshot || ''),
    sessionNumber: Number(doc.sessionNumber || 1),
    dailyStatus: (doc.dailyStatus as MachineryDailyRecordDTO['dailyStatus']) || 'working',
    entryTime: doc.entryTime ? String(doc.entryTime) : '',
    break1Time: doc.break1Time ? String(doc.break1Time) : '',
    break2Time: doc.break2Time ? String(doc.break2Time) : '',
    exitTime: doc.exitTime ? String(doc.exitTime) : '',
    allowOvernight: Boolean(doc.allowOvernight),
    startTime: doc.startTime ? String(doc.startTime) : undefined,
    endTime: doc.endTime ? String(doc.endTime) : undefined,
    breakMinutes: Number(doc.breakMinutes || 0),
    netWorkingMinutes:
      doc.netWorkingMinutes === null || doc.netWorkingMinutes === undefined
        ? null
        : Number(doc.netWorkingMinutes),
    isComplete: Boolean(doc.isComplete),
    recordStatus:
      (doc.recordStatus as MachineryDailyRecordDTO['recordStatus']) || 'incomplete',
    validationNote: doc.validationNote ? String(doc.validationNote) : undefined,
    operatorName: doc.operatorName ? String(doc.operatorName) : undefined,
    workLocation: doc.workLocation ? String(doc.workLocation) : undefined,
    responsiblePerson: doc.responsiblePerson
      ? String(doc.responsiblePerson)
      : undefined,
    notes: doc.notes ? String(doc.notes) : undefined,
    version: Number(doc.version || 1),
    createdAt: doc.createdAt ? new Date(doc.createdAt as string).toISOString() : '',
    updatedAt: doc.updatedAt ? new Date(doc.updatedAt as string).toISOString() : '',
  };
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const resolved = await requirePermission(req, 'machinery.history.view');
    if ('errorResponse' in resolved) return resolved.errorResponse;

    const { id } = await context.params;
    if (!Types.ObjectId.isValid(id)) {
      return apiError('Invalid machinery identifier.', 400, 'INVALID_ID');
    }

    await connectToDatabase();
    const machineDoc = await MachineryModel.findById(id).lean();
    if (!machineDoc) return apiError('Machinery not found.', 404, 'NOT_FOUND');

    const { searchParams } = new URL(req.url);
    const period = searchParams.get('period');
    const startDate = searchParams.get('startDate');
    const endDate = searchParams.get('endDate');
    const yearFilter = searchParams.get('year');
    const monthFilter = searchParams.get('month');
    const statusFilter = searchParams.get('status');
    const search = searchParams.get('search');
    const sort = searchParams.get('sort') === 'asc' ? 'asc' : 'desc';
    const analyticsYear = searchParams.get('analyticsYear');
    const calendarMonth = searchParams.get('calendarMonth');
    const page = Number(searchParams.get('page') || 1);
    const limit = Number(searchParams.get('limit') || 25);

    const recordDocs = await MachineryDailyRecordModel.find({
      machineryId: machineDoc._id,
    })
      .select(
        'operationalDate machineryId machineryNameSnapshot owningCompanySnapshot driverNameSnapshot sessionNumber dailyStatus entryTime break1Time break2Time exitTime allowOvernight startTime endTime breakMinutes netWorkingMinutes isComplete recordStatus validationNote operatorName workLocation responsiblePerson notes version createdAt updatedAt'
      )
      .sort({ operationalDate: -1, sessionNumber: 1 })
      .lean();

    const machine = serializeMachine(machineDoc as unknown as Record<string, unknown>);
    const records = recordDocs.map((d) =>
      serializeDailyRecord(d as unknown as Record<string, unknown>)
    );

    const historyView = computeMachineryHistoryView({
      machine,
      allRecords: records,
      period,
      startDate,
      endDate,
      yearFilter,
      monthFilter,
      statusFilter,
      search,
      sort,
      analyticsYear,
      calendarMonth,
      page: Number.isFinite(page) ? page : 1,
      limit: Number.isFinite(limit) ? limit : 25,
    });

    return apiSuccess(historyView);
  } catch (err) {
    return handleRouteError(err, 'GET /api/machinery/[id]/history');
  }
}
