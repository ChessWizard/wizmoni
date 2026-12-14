'use client';

import { useRouter } from 'next/navigation';
import { createContext, useContext, useState, useTransition } from 'react';
import type { MouseEvent } from 'react';
import { BASE_PATH } from '@/shared/lib/base-path';

export type PendingNavigation = { scope: string; href: string };

export const NavigationContext = createContext<PendingNavigation | null>(null);

export function withoutBasePath(pathname: string): string {
  if (!BASE_PATH) return pathname;
  if (pathname === BASE_PATH) return '/';
  return pathname.startsWith(`${BASE_PATH}/`) ? pathname.slice(BASE_PATH.length) : pathname;
}

export function routeKey(href: string): string {
  const url = new URL(href, 'http://wizmoni.local');
  const path = url.pathname.length > 1 ? url.pathname.replace(/\/$/, '') : url.pathname;
  const params = new URLSearchParams(url.search);
  params.sort();
  const search = params.toString();
  return search ? `${path}?${search}` : path;
}

export function pathOf(href: string): string {
  return new URL(href, 'http://wizmoni.local').pathname;
}

function plainClick(event: MouseEvent<HTMLElement>): boolean {
  return !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

function targetOf(event: MouseEvent<HTMLElement>): { scope: string; href: string } | null {
  const element = event.target instanceof Element ? event.target : null;
  const anchor = element?.closest('a[href]');
  if (!(anchor instanceof HTMLAnchorElement)) return null;
  if ((anchor.target && anchor.target !== '_self') || anchor.hasAttribute('download')) return null;
  const scope = anchor.closest('[data-nav-scope]')?.getAttribute('data-nav-scope');
  if (!scope) return null;
  const url = new URL(anchor.href, window.location.href);
  if (url.origin !== window.location.origin) return null;
  if (url.pathname === window.location.pathname && url.search === window.location.search) return null;
  return { scope, href: `${withoutBasePath(url.pathname)}${url.search}${url.hash}` };
}

export function useNavigationPending(): { pending: PendingNavigation | null; onClickCapture: (event: MouseEvent<HTMLElement>) => void } {
  const router = useRouter();
  const [isPending, start] = useTransition();
  const [target, setTarget] = useState<PendingNavigation | null>(null);
  const onClickCapture = (event: MouseEvent<HTMLElement>) => {
    if (!plainClick(event)) return;
    const next = targetOf(event);
    if (!next) return;
    event.preventDefault();
    setTarget(next);
    start(() => router.push(next.href, { scroll: next.scope === 'page' }));
  };
  return { pending: isPending ? target : null, onClickCapture };
}

export function usePendingHref(scope: string): string | null {
  const pending = useContext(NavigationContext);
  return pending && pending.scope === scope ? pending.href : null;
}
