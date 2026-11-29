// A tiny fake Razorpay used by the refund/email tests. Records every call so tests can assert what was (not) sent.
import crypto from 'node:crypto';
import { Db } from '@/lib/db';
import { createBooking, ownerSetStatus } from '@/lib/services/bookings';
import { createIntent, verifyRazorpay } from '@/lib/services/payments';
import { NOW, addUser } from './helpers';

export const KEY = 'rzp_test_key', SECRET = 'topsecret', WH = 'whsec';
export const setKeys = (on: boolean) => { process.env.ALLOW_DEMO_PAYMENTS = 'true'; if (on) { process.env.RAZORPAY_KEY_ID = KEY; process.env.RAZORPAY_KEY_SECRET = SECRET; process.env.RAZORPAY_WEBHOOK_SECRET = WH; } else { delete process.env.RAZORPAY_KEY_ID; delete process.env.RAZORPAY_KEY_SECRET; delete process.env.RAZORPAY_WEBHOOK_SECRET; } };
export const sign = (o: string, p: string) => crypto.createHmac('sha256', SECRET).update(`${o}|${p}`).digest('hex');
export const whSig = (raw: string) => crypto.createHmac('sha256', WH).update(raw).digest('hex');

export interface Rzp { f: typeof fetch; calls: { method: string; path: string; headers: Record<string, string>; body: any }[]; refundPosts: () => any[]; opts: { paymentStatus: string; amountRefunded: number; refundResponse: () => any; failWith?: 'timeout' | 400 | 500; listItems: any[] } }
export function mockRzp(amountPaise: number): Rzp {
  const opts: Rzp['opts'] = { paymentStatus: 'captured', amountRefunded: 0, refundResponse: () => ({ id: 'rfnd_1', status: 'pending' }), listItems: [] };
  const calls: Rzp['calls'] = [];
  const f = (async (url: string, init: any = {}) => {
    const path = url.replace('https://api.razorpay.com/v1', ''); const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method: init.method ?? 'GET', path, headers: init.headers ?? {}, body });
    const ok = (j: any) => ({ ok: true, status: 200, json: async () => j });
    if (path === '/orders') return ok({ id: 'order_ABC' });
    if (path.endsWith('/refund') && init.method === 'POST') {
      if (opts.failWith === 'timeout') { const e: any = new Error('aborted'); e.name = 'AbortError'; throw e; }
      if (opts.failWith === 400) return { ok: false, status: 400, json: async () => ({ error: { code: 'BAD_REQUEST_ERROR', description: 'The refund amount provided is greater than amount captured' } }) };
      if (opts.failWith === 500) return { ok: false, status: 500, json: async () => ({ error: { code: 'SERVER_ERROR', description: 'boom' } }) };
      const r = opts.refundResponse(); opts.listItems.push({ ...r, notes: body.notes, amount: body.amount }); return ok({ ...r, amount: body.amount, payment_id: 'pay_1' });
    }
    if (/\/payments\/[^/]+\/refunds/.test(path)) return ok({ items: opts.listItems });
    if (path.startsWith('/refunds/')) return ok(opts.listItems.find((x) => x.id === path.split('/')[2]) ?? { id: path.split('/')[2], status: 'pending' });
    if (path.includes('/capture')) return ok({ id: 'pay_1', order_id: 'order_ABC', amount: amountPaise, status: 'captured', method: 'upi' });
    return ok({ id: 'pay_1', order_id: 'order_ABC', amount: amountPaise, currency: 'INR', status: opts.paymentStatus, amount_refunded: opts.amountRefunded, method: 'upi' });
  }) as any;
  return { f, calls, refundPosts: () => calls.filter((c) => c.method === 'POST' && c.path.endsWith('/refund')), opts };
}

const book = { date: '2026-11-13', start: 19 * 60, guests: 2, tableId: 1, name: 'Asha Rao', phone: '9876543210' };
/** A booking that was really paid through (mocked) Razorpay and then REJECTED by the owner => payment_status 'refund_pending'. */
export async function paidRejectedBooking(db: Db, rz: Rzp, amountPaise = 20000, tableId = 1) {
  const owner = await addUser(db, 'owner', 9); const u = await addUser(db, 'customer', 1);
  const b = await createBooking(db, u, { ...book, tableId }, NOW);
  await createIntent(db, { purpose: 'booking', refId: b.id, userId: u.id, amountPaise: b.advance_paise, receipt: b.code }, rz.f);
  await verifyRazorpay(db, u.id, { razorpay_order_id: 'order_ABC', razorpay_payment_id: 'pay_1', razorpay_signature: sign('order_ABC', 'pay_1') }, rz.f);
  const rej = await ownerSetStatus(db, b.id, 'rejected', 'Fully booked');
  return { owner, user: u, booking: rej };
}
