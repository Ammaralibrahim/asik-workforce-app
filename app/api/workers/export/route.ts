import { NextRequest, NextResponse } from 'next/server';
import ExcelJS from 'exceljs';
import { connectToDatabase } from '@/lib/db/mongoose';
import { WorkerModel } from '@/lib/db/models/Worker';
import { requirePermission } from '@/lib/rbac/engine';
import { getOrCreateSettings } from '@/lib/settings-service';
import { formatDamascusTimestamp, getDamascusToday } from '@/lib/timezone';
import { handleRouteError, NO_CACHE_API_HEADERS } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const resolved = await requirePermission(req, 'workforce.workers.export');
    if ('errorResponse' in resolved) return resolved.errorResponse;

    await connectToDatabase();
    const [workers, settings] = await Promise.all([
      WorkerModel.find({ mergedIntoId: { $exists: false } })
        .sort({ workerCode: 1 })
        .lean(),
      getOrCreateSettings(),
    ]);

    const workbook = new ExcelJS.Workbook();
    workbook.creator = settings.companyName;
    workbook.created = new Date();

    const sheet = workbook.addWorksheet('Workers Directory', {
      views: [{ state: 'frozen', ySplit: 4 }],
    });

    sheet.mergeCells('A1:H1');
    sheet.getCell('A1').value = `${settings.companyName} — ${settings.projectName}`;
    sheet.getCell('A1').font = { bold: true, size: 13 };

    sheet.mergeCells('A2:H2');
    sheet.getCell('A2').value = `Central Employee Database (${settings.shiftName}) · Generated: ${formatDamascusTimestamp()}`;
    sheet.getCell('A2').font = { size: 10, color: { argb: 'FF475569' } };

    sheet.getRow(4).values = [
      'Worker ID',
      'Arabic Name',
      'English Name',
      'Category',
      'Status',
      'Phone',
      'Aliases',
      'Registration Date',
    ];
    const headerRow = sheet.getRow(4);
    headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    headerRow.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF0F172A' },
    };
    headerRow.height = 24;

    workers.forEach((w) => {
      sheet.addRow([
        w.workerCode,
        w.arabicName,
        w.englishName || '',
        w.category,
        w.status === 'active' ? 'Active' : 'Inactive',
        w.phone || '',
        (w.aliases || []).join(', '),
        w.registrationDate,
      ]);
    });

    sheet.columns = [
      { width: 14 },
      { width: 30 },
      { width: 24 },
      { width: 20 },
      { width: 12 },
      { width: 18 },
      { width: 28 },
      { width: 16 },
    ];
    sheet.autoFilter = 'A4:H4';

    const buffer = await workbook.xlsx.writeBuffer();
    const filename = `ASIK-T2-Workers-${getDamascusToday()}.xlsx`;

    return new NextResponse(Buffer.from(buffer), {
      status: 200,
      headers: {
        ...NO_CACHE_API_HEADERS,
        'Content-Type':
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${filename}"`,
      },
    });
  } catch (err) {
    return handleRouteError(err, 'GET /api/workers/export');
  }
}
