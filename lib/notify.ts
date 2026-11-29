// Business events -> emails. Each function is safe to await: it never throws and never touches payments or refunds.
// Every notification has a dedupe key, so retries (webhooks, double clicks) cannot send it twice.
import { Db, getDb } from './db';
import { dateLabel, minutesLabel } from './time';
import { BOOKING_PAY, METHOD, ORDER_PAY } from './labels';
import { inr } from './email-content';
import { sendCustomerEmail, sendOwnerEmail } from './notifications';
import { getBookingById } from './services/bookings';
import { getOrderById } from './services/orders';

const safely = async (fn: () => Promise<unknown>) => { try { await fn(); } catch (e) { console.error('[notify]', e); } };
type Rows = [string, unknown][];

const bookingRows = (b: any, forOwner = false): Rows => [['Booking ID', b.code], ['Table', `${b.table_label}${b.table_seats ? ` (${b.table_seats} seats)` : ''}`], ['Date', dateLabel(b.booking_date)],
  ['Time', `${minutesLabel(b.start_min)} to ${minutesLabel(b.end_min)}`], ['Guests', b.guests],
  ...(forOwner ? ([['Customer', b.customer_name], ['Phone', b.customer_phone], ['Email', b.customer_email], ['Notes', b.notes]] as Rows) : []),
  ['Advance', `${inr(b.advance_paise / 100)} · ${BOOKING_PAY[b.payment_status] ?? b.payment_status}`]];
const orderRows = (o: any, forOwner = false): Rows => [['Order ID', o.code], ['Type', o.order_type === 'dine_in' ? `Dine-in at ${o.table_label ?? 'table'}` : 'Delivery'],
  ...(forOwner ? ([['Customer', o.customer_name], ['Phone', o.customer_phone], ['Address', o.address], ['Instructions', o.instructions]] as Rows) : []),
  ['Payment', `${METHOD[o.payment_method] ?? o.payment_method} · ${ORDER_PAY[o.payment_status] ?? o.payment_status}`], ['Total', inr(o.total)]];
const itemsOf = (o: any) => (o.items ?? []).map((i: any) => ({ qty: i.qty, name: i.name, unit_price: i.unit_price }));
const userOf = async (userId: number) => (await getDb()).prepare('SELECT name, email FROM users WHERE id = ?').get(userId);

// ---------- BOOKINGS ----------
/** Advance payment verified: customer gets "payment successful", owner gets "new booking". Auto-confirmed bookings also get the confirmation. */
export const notifyBookingPaid = (b: any) => safely(async () => {
  const base = { name: b.customer_name, code: b.code, purpose: 'booking', amount: b.advance_paise / 100, rows: bookingRows(b) };
  await sendCustomerEmail('payment_successful', { ...base, to: b.customer_email, awaitingApproval: b.status === 'pending' }, { dedupeKey: `c:bk-paid:${b.id}` });
  await sendOwnerEmail('new_booking', { code: b.code, when: `${dateLabel(b.booking_date)} ${minutesLabel(b.start_min)}`, rows: bookingRows(b, true) }, { dedupeKey: `o:bk-new:${b.id}` });
  if (b.status === 'confirmed') await sendCustomerEmail('booking_confirmation', { ...base, to: b.customer_email }, { dedupeKey: `c:bk-status:${b.id}:confirmed` });
});

/** Owner accepted / rejected / cancelled a booking. */
export const notifyCustomerBooking = (b: any) => safely(async () => {
  if (!b?.customer_email) return;
  const type = b.status === 'confirmed' ? 'booking_confirmation' : b.status === 'rejected' ? 'booking_rejection' : b.status === 'cancelled' ? 'booking_cancellation' : null; if (!type) return;
  const refund: Rows = b.payment_status === 'refund_pending' ? [['Refund', `${inr(b.advance_paise / 100)} will be refunded by the restaurant`]] : [];
  await sendCustomerEmail(type, { to: b.customer_email, name: b.customer_name, code: b.code, reason: b.status_reason, rows: [...bookingRows(b), ...refund] }, { dedupeKey: `c:bk-status:${b.id}:${b.status}` });
});

/** Customer cancelled their own booking: tell the customer and the owner. */
export const notifyBookingCancelledByCustomer = (b: any) => safely(async () => {
  await notifyCustomerBooking(b);
  await sendOwnerEmail('booking_cancelled', { code: b.code, reason: b.status_reason, rows: bookingRows(b, true) }, { dedupeKey: `o:bk-cancel:${b.id}` });
});

// ---------- ORDERS ----------
/** Order placed: online payment verified, or Cash on Delivery created. */
export const notifyOrderPlaced = (o: any) => safely(async () => {
  const u = await userOf(o.user_id);
  if (u?.email) await sendCustomerEmail('order_confirmation', { to: u.email, name: u.name, code: o.code, method: o.payment_method, purpose: 'order', amount: o.total, rows: orderRows(o), items: itemsOf(o) }, { dedupeKey: `c:ord-placed:${o.id}` });
  await sendOwnerEmail('new_order', { code: o.code, type: o.order_type === 'dine_in' ? 'dine-in' : 'delivery', amount: o.total, rows: orderRows(o, true), items: itemsOf(o) }, { dedupeKey: `o:ord-new:${o.id}` });
});

