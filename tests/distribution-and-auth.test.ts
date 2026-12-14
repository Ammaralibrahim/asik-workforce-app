import { describe, expect, it } from 'vitest';
import { evaluateDistributionInvariants } from '@/lib/distribution-rules';
import { hashPasswordArgon2id, verifyPasswordArgon2id } from '@/lib/auth/password';
import { renderDatasetToExcelBuffer } from '@/lib/reports/excel-generator';
import { preparePdfText, renderDatasetToPdfBuffer } from '@/lib/reports/arabic-pdf';

describe('Distribution invariant evaluator', () => {
  it('enforces Present = Distributed + Undistributed when valid', () => {
    const evalRes = evaluateDistributionInvariants({
      presentWorkerIds: ['w1', 'w2', 'w3'],
      assignments: [
        { _id: 'a1', workerId: 'w1', groupId: 'g1' },
        { _id: 'a2', workerId: 'w2', groupId: 'g2' },
      ],
      validGroupIds: new Set(['g1', 'g2']),
    });

    expect(evalRes.invariantValid).toBe(true);
    expect(evalRes.presentCount).toBe(3);
    expect(evalRes.distributedCount).toBe(2);
    expect(evalRes.undistributedCount).toBe(1);
    expect(evalRes.undistributedWorkerIds).toEqual(['w3']);
  });

  it('flags duplicate assignments and non-present distributed workers', () => {
    const evalRes = evaluateDistributionInvariants({
      presentWorkerIds: ['w1'],
      assignments: [
        { _id: 'a1', workerId: 'w1', groupId: 'g1' },
        { _id: 'a2', workerId: 'w1', groupId: 'g2' },
        { _id: 'a3', workerId: 'w999', groupId: 'g1' },
      ],
      validGroupIds: new Set(['g1', 'g2']),
    });

    expect(evalRes.invariantValid).toBe(false);
    expect(evalRes.duplicateWorkerIds).toEqual(['w1']);
    expect(evalRes.assignmentsWithoutPresentAttendance).toEqual(['w999']);
  });
});

describe('Argon2id password hashing and verification', () => {
  it('hashes and verifies passwords in constant time', () => {
    const hash = hashPasswordArgon2id('ASIK-Morning-T2-Secret!');
    expect(hash.startsWith('argon2id$')).toBe(true);
    expect(verifyPasswordArgon2id('ASIK-Morning-T2-Secret!', hash)).toBe(true);
    expect(verifyPasswordArgon2id('wrong-password', hash)).toBe(false);
  });
});

describe('Arabic PDF & ExcelJS report generation', () => {
  it('shapes Arabic text and generates valid PDF and XLSX buffers', async () => {
    const shaped = preparePdfText('أحمد محمد العلي');
    expect(shaped.length).toBeGreaterThan(0);

    const dataset = {
      reportType: 'daily_attendance',
      title: 'Daily Attendance Report',
      companyName: 'ASIK Engineering Construction',
      projectName: 'Damascus International Airport — Terminal 2',
      shiftName: 'Morning T2 Shift',
      operationalDate: '2026-12-13',
      generatedAtText: '2026-12-13 08:30:00 EET',
      preparedBy: 'Eng. Tareq',
      summaryPairs: [{ label: 'Present', value: '1' }],
      columns: [
        { key: 'workerCode', header: 'ID', width: 15 },
        { key: 'arabicName', header: 'Arabic Name', width: 35 },
        { key: 'status', header: 'Status', width: 15 },
      ],
      rows: [
        {
          workerCode: 'W-101',
          arabicName: 'أحمد محمد العلي',
          status: 'PRESENT',
        },
      ],
      includeSignatures: true,
    };

    const pdfBuf = await renderDatasetToPdfBuffer(dataset);
    expect(pdfBuf.subarray(0, 4).toString()).toBe('%PDF');
    expect(pdfBuf.length).toBeGreaterThan(2000);

    const xlsxBuf = await renderDatasetToExcelBuffer(dataset);
    // XLSX is a ZIP archive starting with PK
    expect(xlsxBuf.subarray(0, 2).toString()).toBe('PK');
    expect(xlsxBuf.length).toBeGreaterThan(3000);
  });
});

describe('Distribution paste schemas and matching', () => {
  it('validates distribution paste preview and commit schemas', async () => {
    const { distributionPastePreviewSchema, distributionPasteCommitSchema } = await import(
      '@/lib/validation/schemas'
    );

    const validPreview = distributionPastePreviewSchema.safeParse({
      action: 'preview',
      operationalDate: '2026-12-13',
      groupId: 'g1234567890',
      rawText: '1. أحمد محمد علي\n2. W-0004 خالد',
    });
    expect(validPreview.success).toBe(true);

    const invalidPreview = distributionPastePreviewSchema.safeParse({
      action: 'preview',
      operationalDate: 'invalid-date',
      groupId: '',
      rawText: '',
    });
    expect(invalidPreview.success).toBe(false);

    const validCommit = distributionPasteCommitSchema.safeParse({
      action: 'commit',
      operationalDate: '2026-12-13',
      groupId: 'g1234567890',
      workerIds: ['w1', 'w2'],
      autoMarkPresent: true,
    });
    expect(validCommit.success).toBe(true);
  });
});

