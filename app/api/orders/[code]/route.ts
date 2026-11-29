import { handle } from '@/lib/api';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
import { getOrderByCode } from '@/lib/services/orders';
import { ApiError } from '@/lib/validate';

// One order by its code. Customers can only read their own; the owner can read any.
export const GET = handle('user', async ({ db, user, params }) => {
  const o = await getOrderByCode(db, params.code);
  if (!o || (user!.role !== 'owner' && o.user_id !== user!.id)) throw new ApiError(404, 'Order not found.');
  return { order: o };
});
