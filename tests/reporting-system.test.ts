import ExcelJS from 'exceljs';
import { NextRequest } from 'next/server';
import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  computeAttendanceReport,
  computeDailyDistributionReport,
  computeDailyMachineryReport,
  computeWeeklyMachineryMatrixReport,
} from '@/lib/reports/report-services';
import { renderDatasetToExcelBuffer } from '@/lib/reports/excel-generator';
import { downloadReportFile } from '@/lib/client-api';
import { GET as downloadRouteGET } from '@/app/api/reports/[id]/download/route';

const BASE_CTX = {
  reportType: 'daily_distribution',
  companyName: 'ASIK Engineering Construction',
  projectName: 'Damascus International Airport — Terminal 2',
  shiftName: 'Morning T2 Shift',
  operationalDate: '2026-12-13',
  generatedAtText: '2026-12-13 09:00:00 EET',
  preparedBy: 'Ammar Alibrahim',
};

describe('Worker Distribution Report Service', () => {
  const workers = [
    {
      _id: 'w1',
      workerCode: 'W-0001',
      arabicName: 'أحمد محمد العلي',
      normalizedArabicName: 'احمد محمد العلي',
      category: 'Site Engineer',
      status: 'active' as const,
    },
    {
      _id: 'w2',
      workerCode: 'W-0002',
      arabicName: 'خالد يوسف الحسن',
      normalizedArabicName: 'خالد يوسف الحسن',
      category: 'Steel Fixer',
      status: 'active' as const,
    },
    {
      _id: 'w3',
      workerCode: 'W-0003',
      arabicName: 'محمود سعيد الأحمد',
      normalizedArabicName: 'محمود سعيد الاحمد',
      category: 'Carpenter',
      status: 'active' as const,
    },
    {
      _id: 'w4',
      workerCode: 'W-0004',
      arabicName: 'عمر ناصر البكري',
      normalizedArabicName: 'عمر ناصر البكري',
      category: 'Mason',
      status: 'active' as const,
    },
    {
      _id: 'w5',
      workerCode: 'W-0005',
      arabicName: 'رامي حسن الخليل',
      normalizedArabicName: 'رامي حسن الخليل',
      category: 'General Laborer',
      status: 'active' as const,
    },
  ];

  it('reconciles attendance, distributed, undistributed, supervision, and group totals accurately', () => {
    const dataset = computeDailyDistributionReport({
      base: BASE_CTX,
      workers,
      attendance: [
        {
          _id: 'att1',
          operationalDate: '2026-12-13',
          workerId: 'w1',
          status: 'present',
          source: 'manual',
        },
        {
          _id: 'att2',
          operationalDate: '2026-12-13',
          workerId: 'w2',
          status: 'late',
          arrivalTime: '08:15',
          source: 'whatsapp',
        },
        {
          _id: 'att3',
          operationalDate: '2026-12-13',
          workerId: 'w3',
          status: 'present',
          source: 'whatsapp',
        },
        {
          _id: 'att4',
          operationalDate: '2026-12-13',
          workerId: 'w4',
          status: 'absent',
          source: 'manual',
        },
        // Note: w5 has NO attendance record on 2026-12-13 -> must NOT be counted as absent or recorded
      ],
      groups: [
        {
          _id: 'g1',
          operationalDate: '2026-12-13',
          name: 'Concrete Crew A',
          responsiblePerson: 'م. خالد المنصور',
          sortOrder: 1,
        },
      ],
      assignments: [
        {
          _id: 'asg1',
          operationalDate: '2026-12-13',
          workerId: 'w1',
          groupId: 'g1',
        },
        {
          _id: 'asg2',
          operationalDate: '2026-12-13',
          workerId: 'w2',
          groupId: 'g1',
        },
      ],
    });

    const metric = (label: string) =>
      dataset.summaryPairs.find((p) => p.label === label)?.value;

    expect(dataset.operationalDate).toBe('2026-12-13');
    expect(dataset.preparedBy).toBe('Ammar Alibrahim');
    // w1, w2, w3, w4 recorded (w5 unrecorded excluded!)
    expect(metric('Attendance Recorded')).toBe('4');
    expect(metric('Present Workers')).toBe('3');
    expect(metric('Absent (Recorded)')).toBe('1');
    expect(metric('Distributed Workers')).toBe('2');
    expect(metric('Undistributed Workers')).toBe('1');
    expect(metric('Supervision (Present)')).toBe('1');

    // No duplicated workers in detail table
    expect(dataset.rows).toHaveLength(4);
    const workerCodes = dataset.rows.map((r) => r.workerCode);
    expect(new Set(workerCodes).size).toBe(4);
    expect(workerCodes).not.toContain('W-0005');

    // Group summary reconciles strictly to distributedCount (2)
    expect(dataset.groupSummary?.rows).toHaveLength(1);
    expect(dataset.groupSummary?.rows[0].workerCount).toBe(2);
    expect(dataset.groupSummary?.rows[0].supervisionCount).toBe(1);
    expect(dataset.groupSummary?.rows[0].tradesCount).toBe(1);
    expect(dataset.groupSummary?.totalsRow?.workerCount).toBe(2);
  });

  it('flags unknown workers, duplicate assignments, and missing-record empty states cleanly', () => {
    const issueDataset = computeDailyDistributionReport({
      base: BASE_CTX,
      workers: [workers[0]],
      attendance: [
        {
          _id: 'att1',
          operationalDate: '2026-12-13',
          workerId: 'w1',
          status: 'present',
          source: 'manual',
        },
        {
          _id: 'att-unknown',
          operationalDate: '2026-12-13',
          workerId: 'w-missing-999',
          workerNameSnapshot: 'عامل غير مسجل',
          status: 'present',
          source: 'whatsapp',
        },
      ],
      groups: [
        {
          _id: 'g1',
          operationalDate: '2026-12-13',
          name: 'Crew 1',
          responsiblePerson: 'Eng. Omar',
          sortOrder: 1,
        },
      ],
      assignments: [
        {
          _id: 'a1',
          operationalDate: '2026-12-13',
          workerId: 'w1',
          groupId: 'g1',
        },
        {
          _id: 'a2',
          operationalDate: '2026-12-13',
          workerId: 'w1',
          groupId: 'g1',
        },
      ],
    });

    const titles = (issueDataset.exceptions ?? []).map((e) => e.title);
    expect(titles).toContain('Unknown or unlinked worker in attendance');
    expect(titles).toContain('Worker assigned to multiple groups');
    expect(
      issueDataset.exceptions?.some((e) => e.severity === 'blocking')
    ).toBe(true);

    const emptyDataset = computeDailyDistributionReport({
      base: BASE_CTX,
      workers,
      attendance: [],
      groups: [],
      assignments: [],
    });
    expect(emptyDataset.isEmpty).toBe(true);
    expect(emptyDataset.rows).toHaveLength(0);
    expect(emptyDataset.emptyMessage).toContain('2026-12-13');
  });
});

