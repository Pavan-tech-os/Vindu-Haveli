// Reusable notification service: sendCustomerEmail(type, data) and sendOwnerEmail(type, data).
// - customer emails always use the ONE customer EmailJS template, owner emails the ONE owner template
// - every attempt is logged in Turso (email_log); a dedupeKey makes the same notification go out only once,
//   so webhook retries and double clicks can never create duplicate emails
// - NEVER throws: a failed email must not undo a payment or a refund
import { getDb } from './db';
import { Audience, emailjsConfigured, sendEmailJS } from './emailjs';
import { BuiltEmail, CustomerEmailType, EmailData, OwnerEmailType, buildCustomerEmail, buildOwnerEmail, templateParams } from './email-content';

const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]{2,}$/;
/** The owner's address comes ONLY from server settings; callers can never choose it. */
export const ownerEmailAddress = () => process.env.OWNER_NOTIFY_EMAIL?.trim() || process.env.OWNER_EMAIL?.trim() || '';
export type SendResult = 'sent' | 'duplicate' | 'skipped' | 'failed';
export interface SendOpts { dedupeKey?: string; fetchImpl?: typeof fetch }

async function dispatch(audience: Audience, type: string, to: string, toName: string, built: BuiltEmail, o: SendOpts): Promise<SendResult> {
  try {
    if (!EMAIL_RE.test(to) || to.length > 254) { console.warn('[email] skipped: invalid recipient for', type); return 'skipped'; }
    const db = await getDb(); const now = new Date().toISOString(); let id: number;
    if (o.dedupeKey) {
      const r = await db.prepare(`INSERT INTO email_log (dedupe_key, audience, email_type, status, attempts, created_at) VALUES (?,?,?, 'sending', 1, ?)
        ON CONFLICT(dedupe_key) DO UPDATE SET status = 'sending', attempts = attempts + 1, error = '' WHERE email_log.status IN ('failed','skipped')`).run(o.dedupeKey, audience, type, now);
      if (!r.changes) return 'duplicate'; // already sent (or being sent) for this event
      id = (await db.prepare('SELECT id FROM email_log WHERE dedupe_key = ?').get(o.dedupeKey)).id;
    } else {
      id = Number((await db.prepare("INSERT INTO email_log (audience, email_type, status, created_at) VALUES (?,?, 'sending', ?)").run(audience, type, now)).lastInsertRowid);
    }
    if (!emailjsConfigured(audience)) {
      await db.prepare("UPDATE email_log SET status = 'skipped', error = 'EmailJS is not configured' WHERE id = ?").run(id);
      console.warn(`[email] EmailJS (${audience}) is not configured, so "${type}" was skipped.`); return 'skipped';
    }
    try {
      await sendEmailJS(audience, templateParams(type, to, toName, built), o.fetchImpl);
      await db.prepare("UPDATE email_log SET status = 'sent', sent_at = ? WHERE id = ?").run(new Date().toISOString(), id); return 'sent';
    } catch (e: any) {
      await db.prepare("UPDATE email_log SET status = 'failed', error = ? WHERE id = ?").run(String(e?.message ?? e).slice(0, 300), id);
      console.error('[email] sending failed:', type, e?.message ?? e); return 'failed';
    }
  } catch (e) { console.error('[email] unexpected error', e); return 'failed'; }
}

/** data.to = the customer's email address. Everything else only changes the generated content. */
export const sendCustomerEmail = (type: CustomerEmailType, data: EmailData & { to: string }, o: SendOpts = {}) =>
  dispatch('customer', type, String(data.to ?? '').trim().toLowerCase(), String(data.name ?? ''), buildCustomerEmail(type, data), o);

/** No recipient parameter on purpose: the owner address is read from server settings. */
export const sendOwnerEmail = (type: OwnerEmailType, data: EmailData = {}, o: SendOpts = {}) =>
  dispatch('owner', type, ownerEmailAddress().toLowerCase(), 'Owner', buildOwnerEmail(type, data), o);
