import { NextRequest } from 'next/server';
import { z } from 'zod';
import { connectToDatabase } from '@/lib/db/mongoose';
import { WorkerModel } from '@/lib/db/models/Worker';
import { AttendanceModel } from '@/lib/db/models/Attendance';
import { requirePermission } from '@/lib/rbac/engine';
import { operationalDateSchema } from '@/lib/validation/schemas';
import { parseWhatsAppAttendanceText } from '@/lib/whatsapp-parser';
import { apiSuccess, handleRouteError } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

const whatsappParseSchema = z.object({
  operationalDate: operationalDateSchema,
  rawText: z.string().min(1, 'Please paste WhatsApp attendance text.').max(100000),
});

export async function POST(req: NextRequest) {
  try {
    const resolved = await requirePermission(req, 'workforce.attendance.create');
    if ('errorResponse' in resolved) return resolved.errorResponse;

    await connectToDatabase();
    const body = await req.json();
    const parsed = whatsappParseSchema.parse(body);

    const [workers, existingAttendance] = await Promise.all([
      WorkerModel.find({ mergedIntoId: { $exists: false } })
        .select('_id workerCode arabicName aliases englishName category status')
        .lean(),
      AttendanceModel.find({ operationalDate: parsed.operationalDate })
        .select('workerId')
        .lean(),
    ]);

    const existingIds = new Set(existingAttendance.map((a) => String(a.workerId)));
    const searchable = workers.map((w) => ({
      _id: String(w._id),
      workerCode: w.workerCode,
      arabicName: w.arabicName,
      aliases: w.aliases || [],
      englishName: w.englishName,
      category: w.category,
      status: w.status,
    }));

    const rows = parseWhatsAppAttendanceText(parsed.rawText, searchable, existingIds);

    return apiSuccess({
      operationalDate: parsed.operationalDate,
      totalLinesParsed: rows.length,
      counts: {
        high: rows.filter((r) => r.confidence === 'high').length,
        medium: rows.filter((r) => r.confidence === 'medium').length,
        low: rows.filter((r) => r.confidence === 'low').length,
        unknown: rows.filter((r) => r.confidence === 'unknown').length,
        duplicatesInPaste: rows.filter((r) => r.isDuplicateInPaste).length,
        alreadyRecordedToday: rows.filter((r) => r.alreadyRecordedToday).length,
      },
      rows,
    });
  } catch (err) {
    return handleRouteError(err, 'POST /api/attendance/whatsapp-parse');
  }
}
