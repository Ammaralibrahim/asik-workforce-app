import { NextRequest, NextResponse } from 'next/server';
import { Types } from 'mongoose';
import { endOfMonth, format, parseISO } from 'date-fns';
import { connectToDatabase } from '@/lib/db/mongoose';
import { MachineryDailyRecordModel, MachineryModel } from '@/lib/db/models/Machinery';
import { requirePermission } from '@/lib/rbac/engine';
import { getOrCreateSettings } from '@/lib/settings-service';
import { formatDamascusTimestamp } from '@/lib/timezone';
import { buildMachineryHistoryReportDataset } from '@/lib/reports/machinery-history-service';
import { renderDatasetToExcelBuffer } from '@/lib/reports/excel-generator';
import { renderDatasetToPdfBuffer } from '@/lib/reports/arabic-pdf';
import { recordActivityLog } from '@/lib/audit';
import { apiError, handleRouteError, NO_CACHE_API_HEADERS } from '@/lib/api-helpers';
import type { MachineryDTO, MachineryDailyRecordDTO } from '@/types/domain';

export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const resolved = await requirePermission(req, 'machinery.history.export');
    if ('errorResponse' in resolved) return resolved.errorResponse;
    const { auth } = resolved;

    const { id } = await context.params;
    if (!Types.ObjectId.isValid(id)) {
      return apiError('Invalid machinery identifier.', 400, 'INVALID_ID');
    }

    await connectToDatabase();
    const machineDoc = await MachineryModel.findById(id).lean();
    if (!machineDoc) return apiError('Machinery not found.', 404, 'NOT_FOUND');

    const { searchParams } = new URL(req.url);
    const exportFormat = searchParams.get('format') === 'pdf' ? 'pdf' : 'xlsx';
    const scope = searchParams.get('scope') || 'all_time'; // all_time | selected_month | custom | this_month | previous_month | this_year
    const selectedMonth = searchParams.get('month'); // YYYY-MM
    let startDate = searchParams.get('startDate');
    let endDate = searchParams.get('endDate');
    let periodPreset = scope;

    if (scope === 'selected_month' && selectedMonth && /^\d{4}-\d{2}$/.test(selectedMonth)) {
      const start = `${selectedMonth}-01`;
      const end = format(endOfMonth(parseISO(`${start}T12:00:00Z`)), 'yyyy-MM-dd');
      periodPreset = 'custom';
      startDate = start;
      endDate = end;
    }

    const [settings, recordDocs] = await Promise.all([
      getOrCreateSettings(),
      MachineryDailyRecordModel.find({ machineryId: machineDoc._id })
        .select(
          'operationalDate machineryId machineryNameSnapshot owningCompanySnapshot driverNameSnapshot sessionNumber dailyStatus entryTime break1Time break2Time exitTime allowOvernight startTime endTime breakMinutes netWorkingMinutes isComplete recordStatus validationNote operatorName workLocation responsiblePerson notes version createdAt updatedAt'
        )
        .sort({ operationalDate: -1, sessionNumber: 1 })
        .lean(),
    ]);

    const machine: MachineryDTO = {
      _id: String(machineDoc._id),
      machineryCode: machineDoc.machineryCode,
      name: machineDoc.name,
      owningCompany: machineDoc.owningCompany || 'ASIK',
      driverName: machineDoc.driverName || '',
      category: machineDoc.category || 'General',
      plateNumber: machineDoc.plateNumber || undefined,
      defaultOperatorName: machineDoc.defaultOperatorName || undefined,
      responsibleEngineer: machineDoc.responsibleEngineer || undefined,
      status: machineDoc.status,
      notes: machineDoc.notes || undefined,
      createdAt: machineDoc.createdAt ? new Date(machineDoc.createdAt).toISOString() : '',
      updatedAt: machineDoc.updatedAt ? new Date(machineDoc.updatedAt).toISOString() : '',
    };

    const records: MachineryDailyRecordDTO[] = recordDocs.map((doc) => ({
      _id: String(doc._id),
      operationalDate: doc.operationalDate,
      machineryId: String(doc.machineryId),
      machineryNameSnapshot: doc.machineryNameSnapshot,
      owningCompanySnapshot: doc.owningCompanySnapshot,
      driverNameSnapshot: doc.driverNameSnapshot,
      sessionNumber: doc.sessionNumber,
      dailyStatus: doc.dailyStatus,
      entryTime: doc.entryTime || '',
      break1Time: doc.break1Time || '',
      break2Time: doc.break2Time || '',
      exitTime: doc.exitTime || '',
      allowOvernight: Boolean(doc.allowOvernight),
      startTime: doc.startTime || undefined,
      endTime: doc.endTime || undefined,
      breakMinutes: doc.breakMinutes,
      netWorkingMinutes:
        doc.netWorkingMinutes === undefined ? null : doc.netWorkingMinutes,
      isComplete: doc.isComplete,
      recordStatus: doc.recordStatus,
      validationNote: doc.validationNote || undefined,
      operatorName: doc.operatorName || undefined,
      workLocation: doc.workLocation || undefined,
      responsiblePerson: doc.responsiblePerson || undefined,
      notes: doc.notes || undefined,
      version: doc.version,
      createdAt: doc.createdAt ? new Date(doc.createdAt).toISOString() : '',
      updatedAt: doc.updatedAt ? new Date(doc.updatedAt).toISOString() : '',
    }));

    const dataset = buildMachineryHistoryReportDataset({
      machine,
      records,
      period: periodPreset,
      startDate,
      endDate,
      companyName: settings.companyName,
      projectName: settings.projectName,
      shiftName: settings.shiftName,
      generatedAtText: formatDamascusTimestamp(),
      preparedBy: auth.name || settings.preparedByDefault,
    });

    const safeCode = (machine.machineryCode || 'machinery').replace(/[^a-z0-9_-]/gi, '_');
    const dateSuffix =
      dataset.dateRangeEnd && dataset.dateRangeEnd !== dataset.operationalDate
        ? `${dataset.operationalDate}_to_${dataset.dateRangeEnd}`
        : selectedMonth || scope;
    const ext = exportFormat;
    const asciiFileName = `ASIK-T2-${safeCode}-History-${dateSuffix}.${ext}`;
    const utf8FileName = `ASIK-T2-${machine.machineryCode}-History-${dateSuffix}.${ext}`;

    let buffer: Buffer;
    let contentType: string;

    if (exportFormat === 'pdf') {
      buffer = await renderDatasetToPdfBuffer(dataset);
      if (
        !Buffer.isBuffer(buffer) ||
        buffer.byteLength < 500 ||
        buffer.subarray(0, 4).toString('ascii') !== '%PDF'
      ) {
        return apiError(
          'Generated PDF file failed integrity validation.',
          500,
          'INVALID_PDF_BUFFER'
        );
      }
      contentType = 'application/pdf';
    } else {
      buffer = await renderDatasetToExcelBuffer(dataset);
      if (
        !Buffer.isBuffer(buffer) ||
        buffer.byteLength < 500 ||
        buffer[0] !== 0x50 ||
        buffer[1] !== 0x4b
      ) {
        return apiError(
          'Generated Excel file failed integrity validation.',
          500,
          'INVALID_XLSX_BUFFER'
        );
      }
      contentType =
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    }

    await recordActivityLog({
      session: auth.session,
      actionType: 'MACHINERY_HISTORY_EXPORTED',
      entityType: 'Machinery',
      entityId: machine._id,
      module: 'machinery',
      roleName: auth.roleName,
      req,
      newValues: {
        machineryCode: machine.machineryCode,
        machineryName: machine.name,
        format: exportFormat,
        scope,
        rowCount: dataset.rows.length,
        fileName: asciiFileName,
      },
    });

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        ...NO_CACHE_API_HEADERS,
        'Content-Type': contentType,
        'Content-Disposition': `attachment; filename="${asciiFileName}"; filename*=UTF-8''${encodeURIComponent(utf8FileName)}`,
        'Content-Length': String(buffer.byteLength),
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err) {
    return handleRouteError(err, 'GET /api/machinery/[id]/history/export');
  }
}
