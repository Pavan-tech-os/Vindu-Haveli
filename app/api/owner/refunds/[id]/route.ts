import { handle } from '@/lib/api';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
import { syncRefund } from '@/lib/services/refunds';
import { int } from '@/lib/validate';

// "Check status" / "Retry": asks Razorpay what happened first and only re-sends with the SAME idempotency key (never a new refund).
export const POST = handle('owner', async ({ db, params }) => ({ refund: await syncRefund(db, int(params.id, 'id', 1, 1e9)) }));
