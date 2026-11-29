// Builds the dynamic content (subject, heading, message, status, details table, action link) for EVERY email.
// The two EmailJS templates only contain the branded layout; all wording below is generated here.
import { esc } from './mail';
import { RESTAURANT as R } from '@/data/restaurant';

export type CustomerEmailType = 'booking_confirmation' | 'booking_rejection' | 'booking_cancellation' | 'payment_successful' | 'payment_failed'
  | 'order_confirmation' | 'order_accepted' | 'order_rejected' | 'order_cancelled' | 'refund_initiated' | 'refund_processed' | 'refund_failed'
  | 'otp_verification' | 'password_reset' | 'booking_reminder' | 'order_status_update' | 'account_notification' | 'announcement';
export type OwnerEmailType = 'new_booking' | 'new_order' | 'payment_received' | 'booking_cancelled' | 'order_cancelled' | 'rejection_request'
  | 'refund_initiated' | 'refund_failed' | 'new_customer' | 'daily_summary' | 'system_notice' | 'payment_alert';

export type Tone = 'success' | 'info' | 'warning' | 'danger';
export interface EmailData {
  name?: string; code?: string; reason?: string; otp?: string; status?: string;
  /** Optional overrides: any of these replaces the generated text. */
  subject?: string; heading?: string; message?: string; link?: string; linkLabel?: string;
  rows?: [string, unknown][]; items?: { qty: number; name: string; unit_price?: number }[];
  [k: string]: unknown;
}
export interface BuiltEmail { subject: string; heading: string; message: string; tone: Tone; statusLabel: string; detailsHtml: string; actionUrl: string; actionLabel: string; greeting: string; reference: string }

export const inr = (n: number | string) => '₹' + Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
export const siteUrl = () => (process.env.NEXT_PUBLIC_SITE_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : 'http://localhost:3000')).replace(/\/$/, '');
export const TONE_COLOR: Record<Tone, string> = { success: '#6FCF97', info: '#D6AD65', warning: '#F2C94C', danger: '#EB5757' };

type Spec = { subject: string; heading: string; message: string; tone: Tone; status: string; path?: string; action?: string };
const bk = (d: EmailData) => `/bookings/${d.code}`; const od = (d: EmailData) => `/orders/${d.code}`;
const amt = (d: EmailData) => (d.amount != null && d.amount !== '' ? inr(d.amount as any) : 'the amount');

