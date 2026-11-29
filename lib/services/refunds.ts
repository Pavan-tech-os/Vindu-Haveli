// REAL Razorpay refunds. Rules enforced here (not in the browser):
//  - only the owner can start one (route is owner-only), only for a rejected/cancelled PAID booking/order (payment_status = refund_pending)
//  - the payment must be CAPTURED at Razorpay (we ask Razorpay, we do not trust our own copy)
//  - amount <= captured amount - refunds already made/in progress (full or partial; partial can be switched off in Settings)
//  - one refund in flight per payment (unique index) + Razorpay's X-Refund-Idempotency key => no duplicate refunds, even on timeouts
//  - "processed" is only recorded when Razorpay says processed (API response or webhook), never assumed
//  - emails are sent afterwards and can fail without affecting any refund state
import crypto from 'node:crypto';
import { Db, tx } from '../db';
import { ApiError, bad, str } from '../validate';
import { RzpError, rzp } from '../razorpay';
import { getSettings } from '../settings';
import { notifyRefund } from '../notify';

const IN_FLIGHT = `('initiating','unknown','pending')`;
const COUNTED = `('initiating','unknown','pending','processed')`;
export type RefundRow = { id: number; payment_id: number; purpose: 'booking' | 'order'; ref_id: number; provider_refund_id: string | null; idempotency_key: string; amount_paise: number; reason: string; status: string; error: string; created_at: string; processed_at: string | null };

const entityOf = async (db: Db, purpose: string, id: number) => db.prepare(purpose === 'booking' ? 'SELECT * FROM reservations WHERE id = ?' : 'SELECT * FROM orders WHERE id = ?').get(id);
const paymentFor = (db: Db, purpose: string, refId: number) => db.prepare("SELECT * FROM payments WHERE purpose = ? AND ref_id = ? AND provider = 'razorpay' AND status = 'paid' AND provider_payment_id IS NOT NULL ORDER BY id DESC LIMIT 1").get(purpose, refId);
const refundedSoFar = async (db: Db, paymentId: number): Promise<number> => Number((await db.prepare(`SELECT COALESCE(SUM(amount_paise),0) AS s FROM refunds WHERE payment_id = ? AND status IN ${COUNTED}`).get(paymentId)).s);

/** What the refund dialog shows: original amount, what can still be refunded, and whether partial refunds are allowed. */
export async function refundPreview(db: Db, purpose: string, refId: number) {
  if (purpose !== 'booking' && purpose !== 'order') throw bad('Unknown type.');
  const entity = await entityOf(db, purpose, refId); if (!entity) throw new ApiError(404, 'Not found.');
  const payment = await paymentFor(db, purpose, refId);
  const history = payment ? await db.prepare('SELECT * FROM refunds WHERE payment_id = ? ORDER BY id DESC').all(payment.id) : [];
  const s = await getSettings(db);
  return {
    code: entity.code, paymentStatus: entity.payment_status, canRefund: entity.payment_status === 'refund_pending' && !!payment,
    payment: payment ? { id: payment.id, providerPaymentId: payment.provider_payment_id, amountPaise: payment.amount_paise, method: payment.method } : null,
    refundablePaise: payment ? Math.max(0, payment.amount_paise - (await refundedSoFar(db, payment.id))) : 0, allowPartial: !!s.allow_partial_refund, history,
  };
}

