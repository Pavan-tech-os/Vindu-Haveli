import { handle } from '@/lib/api';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
import { expireHolds, ownerListBookings } from '@/lib/services/bookings';
import { isDate } from '@/lib/time';

// Owner's reservation list (the dashboard calls GET /api/owner/bookings?date=&q=).
export const GET = handle('owner', async ({ req, db }) => {
  await expireHolds(db);
  const q = new URL(req.url).searchParams; const date = q.get('date') || undefined;
  return { bookings: await ownerListBookings(db, { date: date && isDate(date) ? date : undefined, q: q.get('q')?.slice(0, 60) || undefined }) };
});
