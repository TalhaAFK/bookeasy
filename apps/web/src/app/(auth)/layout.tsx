import Link from 'next/link';
import { CalendarCheck2 } from 'lucide-react';

export default function AuthLayout({ children }: LayoutProps<'/'>) {
  return (
    <main className="bg-muted/40 flex flex-1 flex-col items-center justify-center gap-6 px-4 py-12">
      <Link href="/" className="flex items-center gap-2 text-lg font-semibold">
        <CalendarCheck2 className="size-5" aria-hidden />
        BookEasy
      </Link>
      <div className="w-full max-w-sm">{children}</div>
    </main>
  );
}
