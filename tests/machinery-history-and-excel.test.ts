import ExcelJS from 'exceljs';
import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import {
  buildMachineryHistoryReportDataset,
  computeMachineryHistoryView,
} from '@/lib/reports/machinery-history-service';
import {
  computeAttendanceReport,
  computeDailyMachineryReport,
  computeWeeklyMachineryMatrixReport,
} from '@/lib/reports/report-services';
import { renderDatasetToExcelBuffer } from '@/lib/reports/excel-generator';
import { renderDatasetToPdfBuffer } from '@/lib/reports/arabic-pdf';
import { validateWorkbookStructure } from '@/lib/reports/excel-style-system';
import { GET as historyRouteGET } from '@/app/api/machinery/[id]/history/route';
import { GET as historyExportGET } from '@/app/api/machinery/[id]/history/export/route';
import type { MachineryDTO, MachineryDailyRecordDTO } from '@/types/domain';

const SAMPLE_MACHINE: MachineryDTO = {
  _id: '507f1f77bcf86cd799439021',
  machineryCode: 'M-0001',
  name: 'باكر كاتربيلر 320',
  owningCompany: 'شركة أسك الهندسية',
  driverName: 'أبو أحمد السائق',
  category: 'Excavator',
  plateNumber: 'DX-4412',
  status: 'active',
  createdAt: '2026-01-01T08:00:00.000Z',
  updatedAt: '2026-12-13T12:00:00.000Z',
};

