import { BOOKING_PAY, BOOKING_STATUS, METHOD, ORDER_PAY, ORDER_STATUS, REFUND_STATUS, payMessage } from '@/lib/labels';

// Payment + approval + refund facts for one booking or order, in plain language. Works in server and client components.
export default function PaymentSummary({ kind, e }: { kind: 'booking' | 'order'; e: any }) {
  const amount = kind === 'booking' ? e.advance_paise / 100 : e.total;
  const pay = (kind === 'booking' ? BOOKING_PAY : ORDER_PAY)[e.payment_status] ?? e.payment_status;
  const approval = kind === 'booking' ? BOOKING_STATUS[e.status]?.[0] : ORDER_STATUS[e.status];
  const method = kind === 'order' ? METHOD[e.payment_method] : e.pay_method ? String(e.pay_method).toUpperCase() : 'Online';
  const rs = e.refund_status ? REFUND_STATUS[e.refund_status] : null; const msg = payMessage(kind, e);
  const rows: [string, string][] = [['Amount', `₹${amount}`], ['Method', method], ['Payment', pay], ['Restaurant approval', approval ?? ''], ...(e.status_reason || e.cancel_reason ? [['Reason', e.status_reason || e.cancel_reason] as [string, string]] : []),
    ...(e.payment_ref ? [['Payment ID', e.payment_ref] as [string, string]] : []), ...(rs ? [['Refund', `₹${e.refund_amount_paise / 100} · ${rs[0]}`] as [string, string]] : []), ...(e.refund_id ? [['Refund ID', e.refund_id] as [string, string]] : [])];
  return (
    <div className="rounded-xl border border-gold/20 p-3 text-xs" aria-label="Payment details">
      {msg && <p className={`mb-2 text-sm ${e.refund_status === 'failed' ? 'text-red-400' : e.refund_status === 'processed' ? 'text-green-400' : 'text-champagne'}`}>{msg}</p>}
      <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-2">{rows.filter(([, v]) => v).map(([k, v]) => <div key={k} className="flex justify-between gap-2"><dt className="text-taupe">{k}</dt><dd className="break-all text-right font-semibold text-ivory">{v}</dd></div>)}</dl>
    </div>
  );
}
