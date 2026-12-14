import ExcelJS from 'exceljs';
import type {
  ReportColumnDataType,
  ReportDataset,
  ReportGroupedSection,
  ReportTableColumn,
} from './types';

export const ARABIC_CHAR_RE = /[\u0600-\u06FF]/;
const DATE_ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_24H_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DURATION_HHMM_RE = /^(\d+):([0-5]\d)$/;

/**
 * Restrained executive color palette — clean light/white print-ready surface
 * with dark slate headings and subtle violet accent consistent with ASIK UI.
 */
export const EXCEL_THEME = {
  fontFamily: 'Arial',
  slateDark: 'FF0F172A',
  slateHeaderBg: 'FF1E293B',
  slateSubheading: 'FF334155',
  slateMuted: 'FF475569',
  violetAccent: 'FF4C1D95',
  violetBorder: 'FF7C3AED',
  violetSoftBg: 'FFF5F3FF',
  violetSoftBorder: 'FFDDD6FE',
  sectionBg: 'FFF1F5F9',
  zebraBg: 'FFF8FAFC',
  white: 'FFFFFFFF',
  borderLight: 'FFE2E8F0',
  borderMedium: 'FFCBD5E1',
  errorText: 'FFB91C1C',
  warningText: 'FFB45309',
  successText: 'FF15803D',
} as const;

export function sanitizeSheetName(name: string): string {
  const cleaned = name.replace(/[*?:\\/[\]]/g, '-').trim();
  return (cleaned || 'Report').slice(0, 31);
}

/**
 * Configures workbook metadata properties cleanly.
 */
export function applyWorkbookTheme(
  workbook: ExcelJS.Workbook,
  dataset: Pick<ReportDataset, 'companyName' | 'preparedBy' | 'title' | 'projectName'>
): void {
  const now = new Date();
  workbook.creator = dataset.companyName;
  workbook.lastModifiedBy = dataset.preparedBy;
  workbook.company = dataset.companyName;
  workbook.title = dataset.title;
  workbook.subject = dataset.projectName;
  workbook.created = now;
  workbook.modified = now;
}

/**
 * Configures worksheet RTL/LTR view, gridlines, and optional frozen header row.
 */
export function configureWorksheetRTL(
  sheet: ExcelJS.Worksheet,
  isRtl: boolean,
  frozenHeaderRow?: number
): void {
  sheet.views = [
    {
      state: frozenHeaderRow && frozenHeaderRow > 0 ? 'frozen' : 'normal',
      ...(frozenHeaderRow && frozenHeaderRow > 0 ? { ySplit: frozenHeaderRow } : {}),
      rightToLeft: isRtl,
      showGridLines: true,
    },
  ];
}

/**
 * Writes a real Excel Date value (UTC midnight) with dd/mm/yyyy format if valid ISO date.
 * Returns true if formatted as a native Excel Date.
 */
export function applyDateFormatting(
  cell: ExcelJS.Cell,
  rawValue: string | number | Date
): boolean {
  if (rawValue instanceof Date && !Number.isNaN(rawValue.getTime())) {
    cell.value = rawValue;
    cell.numFmt = 'dd/mm/yyyy';
    return true;
  }
  if (typeof rawValue === 'string') {
    const m = rawValue.trim().match(DATE_ISO_RE);
    if (m) {
      const y = Number(m[1]);
      const mon = Number(m[2]);
      const d = Number(m[3]);
      const utc = new Date(Date.UTC(y, mon - 1, d));
      if (
        utc.getUTCFullYear() === y &&
        utc.getUTCMonth() === mon - 1 &&
        utc.getUTCDate() === d
      ) {
        cell.value = utc;
        cell.numFmt = 'dd/mm/yyyy';
        return true;
      }
    }
  }
  return false;
}

/**
 * Writes an Excel 24-hour time fractional value with hh:mm format if valid HH:MM.
 * Returns true if formatted as native Excel time.
 */
export function applyTimeFormatting(
  cell: ExcelJS.Cell,
  rawValue: string | number
): boolean {
  if (typeof rawValue === 'string') {
    const m = rawValue.trim().match(TIME_24H_RE);
    if (m) {
      const mins = Number(m[1]) * 60 + Number(m[2]);
      cell.value = mins / 1440;
      cell.numFmt = 'hh:mm';
      return true;
    }
  }
  return false;
}

/**
 * Writes an Excel elapsed duration fractional value with [h]:mm format (supports >24h!).
 * Accepts integer minutes OR "HH:MM" strings (e.g. "08:30", "27:45").
 */
