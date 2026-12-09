import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { coerceOperationalRole } from '../src/server/auth.ts';
import { computeHoursSummary } from '../src/server/services/domain.ts';
import { migrateDatabaseShape } from '../src/server/store.ts';
import type { DatabaseState } from '../src/server/types.ts';

const ROOT = process.cwd();

const DELETED_FINANCIAL_FILES = [
  'src/core/money.ts',
  'src/core/payroll-calc.ts',
  'src/core/statement-calc.ts',
  'src/server/services/statements.ts',
  'src/views/PayrollAndRatesViews.tsx',
  'src/views/StatementsView.tsx',
];

const FORBIDDEN_PATTERNS: { label: string; regex: RegExp }[] = [
  { label: 'money.ts import', regex: /core\/money(\.ts)?/ },
  { label: 'payroll-calc import', regex: /core\/payroll-calc(\.ts)?/ },
  { label: 'statement-calc import', regex: /core\/statement-calc(\.ts)?/ },
  { label: 'services/statements import', regex: /services\/statements(\.ts)?/ },
  { label: 'PayrollAndRatesViews import', regex: /PayrollAndRatesViews/ },
  { label: 'StatementsView import', regex: /StatementsView/ },
  { label: 'formatMoney symbol', regex: /\bformatMoney\b/ },
  { label: 'calculateDayPay symbol', regex: /\bcalculateDayPay\b/ },
  { label: 'makerChecker config', regex: /makerChecker/ },
  { label: 'removed financial API route', regex: /\/api\/(rates|pay-policies|adjustments|pay-periods|payroll-runs|equipment-rates|statements|statement-presets|payments|accounting-export)\b/ },
  { label: 'contractor statement route', regex: /\/api\/contractors\/[^/]+\/statement\b/ },
  { label: 'financial permission key', regex: /(rates|payroll|statements|payments)\.(read|write|approve|pay|issue)/ },
  { label: 'Arabic financial copy: كشوف الحسابات', regex: /كشوف الحسابات/ },
  { label: 'Arabic financial copy: محاسب رواتب', regex: /محاسب رواتب/ },
  { label: 'Arabic financial copy: مدفوع الأجر', regex: /مدفوع الأجر/ },
];

function collectActiveFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '__tests__') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectActiveFiles(full, out);
    } else if (/\.(ts|tsx|html|json)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe('Operational-Only Product Guard (No-Finance Regression & Legacy Compatibility)', () => {
  it('ensures all removed financial files stay deleted', () => {
    for (const rel of DELETED_FINANCIAL_FILES) {
      expect(fs.existsSync(path.join(ROOT, rel)), `${rel} must not exist`).toBe(false);
    }
  });

  it('contains zero active financial imports, API routes, permissions, or UI copy in src/ and server.ts', () => {
    const filesToScan = [
      ...collectActiveFiles(path.join(ROOT, 'src')),
      path.join(ROOT, 'server.ts'),
      path.join(ROOT, 'index.html'),
      path.join(ROOT, 'metadata.json'),
    ];

    const hits: string[] = [];
    for (const file of filesToScan) {
      const rel = path.relative(ROOT, file);
      const content = fs.readFileSync(file, 'utf8');
      for (const rule of FORBIDDEN_PATTERNS) {
        if (rule.regex.test(content)) {
          hits.push(`${rel}: matched [${rule.label}]`);
        }
      }
    }
    expect(hits).toEqual([]);
  });

  it('loads legacy financial DB JSON without deleting disk fields while running operational summaries safely', () => {
    const raw = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'tests/fixtures/legacy-finance-db.json'), 'utf8')
    ) as DatabaseState & Record<string, unknown>;

    const migrated = migrateDatabaseShape(raw);

    // Legacy disk arrays remain intact (non-destructive)
    const migratedRec = migrated as unknown as Record<string, unknown>;
    expect(Array.isArray(migratedRec.rateVersions)).toBe(true);
    expect(Array.isArray(migratedRec.payrollRuns)).toBe(true);
    expect(Array.isArray(migratedRec.statements)).toBe(true);

    // Legacy financial role coerces safely to viewer
    expect(coerceOperationalRole('payroll')).toBe('viewer');

    // Operational hours summary computes smoothly over legacy attendance & equipment logs
    const summary = computeHoursSummary(migrated, {
      type: 'project',
      from: '2026-11-01',
      to: '2026-11-30',
    });
    expect(summary.workerRows.length).toBe(1);
    expect(summary.workerRows[0].grossMinutes).toBe(540);
    expect(summary.workerRows[0].breakMinutes).toBe(60);
    expect(summary.workerRows[0].netMinutes).toBe(480);
    expect(summary.equipmentRows.length).toBe(1);
    expect(summary.equipmentRows[0].netMinutes).toBe(480);
  });
});
