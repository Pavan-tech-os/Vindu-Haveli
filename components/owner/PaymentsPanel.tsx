'use client';
import { useState } from 'react';
import { api } from '@/lib/client';
import { REFUND_STATUS } from '@/lib/labels';
import { usePoll } from './usePoll';
import RefundDialog from './RefundDialog';

const rs = (p: number) => `₹${(Number(p) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
export default function PaymentsPanel() {
  const [f, setF] = useState({ q: '', purpose: '', refundStatus: '', date: '' }); const [open, setOpen] = useState<any>(null); const [dlg, setDlg] = useState<any>(null);
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const { data, error, refresh } = usePoll(() => api<{ stats: any; rows: any[] }>(`/api/owner/payments?${qs}`), 15000, [qs]);
  const s = data?.stats;
  const cards: [string, string][] = s ? [['Successful payments', `${rs(s.successfulPaymentsPaise)} (${s.successfulPayments})`], ['Booking payments', rs(s.bookingPaymentsPaise)], ['Food order payments', rs(s.foodPaymentsPaise)], ['Refunds awaiting you', String(s.refundsAwaitingOwner)], ['Refunds in progress', String(s.refundsInProgress)], ['Processed refunds', String(s.refundsProcessed)], ['Failed refunds', String(s.refundsFailed)], ['Total refunded', rs(s.totalRefundedPaise)]] : [];
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{cards.map(([k, v]) => <div key={k} className="panel p-3"><p className="text-xs text-taupe">{k}</p><p className={`font-serif text-xl ${k.includes('Failed') && v !== '0' ? 'text-red-400' : 'text-champagne'}`}>{v}</p></div>)}</div>
      <div className="panel flex flex-wrap items-end gap-3 p-4 text-xs text-taupe">
        <label className="min-w-[220px] flex-1">Search payment ID, refund ID, booking/order ID or customer<input className="input mt-1" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} placeholder="pay_… / rfnd_… / VH-BK-… / name" /></label>
        <label>Type<select className="input mt-1" value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value })}><option value="">All</option><option value="booking">Bookings</option><option value="order">Food orders</option></select></label>
        <label>Refund<select className="input mt-1" value={f.refundStatus} onChange={(e) => setF({ ...f, refundStatus: e.target.value })}><option value="">Any</option><option value="none">No refund</option><option value="awaiting">Awaiting me</option><option value="pending">In progress</option><option value="processed">Processed</option><option value="failed">Failed</option></select></label>
        <label>Paid on<input type="date" className="input mt-1" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></label>
      </div>
      {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
      <div className="panel overflow-x-auto"><table className="w-full min-w-[820px] text-left text-sm">
        <thead className="text-xs text-taupe"><tr>{['Paid on', 'ID', 'Customer', 'Method', 'Amount', 'Payment', 'Refund', ''].map((h) => <th key={h} className="px-3 py-2 font-normal">{h}</th>)}</tr></thead>
        <tbody>{(data?.rows ?? []).map((r) => { const awaiting = r.entity_payment_status === 'refund_pending' && !['initiating', 'unknown', 'pending'].includes(r.refund_status);
          return (<tr key={r.id} className="border-t border-gold/10 align-top">
            <td className="px-3 py-2 text-xs text-taupe">{r.verified_at ? new Date(r.verified_at).toLocaleString('en-IN') : '—'}</td>
            <td className="px-3 py-2"><p className="font-mono text-champagne">{r.code}</p><p className="text-xs text-taupe">{r.purpose === 'booking' ? 'Table advance' : 'Food order'}</p></td>
            <td className="px-3 py-2">{r.customer_name}</td><td className="px-3 py-2 uppercase">{r.method ?? (r.provider === 'demo' ? 'demo' : '—')}</td>
            <td className="px-3 py-2 font-semibold">{rs(r.amount_paise)}</td><td className="px-3 py-2">{r.status === 'demo' ? 'DEMO' : 'Paid'}</td>
            <td className="px-3 py-2 text-xs">{r.refund_status ? <><b className={REFUND_STATUS[r.refund_status]?.[1]}>{REFUND_STATUS[r.refund_status]?.[0]}</b><p className="text-taupe">{r.refunded_paise ? `${rs(r.refunded_paise)} refunded` : ''}</p></> : awaiting ? <b className="text-red-400">Refund needed</b> : <span className="text-taupe">—</span>}</td>
            <td className="space-y-1 px-3 py-2 text-right"><button className="text-xs text-gold underline" onClick={() => setOpen(open === r.id ? null : r.id)}>Details</button>
              {(awaiting || ['initiating', 'unknown', 'pending'].includes(r.refund_status)) && r.provider !== 'demo' && <button className="btn-gold block !px-3 !py-1 !text-xs" onClick={() => setDlg(r)}>{awaiting ? 'Initiate refund' : 'Check refund'}</button>}</td></tr>); })}
          {(data?.rows ?? []).map((r) => open === r.id && <tr key={`d${r.id}`} className="bg-black/20"><td colSpan={8} className="px-3 py-3 text-xs text-taupe"><div className="grid gap-1 sm:grid-cols-2">
            <div>Payment ID: <b className="break-all font-mono text-ivory">{r.provider_payment_id ?? '—'}</b></div><div>Razorpay order: <b className="break-all font-mono text-ivory">{r.provider_order_id ?? '—'}</b></div>
            <div>Refund ID: <b className="break-all font-mono text-ivory">{r.refund_id ?? '—'}</b></div><div>Customer email: <b className="text-ivory">{r.customer_email}</b></div>
            <div>Booking/order status: <b className="text-ivory">{r.entity_status}</b></div><div>Refunded so far: <b className="text-ivory">{rs(r.refunded_paise)}</b></div></div></td></tr>)}
        </tbody></table>
        {data && data.rows.length === 0 && <p className="p-8 text-center text-taupe">No transactions match.</p>}</div>
      {dlg && <RefundDialog purpose={dlg.purpose} refId={dlg.ref_id} code={dlg.code} onClose={() => setDlg(null)} onDone={refresh} />}
    </div>
  );
}