export function applyDurationFormatting(
  cell: ExcelJS.Cell,
  rawValue: string | number
): boolean {
  if (typeof rawValue === 'number' && Number.isFinite(rawValue) && rawValue >= 0) {
    cell.value = rawValue / 1440;
    cell.numFmt = '[h]:mm';
    return true;
  }
  if (typeof rawValue === 'string') {
    const m = rawValue.trim().match(DURATION_HHMM_RE);
    if (m) {
      const mins = Number(m[1]) * 60 + Number(m[2]);
      cell.value = mins / 1440;
      cell.numFmt = '[h]:mm';
      return true;
    }
  }
  return false;
}

/**
 * Determines content-aware horizontal alignment:
 * - Arabic text -> right
 * - English text -> left
 * - Dates, times, durations, serial numbers, short statuses -> center
 * - Numbers / decimals -> right (unless explicitly centered)
 */
export function applyContentAwareAlignment(params: {
  rawValue: string | number | Date | null | undefined;
  column: ReportTableColumn;
  isRtl: boolean;
  formattedAsDateOrTimeOrDuration?: boolean;
}): 'left' | 'center' | 'right' {
  const { rawValue, column, isRtl, formattedAsDateOrTimeOrDuration } = params;
  const dt: ReportColumnDataType | undefined = column.dataType;

  if (
    dt === 'date' ||
    dt === 'time' ||
    dt === 'seq' ||
    dt === 'status' ||
    dt === 'duration_minutes' ||
    formattedAsDateOrTimeOrDuration
  ) {
    return column.align || 'center';
  }

  if (dt === 'integer' || dt === 'decimal' || column.isNumeric) {
    return column.align || 'right';
  }

  const str =
    rawValue === null || rawValue === undefined
      ? ''
      : rawValue instanceof Date
        ? ''
        : String(rawValue);

  if (ARABIC_CHAR_RE.test(str)) {
    return 'right';
  }

  if (column.align) {
    // If column says 'right' in an Arabic RTL sheet for a field like driverName,
    // allow English text in non-arabic_text columns to left-align cleanly unless short dash
    if (str && str !== '—' && column.align === 'right' && dt !== 'arabic_text') {
      return isRtl && !/[A-Za-z]/.test(str) ? 'right' : 'left';
    }
    return column.align;
  }

  if (typeof rawValue === 'number') {
    return 'right';
  }

  if (str && /[A-Za-z]/.test(str)) {
    return 'left';
  }

  return isRtl ? 'right' : 'left';
}

function measureVisualLength(val: unknown): number {
  if (val === undefined || val === null) return 0;
  const str = String(val);
  if (!str) return 0;
  let longestLine = 0;
  for (const line of str.split('\n')) {
    // Arabic glyphs take slightly wider advance width in Arial
    const arabicBonus = ARABIC_CHAR_RE.test(line) ? Math.ceil(line.length * 0.16) : 0;
    const visual = line.length + arabicBonus;
    if (visual > longestLine) longestLine = visual;
  }
  return longestLine;
}

/**
 * Calculates content-aware column widths with explicit minimum and maximum bounds.
 */
export function calculateColumnWidths(
  columns: ReportTableColumn[],
  rows: Array<Record<string, string | number>>,
  totalsRow?: Record<string, string | number>,
  minBound = 10,
  maxBound = 52
): number[] {
  return columns.map((c) => {
    const headerLen = measureVisualLength(c.header) + 3; // extra room for bold header & filter dropdown
    let maxLen = Math.max(headerLen, c.width || 10);

    if (c.dataType === 'date') maxLen = Math.max(maxLen, 13);
    if (c.dataType === 'time') maxLen = Math.max(maxLen, 10);
    if (c.dataType === 'duration_minutes') maxLen = Math.max(maxLen, 12);

    for (const r of rows) {
      const len = measureVisualLength(r[c.key]);
      if (len > maxLen) maxLen = len;
    }

    if (totalsRow && totalsRow[c.key] !== undefined) {
      const tLen = measureVisualLength(totalsRow[c.key]);
      if (tLen > maxLen) maxLen = tLen;
    }

    return Math.min(maxBound, Math.max(minBound, maxLen + 3));
  });
}

