import mongoose from 'mongoose';
import { NextRequest, NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/db/mongoose';
import { GeneratedReportModel } from '@/lib/db/models/GeneratedReport';
import { requirePermission } from '@/lib/rbac/engine';
import { renderDatasetToPdfBuffer } from '@/lib/reports/arabic-pdf';
import { renderDatasetToExcelBuffer } from '@/lib/reports/excel-generator';
import type { ReportDataset } from '@/lib/reports/types';
import { apiError, handleRouteError, NO_CACHE_API_HEADERS } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

const XLSX_MIME =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const PDF_MIME = 'application/pdf';

function buildSafeContentDisposition(fileName: string): string {
  const sanitizedUtf8 = fileName.replace(/[\r\n"\\]/g, '_');
  const asciiFallback = sanitizedUtf8.replace(/[^\x20-\x7E]/g, '_') || 'ASIK-Report.xlsx';
  const encodedUtf8 = encodeURIComponent(sanitizedUtf8);
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodedUtf8}`;
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const resolved = await requirePermission(req, [
      'reports.center.download',
      'reports.center.generate',
    ]);
    if ('errorResponse' in resolved) return resolved.errorResponse;

    const { id } = await context.params;
    if (!mongoose.isValidObjectId(id)) {
      return apiError('Invalid report identifier format.', 400, 'INVALID_ID');
    }

    await connectToDatabase();
    const report = await GeneratedReportModel.findById(id).lean();
    if (!report) {
      return apiError('Generated report not found.', 404, 'REPORT_NOT_FOUND');
    }

    if (!report.snapshotPayload || typeof report.snapshotPayload !== 'object') {
      return apiError(
        'Stored report snapshot is missing or corrupted.',
        500,
        'CORRUPTED_SNAPSHOT'
      );
    }

    // Reconstruct deterministically from the stored immutable snapshotPayload
    const dataset = report.snapshotPayload as unknown as ReportDataset;
    const isPdf = report.format === 'pdf';
    const buffer = isPdf
      ? await renderDatasetToPdfBuffer(dataset)
      : await renderDatasetToExcelBuffer(dataset);

    if (!Buffer.isBuffer(buffer) || buffer.byteLength < 500) {
      return apiError(
        'Generated report file buffer was empty or incomplete.',
        500,
        'EMPTY_REPORT_BUFFER'
      );
    }

    if (isPdf) {
      if (buffer.subarray(0, 4).toString('ascii') !== '%PDF') {
        return apiError(
          'Generated PDF document failed signature verification.',
          500,
          'INVALID_PDF_BUFFER'
        );
      }
    } else {
      if (buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
        return apiError(
          'Generated Excel workbook failed Open XML signature verification.',
          500,
          'INVALID_XLSX_BUFFER'
        );
      }
    }

    const contentType = isPdf ? PDF_MIME : XLSX_MIME;

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        ...NO_CACHE_API_HEADERS,
        'Content-Type': contentType,
        'Content-Disposition': buildSafeContentDisposition(report.fileName),
        'Content-Length': String(buffer.byteLength),
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err) {
    return handleRouteError(err, 'GET /api/reports/[id]/download');
  }
}
