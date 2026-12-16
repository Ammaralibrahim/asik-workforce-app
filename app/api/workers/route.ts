import { NextRequest } from 'next/server';
import { connectToDatabase, withDatabaseRetry } from '@/lib/db/mongoose';
import { WorkerModel } from '@/lib/db/models/Worker';
import { requirePermission } from '@/lib/rbac/engine';
import { workerCreateSchema } from '@/lib/validation/schemas';
import { normalizeArabicStrict } from '@/lib/arabic';
import { getDamascusToday } from '@/lib/timezone';
import { generateNextWorkerCode } from '@/lib/code-generator';
import { recordActivityLog } from '@/lib/audit';
import { apiError, apiSuccess, handleRouteError, withTimedRoute } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withTimedRoute(req, 'GET /api/workers', async () => {
    try {
    const resolved = await requirePermission(req, [
      'workforce.workers.view',
      'workforce.attendance.view',
      'workforce.attendance.create',
      'workforce.attendance.update',
      'workforce.distribution.view',
      'workforce.distribution.manage',
    ]);
    if ('errorResponse' in resolved) return resolved.errorResponse;

    await connectToDatabase();
    const { searchParams } = new URL(req.url);
    const search = searchParams.get('search')?.trim();
    const category = searchParams.get('category')?.trim();
    const status = searchParams.get('status')?.trim();
    const page = Math.max(1, Number(searchParams.get('page') || '1'));
    const limit = Math.min(500, Math.max(1, Number(searchParams.get('limit') || '50')));

    const filter: Record<string, unknown> = {
      mergedIntoId: { $exists: false },
    };

    if (category && category !== 'all') filter.category = category;
    if (status && status !== 'all') filter.status = status;

    if (search) {
      const normSearch = normalizeArabicStrict(search);
      filter.$or = [
        { workerCode: { $regex: search, $options: 'i' } },
        { arabicName: { $regex: search, $options: 'i' } },
        { normalizedArabicName: { $regex: normSearch, $options: 'i' } },
        { englishName: { $regex: search, $options: 'i' } },
        { aliases: { $elemMatch: { $regex: search, $options: 'i' } } },
      ];
    }

    const [workers, total] = await withDatabaseRetry(() =>
      Promise.all([
        WorkerModel.find(filter)
          .select(
            '_id workerCode arabicName aliases englishName phone category status registrationDate notes createdAt updatedAt'
          )
          .sort({ workerCode: 1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean(),
        WorkerModel.countDocuments(filter),
      ])
    );

    return apiSuccess({
      workers,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
    } catch (err) {
      return handleRouteError(err, 'GET /api/workers');
    }
  });
}

export async function POST(req: NextRequest) {
  return withTimedRoute(req, 'POST /api/workers', async () => {
    try {
    const resolved = await requirePermission(req, 'workforce.workers.create');
    if ('errorResponse' in resolved) return resolved.errorResponse;
    const { auth } = resolved;

    await connectToDatabase();
    const body = await req.json();
    const parsed = workerCreateSchema.parse(body);

    const normalizedArabicName = normalizeArabicStrict(parsed.arabicName);
    if (!normalizedArabicName) {
      return apiError('Worker name must contain valid letters.', 400);
    }

    const workerCode = parsed.workerCode?.trim() || (await generateNextWorkerCode());

    // Check duplicate workerCode
    const existingCode = await WorkerModel.findOne({
      workerCode,
    }).lean();
    if (existingCode) {
      return apiError(
        `Worker ID "${workerCode}" already exists (${existingCode.arabicName}).`,
        409,
        'DUPLICATE_WORKER_CODE'
      );
    }

    const worker = await WorkerModel.create({
      workerCode,
      arabicName: parsed.arabicName,
      normalizedArabicName,
      aliases: parsed.aliases ?? [],
      englishName: parsed.englishName || undefined,
      phone: parsed.phone || undefined,
      category: parsed.category || 'General',
      status: parsed.status,
      registrationDate: parsed.registrationDate || getDamascusToday(),
      notes: parsed.notes || undefined,
    });

    await recordActivityLog({
      session: auth.session,
      actionType: 'WORKER_CREATED',
      entityType: 'Worker',
      entityId: String(worker._id),
      module: 'workforce',
      roleName: auth.roleName,
      req,
      newValues: {
        workerCode: worker.workerCode,
        arabicName: worker.arabicName,
        category: worker.category,
        status: worker.status,
      },
    });

    return apiSuccess({ worker }, 201);
    } catch (err) {
      return handleRouteError(err, 'POST /api/workers');
    }
  });
}
