import { CalendarCheck2, MapPin, Phone } from 'lucide-react';
import { DateTime } from 'luxon';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { getPublicBusiness } from '@/lib/server-api';
import { BookingWidget } from './booking-widget';

export const metadata: Metadata = { title: 'Book an appointment — BookEasy' };

/**
 * The public booking page. The business is loaded on the server for a fast first paint;
 * choosing a slot and booking happen in the client widget.
 */
export default function PublicBookingPage({ params }: PageProps<'/b/[slug]'>) {
  return (
    <main className="bg-muted/40 flex flex-1 flex-col items-center px-4 py-8 sm:py-12">
      <div className="grid w-full max-w-2xl gap-6">
        <Suspense fallback={<PageSkeleton />}>
          <BookingPageContent params={params} />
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

async function BookingPageContent({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const business = await getPublicBusiness(slug);
  if (!business) notFound();

  // "Today" in the business's zone: a customer abroad still sees the salon's calendar.
  const today = DateTime.now().setZone(business.timezone).toISODate()!;

  return (
    <>
      <header className="grid gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">{business.name}</h1>
        <div className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {business.address && (
            <span className="flex items-center gap-1.5">
              <MapPin className="size-4" aria-hidden />
              {business.address}
            </span>
          )}
          {business.phone && (
            <span className="flex items-center gap-1.5">
              <Phone className="size-4" aria-hidden />
              {business.phone}
            </span>
          )}
        </div>
      </header>
      {business.services.length === 0 ? (
        <p className="bg-background rounded-lg border p-6 text-sm">
          {business.name} isn&apos;t taking online bookings yet. Please contact them directly.
        </p>
      ) : !business.acceptingOnlineBookings ? (
        // The Free plan's online bookings for this month are used up.
        <p className="bg-background rounded-lg border p-6 text-sm">
          {business.name} isn&apos;t taking more online bookings this month. Please contact them
          directly{business.phone ? ` on ${business.phone}` : ''}.
        </p>
      ) : (
        <BookingWidget business={business} today={today} />
      )}
    </>
  );
}

function PageSkeleton() {
  return (
    <div className="grid gap-4" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-8 w-64" />
      <Skeleton className="h-40 w-full" />
      <Skeleton className="h-40 w-full" />
    </div>
  );
}
