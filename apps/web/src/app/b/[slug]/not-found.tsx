import Link from 'next/link';
import { buttonVariants } from '@/components/ui/button';

export default function BookingPageNotFound() {
  return (
    <div className="bg-background grid gap-3 rounded-lg border p-6 text-center">
      <h1 className="text-xl font-semibold">Booking page not found</h1>
      <p className="text-muted-foreground text-sm">
        Check the address you were given — it may have a typo, or the business may have changed it.
      </p>
      <Link href="/" className={buttonVariants({ variant: 'outline', className: 'mx-auto' })}>
        Go to BookEasy
      </Link>
    </div>
  );
}
