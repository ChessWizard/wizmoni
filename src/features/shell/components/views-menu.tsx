'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useCallback, useRef, useState, useTransition } from 'react';
import useSWR from 'swr';
import type { ViewLocation } from '@/core/views/model';
import { VIEW_NAME_MAX, normalizeSearch, samePage, sameView, viewHref, viewOf, viewSection } from '@/core/views/model';
import type { MessageKey } from '@/shared/i18n/translate';
import { hasKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { fetchJson } from '@/shared/lib/fetcher';
import { useDismiss } from '@/shared/lib/use-dismiss';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import { deleteViewAction, saveViewAction, updateViewAction } from '@/features/views/actions';
import type { ViewItem } from '@/services/views/manage';
import { PROJECT_SECTIONS } from '../nav';

export interface ViewsPayload {
  views: ViewItem[];
  canShare: boolean;
  canPinShared: boolean;
}

export interface ViewsProject {
  id: string;
  slug: string;
  name: string;
}

export function useProjectViews(projectId: string | null) {
  return useSWR<ViewsPayload>(projectId ? `/api/projects/${projectId}/views` : null, fetchJson, { revalidateOnFocus: true });
}

export function currentLocation(pathname: string, slug: string): ViewLocation | null {
  return viewOf(pathname, typeof window === 'undefined' ? '' : window.location.search, slug);
}

function sectionLabel(t: ReturnType<typeof useTranslator>, path: string): string {
  const segment = viewSection(path);
  for (const section of PROJECT_SECTIONS) for (const item of section.items) if (item.segment === segment) return t(item.label);
  return segment || t('nav.overview');
}

export function ViewDialog({
  project,
  editing,
  location,
  payload,
  onClose,
  onSaved,
}: {
  project: ViewsProject;
  editing: ViewItem | null;
  location: ViewLocation;
  payload: ViewsPayload | undefined;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslator();
  const [name, setName] = useState(editing?.name ?? sectionLabel(t, location.path));
  const [shared, setShared] = useState(editing?.shared ?? false);
  const [pinned, setPinned] = useState(editing?.pinned ?? false);
  const [replace, setReplace] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const canShare = payload?.canShare ?? false;
  const canPinShared = payload?.canPinShared ?? false;
  const pinBlocked = shared && !canPinShared && !(editing?.shared && editing.pinned);
  const target = editing && !replace ? { path: editing.path, search: editing.search } : location;
  const submit = () =>
    start(async () => {
      setError(null);
      const input = { name, path: target.path, search: target.search, shared, pinned: pinned && !pinBlocked };
      const result = editing ? await updateViewAction(project.id, editing.id, input) : await saveViewAction(project.id, input);
      if ('error' in result) {
        setError(result.error);
        return;
      }
      onSaved();
      onClose();
    });
  return (
    <Modal
      open
      onClose={onClose}
      title={editing ? t('views.editTitle') : t('views.saveTitle')}
      footer={
        <div className="row">
          {error ? <span className="error-text grow">{hasKey(error) ? t(error as MessageKey) : error}</span> : <span className="grow" />}
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={pending || !name.trim()} onClick={submit}>
            {pending ? <Icon name="refresh" size={16} className="spin" /> : <Icon name="bookmark" size={16} />}
            {t('common.save')}
          </button>
        </div>
      }
    >
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim()) submit();
        }}
      >
        <div className="field">
          <label htmlFor="view-name">{t('views.field.name')}</label>
          <input id="view-name" className="input" value={name} maxLength={VIEW_NAME_MAX} autoFocus onChange={(event) => setName(event.target.value)} />
        </div>
        <div className="field">
          <label>{t('views.field.target')}</label>
          <code className="view-target small">{viewHref(project.slug, target)}</code>
          <span className="hint">{t('views.field.targetHint')}</span>
        </div>
        {editing && !sameView(location, editing) ? (
          <label className="check">
            <input type="checkbox" checked={replace} onChange={(event) => setReplace(event.target.checked)} />
            {t('views.field.replace')}
          </label>
        ) : null}
        <label className={cn('check', !canShare && 'is-disabled')} title={canShare ? undefined : t('views.shareNeedsOperator')}>
          <input type="checkbox" checked={shared} disabled={!canShare} onChange={(event) => setShared(event.target.checked)} />
          {t('views.field.shared')}
        </label>
        <label className={cn('check', pinBlocked && 'is-disabled')} title={pinBlocked ? t('views.pinNeedsAdmin') : undefined}>
          <input type="checkbox" checked={pinned && !pinBlocked} disabled={pinBlocked} onChange={(event) => setPinned(event.target.checked)} />
          {shared ? t('views.field.pinnedShared') : t('views.field.pinned')}
        </label>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

function ViewRow({
  view,
  project,
  payload,
  current,
  onEdit,
  onChanged,
  onNavigate,
}: {
  view: ViewItem;
  project: ViewsProject;
  payload: ViewsPayload;
  current: boolean;
  onEdit: (view: ViewItem) => void;
  onChanged: () => void;
  onNavigate: () => void;
}) {
  const t = useTranslator();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const manage = view.mine || payload.canPinShared;
  const pinAllowed = view.mine ? !view.shared || payload.canPinShared : payload.canPinShared;
  const run = (work: () => Promise<{ ok: true; id: string } | { error: string }>) =>
    start(async () => {
      setError(null);
      const result = await work();
      if ('error' in result) setError(result.error);
      else onChanged();
    });
  return (
    <div className={cn('view-row', current && 'is-on')}>
      <Link href={viewHref(project.slug, view)} className="menu-item grow" onClick={onNavigate} title={viewHref(project.slug, view)}>
        <Icon name={view.pinned ? 'star' : 'bookmark'} size={15} />
        <span className="grow trunc">
          {view.name}
          {view.shared ? <span className="xs faint"> · {view.mine ? t('views.shared') : view.owner}</span> : null}
        </span>
      </Link>
      {manage ? (
        <span className="view-tools">
          {pinAllowed ? (
            <button
              type="button"
              className="icon-btn"
              disabled={pending}
              title={view.pinned ? t('views.unpin') : t('views.pin')}
              aria-label={view.pinned ? t('views.unpin') : t('views.pin')}
              onClick={() => run(() => updateViewAction(project.id, view.id, { name: view.name, path: view.path, search: view.search, shared: view.shared, pinned: !view.pinned }))}
            >
              <Icon name="star" size={14} className={view.pinned ? 'is-pinned' : undefined} />
            </button>
          ) : null}
          <button type="button" className="icon-btn" title={t('common.edit')} aria-label={t('common.edit')} onClick={() => onEdit(view)}>
            <Icon name="edit" size={14} />
          </button>
          <button
            type="button"
            className="icon-btn"
            disabled={pending}
            title={t('common.delete')}
            aria-label={t('common.delete')}
            onClick={() => {
              if (window.confirm(t('views.deleteConfirm', { name: view.name }))) run(() => deleteViewAction(project.id, view.id));
            }}
          >
            <Icon name="trash" size={14} />
          </button>
        </span>
      ) : null}
      {error ? <span className="xs error-text view-error">{hasKey(error) ? t(error as MessageKey) : error}</span> : null}
    </div>
  );
}

export function ViewsMenu({ project, onSave, onEdit }: { project: ViewsProject; onSave: () => void; onEdit: (view: ViewItem) => void }) {
  const t = useTranslator();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement | null>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, root);
  const { data, mutate } = useProjectViews(project.id);
  const here = open ? currentLocation(pathname, project.slug) : null;
  const views = data?.views ?? [];
  const onPage = here ? views.filter((view) => samePage(view, here)) : [];
  const pinned = views.filter((view) => view.pinned && !onPage.includes(view));
  const mine = views.filter((view) => view.mine && !view.pinned && !onPage.includes(view));
  const others = views.filter((view) => !view.mine && !view.pinned && !onPage.includes(view));
  const groups: [string, ViewItem[]][] = [
    [t('views.group.thisPage'), onPage],
    [t('views.group.pinned'), pinned],
    [t('views.group.mine'), mine],
    [t('views.group.shared'), others],
  ];
  return (
    <div className="menu" ref={root}>
      <button type="button" className="icon-btn" aria-haspopup="menu" aria-expanded={open} aria-label={t('views.title')} title={t('views.title')} onClick={() => setOpen((value) => !value)}>
        <Icon name="bookmark" />
      </button>
      {open ? (
        <div className="menu-pop views-pop" role="menu" aria-label={t('views.title')}>
          <div className="row spread" style={{ padding: '6px 10px' }}>
            <b>{t('views.title')}</b>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={!here}
              title={here ? undefined : t('views.notSavable')}
              onClick={() => {
                setOpen(false);
                onSave();
              }}
            >
              <Icon name="plus" size={14} />
              {t('views.saveThis')}
            </button>
          </div>
          {!views.length ? <div className="empty small">{t('views.none')}</div> : null}
          {data
            ? groups.map(([label, list]) =>
                list.length ? (
                  <div key={label} className="views-group">
                    <div className="menu-label xs faint">{label}</div>
                    {list.map((view) => (
                      <ViewRow
                        key={view.id}
                        view={view}
                        project={project}
                        payload={data}
                        current={Boolean(here && sameView(here, { path: view.path, search: normalizeSearch(view.search) }))}
                        onNavigate={close}
                        onChanged={() => void mutate()}
                        onEdit={(item) => {
                          setOpen(false);
                          onEdit(item);
                        }}
                      />
                    ))}
                  </div>
                ) : null,
              )
            : null}
        </div>
      ) : null}
    </div>
  );
}

export function PinnedViews({ project, onNavigate }: { project: ViewsProject; onNavigate?: () => void }) {
  const t = useTranslator();
  const pathname = usePathname();
  const params = useSearchParams();
  const { data } = useProjectViews(project.id);
  const pinned = (data?.views ?? []).filter((view) => view.pinned);
  if (!pinned.length) return null;
  const query = params.toString();
  const here = viewOf(pathname, query ? `?${query}` : '', project.slug);
  return (
    <div className="rail-group" role="group" aria-label={t('views.group.pinned')}>
      <div className="rail-group-label">{t('views.group.pinned')}</div>
      {pinned.map((view) => {
        const on = Boolean(here && sameView(here, view));
        return (
          <Link key={view.id} href={viewHref(project.slug, view)} className={cn('nav-item', on && 'is-on')} aria-current={on ? 'page' : undefined} title={view.name} onClick={onNavigate}>
            <Icon name={view.shared ? 'star' : 'bookmark'} />
            <span className="label">{view.name}</span>
          </Link>
        );
      })}
    </div>
  );
}
