import { NextRequest } from 'next/server';
import { connectToDatabase, withDatabaseRetry } from '@/lib/db/mongoose';
import { MachineryModel } from '@/lib/db/models/Machinery';
import { requirePermission } from '@/lib/rbac/engine';
import { machineryCreateSchema } from '@/lib/validation/schemas';
import { generateNextMachineryCode } from '@/lib/code-generator';
import { recordActivityLog } from '@/lib/audit';
import { apiError, apiSuccess, handleRouteError, withTimedRoute } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withTimedRoute(req, 'GET /api/machinery', async () => {
    try {
    const resolved = await requirePermission(req, [
      'machinery.fleet.view',
      'machinery.daily.view',
      'machinery.daily.create',
      'machinery.daily.update',
      'machinery.timesheets.view',
      'machinery.timesheets.generate',
      'reports.center.view',
      'reports.center.preview',
      'reports.center.generate',
    ]);
    if ('errorResponse' in resolved) return resolved.errorResponse;

    await connectToDatabase();
    const { searchParams } = new URL(req.url);
    const search = searchParams.get('search')?.trim();
    const category = searchParams.get('category')?.trim();
    const company = searchParams.get('company')?.trim();
    const status = searchParams.get('status')?.trim();

    const filter: Record<string, unknown> = {};
    if (category && category !== 'all') filter.category = category;
    if (company && company !== 'all') filter.owningCompany = company;
    if (status && status !== 'all') filter.status = status;
    if (search) {
      filter.$or = [
        { machineryCode: { $regex: search, $options: 'i' } },
        { name: { $regex: search, $options: 'i' } },
        { owningCompany: { $regex: search, $options: 'i' } },
        { driverName: { $regex: search, $options: 'i' } },
        { plateNumber: { $regex: search, $options: 'i' } },
        { defaultOperatorName: { $regex: search, $options: 'i' } },
        { responsibleEngineer: { $regex: search, $options: 'i' } },
      ];
    }

    const [machines, distinctCompanies] = await withDatabaseRetry(() =>
      Promise.all([
        MachineryModel.find(filter)
          .sort({ owningCompany: 1, name: 1, machineryCode: 1 })
          .lean(),
        MachineryModel.distinct('owningCompany'),
      ])
    );

    const companies = (distinctCompanies as string[])
      .map((c) => (c || '').trim())
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b, 'ar'));

    return apiSuccess({ machines, companies });
    } catch (err) {
      return handleRouteError(err, 'GET /api/machinery');
    }
  });
}

export async function POST(req: NextRequest) {
  return withTimedRoute(req, 'POST /api/machinery', async () => {
    try {
    const resolved = await requirePermission(req, 'machinery.fleet.create');
    if ('errorResponse' in resolved) return resolved.errorResponse;
    const { auth } = resolved;

    await connectToDatabase();
    const body = await req.json();
    const parsed = machineryCreateSchema.parse(body);

    const machineryCode =
      parsed.machineryCode?.trim() || (await generateNextMachineryCode());

    const existing = await MachineryModel.findOne({
      machineryCode,
    }).lean();
    if (existing) {
      return apiError(
        `Machinery ID "${machineryCode}" already exists (${existing.name}).`,
        409,
        'DUPLICATE_MACHINERY_CODE'
      );
    }

    const resolvedDriver =
      parsed.driverName?.trim() || parsed.defaultOperatorName?.trim() || '';

    const machine = await MachineryModel.create({
      machineryCode,
      name: parsed.name,
      owningCompany: parsed.owningCompany,
      driverName: resolvedDriver,
      category: parsed.category || 'General',
      plateNumber: parsed.plateNumber || undefined,
      defaultOperatorName: resolvedDriver || undefined,
      operatorWorkerId: parsed.operatorWorkerId || undefined,
      responsibleEngineer: parsed.responsibleEngineer || undefined,
      status: parsed.status,
      notes: parsed.notes || undefined,
    });

    await recordActivityLog({
      session: auth.session,
      actionType: 'MACHINERY_CREATED',
      entityType: 'Machinery',
      entityId: String(machine._id),
      module: 'machinery',
      roleName: auth.roleName,
      req,
      newValues: {
        machineryCode: machine.machineryCode,
        name: machine.name,
        owningCompany: machine.owningCompany,
        driverName: machine.driverName,
        status: machine.status,
      },
    });

    return apiSuccess({ machine }, 201);
    } catch (err) {
      return handleRouteError(err, 'POST /api/machinery');
    }
  });
}
