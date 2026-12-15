import { NextRequest } from 'next/server';
import ExcelJS from 'exceljs';
import { connectToDatabase } from '@/lib/db/mongoose';
import { WorkerModel } from '@/lib/db/models/Worker';
import { requirePermission } from '@/lib/rbac/engine';
import { normalizeArabicStrict } from '@/lib/arabic';
import { getDamascusToday } from '@/lib/timezone';
import { recordActivityLog } from '@/lib/audit';
import { apiError, apiSuccess, handleRouteError } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

interface ParsedWorkerImportRow {
  rowNumber: number;
  workerCode: string;
  arabicName: string;
  englishName: string;
  phone: string;
  category: string;
  status: 'active' | 'inactive';
  aliases: string[];
  notes: string;
  errors: string[];
  isDuplicateInFile: boolean;
  existsInDb: boolean;
}

function cellText(val: ExcelJS.CellValue): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'object' && 'text' in val) return String(val.text ?? '').trim();
  if (typeof val === 'object' && 'result' in val) return String(val.result ?? '').trim();
  return String(val).trim();
}

export async function POST(req: NextRequest) {
  try {
    const resolved = await requirePermission(req, 'workforce.workers.create');
    if ('errorResponse' in resolved) return resolved.errorResponse;
    const { auth } = resolved;

    await connectToDatabase();
    const contentType = req.headers.get('content-type') || '';

    // Commit phase accepts confirmed JSON rows from the preview step
    if (contentType.includes('application/json')) {
      const body = await req.json();
      const rows = Array.isArray(body?.rows) ? body.rows : [];
      if (rows.length === 0) {
        return apiError('No confirmed worker rows provided.', 400);
      }

      const today = getDamascusToday();
      let inserted = 0;
      const skipped: Array<{ workerCode: string; reason: string }> = [];

      for (const r of rows) {
        const workerCode = String(r.workerCode || '').trim();
        const arabicName = String(r.arabicName || '').trim();
        const category = String(r.category || 'General Laborer').trim();
        if (!workerCode || !arabicName) {
          skipped.push({ workerCode: workerCode || '—', reason: 'Missing ID or Arabic name' });
          continue;
        }
        const exists = await WorkerModel.findOne({ workerCode }).lean();
        if (exists) {
          skipped.push({ workerCode, reason: 'Worker ID already exists' });
          continue;
        }
        await WorkerModel.create({
          workerCode,
          arabicName,
          normalizedArabicName: normalizeArabicStrict(arabicName),
          englishName: r.englishName ? String(r.englishName).trim() : undefined,
          phone: r.phone ? String(r.phone).trim() : undefined,
          category,
          status: r.status === 'inactive' ? 'inactive' : 'active',
          aliases: Array.isArray(r.aliases) ? r.aliases : [],
          registrationDate: today,
          notes: r.notes ? String(r.notes).trim() : undefined,
        });
        inserted++;
      }

      await recordActivityLog({
        session: auth.session,
        actionType: 'WORKERS_EXCEL_IMPORTED',
        entityType: 'Worker',
        entityId: 'bulk_import',
        module: 'workforce',
        roleName: auth.roleName,
        req,
        newValues: { insertedCount: inserted, skippedCount: skipped.length },
      });

      return apiSuccess({ inserted, skipped }, 201);
    }

    // Preview phase parses uploaded Excel workbook
    const formData = await req.formData();
    const file = formData.get('file');
    if (!(file instanceof File)) {
      return apiError('Please select an Excel (.xlsx) file to import.', 400);
    }
    if (!file.name.toLowerCase().endsWith('.xlsx')) {
      return apiError('Only .xlsx Excel workbooks are supported.', 400);
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      return apiError('File size exceeds the 5 MB safety limit.', 400);
    }

    const arrayBuffer = await file.arrayBuffer();
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(arrayBuffer);

    const worksheet = workbook.worksheets[0];
    if (!worksheet) {
      return apiError('The uploaded Excel workbook has no worksheets.', 400);
    }

    const headerRow = worksheet.getRow(1);
    const colMap: Record<string, number> = {};
    headerRow.eachCell((cell, colNumber) => {
      const h = cellText(cell.value).toLowerCase();
      if (h.includes('id') || h.includes('code') || h.includes('الرقم')) colMap.workerCode = colNumber;
      else if (h.includes('arabic') || h.includes('الاسم') || h === 'name') colMap.arabicName = colNumber;
      else if (h.includes('english') || h.includes('انجليزي')) colMap.englishName = colNumber;
      else if (h.includes('phone') || h.includes('mobile') || h.includes('هاتف')) colMap.phone = colNumber;
      else if (h.includes('category') || h.includes('trade') || h.includes('المهنة') || h.includes('الفئة')) colMap.category = colNumber;
      else if (h.includes('status') || h.includes('الحالة')) colMap.status = colNumber;
      else if (h.includes('alias') || h.includes('بديل')) colMap.aliases = colNumber;
      else if (h.includes('note') || h.includes('ملاحظات')) colMap.notes = colNumber;
    });

    if (!colMap.workerCode || !colMap.arabicName) {
      return apiError(
        'Missing required headers. Expected columns for Worker ID (e.g., "Worker ID") and Arabic Name (e.g., "Arabic Name" or "الاسم").',
        400
      );
    }

    const existingWorkers = await WorkerModel.find()
      .select('workerCode normalizedArabicName')
      .lean();
    const existingCodes = new Set(existingWorkers.map((w) => w.workerCode));
    const seenCodes = new Set<string>();

    const parsedRows: ParsedWorkerImportRow[] = [];
    worksheet.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      const workerCode = cellText(row.getCell(colMap.workerCode).value);
      const arabicName = cellText(row.getCell(colMap.arabicName).value);
      if (!workerCode && !arabicName) return;

      const englishName = colMap.englishName ? cellText(row.getCell(colMap.englishName).value) : '';
      const phone = colMap.phone ? cellText(row.getCell(colMap.phone).value) : '';
      const category = colMap.category ? cellText(row.getCell(colMap.category).value) || 'General Laborer' : 'General Laborer';
      const rawStatus = colMap.status ? cellText(row.getCell(colMap.status).value).toLowerCase() : 'active';
      const aliasesRaw = colMap.aliases ? cellText(row.getCell(colMap.aliases).value) : '';
      const notes = colMap.notes ? cellText(row.getCell(colMap.notes).value) : '';

      const errors: string[] = [];
      if (!workerCode) errors.push('Missing Worker ID');
      if (!arabicName || !normalizeArabicStrict(arabicName)) errors.push('Missing valid Arabic Name');

      const isDuplicateInFile = workerCode ? seenCodes.has(workerCode) : false;
      if (isDuplicateInFile) errors.push('Duplicate Worker ID inside file');
      if (workerCode) seenCodes.add(workerCode);

      const existsInDb = workerCode ? existingCodes.has(workerCode) : false;
      if (existsInDb) errors.push('Worker ID already registered in database');

      parsedRows.push({
        rowNumber,
        workerCode,
        arabicName,
        englishName,
        phone,
        category,
        status: rawStatus === 'inactive' ? 'inactive' : 'active',
        aliases: aliasesRaw
          ? aliasesRaw.split(/[،,;]+/).map((s) => s.trim()).filter(Boolean)
          : [],
        notes,
        errors,
        isDuplicateInFile,
        existsInDb,
      });
    });

    return apiSuccess({
      fileName: file.name,
      totalRows: parsedRows.length,
      validRows: parsedRows.filter((r) => r.errors.length === 0).length,
      rows: parsedRows,
    });
  } catch (err) {
    return handleRouteError(err, 'POST /api/workers/import');
  }
}
