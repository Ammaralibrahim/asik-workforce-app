import { NextRequest } from 'next/server';
import { z } from 'zod';
import { connectToDatabase, withDatabaseRetry } from '@/lib/db/mongoose';
import { GeneratedReportModel } from '@/lib/db/models/GeneratedReport';
import { requirePermission, resolveAuthContext } from '@/lib/rbac/engine';
import { operationalDateSchema } from '@/lib/validation/schemas';
import { buildReportDataset } from '@/lib/reports/report-builder';
import { renderDatasetToPdfBuffer } from '@/lib/reports/arabic-pdf';
import { renderDatasetToExcelBuffer } from '@/lib/reports/excel-generator';
import { recordActivityLog } from '@/lib/audit';
import { apiError, apiSuccess, handleRouteError, withTimedRoute } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

const generateReportSchema = z.object({
  reportType: z.enum([
    'daily_attendance',
    'daily_distribution',
    'undistributed_workers',
    'daily_machinery',
    'weekly_timesheet',
    'machinery_hours_summary',
    'daily_operational_summary',
  ]),
  format: z.enum(['xlsx', 'pdf']),
  operationalDate: operationalDateSchema,
  dateRangeEnd: operationalDateSchema.optional(),
  machineryId: z.string().trim().optional(),
  timesheetId: z.string().trim().optional(),
  company: z.string().trim().optional(),
  responsiblePerson: z.string().trim().optional(),
  attendanceStatus: z.enum(['all', 'present', 'late', 'absent']).optional(),
  distributionStatus: z
    .enum(['all', 'distributed', 'undistributed', 'absent', 'conflict'])
    .optional(),
  previewOnly: z.boolean().optional().default(false),
});

export async function GET(req: NextRequest) {
  return withTimedRoute(req, 'GET /api/reports', async () => {
    try {
      const resolved = await requirePermission(req, [
        'reports.center.view',
        'reports.center.preview',
        'reports.center.generate',
      ]);
      if ('errorResponse' in resolved) return resolved.errorResponse;

      await connectToDatabase();
      const reports = await withDatabaseRetry(() =>
        GeneratedReportModel.find()
          .select(
            '_id reportType title format operationalDate dateRangeEnd fileName mimeType recordCount generatedByName createdAt'
          )
          .sort({ createdAt: -1 })
          .limit(100)
          .lean()
      );

      return apiSuccess({ reports });
    } catch (err) {
      return handleRouteError(err, 'GET /api/reports');
    }
  });
}

export async function POST(req: NextRequest) {
  return withTimedRoute(req, 'POST /api/reports', async () => {
    try {
    const resolved = await resolveAuthContext(req);
    if ('errorResponse' in resolved) return resolved.errorResponse;
    const { auth } = resolved;

    await connectToDatabase();
    const body = await req.json();
    const parsed = generateReportSchema.parse(body);

    const requiredPerm = parsed.previewOnly
      ? 'reports.center.preview'
      : 'reports.center.generate';
    if (
      !auth.permissionSet.has(requiredPerm) &&
      !(parsed.previewOnly && auth.permissionSet.has('reports.center.generate'))
    ) {
      return apiError(
        `Access denied. Missing required permission (${requiredPerm}).`,
        403,
        'FORBIDDEN'
      );
    }

    if (parsed.dateRangeEnd && parsed.dateRangeEnd < parsed.operationalDate) {
      return apiError(
        'End date cannot be earlier than the operational start date.',
        400,
        'INVALID_DATE_RANGE'
      );
    }

    const dataset = await buildReportDataset({
      reportType: parsed.reportType,
      operationalDate: parsed.operationalDate,
      dateRangeEnd: parsed.dateRangeEnd,
      machineryId: parsed.machineryId,
      timesheetId: parsed.timesheetId,
      company: parsed.company,
      responsiblePerson: parsed.responsiblePerson,
      attendanceStatus: parsed.attendanceStatus,
      distributionStatus: parsed.distributionStatus,
      preparedBy: auth.name,
    });

    if (parsed.previewOnly) {
      return apiSuccess({ preview: dataset });
    }

    // Verify actual file generation and integrity BEFORE recording metadata as generated
    if (parsed.format === 'pdf') {
      const pdfBuf = await renderDatasetToPdfBuffer(dataset);
      if (
        !Buffer.isBuffer(pdfBuf) ||
        pdfBuf.byteLength < 500 ||
        pdfBuf.subarray(0, 4).toString('ascii') !== '%PDF'
      ) {
        return apiError(
          'Generated PDF failed integrity check and was not saved.',
          500,
          'INVALID_PDF_BUFFER'
        );
      }
    } else {
      const xlsxBuf = await renderDatasetToExcelBuffer(dataset);
      if (
        !Buffer.isBuffer(xlsxBuf) ||
        xlsxBuf.byteLength < 500 ||
        xlsxBuf[0] !== 0x50 ||
        xlsxBuf[1] !== 0x4b
      ) {
        return apiError(
          'Generated Excel workbook failed integrity check and was not saved.',
          500,
          'INVALID_XLSX_BUFFER'
        );
      }
    }

    const ext = parsed.format;
    const safeType = parsed.reportType.replace(/[^a-z0-9_-]/gi, '_');
    const fileName = `ASIK-T2-${safeType}-${dataset.operationalDate}.${ext}`;
    const mimeType =
      ext === 'pdf'
        ? 'application/pdf'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

    const saved = await GeneratedReportModel.create({
      reportType: parsed.reportType,
      title: dataset.title,
      format: parsed.format,
      operationalDate: dataset.operationalDate,
      dateRangeEnd: dataset.dateRangeEnd,
      fileName,
      mimeType,
      recordCount: dataset.rows.length,
      generatedBy: auth.userId,
      generatedByName: auth.name,
      snapshotPayload: dataset as unknown as Record<string, unknown>,
    });

    await recordActivityLog({
      session: auth.session,
      actionType: 'REPORT_GENERATED',
      entityType: 'GeneratedReport',
      entityId: String(saved._id),
      module: 'reports',
      roleName: auth.roleName,
      operationalDate: dataset.operationalDate,
      req,
      newValues: {
        reportType: parsed.reportType,
        format: parsed.format,
        fileName,
        recordCount: dataset.rows.length,
        dataRevision: dataset.dataRevision,
      },
    });

      return apiSuccess(
        {
          report: {
            _id: String(saved._id),
            reportType: saved.reportType,
            title: saved.title,
            format: saved.format,
            operationalDate: saved.operationalDate,
            dateRangeEnd: saved.dateRangeEnd,
            fileName: saved.fileName,
            recordCount: saved.recordCount,
            generatedByName: saved.generatedByName,
            createdAt: saved.createdAt,
          },
          downloadUrl: `/api/reports/${saved._id}/download`,
        },
        201
      );
    } catch (err) {
      return handleRouteError(err, 'POST /api/reports');
    }
  });
}