export function estimateRowHeight(
  values: Array<string | number | Date | undefined | null>,
  colWidths: number[],
  baseHeight = 22
): number {
  let maxLines = 1;
  values.forEach((v, idx) => {
    if (v === undefined || v === null || v instanceof Date) return;
    const str = String(v);
    if (!str) return;
    const width = Math.max(8, (colWidths[idx] ?? 18) - 2);
    const hasArabic = ARABIC_CHAR_RE.test(str);
    const effectiveWidth = hasArabic ? Math.max(6, Math.floor(width * 0.85)) : width;
    const lines = str
      .split('\n')
      .reduce((acc, seg) => acc + Math.max(1, Math.ceil(seg.length / effectiveWidth)), 0);
    if (lines > maxLines) maxLines = lines;
  });
  return Math.min(96, Math.max(baseHeight, maxLines * 15 + 7));
}

/**
 * Writes the unified corporate report header block (Company, Title, Metadata, Summary strip).
 * Returns the row index where the next content section should begin.
 */
export function applyReportHeader(
  sheet: ExcelJS.Worksheet,
  dataset: ReportDataset,
  lastColLetter: string,
  isRtl: boolean,
  customTitle?: string
): number {
  const alignHoriz: 'left' | 'right' = isRtl ? 'right' : 'left';

  sheet.mergeCells(`A1:${lastColLetter}1`);
  const c1 = sheet.getCell('A1');
  c1.value = `${dataset.companyName} — ${dataset.projectName}`;
  c1.font = {
    name: EXCEL_THEME.fontFamily,
    bold: true,
    size: 13,
    color: { argb: EXCEL_THEME.slateDark },
  };
  c1.alignment = { vertical: 'middle', horizontal: alignHoriz };
  sheet.getRow(1).height = 24;

  sheet.mergeCells(`A2:${lastColLetter}2`);
  const c2 = sheet.getCell('A2');
  const titleText = customTitle || dataset.title;
  c2.value = dataset.subtitle
    ? `${titleText} — ${dataset.subtitle}`
    : `${titleText} (${dataset.shiftName})`;
  c2.font = {
    name: EXCEL_THEME.fontFamily,
    bold: true,
    size: 11,
    color: { argb: EXCEL_THEME.violetAccent },
  };
  c2.alignment = { vertical: 'middle', horizontal: alignHoriz, wrapText: true };
  sheet.getRow(2).height = 22;

  const dateText =
    dataset.dateRangeEnd && dataset.dateRangeEnd !== dataset.operationalDate
      ? `${dataset.operationalDate} to ${dataset.dateRangeEnd}`
      : dataset.operationalDate;
  sheet.mergeCells(`A3:${lastColLetter}3`);
  const c3 = sheet.getCell('A3');
  c3.value = `Period / Date: ${dateText}   |   Generated: ${dataset.generatedAtText}   |   Prepared By: ${dataset.preparedBy}${
    dataset.filterSummary ? `   |   Filters: ${dataset.filterSummary}` : ''
  }`;
  c3.font = {
    name: EXCEL_THEME.fontFamily,
    size: 9.5,
    color: { argb: EXCEL_THEME.slateMuted },
  };
  c3.alignment = { vertical: 'middle', horizontal: alignHoriz, wrapText: true };
  sheet.getRow(3).height = 22;

  let nextRow = 5;
  if (dataset.summaryPairs.length > 0 && !customTitle) {
    sheet.mergeCells(`A4:${lastColLetter}4`);
    const c4 = sheet.getCell('A4');
    c4.value = dataset.summaryPairs.map((p) => `${p.label}: ${p.value}`).join('   ·   ');
    c4.font = {
      name: EXCEL_THEME.fontFamily,
      size: 9.5,
      bold: true,
      color: { argb: EXCEL_THEME.violetAccent },
    };
    c4.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: EXCEL_THEME.violetSoftBg },
    };
    c4.border = {
      top: { style: 'thin', color: { argb: EXCEL_THEME.violetSoftBorder } },
      bottom: { style: 'thin', color: { argb: EXCEL_THEME.violetSoftBorder } },
      left: { style: 'thin', color: { argb: EXCEL_THEME.violetSoftBorder } },
      right: { style: 'thin', color: { argb: EXCEL_THEME.violetSoftBorder } },
    };
    c4.alignment = { vertical: 'middle', horizontal: alignHoriz, wrapText: true };
    sheet.getRow(4).height = 24;
    nextRow = 6;
  }

  return nextRow;
}

/**
 * Applies a subtle visual section title row above tables or report blocks.
 */