/** Steps 8-12 of the refund workflow. `amountPaise` omitted = full remaining amount. */
export async function initiateRefund(db: Db, ownerId: number, input: { purpose: string; refId: number; amountPaise?: number | null; reason: unknown }, f: typeof fetch = fetch, now = Date.now()) {
  if (input.purpose !== 'booking' && input.purpose !== 'order') throw bad('Unknown type.');
  const reason = str(input.reason, 'Refund reason', 300, 3);
  const entity = await entityOf(db, input.purpose, input.refId); if (!entity) throw new ApiError(404, 'Not found.');
  if (entity.payment_status !== 'refund_pending') throw bad(entity.payment_status === 'refunded' ? 'This has already been refunded.' : 'A refund can only be started for a rejected or cancelled booking/order that was paid online.');
  const payment = await paymentFor(db, input.purpose, input.refId);
  if (!payment) throw new ApiError(409, 'No verified Razorpay payment was found for this booking/order, so there is nothing to refund online.');

  // Ask Razorpay, do not trust our own copy: must be captured, and tell us how much is already refunded.
  let live: any;
  try { live = await rzp(f, 'GET', `/payments/${encodeURIComponent(payment.provider_payment_id)}`); }
  catch { throw new ApiError(502, 'Could not check the payment with Razorpay. Nothing was refunded; please try again.'); }
  if (live.status !== 'captured') throw bad(`Only captured payments can be refunded (Razorpay says this payment is "${live.status}").`);
  const providerRemaining = live.amount - Number(live.amount_refunded ?? 0);
  const settings = await getSettings(db);

  let refund: RefundRow;
  try { refund = await tx(db, async (t) => {
    const remaining = Math.min(payment.amount_paise - (await refundedSoFar(t, payment.id)), providerRemaining);
    if (await t.prepare(`SELECT 1 FROM refunds WHERE payment_id = ? AND status IN ${IN_FLIGHT}`).get(payment.id)) throw new ApiError(409, 'A refund is already in progress for this payment. Use "Check status" instead of starting another.');
    if (remaining < 100) throw bad('Nothing is left to refund on this payment.');
    const amount = input.amountPaise == null ? remaining : input.amountPaise;
    if (!Number.isInteger(amount) || amount < 100) throw bad('Refund amount must be at least ₹1.');
    if (amount > remaining) throw bad(`You can refund at most ₹${(remaining / 100).toFixed(2)} (the captured amount minus earlier refunds).`);
    if (amount < remaining && !settings.allow_partial_refund) throw bad('Partial refunds are turned off in Settings. Refund the full amount.');
    const iso = new Date(now).toISOString();
    const key = `vhrf-${payment.id}-${crypto.randomBytes(8).toString('hex')}`; // 10+ chars, letters/digits/-/_ only: what Razorpay requires
    const r = await t.prepare(`INSERT INTO refunds (payment_id, purpose, ref_id, idempotency_key, amount_paise, reason, status, initiated_by, created_at, updated_at) VALUES (?,?,?,?,?,?, 'initiating', ?, ?, ?)`)
      .run(payment.id, input.purpose, input.refId, key, amount, reason, ownerId, iso, iso);
    return (await t.prepare('SELECT * FROM refunds WHERE id = ?').get(Number(r.lastInsertRowid))) as RefundRow;
  }); } catch (e: any) { if (/UNIQUE/i.test(String(e?.message))) throw new ApiError(409, 'A refund is already in progress for this payment.'); throw e; }
  return sendToRazorpay(db, refund, payment, entity.code, f, now);
}

/** Calls Razorpay. Network trouble leaves the row as 'unknown' (never retried blindly); a definite rejection marks it 'failed'. */
async function sendToRazorpay(db: Db, refund: RefundRow, payment: any, code: string, f: typeof fetch, now: number) {
  try {
    const r = await rzp(f, 'POST', `/payments/${encodeURIComponent(payment.provider_payment_id)}/refund`,
      { amount: refund.amount_paise, speed: 'normal', receipt: String(code).slice(0, 40), notes: { vh_key: refund.idempotency_key, vh_ref: `${refund.purpose}:${refund.ref_id}`, reason: refund.reason.slice(0, 200) } },
      { 'X-Refund-Idempotency': refund.idempotency_key });
    return await recordProviderRefund(db, refund.id, r, now);
  } catch (e: any) {
    if (e instanceof RzpError && e.status >= 400 && e.status < 500 && e.status !== 409 && e.status !== 429) { // definite rejection by Razorpay
      await db.prepare("UPDATE refunds SET status = 'failed', error = ?, updated_at = ? WHERE id = ? AND status IN ('initiating','unknown')").run(`${e.code}: ${e.message}`.slice(0, 300), new Date(now).toISOString(), refund.id);
      await notifyRefund(refund.id, 'failed');
      return (await db.prepare('SELECT * FROM refunds WHERE id = ?').get(refund.id)) as RefundRow;
    }
    if (e instanceof RzpError) { // timeout / network / 5xx / 409 in progress / 429: we do NOT know what happened
      await db.prepare("UPDATE refunds SET status = 'unknown', error = ?, updated_at = ? WHERE id = ? AND status = 'initiating'").run(`${e.code}: ${e.message}`.slice(0, 300), new Date(now).toISOString(), refund.id);
      return (await db.prepare('SELECT * FROM refunds WHERE id = ?').get(refund.id)) as RefundRow;
    }
    throw e;
  }
}

