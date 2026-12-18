import { CalendarCheck2 } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { ManageBooking } from './manage-booking';

export const metadata: Metadata = {
  title: 'Your booking — BookEasy',
  // A private link: keep it out of search engines and out of the Referer header.
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

/** The customer's manage page, opened from the link in their booking emails. */
export default function ManageBookingPage({ params }: PageProps<'/booking/[token]'>) {
  return (
    <main className="bg-muted/40 flex flex-1 flex-col items-center px-4 py-8 sm:py-12">
      <div className="grid w-full max-w-lg gap-6">
        <Suspense fallback={<Skeleton className="h-96 w-full" aria-label="Loading" />}>
          <ManageBookingFromParams params={params} />
        </Suspense>
        <footer className="text-muted-foreground flex items-center justify-center gap-1.5 text-xs">
          <CalendarCheck2 className="size-3.5" aria-hidden />
          Bookings by{' '}
          <Link href="/" className="hover:underline">
            BookEasy
          </Link>
        </footer>
      </div>
    </main>
  );
}

async function ManageBookingFromParams({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <ManageBooking token={token} />;
}
