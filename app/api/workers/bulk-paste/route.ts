import { NextRequest } from 'next/server';
import { z } from 'zod';
import { connectToDatabase } from '@/lib/db/mongoose';
import { WorkerModel } from '@/lib/db/models/Worker';
import { requirePermission } from '@/lib/rbac/engine';
import { normalizeArabicStrict } from '@/lib/arabic';
import { getDamascusToday } from '@/lib/timezone';
import { generateNextWorkerCodes } from '@/lib/code-generator';
import { recordActivityLog } from '@/lib/audit';
import { apiError, apiSuccess, handleRouteError } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

const previewSchema = z.object({
  action: z.literal('preview'),
  rawText: z.string().min(1, 'Paste at least one worker name').max(100_000),
});

const commitSchema = z.object({
  action: z.literal('commit'),
  names: z.array(z.string().trim().min(2).max(150)).min(1).max(2000),
});

const LEADING_INDEX_RE = /^[\s*\-•·–—✅☑️✔❌🔴🟢🟡]*(\d+[\s).:\-/]+)?/;
const NOISE_LINE_RE =
  /^(الاسماء|الأسماء|قائمة العمال|العمال|الموقع|التاريخ|morning|t2|workers|list|name)$/i;

export interface ParsedWorkerPasteRow {
  lineNumber: number;
  rawLine: string;
  arabicName: string;
  status: 'ready' | 'duplicate_in_paste' | 'already_registered';
  matchedWorkerCode?: string;
  matchedWorkerName?: string;
}

function cleanLineToWorkerName(rawLine: string): string {
  const trimmed = rawLine.trim();
  if (!trimmed) return '';
  const stripped = trimmed
    .replace(LEADING_INDEX_RE, '')
    .replace(/^[:\-–—|]+/, '')
    .replace(/[:\-–—|]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!stripped || stripped.length < 2) return '';
  if (NOISE_LINE_RE.test(stripped)) return '';
  return stripped;
}

export async function POST(req: NextRequest) {
  try {
    const resolved = await requirePermission(req, 'workforce.workers.create');
    if ('errorResponse' in resolved) return resolved.errorResponse;
    const { auth } = resolved;

    await connectToDatabase();
    const body = await req.json();

    if (body?.action === 'preview') {
      const parsed = previewSchema.parse(body);

      const existingWorkers = await WorkerModel.find({
        mergedIntoId: { $exists: false },
      })
        .select('workerCode arabicName normalizedArabicName aliases')
        .lean();

      const dbByNorm = new Map<string, { workerCode: string; arabicName: string }>();
      for (const w of existingWorkers) {
        if (w.normalizedArabicName) {
          dbByNorm.set(w.normalizedArabicName, {
            workerCode: w.workerCode,
            arabicName: w.arabicName,
          });
        }
        for (const alias of w.aliases ?? []) {
          const normAlias = normalizeArabicStrict(alias);
          if (normAlias && !dbByNorm.has(normAlias)) {
            dbByNorm.set(normAlias, {
              workerCode: w.workerCode,
              arabicName: w.arabicName,
            });
          }
        }
      }

      const seenNorms = new Set<string>();
      const rows: ParsedWorkerPasteRow[] = [];

      parsed.rawText.split(/\r?\n/).forEach((rawLine, idx) => {
        const cleaned = cleanLineToWorkerName(rawLine);
        if (!cleaned) return;
        const norm = normalizeArabicStrict(cleaned);
        if (!norm) return;

        const existing = dbByNorm.get(norm);
        let status: ParsedWorkerPasteRow['status'] = 'ready';
        if (existing) {
          status = 'already_registered';
        } else if (seenNorms.has(norm)) {
          status = 'duplicate_in_paste';
        }
        seenNorms.add(norm);

        rows.push({
          lineNumber: idx + 1,
          rawLine: rawLine.trim(),
          arabicName: cleaned,
          status,
          matchedWorkerCode: existing?.workerCode,
          matchedWorkerName: existing?.arabicName,
        });
      });

      return apiSuccess({ rows });
    }

    if (body?.action === 'commit') {
      const parsed = commitSchema.parse(body);

      const existingWorkers = await WorkerModel.find({
        mergedIntoId: { $exists: false },
      })
        .select('normalizedArabicName aliases')
        .lean();

      const existingNorms = new Set<string>();
      for (const w of existingWorkers) {
        if (w.normalizedArabicName) existingNorms.add(w.normalizedArabicName);
        for (const alias of w.aliases ?? []) {
          const n = normalizeArabicStrict(alias);
          if (n) existingNorms.add(n);
        }
      }

      const toCreate: Array<{ arabicName: string; normalizedArabicName: string }> = [];
      let skippedCount = 0;

      for (const rawName of parsed.names) {
        const name = rawName.trim();
        const norm = normalizeArabicStrict(name);
        if (!norm || existingNorms.has(norm)) {
          skippedCount++;
          continue;
        }
        existingNorms.add(norm);
        toCreate.push({ arabicName: name, normalizedArabicName: norm });
      }

      if (toCreate.length === 0) {
        return apiError(
          'All selected names are already registered in the Workers Registry.',
          400
        );
      }

      const codes = await generateNextWorkerCodes(toCreate.length);
      const today = getDamascusToday();

      const docs = await WorkerModel.insertMany(
        toCreate.map((item, idx) => ({
          workerCode: codes[idx],
          arabicName: item.arabicName,
          normalizedArabicName: item.normalizedArabicName,
          aliases: [],
          category: 'General',
          status: 'active',
          registrationDate: today,
        }))
      );

      await recordActivityLog({
        session: auth.session,
        actionType: 'WORKERS_LIST_IMPORTED',
        entityType: 'Worker',
        entityId: 'bulk_paste',
        module: 'workforce',
        roleName: auth.roleName,
        req,
        newValues: {
          insertedCount: docs.length,
          skippedCount,
        },
      });

      return apiSuccess(
        {
          insertedCount: docs.length,
          skippedCount,
          workers: docs,
        },
        201
      );
    }

    return apiError('Invalid action. Expected "preview" or "commit".', 400);
  } catch (err) {
    return handleRouteError(err, 'POST /api/workers/bulk-paste');
  }
}
