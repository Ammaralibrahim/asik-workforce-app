import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import { connectToDatabase, isMongoConfigured } from '@/lib/db/mongoose';
import { getDamascusToday, OPERATIONAL_TIMEZONE } from '@/lib/timezone';

export const dynamic = 'force-dynamic';

export async function GET() {
  const configured = isMongoConfigured();
  let dbConnected = false;
  let dbError: string | null = null;

  if (configured) {
    try {
      await connectToDatabase();
      dbConnected = mongoose.connection.readyState === 1;
    } catch (err) {
      dbConnected = false;
      dbError = err instanceof Error ? err.message : 'Unable to connect to MongoDB.';
    }
  }

  return NextResponse.json(
    {
      ok: true,
      data: {
        configured,
        dbConnected,
        dbError,
        timezone: OPERATIONAL_TIMEZONE,
        operationalDateToday: getDamascusToday(),
      },
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
