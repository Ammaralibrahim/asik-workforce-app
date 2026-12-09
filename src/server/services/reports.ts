import crypto from 'node:crypto';
import fs from 'node:fs';
import ExcelJS from 'exceljs';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb } from 'pdf-lib';
import { HoursSummaryResult } from '../../core/hours-summary.ts';
import {
  checkEquipmentReportInvariants,
  DayReportModel,
  type EquipmentDailyReportModel,
  type EquipmentPeriodReportResult,
  sanitizeExcelCell,
} from '../../core/report-model.ts';
import { formatDuration } from '../../core/time.ts';
import { DatabaseState } from '../types.ts';
import { buildDayEquipmentModel } from './domain.ts';

const SLATE_HEADER_BG = '1E293B';
const SLATE_SUB_BG = '334155';
const SLATE_LIGHT_BG = 'F1F5F9';
const SLATE_BORDER = 'CBD5E1';
const SLATE_ROW_ALT = 'F8FAFC';

const TONE_COLORS: Record<'ok' | 'warn' | 'alert' | 'neutral', { bg: string; fg: string }> = {
  ok: { bg: 'ECFDF5', fg: '065F46' },
  warn: { bg: 'FFFBEB', fg: '92400E' },
  alert: { bg: 'FEF2F2', fg: '991B1B' },
  neutral: { bg: 'F1F5F9', fg: '1E293B' },
};

export interface VerificationResult {
  verified: boolean;
  rowCount: number;
  sheetNames: string[];
  fingerprint: string;
  errors: string[];
}

export async function generateDailyRosterWorkbook(
  model: DayReportModel
): Promise<{ buffer: Buffer; verification: VerificationResult }> {
  const wb = new ExcelJS.Workbook();
  wb.creator = model.companyName;
  wb.created = new Date();

  // Sheet 1: توزيع العمال اليومي
  const ws1 = wb.addWorksheet('توزيع العمال اليومي', {
    views: [{ rightToLeft: true, state: 'frozen', ySplit: 4 }],
    pageSetup: {
      paperSize: 9, // A4
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    },
  });

  ws1.columns = [
    { width: 7 },
    { width: 32 },
    { width: 28 },
    { width: 28 },
    { width: 16 },
    { width: 48 },
  ];

  // Row 1: Title Banner
  ws1.mergeCells('A1:F1');
  const titleCell = ws1.getCell('A1');
  const draftTag = model.isDraftOrOverridden ? ' [غير نهائي]' : '';
  titleCell.value = sanitizeExcelCell(
    `${model.companyName} — ${model.projectName} — توزيع العمال اليومي${draftTag}`
  );
  titleCell.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SLATE_HEADER_BG } };
  titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
  ws1.getRow(1).height = 40;

  // Row 2: Subtitle date & totals
  ws1.mergeCells('A2:F2');
  const subCell = ws1.getCell('A2');
  subCell.value = sanitizeExcelCell(
    `التاريخ: ${model.date} (${model.weekday}) · الموقع: ${model.siteName} · إجمالي الحضور: ${model.totalPresent}`
  );
  subCell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFF' } };
  subCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SLATE_SUB_BG } };
  subCell.alignment = { horizontal: 'center', vertical: 'middle' };
  ws1.getRow(2).height = 24;

  // Row 3: Spacer
  ws1.getRow(3).height = 10;

  // Row 4: Table Headers
  const headers = ['م', 'اسم العامل', 'المهنة / الاختصاص', 'المجموعة / المشرف', 'عدد المجموعة', 'الحالة والملاحظات'];
  const headerRow = ws1.getRow(4);
  headerRow.height = 30;
  headers.forEach((h, idx) => {
    const c = headerRow.getCell(idx + 1);
    c.value = h;
    c.font = { name: 'Calibri', size: 11, bold: true, color: { argb: '1E293B' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SLATE_LIGHT_BG } };
    c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    c.border = {
      top: { style: 'thin', color: { argb: SLATE_BORDER } },
      bottom: { style: 'medium', color: { argb: SLATE_SUB_BG } },
      left: { style: 'thin', color: { argb: SLATE_BORDER } },
      right: { style: 'thin', color: { argb: SLATE_BORDER } },
    };
  });

  let currentRowIdx = 5;
  const startDataRow = currentRowIdx;

  // Group contiguous supervisor rows for merged group + count columns
  const writeGroupRows = (rows: typeof model.rosterRows) => {
    let i = 0;
    while (i < rows.length) {
      const supName = rows[i].supervisorName;
      let j = i;
      while (j < rows.length && rows[j].supervisorName === supName) j++;
      const spanStart = currentRowIdx;

      for (let k = i; k < j; k++) {
        const r = rows[k];
        const row = ws1.getRow(currentRowIdx);
        row.height = 25;
        const tone = TONE_COLORS[r.tone];

        const supLabel = r.engineerName
          ? `${r.supervisorName} (م. ${r.engineerName})`
          : r.supervisorName;
        row.getCell(1).value = r.seq;
        row.getCell(2).value = sanitizeExcelCell(r.workerName);
        row.getCell(3).value = sanitizeExcelCell(r.trade);
        row.getCell(4).value = sanitizeExcelCell(supLabel);
        row.getCell(5).value = j - i;
        const timeText = r.checkIn ? `${r.checkIn}${r.checkOut ? ' - ' + r.checkOut : ''}` : '';
        row.getCell(6).value = sanitizeExcelCell(
          [r.statusLabelAr, timeText, r.note].filter(Boolean).join(' · ')
        );

        for (let col = 1; col <= 6; col++) {
          const cell = row.getCell(col);
          cell.font = {
            name: 'Calibri',
            size: 10,
            color: { argb: col === 6 ? tone.fg : '1E293B' },
            bold: col === 4 || col === 5,
          };
          cell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: col === 6 ? tone.bg : k % 2 === 1 ? SLATE_ROW_ALT : 'FFFFFF' },
          };
          cell.alignment = {
            horizontal: col === 1 || col === 5 ? 'center' : 'right',
            vertical: 'middle',
            wrapText: true,
          };
          cell.border = {
            top: { style: 'thin', color: { argb: SLATE_BORDER } },
            bottom: { style: 'thin', color: { argb: SLATE_BORDER } },
            left: { style: 'thin', color: { argb: SLATE_BORDER } },
            right: { style: 'thin', color: { argb: SLATE_BORDER } },
          };
        }
        currentRowIdx++;
      }

      const spanEnd = currentRowIdx - 1;
      if (spanEnd > spanStart) {
        ws1.mergeCells(`D${spanStart}:D${spanEnd}`);
        ws1.mergeCells(`E${spanStart}:E${spanEnd}`);
      }
      i = j;
    }
  };

  writeGroupRows(model.rosterRows);

  if (model.waitingRows.length > 0) {
    ws1.mergeCells(`A${currentRowIdx}:F${currentRowIdx}`);
    const waitHdr = ws1.getCell(`A${currentRowIdx}`);
    waitHdr.value = `بانتظار التوزيع (${model.waitingRows.length})`;
    waitHdr.font = { name: 'Calibri', size: 11, bold: true, color: { argb: '92400E' } };
    waitHdr.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFBEB' } };
    waitHdr.alignment = { horizontal: 'center', vertical: 'middle' };
    ws1.getRow(currentRowIdx).height = 25;
    currentRowIdx++;
    writeGroupRows(model.waitingRows);
  }

  const endDataRow = currentRowIdx - 1;
  // Totals row using real COUNTA formula
  const totalRow = ws1.getRow(currentRowIdx);
  totalRow.height = 28;
  ws1.mergeCells(`A${currentRowIdx}:D${currentRowIdx}`);
  totalRow.getCell(1).value = 'الإجمالي الكلي للأسماء المدرجة في التقرير';
  totalRow.getCell(5).value =
    endDataRow >= startDataRow
      ? { formula: `COUNTA(B${startDataRow}:B${endDataRow})`, result: model.rosterRows.length + model.waitingRows.length }
      : 0;
  totalRow.getCell(6).value = `حاضر: ${model.totalPresent} · موزع: ${model.totalDistributed}`;

  for (let col = 1; col <= 6; col++) {
    const c = totalRow.getCell(col);
    c.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SLATE_HEADER_BG } };
    c.alignment = { horizontal: col === 5 ? 'center' : 'right', vertical: 'middle' };
  }

  if (model.emptyGroups && model.emptyGroups.length > 0) {
    currentRowIdx++;
    ws1.mergeCells(`A${currentRowIdx}:F${currentRowIdx}`);
    const emptyCell = ws1.getCell(`A${currentRowIdx}`);
    emptyCell.value = sanitizeExcelCell(
      `المجموعات بدون عمال اليوم (${model.emptyGroups.length}): ${model.emptyGroups
        .map((g) => (g.engineerName ? `${g.name} (م. ${g.engineerName})` : g.name))
        .join(' · ')}`
    );
    emptyCell.font = { name: 'Calibri', size: 10, italic: true, color: { argb: '475569' } };
    emptyCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SLATE_LIGHT_BG } };
    emptyCell.alignment = { horizontal: 'right', vertical: 'middle', wrapText: true };
    ws1.getRow(currentRowIdx).height = 24;
  }

  // Sheet 2: مطابقة التفقد الصباحي
  const ws2 = wb.addWorksheet('مطابقة التفقد الصباحي', {
    views: [{ rightToLeft: true, state: 'frozen', ySplit: 4 }],
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1 },
  });
  ws2.columns = [
    { width: 8 },
    { width: 28 },
    { width: 24 },
    { width: 32 },
    { width: 28 },
  ];

  ws2.mergeCells('A1:E1');
  ws2.getCell('A1').value = sanitizeExcelCell(`مطابقة التفقد الصباحي — ${model.date} (${model.weekday})`);
  ws2.getCell('A1').font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFF' } };
  ws2.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SLATE_HEADER_BG } };
  ws2.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' };
  ws2.getRow(1).height = 36;

  ws2.getRow(4).values = ['م', 'الاسم في التفقد', 'المطابقة في السجل', 'المجموعة الموزع عليها', 'حالة المطابقة'];
  ws2.getRow(4).height = 28;
  for (let c = 1; c <= 5; c++) {
    const cell = ws2.getRow(4).getCell(c);
    cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: '1E293B' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SLATE_LIGHT_BG } };
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
  }

  model.rollCallRows.forEach((rc, idx) => {
    const row = ws2.getRow(5 + idx);
    row.height = 24;
    row.values = [
      rc.seq,
      sanitizeExcelCell(rc.rollCallName),
      sanitizeExcelCell(rc.matchedWorkerName),
      sanitizeExcelCell(rc.assignedGroup),
      sanitizeExcelCell(rc.matchStatus),
    ];
  });

  const arrayBuf = await wb.xlsx.writeBuffer();
  const buffer = Buffer.from(arrayBuf);
  const verification = await verifyRosterWorkbook(model, buffer);
  return { buffer, verification };
}

