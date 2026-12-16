import { NextRequest, NextResponse } from 'next/server';
import mongoose from 'mongoose';
import {
  connectToDatabase,
  getDatabaseDiagnostics,
  isMongoConfigured,
} from '@/lib/db/mongoose';
import { redactSensitiveFields } from '@/lib/logger';
import { getDamascusToday, OPERATIONAL_TIMEZONE } from '@/lib/timezone';
import { withTimedRoute } from '@/lib/api-helpers';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withTimedRoute(req, 'GET /api/health', async () => {
    const configured = isMongoConfigured();
    let dbConnected = false;
    let dbPingMs: number | null = null;
    let dbError: string | null = null;

    if (configured) {
      const dbStart = performance.now();
      try {
        await connectToDatabase();
        dbConnected = mongoose.connection.readyState === 1;
        if (dbConnected && mongoose.connection.db) {
          await mongoose.connection.db.admin().ping();
          dbPingMs = Math.round((performance.now() - dbStart) * 100) / 100;
        }
      } catch (err) {
        dbConnected = false;
        const raw = err instanceof Error ? err.message : 'Unable to connect to MongoDB.';
        dbError = String(redactSensitiveFields(raw));
      }
    }

    const diagnostics = getDatabaseDiagnostics();

    return NextResponse.json(
      {
        ok: true,
        data: {
          configured,
          dbConnected,
          dbState: diagnostics.state,
          dbPingMs,
          reconnectCount: diagnostics.reconnectCount,
          pool: diagnostics.pool,
          dbError,
          timezone: OPERATIONAL_TIMEZONE,
          operationalDateToday: getDamascusToday(),
          serverTimeUtc: new Date().toISOString(),
        },
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  });
}
