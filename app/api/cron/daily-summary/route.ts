import { NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { sendDailySummary } from '@/lib/notify';
import { nowInTz } from '@/lib/time';
import { TZ } from '@/lib/services/bookings';
import { safeEqual } from '@/lib/password';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// Vercel Cron calls this daily (see vercel.json) with "Authorization: Bearer <CRON_SECRET>". Without CRON_SECRET the route is disabled.
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !safeEqual(req.headers.get('authorization') ?? '', `Bearer ${secret}`)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return NextResponse.json({ result: await sendDailySummary(await getDb(), nowInTz(TZ()).date) });
}
