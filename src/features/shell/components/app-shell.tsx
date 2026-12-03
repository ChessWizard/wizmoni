'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, useTransition } from 'react';
import type { ReactNode } from 'react';
import useSWR from 'swr';
import type { Role } from '@/core/auth/roles';
import type { MessageKey } from '@/shared/i18n/translate';
import { translateDynamic } from '@/shared/i18n/translate';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { fetchJson } from '@/shared/lib/fetcher';
import { useFormat } from '@/shared/lib/format';
import { useDismiss } from '@/shared/lib/use-dismiss';
import type { IconName } from '@/shared/ui/icons';
import type { BrandView } from '@/shared/ui/brand';
import { BrandLockup } from '@/shared/ui/brand';
import { Icon } from '@/shared/ui/icons';
import { setRail } from '../actions';
import { LanguageSwitch } from './language-switch';
import { UserMenu } from './user-menu';

export interface ShellProject {
  id: string;
  slug: string;
  name: string;
  environment?: string;
}

interface NotificationsPayload {
  unread: number;
  latest: {
    id: string;
    kind: string;
    severity: 'INFO' | 'WARN' | 'CRIT';
    titleKey: string;
    bodyKey: string | null;
    params: Record<string, string | number>;
    link: string | null;
    read: boolean;
    at: number;
  }[];
}

const PROJECT_ITEMS: { segment: string; icon: IconName; label: MessageKey }[] = [
  { segment: '', icon: 'overview', label: 'nav.overview' },
  { segment: 'resources', icon: 'resources', label: 'nav.resources' },
  { segment: 'topology', icon: 'topology', label: 'nav.topology' },
  { segment: 'insights', icon: 'insights', label: 'nav.insights' },
  { segment: 'flows', icon: 'flows', label: 'nav.flows' },
  { segment: 'backups', icon: 'backups', label: 'nav.backups' },
  { segment: 'notifications', icon: 'bell', label: 'nav.notifications' },
  { segment: 'assistant', icon: 'assistant', label: 'nav.assistant' },
  { segment: 'settings', icon: 'settings', label: 'nav.projectSettings' },
];

function activeSlug(pathname: string): string | null {
  const match = /^\/p\/([^/]+)/.exec(pathname);
  return match ? match[1] : null;
}

function Bell({ project }: { project: ShellProject }) {
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, box);
  const { data } = useSWR<NotificationsPayload>(`/api/projects/${project.id}/notifications`, fetchJson, { refreshInterval: 8000 });
  return (
    <div className="bell" ref={box}>
      <button type="button" className="icon-btn" onClick={() => setOpen((value) => !value)} aria-label={t('nav.notifications')} aria-expanded={open}>
        <Icon name="bell" />
        {data?.unread ? <span className="badge-dot">{data.unread > 99 ? '99+' : data.unread}</span> : null}
      </button>
      {open ? (
        <div className="menu-pop notif-pop">
          <div className="row spread" style={{ padding: '6px 10px' }}>
            <b>{t('nav.notifications')}</b>
            <Link href={`/p/${project.slug}/notifications`} onClick={() => setOpen(false)} className="small">
              {t('common.viewAll')}
            </Link>
          </div>
          {data?.latest.length ? (
            data.latest.map((item) => (
              <Link key={item.id} href={item.link ?? `/p/${project.slug}/notifications`} className="item" onClick={() => setOpen(false)}>
                <div className="row top" style={{ gap: 10 }}>
                  <span className={`sev-bar ${item.severity}`} style={{ minHeight: 34 }} />
                  <div className="grow">
                    <div className="row spread">
                      <span className="xs faint">{translateDynamic(locale, `notif.kind.${item.kind}`, undefined, item.kind)}</span>
                      <span className="xs faint">{format.ago(item.at)}</span>
                    </div>
                    <div className="small" style={{ fontWeight: item.read ? 500 : 650 }}>
                      {translateDynamic(locale, item.titleKey, item.params, item.titleKey)}
                    </div>
                  </div>
                </div>
              </Link>
            ))
          ) : (
            <div className="empty small">{t('notifications.none')}</div>
          )}
        </div>
      ) : null}
    </div>
  );
}

