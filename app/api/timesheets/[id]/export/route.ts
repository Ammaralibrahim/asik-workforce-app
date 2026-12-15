import { NextRequest, NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/db/mongoose';
import { MachineryTimesheetModel } from '@/lib/db/models/MachineryTimesheet';
import { requirePermission } from '@/lib/rbac/engine';
import { buildReportDataset } from '@/lib/reports/report-builder';
import { renderDatasetToPdfBuffer } from '@/lib/reports/arabic-pdf';
import { renderDatasetToExcelBuffer } from '@/lib/reports/excel-generator';
import { apiError, handleRouteError, NO_CACHE_API_HEADERS } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const resolved = await requirePermission(req, [
      'machinery.timesheets.generate',
      'reports.center.download',
    ]);
    if ('errorResponse' in resolved) return resolved.errorResponse;

    await connectToDatabase();
    const { id } = await context.params;
    const { searchParams } = new URL(req.url);
    const format = searchParams.get('format') === 'pdf' ? 'pdf' : 'xlsx';

    const ts = await MachineryTimesheetModel.findById(id).lean();
    if (!ts) return apiError('Timesheet not found.', 404);

    const dataset = await buildReportDataset({
      reportType: 'weekly_timesheet',
      operationalDate: ts.weekStartDate,
      dateRangeEnd: ts.weekEndDate,
      timesheetId: String(ts._id),
      preparedBy: ts.preparedBy,
    });

    const buffer =
      format === 'pdf'
        ? await renderDatasetToPdfBuffer(dataset)
        : await renderDatasetToExcelBuffer(dataset);

    const filename = `${ts.timesheetCode}.${format}`;
    const mimeType =
      format === 'pdf'
        ? 'application/pdf'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        ...NO_CACHE_API_HEADERS,
        'Content-Type': mimeType,
        'Content-Disposition': `attachment; filename="${filename}"`,
      },
    });
  } catch (err) {
    return handleRouteError(err, 'GET /api/timesheets/[id]/export');
  }
}