export async function verifyRosterWorkbook(
  model: DayReportModel,
  buffer: Buffer
): Promise<VerificationResult> {
  const errors: string[] = [];
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);

  const sheetNames = wb.worksheets.map((w) => w.name);
  if (!sheetNames.includes('توزيع العمال اليومي') || !sheetNames.includes('مطابقة التفقد الصباحي')) {
    errors.push('أسماء الأوراق لا تطابق القالب المعتمد');
  }

  const ws1 = wb.getWorksheet('توزيع العمال اليومي');
  if (!ws1) {
    errors.push('الورقة الأولى مفقودة');
    return { verified: false, rowCount: 0, sheetNames, fingerprint: '', errors };
  }

  const seenNames: string[] = [];
  ws1.eachRow((row, rowNumber) => {
    if (rowNumber <= 4) return;
    row.eachCell((cell) => {
      const val = typeof cell.value === 'object' && cell.value && 'result' in cell.value
        ? String((cell.value as { result: unknown }).result)
        : String(cell.value ?? '');
      if (/#REF!|#NAME\?|#VALUE!|#DIV\/0!/.test(val)) {
        errors.push(`خطأ صيغة Excel في الصف ${rowNumber}: ${val}`);
      }
    });
    const seqVal = row.getCell(1).value;
    const nameVal = String(row.getCell(2).value ?? '').trim();
    if (typeof seqVal === 'number' && nameVal) {
      seenNames.push(nameVal);
    }
  });

  const expectedCount = model.rosterRows.length + model.waitingRows.length;
  if (seenNames.length !== expectedCount) {
    errors.push(`عدد الصفوف المقروءة (${seenNames.length}) لا يطابق النموذج (${expectedCount})`);
  }

  for (const r of [...model.rosterRows, ...model.waitingRows]) {
    if (!seenNames.includes(String(sanitizeExcelCell(r.workerName)))) {
      errors.push(`العامل (${r.workerName}) غير موجود في الملف الناتج`);
    }
  }

  const fingerprint = crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 16);
  return {
    verified: errors.length === 0,
    rowCount: seenNames.length,
    sheetNames,
    fingerprint,
    errors,
  };
}

