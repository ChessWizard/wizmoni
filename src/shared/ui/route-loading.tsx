'use client';

import { usePathname } from 'next/navigation';
import { routeSkeleton } from './route-skeleton';
import { PageSkeleton } from './skeleton';

export function RouteLoading() {
  const pathname = usePathname() ?? '/';
  return <PageSkeleton {...routeSkeleton(pathname)} />;
}
