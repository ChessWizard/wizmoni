'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import type { DashboardRange, Widget } from '@/core/dashboards/model';
import { DASHBOARD_RANGES, MAX_WIDGETS, duplicateWidget, moveBy, nearestHeight, nearestWidth, nextWidgetId, removeWidget, replaceWidget, resizeWidget, stepHeight, stepWidth } from '@/core/dashboards/model';
import { mergePlan } from '@/core/dashboards/plan';
import type { MessageKey } from '@/shared/i18n/translate';
import { hasKey } from '@/shared/i18n/translate';
import type { ShareAccess } from '@/core/dashboards/share';
import { useAllowed } from '@/features/access/components/access-provider';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, Modal, Segmented } from '@/shared/ui/interactive';
import { Empty, PageHead, Trail } from '@/shared/ui/primitives';
import { deleteDashboardAction, duplicateDashboardAction, saveDashboardAction } from '../actions';
import { BoardPlanner } from './board-planner';
import type { DashboardSources } from './labels';
import { sourceNames, useWidgetTitle } from './labels';
import type { WidgetProject } from './widget-content';
import { WidgetContent } from './widget-content';
import { KIND_ICON, WidgetEditor } from './widget-editor';
import { ReportModal } from './report-modal';
import type { CustomPeriod } from './board-period';
import { PeriodModal, resolvePeriod, usePeriodText, useShortPeriod } from './board-period';
import { ChartSkeleton } from '@/shared/ui/skeleton';
import { ShareModal } from './share-modal';

export interface BoardDashboard {
  id: string;
  name: string;
  description: string | null;
  range: DashboardRange;
  widgets: Widget[];
  createdBy: string | null;
  updatedAt: number;
}

interface Draft {
  name: string;
  description: string | null;
  range: DashboardRange;
  widgets: Widget[];
}

interface DragState {
  id: string;
  mode: 'move' | 'resize';
  x: number;
  y: number;
  offsetX: number;
  offsetY: number;
  width: number;
  title: string;
  startX: number;
  startY: number;
  startW: number;
  startH: number;
}

const ROW_PX = 140;
const GAP_PX = 16;

function same(a: Draft, b: Draft): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function DetailsDialog({ draft, onApply, onClose }: { draft: Draft; onApply: (patch: Pick<Draft, 'name' | 'description'>) => void; onClose: () => void }) {
  const t = useTranslator();
  const [name, setName] = useState(draft.name);
  const [description, setDescription] = useState(draft.description ?? '');
  return (
    <Modal
      open
      onClose={onClose}
      title={t('dashboards.details')}
      footer={
        <div className="row">
          <span className="grow" />
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={!name.trim()} onClick={() => onApply({ name: name.trim(), description: description.trim() || null })}>
            {t('dashboards.editor.apply')}
          </button>
        </div>
      }
    >
      <div className="stack">
        <div className="field">
          <label htmlFor="dash-name">{t('dashboards.field.name')}</label>
          <input id="dash-name" className="input" value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="dash-description">{t('dashboards.field.description')}</label>
          <textarea id="dash-description" className="textarea" rows={3} maxLength={300} value={description} onChange={(event) => setDescription(event.target.value)} />
        </div>
      </div>
    </Modal>
  );
}

