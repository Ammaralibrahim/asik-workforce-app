import { NextRequest } from 'next/server';
import ExcelJS from 'exceljs';
import { connectToDatabase } from '@/lib/db/mongoose';
import { WorkerModel } from '@/lib/db/models/Worker';
import { AttendanceModel } from '@/lib/db/models/Attendance';
import { requirePermission } from '@/lib/rbac/engine';
import { matchArabicEmployeeName } from '@/lib/arabic';
import { isValidDateString, getDamascusToday } from '@/lib/timezone';
import { apiError, apiSuccess, handleRouteError } from '@/lib/api-helpers';
import type { AttendanceStatus } from '@/types/domain';

export const dynamic = 'force-dynamic';

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

function cellText(val: ExcelJS.CellValue): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'object' && 'text' in val) return String(val.text ?? '').trim();
  if (typeof val === 'object' && 'result' in val) return String(val.result ?? '').trim();
  return String(val).trim();
}

function parseStatus(raw: string): AttendanceStatus {
  const s = raw.toLowerCase();
  if (s.includes('abs') || s.includes('غائب') || s.includes('غياب')) return 'absent';
  if (s.includes('late') || s.includes('متأخر') || s.includes('تأخير')) return 'late';
  return 'present';
}

export async function POST(req: NextRequest) {
  try {
    const resolved = await requirePermission(req, 'workforce.attendance.create');
    if ('errorResponse' in resolved) return resolved.errorResponse;

    await connectToDatabase();
    const formData = await req.formData();
    const file = formData.get('file');
    const operationalDate =
      (formData.get('operationalDate') as string | null) || getDamascusToday();

    if (!isValidDateString(operationalDate)) {
      return apiError('Invalid operational date.', 400);
    }
    if (!(file instanceof File)) {
      return apiError('Please select an Excel (.xlsx) file.', 400);
    }
    if (!file.name.toLowerCase().endsWith('.xlsx')) {
      return apiError('Only .xlsx files are supported.', 400);
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      return apiError('File exceeds 5 MB limit.', 400);
    }

    const buffer = await file.arrayBuffer();
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);

    const sheet = workbook.worksheets[0];
    if (!sheet) {
      return apiError('Workbook has no worksheets.', 400);
    }

    const headerRow = sheet.getRow(1);
    const colMap: Record<string, number> = {};
    headerRow.eachCell((cell, colNumber) => {
      const h = cellText(cell.value).toLowerCase();
      if (h.includes('id') || h.includes('code') || h.includes('الرقم')) colMap.workerCode = colNumber;
      else if (h.includes('name') || h.includes('الاسم')) colMap.name = colNumber;
      else if (h.includes('status') || h.includes('الحالة')) colMap.status = colNumber;
      else if (h.includes('arrival') || h.includes('time') || h.includes('الحضور') || h.includes('الوقت')) colMap.arrivalTime = colNumber;
      else if (h.includes('note') || h.includes('ملاحظات')) colMap.notes = colNumber;
    });

    if (!colMap.workerCode && !colMap.name) {
      return apiError(
        'Missing required columns: expected Worker ID or Name column in header row.',
        400
      );
    }

    const [workers, existingAttendance] = await Promise.all([
      WorkerModel.find({ mergedIntoId: { $exists: false } })
        .select('_id workerCode arabicName aliases englishName category status')
        .lean(),
      AttendanceModel.find({ operationalDate }).select('workerId').lean(),
    ]);

    const byCode = new Map(workers.map((w) => [w.workerCode.trim(), w]));
    const existingIds = new Set(existingAttendance.map((a) => String(a.workerId)));
    const searchable = workers.map((w) => ({
      _id: String(w._id),
      workerCode: w.workerCode,
      arabicName: w.arabicName,
      aliases: w.aliases || [],
      englishName: w.englishName,
      category: w.category,
      status: w.status,
    }));

    const seenInFile = new Set<string>();
    const rows: Array<Record<string, unknown>> = [];

    sheet.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      const code = colMap.workerCode ? cellText(row.getCell(colMap.workerCode).value) : '';
      const name = colMap.name ? cellText(row.getCell(colMap.name).value) : '';
      if (!code && !name) return;

      const rawStatus = colMap.status ? cellText(row.getCell(colMap.status).value) : 'present';
      const arrivalTime = colMap.arrivalTime
        ? cellText(row.getCell(colMap.arrivalTime).value)
        : '';
      const notes = colMap.notes ? cellText(row.getCell(colMap.notes).value) : '';

      let confidence: 'high' | 'medium' | 'low' | 'unknown' = 'unknown';
      let matchStatus: 'exact' | 'high' | 'needs_review' | 'unknown' | 'duplicate' =
        'unknown';
      let selectedWorkerId: string | null = null;
      let bestMatch: ReturnType<typeof matchArabicEmployeeName>['bestMatch'] = null;
      let candidates: ReturnType<typeof matchArabicEmployeeName>['candidates'] = [];

      if (code && byCode.has(code)) {
        const w = byCode.get(code)!;
        confidence = 'high';
        matchStatus = 'exact';
        selectedWorkerId = String(w._id);
        bestMatch = {
          workerId: String(w._id),
          workerCode: w.workerCode,
          arabicName: w.arabicName,
          englishName: w.englishName,
          category: w.category,
          status: w.status,
          matchedAgainst: w.workerCode,
          score: 1,
        };
        candidates = [bestMatch];
      } else if (name) {
        const m = matchArabicEmployeeName(name, searchable);
        confidence = m.confidence;
        matchStatus = m.matchStatus;
        bestMatch = m.bestMatch;
        candidates = m.candidates;
        selectedWorkerId = m.confidence === 'high' && m.bestMatch ? m.bestMatch.workerId : null;
      }

      const isDuplicateInPaste =
        selectedWorkerId !== null && seenInFile.has(selectedWorkerId);
      const alreadyRecordedToday =
        selectedWorkerId !== null && existingIds.has(selectedWorkerId);
      if (selectedWorkerId) seenInFile.add(selectedWorkerId);

      if (isDuplicateInPaste || alreadyRecordedToday) {
        matchStatus = 'duplicate';
      }

      rows.push({
        lineNumber: rowNumber,
        rawLine: `${code ? code + ' · ' : ''}${name}`,
        extractedName: name || code,
        extractedStatus: parseStatus(rawStatus),
        arrivalTime: /^([01]\d|2[0-3]):([0-5]\d)$/.test(arrivalTime) ? arrivalTime : undefined,
        notes: notes || undefined,
        confidence,
        matchStatus,
        bestMatch,
        candidates,
        isDuplicateInPaste,
        alreadyRecordedToday,
        selectedWorkerId,
      });
    });

    return apiSuccess({
      operationalDate,
      fileName: file.name,
      totalLinesParsed: rows.length,
      rows,
    });
  } catch (err) {
    return handleRouteError(err, 'POST /api/attendance/import-excel');
  }
}
