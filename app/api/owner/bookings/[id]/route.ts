import { handle } from '@/lib/api';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
import { ownerSetStatus } from '@/lib/services/bookings';
import { ApiError, int, optStr } from '@/lib/validate';
import { notifyCustomerBooking } from '@/lib/notify';

// Accept / reject / cancel / seat / complete. Refunds are NOT done here any more: they go through /api/owner/refunds (real Razorpay refund).
export const PATCH = handle('owner', async ({ db, params, body }) => {
  const id = int(params.id, 'id', 1, 1e9);
  if (body.action === 'refunded') throw new ApiError(410, 'Marking a refund as done by hand is no longer possible. Use "Initiate refund".');
  const booking = await ownerSetStatus(db, id, String(body.status ?? ''), optStr(body.reason, 'Reason', 300));
  await notifyCustomerBooking(booking); // accepted / rejected / cancelled email to the customer (sent once)
  return { booking };
});
