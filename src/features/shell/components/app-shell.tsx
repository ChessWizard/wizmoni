'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, useTransition } from 'react';
import type { ReactNode } from 'react';
import useSWR from 'swr';
import type { Area } from '@/core/auth/claims';
import { areaOfSegment } from '@/core/auth/claims';
import type { Role } from '@/core/auth/roles';
import { translateDynamic } from '@/shared/i18n/translate';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { fetchJson } from '@/shared/lib/fetcher';
import { useFormat } from '@/shared/lib/format';
import { useDismiss } from '@/shared/lib/use-dismiss';
import type { BrandView } from '@/shared/ui/brand';
import { BrandLockup } from '@/shared/ui/brand';
import { Icon } from '@/shared/ui/icons';
import { NavigationContext, pathOf, useNavigationPending } from '@/shared/ui/navigation-pending';
import { routeSkeleton } from '@/shared/ui/route-skeleton';
import { PageSkeleton } from '@/shared/ui/skeleton';
import { SelectBox } from '@/shared/ui/select-box';
import { setRail } from '../actions';
import type { ViewLocation } from '@/core/views/model';
import type { ViewItem } from '@/services/views/manage';
import { PROJECT_SECTIONS } from '../nav';
import { CommandPalette, usePaletteShortcut } from './command-palette';
import { LanguageSwitch } from './language-switch';
import { UserMenu } from './user-menu';
import { PinnedViews, ViewDialog, ViewsMenu, currentLocation, useProjectViews } from './views-menu';

function noSubscribe(): () => void {
  return () => undefined;
}

function useIsMac(): boolean {
  return useSyncExternalStore(
    noSubscribe,
    () => /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent),
    () => false,
  );
}

function SearchButton({ onOpen }: { onOpen: () => void }) {
  const t = useTranslator();
  const mac = useIsMac();
  return (
    <button type="button" className="search-btn" onClick={onOpen} aria-label={t('palette.title')} aria-keyshortcuts="Meta+K Control+K" title={t('palette.title')}>
      <Icon name="search" size={16} />
      <span className="search-label">{t('palette.button')}</span>
      <kbd className="kbd">{mac ? '⌘K' : 'Ctrl K'}</kbd>
    </button>
  );
}

