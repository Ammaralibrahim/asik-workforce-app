import { NextRequest, NextResponse } from 'next/server';
import { connectToDatabase } from '@/lib/db/mongoose';
import { ActivityLogModel } from '@/lib/db/models/ActivityLog';
import { buildAuditFilter } from '@/app/api/activity-log/route';
import { requirePermission } from '@/lib/rbac/engine';
import { recordActivityLog } from '@/lib/audit';
import { handleRouteError, NO_CACHE_API_HEADERS } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

function csvEscape(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export async function GET(req: NextRequest) {
  try {
    const resolved = await requirePermission(req, 'audit.logs.export');
    if ('errorResponse' in resolved) return resolved.errorResponse;
    const { auth } = resolved;

    await connectToDatabase();
    const { searchParams } = new URL(req.url);
    const format = searchParams.get('format') === 'json' ? 'json' : 'csv';
    const filter = buildAuditFilter(searchParams);

    const logs = await ActivityLogModel.find(filter)
      .sort({ timestamp: -1 })
      .limit(2000)
      .lean();

    await recordActivityLog({
      session: auth.session,
      actionType: 'AUDIT_LOGS_EXPORTED',
      entityType: 'ActivityLog',
      entityId: `export_${Date.now()}`,
      module: 'audit',
      roleName: auth.roleName,
      req,
      newValues: { format, exportedCount: logs.length },
    });

    const stamp = new Date().toISOString().slice(0, 10);

    if (format === 'json') {
      const payload = JSON.stringify(
        { exportedAt: new Date().toISOString(), count: logs.length, logs },
        null,
        2
      );
      return new NextResponse(payload, {
        status: 200,
        headers: {
          ...NO_CACHE_API_HEADERS,
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': `attachment; filename="ASIK-Audit-Log-${stamp}.json"`,
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }

    const header = [
      'Timestamp',
      'Actor Name',
      'Actor ID',
      'Role',
      'Module',
      'Action',
      'Entity Type',
      'Entity ID',
      'Operational Date',
      'Reason',
      'Previous Values',
      'New Values',
    ];

    const lines = [header.join(',')];
    for (const log of logs) {
      lines.push(
        [
          csvEscape(new Date(log.timestamp).toISOString()),
          csvEscape(log.userName),
          csvEscape(log.actorId || log.userId),
          csvEscape(log.roleName || ''),
          csvEscape(log.module || ''),
          csvEscape(log.actionType),
          csvEscape(log.entityType),
          csvEscape(log.entityId),
          csvEscape(log.operationalDate || ''),
          csvEscape(log.reason || ''),
          csvEscape(log.previousValues ? JSON.stringify(log.previousValues) : ''),
          csvEscape(log.newValues ? JSON.stringify(log.newValues) : ''),
        ].join(',')
      );
    }

    const csvContent = '\uFEFF' + lines.join('\n');
    return new NextResponse(csvContent, {
      status: 200,
      headers: {
        ...NO_CACHE_API_HEADERS,
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="ASIK-Audit-Log-${stamp}.csv"`,
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err) {
    return handleRouteError(err, 'GET /api/activity-log/export');
  }
}