export function AppShell({
  projects,
  user,
  railClosed,
  theme,
  brand,
  children,
}: {
  projects: ShellProject[];
  user: { name: string; email: string; role: Role };
  railClosed: boolean;
  theme: 'dark' | 'light' | 'system';
  brand: BrandView;
  children: ReactNode;
}) {
  const t = useTranslator();
  const pathname = usePathname();
  const router = useRouter();
  const [, start] = useTransition();
  const [navOpen, setNavOpen] = useState(false);
  const slug = activeSlug(pathname);
  const project = projects.find((item) => item.slug === slug) ?? null;

  const isOn = (segment: string) => {
    if (!project) return false;
    const base = `/p/${project.slug}`;
    return segment ? pathname.startsWith(`${base}/${segment}`) : pathname === base;
  };

  useEffect(() => {
    if (!navOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setNavOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [navOpen]);

  return (
    <div className={cn('app', railClosed && 'rail-closed', navOpen && 'nav-open')}>
      <div className="rail-backdrop" aria-hidden="true" onClick={() => setNavOpen(false)} />
      <nav
        id="main-nav"
        className="rail"
        aria-label={t('nav.main')}
        onClick={(event) => {
          if ((event.target as Element).closest('a')) setNavOpen(false);
        }}
      >
        <Link href="/projects" className="brand" title={brand.description ?? brand.name}>
          <BrandLockup brand={brand} compact />
        </Link>
        {project ? (
          <>
            <div className="rail-section eyebrow">{project.name}</div>
            {PROJECT_ITEMS.map((item) => (
              <Link
                key={item.segment}
                href={`/p/${project.slug}${item.segment ? `/${item.segment}` : ''}`}
                className={cn('nav-item', isOn(item.segment) && 'is-on')}
                aria-current={isOn(item.segment) ? 'page' : undefined}
                title={t(item.label)}
              >
                <Icon name={item.icon} />
                <span className="label">{t(item.label)}</span>
              </Link>
            ))}
          </>
        ) : null}
        <div className="rail-section eyebrow">{t('nav.console')}</div>
        <Link href="/projects" className={cn('nav-item', pathname.startsWith('/projects') && 'is-on')} title={t('nav.projects')}>
          <Icon name="layers" />
          <span className="label">{t('nav.projects')}</span>
        </Link>
        <Link href="/settings" className={cn('nav-item', pathname.startsWith('/settings') && 'is-on')} title={t('nav.settings')}>
          <Icon name="settings" />
          <span className="label">{t('nav.settings')}</span>
        </Link>
        <span className="spacer" />
        <button type="button" className="nav-item rail-toggle" onClick={() => start(() => setRail(railClosed ? 'open' : 'closed'))} title={t('nav.toggleRail')}>
          <Icon name="sidebar" />
          <span className="label">{railClosed ? t('nav.expand') : t('nav.collapse')}</span>
        </button>
      </nav>
      <div className="main">
        <header className="topbar">
          <button
            type="button"
            className="icon-btn nav-toggle"
            aria-controls="main-nav"
            aria-expanded={navOpen}
            aria-label={navOpen ? t('nav.closeMenu') : t('nav.openMenu')}
            onClick={() => setNavOpen((value) => !value)}
          >
            <Icon name={navOpen ? 'x' : 'menu'} />
          </button>
          <div className="crumbs grow">
            {projects.length ? (
              <select
                className="project-switch"
                value={project?.slug ?? ''}
                onChange={(event) => router.push(event.target.value ? `/p/${event.target.value}` : '/projects')}
                aria-label={t('nav.switchProject')}
              >
                {!project ? <option value="">{t('nav.chooseProject')}</option> : null}
                {projects.map((item) => (
                  <option key={item.id} value={item.slug}>
                    {item.name}
                  </option>
                ))}
              </select>
            ) : null}
            <span className="live-pill" title={t('nav.live')}>
              <span className="dot ok" />
              <span className="live-label">{t('nav.live')}</span>
            </span>
          </div>
          {project ? <Bell project={project} /> : null}
          <LanguageSwitch />
          <UserMenu user={user} theme={theme} />
        </header>
        {children}
      </div>
    </div>
  );
}
