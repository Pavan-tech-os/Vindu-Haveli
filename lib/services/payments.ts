// Payments. Real mode uses Razorpay (REST API, no SDK). The browser is NEVER trusted: only this server marks a payment as paid.
// Demo mode exists for local development only and is impossible in production.
import crypto from 'node:crypto';
import { Db } from '../db';
import { ApiError } from '../validate';
import { safeEqual } from '../password';
import { RzpError, hasKeys, hmac, rzp } from '../razorpay';
import { markBookingPaid } from './bookings';
import { markOrderPaid } from './orders';
import { applyRefundEvent } from './refunds';
import { notifyBookingPaid, notifyOrderPlaced, notifyPaymentAlert, notifyPaymentFailed } from '../notify';

export type PayMode = 'razorpay' | 'demo' | 'disabled';
/** Demo payments need ALLOW_DEMO_PAYMENTS=true AND a non-production build AND no Razorpay keys. Otherwise they cannot happen. */
export const demoAllowed = () => process.env.ALLOW_DEMO_PAYMENTS === 'true' && process.env.NODE_ENV !== 'production';
export const payMode = (): PayMode => (hasKeys() ? 'razorpay' : demoAllowed() ? 'demo' : 'disabled');

export interface Intent { paymentId: number; mode: 'razorpay' | 'demo'; amountPaise: number; currency: 'INR'; razorpayOrderId?: string; keyId?: string }
const intentOf = (p: any, mode: 'razorpay' | 'demo'): Intent => ({ paymentId: p.id, mode, amountPaise: p.amount_paise, currency: 'INR', razorpayOrderId: p.provider_order_id ?? undefined, keyId: mode === 'razorpay' ? process.env.RAZORPAY_KEY_ID : undefined });

export async function createIntent(db: Db, a: { purpose: 'booking' | 'order'; refId: number; userId: number; amountPaise: number; receipt: string }, f: typeof fetch = fetch, now = Date.now()): Promise<Intent> {
  const mode = payMode();
  if (mode === 'disabled') throw new ApiError(503, 'Online payments are not configured yet. Please contact the restaurant.');
  if (!Number.isInteger(a.amountPaise) || a.amountPaise < 100) throw new ApiError(400, 'Invalid payment amount.');
  // Never charge twice for the same booking/order.
  if (await db.prepare("SELECT 1 FROM payments WHERE purpose = ? AND ref_id = ? AND status IN ('paid','demo')").get(a.purpose, a.refId)) throw new ApiError(409, 'This has already been paid.');
  if (mode === 'razorpay') {
    // Re-use a recent unpaid Razorpay order instead of opening a second one: once an order is paid it cannot be paid again.
    const open = await db.prepare("SELECT * FROM payments WHERE purpose = ? AND ref_id = ? AND provider = 'razorpay' AND status = 'created' AND amount_paise = ? AND created_at > ? ORDER BY id DESC LIMIT 1")
      .get(a.purpose, a.refId, a.amountPaise, new Date(now - 30 * 60_000).toISOString());
    if (open) return intentOf(open, 'razorpay');
  }
  let providerOrderId: string | null = null;
  if (mode === 'razorpay') {
    try { providerOrderId = (await rzp(f, 'POST', '/orders', { amount: a.amountPaise, currency: 'INR', receipt: a.receipt.slice(0, 40), notes: { purpose: a.purpose, ref: String(a.refId) } })).id; }
    catch (e: any) { console.error('[razorpay] order create failed', e instanceof RzpError ? `${e.status} ${e.code}` : e); throw new ApiError(502, 'The payment provider could not start the payment. Please try again.'); }
  }
  const row = await db.prepare(`INSERT INTO payments (purpose, ref_id, user_id, provider, provider_order_id, amount_paise, status, created_at) VALUES (?,?,?,?,?,?, 'created', ?)`)
    .run(a.purpose, a.refId, a.userId, mode, providerOrderId, a.amountPaise, new Date(now).toISOString());
  return intentOf({ id: Number(row.lastInsertRowid), amount_paise: a.amountPaise, provider_order_id: providerOrderId }, mode);
}

/** Applies a paid payment to its booking/order (idempotent) and sends the notifications (deduplicated). */
async function apply(db: Db, p: any, demo: boolean) {
  if (p.purpose === 'booking') {
    const b = await markBookingPaid(db, p.ref_id, demo);
    if (b) await notifyBookingPaid(b);
    return b;
  }
  const o = await markOrderPaid(db, p.ref_id, demo);
  if (o) await notifyOrderPlaced(o);
  return o;
}

/** Browser reports success -> we verify the signature, ask Razorpay for the payment, check amount/currency/status, then settle atomically. */
export async function verifyRazorpay(db: Db, userId: number, i: { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string }, f: typeof fetch = fetch, now = Date.now()) {
  if (payMode() !== 'razorpay') throw new ApiError(400, 'Razorpay is not enabled.');
  const p = await db.prepare("SELECT * FROM payments WHERE provider = 'razorpay' AND provider_order_id = ? AND user_id = ?").get(String(i.razorpay_order_id ?? ''), userId);
  if (!p) throw new ApiError(404, 'Payment not found.');
  if (p.status === 'paid') return { payment: p, result: await apply(db, p, false) }; // duplicate verification: nothing changes
  const expected = hmac(process.env.RAZORPAY_KEY_SECRET!, `${p.provider_order_id}|${i.razorpay_payment_id}`);
  if (typeof i.razorpay_signature !== 'string' || !safeEqual(expected, i.razorpay_signature)) {
    await notifyPaymentAlert(`A payment signature did not match for Razorpay order ${p.provider_order_id}. No booking/order was confirmed.`, `sig:${p.provider_order_id}`);
    throw new ApiError(400, 'Payment verification failed. You have not been charged for this booking/order unless your bank says otherwise; contact us with your payment ID.');
  }
  const pay = await confirmWithProvider(p, String(i.razorpay_payment_id), f);
  return { payment: p, result: await settle(db, p, String(i.razorpay_payment_id), pay?.method ?? null, now) };
}

