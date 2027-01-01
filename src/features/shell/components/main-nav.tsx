'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { useCallback, useRef, useState } from 'react';
import type { LookLayout } from '@/core/appearance/looks';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { useDismiss } from '@/shared/lib/use-dismiss';
import type { BrandView } from '@/shared/ui/brand';
import { BrandLockup } from '@/shared/ui/brand';
import { Icon } from '@/shared/ui/icons';
import type { NavEntry, NavSection } from '../nav';
import { PROJECT_SECTIONS, opensItem } from '../nav';
import { usePinnedEntries } from './views-menu';

interface NavProject {
  id: string;
  slug: string;
  name: string;
  environment?: string;
  segments?: string[];
  views?: boolean;
}

export function useNavSections(project: NavProject | null, consoleAreas: readonly string[] | undefined, pathname: string): NavSection[] {
  const t = useTranslator();
  const pinned = usePinnedEntries(project);
  const sections: NavSection[] = [];
  if (project) {
    const base = `/p/${project.slug}`;
    for (const section of PROJECT_SECTIONS) {
      const entries: NavEntry[] = section.items
        .filter((item) => opensItem(item, project))
        .map((item) => ({
          key: item.segment || 'overview',
          href: item.segment ? `${base}/${item.segment}` : base,
          icon: item.icon,
          label: t(item.label),
          on: item.segment ? pathname === `${base}/${item.segment}` || pathname.startsWith(`${base}/${item.segment}/`) : pathname === base,
        }));
      if (entries.length) sections.push({ id: section.label, label: t(section.label), icon: section.icon, entries });
    }
    if (pinned.length) sections.push({ id: 'pinned', label: t('views.group.pinned'), icon: 'bookmark', entries: pinned });
  }
  const entries: NavEntry[] = [{ key: 'projects', href: '/projects', icon: 'layers', label: t('nav.projects'), on: pathname.startsWith('/projects') }];
  if (consoleAreas?.includes('bots')) entries.push({ key: 'bots', href: '/bots', icon: 'bot', label: t('nav.bots'), on: pathname.startsWith('/bots') });
  if (consoleAreas?.includes('sdk')) entries.push({ key: 'sdk', href: '/sdk', icon: 'sdk', label: t('nav.sdk'), on: pathname.startsWith('/sdk') });
  if (consoleAreas?.includes('products')) entries.push({ key: 'products', href: '/products', icon: 'package', label: t('nav.products'), on: pathname.startsWith('/products') });
  entries.push({ key: 'settings', href: '/settings', icon: 'settings', label: t('nav.settings'), on: pathname.startsWith('/settings') });
  sections.push({ id: 'console', label: t('nav.console'), icon: 'grid', entries });
  return sections;
}

function NavLink({ entry, extra }: { entry: NavEntry; extra?: ReactNode }) {
  return (
    <Link href={entry.href} className={cn('nav-item', entry.on && 'is-on')} aria-current={entry.on ? 'page' : undefined}>
      <Icon name={entry.icon} />
      <span className="label">{entry.label}</span>
      {extra}
    </Link>
  );
}

export function SectionStrip({ sections }: { sections: NavSection[] }) {
  const section = sections.find((item) => item.entries.some((entry) => entry.on));
  if (!section || section.entries.length < 2) return null;
  return (
    <nav className="nav-strip" aria-label={section.label} data-nav-scope="page">
      <span className="nav-strip-title">{section.label}</span>
      {section.entries.map((entry) => (
        <Link key={entry.key} href={entry.href} className={cn('nav-strip-item', entry.on && 'is-on')} aria-current={entry.on ? 'page' : undefined}>
          {entry.label}
        </Link>
      ))}
    </nav>
  );
}

export function MainNav({
  sections,
  layout,
  brand,
  projectName,
  badges,
  railClosed,
  onNavigate,
  onToggleRail,
}: {
  sections: NavSection[];
  layout: LookLayout;
  brand: BrandView;
  projectName: string | null;
  badges: Record<string, ReactNode>;
  railClosed: boolean;
  onNavigate: () => void;
  onToggleRail: () => void;
}) {
  const t = useTranslator();
  const root = useRef<HTMLElement | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [tip, setTip] = useState<{ label: string; top: number; left: number } | null>(null);
  const close = useCallback(() => setOpen(null), []);
  useDismiss(open !== null, close, root);
  const menus = layout === 'top' || layout === 'split';

  const showTip = (target: EventTarget) => {
    const item = (target as Element).closest?.('.nav-item');
    const label = item?.querySelector<HTMLElement>('.label');
    if (!item || !label || label.offsetWidth > 1) {
      setTip(null);
      return;
    }
    const box = item.getBoundingClientRect();
    setTip({ label: label.textContent ?? '', top: box.top + box.height / 2, left: box.right + 10 });
  };

  return (
    <nav
      id="main-nav"
      ref={root}
      className="rail"
      aria-label={t('nav.main')}
      data-nav-scope="page"
      onPointerOver={(event) => showTip(event.target)}
      onPointerLeave={() => setTip(null)}
      onFocus={(event) => showTip(event.target)}
      onBlur={() => setTip(null)}
      onClick={(event) => {
        if (!(event.target as Element).closest('a')) return;
        setOpen(null);
        setTip(null);
        onNavigate();
      }}
    >
      <Link href="/projects" className="brand" title={brand.description ?? brand.name}>
        <BrandLockup brand={brand} compact />
      </Link>
      <div className="rail-body" onScroll={() => setTip(null)}>
        {projectName ? <div className="rail-section">{projectName}</div> : null}
        {sections.map((section) => {
          const plain = sections.length === 1;
          const on = section.entries.some((entry) => entry.on);
          const only = menus && !plain && section.entries.length === 1 ? section.entries[0] : null;
          return (
            <div key={section.id} className={cn('rail-group', plain && 'is-plain', only && 'is-direct', on && 'has-on', open === section.id && 'is-open')} role="group" aria-label={section.label}>
              {only ? (
                <Link href={only.href} className="rail-group-label is-menu" aria-current={only.on ? 'page' : undefined}>
                  <Icon name={only.icon} size={20} />
                  <span>{only.label}</span>
                  {badges[only.key]}
                </Link>
              ) : null}
              {menus && !plain && !only ? (
                <button
                  type="button"
                  className="rail-group-label is-menu"
                  aria-expanded={open === section.id}
                  onClick={() => setOpen((value) => (value === section.id ? null : section.id))}
                  onPointerEnter={(event) => {
                    if (open && event.pointerType === 'mouse') setOpen(section.id);
                  }}
                >
                  <Icon name={section.icon} size={20} />
                  <span>{section.label}</span>
                  <Icon name="down" size={12} className="rail-group-caret" />
                  {section.entries.map((entry) => (badges[entry.key] ? <span key={entry.key}>{badges[entry.key]}</span> : null))}
                </button>
              ) : (
                <div className="rail-group-label">
                  <span>{section.label}</span>
                </div>
              )}
              <div className="rail-items">
                {section.entries.map((entry) => (
                  <NavLink key={entry.key} entry={entry} extra={badges[entry.key]} />
                ))}
              </div>
            </div>
          );
        })}
      </div>
      <button type="button" className="nav-item rail-toggle" onClick={onToggleRail}>
        <Icon name="sidebar" />
        <span className="label">{railClosed ? t('nav.expand') : t('nav.collapse')}</span>
      </button>
      {tip ? (
        <span className="rail-tip" aria-hidden="true" style={{ top: tip.top, left: tip.left }}>
          {tip.label}
        </span>
      ) : null}
    </nav>
  );
}
