'use client';
import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { api } from '@/lib/client';
import { REFUND_STATUS } from '@/lib/labels';

interface Props { purpose: 'booking' | 'order'; refId: number; code: string; defaultReason?: string; onClose: () => void; onDone: () => void }
const rs = (p: number) => `₹${(p / 100).toFixed(2)}`;

// Owner-only dialog. Shows the original payment, lets the owner refund in full or in part, and calls the server, which calls Razorpay.
export default function RefundDialog({ purpose, refId, code, defaultReason = '', onClose, onDone }: Props) {
  const [pv, setPv] = useState<any>(null); const [mode, setMode] = useState<'full' | 'partial'>('full'); const [amount, setAmount] = useState('');
  const [reason, setReason] = useState(defaultReason); const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const [info, setInfo] = useState('');
  const load = () => api(`/api/owner/refunds?purpose=${purpose}&refId=${refId}`).then(setPv).catch((e) => setErr(e.message));
  useEffect(() => { load(); /* eslint-disable-next-line */ }, []);
  const inflight = pv?.history?.find((h: any) => ['initiating', 'unknown', 'pending'].includes(h.status));
  const proposed = mode === 'full' ? (pv?.refundablePaise ?? 0) / 100 : Number(amount);
  const submit = async () => {
    setErr(''); setInfo(''); setBusy(true);
    try {
      const r = await api<{ refund: any }>('/api/owner/refunds', { body: { purpose, refId, reason, amount: mode === 'full' ? undefined : Number(amount) } });
      const s = r.refund.status;
      setInfo(s === 'processed' ? 'Refund processed by Razorpay.' : s === 'failed' ? `Razorpay rejected the refund: ${r.refund.error}` : s === 'unknown' ? 'Razorpay did not answer in time. Do NOT start another refund: press "Check status" below.' : 'Refund submitted. Razorpay is processing it; you will see it complete here and the customer is emailed.');
      await load(); onDone();
    } catch (e: any) { setErr(e.message); }
    setBusy(false);
  };
  const check = async (id: number) => { setErr(''); setBusy(true); try { await api(`/api/owner/refunds/${id}`, { body: {} }); await load(); onDone(); setInfo('Status updated from Razorpay.'); } catch (e: any) { setErr(e.message); } setBusy(false); };
  return (
    <div className="fixed inset-0 z-[70] grid place-items-center bg-black/70 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Refund">
      <div className="panel max-h-[92vh] w-full max-w-md space-y-4 overflow-y-auto p-6">
        <div className="flex items-center justify-between"><h3 className="font-serif text-2xl gold-text">Refund {code}</h3><button aria-label="Close" onClick={onClose}><X /></button></div>
        {!pv && !err && <p className="text-taupe">Loading…</p>}
        {pv && (<>
          {pv.payment ? <dl className="space-y-1 rounded-lg border border-gold/15 p-3 text-sm">
            <div className="flex justify-between"><dt className="text-taupe">Original payment</dt><dd className="font-semibold">{rs(pv.payment.amountPaise)}</dd></div>
            <div className="flex justify-between"><dt className="text-taupe">Still refundable</dt><dd className="font-semibold">{rs(pv.refundablePaise)}</dd></div>
            <div className="flex justify-between gap-2"><dt className="text-taupe">Payment ID</dt><dd className="break-all text-right font-mono text-xs">{pv.payment.providerPaymentId}</dd></div></dl>
            : <p className="text-sm text-red-400">No verified online payment exists for this item, so there is nothing to refund through Razorpay.</p>}
          {pv.canRefund && !inflight && (<div className="space-y-3">
            {pv.allowPartial && <div className="flex gap-2">{(['full', 'partial'] as const).map((m) => <button key={m} onClick={() => setMode(m)} className={`chip ${mode === m ? 'chip-on' : ''}`}>{m === 'full' ? 'Full refund' : 'Partial refund'}</button>)}</div>}
            {mode === 'partial' && <label className="block text-xs text-taupe">Amount to refund (₹)<input type="number" min="1" step="0.01" max={pv.refundablePaise / 100} className="input mt-1" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>}
            <label className="block text-xs text-taupe">Reason (kept in the refund record)<input className="input mt-1" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
            <p className="text-sm">You are about to refund <b className="text-champagne">₹{Number.isFinite(proposed) ? proposed.toFixed(2) : '—'}</b> to the customer's original payment method. This cannot be undone.</p>
            <button disabled={busy || reason.trim().length < 3 || !(proposed >= 1)} onClick={submit} className="btn-gold w-full disabled:opacity-50">{busy ? 'Contacting Razorpay…' : 'Confirm & initiate refund'}</button></div>)}
          {pv.history.length > 0 && <div><p className="mb-1 text-xs uppercase tracking-widest text-taupe">Refund history</p><ul className="space-y-2 text-xs">{pv.history.map((h: any) => (
            <li key={h.id} className="rounded-lg border border-gold/15 p-2"><div className="flex justify-between"><b className={REFUND_STATUS[h.status]?.[1]}>{REFUND_STATUS[h.status]?.[0] ?? h.status}</b><span>{rs(h.amount_paise)}</span></div>
              {h.provider_refund_id && <p className="break-all font-mono text-taupe">{h.provider_refund_id}</p>}<p className="text-taupe">{h.reason} · {new Date(h.created_at).toLocaleString('en-IN')}</p>{h.error && <p className="text-red-400">{h.error}</p>}
              {['initiating', 'unknown', 'pending'].includes(h.status) && <button disabled={busy} onClick={() => check(h.id)} className="btn-ghost mt-2 !px-3 !py-1 !text-xs">Check status</button>}</li>))}</ul></div>}
        </>)}
        {info && <p className="text-sm text-green-400">{info}</p>}{err && <p role="alert" className="text-sm text-red-400">{err}</p>}
      </div>
    </div>
  );
}