const CUSTOMER: Record<CustomerEmailType, (d: EmailData) => Spec> = {
  booking_confirmation: (d) => ({ subject: `Your table is confirmed (${d.code})`, heading: 'Your table is confirmed!', message: 'Thank you for choosing Vindu Haveli. We look forward to welcoming you. Please arrive on time and show your booking ID.', tone: 'success', status: 'Confirmed', path: bk(d), action: 'View booking' }),
  booking_rejection: (d) => ({ subject: `Your booking ${d.code} was not accepted`, heading: 'We could not accept your booking', message: `We are sorry, the restaurant could not accept this booking.${d.reason ? ` Reason: ${d.reason}.` : ''} If you paid an advance, a refund will follow.`, tone: 'danger', status: 'Rejected', path: bk(d), action: 'View booking' }),
  booking_cancellation: (d) => ({ subject: `Your booking ${d.code} was cancelled`, heading: 'Your booking was cancelled', message: `This table booking has been cancelled.${d.reason ? ` Reason: ${d.reason}.` : ''} You are welcome to book another time.`, tone: 'danger', status: 'Cancelled', path: bk(d), action: 'View booking' }),
  payment_successful: (d) => ({ subject: `Payment received (${d.code})`, heading: 'Payment successful', message: `Your payment of ${amt(d)} has been received.${d.awaitingApproval ? ' Your booking is waiting for restaurant confirmation; we will email you as soon as it is decided.' : ''}`, tone: 'success', status: 'Paid', path: d.purpose === 'booking' ? bk(d) : od(d), action: 'View details' }),
  payment_failed: (d) => ({ subject: `Payment failed (${d.code ?? 'Vindu Haveli'})`, heading: 'Your payment did not go through', message: `We could not complete your payment of ${amt(d)}.${d.reason ? ` Reason: ${d.reason}.` : ''} No booking or order is confirmed until payment succeeds. Please try again.`, tone: 'danger', status: 'Payment failed', path: d.code ? (d.purpose === 'booking' ? bk(d) : od(d)) : '/', action: 'Try again' }),
  order_confirmation: (d) => ({ subject: `Order ${d.code} received`, heading: 'Thank you for your order!', message: d.method === 'cod' ? 'Your order has been placed. Please pay when it arrives.' : 'Your payment has been received and your order has been placed. The restaurant will confirm it shortly.', tone: 'success', status: 'Order placed', path: od(d), action: 'Track order' }),
  order_accepted: (d) => ({ subject: `Your order ${d.code} is accepted`, heading: 'The kitchen is on it!', message: 'The restaurant has accepted your order and started working on it.', tone: 'success', status: 'Accepted', path: od(d), action: 'Track order' }),
  order_rejected: (d) => ({ subject: `Your order ${d.code} was not accepted`, heading: 'We could not accept your order', message: `We are sorry, the restaurant could not accept this order.${d.reason ? ` Reason: ${d.reason}.` : ''} If you paid online, a refund will follow.`, tone: 'danger', status: 'Rejected', path: od(d), action: 'View order' }),
  order_cancelled: (d) => ({ subject: `Your order ${d.code} was cancelled`, heading: 'Your order was cancelled', message: `This order has been cancelled.${d.reason ? ` Reason: ${d.reason}.` : ''} If you paid online, a refund will follow.`, tone: 'danger', status: 'Cancelled', path: od(d), action: 'View order' }),
  refund_initiated: (d) => ({ subject: `Refund started (${d.code})`, heading: 'Your refund has been initiated', message: `Your refund request of ${amt(d)} has been submitted to the payment provider. We will email you when it is processed.`, tone: 'info', status: 'Refund initiated', path: d.purpose === 'booking' ? bk(d) : od(d), action: 'View details' }),
  refund_processed: (d) => ({ subject: `Refund processed (${d.code})`, heading: 'Your refund has been processed', message: `Your refund of ${amt(d)} has been processed. Bank credit may take additional working days.`, tone: 'success', status: 'Refunded', path: d.purpose === 'booking' ? bk(d) : od(d), action: 'View details' }),
  refund_failed: (d) => ({ subject: `Refund problem (${d.code})`, heading: 'Your refund could not be completed', message: 'Your refund did not go through. Please contact the restaurant and we will sort it out for you.', tone: 'danger', status: 'Refund failed', path: d.purpose === 'booking' ? bk(d) : od(d), action: 'View details' }),
  otp_verification: () => ({ subject: 'Your Vindu Haveli verification code', heading: 'Verify your email', message: 'Use this one-time code to continue. It is valid for 5 minutes. If you did not ask for it, you can ignore this email.', tone: 'info', status: 'Verification', action: 'Open Vindu Haveli' }),
  password_reset: () => ({ subject: 'Your Vindu Haveli password reset OTP', heading: 'Reset your password', message: 'Use this OTP to reset your password. It is valid for 5 minutes. If you did not ask for this, ignore this email; your password has not changed.', tone: 'warning', status: 'Password reset', path: '/forgot-password', action: 'Reset password' }),
  booking_reminder: (d) => ({ subject: `Reminder: your table at Vindu Haveli (${d.code})`, heading: 'See you soon!', message: 'This is a friendly reminder about your upcoming table booking.', tone: 'info', status: 'Reminder', path: bk(d), action: 'View booking' }),
  order_status_update: (d) => ({ subject: `Order ${d.code}: ${d.status ?? 'update'}`, heading: 'Your order status has changed', message: `Your order is now: ${d.status ?? 'updated'}.`, tone: 'info', status: String(d.status ?? 'Update'), path: od(d), action: 'Track order' }),
  account_notification: () => ({ subject: 'An update about your Vindu Haveli account', heading: 'Account update', message: 'There is an update on your account.', tone: 'info', status: 'Account', path: '/dashboard', action: 'Open dashboard' }),
  announcement: () => ({ subject: 'News from Vindu Haveli', heading: 'An announcement from Vindu Haveli', message: '', tone: 'info', status: 'Announcement', action: 'Visit Vindu Haveli' }),
};