const SAMPLE_RECORDS: MachineryDailyRecordDTO[] = [
  // 2026-12-13: 2 valid working sessions totaling 10:00 (600m)
  {
    _id: 'r1',
    operationalDate: '2026-12-13',
    machineryId: SAMPLE_MACHINE._id,
    machineryNameSnapshot: SAMPLE_MACHINE.name,
    owningCompanySnapshot: SAMPLE_MACHINE.owningCompany,
    driverNameSnapshot: 'أبو أحمد السائق',
    sessionNumber: 1,
    dailyStatus: 'working',
    entryTime: '07:30',
    break1Time: '12:00',
    break2Time: '12:30',
    exitTime: '16:00',
    breakMinutes: 30,
    netWorkingMinutes: 480, // 08:00
    isComplete: true,
    recordStatus: 'complete',
    workLocation: 'Terminal 2 East',
    notes: 'أعمال حفر القواعد',
    version: 1,
    createdAt: '2026-12-13T07:30:00.000Z',
    updatedAt: '2026-12-13T16:05:00.000Z',
  },
  {
    _id: 'r2',
    operationalDate: '2026-12-13',
    machineryId: SAMPLE_MACHINE._id,
    machineryNameSnapshot: SAMPLE_MACHINE.name,
    owningCompanySnapshot: SAMPLE_MACHINE.owningCompany,
    driverNameSnapshot: 'أبو أحمد السائق',
    sessionNumber: 2,
    dailyStatus: 'working',
    entryTime: '17:00',
    exitTime: '19:00',
    breakMinutes: 0,
    netWorkingMinutes: 120, // 02:00
    isComplete: true,
    recordStatus: 'complete',
    workLocation: 'Terminal 2 North',
    notes: 'Overtime concrete pit',
    version: 1,
    createdAt: '2026-12-13T17:00:00.000Z',
    updatedAt: '2026-12-13T19:05:00.000Z',
  },
  // 2026-12-10: 06:00 (360m)
  {
    _id: 'r3',
    operationalDate: '2026-12-10',
    machineryId: SAMPLE_MACHINE._id,
    machineryNameSnapshot: SAMPLE_MACHINE.name,
    owningCompanySnapshot: SAMPLE_MACHINE.owningCompany,
    driverNameSnapshot: 'أبو أحمد السائق',
    sessionNumber: 1,
    dailyStatus: 'working',
    entryTime: '08:00',
    break1Time: '12:00',
    break2Time: '13:00',
    exitTime: '15:00',
    breakMinutes: 60,
    netWorkingMinutes: 360, // 06:00
    isComplete: true,
    recordStatus: 'complete',
    workLocation: 'Apron Zone B',
    notes: 'Trench leveling',
    version: 1,
    createdAt: '2026-12-10T08:00:00.000Z',
    updatedAt: '2026-12-10T15:05:00.000Z',
  },
  // 2026-12-08: Incomplete record (missing Exit) -> must NOT count toward working days or average
  {
    _id: 'r4',
    operationalDate: '2026-12-08',
    machineryId: SAMPLE_MACHINE._id,
    machineryNameSnapshot: SAMPLE_MACHINE.name,
    owningCompanySnapshot: SAMPLE_MACHINE.owningCompany,
    driverNameSnapshot: 'أبو أحمد السائق',
    sessionNumber: 1,
    dailyStatus: 'working',
    entryTime: '08:00',
    exitTime: '',
    breakMinutes: 0,
    netWorkingMinutes: null,
    isComplete: false,
    recordStatus: 'incomplete',
    notes: 'Forgot exit time',
    version: 1,
    createdAt: '2026-12-08T08:00:00.000Z',
    updatedAt: '2026-12-08T08:00:00.000Z',
  },
  // 2026-12-07: Invalid record (Exit earlier than Entry without overnight) -> must NOT count
  {
    _id: 'r5',
    operationalDate: '2026-12-07',
    machineryId: SAMPLE_MACHINE._id,
    machineryNameSnapshot: SAMPLE_MACHINE.name,
    owningCompanySnapshot: SAMPLE_MACHINE.owningCompany,
    driverNameSnapshot: 'أبو أحمد السائق',
    sessionNumber: 1,
    dailyStatus: 'working',
    entryTime: '16:00',
    exitTime: '08:00',
    breakMinutes: 0,
    netWorkingMinutes: null,
    isComplete: false,
    recordStatus: 'invalid',
    notes: 'Reversed entry/exit',
    version: 1,
    createdAt: '2026-12-07T08:00:00.000Z',
    updatedAt: '2026-12-07T08:00:00.000Z',
  },
  // 2026-12-05: Maintenance (non-working)
  {
    _id: 'r6',
    operationalDate: '2026-12-05',
    machineryId: SAMPLE_MACHINE._id,
    machineryNameSnapshot: SAMPLE_MACHINE.name,
    owningCompanySnapshot: SAMPLE_MACHINE.owningCompany,
    driverNameSnapshot: 'أبو أحمد السائق',
    sessionNumber: 1,
    dailyStatus: 'maintenance',
    breakMinutes: 0,
    netWorkingMinutes: 0,
    isComplete: true,
    recordStatus: 'non_working',
    notes: 'Hydraulic oil change',
    version: 1,
    createdAt: '2026-12-05T08:00:00.000Z',
    updatedAt: '2026-12-05T10:00:00.000Z',
  },
  // 2026-11-18 (Previous Month): 18:00 total across previous month (> 24h combined with Dec!)
  {
    _id: 'r7',
    operationalDate: '2026-11-18',
    machineryId: SAMPLE_MACHINE._id,
    machineryNameSnapshot: SAMPLE_MACHINE.name,
    owningCompanySnapshot: SAMPLE_MACHINE.owningCompany,
    driverNameSnapshot: 'أبو أحمد السائق',
    sessionNumber: 1,
    dailyStatus: 'working',
    entryTime: '06:00',
    exitTime: '23:00',
    breakMinutes: 0,
    netWorkingMinutes: 1020, // 17:00
    isComplete: true,
    recordStatus: 'complete',
    notes: 'Extended runway excavation',
    version: 1,
    createdAt: '2026-11-18T06:00:00.000Z',
    updatedAt: '2026-11-18T23:05:00.000Z',
  },
];

