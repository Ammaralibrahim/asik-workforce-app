import ExcelJS from 'exceljs';
import type { ReportDataset } from './types';
import {
  EXCEL_THEME,
  applyReportHeader,
  applySectionHeader,
  applyTableStyles,
  applyWorkbookTheme,
  configurePrintLayout,
  configureWorksheetRTL,
  sanitizeSheetName,
  validateWorkbookStructure,
} from './excel-style-system';

function appendSignaturesAndNotes(
  sheet: ExcelJS.Worksheet,
  dataset: ReportDataset,
  startRow: number,
  lastColLetter: string,
  isRtl: boolean
): number {
  let cursor = startRow;
  if (dataset.notes) {
    cursor++;
    const nRow = sheet.getRow(cursor);
    nRow.getCell(1).value = `Notes: ${dataset.notes}`;
    sheet.mergeCells(`A${cursor}:${lastColLetter}${cursor}`);
    nRow.getCell(1).font = {
      name: EXCEL_THEME.fontFamily,
      italic: true,
      size: 9.5,
      color: { argb: EXCEL_THEME.slateMuted },
    };
    nRow.getCell(1).alignment = {
      vertical: 'middle',
      horizontal: isRtl ? 'right' : 'left',
      wrapText: true,
    };
    nRow.height = 22;
    cursor++;
  }

  if (dataset.includeSignatures) {
    cursor++;
    const sigRow = sheet.getRow(cursor);
    sigRow.values = [
      `Prepared By: ${dataset.preparedBy || '—'}`,
      '',
      `Reviewed By: ${dataset.reviewedBy || 'Pending'}`,
      '',
      `Approved By: ${dataset.approvedBy || 'Pending'}`,
    ];
    sigRow.font = {
      name: EXCEL_THEME.fontFamily,
      bold: true,
      size: 10,
      color: { argb: EXCEL_THEME.slateDark },
    };
    sigRow.height = 24;
    cursor++;
  }
  return cursor;
}

/**
 * Generates a verified, standards-compliant Open XML (.xlsx) workbook buffer
 * using the centralized Excel Formatting & Template System.
 */