describe('Attendance & Machinery Report Services', () => {
  it('distinguishes Present, Late, explicitly Absent, and Not Recorded in Attendance Report', () => {
    const dataset = computeAttendanceReport({
      base: { ...BASE_CTX, reportType: 'daily_attendance' },
      workers: [
        {
          _id: 'w1',
          workerCode: 'W-0001',
          arabicName: 'أحمد علي',
          category: 'Carpenter',
          status: 'active',
        },
        {
          _id: 'w2',
          workerCode: 'W-0002',
          arabicName: 'سمير حسن',
          category: 'Mason',
          status: 'active',
        },
        {
          _id: 'w3',
          workerCode: 'W-0003',
          arabicName: 'رامي عمر',
          category: 'Mason',
          status: 'active',
        },
      ],
      attendance: [
        {
          _id: 'att1',
          operationalDate: '2026-12-13',
          workerId: 'w1',
          status: 'present',
          source: 'manual',
        },
        {
          _id: 'att2',
          operationalDate: '2026-12-13',
          workerId: 'w2',
          status: 'absent',
          source: 'manual',
        },
      ],
    });

    const metric = (label: string) =>
      dataset.summaryPairs.find((p) => p.label === label)?.value;
    expect(metric('Total Recorded')).toBe('2');
    expect(metric('Present')).toBe('1');
    expect(metric('Absent (Recorded)')).toBe('1');
    expect(metric('Not Recorded (Active)')).toBe('1');
  });

  it('builds Weekly Machinery Matrix accurately without fabricating unrecorded days', () => {
    const dataset = computeWeeklyMachineryMatrixReport({
      base: { ...BASE_CTX, reportType: 'weekly_timesheet' },
      machines: [
        {
          _id: 'm1',
          machineryCode: 'M-0001',
          name: 'باكر جنزير كاتربيلر',
          owningCompany: 'شركة أسك',
          category: 'Excavator',
          status: 'active',
        },
      ],
      dailyRecords: [
        {
          _id: 'r1',
          operationalDate: '2026-12-12',
          machineryId: 'm1',
          sessionNumber: 1,
          dailyStatus: 'working',
          entryTime: '07:30',
          break1Time: '12:00',
          break2Time: '12:30',
          exitTime: '16:00',
          breakMinutes: 30,
          netWorkingMinutes: 480, // 08:00
          isComplete: true,
        },
        {
          _id: 'r2',
          operationalDate: '2026-12-13',
          machineryId: 'm1',
          sessionNumber: 1,
          dailyStatus: 'working',
          entryTime: '08:00',
          exitTime: '16:30',
          breakMinutes: 0,
          netWorkingMinutes: 510, // 08:30
          isComplete: true,
        },
        // Out-of-range record must be excluded
        {
          _id: 'r-outside',
          operationalDate: '2026-12-25',
          machineryId: 'm1',
          sessionNumber: 1,
          dailyStatus: 'working',
          breakMinutes: 0,
          netWorkingMinutes: 600,
          isComplete: true,
        },
      ],
    });

    expect(dataset.operationalDate).toBe('2026-12-12');
    expect(dataset.dateRangeEnd).toBe('2026-12-18');
    expect(dataset.rows).toHaveLength(1);
    expect(dataset.rows[0].day_0).toBe('08:00');
    expect(dataset.rows[0].day_1).toBe('08:30');
    // Missing days stay "—" (never 00:00)
    expect(dataset.rows[0].day_2).toBe('—');
    expect(dataset.rows[0].weeklyHHMM).toBe('16:30');
    expect(dataset.rows[0].weeklyDecimal).toBe(16.5);
    expect(dataset.totalsRow?.weeklyHHMM).toBe('16:30');
  });

  it('includes Type, Driver, and Net Hours in Daily Machinery RTL report', () => {
    const dataset = computeDailyMachineryReport({
      base: { ...BASE_CTX, reportType: 'daily_machinery' },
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
          break2Time: '12:45',
          exitTime: '16:15',
          breakMinutes: 45,
          netWorkingMinutes: 480,
          isComplete: true,
        },
      ],
    });

    expect(dataset.rtl).toBe(true);
    expect(dataset.rows[0].machineType).toBe('Loader');
    expect(dataset.rows[0].driverName).toBe('أبو علي');
    expect(dataset.rows[0].netHours).toBe('08:00');
  });
});

