import { handle } from '@/lib/api';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
import { initiateRefund, refundPreview } from '@/lib/services/refunds';
import { ApiError, bad, int } from '@/lib/validate';
import { limited } from '@/lib/rate-limit';

// Owner only (handle('owner') returns 401/403 to everyone else, including logged-in customers).
// GET  ?purpose=booking|order&refId=12  -> what the refund dialog shows (original amount, refundable amount, partial allowed?)
export const GET = handle('owner', async ({ req, db }) => {
  const q = new URL(req.url).searchParams;
  return refundPreview(db, String(q.get('purpose')), int(q.get('refId'), 'refId', 1, 1e9));
});

// POST { purpose, refId, amount?: rupees (omit = full refund), reason }  -> real Razorpay refund
export const POST = handle('owner', async ({ db, user, body }) => {
  if (limited(`refund:${user!.id}`, 15, 60_000)) throw new ApiError(429, 'Too many refund requests. Please wait a minute.');
  let amountPaise: number | null = null;
  if (body.amount != null && body.amount !== '') {
    const rupees = Number(body.amount);
    if (!Number.isFinite(rupees) || rupees <= 0) throw bad('Enter a valid refund amount.');
    amountPaise = Math.round(rupees * 100);
  }
  const refund = await initiateRefund(db, user!.id, { purpose: String(body.purpose), refId: int(body.refId, 'refId', 1, 1e9), amountPaise, reason: body.reason });
  return { refund };
});
