import { handle, ipOf } from '@/lib/api';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
import { createOrder, listUserOrders } from '@/lib/services/orders';
import { createIntent } from '@/lib/services/payments';
import { notifyOrderPlaced } from '@/lib/notify';
import { limited } from '@/lib/rate-limit';
import { ApiError } from '@/lib/validate';

export const GET = handle('customer', async ({ db, user }) => ({ orders: await listUserOrders(db, user!.id) }));

export const POST = handle('customer', async ({ req, db, user, body }) => {
  if (limited(`order:${user!.id}:${ipOf(req)}`, 20, 600_000)) throw new ApiError(429, 'Too many order attempts. Please wait a few minutes.');
  const order = await createOrder(db, user!, body); // totals are recomputed here from the trusted menu; the browser's amount is never used
  if (order.payment_method === 'cod') { await notifyOrderPlaced(order); return { order, intent: null }; }
  const intent = await createIntent(db, { purpose: 'order', refId: order.id, userId: user!.id, amountPaise: order.total * 100, receipt: order.code });
  return { order, intent };
});
