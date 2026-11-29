import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { freshDb } from './helpers';
import { KEY, mockRzp, paidRejectedBooking, setKeys, whSig } from './rzp-mock';
import { initiateRefund, refundPreview, syncRefund } from '@/lib/services/refunds';
import { handleWebhook } from '@/lib/services/payments';
import { ownerSetStatus } from '@/lib/services/bookings';
import { updateSettings } from '@/lib/settings';
import { ledger } from '@/lib/services/ledger';

const setup = async (amount = 20000) => { setKeys(true); const db = await freshDb(); const rz = mockRzp(amount); const x = await paidRejectedBooking(db, rz, amount); return { db, rz, ...x }; };
const evt = (event: string, refund: any) => JSON.stringify({ event, payload: { refund: { entity: refund } } });
const row = async (db: any, id = 1) => db.prepare('SELECT * FROM refunds WHERE id = ?').get(id);
const bk = async (db: any, id: number) => db.prepare('SELECT payment_status FROM reservations WHERE id = ?').get(id);

test('owner rejects a paid booking -> refund_pending, NOT refunded; nothing is sent to Razorpay yet', async () => {
  const { db, rz, booking } = await setup();
  assert.equal(booking.status, 'rejected'); assert.equal(booking.payment_status, 'refund_pending'); assert.equal(rz.refundPosts().length, 0);
  const pv = await refundPreview(db, 'booking', booking.id); assert.equal(pv.canRefund, true); assert.equal(pv.payment!.amountPaise, 20000); assert.equal(pv.refundablePaise, 20000); assert.equal(pv.allowPartial, true);
  setKeys(false);
});

test('full refund: really calls POST /payments/{id}/refund with an idempotency key; pending is NOT success; webhook refund.processed completes it', async () => {
  const { db, rz, owner, booking } = await setup();
  const r = await initiateRefund(db, owner.id, { purpose: 'booking', refId: booking.id, reason: 'Table unavailable' }, rz.f);
  const post = rz.refundPosts()[0];
  assert.equal(post.path, '/payments/pay_1/refund'); assert.equal(post.body.amount, 20000);
  assert.match(post.headers['X-Refund-Idempotency'], /^[A-Za-z0-9_-]{10,}$/); assert.equal(post.headers['X-Refund-Idempotency'], r.idempotency_key);
  assert.ok(!JSON.stringify(post.body).includes('topsecret'));
  assert.equal(r.status, 'pending'); assert.equal(r.provider_refund_id, 'rfnd_1'); assert.equal((await bk(db, booking.id)).payment_status, 'refund_pending'); // still pending, not "refunded"
  const raw = evt('refund.processed', { id: 'rfnd_1', status: 'processed', payment_id: 'pay_1', amount: 20000, notes: { vh_key: r.idempotency_key } });
  assert.deepEqual(await handleWebhook(db, raw, whSig(raw), 'evt_a'), { ok: true });
  const done = await row(db); assert.equal(done.status, 'processed'); assert.ok(done.processed_at); assert.equal((await bk(db, booking.id)).payment_status, 'refunded');
  assert.deepEqual(await handleWebhook(db, raw, whSig(raw), 'evt_a'), { duplicate: true }); // duplicate webhook is ignored
  await assert.rejects(handleWebhook(db, raw, 'bad-signature', 'evt_b'), /Bad signature/);
  setKeys(false);
});

test('Razorpay says processed immediately -> refunded; asking again is refused (no duplicate refund)', async () => {
  const { db, rz, owner, booking } = await setup(); rz.opts.refundResponse = () => ({ id: 'rfnd_1', status: 'processed' });
  const r = await initiateRefund(db, owner.id, { purpose: 'booking', refId: booking.id, reason: 'Fully booked' }, rz.f);
  assert.equal(r.status, 'processed'); assert.equal((await bk(db, booking.id)).payment_status, 'refunded');
  await assert.rejects(initiateRefund(db, owner.id, { purpose: 'booking', refId: booking.id, reason: 'again' }, rz.f), /already been refunded/);
  assert.equal(rz.refundPosts().length, 1); setKeys(false);
});

test('partial refund: allowed by default, blocked when switched off, never above the refundable amount', async () => {
  const { db, rz, owner, booking } = await setup();
  await assert.rejects(initiateRefund(db, owner.id, { purpose: 'booking', refId: booking.id, amountPaise: 20100, reason: 'too much' }, rz.f), /at most ₹200\.00/);
  await updateSettings(db, { allow_partial_refund: 0 });
  await assert.rejects(initiateRefund(db, owner.id, { purpose: 'booking', refId: booking.id, amountPaise: 15000, reason: 'partial' }, rz.f), /Partial refunds are turned off/);
  await updateSettings(db, { allow_partial_refund: 1 }); rz.opts.refundResponse = () => ({ id: 'rfnd_1', status: 'processed' });
  const r = await initiateRefund(db, owner.id, { purpose: 'booking', refId: booking.id, amountPaise: 15000, reason: 'Keep cancellation fee' }, rz.f);
  assert.equal(r.amount_paise, 15000); assert.equal(rz.refundPosts()[0].body.amount, 15000); assert.equal(r.status, 'processed');
  const lg = await ledger(db, {}); assert.equal(lg.stats.totalRefundedPaise, 15000); assert.equal(lg.rows[0].refunded_paise, 15000);
  setKeys(false);
});

