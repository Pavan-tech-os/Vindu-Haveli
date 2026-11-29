// EmailJS transport (server only). Uses EmailJS's REST API, which accepts the PRIVATE key as `accessToken`.
// Requires, in the EmailJS dashboard: Account > Security > "Allow EmailJS API for non-browser applications" = ON.
// There are exactly TWO templates: one for customers, one for the owner. Everything else is passed as variables.
export type Audience = 'customer' | 'owner';
const URL_SEND = 'https://api.emailjs.com/api/v1.0/email/send';

const cfg = () => ({
  serviceId: process.env.EMAILJS_SERVICE_ID?.trim() || '',
  publicKey: process.env.NEXT_PUBLIC_EMAILJS_PUBLIC_KEY?.trim() || '',
  privateKey: process.env.EMAILJS_PRIVATE_KEY?.trim() || '',
  customerTemplate: process.env.EMAILJS_CUSTOMER_TEMPLATE_ID?.trim() || '',
  ownerTemplate: process.env.EMAILJS_OWNER_TEMPLATE_ID?.trim() || '',
});
export const emailjsConfigured = (a: Audience) => { const c = cfg(); return !!(c.serviceId && c.publicKey && c.privateKey && (a === 'customer' ? c.customerTemplate : c.ownerTemplate)); };

export async function sendEmailJS(audience: Audience, templateParams: Record<string, string>, f: typeof fetch = fetch): Promise<void> {
  const c = cfg();
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 10_000);
  try {
    const res = await f(URL_SEND, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctl.signal,
      body: JSON.stringify({ service_id: c.serviceId, template_id: audience === 'customer' ? c.customerTemplate : c.ownerTemplate, user_id: c.publicKey, accessToken: c.privateKey, template_params: templateParams }),
    });
    if (!res.ok) throw new Error(`EmailJS ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`); // never includes our keys
  } finally { clearTimeout(timer); }
}
