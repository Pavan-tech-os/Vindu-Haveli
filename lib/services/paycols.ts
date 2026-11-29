// SQL fragments that attach payment + refund facts to a booking/order row, so every dashboard can show them.
const latestRefund = (purpose: string, alias: string, col: string) => `(SELECT rf.${col} FROM refunds rf WHERE rf.purpose = '${purpose}' AND rf.ref_id = ${alias}.id ORDER BY rf.id DESC LIMIT 1)`;
const latestPay = (purpose: string, alias: string, col: string) => `(SELECT p.${col} FROM payments p WHERE p.purpose = '${purpose}' AND p.ref_id = ${alias}.id AND p.status IN ('paid','demo') ORDER BY p.id DESC LIMIT 1)`;
export const payCols = (purpose: 'booking' | 'order', alias: string) => [
  `${latestPay(purpose, alias, 'provider_payment_id')} AS payment_ref`, `${latestPay(purpose, alias, 'method')} AS pay_method`,
  `${latestRefund(purpose, alias, 'status')} AS refund_status`, `${latestRefund(purpose, alias, 'amount_paise')} AS refund_amount_paise`,
  `${latestRefund(purpose, alias, 'provider_refund_id')} AS refund_id`, `${latestRefund(purpose, alias, 'error')} AS refund_error`,
].join(', ');
