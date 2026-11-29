import test from 'node:test';
import assert from 'node:assert/strict';
import { freshDb } from './helpers';
import { mockRzp, paidRejectedBooking, setKeys, sign, whSig } from './rzp-mock';
import { sendCustomerEmail, sendOwnerEmail } from '@/lib/notifications';
import { buildCustomerEmail, buildOwnerEmail, CustomerEmailType, OwnerEmailType } from '@/lib/email-content';
import { createBooking } from '@/lib/services/bookings';
import { createIntent, handleWebhook, verifyRazorpay } from '@/lib/services/payments';
import { initiateRefund } from '@/lib/services/refunds';
import { NOW, addUser } from './helpers';

const realFetch = globalThis.fetch;
const sent: any[] = []; let mode: 'ok' | 'fail' = 'ok';
const fakeEmailJs = async (url: string, init: any) => { if (!String(url).includes('emailjs.com')) return realFetch(url, init); sent.push(JSON.parse(init.body)); return mode === 'ok' ? ({ ok: true, status: 200, text: async () => 'OK' } as any) : ({ ok: false, status: 500, text: async () => 'down' } as any); };
const cfg = (on = true) => { for (const k of ['EMAILJS_SERVICE_ID', 'NEXT_PUBLIC_EMAILJS_PUBLIC_KEY', 'EMAILJS_PRIVATE_KEY', 'EMAILJS_CUSTOMER_TEMPLATE_ID', 'EMAILJS_OWNER_TEMPLATE_ID']) delete process.env[k];
  if (on) Object.assign(process.env, { EMAILJS_SERVICE_ID: 'service_x', NEXT_PUBLIC_EMAILJS_PUBLIC_KEY: 'pub_key', EMAILJS_PRIVATE_KEY: 'priv_secret', EMAILJS_CUSTOMER_TEMPLATE_ID: 'template_customer', EMAILJS_OWNER_TEMPLATE_ID: 'template_owner', OWNER_EMAIL: 'owner@real.example' }); };
const reset = async () => { sent.length = 0; mode = 'ok'; cfg(true); (globalThis as any).fetch = fakeEmailJs; return freshDb(); };
const VARS = ['to_email', 'to_name', 'reply_to', 'email_type', 'subject', 'heading', 'greeting', 'message_html', 'status_label', 'status_color', 'details_html', 'reference', 'action_url', 'action_label', 'restaurant_name', 'restaurant_phone', 'restaurant_address', 'restaurant_hours', 'year'];

test('exactly TWO templates: customer mail -> customer template id, owner mail -> owner template id; same variable set, different content', async () => {
  const db = await reset();
  await sendCustomerEmail('booking_confirmation', { to: 'a@x.com', name: 'Asha Rao', code: 'VH1024', amount: 200, status: 'Confirmed', heading: 'Your table is confirmed!', message: 'Thank you for choosing Vindu Haveli.' });
  await sendCustomerEmail('refund_failed', { to: 'a@x.com', name: 'Asha Rao', code: 'VH1024', purpose: 'booking' });
  await sendOwnerEmail('new_order', { code: 'VH-OD-1', amount: 450 });
  assert.equal(sent.length, 3);
  assert.deepEqual(sent.map((s) => s.template_id), ['template_customer', 'template_customer', 'template_owner']);
  for (const s of sent) { assert.equal(s.service_id, 'service_x'); assert.equal(s.user_id, 'pub_key'); assert.equal(s.accessToken, 'priv_secret'); assert.deepEqual(Object.keys(s.template_params).sort(), [...VARS].sort()); }
  assert.equal(sent[0].template_params.heading, 'Your table is confirmed!'); assert.equal(sent[0].template_params.status_label, 'Confirmed'); assert.equal(sent[1].template_params.status_label, 'Refund failed'); assert.notEqual(sent[0].template_params.status_color, sent[1].template_params.status_color);
  assert.ok(!JSON.stringify(sent.map((s) => s.template_params)).includes('priv_secret'));
  assert.equal((await db.prepare("SELECT COUNT(*) n FROM email_log WHERE status = 'sent'").get()).n, 3);
});

test('every one of the 18 customer and 12 owner email types builds a complete email', () => {
  const C: CustomerEmailType[] = ['booking_confirmation', 'booking_rejection', 'booking_cancellation', 'payment_successful', 'payment_failed', 'order_confirmation', 'order_accepted', 'order_rejected', 'order_cancelled', 'refund_initiated', 'refund_processed', 'refund_failed', 'otp_verification', 'password_reset', 'booking_reminder', 'order_status_update', 'account_notification', 'announcement'];
  const O: OwnerEmailType[] = ['new_booking', 'new_order', 'payment_received', 'booking_cancelled', 'order_cancelled', 'rejection_request', 'refund_initiated', 'refund_failed', 'new_customer', 'daily_summary', 'system_notice', 'payment_alert'];
  for (const t of C) { const b = buildCustomerEmail(t, { name: 'Asha', code: 'VH1', amount: 200, otp: '123456', message: t === 'announcement' ? 'We are open on Diwali.' : undefined }); assert.ok(b.subject && b.heading && b.statusLabel && b.actionUrl.startsWith('http'), t); }
  for (const t of O) { const b = buildOwnerEmail(t, { code: 'VH1', amount: 200, message: 'x', reason: 'y' }); assert.ok(b.subject && b.heading && b.statusLabel, t); }
  assert.match(buildCustomerEmail('otp_verification', { otp: '482913' }).detailsHtml, /482913/);
  assert.equal(buildCustomerEmail('announcement', { subject: 'Diwali hours', heading: 'Open late!', message: 'We are open till 1 AM.' }).subject, 'Diwali hours');
});

