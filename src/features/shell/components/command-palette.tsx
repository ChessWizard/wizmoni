'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { SHIPPED_SDK } from '@/core/sdk/bundled';
import { sectionHref } from '@/core/sdk/links';
import type { SearchHit, SearchKind } from '@/core/search/rank';
import { matchScore } from '@/core/search/rank';
import { sectionIcon } from '@/features/sdk/components/part-icon';
import { LOCALES } from '@/shared/i18n/config';
import type { Locale } from '@/shared/i18n/config';
import type { MessageKey } from '@/shared/i18n/translate';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { withBasePath } from '@/shared/lib/base-path';
import { cn } from '@/shared/lib/cn';
import type { ThemeChoice } from '@/shared/lib/preferences';
import { applyTheme, setPreferenceCookie } from '@/shared/lib/preferences';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { holdFocus } from '@/shared/ui/interactive';
import { setRail } from '../actions';
import { PROJECT_SECTIONS, opensItem } from '../nav';

export interface PaletteProject {
  id: string;
  slug: string;
  name: string;
  environment?: string;
  segments?: string[];
}

type ItemKind = SearchKind | 'page' | 'action';

interface PaletteItem {
  key: string;
  kind: ItemKind;
  icon: IconName;
  title: string;
  detail: string | null;
  href: string | null;
  run: (() => void) | null;
  severity: 'CRIT' | 'WARN' | 'INFO' | null;
  score: number;
}

interface Recent {
  kind: ItemKind;
  title: string;
  detail: string | null;
  href: string;
}

const RECENT_KEY = 'wizmoni.palette.recent';
const RECENT_MAX = 8;

const KIND_ICON: Record<ItemKind, IconName> = {
  page: 'compass',
  action: 'zap',
  project: 'layers',
  resource: 'resources',
  dashboard: 'grid',
  view: 'bookmark',
  incident: 'incident',
  finding: 'insights',
  slo: 'target',
  check: 'pulse',
  runbook: 'book',
  flow: 'flows',
};

function readRecent(): Recent[] {
  try {
    const raw = JSON.parse(window.localStorage.getItem(RECENT_KEY) ?? '[]') as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.filter((item): item is Recent => typeof item === 'object' && item !== null && typeof (item as Recent).href === 'string' && typeof (item as Recent).title === 'string').slice(0, RECENT_MAX);
  } catch {
    return [];
  }
}

function remember(item: PaletteItem): void {
  if (!item.href) return;
  try {
    const next = [{ kind: item.kind, title: item.title, detail: item.detail, href: item.href }, ...readRecent().filter((entry) => entry.href !== item.href)].slice(0, RECENT_MAX);
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    return;
  }
}

export function usePaletteShortcut(onOpen: () => void): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        onOpen();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onOpen]);
}