export function applySectionHeader(
  sheet: ExcelJS.Worksheet,
  rowNumber: number,
  title: string,
  lastColLetter: string,
  isRtl: boolean
): number {
  const row = sheet.getRow(rowNumber);
  row.getCell(1).value = title;
  sheet.mergeCells(`A${rowNumber}:${lastColLetter}${rowNumber}`);
  const cell = row.getCell(1);
  cell.font = {
    name: EXCEL_THEME.fontFamily,
    bold: true,
    size: 10.5,
    color: { argb: EXCEL_THEME.slateDark },
  };
  cell.alignment = {
    vertical: 'middle',
    horizontal: isRtl || ARABIC_CHAR_RE.test(title) ? 'right' : 'left',
  };
  row.height = 22;
  return rowNumber + 1;
}

function writeTypedCellValue(
  cell: ExcelJS.Cell,
  rawVal: string | number | undefined | null,
  col: ReportTableColumn
): boolean {
  if (rawVal === undefined || rawVal === null || rawVal === '') {
    cell.value = '';
    return false;
  }

  if (col.dataType === 'date') {
    if (applyDateFormatting(cell, rawVal)) return true;
    cell.value = rawVal;
    return false;
  }

  if (col.dataType === 'time') {
    if (applyTimeFormatting(cell, rawVal)) return true;
    cell.value = rawVal;
    return false;
  }

  if (col.dataType === 'duration_minutes') {
    if (applyDurationFormatting(cell, rawVal)) return true;
    cell.value = rawVal;
    return false;
  }

  if (
    (col.dataType === 'integer' || col.dataType === 'decimal' || col.dataType === 'seq' || col.isNumeric) &&
    typeof rawVal === 'number'
  ) {
    cell.value = rawVal;
    cell.numFmt = col.numberFormat || (col.dataType === 'decimal' ? '0.00' : '#,##0');
    return false;
  }

  cell.value = rawVal;
  if (col.numberFormat && typeof rawVal === 'number') {
    cell.numFmt = col.numberFormat;
  }
  return false;
}

/**
 * Renders a complete structured table with header, typed cells, content-aware alignment,
 * grouped banners (optional), zebra striping, and live SUM totals.
 */