const OWNER: Record<OwnerEmailType, (d: EmailData) => Spec> = {
  new_booking: (d) => ({ subject: `New table booking ${d.code}${d.when ? `: ${d.when}` : ''}`, heading: 'New table booking', message: 'A customer has booked a table and paid the advance. Please accept or reject it in your dashboard.', tone: 'info', status: 'New booking', path: '/owner/dashboard', action: 'Open dashboard' }),
  new_order: (d) => ({ subject: `New ${d.type ?? ''} order ${d.code}${d.amount != null ? `: ${inr(d.amount as any)}` : ''}`.replace('  ', ' '), heading: 'New food order', message: 'A new order has arrived. Please accept it in your dashboard.', tone: 'info', status: 'New order', path: '/owner/dashboard', action: 'Open dashboard' }),
  payment_received: (d) => ({ subject: `Payment received ${inr((d.amount as any) ?? 0)} (${d.code})`, heading: 'Payment received', message: 'A payment has been verified by the server.', tone: 'success', status: 'Paid', path: '/owner/dashboard', action: 'Open dashboard' }),
  booking_cancelled: (d) => ({ subject: `Booking ${d.code} cancelled`, heading: 'A booking was cancelled', message: `A booking was cancelled${d.reason ? `: ${d.reason}` : '.'} If an advance was paid, open Payments & Refunds to refund it.`, tone: 'warning', status: 'Cancelled', path: '/owner/dashboard', action: 'Open dashboard' }),
  order_cancelled: (d) => ({ subject: `Order ${d.code} cancelled`, heading: 'An order was cancelled', message: `An order was cancelled${d.reason ? `: ${d.reason}` : '.'} If it was paid online, open Payments & Refunds to refund it.`, tone: 'warning', status: 'Cancelled', path: '/owner/dashboard', action: 'Open dashboard' }),
  rejection_request: (d) => ({ subject: `Customer asks to reject/cancel ${d.code}`, heading: 'A customer asked for a cancellation', message: String(d.reason || 'A customer asked to cancel.'), tone: 'warning', status: 'Action needed', path: '/owner/dashboard', action: 'Open dashboard' }),
  refund_initiated: (d) => ({ subject: `Refund initiated ${inr((d.amount as any) ?? 0)} (${d.code})`, heading: 'Refund initiated', message: 'A refund was sent to Razorpay. You will get another email if it fails.', tone: 'info', status: 'Refund initiated', path: '/owner/dashboard', action: 'Open Payments & Refunds' }),
  refund_failed: (d) => ({ subject: `ACTION NEEDED: refund failed (${d.code})`, heading: 'A refund failed', message: `Razorpay could not complete this refund.${d.reason ? ` Reason: ${d.reason}.` : ''} Open Payments & Refunds to retry or contact Razorpay support.`, tone: 'danger', status: 'Refund failed', path: '/owner/dashboard', action: 'Open Payments & Refunds' }),
  new_customer: (d) => ({ subject: `New customer: ${d.name ?? ''}`, heading: 'New customer registered', message: 'A new customer has created an account.', tone: 'info', status: 'New customer', path: '/owner/dashboard', action: 'Open dashboard' }),
  daily_summary: (d) => ({ subject: `Daily summary${d.date ? ` – ${d.date}` : ''}`, heading: 'Your restaurant summary', message: String(d.message || "Here is how today went."), tone: 'info', status: 'Summary', path: '/owner/dashboard', action: 'Open dashboard' }),
  system_notice: () => ({ subject: 'Vindu Haveli system notice', heading: 'System notice', message: '', tone: 'warning', status: 'Notice', path: '/owner/dashboard', action: 'Open dashboard' }),
  payment_alert: (d) => ({ subject: `Payment alert${d.code ? ` (${d.code})` : ''}`, heading: 'A payment needs your attention', message: String(d.message || 'A payment could not be verified or applied. Please check Payments & Refunds.'), tone: 'danger', status: 'Alert', path: '/owner/dashboard', action: 'Open Payments & Refunds' }),
};

