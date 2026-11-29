// Low-level Razorpay REST helper (server only). The key SECRET never leaves this file's callers on the server.
import crypto from 'node:crypto';

export const RZP = 'https://api.razorpay.com/v1';
export const hasKeys = () => !!(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
const auth = () => 'Basic ' + Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString('base64');
export const hmac = (secret: string, data: string | Buffer) => crypto.createHmac('sha256', secret).update(data).digest('hex');

/** status 0 = network error / timeout (outcome unknown); otherwise the HTTP status Razorpay returned. */
export class RzpError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

export async function rzp(f: typeof fetch, method: 'GET' | 'POST', path: string, body?: unknown, headers: Record<string, string> = {}, timeoutMs = 15_000): Promise<any> {
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), timeoutMs);
  let res: Response;
  try {
    res = await f(`${RZP}${path}`, { method, headers: { Authorization: auth(), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined, signal: ctl.signal });
  } catch (e: any) { throw new RzpError(0, 'NETWORK', e?.name === 'AbortError' ? 'Razorpay did not answer in time.' : 'Could not reach Razorpay.'); }
  finally { clearTimeout(timer); }
  let data: any = null; try { data = await res.json(); } catch { /* non-JSON body */ }
  if (!res.ok) throw new RzpError(res.status, data?.error?.code ?? 'ERROR', String(data?.error?.description ?? `Razorpay returned ${res.status}`).slice(0, 300));
  return data;
}