describe('ExcelJS Workbook Generation, Parsing & Download Protection', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('generates a genuine XLSX workbook readable by ExcelJS with expected sheets, Arabic text, and SUM totals', async () => {
    const dataset = computeDailyDistributionReport({
      base: BASE_CTX,
      workers: [
        {
          _id: 'w1',
          workerCode: 'W-0001',
          arabicName: 'أحمد محمد العلي',
          category: 'Site Engineer',
          status: 'active',
        },
        {
          _id: 'w2',
          workerCode: 'W-0002',
          arabicName: 'خالد يوسف الحسن',
          category: 'Steel Fixer',
          status: 'active',
        },
      ],
      attendance: [
        {
          _id: 'att1',
          operationalDate: '2026-12-13',
          workerId: 'w1',
          status: 'present',
          source: 'manual',
        },
        {
          _id: 'att2',
          operationalDate: '2026-12-13',
          workerId: 'w2',
          status: 'present',
          source: 'manual',
        },
      ],
      groups: [
        {
          _id: 'g1',
          operationalDate: '2026-12-13',
          name: 'فرقة الخرسانة أ',
          responsiblePerson: 'م. خالد المنصور',
          sortOrder: 1,
        },
      ],
      assignments: [
        {
          _id: 'a1',
          operationalDate: '2026-12-13',
          workerId: 'w1',
          groupId: 'g1',
        },
        {
          _id: 'a2',
          operationalDate: '2026-12-13',
          workerId: 'w2',
          groupId: 'g1',
        },
      ],
    });

    const buffer = await renderDatasetToExcelBuffer(dataset);
    expect(buffer[0]).toBe(0x50); // 'P'
    expect(buffer[1]).toBe(0x4b); // 'K'

    // Reopen buffer with ExcelJS parser to prove Excel compatibility
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(buffer) as unknown as Parameters<ExcelJS.Xlsx['load']>[0]);

    const sheetNames = wb.worksheets.map((s) => s.name);
    expect(sheetNames).toEqual(['Daily Summary', 'Worker Distribution']);

    const summarySheet = wb.getWorksheet('Daily Summary')!;
    const summaryTextValues: string[] = [];
    const formulaResults: Array<number | undefined> = [];
    summarySheet.eachRow((row) => {
      row.eachCell((cell) => {
        if (typeof cell.value === 'object' && cell.value && 'formula' in cell.value) {
          const val = cell.value as { formula: string; result?: number };
          if (val.formula.startsWith('SUM(')) {
            formulaResults.push(val.result);
          }
        }
        summaryTextValues.push(String(cell.value ?? ''));
      });
    });

    expect(summaryTextValues.some((v) => v.includes('م. خالد المنصور'))).toBe(true);
    expect(formulaResults).toEqual([2, 1, 1]);

    const detailSheet = wb.getWorksheet('Worker Distribution')!;
    const detailValues: string[] = [];
    detailSheet.eachRow((row) => {
      row.eachCell((cell) => detailValues.push(String(cell.value ?? '')));
    });

    expect(detailValues).toContain('Worker Name');
    expect(detailValues).toContain('أحمد محمد العلي');
    expect(detailValues).toContain('خالد يوسف الحسن');
    expect(detailValues).toContain('م. خالد المنصور');
  });

  it('returns HTTP 401 JSON (never HTML) for unauthorized download requests', async () => {
    const req = new NextRequest(
      'http://localhost:3000/api/reports/507f1f77bcf86cd799439011/download',
      { method: 'GET' }
    );
    const res = await downloadRouteGET(req, {
      params: Promise.resolve({ id: '507f1f77bcf86cd799439011' }),
    });

    expect(res.status).toBe(401);
    expect(res.headers.get('content-type')).toContain('application/json');
    const json = await res.json();
    expect(json.ok).toBe(false);
  });

  it('rejects HTML security-cookie interstitials and accepts only verified XLSX binaries on the client', async () => {
    const htmlPayload =
      '<!DOCTYPE html><html><body>Action required to load your app. Your browser is blocking a required security cookie. Authenticate in new window.</body></html>';

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(htmlPayload, {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        })
      )
    );

    const blockedResult = await downloadReportFile({
      url: '/api/reports/123/download',
      format: 'xlsx',
      fallbackFileName: 'report.xlsx',
    });

    expect(blockedResult.ok).toBe(false);
    if (!blockedResult.ok) {
      expect(blockedResult.error.toLowerCase()).toContain('interstitial');
    }

    // Even if Content-Type lied and claimed spreadsheet, magic-byte check rejects HTML
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(htmlPayload, {
          status: 200,
          headers: {
            'Content-Type':
              'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          },
        })
      )
    );

    const disguisedHtmlResult = await downloadReportFile({
      url: '/api/reports/123/download',
      format: 'xlsx',
      fallbackFileName: 'report.xlsx',
    });
    expect(disguisedHtmlResult.ok).toBe(false);
  });
});