test('only CAPTURED payments, and earlier refunds at Razorpay are respected', async () => {
  const { db, rz, owner, booking } = await setup(); rz.opts.paymentStatus = 'authorized';
  await assert.rejects(initiateRefund(db, owner.id, { purpose: 'booking', refId: booking.id, reason: 'x y z' }, rz.f), /Only captured payments/); assert.equal(rz.refundPosts().length, 0);
  rz.opts.paymentStatus = 'captured'; rz.opts.amountRefunded = 5000; // Razorpay says ₹50 already refunded elsewhere
  await assert.rejects(initiateRefund(db, owner.id, { purpose: 'booking', refId: booking.id, amountPaise: 20000, reason: 'x y z' }, rz.f), /at most ₹150\.00/);
  setKeys(false);
});

test('only a rejected/cancelled paid booking can be refunded; demo/unpaid cannot', async () => {
  const { db, rz, owner, booking } = await setup();
  await db.prepare("UPDATE reservations SET payment_status = 'paid' WHERE id = ?").run(booking.id);
  await assert.rejects(initiateRefund(db, owner.id, { purpose: 'booking', refId: booking.id, reason: 'x y z' }, rz.f), /rejected or cancelled/);
  await assert.rejects(initiateRefund(db, owner.id, { purpose: 'booking', refId: booking.id, reason: '' }, rz.f), /reason/i);
  setKeys(false);
});

test('Razorpay rejects the refund -> status failed, booking stays refund_pending, a NEW attempt is allowed', async () => {
  const { db, rz, owner, booking } = await setup(); rz.opts.failWith = 400;
  const r = await initiateRefund(db, owner.id, { purpose: 'booking', refId: booking.id, reason: 'Fully booked' }, rz.f);
  assert.equal(r.status, 'failed'); assert.match(r.error, /BAD_REQUEST_ERROR/); assert.equal((await bk(db, booking.id)).payment_status, 'refund_pending');
  rz.opts.failWith = undefined; rz.opts.refundResponse = () => ({ id: 'rfnd_2', status: 'pending' });
  const r2 = await initiateRefund(db, owner.id, { purpose: 'booking', refId: booking.id, reason: 'Retry after failure' }, rz.f);
  assert.notEqual(r2.idempotency_key, r.idempotency_key); assert.equal(r2.status, 'pending');
  // a failed refund can never flip to processed later
  assert.equal((await row(db, 1)).status, 'failed');
  const raw = evt('refund.processed', { id: 'rfnd_x', status: 'processed', payment_id: 'pay_1', amount: 20000, notes: { vh_key: r.idempotency_key } });
  await handleWebhook(db, raw, whSig(raw), 'evt_late'); assert.equal((await row(db, 1)).status, 'failed');
  setKeys(false);
});

test('refund.failed webhook marks a pending refund failed and leaves the booking refund_pending', async () => {
  const { db, rz, owner, booking } = await setup();
  const r = await initiateRefund(db, owner.id, { purpose: 'booking', refId: booking.id, reason: 'Fully booked' }, rz.f);
  const raw = evt('refund.failed', { id: 'rfnd_1', status: 'failed', payment_id: 'pay_1', amount: 20000 });
  await handleWebhook(db, raw, whSig(raw), 'evt_f'); assert.equal((await row(db)).status, 'failed'); assert.equal((await bk(db, booking.id)).payment_status, 'refund_pending'); void r; setKeys(false);
});

test('duplicate refund prevention: a second request while one is pending is refused (and the DB index backs it up)', async () => {
  const { db, rz, owner, booking } = await setup();
  await initiateRefund(db, owner.id, { purpose: 'booking', refId: booking.id, reason: 'Fully booked' }, rz.f);
  await assert.rejects(initiateRefund(db, owner.id, { purpose: 'booking', refId: booking.id, reason: 'double click' }, rz.f), /already in progress/);
  assert.equal(rz.refundPosts().length, 1);
  await assert.rejects(db.prepare("INSERT INTO refunds (payment_id, purpose, ref_id, idempotency_key, amount_paise, status, created_at, updated_at) VALUES (1,'booking',1,'dup-key-123456',100,'pending','x','x')").run(), /UNIQUE/);
  setKeys(false);
});

