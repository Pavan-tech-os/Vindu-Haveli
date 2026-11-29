import { handle } from '@/lib/api';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
import { verifyRazorpay } from '@/lib/services/payments';
import { limited } from '@/lib/rate-limit';
import { ApiError } from '@/lib/validate';

// The browser only sends Razorpay's proof; the server checks signature, payment status, amount and ownership before anything is marked paid.
export const POST = handle('user', async ({ db, user, body }) => {
  if (limited(`verify:${user!.id}`, 20, 600_000)) throw new ApiError(429, 'Too many attempts. Please wait a few minutes.');
  const { payment, result } = await verifyRazorpay(db, user!.id, body);
  return { purpose: payment.purpose, code: (result as any).code };
});