export function applyTableStyles(params: {
  sheet: ExcelJS.Worksheet;
  startRow: number;
  columns: ReportTableColumn[];
  rows: Array<Record<string, string | number>>;
  groupedSections?: ReportGroupedSection[];
  totalsRow?: Record<string, string | number>;
  sumColumnKeys?: string[];
  emptyMessage?: string;
  isRtl: boolean;
}): {
  headerRowNumber: number;
  lastDataRowNumber: number;
  nextRowNumber: number;
  colWidths: number[];
} {
  const { sheet, columns, rows, groupedSections, totalsRow, sumColumnKeys, isRtl } = params;
  const colCount = Math.max(1, columns.length);
  const lastColLetter = sheet.getColumn(colCount).letter;

  const allRowsForWidth =
    groupedSections && groupedSections.length > 0
      ? groupedSections.flatMap((s) => s.rows)
      : rows;
  const colWidths = calculateColumnWidths(columns, allRowsForWidth, totalsRow);

  const headerRow = sheet.getRow(params.startRow);
  headerRow.values = columns.map((c) => c.header);
  headerRow.height = 25;
  headerRow.eachCell((cell, colNumber) => {
    const col = columns[colNumber - 1];
    cell.font = {
      name: EXCEL_THEME.fontFamily,
      bold: true,
      color: { argb: EXCEL_THEME.white },
      size: 10,
    };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: EXCEL_THEME.slateDark },
    };
    cell.border = {
      top: { style: 'thin', color: { argb: EXCEL_THEME.slateDark } },
      bottom: { style: 'medium', color: { argb: EXCEL_THEME.violetAccent } },
      left: { style: 'thin', color: { argb: EXCEL_THEME.slateSubheading } },
      right: { style: 'thin', color: { argb: EXCEL_THEME.slateSubheading } },
    };
    cell.alignment = {
      vertical: 'middle',
      horizontal:
        col?.align ||
        (col?.dataType === 'date' ||
        col?.dataType === 'time' ||
        col?.dataType === 'seq' ||
        col?.dataType === 'status' ||
        col?.dataType === 'duration_minutes'
          ? 'center'
          : col?.isNumeric
            ? 'right'
            : isRtl || ARABIC_CHAR_RE.test(col?.header || '')
              ? 'right'
              : 'left'),
      wrapText: true,
    };
  });

  let cursor = params.startRow + 1;
  const firstDataRowNumber = cursor;

  const writeDataRow = (row: Record<string, string | number>, idx: number) => {
    const excelRow = sheet.getRow(cursor);
    const rawValues = columns.map((c) => row[c.key]);
    excelRow.height = estimateRowHeight(rawValues, colWidths, 21);

    columns.forEach((col, colIdx) => {
      const cell = excelRow.getCell(colIdx + 1);
      const rawVal = row[col.key];
      const formattedTyped = writeTypedCellValue(cell, rawVal, col);

      cell.font = {
        name: EXCEL_THEME.fontFamily,
        size: 10,
        color: { argb: EXCEL_THEME.slateDark },
      };
      cell.border = {
        top: { style: 'thin', color: { argb: EXCEL_THEME.borderLight } },
        bottom: { style: 'thin', color: { argb: EXCEL_THEME.borderLight } },
        left: { style: 'thin', color: { argb: EXCEL_THEME.borderLight } },
        right: { style: 'thin', color: { argb: EXCEL_THEME.borderLight } },
      };
      if (idx % 2 === 1) {
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: EXCEL_THEME.zebraBg },
        };
      }
      cell.alignment = {
        vertical: 'middle',
        horizontal: applyContentAwareAlignment({
          rawValue: rawVal,
          column: col,
          isRtl,
          formattedAsDateOrTimeOrDuration: formattedTyped,
        }),
        wrapText: true,
      };
    });
    cursor++;
  };

  if (groupedSections && groupedSections.length > 0) {
    groupedSections.forEach((sec) => {
      const bannerRow = sheet.getRow(cursor);
      bannerRow.getCell(1).value = `${sec.title} (${sec.rows.length})`;
      bannerRow.height = 23;
      sheet.mergeCells(`A${cursor}:${lastColLetter}${cursor}`);
      const cell = bannerRow.getCell(1);
      cell.font = {
        name: EXCEL_THEME.fontFamily,
        bold: true,
        size: 10.5,
        color: { argb: EXCEL_THEME.slateDark },
      };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: EXCEL_THEME.sectionBg },
      };
      cell.border = {
        top: { style: 'thin', color: { argb: EXCEL_THEME.borderMedium } },
        bottom: { style: 'thin', color: { argb: EXCEL_THEME.borderMedium } },
        left: { style: 'thin', color: { argb: EXCEL_THEME.borderMedium } },
        right: { style: 'thin', color: { argb: EXCEL_THEME.borderMedium } },
      };
      cell.alignment = {
        vertical: 'middle',
        horizontal: isRtl || ARABIC_CHAR_RE.test(sec.title) ? 'right' : 'left',
      };
      cursor++;
      sec.rows.forEach((row, rIdx) => writeDataRow(row, rIdx));
    });
  } else if (rows.length === 0) {
    const emptyRow = sheet.getRow(cursor);
    emptyRow.getCell(1).value =
      params.emptyMessage || 'No records found for this selection.';
    emptyRow.height = 28;
    sheet.mergeCells(`A${cursor}:${lastColLetter}${cursor}`);
    const cell = emptyRow.getCell(1);
    cell.font = {
      name: EXCEL_THEME.fontFamily,
      italic: true,
      size: 10,
      color: { argb: EXCEL_THEME.slateMuted },
    };
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
    cell.border = {
      top: { style: 'thin', color: { argb: EXCEL_THEME.borderLight } },
      bottom: { style: 'thin', color: { argb: EXCEL_THEME.borderLight } },
      left: { style: 'thin', color: { argb: EXCEL_THEME.borderLight } },
      right: { style: 'thin', color: { argb: EXCEL_THEME.borderLight } },
    };
    cursor++;
  } else {
    rows.forEach((row, idx) => writeDataRow(row, idx));
  }

  const lastDataRowNumber = Math.max(params.startRow, cursor - 1);

  if (totalsRow) {
    const tRow = sheet.getRow(cursor);
    const totalValues = columns.map((c) => totalsRow[c.key]);
    tRow.height = Math.max(24, estimateRowHeight(totalValues, colWidths, 24));

    columns.forEach((col, colIdx) => {
      const cell = tRow.getCell(colIdx + 1);
      const rawTotal = totalsRow[col.key];
      const shouldUseSumFormula =
        Boolean(sumColumnKeys?.includes(col.key)) &&
        rows.length > 0 &&
        (!groupedSections || groupedSections.length === 0) &&
        typeof rawTotal === 'number';

      let formattedTyped = false;
      if (shouldUseSumFormula) {
        const colLetter = sheet.getColumn(colIdx + 1).letter;
        cell.value = {
          formula: `SUM(${colLetter}${firstDataRowNumber}:${colLetter}${lastDataRowNumber})`,
          result: rawTotal as number,
        };
        if (col.numberFormat) cell.numFmt = col.numberFormat;
      } else if (col.dataType === 'duration_minutes') {
        formattedTyped = applyDurationFormatting(cell, rawTotal ?? '');
        if (!formattedTyped) cell.value = rawTotal ?? '';
      } else {
        cell.value = rawTotal === undefined || rawTotal === null ? '' : rawTotal;
        if (col.numberFormat && typeof rawTotal === 'number') {
          cell.numFmt = col.numberFormat;
        }
      }

      cell.font = {
        name: EXCEL_THEME.fontFamily,
        bold: true,
        size: 10,
        color: { argb: EXCEL_THEME.slateDark },
      };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: EXCEL_THEME.violetSoftBg },
      };
      cell.border = {
        top: { style: 'medium', color: { argb: EXCEL_THEME.violetBorder } },
        bottom: { style: 'medium', color: { argb: EXCEL_THEME.violetBorder } },
        left: { style: 'thin', color: { argb: EXCEL_THEME.borderLight } },
        right: { style: 'thin', color: { argb: EXCEL_THEME.borderLight } },
      };
      cell.alignment = {
        vertical: 'middle',
        horizontal: applyContentAwareAlignment({
          rawValue: rawTotal,
          column: col,
          isRtl,
          formattedAsDateOrTimeOrDuration: formattedTyped,
        }),
        wrapText: true,
      };
    });
    cursor++;
  }

  return {
    headerRowNumber: params.startRow,
    lastDataRowNumber,
    nextRowNumber: cursor,
    colWidths,
  };
}