export async function generateHoursSummaryExcel(
  db: DatabaseState,
  summary: HoursSummaryResult,
  actorName: string
): Promise<{ buffer: Buffer; verification: VerificationResult }> {
  const wb = new ExcelJS.Workbook();
  const sheetNames: string[] = [];

  if (summary.workerRows.length > 0 || summary.equipmentRows.length === 0) {
    const ws = wb.addWorksheet('ملخص الحضور والساعات', {
      views: [{ rightToLeft: true, state: 'frozen', ySplit: 4 }],
      pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1 },
    });
    sheetNames.push('ملخص الحضور والساعات');
    ws.columns = [
      { width: 7 },
      { width: 14 },
      { width: 28 },
      { width: 18 },
      { width: 22 },
      { width: 12 },
      { width: 12 },
      { width: 12 },
      { width: 16 },
      { width: 14 },
      { width: 14 },
    ];

    ws.mergeCells('A1:K1');
    ws.getCell('A1').value = sanitizeExcelCell(
      `${db.settings.companyName} — ملخص الحضور والساعات (${summary.scopeLabelAr}: ${summary.targetLabelAr})`
    );
    ws.getCell('A1').font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFF' } };
    ws.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SLATE_HEADER_BG } };
    ws.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' };
    ws.getRow(1).height = 36;

    ws.mergeCells('A2:K2');
    ws.getCell('A2').value = sanitizeExcelCell(
      `الفترة: ${summary.from} إلى ${summary.to} · المشروع: ${db.settings.projectName} · صدّر بواسطة: ${actorName}`
    );
    ws.getCell('A2').font = { name: 'Calibri', size: 10, italic: true, color: { argb: '334155' } };
    ws.getCell('A2').alignment = { horizontal: 'center', vertical: 'middle' };
    ws.getRow(2).height = 22;

    ws.getRow(4).values = [
      'م',
      'الرقم الوظيفي',
      'اسم العامل',
      'المهنة',
      'المجموعة',
      'أيام الحضور',
      'أيام الغياب',
      'إجازات/توقف',
      'صافي الساعات',
      'دقائق الاستراحة',
      'دقائق التأخير',
    ];
    ws.getRow(4).height = 28;
    for (let c = 1; c <= 11; c++) {
      const cell = ws.getRow(4).getCell(c);
      cell.font = { name: 'Calibri', size: 11, bold: true };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SLATE_LIGHT_BG } };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
    }

    summary.workerRows.forEach((row, idx) => {
      const r = ws.getRow(5 + idx);
      r.height = 24;
      r.values = [
        row.seq,
        sanitizeExcelCell(row.employeeNo),
        sanitizeExcelCell(row.workerName),
        sanitizeExcelCell(row.trade),
        sanitizeExcelCell(row.groupName),
        row.daysPresent,
        row.daysAbsent,
        row.daysNonWorking,
        formatDuration(row.netMinutes),
        row.breakMinutes,
        row.lateMinutes,
      ];
    });

    const totIdx = 5 + summary.workerRows.length;
    const totRow = ws.getRow(totIdx);
    totRow.height = 28;
    ws.mergeCells(`A${totIdx}:E${totIdx}`);
    totRow.getCell(1).value = 'الإجمالي الكلي للعمالة';
    totRow.getCell(6).value = summary.totals.totalPresentDays;
    totRow.getCell(7).value = summary.totals.totalAbsentDays;
    totRow.getCell(8).value = summary.totals.totalNonWorkingDays;
    totRow.getCell(9).value = formatDuration(summary.totals.totalWorkerNetMinutes);
    totRow.getCell(10).value = summary.totals.totalWorkerBreakMinutes;
    totRow.getCell(11).value = summary.totals.totalLateMinutes;
    for (let c = 1; c <= 11; c++) {
      totRow.getCell(c).font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFF' } };
      totRow.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SLATE_HEADER_BG } };
    }
  }

  if (summary.equipmentRows.length > 0) {
    const wsEq = wb.addWorksheet('ملخص ساعات الآليات', {
      views: [{ rightToLeft: true, state: 'frozen', ySplit: 4 }],
      pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1 },
    });
    sheetNames.push('ملخص ساعات الآليات');
    wsEq.columns = [
      { width: 7 },
      { width: 14 },
      { width: 26 },
      { width: 18 },
      { width: 24 },
      { width: 12 },
      { width: 12 },
      { width: 16 },
      { width: 16 },
      { width: 12 },
    ];
    wsEq.mergeCells('A1:J1');
    wsEq.getCell('A1').value = sanitizeExcelCell(
      `${db.settings.companyName} — ملخص تشغيل الآليات (${summary.from} إلى ${summary.to})`
    );
    wsEq.getCell('A1').font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFF' } };
    wsEq.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SLATE_HEADER_BG } };
    wsEq.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' };
    wsEq.getRow(1).height = 36;

    wsEq.getRow(4).values = [
      'م',
      'الرمز',
      'الآلية',
      'النوع',
      'المقاول',
      'أيام التشغيل',
      'أيام الانتظار',
      'صافي التشغيل',
      'ساعات الانتظار',
      'النقلات',
    ];
    wsEq.getRow(4).height = 28;
    for (let c = 1; c <= 10; c++) {
      const cell = wsEq.getRow(4).getCell(c);
      cell.font = { name: 'Calibri', size: 11, bold: true };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SLATE_LIGHT_BG } };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
    }

    summary.equipmentRows.forEach((eq, idx) => {
      const r = wsEq.getRow(5 + idx);
      r.height = 24;
      r.values = [
        eq.seq,
        sanitizeExcelCell(eq.code),
        sanitizeExcelCell(eq.name),
        sanitizeExcelCell(eq.kind),
        sanitizeExcelCell(eq.contractorName),
        eq.daysWorked,
        eq.daysStandby,
        formatDuration(eq.netMinutes),
        formatDuration(eq.standbyMinutes),
        eq.tripsCount,
      ];
    });
  }

  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  // Re-read verification pass
  const checkWb = new ExcelJS.Workbook();
  await checkWb.xlsx.load(buffer as unknown as ArrayBuffer);
  const errors: string[] = [];
  if (checkWb.worksheets.length === 0) {
    errors.push('فشل إنشاء أوراق التقرير');
  }
  const fingerprint = crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 16);
  return {
    buffer,
    verification: {
      verified: errors.length === 0,
      rowCount: summary.workerRows.length + summary.equipmentRows.length,
      sheetNames,
      fingerprint,
      errors,
    },
  };
}