export function DashboardBoard({
  project,
  dashboard,
  sources,
  canEdit,
  canCreate,
  canShare = false,
  shared = null,
  initialRange,
  initialPeriod = null,
  startEditing,
}: {
  project: WidgetProject & { name: string };
  dashboard: BoardDashboard;
  sources: DashboardSources;
  canEdit: boolean;
  canCreate: boolean;
  canShare?: boolean;
  shared?: ShareAccess | null;
  initialRange: DashboardRange;
  initialPeriod?: { startDate: string; endDate: string } | null;
  startEditing: boolean;
}) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const titleOf = useWidgetTitle();
  const names = useMemo(() => sourceNames(sources), [sources]);
  const [pending, start] = useTransition();
  const [range, setRange] = useState<DashboardRange>(initialRange);
  const [custom, setCustom] = useState<CustomPeriod | null>(null);
  const [resolving, setResolving] = useState(Boolean(initialPeriod));
  const [picking, setPicking] = useState(false);
  const periodText = usePeriodText();
  const shortPeriod = useShortPeriod();
  const period = custom ?? range;
  const askedStart = initialPeriod?.startDate ?? null;
  const askedEnd = initialPeriod?.endDate ?? null;
  const [sharing, setSharing] = useState(false);
  const [reporting, setReporting] = useState(false);
  const initial: Draft = { name: dashboard.name, description: dashboard.description, range: dashboard.range, widgets: dashboard.widgets };
  const [saved, setSaved] = useState<Draft>(initial);
  const [draft, setDraft] = useState<Draft>(initial);
  const [editing, setEditing] = useState(startEditing && canEdit);
  const [editor, setEditor] = useState<{ widget: Widget | null } | null>(null);
  const [planner, setPlanner] = useState(false);
  const [planned, setPlanned] = useState<string | null>(null);
  const [details, setDetails] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [announce, setAnnounce] = useState('');
  const gridRef = useRef<HTMLDivElement>(null);
  const origin = useRef<Widget[] | null>(null);
  const lastTarget = useRef<string | null>(null);

  const shown = editing ? draft : saved;
  const dirty = editing && !same(draft, saved);

  useEffect(() => {
    if (!askedStart || !askedEnd) return;
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const asked = resolvePeriod(askedStart, askedEnd, zone, Date.now());
    queueMicrotask(() => {
      if (!('error' in asked)) setCustom(asked);
      setResolving(false);
    });
  }, [askedStart, askedEnd]);

  useEffect(() => {
    if (resolving) return;
    const url = new URL(window.location.href);
    if (custom || range === saved.range) url.searchParams.delete('range');
    else url.searchParams.set('range', range);
    if (custom) {
      url.searchParams.set('startDate', custom.startDate);
      url.searchParams.set('endDate', custom.endDate);
    } else {
      url.searchParams.delete('startDate');
      url.searchParams.delete('endDate');
    }
    url.searchParams.delete('edit');
    window.history.replaceState(window.history.state, '', url);
  }, [range, saved.range, custom, resolving]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const cancelDrag = useCallback(() => {
    if (origin.current) {
      const restored = origin.current;
      setDraft((current) => ({ ...current, widgets: restored }));
    }
    origin.current = null;
    lastTarget.current = null;
    setDrag(null);
  }, []);

  useEffect(() => {
    if (!drag) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') cancelDrag();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drag, cancelDrag]);

  const setWidgets = (change: (widgets: Widget[]) => Widget[]) => setDraft((current) => ({ ...current, widgets: change(current.widgets) }));

  const beginEdit = () => {
    setDraft({ ...saved, range });
    setEditing(true);
    setError(null);
  };

  const cancelEdit = () => {
    if (dirty && !window.confirm(t('dashboards.discardConfirm'))) return;
    setDraft(saved);
    setEditing(false);
    setError(null);
    setPlanned(null);
  };

  const save = () =>
    start(async () => {
      setError(null);
      const result = await saveDashboardAction(project.id, dashboard.id, draft);
      if ('error' in result) {
        setError(result.error);
        return;
      }
      setSaved(draft);
      setRange(draft.range);
      setEditing(false);
      setPlanned(null);
      router.refresh();
    });

  const startMove = (event: ReactPointerEvent<HTMLElement>, widget: Widget) => {
    if (!editing || event.button !== 0) return;
    const frame = event.currentTarget.closest<HTMLElement>('[data-widget-id]');
    if (!frame) return;
    const box = frame.getBoundingClientRect();
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
    origin.current = draft.widgets;
    lastTarget.current = null;
    setDrag({
      id: widget.id,
      mode: 'move',
      x: event.clientX,
      y: event.clientY,
      offsetX: Math.min(event.clientX - box.left, 320),
      offsetY: Math.min(event.clientY - box.top, 40),
      width: Math.min(box.width, 360),
      title: titleOf(widget, sources),
      startX: event.clientX,
      startY: event.clientY,
      startW: widget.w,
      startH: widget.h,
    });
  };

  const startResize = (event: ReactPointerEvent<HTMLElement>, widget: Widget) => {
    if (!editing || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
    event.stopPropagation();
    origin.current = draft.widgets;
    setDrag({ id: widget.id, mode: 'resize', x: event.clientX, y: event.clientY, offsetX: 0, offsetY: 0, width: 0, title: '', startX: event.clientX, startY: event.clientY, startW: widget.w, startH: widget.h });
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    if (!drag) return;
    if (drag.mode === 'resize') {
      const grid = gridRef.current;
      if (!grid) return;
      const column = (grid.getBoundingClientRect().width + GAP_PX) / 12;
      const w = nearestWidth(drag.startW + (event.clientX - drag.startX) / column);
      const h = nearestHeight(drag.startH + (event.clientY - drag.startY) / (ROW_PX + GAP_PX));
      setWidgets((widgets) => resizeWidget(widgets, drag.id, w, h));
      return;
    }
    setDrag((current) => (current ? { ...current, x: event.clientX, y: event.clientY } : current));
    if (event.clientY < 72) window.scrollBy(0, -14);
    else if (event.clientY > window.innerHeight - 72) window.scrollBy(0, 14);
    const target = document
      .elementsFromPoint(event.clientX, event.clientY)
      .map((element) => element.closest<HTMLElement>('[data-widget-id]'))
      .find((element): element is HTMLElement => Boolean(element) && element?.dataset.widgetId !== drag.id);
    if (!target?.dataset.widgetId) return;
    const box = target.getBoundingClientRect();
    const before = event.clientX < box.left + box.width / 2;
    const marker = `${target.dataset.widgetId}:${before}`;
    if (marker === lastTarget.current) return;
    lastTarget.current = marker;
    const targetId = target.dataset.widgetId;
    setWidgets((widgets) => {
      const moving = widgets.find((widget) => widget.id === drag.id);
      if (!moving) return widgets;
      const rest = widgets.filter((widget) => widget.id !== drag.id);
      const index = rest.findIndex((widget) => widget.id === targetId);
      if (index < 0) return widgets;
      const at = before ? index : index + 1;
      const next = [...rest.slice(0, at), moving, ...rest.slice(at)];
      return next.every((widget, position) => widget.id === widgets[position].id) ? widgets : next;
    });
  };

  const onPointerUp = () => {
    if (!drag) return;
    const moved = draft.widgets.findIndex((widget) => widget.id === drag.id);
    if (drag.mode === 'move' && moved >= 0) setAnnounce(t('dashboards.a11y.moved', { position: moved + 1, total: draft.widgets.length }));
    origin.current = null;
    lastTarget.current = null;
    setDrag(null);
  };

  const keyMove = (event: ReactKeyboardEvent<HTMLElement>, widget: Widget, resize = false) => {
    const delta = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : 0;
    if (!delta) return;
    event.preventDefault();
    if (resize || event.shiftKey) {
      const vertical = event.key === 'ArrowUp' || event.key === 'ArrowDown';
      setWidgets((widgets) => widgets.map((item) => (item.id === widget.id ? (vertical ? { ...item, h: stepHeight(item.h, delta) } : { ...item, w: stepWidth(item.w, delta) }) : item)));
      return;
    }
    setWidgets((widgets) => {
      const next = moveBy(widgets, widget.id, delta);
      const position = next.findIndex((item) => item.id === widget.id);
      setAnnounce(t('dashboards.a11y.moved', { position: position + 1, total: next.length }));
      return next;
    });
    requestAnimationFrame(() => gridRef.current?.querySelector<HTMLElement>(`[data-widget-id="${widget.id}"] .widget-grip`)?.focus());
  };

  const widgets = shown.widgets;

  return (
    <div className="page">
      <PageHead
        eyebrow={<Trail steps={[{ label: t('nav.dashboards'), href: `/p/${project.slug}/dashboards` }]} />}
        title={shown.name}
        lede={shown.description ?? (dashboard.createdBy ? t('dashboards.byline', { name: dashboard.createdBy, ago: format.ago(dashboard.updatedAt) }) : undefined)}
        actions={
          <>
            <Segmented<DashboardRange | 'custom'>
              value={custom ? 'custom' : range}
              options={[
                ...DASHBOARD_RANGES.map((value) => ({ value, label: value })),
                {
                  value: 'custom' as const,
                  label: (
                    <span className="row" style={{ gap: 4 }} title={custom ? t('dashboards.report.period.summary', periodText(custom)) : undefined}>
                      <Icon name="calendar" size={12} />
                      {custom ? shortPeriod(custom) : t('dashboards.period.custom')}
                    </span>
                  ),
                },
              ]}
              onChange={(value) => {
                if (value === 'custom') {
                  setPicking(true);
                  return;
                }
                setCustom(null);
                setRange(value);
                if (editing) setDraft((current) => ({ ...current, range: value }));
              }}
            />
            {editing ? (
              <>
                <button type="button" className="btn" onClick={() => setDetails(true)}>
                  <Icon name="settings" size={16} />
                  {t('dashboards.details')}
                </button>
                {allowed('dashboards.edit.claude') ? (
                  <button type="button" className="btn" onClick={() => setPlanner(true)}>
                    <Icon name="assistant" size={16} />
                    {t('dashboards.plan.open')}
                  </button>
                ) : null}
                <button type="button" className="btn" disabled={draft.widgets.length >= MAX_WIDGETS} onClick={() => setEditor({ widget: null })}>
                  <Icon name="plus" size={16} />
                  {t('dashboards.addWidget')}
                </button>
                <button type="button" className="btn" onClick={cancelEdit} disabled={pending}>
                  {t('common.cancel')}
                </button>
                <button type="button" className="btn btn-primary" onClick={save} disabled={pending || !dirty}>
                  {pending ? <Icon name="refresh" size={16} className="spin" /> : <Icon name="check" size={16} />}
                  {t('common.save')}
                </button>
              </>
            ) : (
              <>
                <button type="button" className="btn" onClick={() => setReporting(true)}>
                  <Icon name="download" size={16} />
                  {t('dashboards.report.button')}
                </button>
                {canShare ? (
                  <button type="button" className={cn('btn', shared && shared !== 'off' && 'is-shared')} onClick={() => setSharing(true)} title={shared && shared !== 'off' ? t(`dashboards.share.badge.${shared}`) : undefined}>
                    <Icon name={shared === 'public' ? 'globe' : shared === 'network' ? 'shield' : shared === 'organization' ? 'users' : 'link'} size={16} />
                    {t('dashboards.share.button')}
                  </button>
                ) : null}
                {canCreate ? (
                  <button
                    type="button"
                    className="btn"
                    disabled={pending}
                    onClick={() =>
                      start(async () => {
                        const result = await duplicateDashboardAction(project.id, dashboard.id);
                        if ('error' in result) setError(result.error);
                        else router.push(`/p/${project.slug}/dashboards/${result.id}`);
                      })
                    }
                  >
                    <Icon name="copy" size={16} />
                    {t('dashboards.duplicate')}
                  </button>
                ) : null}
                {canEdit ? (
                  <button type="button" className="btn btn-primary" onClick={beginEdit}>
                    <Icon name="edit" size={16} />
                    {t('common.edit')}
                  </button>
                ) : null}
              </>
            )}
          </>
        }
      />

      {reporting ? <ReportModal projectId={project.id} projectSlug={project.slug} dashboardId={dashboard.id} range={range} onClose={() => setReporting(false)} /> : null}
      {sharing ? (
        <ShareModal
          projectId={project.id}
          dashboardId={dashboard.id}
          hasQueries={saved.widgets.some((widget) => widget.kind === 'query')}
          onClose={() => {
            setSharing(false);
            router.refresh();
          }}
        />
      ) : null}
      {error ? <div className="notice crit">{hasKey(error) ? t(error as MessageKey) : error}</div> : null}
      {editing ? (
        <div className="notice">
          <Icon name="grip" size={14} /> {t('dashboards.editHint')}
        </div>
      ) : null}
      {editing && planned ? (
        <div className="notice ok plan-applied">
          <Icon name="assistant" size={14} />
          <span>{t('dashboards.plan.applied', { summary: planned })}</span>
        </div>
      ) : null}
      <div className="sr-only" aria-live="polite">
        {announce}
      </div>

      {widgets.length ? (
        <div ref={gridRef} className={cn('dash-grid', editing && 'is-editing', drag && 'is-dragging')}>
          {widgets.map((widget, index) => (
            <section
              key={widget.id}
              data-widget-id={widget.id}
              className={cn('panel dash-widget', `kind-${widget.kind}`, drag?.id === widget.id && 'is-held')}
              style={{ gridColumn: `span ${widget.w}`, gridRow: `span ${widget.h}` }}
              aria-label={titleOf(widget, sources)}
            >
              <header className="dash-widget-head">
                {editing ? (
                  <button
                    type="button"
                    className="widget-grip"
                    aria-label={t('dashboards.a11y.grip', { title: titleOf(widget, sources) })}
                    title={t('dashboards.a11y.gripHint')}
                    onPointerDown={(event) => startMove(event, widget)}
                    onPointerMove={onPointerMove}
                    onPointerUp={onPointerUp}
                    onPointerCancel={cancelDrag}
                    onKeyDown={(event) => keyMove(event, widget)}
                  >
                    <Icon name="grip" size={15} />
                  </button>
                ) : (
                  <span className="widget-kind">
                    <Icon name={KIND_ICON[widget.kind]} size={14} />
                  </span>
                )}
                <h3 className="trunc grow">{titleOf(widget, sources)}</h3>
                {editing ? (
                  <div className="widget-tools">
                    <button type="button" className="icon-btn" title={t('dashboards.moveEarlier')} aria-label={t('dashboards.moveEarlier')} disabled={index === 0} onClick={() => setWidgets((items) => moveBy(items, widget.id, -1))}>
                      <Icon name="chevron" size={14} style={{ transform: 'rotate(180deg)' }} />
                    </button>
                    <button type="button" className="icon-btn" title={t('dashboards.moveLater')} aria-label={t('dashboards.moveLater')} disabled={index === widgets.length - 1} onClick={() => setWidgets((items) => moveBy(items, widget.id, 1))}>
                      <Icon name="chevron" size={14} />
                    </button>
                    <button type="button" className="icon-btn" title={t('common.edit')} aria-label={t('common.edit')} onClick={() => setEditor({ widget })}>
                      <Icon name="edit" size={14} />
                    </button>
                    <button type="button" className="icon-btn" title={t('dashboards.duplicateWidget')} aria-label={t('dashboards.duplicateWidget')} disabled={widgets.length >= MAX_WIDGETS} onClick={() => setWidgets((items) => duplicateWidget(items, widget.id))}>
                      <Icon name="copy" size={14} />
                    </button>
                    <button type="button" className="icon-btn" title={t('common.remove')} aria-label={t('common.remove')} onClick={() => setWidgets((items) => removeWidget(items, widget.id))}>
                      <Icon name="trash" size={14} />
                    </button>
                  </div>
                ) : null}
              </header>
              <div className="dash-widget-body">
                {resolving ? <ChartSkeleton fit /> : <WidgetContent widget={widget} project={project} range={period} names={names} />}
              </div>
              {editing ? (
                <button
                  type="button"
                  className="widget-resize"
                  aria-label={t('dashboards.a11y.resize')}
                  title={t('dashboards.a11y.resizeHint')}
                  onPointerDown={(event) => startResize(event, widget)}
                  onPointerMove={onPointerMove}
                  onPointerUp={onPointerUp}
                  onPointerCancel={cancelDrag}
                  onKeyDown={(event) => keyMove(event, widget, true)}
                />
              ) : null}
            </section>
          ))}
        </div>
      ) : (
        <Empty
          title={t('dashboards.emptyBoard')}
          body={canEdit ? t('dashboards.emptyBoardBody') : undefined}
          action={
            canEdit ? (
              <div className="row wrap" style={{ justifyContent: 'center' }}>
                {allowed('dashboards.edit.claude') ? (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      if (!editing) beginEdit();
                      setPlanner(true);
                    }}
                  >
                    <Icon name="assistant" size={16} />
                    {t('dashboards.plan.open')}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    if (!editing) beginEdit();
                    setEditor({ widget: null });
                  }}
                >
                  <Icon name="plus" size={16} />
                  {t('dashboards.addWidget')}
                </button>
              </div>
            ) : undefined
          }
        />
      )}

      {drag?.mode === 'move' ? (
        <div className="dash-drag-preview" style={{ left: drag.x - drag.offsetX, top: drag.y - drag.offsetY, width: drag.width }} aria-hidden="true">
          <Icon name="grip" size={14} />
          <span className="trunc">{drag.title}</span>
        </div>
      ) : null}

      {editing && canEdit ? (
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <span className="xs faint">{t('dashboards.widgetCount', { count: draft.widgets.length, max: MAX_WIDGETS })}</span>
          <ConfirmButton
            label={t('dashboards.delete')}
            icon="trash"
            variant="danger"
            title={t('dashboards.deleteTitle', { name: saved.name })}
            body={t('dashboards.deleteBody')}
            confirmLabel={t('common.delete')}
            onConfirm={async () => {
              const result = await deleteDashboardAction(project.id, dashboard.id);
              if ('error' in result) {
                setError(result.error);
                return;
              }
              setEditing(false);
              router.push(`/p/${project.slug}/dashboards`);
            }}
          />
        </div>
      ) : null}

      {picking ? (
        <PeriodModal
          current={custom}
          fallback={range}
          onClose={() => setPicking(false)}
          onApply={(next) => {
            setCustom(next);
            setPicking(false);
          }}
        />
      ) : null}
      {editor ? (
        <WidgetEditor
          project={project}
          range={period}
          initial={editor.widget}
          nextId={nextWidgetId(draft.widgets)}
          sources={sources}
          onClose={() => setEditor(null)}
          onApply={(widget) => {
            setWidgets((items) => replaceWidget(items, widget));
            setEditor(null);
          }}
        />
      ) : null}
      {planner ? (
        <BoardPlanner
          project={project}
          range={period}
          sources={sources}
          current={draft.widgets}
          onClose={() => setPlanner(false)}
          onApply={(plan, mode) => {
            setWidgets((items) => mergePlan(items, plan.widgets, mode));
            setPlanned(plan.summary || plan.name);
            setPlanner(false);
          }}
        />
      ) : null}
      {details ? (
        <DetailsDialog
          draft={draft}
          onClose={() => setDetails(false)}
          onApply={(patch) => {
            setDraft((current) => ({ ...current, ...patch }));
            setDetails(false);
          }}
        />
      ) : null}
    </div>
  );
}