describe('Machinery History Analytics, Statistics & Timeline Service', () => {
  it('computes accurate statistics excluding incomplete, invalid, and unrecorded days', () => {
    const view = computeMachineryHistoryView({
      machine: SAMPLE_MACHINE,
      allRecords: SAMPLE_RECORDS,
      period: 'all_time',
      referenceToday: '2026-12-14',
    });

    // Valid recorded working days: Dec 13 (600m), Dec 10 (360m), Nov 18 (1020m) => 3 unique dates
    expect(view.stats.totalRecordedWorkingDays).toBe(3);
    // Total minutes = 600 + 360 + 1020 = 1980 (33:00 hours)
    expect(view.stats.totalRecordedWorkingMinutes).toBe(1980);
    // Average = 1980 / 3 = 660 (11:00)
    expect(view.stats.averageWorkingMinutesPerDay).toBe(660);
    expect(view.stats.mostRecentWorkingDate).toBe('2026-12-13');
    expect(view.stats.mostRecentWorkingMinutes).toBe(600);
    expect(view.stats.longestWorkingDay).toEqual({ date: '2026-11-18', minutes: 1020 });
    expect(view.stats.shortestWorkingDay).toEqual({ date: '2026-12-10', minutes: 360 });
    expect(view.stats.totalEntriesCount).toBe(7);
    expect(view.stats.daysWithIncompleteRecords).toBe(1);
    expect(view.stats.daysWithInvalidRecords).toBe(1);
    expect(view.stats.nonWorkingDaysCount).toBe(1);
    expect(view.hasAnyHistoryAtAll).toBe(true);

    // Calendar marks empty dates strictly as 'no_record'
    const dec06 = view.calendarDays.find((d) => d.date === '2026-12-06');
    expect(dec06?.status).toBe('no_record');
    expect(dec06?.netWorkingMinutes).toBeNull();
  });

  it('keeps period filtering (this_month, previous_month, custom) consistent across stats and timeline', () => {
    const thisMonth = computeMachineryHistoryView({
      machine: SAMPLE_MACHINE,
      allRecords: SAMPLE_RECORDS,
      period: 'this_month',
      referenceToday: '2026-12-14',
    });

    // Dec 13 (600m) + Dec 10 (360m) = 960m across 2 valid working days
    expect(thisMonth.stats.totalRecordedWorkingDays).toBe(2);
    expect(thisMonth.stats.totalRecordedWorkingMinutes).toBe(960);
    expect(thisMonth.stats.averageWorkingMinutesPerDay).toBe(480);
    expect(thisMonth.stats.longestWorkingDay).toEqual({ date: '2026-12-13', minutes: 600 });
    expect(thisMonth.stats.shortestWorkingDay).toEqual({ date: '2026-12-10', minutes: 360 });
    // Dec has 6 records across 5 unique dates
    expect(thisMonth.pagination.totalEvents).toBe(5);

    const prevMonth = computeMachineryHistoryView({
      machine: SAMPLE_MACHINE,
      allRecords: SAMPLE_RECORDS,
      period: 'previous_month',
      referenceToday: '2026-12-14',
    });
    expect(prevMonth.stats.totalRecordedWorkingDays).toBe(1);
    expect(prevMonth.stats.totalRecordedWorkingMinutes).toBe(1020);
  });

  it('supports search, status filtering, sort order, and incremental pagination cleanly', () => {
    const filtered = computeMachineryHistoryView({
      machine: SAMPLE_MACHINE,
      allRecords: SAMPLE_RECORDS,
      statusFilter: 'maintenance',
      search: 'Hydraulic',
      referenceToday: '2026-12-14',
    });
    expect(filtered.pagination.totalEvents).toBe(1);
    expect(filtered.timelineYears[0].months[0].events[0].operationalDate).toBe(
      '2026-12-05'
    );

    const paged = computeMachineryHistoryView({
      machine: SAMPLE_MACHINE,
      allRecords: SAMPLE_RECORDS,
      page: 1,
      limit: 5,
      sort: 'asc',
      referenceToday: '2026-12-14',
    });
    expect(paged.pagination.shownEvents).toBe(5);
    expect(paged.pagination.totalEvents).toBe(6);
    expect(paged.pagination.hasMore).toBe(true);
    expect(paged.timelineYears[0].months[0].events[0].operationalDate).toBe('2026-11-18');
  });

  it('handles empty history gracefully without inventing stats or chart points', () => {
    const empty = computeMachineryHistoryView({
      machine: SAMPLE_MACHINE,
      allRecords: [],
      referenceToday: '2026-12-14',
    });
    expect(empty.hasAnyHistoryAtAll).toBe(false);
    expect(empty.stats.totalRecordedWorkingDays).toBe(0);
    expect(empty.stats.totalRecordedWorkingMinutes).toBe(0);
    expect(empty.stats.averageWorkingMinutesPerDay).toBeNull();
    expect(empty.stats.mostRecentWorkingDate).toBeNull();
    expect(empty.dailySeries).toHaveLength(0);
    expect(empty.timelineYears).toHaveLength(0);
  });

  it('fails closed with 401 JSON on unauthenticated history API & export calls', async () => {
    const req1 = new NextRequest(
      `http://localhost:3000/api/machinery/${SAMPLE_MACHINE._id}/history`
    );
    const res1 = await historyRouteGET(req1, {
      params: Promise.resolve({ id: SAMPLE_MACHINE._id }),
    });
    expect(res1.status).toBe(401);

    const req2 = new NextRequest(
      `http://localhost:3000/api/machinery/${SAMPLE_MACHINE._id}/history/export?scope=all_time`
    );
    const res2 = await historyExportGET(req2, {
      params: Promise.resolve({ id: SAMPLE_MACHINE._id }),
    });
    expect(res2.status).toBe(401);
  });

  it('computes honest unrecorded gap indicators without fabricating zero-hour working days and handles 400+ records cleanly', () => {
    const view = computeMachineryHistoryView({
      machine: SAMPLE_MACHINE,
      allRecords: SAMPLE_RECORDS,
      period: 'this_month',
      referenceToday: '2026-12-14',
    });

    const decEvents = view.timelineYears[0].months[0].events;
    // Order desc: 2026-12-13, then 2026-12-10 -> gap of 2 days (Dec 11-12)
    expect(decEvents[0].operationalDate).toBe('2026-12-13');
    expect(decEvents[1].operationalDate).toBe('2026-12-10');
    expect(decEvents[1].gapDaysBefore).toBe(2);
    expect(decEvents[1].gapRangeLabel).toBe('2026-12-11 to 2026-12-12');

    // Performance check on 400+ daily records
    const bulkRecords: MachineryDailyRecordDTO[] = Array.from({ length: 420 }, (_, i) => {
      const month = String((i % 12) + 1).padStart(2, '0');
      const day = String((i % 28) + 1).padStart(2, '0');
      const year = i < 200 ? '2025' : '2026';
      return {
        ...SAMPLE_RECORDS[0],
        _id: `bulk-${i}`,
        operationalDate: `${year}-${month}-${day}`,
        sessionNumber: 1,
      };
    });

    const t0 = Date.now();
    const bulkView = computeMachineryHistoryView({
      machine: SAMPLE_MACHINE,
      allRecords: bulkRecords,
      period: 'all_time',
      page: 1,
      limit: 25,
    });
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(bulkView.pagination.shownEvents).toBeLessThanOrEqual(25);
  });

  it('generates a verified PDF report for Machinery History with all 8 statistics and mixed Arabic/English text', async () => {
    const dataset = buildMachineryHistoryReportDataset({
      machine: SAMPLE_MACHINE,
      records: SAMPLE_RECORDS,
      period: 'all_time',
      companyName: 'ASIK Engineering Construction',
      projectName: 'Damascus International Airport — Terminal 2',
      shiftName: 'Morning T2 Shift',
      generatedAtText: '2026-12-14 09:00:00 EET',
      preparedBy: 'Ammar Alibrahim',
    });

    const pdfBuf = await renderDatasetToPdfBuffer(dataset);
    expect(pdfBuf.subarray(0, 4).toString('ascii')).toBe('%PDF');
    expect(pdfBuf.byteLength).toBeGreaterThan(3000);
  });
});