/**
 * Configures column widths, A4 print layout, margins, horizontal centering, and repeated print header row.
 */
export function configurePrintLayout(
  sheet: ExcelJS.Worksheet,
  colWidths: number[],
  headerRowNumber: number,
  columnCount: number
): void {
  colWidths.forEach((w, idx) => {
    sheet.getColumn(idx + 1).width = w;
  });
  const lastColLetter = sheet.getColumn(Math.max(1, columnCount)).letter;
  const lastRow = Math.max(headerRowNumber, sheet.rowCount);

  sheet.pageSetup = {
    paperSize: 9, // A4
    orientation: columnCount > 6 ? 'landscape' : 'portrait',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    horizontalCentered: true,
    printTitlesRow: `${headerRowNumber}:${headerRowNumber}`,
    printArea: `A1:${lastColLetter}${lastRow}`,
    margins: {
      left: 0.35,
      right: 0.35,
      top: 0.5,
      bottom: 0.5,
      header: 0.25,
      footer: 0.25,
    },
  };
}

/**
 * Audits workbook sheets, column widths, formulas, and numeric cell integrity prior to serialization.
 */
export function validateWorkbookStructure(workbook: ExcelJS.Workbook): void {
  if (!workbook.worksheets || workbook.worksheets.length === 0) {
    throw new Error('Workbook validation failed: no worksheets were generated.');
  }

  for (const sheet of workbook.worksheets) {
    if (sheet.columnCount < 1 || sheet.rowCount < 1) {
      throw new Error(
        `Workbook validation failed: worksheet "${sheet.name}" is empty.`
      );
    }

    sheet.columns.forEach((col, idx) => {
      if (col.width !== undefined && (!Number.isFinite(col.width) || col.width <= 0)) {
        throw new Error(
          `Workbook validation failed: column ${idx + 1} on "${sheet.name}" has invalid width ${col.width}.`
        );
      }
    });

    sheet.eachRow((row, rowNumber) => {
      row.eachCell((cell, colNumber) => {
        if (typeof cell.value === 'number' && !Number.isFinite(cell.value)) {
          throw new Error(
            `Workbook validation failed: non-finite number at ${sheet.name}!R${rowNumber}C${colNumber}.`
          );
        }
        if (
          typeof cell.value === 'object' &&
          cell.value !== null &&
          'formula' in cell.value
        ) {
          const formulaObj = cell.value as { formula?: string };
          if (!formulaObj.formula || !formulaObj.formula.trim()) {
            throw new Error(
              `Workbook validation failed: empty formula at ${sheet.name}!R${rowNumber}C${colNumber}.`
            );
          }
        }
      });
    });
  }
}
