import { describe, expect, it } from 'vitest';
import {
  preparePdfText,
  renderDatasetToPdfBuffer,
  sanitizePdfText,
  type ReportDataset,
} from '@/lib/reports/arabic-pdf';
import { renderDatasetToExcelBuffer } from '@/lib/reports/excel-generator';

const SAMPLE_RTL_MACHINERY_DATASET: ReportDataset = {
  reportType: 'daily_machinery',
  title: 'تسجيل عمل الآليات - موقع المطار',
  subtitle: 'كشف دوام الآليات اليومي · الوردية الصباحية T2',
  rtl: true,
  companyName: 'شركة أسك للهندسة والإنشاءات (ASIK)',
  projectName: 'مطار دمشق الدولي — Terminal 2',
  shiftName: 'Morning T2 Shift',
  operationalDate: '2026-12-13',
  generatedAtText: '2026-12-13 08:30 (Damascus)',
  preparedBy: 'Site Operator',
  summaryPairs: [
    { label: 'عدد الآليات', value: '2' },
    { label: 'ساعات العمل الصافية', value: '15:30' },
  ],
  columns: [
    { key: 'seq', header: 'التسلسل', width: 8, isNumeric: true, align: 'center' },
    { key: 'machineryName', header: 'الآلية', width: 28 },
    { key: 'entryTime', header: 'دخول', width: 10, align: 'center' },
    { key: 'break1Time', header: 'استراحة', width: 10, align: 'center' },
    { key: 'break2Time', header: 'استراحة', width: 10, align: 'center' },
    { key: 'exitTime', header: 'خروج', width: 10, align: 'center' },
    { key: 'notes', header: 'ملاحظات', width: 24 },
  ],
  rows: [
    {
      seq: 1,
      machineryName: 'باكر جنزير كاتربيلر (Excavator 320)',
      entryTime: '07:30',
      break1Time: '12:00',
      break2Time: '12:45',
      exitTime: '16:15',
      notes: 'صافي 08:00 — Sector East 2',
    },
    {
      seq: 2,
      machineryName: 'تركس كوماتسو (Wheel Loader WA380)',
      entryTime: '08:00',
      break1Time: '12:30',
      break2Time: '13:00',
      exitTime: '16:00',
      notes: 'صافي 07:30',
    },
  ],
  groupedSections: [
    {
      title: 'الشركة: شركة أسك (ASIK)',
      rows: [
        {
          seq: 1,
          machineryName: 'باكر جنزير كاتربيلر (Excavator 320)',
          entryTime: '07:30',
          break1Time: '12:00',
          break2Time: '12:45',
          exitTime: '16:15',
          notes: 'صافي 08:00 — Sector East 2',
        },
      ],
    },
    {
      title: 'الشركة: شركة الرافدين',
      rows: [
        {
          seq: 1,
          machineryName: 'تركس كوماتسو (Wheel Loader WA380)',
          entryTime: '08:00',
          break1Time: '12:30',
          break2Time: '13:00',
          exitTime: '16:00',
          notes: 'صافي 07:30',
        },
      ],
    },
  ],
  includeSignatures: true,
};

describe('RTL grouped daily machinery PDF and Excel generation', () => {
  it('sanitizes unsupported arrow glyphs and mirrors RTL Bidi brackets properly', () => {
    expect(sanitizePdfText('2026-12-12 → 2026-12-18')).toBe('2026-12-12 to 2026-12-18');
    const shapedMixed = preparePdfText('شركة أسك (Excavator 320)');
    expect(shapedMixed).toContain('(Excavator 320)');
  });

  it('renders a valid non-empty Arabic RTL PDF buffer with grouped company sections', async () => {
    const buf = await renderDatasetToPdfBuffer(SAMPLE_RTL_MACHINERY_DATASET);
    expect(Buffer.isBuffer(buf)).toBe(true);
    expect(buf.byteLength).toBeGreaterThan(1500);
    expect(buf.subarray(0, 4).toString('ascii')).toBe('%PDF');
  });

  it('renders a valid multi-page PDF with long wrapped Arabic + English names and 8 summary KPIs', async () => {
    const manyRows = Array.from({ length: 42 }, (_, idx) => ({
      seq: idx + 1,
      workerCode: `W-${String(idx + 1).padStart(4, '0')}`,
      workerName: `المهندس عبد الرحمن محمد السالم الأحمدي (${idx + 1}) - Site Team T2`,
      attendanceStatus: idx % 5 === 0 ? 'Late' : 'Present',
      responsiblePerson: 'م. خالد المنصور — Concrete & Foundation Section',
      distributionStatus: 'Distributed',
      classification: 'Civil Engineer · فرقة الخرسانة المسلحة أ',
      notes: 'ملاحظة ميدانية طويلة حول دوام الورشة الصباحية في المطار الدولي T2',
    }));

    const multiPageDataset: ReportDataset = {
      reportType: 'daily_distribution',
      title: 'Daily Workforce Distribution Report',
      subtitle: 'Morning T2 Shift — Reconciled Attendance & Crew Allocation',
      companyName: 'شركة أسك للهندسة (ASIK)',
      projectName: 'Damascus International Airport — Terminal 2',
      shiftName: 'Morning T2 Shift',
      operationalDate: '2026-12-13',
      generatedAtText: '2026-12-13 09:00:00 EET',
      preparedBy: 'Ammar Alibrahim',
      summaryPairs: [
        { label: 'Attendance Recorded', value: '42' },
        { label: 'Present Workers', value: '42' },
        { label: 'Absent (Recorded)', value: '0' },
        { label: 'Distributed Workers', value: '42' },
        { label: 'Undistributed Workers', value: '0' },
        { label: 'Supervision (Present)', value: '6' },
        { label: 'Unresolved Records', value: '0' },
        { label: 'Validation Issues', value: '0' },
      ],
      columns: [
        { key: 'seq', header: 'No.', width: 6, isNumeric: true, align: 'center', dataType: 'seq' },
        { key: 'workerCode', header: 'Worker ID', width: 12, align: 'center', dataType: 'code' },
        { key: 'workerName', header: 'Worker Name', width: 28, dataType: 'text' },
        { key: 'attendanceStatus', header: 'Attendance', width: 14, align: 'center', dataType: 'status' },
        { key: 'responsiblePerson', header: 'Responsible', width: 24, dataType: 'text' },
        { key: 'distributionStatus', header: 'Distribution', width: 16, align: 'center', dataType: 'status' },
        { key: 'classification', header: 'Classification', width: 24, dataType: 'text' },
        { key: 'notes', header: 'Notes', width: 26, dataType: 'text' },
      ],
      rows: manyRows,
      includeSignatures: true,
    };

    const buf = await renderDatasetToPdfBuffer(multiPageDataset);
    expect(buf.subarray(0, 4).toString('ascii')).toBe('%PDF');
    expect(buf.byteLength).toBeGreaterThan(5000);
    // Verify PDF contains multiple page objects (/Type /Page)
    const pdfAscii = buf.toString('latin1');
    const pageMatches = pdfAscii.match(/\/Type\s*\/Page\b/g) ?? [];
    expect(pageMatches.length).toBeGreaterThan(1);
  });

  it('renders a valid non-empty Arabic RTL Excel workbook buffer with grouped company sections', async () => {
    const buf = await renderDatasetToExcelBuffer(SAMPLE_RTL_MACHINERY_DATASET);
    expect(Buffer.isBuffer(buf)).toBe(true);
    expect(buf.byteLength).toBeGreaterThan(2000);
    // XLSX zip header "PK"
    expect(buf.subarray(0, 2).toString('ascii')).toBe('PK');
  });
});
