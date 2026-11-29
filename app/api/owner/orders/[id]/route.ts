import { handle } from '@/lib/api';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
import { ownerSetOrderStatus } from '@/lib/services/orders';
import { ApiError, int, optStr } from '@/lib/validate';
import { notifyCustomerOrder } from '@/lib/notify';

export const PATCH = handle('owner', async ({ db, params, body }) => {
  const id = int(params.id, 'id', 1, 1e9);
  if (body.action === 'refunded') throw new ApiError(410, 'Marking a refund as done by hand is no longer possible. Use "Initiate refund".');
  const order = await ownerSetOrderStatus(db, id, String(body.status ?? ''), optStr(body.reason, 'Reason', 300));
  await notifyCustomerOrder(order); // accepted / rejected / cancelled / ready / completed email (each sent once)
  return { order };
});