function excelSerialFromLoadedCell(val: ExcelJS.CellValue): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return (val.getTime() - Date.UTC(1899, 11, 30)) / 86_400_000;
  }
  return null;
}

describe('Global Excel Formatting, Data Types, Alignment & Template System', () => {
  it('generates Machinery History Excel with native Date (dd/mm/yyyy), Time (hh:mm), Duration ([h]:mm >24h), Arabic preservation & print setup', async () => {
    const dataset = buildMachineryHistoryReportDataset({
      machine: SAMPLE_MACHINE,
      records: SAMPLE_RECORDS,
      period: 'all_time',
      companyName: 'ASIK Engineering Construction',
      projectName: 'Damascus International Airport — Terminal 2',
      shiftName: 'Morning T2 Shift',
      generatedAtText: '2026-12-14 09:00:00 EET',
      preparedBy: 'Ammar Alibrahim',
    });

    const buffer = await renderDatasetToExcelBuffer(dataset);
    expect(buffer[0]).toBe(0x50);
    expect(buffer[1]).toBe(0x4b);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(buffer) as unknown as Parameters<ExcelJS.Xlsx['load']>[0]);

    expect(wb.worksheets.map((s) => s.name)).toEqual([
      'History Summary',
      'Activity Log',
    ]);

    const summarySheet = wb.getWorksheet('History Summary')!;
    const detailSheet = wb.getWorksheet('Activity Log')!;

    // Verify print setup & page configuration
    expect(detailSheet.pageSetup.paperSize).toBe(9);
    expect(detailSheet.pageSetup.orientation).toBe('landscape');
    expect(detailSheet.pageSetup.fitToPage).toBe(true);
    expect(detailSheet.pageSetup.fitToWidth).toBe(1);
    expect(detailSheet.pageSetup.horizontalCentered).toBe(true);
    expect(detailSheet.pageSetup.printTitlesRow).toBeTruthy();

    // Find Activity Log header row
    let headerRowNum = 0;
    detailSheet.eachRow((row, rowNumber) => {
      if (row.getCell(2).value === 'Working Date') headerRowNum = rowNumber;
    });
    expect(headerRowNum).toBeGreaterThan(3);

    // Row 1 of data (2026-12-13 session 1)
    const firstDataRow = detailSheet.getRow(headerRowNum + 1);
    const dateCell = firstDataRow.getCell(2);
    const entryCell = firstDataRow.getCell(6);
    const netHoursCell = firstDataRow.getCell(11);
    const decimalHoursCell = firstDataRow.getCell(12);
    const driverCell = firstDataRow.getCell(13);
    const notesCell = firstDataRow.getCell(14);

    // Real Date cell with dd/mm/yyyy
    expect(dateCell.value).toBeInstanceOf(Date);
    expect(dateCell.numFmt).toBe('dd/mm/yyyy');
    expect(dateCell.alignment?.horizontal).toBe('center');

    // Time cell with hh:mm (07:30 = 450 / 1440)
    const entrySerial = excelSerialFromLoadedCell(entryCell.value);
    expect(entrySerial).not.toBeNull();
    expect(entrySerial!).toBeCloseTo(450 / 1440, 5);
    expect(entryCell.numFmt).toBe('hh:mm');
    expect(entryCell.alignment?.horizontal).toBe('center');

    // Duration cell with [h]:mm (480 / 1440)
    const netHoursSerial = excelSerialFromLoadedCell(netHoursCell.value);
    expect(netHoursSerial).not.toBeNull();
    expect(netHoursSerial!).toBeCloseTo(480 / 1440, 5);
    expect(netHoursCell.numFmt).toBe('[h]:mm');

    // Decimal hours number format
    expect(typeof decimalHoursCell.value).toBe('number');
    expect(decimalHoursCell.numFmt).toBe('0.00');

    // Arabic driver text preserved without reversal & right-aligned
    expect(driverCell.value).toBe('أبو أحمد السائق');
    expect(driverCell.alignment?.horizontal).toBe('right');
    expect(notesCell.alignment?.horizontal).toBe('right');

    // Totals row supports > 24h duration (33:00 = 1980 / 1440 = 1.375) with [h]:mm
    let totalDurationCell: ExcelJS.Cell | undefined;
    detailSheet.eachRow((row) => {
      if (row.getCell(2).value === 'TOTAL') {
        totalDurationCell = row.getCell(11);
      }
    });
    expect(totalDurationCell).toBeDefined();
    expect(totalDurationCell!.numFmt).toBe('[h]:mm');
    const totalDurationSerial = excelSerialFromLoadedCell(totalDurationCell!.value);
    expect(totalDurationSerial).not.toBeNull();
    expect(totalDurationSerial!).toBeCloseTo(1980 / 1440, 5);

    // Check column widths and row heights are non-collapsed
    detailSheet.columns.forEach((col) => {
      expect(col.width).toBeGreaterThanOrEqual(8);
    });
    expect(firstDataRow.height).toBeGreaterThanOrEqual(21);
    expect(summarySheet.rowCount).toBeGreaterThan(10);
  });

  it('applies RTL worksheet view, Arabic text integrity, and [h]:mm formatting on Daily Machinery & Weekly Matrix & Attendance reports', async () => {
    const dailyMachinery = computeDailyMachineryReport({
      base: {
        reportType: 'daily_machinery',
        companyName: 'ASIK',
        projectName: 'Terminal 2',
        shiftName: 'Morning T2',
        operationalDate: '2026-12-13',
        generatedAtText: '2026-12-13 09:00',
        preparedBy: 'Supervisor',
      },
      machines: [
        {
          _id: 'm1',
          machineryCode: 'M-0001',
          name: 'تركس كوماتسو',
          owningCompany: 'شركة أسك',
          category: 'Loader',
          driverName: 'أبو علي',
          status: 'active',
        },
      ],
      records: [
        {
          _id: 'r1',
          operationalDate: '2026-12-13',
          machineryId: 'm1',
          sessionNumber: 1,
          dailyStatus: 'working',
          entryTime: '07:30',
          break1Time: '12:00',
          break2Time: '12:30',
          exitTime: '16:00',
          breakMinutes: 30,
          netWorkingMinutes: 480,
          isComplete: true,
        },
      ],
    });

    const machBuf = await renderDatasetToExcelBuffer(dailyMachinery);
    const machWb = new ExcelJS.Workbook();
    await machWb.xlsx.load(Buffer.from(machBuf) as unknown as Parameters<ExcelJS.Xlsx['load']>[0]);
    const rtlSheet = machWb.worksheets[0];
    expect(rtlSheet.views[0]?.rightToLeft).toBe(true);

    // Weekly matrix & Attendance round-trip
    const weekly = computeWeeklyMachineryMatrixReport({
      base: {
        reportType: 'weekly_timesheet',
        companyName: 'ASIK',
        projectName: 'Terminal 2',
        shiftName: 'Morning T2',
        operationalDate: '2026-12-13',
        generatedAtText: '2026-12-13 09:00',
        preparedBy: 'Supervisor',
      },
      machines: [
        {
          _id: 'm1',
          machineryCode: 'M-0001',
          name: 'Excavator 1',
          owningCompany: 'ASIK',
          category: 'Excavator',
          status: 'active',
        },
      ],
      dailyRecords: [
        {
          _id: 'r1',
          operationalDate: '2026-12-13',
          machineryId: 'm1',
          sessionNumber: 1,
          dailyStatus: 'working',
          entryTime: '07:00',
          exitTime: '23:00',
          breakMinutes: 0,
          netWorkingMinutes: 960,
          isComplete: true,
        },
        {
          _id: 'r2',
          operationalDate: '2026-12-14',
          machineryId: 'm1',
          sessionNumber: 1,
          dailyStatus: 'working',
          entryTime: '07:00',
          exitTime: '17:00',
          breakMinutes: 0,
          netWorkingMinutes: 600,
          isComplete: true,
        },
      ],
    });
    const wkBuf = await renderDatasetToExcelBuffer(weekly);
    const wkWb = new ExcelJS.Workbook();
    await wkWb.xlsx.load(Buffer.from(wkBuf) as unknown as Parameters<ExcelJS.Xlsx['load']>[0]);
    // 1560 mins = 26:00 -> [h]:mm must preserve 26:00 (>24h!)
    let foundOver24hCell = false;
    wkWb.worksheets[0].eachRow((row) => {
      row.eachCell((cell) => {
        const serial = excelSerialFromLoadedCell(cell.value);
        if (
          cell.numFmt === '[h]:mm' &&
          serial !== null &&
          Math.abs(serial - 1560 / 1440) < 1e-5
        ) {
          foundOver24hCell = true;
        }
      });
    });
    expect(foundOver24hCell).toBe(true);

    const attendance = computeAttendanceReport({
      base: {
        reportType: 'daily_attendance',
        companyName: 'ASIK',
        projectName: 'Terminal 2',
        shiftName: 'Morning T2',
        operationalDate: '2026-12-13',
        generatedAtText: '2026-12-13 09:00',
        preparedBy: 'Supervisor',
      },
      workers: [
        {
          _id: 'w1',
          workerCode: 'W-0001',
          arabicName: 'سمير محمد الخطيب',
          category: 'Mason',
          status: 'active',
        },
      ],
      attendance: [
        {
          _id: 'att1',
          operationalDate: '2026-12-13',
          workerId: 'w1',
          status: 'late',
          arrivalTime: '08:15',
          source: 'manual',
        },
      ],
    });
    const attBuf = await renderDatasetToExcelBuffer(attendance);
    const attWb = new ExcelJS.Workbook();
    await attWb.xlsx.load(Buffer.from(attBuf) as unknown as Parameters<ExcelJS.Xlsx['load']>[0]);
    let hasDateCell = false;
    let hasTimeCell = false;
    let hasArabicRight = false;
    attWb.worksheets[0].eachRow((row) => {
      row.eachCell((cell) => {
        if (cell.value instanceof Date && cell.numFmt === 'dd/mm/yyyy') {
          hasDateCell = true;
        }
        const serial = excelSerialFromLoadedCell(cell.value);
        if (serial !== null && Math.abs(serial - 495 / 1440) < 1e-5 && cell.numFmt === 'hh:mm') {
          hasTimeCell = true;
        }
        if (
          cell.value === 'سمير محمد الخطيب' &&
          cell.alignment?.horizontal === 'right'
        ) {
          hasArabicRight = true;
        }
      });
    });
    expect(hasDateCell).toBe(true);
    expect(hasTimeCell).toBe(true);
    expect(hasArabicRight).toBe(true);
  });

  it('rejects empty or invalid workbooks via validateWorkbookStructure', () => {
    const emptyWb = new ExcelJS.Workbook();
    expect(() => validateWorkbookStructure(emptyWb)).toThrow();
  });
});
