import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { BellRing, CalendarCheck2, MessagesSquare, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { BusinessDirectory } from './business-directory';

const features = [
  {
    icon: CalendarCheck2,
    title: 'Your own booking page',
    description:
      'Customers pick a service, staff member and free time slot at bookeasy.app/b/your-name — no WhatsApp back-and-forth.',
  },
  {
    icon: ShieldCheck,
    title: 'No double bookings',
    description:
      'Availability comes from your working hours, breaks and existing bookings. The database itself rejects overlaps.',
  },
  {
    icon: BellRing,
    title: 'Fewer no-shows',
    description: 'Automatic email confirmations and a reminder 24 hours before every appointment.',
  },
  {
    icon: MessagesSquare,
    title: 'AI booking assistant',
    description:
      '"Kal shaam 5 baje ke baad haircut" — the assistant checks real availability and proposes slots in English or Roman Urdu.',
  },
];

export default function HomePage({ searchParams }: PageProps<'/'>) {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-16 px-6 py-6 sm:pb-24">
      <header className="flex items-center justify-between">
        <span className="flex items-center gap-2 font-semibold">
          <CalendarCheck2 className="size-5" aria-hidden />
          BookEasy
        </span>
        <nav className="flex items-center gap-1" aria-label="Main">
          <Link href="/#book" className={buttonVariants({ variant: 'ghost' })}>
            Book an appointment
          </Link>
          <Link href="/login" className={buttonVariants({ variant: 'ghost' })}>
            Log in
          </Link>
        </nav>
      </header>

      <section className="flex flex-col items-start gap-6">
        <Badge variant="secondary">For clinics, salons and tutors in Pakistan</Badge>
        <h1 className="max-w-3xl text-4xl font-semibold tracking-tight sm:text-5xl">
          Stop taking bookings on WhatsApp. Let customers book themselves.
        </h1>
        <p className="text-muted-foreground max-w-2xl text-lg">
          BookEasy gives your business a public booking page that only offers times you are actually
          free — and reminds customers so they show up.
        </p>
        <div className="flex flex-wrap gap-3">
          <Link href="/register" className={buttonVariants({ size: 'lg' })}>
            Get started free
          </Link>
          <Link href="/#book" className={buttonVariants({ size: 'lg', variant: 'outline' })}>
            Book an appointment
          </Link>
          <Link href="/login" className={buttonVariants({ size: 'lg', variant: 'outline' })}>
            Try the demo
          </Link>
          <a href="/api/docs" className={buttonVariants({ size: 'lg', variant: 'outline' })}>
            API docs
          </a>
        </div>
      </section>

      <section id="book" className="grid scroll-mt-6 gap-4" aria-labelledby="book-heading">
        <div className="grid gap-1">
          <h2 id="book-heading" className="text-2xl font-semibold tracking-tight">
            Book an appointment
          </h2>
          <p className="text-muted-foreground">
            Pick a business to see its services and free times. No account needed.
          </p>
        </div>
        <Suspense
          fallback={
            <div className="grid gap-3 sm:grid-cols-2" aria-busy="true" aria-label="Loading">
              <Skeleton className="h-28" />
              <Skeleton className="h-28" />
            </div>
          }
        >
          <BusinessDirectory searchParams={searchParams} />
        </Suspense>
      </section>

      <section id="features" className="grid gap-4 sm:grid-cols-2">
        {features.map(({ icon: Icon, title, description }) => (
          <Card key={title}>
            <CardHeader>
              <Icon className="text-primary mb-2 size-6" aria-hidden />
              <CardTitle>{title}</CardTitle>
              <CardDescription>{description}</CardDescription>
            </CardHeader>
          </Card>
        ))}
      </section>

      <footer className="text-muted-foreground border-t pt-6 text-sm">
        BookEasy — a portfolio project. Built with Next.js, NestJS and PostgreSQL.
      </footer>
    </main>
  );
}