const EQUIPMENT_ARABIC_FONT_CANDIDATES = [
  '/usr/share/fonts/truetype/noto/NotoSansArabic-Regular.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
];

const EQUIPMENT_LATIN_FONT_CANDIDATES = [
  '/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
  '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
];

function resolveFirstFontBytes(candidates: string[], errMsg: string): Uint8Array {
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      return fs.readFileSync(p);
    }
  }
  throw new Error(errMsg);
}

function normalizeExtractedText(raw: string): string {
  return raw
    .normalize('NFKC')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '')
    .replace(/[()[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function swapPdfJsLamAlef(normalized: string): string {
  return normalized
    .replace(/لآ/g, 'آل')
    .replace(/لأ/g, 'أل')
    .replace(/لإ/g, 'إل')
    .replace(/لا/g, 'ال');
}

function splitBidiRuns(input: string): { text: string; isLtr: boolean }[] {
  const clean = input.replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '');
  if (!/[\u0600-\u06FF]/.test(clean)) {
    return [{ text: clean, isLtr: true }];
  }
  const ltrTokenRe = /([A-Za-z0-9()[\]·]+(?:[ .:_/-]+[A-Za-z0-9()[\]·]+)*)/g;
  const runs: { text: string; isLtr: boolean }[] = [];
  let lastIdx = 0;
  let m: RegExpExecArray | null;
  while ((m = ltrTokenRe.exec(clean)) !== null) {
    if (m.index > lastIdx) {
      runs.push({ text: clean.slice(lastIdx, m.index), isLtr: false });
    }
    runs.push({ text: m[1], isLtr: true });
    lastIdx = m.index + m[1].length;
  }
  if (lastIdx < clean.length) {
    runs.push({ text: clean.slice(lastIdx), isLtr: false });
  }
  return runs.filter((r) => r.text.length > 0);
}

export async function generateEquipmentDailyExcel(
  model: EquipmentDailyReportModel
): Promise<{ buffer: Buffer; verification: VerificationResult }> {
  const inv = checkEquipmentReportInvariants(model);
  if (!inv.ok) {
    return {
      buffer: Buffer.alloc(0),
      verification: {
        verified: false,
        rowCount: 0,
        sheetNames: [],
        fingerprint: '',
        errors: inv.errors,
      },
    };
  }

  const wb = new ExcelJS.Workbook();
  wb.creator = model.companyName;
  wb.created = new Date();

  const sheetName = 'تسجيل عمل الآليات';
  const ws = wb.addWorksheet(sheetName, {
    views: [{ rightToLeft: true, state: 'frozen', ySplit: 2 }],
    pageSetup: {
      paperSize: 9, // A4
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    },
  });

  // 8 columns matching exact paper form columns + net hours before notes
  ws.columns = [
    { width: 8 },  // التسلسل
    { width: 24 }, // الالية
    { width: 12 }, // دخول
    { width: 16 }, // استراحة (بدء)
    { width: 14 }, // استراحة (نهاية)
    { width: 12 }, // خروج
    { width: 14 }, // الصافي
    { width: 34 }, // ملاحظات
  ];

  // Row 1: Title Banner matching reference sheet
  ws.mergeCells('A1:H1');
  const draftBadge = model.isDraft ? ' [غير نهائي]' : '';
  const c1 = ws.getCell('A1');
  c1.value = sanitizeExcelCell(`${model.title}${draftBadge}`);
  c1.font = { name: 'Calibri', size: 15, bold: true, color: { argb: 'FFFFFF' } };
  c1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SLATE_HEADER_BG } };
  c1.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(1).height = 36;

  // Row 2: Date, Weekday, Company & Project metadata
  ws.mergeCells('A2:H2');
  const c2 = ws.getCell('A2');
  c2.value = sanitizeExcelCell(
    `التاريخ: ${model.date} (${model.weekday}) · الشركة: ${model.companyName} · المشروع: ${model.projectName}`
  );
  c2.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFF' } };
  c2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SLATE_SUB_BG } };
  c2.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(2).height = 24;

  let curRow = 3;

  for (const grp of model.groups) {
    // Contractor group banner
    ws.mergeCells(`A${curRow}:H${curRow}`);
    const banner = ws.getCell(`A${curRow}`);
    banner.value = sanitizeExcelCell(grp.contractorName);
    banner.font = { name: 'Calibri', size: 12, bold: true, color: { argb: '1E293B' } };
    banner.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'E2E8F0' } };
    banner.alignment = { horizontal: 'center', vertical: 'middle' };
    banner.border = {
      top: { style: 'medium', color: { argb: SLATE_SUB_BG } },
      bottom: { style: 'thin', color: { argb: SLATE_BORDER } },
      left: { style: 'thin', color: { argb: SLATE_BORDER } },
      right: { style: 'thin', color: { argb: SLATE_BORDER } },
    };
    ws.getRow(curRow).height = 26;
    curRow++;

    // Exact form columns + الصافي
    const colHeaders = [
      model.columns[0], // التسلسل
      model.columns[1], // الالية
      model.columns[2], // دخول
      model.columns[3], // استراحة
      model.columns[4], // استراحة
      model.columns[5], // خروج
      'الصافي',
      model.columns[6], // ملاحظات
    ];
    const hdrRow = ws.getRow(curRow);
    hdrRow.height = 24;
    colHeaders.forEach((h, idx) => {
      const cell = hdrRow.getCell(idx + 1);
      cell.value = h;
      cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: '1E293B' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SLATE_LIGHT_BG } };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
      cell.border = {
        top: { style: 'thin', color: { argb: SLATE_BORDER } },
        bottom: { style: 'thin', color: { argb: SLATE_BORDER } },
        left: { style: 'thin', color: { argb: SLATE_BORDER } },
        right: { style: 'thin', color: { argb: SLATE_BORDER } },
      };
    });
    curRow++;

    grp.rows.forEach((r, idx) => {
      const row = ws.getRow(curRow);
      row.height = 22;
      const isNonWorking = r.workState !== 'worked' && r.workState !== 'standby';
      const tone =
        r.workState === 'worked'
          ? TONE_COLORS.ok
          : r.workState === 'unset'
          ? TONE_COLORS.warn
          : isNonWorking
          ? TONE_COLORS.neutral
          : TONE_COLORS.warn;

      const vals: (string | number)[] = [
        r.seq,
        sanitizeExcelCell(r.equipmentName),
        sanitizeExcelCell(r.startTime || '—'),
        sanitizeExcelCell(r.breakStart || '—'),
        sanitizeExcelCell(r.breakEnd || '—'),
        sanitizeExcelCell(r.endTime || '—'),
        sanitizeExcelCell(r.netFormatted),
        sanitizeExcelCell(r.notes || r.workStateLabelAr),
      ];

      vals.forEach((v, cIdx) => {
        const cell = row.getCell(cIdx + 1);
        cell.value = v;
        cell.font = {
          name: 'Calibri',
          size: 10,
          bold: cIdx === 1 || cIdx === 6,
          color: { argb: cIdx === 7 ? tone.fg : '1E293B' },
        };
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: idx % 2 === 1 ? SLATE_ROW_ALT : 'FFFFFF' },
        };
        cell.alignment = {
          horizontal: cIdx === 1 || cIdx === 7 ? 'right' : 'center',
          vertical: 'middle',
          wrapText: true,
        };
        cell.border = {
          top: { style: 'thin', color: { argb: SLATE_BORDER } },
          bottom: { style: 'thin', color: { argb: SLATE_BORDER } },
          left: { style: 'thin', color: { argb: SLATE_BORDER } },
          right: { style: 'thin', color: { argb: SLATE_BORDER } },
        };
      });
      curRow++;
    });
  }

  // Grand totals row
  const totRow = ws.getRow(curRow);
  totRow.height = 28;
  ws.mergeCells(`A${curRow}:F${curRow}`);
  totRow.getCell(1).value = sanitizeExcelCell(
    `الإجمالي الكلي: ${model.totals.totalEquipment} آلية · عملت: ${model.totals.workedCount} · لم تعمل: ${model.totals.notWorkedCount} · لم يُسجَّل: ${model.totals.unsetCount}`
  );
  totRow.getCell(7).value = sanitizeExcelCell(model.totals.totalNetFormatted);
  totRow.getCell(8).value = sanitizeExcelCell(
    model.isDraft ? 'حالة التقرير: مسودة غير مغلقة' : 'حالة التقرير: يوم مغلق ومعتمد'
  );
  for (let c = 1; c <= 8; c++) {
    const cell = totRow.getCell(c);
    cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SLATE_HEADER_BG } };
    cell.alignment = { horizontal: c === 7 ? 'center' : 'right', vertical: 'middle' };
  }

  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  const verification = await verifyEquipmentDailyExcel(model, buffer);
  return { buffer, verification };
}