export async function renderDatasetToExcelBuffer(
  dataset: ReportDataset
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  applyWorkbookTheme(workbook, dataset);

  const isRtl = Boolean(dataset.rtl);

  if (dataset.groupSummary) {
    // Sheet 1: Executive Summary + Group/Monthly Breakdown + Exceptions
    const summarySheetName = sanitizeSheetName(
      dataset.summarySheetName || 'Daily Summary'
    );
    const summarySheet = workbook.addWorksheet(summarySheetName);
    configureWorksheetRTL(summarySheet, isRtl);

    const summaryCols = dataset.groupSummary.columns;
    const summaryColCount = Math.max(3, summaryCols.length);
    const summaryLastCol = summarySheet.getColumn(summaryColCount).letter;

    let cursor = applyReportHeader(
      summarySheet,
      dataset,
      summaryLastCol,
      isRtl,
      `${dataset.title} — Executive Summary`
    );

    cursor = applySectionHeader(
      summarySheet,
      cursor,
      'Executive Summary',
      summaryLastCol,
      isRtl
    );

    const execTable = applyTableStyles({
      sheet: summarySheet,
      startRow: cursor,
      columns: [
        { key: 'label', header: 'Operational Indicator', width: 28, dataType: 'text' },
        { key: 'value', header: 'Value', width: 18, align: 'center', dataType: 'status' },
        {
          key: 'description',
          header: 'Definition / Calculation Basis',
          width: 50,
          dataType: 'text',
        },
      ],
      rows: dataset.summaryPairs.map((p) => ({
        label: p.label,
        value: p.value,
        description: p.description || '',
      })),
      isRtl,
    });
    cursor = execTable.nextRowNumber + 1;

    cursor = applySectionHeader(
      summarySheet,
      cursor,
      dataset.groupSummary.title,
      summaryLastCol,
      isRtl
    );

    const grpTable = applyTableStyles({
      sheet: summarySheet,
      startRow: cursor,
      columns: dataset.groupSummary.columns,
      rows: dataset.groupSummary.rows,
      totalsRow: dataset.groupSummary.totalsRow,
      sumColumnKeys: dataset.groupSummary.sumColumnKeys,
      emptyMessage: 'No summary groups recorded for this selection.',
      isRtl,
    });
    cursor = grpTable.nextRowNumber + 1;

    const actionableExceptions = (dataset.exceptions || []).filter(
      (e) => e.severity !== 'info'
    );
    let excWidths: number[] = [];

    if (actionableExceptions.length > 0) {
      cursor = applySectionHeader(
        summarySheet,
        cursor,
        'Exceptions & Attention Items',
        summaryLastCol,
        isRtl
      );

      const excRows = actionableExceptions.map((e) => ({
        severity: e.severity === 'blocking' ? 'ACTION REQUIRED' : 'ATTENTION',
        title: e.title,
        detail: e.detail,
      }));

      const excTable = applyTableStyles({
        sheet: summarySheet,
        startRow: cursor,
        columns: [
          {
            key: 'severity',
            header: 'Priority',
            width: 16,
            align: 'center',
            dataType: 'status',
          },
          { key: 'title', header: 'Issue', width: 28, dataType: 'text' },
          { key: 'detail', header: 'Details', width: 52, dataType: 'text' },
        ],
        rows: excRows,
        isRtl,
      });
      excWidths = excTable.colWidths;
      cursor = excTable.nextRowNumber;
    }

    appendSignaturesAndNotes(summarySheet, dataset, cursor, summaryLastCol, isRtl);

    const summaryWidths = Array.from({ length: summaryColCount }, (_, idx) =>
      Math.max(
        grpTable.colWidths[idx] ?? summaryCols[idx]?.width ?? 14,
        execTable.colWidths[idx] ?? 12,
        excWidths[idx] ?? 12
      )
    );
    configurePrintLayout(
      summarySheet,
      summaryWidths,
      grpTable.headerRowNumber,
      summaryColCount
    );

    // Sheet 2: Detail Table (with Freeze Panes & AutoFilter)
    const detailSheetName = sanitizeSheetName(
      dataset.detailSheetName || dataset.title
    );
    const detailSheet = workbook.addWorksheet(detailSheetName);
    const detailColCount = Math.max(1, dataset.columns.length);
    const detailLastCol = detailSheet.getColumn(detailColCount).letter;

    const detailStartRow = applyReportHeader(
      detailSheet,
      dataset,
      detailLastCol,
      isRtl
    );
    const detailTable = applyTableStyles({
      sheet: detailSheet,
      startRow: detailStartRow,
      columns: dataset.columns,
      rows: dataset.rows,
      groupedSections: dataset.groupedSections,
      totalsRow: dataset.totalsRow,
      emptyMessage: dataset.emptyMessage,
      isRtl,
    });

    configureWorksheetRTL(detailSheet, isRtl, detailTable.headerRowNumber);
    if (
      (!dataset.groupedSections || dataset.groupedSections.length === 0) &&
      dataset.rows.length > 0
    ) {
      detailSheet.autoFilter = `A${detailTable.headerRowNumber}:${detailLastCol}${detailTable.lastDataRowNumber}`;
    }
    appendSignaturesAndNotes(
      detailSheet,
      dataset,
      detailTable.nextRowNumber,
      detailLastCol,
      isRtl
    );
    configurePrintLayout(
      detailSheet,
      detailTable.colWidths,
      detailTable.headerRowNumber,
      detailColCount
    );
  } else {
    // Single-sheet report (Daily Machinery RTL, Attendance, Weekly Timesheet, Hours Summary)
    const sheetTitle = sanitizeSheetName(
      dataset.detailSheetName || dataset.title
    );
    const sheet = workbook.addWorksheet(sheetTitle);

    const colCount = Math.max(1, dataset.columns.length);
    const lastColLetter = sheet.getColumn(colCount).letter;

    const tableStartRow = applyReportHeader(sheet, dataset, lastColLetter, isRtl);
    const mainTable = applyTableStyles({
      sheet,
      startRow: tableStartRow,
      columns: dataset.columns,
      rows: dataset.rows,
      groupedSections: dataset.groupedSections,
      totalsRow: dataset.totalsRow,
      emptyMessage: dataset.emptyMessage,
      isRtl,
    });

    configureWorksheetRTL(sheet, isRtl, mainTable.headerRowNumber);

    let cursor = mainTable.nextRowNumber;
    cursor = appendSignaturesAndNotes(sheet, dataset, cursor, lastColLetter, isRtl);

    const singleSheetExceptions = (dataset.exceptions || []).filter(
      (e) => e.severity !== 'info'
    );
    if (singleSheetExceptions.length > 0) {
      cursor++;
      cursor = applySectionHeader(
        sheet,
        cursor,
        'Exceptions & Attention Items',
        lastColLetter,
        isRtl
      );

      for (const exc of singleSheetExceptions) {
        const r = sheet.getRow(cursor);
        const prefix = exc.severity === 'blocking' ? 'Action Required' : 'Attention';
        r.getCell(1).value = `${prefix} — ${exc.title}: ${exc.detail}`;
        r.getCell(1).font = {
          name: EXCEL_THEME.fontFamily,
          size: 9.5,
          color: {
            argb:
              exc.severity === 'blocking'
                ? EXCEL_THEME.errorText
                : EXCEL_THEME.warningText,
          },
        };
        sheet.mergeCells(`A${cursor}:${lastColLetter}${cursor}`);
        r.getCell(1).alignment = {
          vertical: 'middle',
          horizontal: isRtl ? 'right' : 'left',
          wrapText: true,
        };
        r.height = 22;
        cursor++;
      }
    }

    if (
      (!dataset.groupedSections || dataset.groupedSections.length === 0) &&
      dataset.rows.length > 0
    ) {
      sheet.autoFilter = `A${mainTable.headerRowNumber}:${lastColLetter}${mainTable.lastDataRowNumber}`;
    }

    configurePrintLayout(
      sheet,
      mainTable.colWidths,
      mainTable.headerRowNumber,
      colCount
    );
  }

  validateWorkbookStructure(workbook);

  const rawBuffer = await workbook.xlsx.writeBuffer();
  const buffer = Buffer.from(rawBuffer);

  // Verify genuine XLSX Open XML ZIP buffer before returning
  if (buffer.byteLength < 500 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
    throw new Error(
      'Generated Excel workbook failed integrity validation (invalid Open XML signature).'
    );
  }

  return buffer;
}
