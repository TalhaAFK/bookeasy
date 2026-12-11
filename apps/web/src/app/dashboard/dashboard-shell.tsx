'use client';

import {
  BarChart3,
  CalendarCheck2,
  CalendarDays,
  Clock,
  LayoutDashboard,
  LogOut,
  Scissors,
  Settings,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';

const ONBOARDING = '/dashboard/onboarding';

const NAV = [
  { href: '/dashboard', label: 'Overview', icon: LayoutDashboard },
  { href: '/dashboard/bookings', label: 'Bookings', icon: CalendarDays },
  { href: '/dashboard/stats', label: 'Stats', icon: BarChart3, ownerOnly: true },
  { href: '/dashboard/services', label: 'Services', icon: Scissors },
  { href: '/dashboard/staff', label: 'Staff', icon: Users },
  { href: '/dashboard/hours', label: 'Hours & time off', icon: Clock },
  { href: '/dashboard/settings', label: 'Settings', icon: Settings, ownerOnly: true },
] as const;

/**
 * The dashboard is rendered in the browser: it's private, per-user data behind a login, so
 * there's nothing to gain from server rendering or SEO. This shell decides what to show
 * once the session is known (the API still enforces every permission on its own).
 */
export function DashboardShell({ children }: { children: React.ReactNode }) {
  const { state, membership, logout } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const onOnboarding = pathname === ONBOARDING;

  const redirectTo =
    state.status === 'anonymous'
      ? '/login'
      : state.status === 'authenticated' && !membership && !onOnboarding
        ? ONBOARDING
        : state.status === 'authenticated' && membership && onOnboarding
          ? '/dashboard'
          : null;

  useEffect(() => {
    if (redirectTo) router.replace(redirectTo);
  }, [redirectTo, router]);

  if (state.status !== 'authenticated' || redirectTo) return <ShellSkeleton />;

  if (!membership) {
    return <main className="mx-auto w-full max-w-xl flex-1 px-4 py-10">{children}</main>;
  }

  const isOwner = membership.role === 'OWNER';
  const links = NAV.filter((item) => !('ownerOnly' in item) || isOwner);

  return (
    <div className="flex flex-1 flex-col md:flex-row">
      <aside className="bg-muted/40 border-b md:w-60 md:shrink-0 md:border-r md:border-b-0">
        <div className="flex items-center justify-between gap-2 px-4 py-3 md:block md:py-5">
          <Link href="/dashboard" className="flex items-center gap-2 font-semibold">
            <CalendarCheck2 className="size-5" aria-hidden />
            <span className="truncate">{membership.business.name}</span>
          </Link>
          <p className="text-muted-foreground hidden text-xs md:mt-1 md:block">
            {state.me.user.name} · {isOwner ? 'Owner' : 'Staff'}
          </p>
        </div>
        {/* Horizontal scrolling tabs on phones, a sidebar on larger screens. */}
        <nav
          className="flex gap-1 overflow-x-auto px-2 pb-2 md:flex-col md:px-3"
          aria-label="Dashboard"
        >
          {links.map(({ href, label, icon: Icon }) => {
            const active = href === '/dashboard' ? pathname === href : pathname.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex shrink-0 items-center gap-2 rounded-md px-3 py-2 text-sm whitespace-nowrap',
                  active
                    ? 'bg-background font-medium shadow-xs'
                    : 'text-muted-foreground hover:bg-background/60',
                )}
              >
                <Icon className="size-4" aria-hidden />
                {label}
              </Link>
            );
          })}
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground shrink-0 justify-start md:mt-4"
            onClick={() => void logout()}
          >
            <LogOut className="size-4" aria-hidden />
            Log out
          </Button>
        </nav>
      </aside>
      <main className="flex-1 px-4 py-6 md:px-8 md:py-8">
        <div className="mx-auto w-full max-w-4xl">{children}</div>
      </main>
    </div>
  );
}

function ShellSkeleton() {
  return (
    <div className="flex flex-1 flex-col gap-4 p-6 md:p-8" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-32 w-full max-w-4xl" />
      <Skeleton className="h-32 w-full max-w-4xl" />
    </div>
  );
}

/** Consistent page heading with an optional action on the right. */
export function PageHeader({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="text-muted-foreground mt-1 text-sm">{description}</p>}
      </div>
      {action}
    </div>
  );
}