export async function verifyEquipmentDailyExcel(
  model: EquipmentDailyReportModel,
  buffer: Buffer
): Promise<VerificationResult> {
  const errors: string[] = [];
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);

  const sheetNames = wb.worksheets.map((w) => w.name);
  const ws = wb.getWorksheet('تسجيل عمل الآليات');
  if (!ws) {
    return {
      verified: false,
      rowCount: 0,
      sheetNames,
      fingerprint: '',
      errors: ['الورقة الرئيسية «تسجيل عمل الآليات» مفقودة في ملف Excel'],
    };
  }

  const parsedRows: {
    seq: number;
    equipmentName: string;
    contractorName: string;
    startTime: string;
    breakStart: string;
    breakEnd: string;
    endTime: string;
    netFormatted: string;
    notes: string;
  }[] = [];

  const contractorSet = new Set(model.groups.map((g) => g.contractorName));
  let currentContractor = '';

  const readCellText = (cell: ExcelJS.Cell): string => {
    const val = cell.value;
    if (val === null || val === undefined) return '';
    if (typeof val === 'object' && 'result' in val) {
      return String((val as { result: unknown }).result ?? '').trim();
    }
    return String(val).trim();
  };

  let totalsTextSeen = false;
  let totalNetSeen = false;

  ws.eachRow((row, rowNumber) => {
    if (rowNumber <= 2) return;
    row.eachCell((cell) => {
      const s = readCellText(cell);
      if (/#REF!|#NAME\?|#VALUE!|#DIV\/0!/.test(s)) {
        errors.push(`خطأ صيغة Excel في الصف ${rowNumber}: ${s}`);
      }
    });

    const col1 = readCellText(row.getCell(1));
    const col2 = readCellText(row.getCell(2));

    if (col1.startsWith('الإجمالي الكلي:')) {
      totalsTextSeen = col1.includes(`${model.totals.totalEquipment} آلية`);
      totalNetSeen = readCellText(row.getCell(7)) === String(sanitizeExcelCell(model.totals.totalNetFormatted));
      return;
    }

    if (contractorSet.has(col1) && col1 === col2) {
      currentContractor = col1;
      return;
    }

    if (col1 === 'التسلسل' && col2 === 'الالية') {
      return;
    }

    const seqNum = Number(col1);
    if (!Number.isNaN(seqNum) && seqNum >= 1 && col2) {
      parsedRows.push({
        seq: seqNum,
        equipmentName: col2,
        contractorName: currentContractor,
        startTime: readCellText(row.getCell(3)),
        breakStart: readCellText(row.getCell(4)),
        breakEnd: readCellText(row.getCell(5)),
        endTime: readCellText(row.getCell(6)),
        netFormatted: readCellText(row.getCell(7)),
        notes: readCellText(row.getCell(8)),
      });
    }
  });

  if (parsedRows.length !== model.rows.length) {
    errors.push(
      `نقص أو زيادة في صفوف Excel: المقروء (${parsedRows.length}) لا يطابق النموذج (${model.rows.length})`
    );
  } else {
    for (let i = 0; i < model.rows.length; i++) {
      const exp = model.rows[i];
      const act = parsedRows[i];
      const expName = String(sanitizeExcelCell(exp.equipmentName));
      const expStart = String(sanitizeExcelCell(exp.startTime || '—'));
      const expBs = String(sanitizeExcelCell(exp.breakStart || '—'));
      const expBe = String(sanitizeExcelCell(exp.breakEnd || '—'));
      const expEnd = String(sanitizeExcelCell(exp.endTime || '—'));
      const expNet = String(sanitizeExcelCell(exp.netFormatted));
      const expNotes = String(sanitizeExcelCell(exp.notes || exp.workStateLabelAr));

      if (
        act.seq !== exp.seq ||
        act.equipmentName !== expName ||
        act.contractorName !== exp.contractorName ||
        act.startTime !== expStart ||
        act.breakStart !== expBs ||
        act.breakEnd !== expBe ||
        act.endTime !== expEnd ||
        act.netFormatted !== expNet ||
        act.notes !== expNotes
      ) {
        errors.push(`اختلاف بيانات الصف رقم ${i + 1} (${exp.equipmentName}) بعد إعادة القراءة`);
      }
    }
  }

  if (!totalsTextSeen || !totalNetSeen) {
    errors.push('صف الإجماليات النهائي مفقود أو لا يطابق المجموع الحسابي');
  }

  const fingerprint = crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 16);
  return {
    verified: errors.length === 0,
    rowCount: parsedRows.length,
    sheetNames,
    fingerprint,
    errors,
  };
}