/** Dark-theme details block that is inserted into the EmailJS template as {{{details_html}}}. */
export function detailsHtml(d: EmailData): string {
  const td = 'padding:9px 12px;border-bottom:1px solid #2B261B;font-size:14px;line-height:1.4';
  let out = '';
  if (d.otp) out += `<div style="margin:18px 0;padding:18px;text-align:center;background:#090909;border:1px dashed #D6AD65;border-radius:10px"><div style="font-size:12px;letter-spacing:2px;color:#D6AD65">YOUR CODE</div><div style="font-size:34px;letter-spacing:10px;color:#F2D69C;font-weight:bold;padding-top:6px">${esc(d.otp)}</div></div>`;
  const rows = (d.rows ?? []).filter(([, v]) => v !== '' && v != null);
  if (rows.length) out += `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;margin:14px 0;background:#15130F;border:1px solid #2B261B;border-radius:8px">${rows.map(([k, v]) => `<tr><td style="${td};color:#D6AD65;width:38%">${esc(k)}</td><td style="${td};color:#F4E8CB"><b>${esc(v)}</b></td></tr>`).join('')}</table>`;
  if (d.items?.length) out += `<div style="margin:6px 0 14px;color:#D6AD65;font-size:13px;letter-spacing:1px">ITEMS</div><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;background:#15130F;border:1px solid #2B261B">${d.items.map((i) => `<tr><td style="${td};color:#F4E8CB">${esc(i.qty)} × ${esc(i.name)}</td><td style="${td};color:#F2D69C;text-align:right">${i.unit_price != null ? esc(inr(i.qty * i.unit_price)) : ''}</td></tr>`).join('')}</table>`;
  return out;
}

const build = (spec: Spec, d: EmailData, greetingName?: string): BuiltEmail => {
  const message = d.message != null && String(d.message).trim() ? String(d.message) : spec.message;
  const path = d.link ?? spec.path ?? '/';
  return {
    subject: String(d.subject || spec.subject).slice(0, 150), heading: String(d.heading || spec.heading).slice(0, 120), message, tone: spec.tone, statusLabel: spec.status,
    detailsHtml: detailsHtml(d), actionUrl: /^https?:\/\//.test(path) ? path : siteUrl() + path, actionLabel: String(d.linkLabel || spec.action || 'Open Vindu Haveli'),
    greeting: greetingName ? `Hi ${greetingName.split(' ')[0]},` : 'Hello,', reference: String(d.code ?? ''),
  };
};
export const buildCustomerEmail = (type: CustomerEmailType, d: EmailData) => build((CUSTOMER[type] ?? CUSTOMER.account_notification)(d), d, d.name);
export const buildOwnerEmail = (type: OwnerEmailType, d: EmailData) => build((OWNER[type] ?? OWNER.system_notice)(d), d);

/** The exact variables sent to EmailJS. Both templates use the SAME variable names. */
export function templateParams(type: string, to: string, toName: string, b: BuiltEmail): Record<string, string> {
  const messageHtml = esc(b.message).replace(/\n/g, '<br>');
  return {
    to_email: to, to_name: toName || 'Guest', reply_to: R.email, email_type: type, subject: b.subject, heading: b.heading, greeting: b.greeting,
    message_html: messageHtml, status_label: b.statusLabel, status_color: TONE_COLOR[b.tone], details_html: b.detailsHtml, reference: b.reference,
    action_url: b.actionUrl, action_label: b.actionLabel,
    restaurant_name: R.name, restaurant_phone: R.phone, restaurant_address: R.address, restaurant_hours: R.hours, year: String(new Date().getFullYear()),
  };
}
