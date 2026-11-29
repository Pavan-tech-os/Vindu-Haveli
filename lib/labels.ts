export const BOOKING_STATUS: Record<string, [string, string]> = {
  held: ['Awaiting payment', 'text-amber-400 border-amber-400/40'], pending: ['Pending restaurant confirmation', 'text-amber-400 border-amber-400/40'],
  confirmed: ['Confirmed', 'text-green-400 border-green-400/40'], seated: ['Seated', 'text-sky-400 border-sky-400/40'], completed: ['Completed', 'text-taupe border-taupe/40'],
  rejected: ['Rejected', 'text-red-400 border-red-400/40'], cancelled: ['Cancelled', 'text-red-400 border-red-400/40'], no_show: ['No-show', 'text-red-400 border-red-400/40'], expired: ['Expired', 'text-taupe border-taupe/40'],
};
export const BOOKING_PAY: Record<string, string> = { unpaid: 'Unpaid', paid: 'Paid', demo: 'DEMO – no money was charged', refund_pending: 'Refund pending', refunded: 'Refunded' };
export const ORDER_STATUS: Record<string, string> = { new: 'New', accepted: 'Accepted', preparing: 'Preparing', ready: 'Ready', completed: 'Completed', cancelled: 'Cancelled' };
export const ORDER_COLOR: Record<string, string> = { new: 'text-amber-400 border-amber-400/40', accepted: 'text-sky-400 border-sky-400/40', preparing: 'text-orange-400 border-orange-400/40', ready: 'text-green-400 border-green-400/40', completed: 'text-taupe border-taupe/40', cancelled: 'text-red-400 border-red-400/40' };
export const ORDER_PAY: Record<string, string> = { pending: 'Awaiting payment', paid: 'Paid', demo: 'DEMO – not charged', cod: 'Pay on delivery / at table', failed: 'Failed', refund_pending: 'Refund pending', refunded: 'Refunded' };
export const METHOD: Record<string, string> = { upi: 'UPI', card: 'Card', cod: 'Cash on Delivery / at table' };
export const plain = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
export const REFUND_STATUS: Record<string, [string, string]> = {
  initiating: ['Refund initiating', 'text-amber-400'], unknown: ['Refund being confirmed', 'text-amber-400'], pending: ['Refund in progress', 'text-amber-400'],
  processed: ['Refund processed', 'text-green-400'], failed: ['Refund failed', 'text-red-400'],
};
/** Plain-language payment message for customers. `kind` = 'booking' | 'order'. */
export function payMessage(kind: 'booking' | 'order', e: any): string {
  const rs = e.refund_status as string | null; const word = kind === 'booking' ? 'booking' : 'order';
  if (rs === 'processed') return 'Your refund has been processed. Bank credit may take additional working days.';
  if (rs === 'failed') return 'Your refund could not be completed. Please contact the restaurant.';
  if (rs) return 'Your refund request has been submitted.';
  if (e.payment_status === 'refund_pending') return `The restaurant has ${e.status === 'rejected' ? 'rejected' : 'cancelled'} your ${word}. Your refund is waiting to be initiated by the restaurant.`;
  if (e.payment_status === 'demo') return 'DEMO payment: no money was charged.';
  if (e.payment_status === 'cod') return 'Pay when your order arrives.';
  if (e.payment_status === 'pending' || e.payment_status === 'unpaid') return 'Your payment has not been completed yet.';
  if (kind === 'booking' && e.status === 'pending') return 'Your payment has been received. Your booking is waiting for restaurant confirmation.';
  if (kind === 'booking' && e.status === 'rejected') return 'The restaurant has rejected your booking.';
  if (e.payment_status === 'paid') return 'Your payment has been received.';
  return '';
}
