'use client';

import Link from 'next/link';
import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import { cn } from '@/shared/lib/cn';
import type { IconName } from './icons';
import { Icon } from './icons';
import { routeKey, usePendingHref } from './navigation-pending';
import type { SkeletonLayout } from './skeleton';
import { BodySkeleton } from './skeleton';

export type TabNavItem = { href: string; label: ReactNode; icon: IconName; on: boolean };

const LOOKS = { tabs: ['tabs', 'tab'], pills: ['tab-pills', 'tab-pill'] } as const;

export function TabNav({ label, items, skeleton = 'list', look = 'tabs' }: { label: string; items: TabNavItem[]; skeleton?: SkeletonLayout; /** `pills` stay in sight when there are many. */ look?: keyof typeof LOOKS }) {
  const [bars, tab] = LOOKS[look];
  const scope = useId();
  const pending = usePendingHref(scope);
  const pendingKey = pending ? routeKey(pending) : null;
  const bar = useRef<HTMLElement>(null);
  const current = items.find((item) => item.on)?.href;
  useEffect(() => {
    const nav = bar.current;
    const on = nav?.querySelector<HTMLElement>('.is-on');
    if (nav && on) nav.scrollLeft = on.offsetLeft - nav.offsetLeft - (nav.clientWidth - on.offsetWidth) / 2;
  }, [current]);
  return (
    <>
      <nav ref={bar} className={cn(bars, pendingKey && 'is-pending')} aria-label={label} data-nav-scope={scope}>
        {items.map((item) => {
          const on = pendingKey ? routeKey(item.href) === pendingKey : item.on;
          return (
            <Link key={item.href} href={item.href} className={cn(tab, on && 'is-on')} aria-current={on ? 'page' : undefined}>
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
