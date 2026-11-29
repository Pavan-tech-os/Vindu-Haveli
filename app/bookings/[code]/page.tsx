import { notFound } from 'next/navigation';
import { requireRole } from '@/lib/session';
import { getDb } from '@/lib/db';
import { getBookingByCode } from '@/lib/services/bookings';
import BookingReceipt from '@/components/BookingReceipt';
import ReceiptActions from '@/components/ReceiptActions';
import { plain } from '@/lib/labels';
import PaymentSummary from '@/components/PaymentSummary';
export const dynamic = 'force-dynamic';
export default async function BookingPage({ params }: { params: { code: string } }) {
  const user = await requireRole('customer', `/bookings/${params.code}`);
  const b = await getBookingByCode(await getDb(), params.code);
  if (!b || b.user_id !== user.id || b.status === 'expired') notFound();
  return (<main className="section space-y-6 pt-28"><h1 className="text-center font-serif text-4xl gold-text no-print">Booking Receipt</h1><div className="panel mx-auto max-w-lg p-5 no-print"><PaymentSummary kind="booking" e={plain(b)} /></div><BookingReceipt booking={plain(b)} /><ReceiptActions kind="booking" data={plain(b)} /></main>);
}