export interface ShellProject {
  id: string;
  slug: string;
  name: string;
  environment?: string;
  areas?: Area[];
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

function activeSlug(pathname: string): string | null {
  const match = /^\/p\/([^/]+)/.exec(pathname);
  return match ? match[1] : null;
}

interface IncidentSummary {
  open: number;
  acknowledged: number;
}

function IncidentCount({ projectId }: { projectId: string }) {
  const t = useTranslator();
  const { data } = useSWR<IncidentSummary>(`/api/projects/${projectId}/incidents`, fetchJson, { refreshInterval: 15_000 });
  const open = data?.open ?? 0;
  const acknowledged = data?.acknowledged ?? 0;
  if (!open && !acknowledged) return null;
  const total = open + acknowledged;
  return (
    <>
      <span className={cn('count', !open && 'is-quiet')} title={t('nav.incidentsCount', { open, acknowledged })}>
        {total > 99 ? '99+' : total}
      </span>
      <span className={cn('nav-dot', !open && 'is-quiet')} aria-hidden="true" />
    </>
  );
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
  user: { name: string; email: string; role: Role; consoleAreas?: Area[] };
  railClosed: boolean;
  theme: 'dark' | 'light' | 'system';
  brand: BrandView;
  children: ReactNode;
}) {
  const t = useTranslator();
  const current = usePathname();
  const router = useRouter();
  const [, start] = useTransition();
  const navigation = useNavigationPending();
  const pagePending = navigation.pending?.scope === 'page' ? navigation.pending : null;
  const pathname = pagePending ? pathOf(pagePending.href) : current;
  const [navOpen, setNavOpen] = useState(false);
  const [palette, setPalette] = useState(false);
  const [viewDialog, setViewDialog] = useState<{ editing: ViewItem | null; location: ViewLocation } | null>(null);
  const slug = activeSlug(pathname);
  const project = projects.find((item) => item.slug === slug) ?? null;
  const views = useProjectViews(project?.id ?? null);
  const openPalette = useCallback(() => setPalette(true), []);
  usePaletteShortcut(openPalette);
  const saveView = useCallback(() => {
    if (!project) return;
    const location = currentLocation(current, project.slug);
    if (location) setViewDialog({ editing: null, location });
  }, [project, current]);
  const editView = useCallback(
    (view: ViewItem) => {
      if (!project) return;
      setViewDialog({ editing: view, location: currentLocation(current, project.slug) ?? { path: view.path, search: view.search } });
    },
    [project, current],
  );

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
    <NavigationContext value={navigation.pending}>
    <div className={cn('app', railClosed && 'rail-closed', navOpen && 'nav-open')} onClickCapture={navigation.onClickCapture}>
      {navigation.pending ? <div className="nav-progress" aria-hidden="true" /> : null}
      <div className="rail-backdrop" aria-hidden="true" onClick={() => setNavOpen(false)} />
      <nav
        id="main-nav"
        className="rail"
        aria-label={t('nav.main')}
        data-nav-scope="page"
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
            {PROJECT_SECTIONS.map((section) => ({ ...section, items: section.items.filter((item) => !project.areas || project.areas.includes(areaOfSegment(item.segment))) }))
              .filter((section) => section.items.length > 0)
              .map((section) => (
              <div key={section.label} className="rail-group" role="group" aria-label={t(section.label)}>
                <div className="rail-group-label">{t(section.label)}</div>
                {section.items.map((item) => (
                  <Link
                    key={item.segment}
                    href={`/p/${project.slug}${item.segment ? `/${item.segment}` : ''}`}
                    className={cn('nav-item', isOn(item.segment) && 'is-on')}
                    aria-current={isOn(item.segment) ? 'page' : undefined}
                    title={t(item.label)}
                  >
                    <Icon name={item.icon} />
                    <span className="label">{t(item.label)}</span>
                    {item.segment === 'incidents' ? <IncidentCount projectId={project.id} /> : null}
                  </Link>
                ))}
              </div>
            ))}
            <PinnedViews project={project} />
          </>
        ) : null}
        <div className="rail-section eyebrow">{t('nav.console')}</div>
        <Link href="/projects" className={cn('nav-item', pathname.startsWith('/projects') && 'is-on')} title={t('nav.projects')}>
          <Icon name="layers" />
          <span className="label">{t('nav.projects')}</span>
        </Link>
        {user.consoleAreas?.includes('bots') ? (
          <Link href="/bots" className={cn('nav-item', pathname.startsWith('/bots') && 'is-on')} title={t('nav.bots')}>
            <Icon name="bot" />
            <span className="label">{t('nav.bots')}</span>
          </Link>
        ) : null}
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
              <SelectBox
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
              </SelectBox>
            ) : null}
            <span className="live-pill" title={t('nav.live')}>
              <span className="dot ok" />
              <span className="live-label">{t('nav.live')}</span>
            </span>
          </div>
          <SearchButton onOpen={openPalette} />
          {project ? <ViewsMenu project={project} onSave={saveView} onEdit={editView} /> : null}
          {project && (!project.areas || project.areas.includes('notifications')) ? <Bell project={project} /> : null}
          <LanguageSwitch />
          <UserMenu user={user} theme={theme} />
        </header>
        {pagePending ? <PageSkeleton {...routeSkeleton(pagePending.href)} /> : null}
        <div className={cn('main-view', pagePending && 'is-hidden')}>{children}</div>
      </div>
      {palette ? <CommandPalette projects={projects} project={project} railClosed={railClosed} onClose={() => setPalette(false)} onSaveView={project ? saveView : null} /> : null}
      {viewDialog && project ? (
        <ViewDialog
          project={project}
          editing={viewDialog.editing}
          location={viewDialog.location}
          payload={views.data}
          onClose={() => setViewDialog(null)}
          onSaved={() => void views.mutate()}
        />
      ) : null}
    </div>
    </NavigationContext>
  );
}