export async function generateEquipmentDailyPdf(
  model: EquipmentDailyReportModel
): Promise<{ buffer: Buffer; verification: VerificationResult }> {
  const inv = checkEquipmentReportInvariants(model);
  if (!inv.ok) {
    return {
      buffer: Buffer.alloc(0),
      verification: {
        verified: false,
        rowCount: 0,
        sheetNames: ['PDF'],
        fingerprint: '',
        errors: inv.errors,
      },
    };
  }

  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);
  const arFontBytes = resolveFirstFontBytes(
    EQUIPMENT_ARABIC_FONT_CANDIDATES,
    'ملف الخط العربي للـ PDF غير متوفر على الخادم'
  );
  const laFontBytes = resolveFirstFontBytes(
    EQUIPMENT_LATIN_FONT_CANDIDATES,
    'ملف الخط اللاتيني للـ PDF غير متوفر على الخادم'
  );
  const arFont = await pdfDoc.embedFont(arFontBytes);
  const laFont = await pdfDoc.embedFont(laFontBytes);

  // A4 Landscape
  const pageWidth = 841.89;
  const pageHeight = 595.28;
  const marginX = 28;
  const usableWidth = pageWidth - marginX * 2; // ~785.89

  // RTL column widths summing to ~785.89 (ordered left-to-right on page: ملاحظات .. التسلسل on right)
  const colDefs = [
    { key: 'notes', label: model.columns[6], width: 195.89, align: 'right' as const },
    { key: 'net', label: 'الصافي', width: 70, align: 'center' as const },
    { key: 'end', label: model.columns[5], width: 70, align: 'center' as const },
    { key: 'bEnd', label: model.columns[4], width: 85, align: 'center' as const },
    { key: 'bStart', label: model.columns[3], width: 95, align: 'center' as const },
    { key: 'start', label: model.columns[2], width: 70, align: 'center' as const },
    { key: 'name', label: model.columns[1], width: 150, align: 'right' as const },
    { key: 'seq', label: model.columns[0], width: 50, align: 'center' as const },
  ];

  const colXs: number[] = [];
  let runX = marginX;
  for (const col of colDefs) {
    colXs.push(runX);
    runX += col.width;
  }

  const measureBidiWidth = (runs: { text: string; isLtr: boolean }[], size: number) =>
    runs.reduce((acc, r) => acc + (r.isLtr ? laFont : arFont).widthOfTextAtSize(r.text, size), 0);

  const drawCellText = (
    page: ReturnType<PDFDocument['addPage']>,
    text: string,
    x: number,
    y: number,
    w: number,
    h: number,
    size: number,
    align: 'center' | 'right',
    colorRgb: [number, number, number] = [0.1, 0.14, 0.2]
  ) => {
    const safe = (text ?? '').trim() || '—';
    let display = safe;
    let runs = splitBidiRuns(display);
    while (display.length > 1 && measureBidiWidth(runs, size) > w - 10) {
      display = display.slice(0, -1);
      runs = splitBidiRuns(display);
    }
    const tw = measureBidiWidth(runs, size);
    const ty = y + (h - size) / 2 + 2;

    if (runs.length === 1 && runs[0].isLtr) {
      const tx = align === 'center' ? x + Math.max(4, (w - tw) / 2) : x + Math.max(4, w - tw - 6);
      page.drawText(runs[0].text, {
        x: tx,
        y: ty,
        size,
        font: laFont,
        color: rgb(colorRgb[0], colorRgb[1], colorRgb[2]),
      });
      return;
    }

    // Place logical runs right-to-left within [x, x + w]
    const leftEdge = align === 'center' ? x + Math.max(4, (w - tw) / 2) : x + Math.max(4, w - tw - 6);
    let rightCursor = leftEdge + tw;
    for (const r of runs) {
      const f = r.isLtr ? laFont : arFont;
      const rw = f.widthOfTextAtSize(r.text, size);
      rightCursor -= rw;
      page.drawText(r.text, {
        x: rightCursor,
        y: ty,
        size,
        font: f,
        color: rgb(colorRgb[0], colorRgb[1], colorRgb[2]),
      });
    }
  };

  let page = pdfDoc.addPage([pageWidth, pageHeight]);
  let cursorY = pageHeight - 36;

  const drawPageHeader = () => {
    const draftTag = model.isDraft ? ' [غير نهائي]' : '';
    const titleStr = `${model.title}${draftTag}`;
    page.drawRectangle({
      x: marginX,
      y: cursorY - 26,
      width: usableWidth,
      height: 26,
      color: rgb(0.12, 0.16, 0.23),
    });
    drawCellText(page, titleStr, marginX, cursorY - 26, usableWidth, 26, 12, 'center', [1, 1, 1]);
    cursorY -= 28;

    const metaStr = `التاريخ: ${model.date} (${model.weekday}) · الشركة: ${model.companyName} · المشروع: ${model.projectName}`;
    page.drawRectangle({
      x: marginX,
      y: cursorY - 20,
      width: usableWidth,
      height: 20,
      color: rgb(0.2, 0.25, 0.33),
    });
    drawCellText(page, metaStr, marginX, cursorY - 20, usableWidth, 20, 9, 'center', [1, 1, 1]);
    cursorY -= 26;
  };

  const ensureSpace = (needed: number) => {
    if (cursorY - needed < 42) {
      page = pdfDoc.addPage([pageWidth, pageHeight]);
      cursorY = pageHeight - 36;
      drawPageHeader();
    }
  };

  drawPageHeader();

  for (const grp of model.groups) {
    ensureSpace(64);
    // Contractor group banner
    page.drawRectangle({
      x: marginX,
      y: cursorY - 22,
      width: usableWidth,
      height: 22,
      color: rgb(0.89, 0.91, 0.94),
      borderColor: rgb(0.75, 0.8, 0.86),
      borderWidth: 0.7,
    });
    drawCellText(page, grp.contractorName, marginX, cursorY - 22, usableWidth, 22, 10, 'center');
    cursorY -= 22;

    // Group column headers
    page.drawRectangle({
      x: marginX,
      y: cursorY - 20,
      width: usableWidth,
      height: 20,
      color: rgb(0.95, 0.96, 0.98),
      borderColor: rgb(0.8, 0.84, 0.88),
      borderWidth: 0.6,
    });
    colDefs.forEach((col, i) => {
      page.drawRectangle({
        x: colXs[i],
        y: cursorY - 20,
        width: col.width,
        height: 20,
        borderColor: rgb(0.8, 0.84, 0.88),
        borderWidth: 0.5,
      });
      drawCellText(page, col.label, colXs[i], cursorY - 20, col.width, 20, 8.5, 'center');
    });
    cursorY -= 20;

    for (let rIdx = 0; rIdx < grp.rows.length; rIdx++) {
      ensureSpace(22);
      const r = grp.rows[rIdx];
      const bg = rIdx % 2 === 1 ? rgb(0.97, 0.98, 0.99) : rgb(1, 1, 1);
      page.drawRectangle({
        x: marginX,
        y: cursorY - 20,
        width: usableWidth,
        height: 20,
        color: bg,
        borderColor: rgb(0.82, 0.85, 0.89),
        borderWidth: 0.5,
      });

      const cellMap: Record<string, string> = {
        seq: String(r.seq),
        name: r.equipmentName,
        start: r.startTime || '—',
        bStart: r.breakStart || '—',
        bEnd: r.breakEnd || '—',
        end: r.endTime || '—',
        net: r.netFormatted,
        notes: r.notes || r.workStateLabelAr,
      };

      colDefs.forEach((col, cIdx) => {
        page.drawRectangle({
          x: colXs[cIdx],
          y: cursorY - 20,
          width: col.width,
          height: 20,
          borderColor: rgb(0.82, 0.85, 0.89),
          borderWidth: 0.5,
        });
        drawCellText(
          page,
          cellMap[col.key] ?? '',
          colXs[cIdx],
          cursorY - 20,
          col.width,
          20,
          8.5,
          col.align
        );
      });
      cursorY -= 20;
    }
    cursorY -= 6;
  }

  ensureSpace(34);
  page.drawRectangle({
    x: marginX,
    y: cursorY - 24,
    width: usableWidth,
    height: 24,
    color: rgb(0.12, 0.16, 0.23),
  });
  const totalSummaryStr = `الإجمالي الكلي: ${model.totals.totalEquipment} آلية · عملت: ${model.totals.workedCount} · لم تعمل: ${model.totals.notWorkedCount} · لم يُسجَّل: ${model.totals.unsetCount} · صافي الساعات: ${model.totals.totalNetFormatted}`;
  drawCellText(page, totalSummaryStr, marginX, cursorY - 24, usableWidth, 24, 9.5, 'center', [1, 1, 1]);

  const pdfBytes = await pdfDoc.save();
  const buffer = Buffer.from(pdfBytes);
  const verification = await verifyEquipmentDailyPdf(model, buffer);
  return { buffer, verification };
}

