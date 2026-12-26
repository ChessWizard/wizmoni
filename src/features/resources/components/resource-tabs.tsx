'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useId } from 'react';
import { shownHost } from '@/core/hosts/target';
import type { ResourceKind } from '@/core/resources/kinds';
import { useAllowed } from '@/features/access/components/access-provider';
import type { ResourceFrame } from '@/services/hosts/frame';
import type { RemotePlace } from '@/services/remote/view';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { pathOf, usePendingHref } from '@/shared/ui/navigation-pending';
import { Notice } from '@/shared/ui/primitives';
import { routeSkeleton } from '@/shared/ui/route-skeleton';
import { BodySkeleton } from '@/shared/ui/skeleton';

function RemoteLimits({ place, page }: { place: RemotePlace; page: 'explorer' | 'logs' | null }) {
  const t = useTranslator();
  if (place.standing !== 'closed' && !place.confirmed) return <Notice tone="warn">{t('remote.place.unconfirmed')}</Notice>;
  if (place.standing !== 'connected') return <Notice tone="warn">{t(`remote.standing.${place.standing}Hint`)}</Notice>;
  if (!place.allow.includes('observe')) return <Notice tone="warn">{t('remote.place.observe')}</Notice>;
  if (!place.shown) return <Notice tone="warn">{t('remote.place.hidden')}</Notice>;
  if (page === 'explorer' && place.kept) return <Notice>{t('remote.place.kept')}</Notice>;
  if (page === 'explorer' && !place.allow.includes('data')) return <Notice>{t('remote.place.data')}</Notice>;
  if (page === 'logs' && !place.allow.includes('logs')) return <Notice>{t('remote.place.logs')}</Notice>;
  return null;
}

/**
 * The tabs over every page of a resource, with where it runs and the cluster it belongs to.
 * A tab is there only when the resource has something to show in it.
 */
export function ResourceTabs({
  base,
  kind,
  frame,
  clusterHref,
  stackHref,
  remoteHref,
  backups,
  security,
}: {
  base: string;
  kind: ResourceKind;
  frame: ResourceFrame;
  clusterHref: string | null;
  stackHref: string | null;
  remoteHref: string | null;
  backups: boolean;
  security: boolean;
}) {
  const allowed = useAllowed();
  const t = useTranslator();
  const scope = useId();
  const pending = usePendingHref(scope);
  const current = usePathname() ?? '';
  const pathname = pending ? pathOf(pending) : current;
  const memberKind = kind === 'cluster' ? frame.members[0]?.kind : undefined;
  const tabs: { href: string; label: MessageKey; icon: IconName; show: boolean }[] = [
    { href: base, label: 'resourceTab.overview', icon: 'overview', show: true },
    { href: `${base}/explorer`, label: 'resourceTab.explorer', icon: 'terminal', show: frame.tabs.explorer && allowed('resources.explorer') },
    { href: `${base}/logs`, label: 'resourceTab.logs', icon: 'logs', show: frame.tabs.logs && allowed('resources.logs') },
    { href: `${base}/certificates`, label: 'resourceTab.certificates', icon: 'lock', show: frame.tabs.certificates && allowed('resources.certificates') },
    { href: `${base}/revisions`, label: 'resourceTab.revisions', icon: 'split', show: frame.tabs.revisions && allowed('resources.revisions') },
    { href: `${base}/executions`, label: 'resourceTab.executions', icon: 'play', show: frame.tabs.executions && allowed('resources.executions') },
    { href: `${base}/backups`, label: 'resourceTab.backups', icon: 'backups', show: frame.tabs.backups && backups },
    { href: `${base}/security`, label: 'resourceTab.security', icon: 'shield', show: frame.tabs.security && security },
    { href: `${base}/costs`, label: 'resourceTab.costs', icon: 'coins', show: kind !== 'endpoint' && kind !== 'machine' && kind !== 'stack' && allowed('resources.costs') },
    { href: `${base}/edit`, label: 'resourceTab.settings', icon: 'settings', show: allowed('resources.manage') },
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
          <Icon name={kind === 'cluster' ? 'cluster' : kind === 'stack' ? 'stack' : 'resources'} size={12} />
          {memberKind ? t('cluster.eyebrow', { kind: t(`kind.${memberKind}`) }) : t(`kind.${kind}`)}
        </span>
        {frame.cluster && clusterHref ? (
          <Link href={clusterHref} className="chip accent">
            <Icon name="cluster" size={12} />
            {t('resourceTab.memberOf', { cluster: frame.cluster.name })}
          </Link>
        ) : null}
        {frame.stack && stackHref ? (
          <Link href={stackHref} className="chip accent">
            <Icon name="stack" size={12} />
            {t('resourceTab.partOf', { stack: frame.stack.name })}
          </Link>
        ) : null}
        {kind === 'cluster' || kind === 'stack' ? (
          <span className="chip">
            <Icon name="layers" size={12} />
            {t('resourceTab.members', { count: frame.members.length })}
          </span>
        ) : null}
        {frame.remote && remoteHref ? (
          <Link href={remoteHref} className="chip accent">
            <Icon name="server" size={12} />
            {t('remote.place.server', { server: frame.remote.server })}
          </Link>
        ) : frame.remote ? (
          <span className="chip">
            <Icon name="server" size={12} />
            {t('remote.place.server', { server: frame.remote.server })}
          </span>
        ) : null}
        {frame.host.type !== 'none' ? (
          <span className={cn('chip', frame.hostReady ? 'info' : 'warn')} title={frame.hostReady ? undefined : t('resourceTab.hostIncomplete')}>
            <Icon name="cloud" size={12} />
            {t(`host.type.${shownHost(frame.host)}` as MessageKey)}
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
    {frame.remote ? <RemoteLimits place={frame.remote} page={pathname.startsWith(`${base}/explorer`) ? 'explorer' : pathname.startsWith(`${base}/logs`) ? 'logs' : null} /> : null}
    {pending ? <BodySkeleton layout={routeSkeleton(pending).layout} /> : null}
    </>
  );
}