export function CommandPalette({
  projects,
  project,
  consoleAreas,
  railClosed,
  onClose,
  onSaveView,
}: {
  projects: PaletteProject[];
  project: PaletteProject | null;
  consoleAreas?: readonly string[];
  railClosed: boolean;
  onClose: () => void;
  onSaveView: (() => void) | null;
}) {
  const t = useTranslator();
  const locale = useLocale();
  const router = useRouter();
  const [, start] = useTransition();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [hits, setHits] = useState<{ query: string; items: SearchHit[] }>({ query: '', items: [] });
  const [failed, setFailed] = useState(false);
  const [recent] = useState<Recent[]>(() => (typeof window === 'undefined' ? [] : readRecent()));
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const trimmed = query.trim();

  useEffect(() => {
    input.current?.focus();
  }, []);

  useEffect(() => {
    if (!trimmed) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ q: trimmed });
      if (project) params.set('project', project.id);
      fetch(withBasePath(`/api/search?${params.toString()}`), { signal: controller.signal, cache: 'no-store' })
        .then((response) => (response.ok ? (response.json() as Promise<{ hits: SearchHit[] }>) : Promise.reject(new Error(String(response.status)))))
        .then((body) => {
          setFailed(false);
          setHits({ query: trimmed, items: body.hits });
        })
        .catch((error: unknown) => {
          if ((error as { name?: string }).name !== 'AbortError') setFailed(true);
        });
    }, 140);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [trimmed, project]);

  const commands = useMemo<PaletteItem[]>(() => {
    const out: PaletteItem[] = [];
    const page = (key: string, icon: IconName, title: string, detail: string | null, href: string): PaletteItem => ({ key, kind: 'page', icon, title, detail, href, run: null, severity: null, score: 0 });
    const action = (key: string, icon: IconName, title: string, run: () => void): PaletteItem => ({ key, kind: 'action', icon, title, detail: null, href: null, run, severity: null, score: 0 });
    if (project) {
      for (const section of PROJECT_SECTIONS) for (const item of section.items) if (opensItem(item, project)) out.push(page(`page:${item.segment}`, item.icon, t(item.label), project.name, `/p/${project.slug}${item.segment ? `/${item.segment}` : ''}`));
      out.push(page('page:incidents-oncall', 'calendar', t('palette.page.schedules'), project.name, `/p/${project.slug}/incidents?tab=oncall`));
      out.push(page('page:status', 'globe', t('palette.page.statusPage'), project.name, `/p/${project.slug}/settings?tab=status`));
      out.push({ ...page('action:new-dashboard', 'plus', t('palette.action.newDashboard'), project.name, `/p/${project.slug}/dashboards?new=1`), kind: 'action' });
      if (onSaveView) out.push(action('action:save-view', 'bookmark', t('palette.action.saveView'), onSaveView));
    }
    out.push(page('page:projects', 'layers', t('nav.projects'), null, '/projects'));
    if (consoleAreas?.includes('sdk')) {
      out.push(page('page:sdk', 'sdk', t('nav.sdk'), null, '/sdk'));
      for (const section of SHIPPED_SDK.sections) out.push(page(`page:sdk-${section.id}`, sectionIcon(section), (locale === 'tr' ? section.name.tr : null) ?? section.name.en, t('nav.sdk'), sectionHref(section.id)));
      out.push(page('page:sdk-versions', 'layers', t('sdk.versions.title'), t('nav.sdk'), '/sdk/versions'));
    }
    if (consoleAreas?.includes('products')) out.push(page('page:products', 'package', t('nav.products'), null, '/products'));
    out.push(page('page:settings', 'settings', t('nav.settings'), null, '/settings'));
    out.push(page('page:account', 'users', t('nav.myAccount'), null, '/settings?tab=account'));
    out.push(page('page:oncall', 'phoneScreen', t('palette.page.oncall'), null, '/oncall'));
    for (const choice of ['light', 'dark', 'system'] as ThemeChoice[]) out.push(action(`action:theme-${choice}`, choice === 'light' ? 'sun' : choice === 'dark' ? 'moon' : 'settings', t('palette.action.theme', { theme: t(`settings.theme.${choice}` as MessageKey) }), () => applyTheme(choice)));
    for (const other of LOCALES.filter((item: Locale) => item !== locale)) {
      out.push(
        action(`action:locale-${other}`, 'globe', t('palette.action.language', { language: other === 'tr' ? 'Türkçe' : 'English' }), () => {
          setPreferenceCookie('wizmoni_locale', other);
          start(() => router.refresh());
        }),
      );
    }
    out.push(action('action:rail', 'sidebar', railClosed ? t('nav.expand') : t('nav.collapse'), () => start(() => setRail(railClosed ? 'open' : 'closed'))));
    for (const item of projects) if (item.id !== project?.id) out.push({ ...page(`project:${item.id}`, 'layers', item.name, t('palette.switchProject'), `/p/${item.slug}`), kind: 'project' });
    return out;
  }, [project, projects, consoleAreas, railClosed, onSaveView, locale, router, t]);

  const items = useMemo<PaletteItem[]>(() => {
    if (!trimmed) {
      const recents: PaletteItem[] = recent.map((entry, index) => ({ key: `recent:${index}`, kind: entry.kind, icon: KIND_ICON[entry.kind] ?? 'clock', title: entry.title, detail: entry.detail, href: entry.href, run: null, severity: null, score: 0 }));
      const base = project ? commands.filter((item) => item.key.startsWith('page:') || item.key.startsWith('action:')) : commands;
      return [...recents, ...base.slice(0, 40)];
    }
    const local = commands.map((item) => ({ ...item, score: matchScore(trimmed, item.title, item.detail) })).filter((item) => item.score > 0);
    const remote: PaletteItem[] = (hits.query === trimmed ? hits.items : []).map((hit) => ({
      key: `${hit.kind}:${hit.id}`,
      kind: hit.kind,
      icon: KIND_ICON[hit.kind],
      title: hit.title,
      detail: [hit.kind === 'resource' && hit.detail ? t(`kind.${hit.detail}` as MessageKey) : hit.kind === 'view' && hit.detail === 'shared' ? t('views.shared') : hit.kind === 'project' ? null : hit.detail, hit.projectId !== project?.id || hit.kind === 'project' ? hit.projectName : null]
        .filter(Boolean)
        .join(' · '),
      href: hit.href,
      run: null,
      severity: hit.severity,
      score: hit.score,
    }));
    const seen = new Set<string>();
    return [...local, ...remote]
      .sort((a, b) => b.score - a.score)
      .filter((item) => {
        const key = item.href ?? item.key;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 50);
  }, [trimmed, commands, hits, recent, project, t]);

  const current = Math.min(active, Math.max(0, items.length - 1));

  const choose = useCallback(
    (item: PaletteItem | undefined) => {
      if (!item) return;
      onClose();
      if (item.run) {
        item.run();
        return;
      }
      if (item.href) {
        remember(item);
        router.push(item.href);
      }
    },
    [onClose, router],
  );

  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-index="${current}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [current]);

  const searching = Boolean(trimmed) && hits.query !== trimmed && !failed;
  const groupOf = (item: PaletteItem): string =>
    trimmed ? '' : item.key.startsWith('recent:') ? t('palette.group.recent') : item.kind === 'project' ? t('palette.group.projects') : item.kind === 'action' ? t('palette.group.actions') : t('palette.group.pages');
  const rows = items.map((item, index) => ({ item, index, header: groupOf(item) && (index === 0 || groupOf(items[index - 1]) !== groupOf(item)) ? groupOf(item) : null }));

  return (
    <div className="palette-backdrop" onMouseDown={holdFocus}>
      <div className="palette" role="dialog" aria-modal="true" aria-label={t('palette.title')}>
        <div className="palette-search">
          <Icon name="search" size={18} />
          <input
            ref={input}
            className="palette-input"
            value={query}
            placeholder={project ? t('palette.placeholderProject', { project: project.name }) : t('palette.placeholder')}
            aria-label={t('palette.title')}
            aria-controls="palette-list"
            aria-activedescendant={items[current] ? `palette-item-${current}` : undefined}
            role="combobox"
            aria-expanded="true"
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown' || (event.ctrlKey && event.key === 'n')) {
                event.preventDefault();
                setActive((value) => Math.min(items.length - 1, value + 1));
              } else if (event.key === 'ArrowUp' || (event.ctrlKey && event.key === 'p')) {
                event.preventDefault();
                setActive((value) => Math.max(0, value - 1));
              } else if (event.key === 'Enter') {
                event.preventDefault();
                choose(items[current]);
              } else if (event.key === 'Escape') {
                event.preventDefault();
                onClose();
              }
            }}
          />
          {searching ? <Icon name="refresh" size={14} className="spin faint" /> : <kbd className="kbd">Esc</kbd>}
          <button type="button" className="icon-btn" aria-label={t('common.close')} onClick={onClose}>
            <Icon name="x" size={16} />
          </button>
        </div>
        <div className="palette-list" id="palette-list" role="listbox" ref={list}>
          {items.length ? (
            rows.map(({ item, index, header }) => {
              return (
                <div key={item.key}>
                  {header ? <div className="palette-group">{header}</div> : null}
                  <button
                    type="button"
                    id={`palette-item-${index}`}
                    data-index={index}
                    role="option"
                    aria-selected={index === current}
                    className={cn('palette-item', index === current && 'is-on')}
                    onMouseMove={() => setActive(index)}
                    onClick={() => choose(item)}
                  >
                    {item.severity ? <span className={`sev-bar ${item.severity}`} /> : null}
                    <Icon name={item.icon} size={16} />
                    <span className="grow trunc">
                      <span>{item.title}</span>
                      {item.detail ? <span className="xs faint"> · {item.detail}</span> : null}
                    </span>
                    {trimmed ? <span className="palette-kind xs">{t(`palette.kind.${item.kind}` as MessageKey)}</span> : null}
                  </button>
                </div>
              );
            })
          ) : (
            <div className="empty small">{searching ? t('common.loading') : failed ? t('palette.failed') : t('palette.none')}</div>
          )}
        </div>
        <div className="palette-foot xs faint">
          <span>
            <kbd className="kbd">↑</kbd> <kbd className="kbd">↓</kbd> {t('palette.hint.move')}
          </span>
          <span>
            <kbd className="kbd">↵</kbd> {t('palette.hint.open')}
          </span>
          <span className="grow" />
          <span>{t('palette.hint.scope')}</span>
        </div>
      </div>
    </div>
  );
}