test('network timeout: outcome unknown, NOT retried blindly; check-status finds it or re-sends with the SAME key', async () => {
  const { db, rz, owner, booking } = await setup(); rz.opts.failWith = 'timeout';
  const r = await initiateRefund(db, owner.id, { purpose: 'booking', refId: booking.id, reason: 'Fully booked' }, rz.f);
  assert.equal(r.status, 'unknown'); assert.equal(rz.refundPosts().length, 1); assert.equal((await bk(db, booking.id)).payment_status, 'refund_pending');
  await assert.rejects(initiateRefund(db, owner.id, { purpose: 'booking', refId: booking.id, reason: 'again' }, rz.f), /already in progress/); assert.equal(rz.refundPosts().length, 1);
  // Case A: Razorpay never got it -> re-send with the same idempotency key
  rz.opts.failWith = undefined; const a = await syncRefund(db, r.id, rz.f);
  assert.equal(rz.refundPosts().length, 2); assert.equal(rz.refundPosts()[1].headers['X-Refund-Idempotency'], r.idempotency_key); assert.equal(a.status, 'pending');
  setKeys(false);
});

test('network timeout, but Razorpay DID create the refund: check-status adopts it without sending another', async () => {
  const { db, rz, owner, booking } = await setup(); rz.opts.failWith = 'timeout';
  const r = await initiateRefund(db, owner.id, { purpose: 'booking', refId: booking.id, reason: 'Fully booked' }, rz.f);
  rz.opts.failWith = undefined; rz.opts.listItems.push({ id: 'rfnd_77', status: 'processed', notes: { vh_key: r.idempotency_key }, amount: 20000 });
  const s = await syncRefund(db, r.id, rz.f); assert.equal(rz.refundPosts().length, 1); assert.equal(s.provider_refund_id, 'rfnd_77'); assert.equal(s.status, 'processed'); assert.equal((await bk(db, booking.id)).payment_status, 'refunded');
  await assert.rejects(syncRefund(db, r.id, rz.f), /already complete/); setKeys(false);
});

test('Razorpay 5xx is also "unknown", never "failed" or "refunded"', async () => {
  const { db, rz, owner, booking } = await setup(); rz.opts.failWith = 500;
  assert.equal((await initiateRefund(db, owner.id, { purpose: 'booking', refId: booking.id, reason: 'Fully booked' }, rz.f)).status, 'unknown'); setKeys(false);
});

test('refund history, ledger totals and filters', async () => {
  const { db, rz, owner, booking } = await setup(); rz.opts.refundResponse = () => ({ id: 'rfnd_1', status: 'processed' });
  await initiateRefund(db, owner.id, { purpose: 'booking', refId: booking.id, reason: 'Fully booked' }, rz.f);
  const pv = await refundPreview(db, 'booking', booking.id); assert.equal(pv.history.length, 1); assert.equal(pv.history[0].provider_refund_id, 'rfnd_1'); assert.equal(pv.canRefund, false);
  const all = await ledger(db, {}); assert.equal(all.stats.successfulPayments, 1); assert.equal(all.stats.bookingPaymentsPaise, 20000); assert.equal(all.stats.refundsProcessed, 1); assert.equal(all.stats.totalRefundedPaise, 20000);
  for (const q of ['pay_1', 'rfnd_1', booking.code, 'User 1']) assert.equal((await ledger(db, { q })).rows.length, 1, q);
  assert.equal((await ledger(db, { refundStatus: 'processed' })).rows.length, 1); assert.equal((await ledger(db, { refundStatus: 'failed' })).rows.length, 0); assert.equal((await ledger(db, { purpose: 'order' })).rows.length, 0);
  setKeys(false);
});

test('a refund created in the Razorpay dashboard is recorded in the history via webhook', async () => {
  const { db, booking } = await setup(); void booking;
  const raw = evt('refund.processed', { id: 'rfnd_dash', status: 'processed', payment_id: 'pay_1', amount: 5000 });
  await handleWebhook(db, raw, whSig(raw), 'evt_dash'); const r = await db.prepare("SELECT * FROM refunds WHERE provider_refund_id = 'rfnd_dash'").get();
  assert.equal(r.amount_paise, 5000); assert.equal(r.status, 'processed'); setKeys(false);
});

test('refund + email routes are OWNER-ONLY and the old "mark refunded by hand" path is gone', () => {
  for (const f of ['app/api/owner/refunds/route.ts', 'app/api/owner/refunds/[id]/route.ts', 'app/api/owner/payments/route.ts']) {
    const src = fs.readFileSync(f, 'utf8'); assert.ok(!/handle\('(public|user|customer)'/.test(src), f); assert.ok(/handle\('owner'/.test(src), f);
  }
  assert.ok(!/ownerMarkRefunded|ownerOrderRefunded/.test(fs.readFileSync('lib/services/bookings.ts', 'utf8') + fs.readFileSync('lib/services/orders.ts', 'utf8')));
  for (const f of ['app/api/owner/bookings/[id]/route.ts', 'app/api/owner/orders/[id]/route.ts']) assert.match(fs.readFileSync(f, 'utf8'), /410/);
  void KEY; void ownerSetStatus;
});
