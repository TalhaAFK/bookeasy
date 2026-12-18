import { ChevronRight, MapPin, Search } from 'lucide-react';
import Link from 'next/link';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { getDirectory } from '@/lib/server-api';

const SHOWN_SERVICES = 4;

/** "Book an appointment": search, then pick a business to open its booking page. */
export async function BusinessDirectory({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  const raw = (await searchParams).q;
  const q = (Array.isArray(raw) ? raw[0] : raw)?.trim() ?? '';
  const businesses = await getDirectory(q || undefined);

  return (
    <div className="grid gap-4">
      {/* A plain GET form: works without JavaScript, and the search is in the URL. */}
      <form action="/#book" method="get" role="search" className="flex max-w-xl gap-2">
        <div className="relative flex-1">
          <Search
            className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
            aria-hidden
          />
          <Input
            name="q"
            type="search"
            defaultValue={q}
            placeholder="Search by business, service or area"
            aria-label="Search businesses"
            className="pl-9"
          />
        </div>
        <button type="submit" className={buttonVariants()}>
          Search
        </button>
      </form>

      {businesses.length === 0 ? (
        <p className="text-muted-foreground rounded-lg border p-6 text-sm">
          {q ? (
            <>
              Nothing matches &ldquo;{q}&rdquo;.{' '}
              <Link href="/#book" className="text-foreground underline">
                Show all businesses
              </Link>
            </>
          ) : (
            'No businesses are taking online bookings yet.'
          )}
        </p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2" aria-label="Businesses">
          {businesses.map((b) => (
            <li key={b.slug}>
              <Link
                href={`/b/${b.slug}`}
                className="group focus-visible:ring-ring/50 block h-full rounded-xl outline-none focus-visible:ring-3"
              >
                <Card className="group-hover:border-foreground/30 h-full transition-colors">
                  <CardHeader>
                    <CardTitle className="flex items-center justify-between gap-2">
                      {b.name}
                      <ChevronRight
                        className="text-muted-foreground size-4 shrink-0 transition-transform group-hover:translate-x-0.5"
                        aria-hidden
                      />
                    </CardTitle>
                    {b.address && (
                      <CardDescription className="flex items-center gap-1.5">
                        <MapPin className="size-3.5 shrink-0" aria-hidden />
                        {b.address}
                      </CardDescription>
                    )}
                    <CardDescription>
                      {b.services.slice(0, SHOWN_SERVICES).join(' · ')}
                      {b.services.length > SHOWN_SERVICES &&
                        ` · +${b.services.length - SHOWN_SERVICES} more`}
                    </CardDescription>
                  </CardHeader>
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
