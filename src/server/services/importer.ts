import crypto from 'node:crypto';
import ExcelJS from 'exceljs';
import { normalizeArabic, toWesternDigits } from '../../core/arabic.ts';
import { todayDamascus, weekdayAr } from '../../core/time.ts';
import { AppError } from '../../lib/errors/catalog.ts';
import { appendAuditLog } from '../audit.ts';
import { DatabaseState, ImportBatch, RoleName, Worker } from '../types.ts';

export interface ImportDryRunResult {
  fileName: string;
  fileSha256: string;
  duplicate: boolean;
  detectedLayout: 'json_export' | 'layout_a_6col' | 'layout_b_7col' | 'layout_c_with_rollcall' | 'unknown';
  detectedDate?: string;
  weekdayCheck?: string;
  workersToCreate: { fullName: string; trade: string; groupName?: string }[];
  attendanceToCreate: { date: string; workerName: string; groupName?: string; status: string }[];
  analysisAr: string[];
}

export async function analyzeImportPayload(
  db: DatabaseState,
  input: { fileName: string; contentBase64?: string; jsonText?: string }
): Promise<ImportDryRunResult> {
  const analysisAr: string[] = [];
  const rawBuffer = input.contentBase64
    ? Buffer.from(input.contentBase64, 'base64')
    : Buffer.from(input.jsonText ?? '', 'utf-8');
  const fileSha256 = crypto.createHash('sha256').update(rawBuffer).digest('hex');
  const duplicate = db.importBatches.some((b) => b.fileSha256 === fileSha256 && !b.rolledBack);

  const existingByNorm = new Map(
    db.workers.map((w) => [normalizeArabic(w.fullName), w])
  );

  // Branch 1: JSON export from existing personal system
  if (input.fileName.toLowerCase().endsWith('.json') || input.jsonText) {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawBuffer.toString('utf-8')) as Record<string, unknown>;
    } catch {
      throw new AppError('VALIDATION_ERROR', 'ملف JSON غير صالح', 'تعذر تحليل بنية JSON', ['تحقق من سلامة الملف'], 400);
    }

    const rawWorkers = Array.isArray(parsed.workers) ? parsed.workers : [];
    const rawAtt = Array.isArray(parsed.attendance) ? parsed.attendance : [];
    const workersToCreate: { fullName: string; trade: string; groupName?: string }[] = [];
    const attendanceToCreate: { date: string; workerName: string; groupName?: string; status: string }[] = [];

    for (const w of rawWorkers) {
      const obj = w as Record<string, unknown>;
      const name = String(obj.fullName ?? obj.name ?? '').trim();
      if (!name) continue;
      if (!existingByNorm.has(normalizeArabic(name))) {
        workersToCreate.push({
          fullName: name,
          trade: String(obj.trade ?? 'عامل'),
          groupName: obj.groupName ? String(obj.groupName) : undefined,
        });
      }
    }

    for (const a of rawAtt) {
      const obj = a as Record<string, unknown>;
      const workerName = String(obj.workerName ?? obj.name ?? '').trim();
      const date = String(obj.date ?? '').trim();
      if (workerName && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
        attendanceToCreate.push({
          date,
          workerName,
          groupName: obj.groupName ? String(obj.groupName) : undefined,
          status: String(obj.status ?? 'present'),
        });
      }
    }

    analysisAr.push(`نوع الملف: تصدير JSON للنظام السابق`);
    analysisAr.push(`عمال جدد للاستيراد: ${workersToCreate.length}`);
    analysisAr.push(`سجلات حضور تاريخية: ${attendanceToCreate.length}`);

    return {
      fileName: input.fileName,
      fileSha256,
      duplicate,
      detectedLayout: 'json_export',
      workersToCreate,
      attendanceToCreate,
      analysisAr,
    };
  }

  // Branch 2: Excel workbook in Layouts A / B / C
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(rawBuffer as unknown as ArrayBuffer);
  } catch {
    throw new AppError('VALIDATION_ERROR', 'تعذر قراءة ملف Excel', 'تأكد أن الملف بصيغة .xlsx صالحة', [], 400);
  }

  const ws1 = wb.worksheets[0];
  if (!ws1) {
    throw new AppError('VALIDATION_ERROR', 'ملف Excel فارغ', 'لا توجد أوراق عمل داخل الملف', [], 400);
  }

  // Expand merged cells in memory map
  const mergedValMap = new Map<string, string>();
  for (const mergeRange of Object.keys(ws1.model.merges || {})) {
    const parts = mergeRange.split(':');
    if (parts.length === 2) {
      const topLeftVal = String(ws1.getCell(parts[0]).value ?? '');
      // Store topLeft for reference
      mergedValMap.set(parts[0], topLeftVal);
    }
  }

  // Scan top 5 rows for date YYYY-MM-DD (never rely on file name!)
  let detectedDate: string | undefined;
  let headerRowIdx = 4;
  let colCount = 6;
  for (let r = 1; r <= Math.min(8, ws1.rowCount); r++) {
    const row = ws1.getRow(r);
    const texts: string[] = [];
    row.eachCell((cell) => {
      const t = toWesternDigits(String(cell.value ?? '')).trim();
      texts.push(t);
      const dm = t.match(/\b(\d{4}-\d{2}-\d{2})\b/);
      if (dm && !detectedDate) detectedDate = dm[1];
    });
    const joined = texts.join(' ');
    if (joined.includes('اسم العامل') || joined.includes('العامل')) {
      headerRowIdx = r;
      colCount = Math.max(colCount, texts.length);
    }
  }

  const hasRollCallSheet = wb.worksheets.some((w) => w.name.includes('التفقد'));
  const detectedLayout = hasRollCallSheet
    ? 'layout_c_with_rollcall'
    : colCount >= 7
    ? 'layout_b_7col'
    : 'layout_a_6col';

  const weekdayCheck = detectedDate ? `اليوم الموافق للتاريخ: ${weekdayAr(detectedDate)}` : 'لم يُعثر على تاريخ YYYY-MM-DD داخل المحتوى';
  const dateToUse = detectedDate ?? todayDamascus();

  const workersToCreate: { fullName: string; trade: string; groupName?: string }[] = [];
  const attendanceToCreate: { date: string; workerName: string; groupName?: string; status: string }[] = [];
  const seenInFile = new Set<string>();

  for (let r = headerRowIdx + 1; r <= ws1.rowCount; r++) {
    const row = ws1.getRow(r);
    const seq = row.getCell(1).value;
    const name = String(row.getCell(2).value ?? '').trim();
    const trade = String(row.getCell(3).value ?? 'عامل').trim() || 'عامل';
    const groupName = String(row.getCell(4).value ?? '').trim();
    if (!name || name.includes('الإجمالي') || (typeof seq !== 'number' && !/^\d+$/.test(String(seq ?? '')))) {
      continue;
    }
    const norm = normalizeArabic(name);
    if (seenInFile.has(norm)) continue;
    seenInFile.add(norm);

    if (!existingByNorm.has(norm)) {
      workersToCreate.push({ fullName: name, trade, groupName: groupName || undefined });
    }
    attendanceToCreate.push({
      date: dateToUse,
      workerName: name,
      groupName: groupName || undefined,
      status: 'present',
    });
  }

  analysisAr.push(`التخطيط المكتشف: ${detectedLayout}`);
  analysisAr.push(weekdayCheck);
  analysisAr.push(`عمال جدد سيتم إنشاؤهم: ${workersToCreate.length}`);
  analysisAr.push(`سجلات حضور ستُستورد كمصدر تشغيلي مغلق (يتم تجاهل أي أعمدة غير تشغيلية تلقائياً): ${attendanceToCreate.length}`);

  return {
    fileName: input.fileName,
    fileSha256,
    duplicate,
    detectedLayout,
    detectedDate,
    weekdayCheck,
    workersToCreate,
    attendanceToCreate,
    analysisAr,
  };
}