/** Stores Razorpay's real refund state. Never moves a refund out of processed/failed, never upgrades pending to processed by assumption. */
async function recordProviderRefund(db: Db, refundId: number, r: any, now = Date.now()): Promise<RefundRow> {
  const status = r?.status === 'processed' ? 'processed' : r?.status === 'failed' ? 'failed' : 'pending';
  const iso = new Date(now).toISOString();
  const upd = await db.prepare(`UPDATE refunds SET provider_refund_id = COALESCE(provider_refund_id, ?), status = ?, error = ?, updated_at = ?, processed_at = ? WHERE id = ? AND status IN ${IN_FLIGHT}`)
    .run(r?.id ?? null, status, status === 'failed' ? 'Razorpay reported this refund as failed.' : '', iso, status === 'processed' ? iso : null, refundId);
  const row = (await db.prepare('SELECT * FROM refunds WHERE id = ?').get(refundId)) as RefundRow;
  if (upd.changes) { // first time we learn this state
    if (row.status === 'processed') await finalize(db, row, now);
    else if (row.status === 'failed') await notifyRefund(row.id, 'failed');
    else await notifyRefund(row.id, 'initiated');
  }
  return row;
}

/** A processed refund closes the booking/order's refund_pending state. Atomic, so a webhook + a manual check cannot both do it. */
async function finalize(db: Db, row: RefundRow, now: number) {
  const table = row.purpose === 'booking' ? 'reservations' : 'orders';
  await db.prepare(`UPDATE ${table} SET payment_status = 'refunded', updated_at = ? WHERE id = ? AND payment_status = 'refund_pending'`).run(new Date(now).toISOString(), row.ref_id);
  await notifyRefund(row.id, 'processed');
}

/** Owner "Check status" / "Retry" button. First asks Razorpay what happened; only re-sends (with the SAME idempotency key) if Razorpay has no record. */
export async function syncRefund(db: Db, refundId: number, f: typeof fetch = fetch, now = Date.now()) {
  const row = (await db.prepare('SELECT * FROM refunds WHERE id = ?').get(refundId)) as RefundRow | undefined; if (!row) throw new ApiError(404, 'Refund not found.');
  if (!['initiating', 'unknown', 'pending'].includes(row.status)) throw bad(row.status === 'failed' ? 'This refund failed. Start a new refund instead.' : 'This refund is already complete.');
  const payment = await db.prepare('SELECT * FROM payments WHERE id = ?').get(row.payment_id);
  let found: any = null;
  try {
    if (row.provider_refund_id) found = await rzp(f, 'GET', `/refunds/${encodeURIComponent(row.provider_refund_id)}`);
    else {
      const list = await rzp(f, 'GET', `/payments/${encodeURIComponent(payment.provider_payment_id)}/refunds?count=100`);
      found = (list?.items ?? []).find((x: any) => x?.notes?.vh_key === row.idempotency_key) ?? null;
    }
  } catch { throw new ApiError(502, 'Could not reach Razorpay to check this refund. Nothing was changed; try again in a minute.'); }
  if (found) return recordProviderRefund(db, row.id, found, now);
  if (row.status === 'pending') return row; // pending but Razorpay returned nothing: leave as is
  const entity = await entityOf(db, row.purpose, row.ref_id);
  return sendToRazorpay(db, row, payment, entity?.code ?? '', f, now); // same key => Razorpay returns the original refund if it did exist
}

/** Webhook: refund.processed / refund.failed. Matches our row by Razorpay refund id or by the key we put in notes. */
export async function applyRefundEvent(db: Db, outcome: 'processed' | 'failed', ent: any, now = Date.now()) {
  if (!ent?.id) return;
  let row = (await db.prepare('SELECT * FROM refunds WHERE provider_refund_id = ?').get(ent.id)) ?? (ent.notes?.vh_key ? await db.prepare('SELECT * FROM refunds WHERE idempotency_key = ?').get(String(ent.notes.vh_key)) : undefined);
  if (!row) { // a refund created directly in the Razorpay dashboard: record it so the history stays complete
    const p = await db.prepare('SELECT * FROM payments WHERE provider_payment_id = ?').get(String(ent.payment_id ?? ''));
    if (!p) return;
    const iso = new Date(now).toISOString();
    await db.prepare(`INSERT OR IGNORE INTO refunds (payment_id, purpose, ref_id, provider_refund_id, idempotency_key, amount_paise, reason, status, created_at, updated_at, processed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
      .run(p.id, p.purpose, p.ref_id, ent.id, `ext-${ent.id}`, Number(ent.amount), 'Issued from the Razorpay dashboard', outcome, iso, iso, outcome === 'processed' ? iso : null);
    return;
  }
  await recordProviderRefund(db, row.id, { id: ent.id, status: outcome }, now);
}

export const listRefunds = (db: Db, paymentId: number) => db.prepare('SELECT * FROM refunds WHERE payment_id = ? ORDER BY id DESC').all(paymentId);