export async function verifyEquipmentDailyPdf(
  model: EquipmentDailyReportModel,
  buffer: Buffer
): Promise<VerificationResult> {
  const errors: string[] = [];
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    verbosity: 0,
  });
  const doc = await loadingTask.promise;

  const pageTexts: string[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const pg = await doc.getPage(p);
    const tc = await pg.getTextContent();
    const items = tc.items
      .map((item) => ('str' in item ? item.str : ''))
      .filter(Boolean);
    pageTexts.push(normalizeExtractedText(items.join(' ')));
  }
  const fullText = normalizeExtractedText(pageTexts.join(' '));

  const checkContains = (token: string, label: string) => {
    const norm = normalizeExtractedText(token);
    if (!norm) return;
    const alt = swapPdfJsLamAlef(norm);
    const condensedFull = fullText.replace(/\s+/g, '');
    const condensedNorm = norm.replace(/\s+/g, '');
    const condensedAlt = alt.replace(/\s+/g, '');
    const found =
      fullText.includes(norm) ||
      fullText.includes(alt) ||
      condensedFull.includes(condensedNorm) ||
      condensedFull.includes(condensedAlt);
    if (!found) {
      errors.push(`عنصر مفقود في ملف PDF بعد إعادة القراءة: ${label} (${token})`);
    }
  };

  checkContains(model.title, 'عنوان النموذج');
  checkContains(model.date, 'تاريخ التقرير');
  if (model.isDraft) {
    checkContains('غير نهائي', 'وسم مسودة');
  }

  for (const grp of model.groups) {
    checkContains(grp.contractorName, 'اسم المقاول');
  }

  for (const r of model.rows) {
    checkContains(r.equipmentName, 'اسم الآلية');
    if (r.startTime) checkContains(r.startTime, `دخول ${r.equipmentName}`);
    if (r.endTime) checkContains(r.endTime, `خروج ${r.equipmentName}`);
    if (r.breakStart && r.breakStart !== '—') checkContains(r.breakStart, `استراحة ${r.equipmentName}`);
    if (r.breakEnd && r.breakEnd !== '—') checkContains(r.breakEnd, `نهاية استراحة ${r.equipmentName}`);
    checkContains(r.netFormatted, `صافي ${r.equipmentName}`);
    checkContains(r.notes || r.workStateLabelAr, `حالة/ملاحظات ${r.equipmentName}`);
  }

  checkContains(`${model.totals.totalEquipment}`, 'إجمالي عدد الآليات');
  checkContains('آلية', 'وحدة إجمالي الآليات');
  checkContains(model.totals.totalNetFormatted, 'إجمالي الساعات');

  const fingerprint = crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 16);
  return {
    verified: errors.length === 0,
    rowCount: model.rows.length,
    sheetNames: ['PDF'],
    fingerprint,
    errors,
  };
}

