import { withDatabaseRetry } from '@/lib/db/mongoose';
import { WorkerModel } from '@/lib/db/models/Worker';
import { MachineryModel } from '@/lib/db/models/Machinery';

async function generateNextCode(
  prefix: 'W' | 'M',
  existingCodes: string[]
): Promise<string> {
  const re = new RegExp(`^${prefix}-(\\d+)$`, 'i');
  let maxNum = 1000;
  const used = new Set(existingCodes.map((c) => c.toUpperCase()));

  for (const code of existingCodes) {
    const match = code.trim().match(re);
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNum) {
        maxNum = n;
      }
    }
  }

  let next = maxNum + 1;
  let candidate = `${prefix}-${String(next).padStart(4, '0')}`;
  while (used.has(candidate.toUpperCase())) {
    next += 1;
    candidate = `${prefix}-${String(next).padStart(4, '0')}`;
  }
  return candidate;
}

export async function generateNextWorkerCode(): Promise<string> {
  const docs = await withDatabaseRetry(() =>
    WorkerModel.find().select({ _id: 0, workerCode: 1 }).lean()
  );
  return generateNextCode(
    'W',
    docs.map((d) => d.workerCode)
  );
}

export async function generateNextWorkerCodes(count: number): Promise<string[]> {
  if (count <= 0) return [];
  const docs = await withDatabaseRetry(() =>
    WorkerModel.find().select({ _id: 0, workerCode: 1 }).lean()
  );
  const codes = docs.map((d) => d.workerCode);
  const generated: string[] = [];
  for (let i = 0; i < count; i++) {
    const nextCode = await generateNextCode('W', [...codes, ...generated]);
    generated.push(nextCode);
  }
  return generated;
}

export async function generateNextMachineryCode(): Promise<string> {
  const docs = await withDatabaseRetry(() =>
    MachineryModel.find().select({ _id: 0, machineryCode: 1 }).lean()
  );
  return generateNextCode(
    'M',
    docs.map((d) => d.machineryCode)
  );
}
