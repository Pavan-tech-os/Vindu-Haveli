import { handle } from '@/lib/api';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
import { ledger } from '@/lib/services/ledger';
import { isDate } from '@/lib/time';

// Owner only. Totals + transaction history; filters: q (payment/refund/booking/order id or customer), purpose, payStatus, refundStatus, date.
export const GET = handle('owner', async ({ req, db }) => {
  const q = new URL(req.url).searchParams; const date = q.get('date') || undefined;
  return ledger(db, { q: q.get('q') || undefined, purpose: q.get('purpose') || undefined, payStatus: q.get('payStatus') || undefined, refundStatus: q.get('refundStatus') || undefined, date: date && isDate(date) ? date : undefined });
});