export function commitImportDryRun(
  db: DatabaseState,
  dryRun: ImportDryRunResult,
  actorId: string,
  actorName: string,
  actorRole: RoleName
): ImportBatch {
  if (dryRun.duplicate) {
    throw new AppError(
      'DUPLICATE_IMPORT',
      'تم استيراد هذا الملف مسبقاً',
      `البصمة ${dryRun.fileSha256.slice(0, 12)} مسجلة بالفعل`,
      ['اختر ملفاً آخر أو نفذ تراجعاً عن الدفعة السابقة'],
      409
    );
  }

  const createdWorkerIds: string[] = [];
  const createdRecordIds: string[] = [];

  for (const w of dryRun.workersToCreate) {
    const exists = db.workers.find((x) => normalizeArabic(x.fullName) === normalizeArabic(w.fullName));
    if (exists) continue;
    const id = crypto.randomUUID();
    const empNo = `${db.settings.employeeNoPrefix}${String(db.workers.length + 1).padStart(4, '0')}`;
    const newWorker: Worker = {
      id,
      employeeNo: empNo,
      fullName: w.fullName,
      nameQuality: 'verified',
      aliases: [],
      trade: w.trade,
      hireDate: dryRun.detectedDate ?? todayDamascus(),
      firstSeenDate: dryRun.detectedDate ?? todayDamascus(),
      creationSource: `استيراد: ${dryRun.fileName}`,
      status: 'active',
      statusHistory: [
        {
          status: 'active',
          effectiveDate: dryRun.detectedDate ?? todayDamascus(),
          reason: `استيراد من ${dryRun.fileName}`,
          byUserId: actorId,
          changedAt: new Date().toISOString(),
        },
      ],
      roleFlags: { leader: false, safety: false, supervision: false },
      documents: [],
      customFields: {},
      createdAt: new Date().toISOString(),
    };
    db.workers.push(newWorker);
    createdWorkerIds.push(id);
  }

  for (const att of dryRun.attendanceToCreate) {
    const worker = db.workers.find((x) => normalizeArabic(x.fullName) === normalizeArabic(att.workerName));
    if (!worker) continue;
    const existing = db.attendance.find((a) => a.date === att.date && a.workerId === worker.id);
    if (existing) continue;

    let groupId: string | undefined;
    if (att.groupName) {
      const grp = db.groups.find((g) => normalizeArabic(g.name) === normalizeArabic(att.groupName!));
      groupId = grp?.id;
    }

    const recId = crypto.randomUUID();
    db.attendance.push({
      id: recId,
      date: att.date,
      workerId: worker.id,
      status: (att.status as any) || 'present',
      segments: [],
      breaks: [],
      groupId,
      source: 'import',
      version: 1,
      updatedBy: actorId,
      updatedAt: new Date().toISOString(),
    });
    createdRecordIds.push(recId);

    if (!db.dayLifecycles[att.date]) {
      db.dayLifecycles[att.date] = {
        date: att.date,
        state: 'closed',
        rollCallNames: [],
        pasteHashes: [],
        snapshots: [],
        closedAt: new Date().toISOString(),
        closedBy: actorId,
      };
    }
  }

  const batch: ImportBatch = {
    id: crypto.randomUUID(),
    fileName: dryRun.fileName,
    fileSha256: dryRun.fileSha256,
    layout: dryRun.detectedLayout,
    createdWorkerIds,
    createdRecordIds,
    summaryAr: `تم استيراد ${createdWorkerIds.length} عامل و ${createdRecordIds.length} سجل حضور`,
    rolledBack: false,
    createdBy: actorId,
    createdAt: new Date().toISOString(),
  };

  db.importBatches.push(batch);
  appendAuditLog(db, {
    actorId,
    actorName,
    actorRole,
    action: 'import.commit',
    entity: 'ImportBatch',
    entityId: batch.id,
    before: null,
    after: { fileName: batch.fileName, workers: createdWorkerIds.length, records: createdRecordIds.length },
  });

  return batch;
}

export function rollbackImportBatch(
  db: DatabaseState,
  batchId: string,
  actorId: string,
  actorName: string,
  actorRole: RoleName
): ImportBatch {
  const batch = db.importBatches.find((b) => b.id === batchId);
  if (!batch) {
    throw new AppError('NOT_FOUND', 'دفعة الاستيراد غير موجودة', '', [], 404);
  }
  if (batch.rolledBack) {
    throw new AppError('CONFLICT', 'تم التراجع عن هذه الدفعة مسبقاً', '', [], 409);
  }

  const recSet = new Set(batch.createdRecordIds);
  const wrkSet = new Set(batch.createdWorkerIds);
  db.attendance = db.attendance.filter((a) => !recSet.has(a.id));
  db.workers = db.workers.filter((w) => !wrkSet.has(w.id));
  batch.rolledBack = true;

  appendAuditLog(db, {
    actorId,
    actorName,
    actorRole,
    action: 'import.rollback',
    entity: 'ImportBatch',
    entityId: batch.id,
    before: { rolledBack: false },
    after: { rolledBack: true },
  });

  return batch;
}
