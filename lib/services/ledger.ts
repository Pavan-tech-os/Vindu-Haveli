// Owner "Payments & Refunds": totals + a filterable transaction list. Read-only; contains no secrets.
import { Db } from '../db';

export interface LedgerFilter { q?: string; purpose?: string; payStatus?: string; refundStatus?: string; date?: string }

export async function ledger(db: Db, f: LedgerFilter) {
  const where = ["p.status IN ('paid','demo')"]; const args: any[] = [];
  if (f.purpose === 'booking' || f.purpose === 'order') { where.push('p.purpose = ?'); args.push(f.purpose); }
  if (f.payStatus === 'paid' || f.payStatus === 'demo') { where.push('p.status = ?'); args.push(f.payStatus); }
  if (f.date) { where.push('substr(p.verified_at, 1, 10) = ?'); args.push(f.date); }
  if (f.refundStatus === 'none') where.push('NOT EXISTS (SELECT 1 FROM refunds x WHERE x.payment_id = p.id)');
  else if (f.refundStatus === 'awaiting') where.push("COALESCE(r.payment_status, o.payment_status) = 'refund_pending' AND NOT EXISTS (SELECT 1 FROM refunds x WHERE x.payment_id = p.id AND x.status IN ('initiating','unknown','pending'))");
  else if (['pending', 'processed', 'failed'].includes(f.refundStatus ?? '')) { where.push(f.refundStatus === 'pending' ? "EXISTS (SELECT 1 FROM refunds x WHERE x.payment_id = p.id AND x.status IN ('initiating','unknown','pending'))" : 'EXISTS (SELECT 1 FROM refunds x WHERE x.payment_id = p.id AND x.status = ?)'); if (f.refundStatus !== 'pending') args.push(f.refundStatus); }
  if (f.q) { const like = `%${f.q.trim().slice(0, 60)}%`; where.push(`(p.provider_payment_id LIKE ? OR p.provider_order_id LIKE ? OR r.code LIKE ? OR o.code LIKE ? OR cu.name LIKE ? OR cu.email LIKE ? OR EXISTS (SELECT 1 FROM refunds x WHERE x.payment_id = p.id AND x.provider_refund_id LIKE ?))`); args.push(like, like, like, like, like, like, like); }
  const rows = await db.prepare(`SELECT p.id, p.purpose, p.ref_id, p.provider, p.provider_order_id, p.provider_payment_id, p.amount_paise, p.method, p.status, p.verified_at,
      COALESCE(r.code, o.code) AS code, cu.name AS customer_name, cu.email AS customer_email, COALESCE(r.payment_status, o.payment_status) AS entity_payment_status, COALESCE(r.status, o.status) AS entity_status,
      (SELECT COALESCE(SUM(x.amount_paise),0) FROM refunds x WHERE x.payment_id = p.id AND x.status = 'processed') AS refunded_paise,
      (SELECT x.status FROM refunds x WHERE x.payment_id = p.id ORDER BY x.id DESC LIMIT 1) AS refund_status,
      (SELECT x.provider_refund_id FROM refunds x WHERE x.payment_id = p.id ORDER BY x.id DESC LIMIT 1) AS refund_id,
      (SELECT x.id FROM refunds x WHERE x.payment_id = p.id ORDER BY x.id DESC LIMIT 1) AS refund_row_id
    FROM payments p LEFT JOIN reservations r ON p.purpose = 'booking' AND r.id = p.ref_id LEFT JOIN orders o ON p.purpose = 'order' AND o.id = p.ref_id
    LEFT JOIN users cu ON cu.id = p.user_id WHERE ${where.join(' AND ')} ORDER BY p.id DESC LIMIT 300`).all(...args);
  const one = async (sql: string) => (await db.prepare(sql).get()) ?? {};
  const pay = await one("SELECT COALESCE(SUM(amount_paise),0) AS total, COALESCE(SUM(CASE WHEN purpose='booking' THEN amount_paise END),0) AS booking, COALESCE(SUM(CASE WHEN purpose='order' THEN amount_paise END),0) AS food, COUNT(*) AS n FROM payments WHERE status = 'paid'");
  const rf = await one("SELECT COALESCE(SUM(CASE WHEN status IN ('initiating','unknown','pending') THEN 1 END),0) AS pending, COALESCE(SUM(CASE WHEN status='processed' THEN 1 END),0) AS processed, COALESCE(SUM(CASE WHEN status='failed' THEN 1 END),0) AS failed, COALESCE(SUM(CASE WHEN status='processed' THEN amount_paise END),0) AS refunded FROM refunds");
  const awaiting = await one(`SELECT (SELECT COUNT(*) FROM reservations r WHERE r.payment_status='refund_pending' AND NOT EXISTS (SELECT 1 FROM refunds x WHERE x.purpose='booking' AND x.ref_id=r.id AND x.status IN ('initiating','unknown','pending')))
    + (SELECT COUNT(*) FROM orders o WHERE o.payment_status='refund_pending' AND NOT EXISTS (SELECT 1 FROM refunds x WHERE x.purpose='order' AND x.ref_id=o.id AND x.status IN ('initiating','unknown','pending'))) AS n`);
  return {
    stats: { successfulPaymentsPaise: pay.total, successfulPayments: pay.n, bookingPaymentsPaise: pay.booking, foodPaymentsPaise: pay.food, refundsInProgress: rf.pending, refundsAwaitingOwner: awaiting.n, refundsProcessed: rf.processed, refundsFailed: rf.failed, totalRefundedPaise: rf.refunded },
    rows,
  };
}
