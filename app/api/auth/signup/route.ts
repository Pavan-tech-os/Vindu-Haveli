import { handle, ipOf } from '@/lib/api';
import { ApiError } from '@/lib/validate';
import { signup } from '@/lib/services/auth';
import { startSession, homeFor } from '@/lib/session';
import { limited } from '@/lib/rate-limit';
import { notifyNewCustomer } from '@/lib/notify';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const POST = handle('public', async ({ req, db, body }) => {
  if (limited('signup:' + ipOf(req), 10, 3600_000)) throw new ApiError(429, 'Too many sign-up attempts. Please try again later.');
  const { user } = await signup(db, body);
  await startSession(user.id);
  if (user.role === 'customer') await notifyNewCustomer(user); // owner is told about each new customer (once)
  return { user, redirect: homeFor(user.role) };
});
