import type { Metadata } from 'next';
import { DashboardShell } from './dashboard-shell';

export const metadata: Metadata = {
  title: 'Dashboard — BookEasy',
  robots: { index: false },
};

export default function DashboardLayout({ children }: LayoutProps<'/dashboard'>) {
  return <DashboardShell>{children}</DashboardShell>;
}