export async function generateEquipmentPeriodExcel(
  db: DatabaseState,
  period: EquipmentPeriodReportResult
): Promise<{ buffer: Buffer; verification: VerificationResult }> {
  const wb = new ExcelJS.Workbook();
  wb.creator = db.settings.companyName;

  const wsSum = wb.addWorksheet('ملخص الفترة للآليات', {
    views: [{ rightToLeft: true, state: 'frozen', ySplit: 3 }],
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1 },
  });
  wsSum.columns = [
    { width: 7 },
    { width: 24 },
    { width: 18 },
    { width: 22 },
    { width: 12 },
    { width: 12 },
    { width: 12 },
    { width: 16 },
    { width: 16 },
    { width: 32 },
  ];
  wsSum.mergeCells('A1:J1');
  wsSum.getCell('A1').value = sanitizeExcelCell(
    `${db.settings.companyName} — تقرير فترة الآليات (${period.from} إلى ${period.to})`
  );
  wsSum.getCell('A1').font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFF' } };
  wsSum.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SLATE_HEADER_BG } };
  wsSum.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' };
  wsSum.getRow(1).height = 34;

  wsSum.getRow(3).values = [
    'م',
    'الآلية',
    'النوع',
    'المقاول',
    'أيام العمل',
    'أيام عدم العمل',
    'لم يُسجَّل',
    'مجموع الساعات',
    'المتوسط / يوم عمل',
    'تفصيل أسباب عدم العمل',
  ];
  wsSum.getRow(3).height = 24;
  for (let c = 1; c <= 10; c++) {
    const cell = wsSum.getRow(3).getCell(c);
    cell.font = { name: 'Calibri', size: 10, bold: true };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SLATE_LIGHT_BG } };
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
  }

  period.summaries.forEach((s, idx) => {
    const reasonsStr =
      Object.entries(s.reasonsBreakdown)
        .map(([k, v]) => `${k}: ${v}`)
        .join(' · ') || '—';
    const r = wsSum.getRow(4 + idx);
    r.height = 22;
    r.values = [
      idx + 1,
      sanitizeExcelCell(s.equipmentName),
      sanitizeExcelCell(s.equipmentClass),
      sanitizeExcelCell(s.contractorName),
      s.workedDays,
      s.notWorkedDays,
      s.unsetDays,
      sanitizeExcelCell(s.totalNetFormatted),
      sanitizeExcelCell(formatDuration(s.avgMinutesPerWorkedDay)),
      sanitizeExcelCell(reasonsStr),
    ];
  });

  const wsLog = wb.addWorksheet('السجل اليومي المفصل', {
    views: [{ rightToLeft: true, state: 'frozen', ySplit: 2 }],
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1 },
  });
  wsLog.columns = [
    { width: 13 },
    { width: 12 },
    { width: 22 },
    { width: 20 },
    { width: 18 },
    { width: 10 },
    { width: 14 },
    { width: 12 },
    { width: 10 },
    { width: 14 },
    { width: 28 },
  ];
  wsLog.mergeCells('A1:K1');
  wsLog.getCell('A1').value = sanitizeExcelCell(
    `التفصيل اليومي لكل آلية (${period.from} إلى ${period.to})`
  );
  wsLog.getCell('A1').font = { name: 'Calibri', size: 12, bold: true, color: { argb: 'FFFFFF' } };
  wsLog.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SLATE_HEADER_BG } };
  wsLog.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' };
  wsLog.getRow(1).height = 30;

  wsLog.getRow(2).values = [
    'التاريخ',
    'اليوم',
    'الآلية',
    'المقاول',
    'الحالة',
    'دخول',
    'بدء استراحة',
    'نهاية استراحة',
    'خروج',
    'الصافي',
    'ملاحظات',
  ];
  wsLog.getRow(2).height = 24;

  period.entries.forEach((e, idx) => {
    const r = wsLog.getRow(3 + idx);
    r.height = 20;
    r.values = [
      e.date,
      e.weekday,
      sanitizeExcelCell(e.equipmentName),
      sanitizeExcelCell(e.contractorName),
      sanitizeExcelCell(e.workStateLabelAr),
      sanitizeExcelCell(e.startTime || '—'),
      sanitizeExcelCell(e.breakStart || '—'),
      sanitizeExcelCell(e.breakEnd || '—'),
      sanitizeExcelCell(e.endTime || '—'),
      sanitizeExcelCell(e.netFormatted),
      sanitizeExcelCell(e.notes || ''),
    ];
  });

  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  const checkWb = new ExcelJS.Workbook();
  await checkWb.xlsx.load(buffer as unknown as ArrayBuffer);
  const errors: string[] = [];
  const checkLogSheet = checkWb.getWorksheet('السجل اليومي المفصل');
  const readCount = checkLogSheet ? Math.max(0, checkLogSheet.rowCount - 2) : 0;
  if (readCount !== period.entries.length) {
    errors.push(`عدد سجلات التفصيل (${readCount}) لا يطابق النموذج (${period.entries.length})`);
  }

  const fingerprint = crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 16);
  return {
    buffer,
    verification: {
      verified: errors.length === 0,
      rowCount: period.entries.length,
      sheetNames: ['ملخص الفترة للآليات', 'السجل اليومي المفصل'],
      fingerprint,
      errors,
    },
  };
}

export async function generateEquipmentTimesheetExcel(
  db: DatabaseState,
  date: string
): Promise<{ buffer: Buffer; verification: VerificationResult }> {
  const model = buildDayEquipmentModel(db, date);
  return generateEquipmentDailyExcel(model);
}