test('duplicate notifications are prevented; a FAILED send may be retried; invalid addresses are skipped', async () => {
  const db = await reset();
  assert.equal(await sendCustomerEmail('order_accepted', { to: 'a@x.com', code: 'C1' }, { dedupeKey: 'k1' }), 'sent');
  assert.equal(await sendCustomerEmail('order_accepted', { to: 'a@x.com', code: 'C1' }, { dedupeKey: 'k1' }), 'duplicate'); assert.equal(sent.length, 1);
  mode = 'fail'; assert.equal(await sendCustomerEmail('order_accepted', { to: 'b@x.com', code: 'C2' }, { dedupeKey: 'k2' }), 'failed');
  mode = 'ok'; assert.equal(await sendCustomerEmail('order_accepted', { to: 'b@x.com', code: 'C2' }, { dedupeKey: 'k2' }), 'sent'); // retry after failure is allowed
  assert.equal((await db.prepare("SELECT attempts FROM email_log WHERE dedupe_key = 'k2'").get()).attempts, 2);
  assert.equal(await sendCustomerEmail('order_accepted', { to: 'not-an-email', code: 'C3' }, { dedupeKey: 'k3' }), 'skipped');
  assert.equal(await sendCustomerEmail('order_accepted', { to: 'a@x.com,evil@x.com', code: 'C4' }, { dedupeKey: 'k4' }), 'skipped');
});

test('owner address comes only from server settings; callers cannot redirect owner mail', async () => {
  await reset();
  await sendOwnerEmail('system_notice', { to: 'attacker@evil.com', message: 'hi' } as any);
  assert.equal(sent[0].template_params.to_email, 'owner@real.example');
});

test('not configured -> skipped and logged, never throws; customer text is HTML-escaped', async () => {
  const db = await reset(); cfg(false);
  assert.equal(await sendCustomerEmail('payment_successful', { to: 'a@x.com', code: 'C1' }), 'skipped'); assert.equal(sent.length, 0);
  assert.equal((await db.prepare("SELECT status FROM email_log ORDER BY id DESC LIMIT 1").get()).status, 'skipped');
  cfg(true); await sendCustomerEmail('booking_confirmation', { to: 'a@x.com', name: 'X', code: 'C1', rows: [['Customer', '<script>alert(1)</script>']] });
  assert.ok(!sent[0].template_params.details_html.includes('<script>')); assert.match(sent[0].template_params.details_html, /&lt;script&gt;/);
});

test('email delivery failure NEVER undoes a payment or a refund', async () => {
  const db = await reset(); setKeys(true); mode = 'fail';
  const rz = mockRzp(20000); const { owner, booking, user } = await paidRejectedBooking(db, rz);
  assert.equal((await db.prepare('SELECT status FROM payments WHERE id = 1').get()).status, 'paid'); void user;
  rz.opts.refundResponse = () => ({ id: 'rfnd_1', status: 'processed' });
  const r = await initiateRefund(db, owner.id, { purpose: 'booking', refId: booking.id, reason: 'Fully booked' }, rz.f);
  assert.equal(r.status, 'processed'); assert.equal((await db.prepare('SELECT payment_status FROM reservations WHERE id = ?').get(booking.id)).payment_status, 'refunded');
  assert.ok((await db.prepare("SELECT COUNT(*) n FROM email_log WHERE status = 'failed'").get()).n > 0); setKeys(false);
});

test('booking paid: customer gets payment email + owner gets new-booking email ONCE, even after duplicate verify and duplicate webhook', async () => {
  const db = await reset(); setKeys(true); const rz = mockRzp(20000);
  const u = await addUser(db); const b = await createBooking(db, u, { date: '2026-11-13', start: 19 * 60, guests: 2, tableId: 1, name: 'Asha Rao', phone: '9876543210' }, NOW);
  await createIntent(db, { purpose: 'booking', refId: b.id, userId: u.id, amountPaise: b.advance_paise, receipt: b.code }, rz.f);
  const proof = { razorpay_order_id: 'order_ABC', razorpay_payment_id: 'pay_1', razorpay_signature: sign('order_ABC', 'pay_1') };
  await verifyRazorpay(db, u.id, proof, rz.f); await verifyRazorpay(db, u.id, proof, rz.f);
  const raw = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_1', order_id: 'order_ABC', amount: 20000 } } } });
  await handleWebhook(db, raw, whSig(raw), 'evt_p'); await handleWebhook(db, raw, whSig(raw), 'evt_p');
  const kinds = sent.map((s) => `${s.template_id}:${s.template_params.email_type}`).sort();
  assert.deepEqual(kinds, ['template_customer:payment_successful', 'template_owner:new_booking']);
  setKeys(false);
});

test('refund emails: customer initiated + failed, owner initiated + failed alert, each exactly once (duplicate webhook sends nothing)', async () => {
  const db = await reset(); setKeys(true); const rz = mockRzp(20000); const { owner, booking } = await paidRejectedBooking(db, rz); sent.length = 0;
  const r = await initiateRefund(db, owner.id, { purpose: 'booking', refId: booking.id, reason: 'Fully booked' }, rz.f);
  const raw = JSON.stringify({ event: 'refund.failed', payload: { refund: { entity: { id: 'rfnd_1', status: 'failed', payment_id: 'pay_1', amount: 20000 } } } });
  await handleWebhook(db, raw, whSig(raw), 'e1'); await handleWebhook(db, raw, whSig(raw), 'e1'); void r;
  const kinds = sent.map((s) => `${s.template_id.replace('template_', '')}:${s.template_params.email_type}`).sort();
  assert.deepEqual(kinds, ['customer:refund_failed', 'customer:refund_initiated', 'owner:refund_failed', 'owner:refund_initiated']);
  setKeys(false); (globalThis as any).fetch = realFetch;
});
