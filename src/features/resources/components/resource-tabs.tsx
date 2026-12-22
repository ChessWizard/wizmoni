'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useId } from 'react';
import type { ResourceKind } from '@/core/resources/kinds';
import type { ResourceFrame } from '@/services/hosts/frame';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { pathOf, usePendingHref } from '@/shared/ui/navigation-pending';
import { routeSkeleton } from '@/shared/ui/route-skeleton';
import { BodySkeleton } from '@/shared/ui/skeleton';

/**
 * The tabs over every page of a resource, with where it runs and the cluster it belongs to.
 * A tab is there only when the resource has something to show in it.
 */
export function ResourceTabs({
  base,
  kind,
  frame,
  canOperate,
  canConfigure,
  clusterHref,
}: {
  base: string;
  kind: ResourceKind;
  frame: ResourceFrame;
  canOperate: boolean;
  canConfigure: boolean;
  clusterHref: string | null;
}) {
  const t = useTranslator();
  const scope = useId();
  const pending = usePendingHref(scope);
  const current = usePathname() ?? '';
  const pathname = pending ? pathOf(pending) : current;
  const memberKind = kind === 'cluster' ? frame.members[0]?.kind : undefined;
  const tabs: { href: string; label: MessageKey; icon: IconName; show: boolean }[] = [
    { href: base, label: 'resourceTab.overview', icon: 'overview', show: true },
    { href: `${base}/explorer`, label: 'resourceTab.explorer', icon: 'terminal', show: frame.tabs.explorer },
    { href: `${base}/logs`, label: 'resourceTab.logs', icon: 'logs', show: frame.tabs.logs && canOperate },
    { href: `${base}/certificates`, label: 'resourceTab.certificates', icon: 'lock', show: frame.tabs.certificates },
    { href: `${base}/revisions`, label: 'resourceTab.revisions', icon: 'split', show: frame.tabs.revisions },
    { href: `${base}/executions`, label: 'resourceTab.executions', icon: 'play', show: frame.tabs.executions },
    { href: `${base}/costs`, label: 'resourceTab.costs', icon: 'coins', show: kind !== 'endpoint' },
    { href: `${base}/edit`, label: 'resourceTab.settings', icon: 'settings', show: canConfigure },
  ];
  const active = (href: string) => (href === base ? pathname.replace(/\/$/, '').endsWith(base) : pathname.startsWith(href));
  return (
    <>
    <nav className={cn('resource-tabs', pending && 'is-pending')} aria-label={t('resourceTab.label')} data-nav-scope={scope}>
      <div className="tabs resource-tabs-list">
        {tabs
          .filter((tab) => tab.show)
          .map((tab) => (
            <Link key={tab.href} href={tab.href} className={cn('tab', active(tab.href) && 'is-on')} aria-current={active(tab.href) ? 'page' : undefined}>
              <Icon name={tab.icon} size={14} />
              {t(tab.label)}
            </Link>
          ))}
      </div>
      <div className="resource-tabs-meta">
        <span className="chip">
          <Icon name={kind === 'cluster' ? 'cluster' : 'resources'} size={12} />
          {memberKind ? t('cluster.eyebrow', { kind: t(`kind.${memberKind}`) }) : t(`kind.${kind}`)}
        </span>
        {frame.cluster && clusterHref ? (
          <Link href={clusterHref} className="chip accent">
            <Icon name="cluster" size={12} />
            {t('resourceTab.memberOf', { cluster: frame.cluster.name })}
          </Link>
        ) : null}
        {kind === 'cluster' ? (
          <span className="chip">
            <Icon name="layers" size={12} />
            {t('resourceTab.members', { count: frame.members.length })}
          </span>
        ) : null}
        {frame.host.type !== 'none' ? (
          <span className={cn('chip', frame.hostReady ? 'info' : 'warn')} title={frame.hostReady ? undefined : t('resourceTab.hostIncomplete')}>
            <Icon name="cloud" size={12} />
            {t(`host.type.${frame.host.type}` as MessageKey)}
          </span>
        ) : null}
        {frame.consoleLinks.map((link) => (
          <a key={link.url} href={link.url} target="_blank" rel="noreferrer" className="chip">
            <Icon name="external" size={12} />
            {t(link.key as MessageKey)}
          </a>
        ))}
      </div>
    </nav>
    {pending ? <BodySkeleton layout={routeSkeleton(pending).layout} /> : null}
    </>
  );
}