async function confirmWithProvider(p: any, paymentId: string, f: typeof fetch) {
  let pay: any;
  try { pay = await rzp(f, 'GET', `/payments/${encodeURIComponent(paymentId)}`); } catch { throw new ApiError(502, 'Could not confirm the payment with the provider. Please contact us.'); }
  if (pay.order_id !== p.provider_order_id || pay.amount !== p.amount_paise || (pay.currency && pay.currency !== 'INR')) throw new ApiError(400, 'Payment details do not match this order.');
  if (pay.status === 'authorized') {
    try { pay = await rzp(f, 'POST', `/payments/${encodeURIComponent(paymentId)}/capture`, { amount: p.amount_paise, currency: 'INR' }); } catch { throw new ApiError(502, 'Payment was authorised but could not be captured. Please contact us.'); }
  }
  if (pay.status !== 'captured') throw new ApiError(400, 'The payment has not been completed.');
  return pay;
}

async function settle(db: Db, p: any, providerPaymentId: string, method: string | null, now: number) {
  // Atomic: only the first caller flips created -> paid. A second verify/webhook at the same moment changes 0 rows and is harmless.
  await db.prepare("UPDATE payments SET status = 'paid', provider_payment_id = ?, method = ?, verified_at = ? WHERE id = ? AND status != 'paid'").run(providerPaymentId, method, new Date(now).toISOString(), p.id);
  try { return await apply(db, p, false); }
  catch (e: any) {
    if (e instanceof ApiError && e.status === 409) await notifyPaymentAlert(`A verified payment arrived but the table was already taken (payment ${providerPaymentId}). The booking is marked refund-pending: open Payments & Refunds.`, `conflict:${p.id}`);
    throw e;
  }
}

/** Demo mode only (development). Marks the booking/order as DEMO-paid; no money is moved and receipts say so. */
export async function demoConfirm(db: Db, userId: number, paymentId: number) {
  if (payMode() !== 'demo') throw new ApiError(400, 'Demo payments are disabled.');
  const p = await db.prepare("SELECT * FROM payments WHERE id = ? AND user_id = ? AND provider = 'demo'").get(paymentId, userId);
  if (!p) throw new ApiError(404, 'Payment not found.');
  if (p.status !== 'demo') await db.prepare("UPDATE payments SET status = 'demo', verified_at = ? WHERE id = ?").run(new Date().toISOString(), p.id);
  return { payment: p, result: await apply(db, p, true) };
}

/** Razorpay webhook (server-to-server): payment.captured / order.paid / payment.failed / refund.processed / refund.failed. Deduplicated per event id. */
export async function handleWebhook(db: Db, raw: string, signature: string | null, eventId: string | null = null, now = Date.now()) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) throw new ApiError(503, 'Webhook secret not configured.');
  if (!signature || !safeEqual(hmac(secret, raw), signature)) throw new ApiError(400, 'Bad signature.');
  const ev = JSON.parse(raw);
  const id = eventId || 'body:' + crypto.createHash('sha256').update(raw).digest('hex');
  const claim = await db.prepare('INSERT OR IGNORE INTO webhook_events (event_id, event, received_at) VALUES (?,?,?)').run(id, String(ev.event ?? ''), new Date(now).toISOString());
  if (!claim.changes) return { duplicate: true }; // Razorpay retried an event we already handled
  try { return await processEvent(db, ev, now); }
  catch (e) { await db.prepare('DELETE FROM webhook_events WHERE event_id = ?').run(id); throw e; } // let Razorpay retry; handlers below are idempotent
}

async function processEvent(db: Db, ev: any, now: number) {
  const pay = ev?.payload?.payment?.entity;
  if (ev.event === 'refund.processed' || ev.event === 'refund.failed') { await applyRefundEvent(db, ev.event === 'refund.processed' ? 'processed' : 'failed', ev?.payload?.refund?.entity, now); return { ok: true }; }
  if (ev.event === 'payment.failed' && pay?.order_id) {
    const p = await db.prepare("SELECT * FROM payments WHERE provider = 'razorpay' AND provider_order_id = ?").get(pay.order_id);
    if (!p || p.status === 'paid') return { ignored: true };
    const reason = String(pay.error_description || pay.error_reason || 'Payment declined').slice(0, 200);
    await db.prepare('UPDATE payments SET failure_reason = ? WHERE id = ?').run(reason, p.id); // the Razorpay order stays open so the customer can retry
    await notifyPaymentFailed(p, reason, String(pay.id));
    return { ok: true };
  }
  if (!['payment.captured', 'order.paid'].includes(ev.event) || !pay?.order_id) return { ignored: true };
  const p = await db.prepare("SELECT * FROM payments WHERE provider = 'razorpay' AND provider_order_id = ?").get(pay.order_id);
  if (!p || p.status === 'paid' || pay.amount !== p.amount_paise) return { ignored: true };
  try { await settle(db, p, pay.id, pay.method ?? null, now); }
  catch (e) { if (e instanceof ApiError && e.status === 409) return { ok: true, conflict: true }; throw e; } // payment is recorded; the booking is refund-pending, so do not make Razorpay retry
  return { ok: true };
}
