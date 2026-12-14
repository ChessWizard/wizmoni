'use client';

import Link from 'next/link';
import { useId } from 'react';
import type { ReactNode } from 'react';
import { cn } from '@/shared/lib/cn';
import type { IconName } from './icons';
import { Icon } from './icons';
import { routeKey, usePendingHref } from './navigation-pending';
import type { SkeletonLayout } from './skeleton';
import { BodySkeleton } from './skeleton';

export type TabNavItem = { href: string; label: ReactNode; icon: IconName; on: boolean };

export function TabNav({ label, items, skeleton = 'list' }: { label: string; items: TabNavItem[]; skeleton?: SkeletonLayout }) {
  const scope = useId();
  const pending = usePendingHref(scope);
  const pendingKey = pending ? routeKey(pending) : null;
  return (
    <>
      <nav className={cn('tabs', pendingKey && 'is-pending')} aria-label={label} data-nav-scope={scope}>
        {items.map((item) => {
          const on = pendingKey ? routeKey(item.href) === pendingKey : item.on;
          return (
            <Link key={item.href} href={item.href} className={cn('tab', on && 'is-on')} aria-current={on ? 'page' : undefined}>
              <Icon name={item.icon} size={15} />
              {item.label}
            </Link>
          );
        })}
      </nav>
      {pendingKey ? <BodySkeleton layout={skeleton} /> : null}
    </>
  );
}