/** Owner moved an order forward or cancelled it. `o.from_status` tells us whether a cancel was a rejection (from 'new'). */
export const notifyCustomerOrder = (o: any) => safely(async () => {
  const u = await userOf(o.user_id); if (!u?.email) return;
  const refund: Rows = o.payment_status === 'refund_pending' ? [['Refund', `${inr(o.total)} will be refunded by the restaurant`]] : [];
  const base = { to: u.email, name: u.name, code: o.code, reason: o.cancel_reason, rows: [...orderRows(o), ...refund], items: itemsOf(o) };
  const key = `c:ord-status:${o.id}:${o.status}`;
  if (o.status === 'accepted') await sendCustomerEmail('order_accepted', base, { dedupeKey: key });
  else if (o.status === 'cancelled') await sendCustomerEmail(o.from_status === 'new' ? 'order_rejected' : 'order_cancelled', base, { dedupeKey: key });
  else if (o.status === 'ready' || o.status === 'completed') await sendCustomerEmail('order_status_update', { ...base, status: o.status === 'ready' ? 'Ready' : 'Completed' }, { dedupeKey: key });
});

// ---------- PAYMENTS ----------
export const notifyPaymentFailed = (p: { id: number; purpose: string; ref_id: number; user_id: number; amount_paise: number }, reason: string, key: string) => safely(async () => {
  const u = await userOf(p.user_id); if (!u?.email) return;
  const e = p.purpose === 'booking' ? await getBookingById(await getDb(), p.ref_id) : await getOrderById(await getDb(), p.ref_id);
  await sendCustomerEmail('payment_failed', { to: u.email, name: u.name, code: e?.code, purpose: p.purpose, amount: p.amount_paise / 100, reason }, { dedupeKey: `c:pay-fail:${key}` });
});
/** To the owner only: a payment could not be verified or applied. `key` makes repeated alerts for the same problem collapse into one email. */
export const notifyPaymentAlert = (message: string, key: string, code?: string) => safely(async () => { await sendOwnerEmail('payment_alert', { message, code }, { dedupeKey: `o:pay-alert:${key}` }); });

// ---------- REFUNDS ----------
export type RefundMail = 'initiated' | 'processed' | 'failed';
export const notifyRefund = (refundId: number, kind: RefundMail) => safely(async () => {
  const db = await getDb(); const rf = await db.prepare('SELECT * FROM refunds WHERE id = ?').get(refundId); if (!rf) return;
  const e = rf.purpose === 'booking' ? await getBookingById(db, rf.ref_id) : await getOrderById(db, rf.ref_id); if (!e) return;
  const u = await userOf(rf.purpose === 'booking' ? e.user_id : e.user_id);
  const rows: Rows = [[rf.purpose === 'booking' ? 'Booking ID' : 'Order ID', e.code], ['Refund amount', inr(rf.amount_paise / 100)], ['Refund ID', rf.provider_refund_id], ['Refund reason', rf.reason], ['Status', kind === 'processed' ? 'Processed' : kind === 'failed' ? 'Failed' : 'Initiated']];
  const data = { code: e.code, purpose: rf.purpose, amount: rf.amount_paise / 100, rows };
  if (u?.email) await sendCustomerEmail(kind === 'initiated' ? 'refund_initiated' : kind === 'processed' ? 'refund_processed' : 'refund_failed', { ...data, to: u.email, name: u.name }, { dedupeKey: `c:rf-${kind}:${refundId}` });
  if (kind === 'initiated') await sendOwnerEmail('refund_initiated', { ...data, rows: [...rows, ['Customer', e.customer_name]] }, { dedupeKey: `o:rf-initiated:${refundId}` });
  if (kind === 'failed') await sendOwnerEmail('refund_failed', { ...data, reason: rf.error, rows: [...rows, ['Customer', e.customer_name], ['Error', rf.error]] }, { dedupeKey: `o:rf-failed:${refundId}` });
});

// ---------- ACCOUNTS & SUMMARY ----------
export const notifyNewCustomer = (u: { id: number; name: string; email: string; phone: string }) => safely(async () => {
  await sendOwnerEmail('new_customer', { name: u.name, rows: [['Name', u.name], ['Email', u.email], ['Phone', u.phone]] }, { dedupeKey: `o:new-customer:${u.id}` });
});

export async function sendDailySummary(db: Db, date: string) {
  const one = async (sql: string, ...a: any[]) => (await db.prepare(sql).get(...a)) ?? {};
  const bk = await one("SELECT COUNT(*) n FROM reservations WHERE booking_date = ? AND status IN ('pending','confirmed','seated','completed')", date);
  const od = await one("SELECT COUNT(*) n, COALESCE(SUM(total),0) t FROM orders WHERE substr(created_at,1,10) = ? AND status != 'cancelled' AND payment_status IN ('paid','demo','cod')", date);
  const pay = await one("SELECT COALESCE(SUM(amount_paise),0) t FROM payments WHERE status = 'paid' AND substr(verified_at,1,10) = ?", date);
  return sendOwnerEmail('daily_summary', { date, message: `Summary for ${date}.`, rows: [['Table bookings today', bk.n], ['Food orders today', od.n], ['Order value', inr(od.t)], ['Online payments verified', inr(pay.t / 100)]] }, { dedupeKey: `o:daily:${date}` });
}
