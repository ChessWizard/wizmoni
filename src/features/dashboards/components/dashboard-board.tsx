'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState, useTransition } from 'react';
import { arrange, settle, without } from '@/core/dashboards/layout';
import type { DashboardRange, PlacedWidget, Widget, WidgetKind } from '@/core/dashboards/model';
import { DASHBOARD_RANGES, MAX_WIDGETS, duplicateWidget, needsAccess, nextWidgetId, replaceWidget } from '@/core/dashboards/model';
import type { PlannedBoard } from '@/core/dashboards/plan-changes';
import { applyChanges } from '@/core/dashboards/plan-changes';
import type { MessageKey } from '@/shared/i18n/translate';
import { hasKey } from '@/shared/i18n/translate';
import type { ShareAccess } from '@/core/dashboards/share';
import { useAllowed } from '@/features/access/components/access-provider';
import { useTranslator } from '@/shared/i18n/provider';
import { showAddress } from '@/shared/lib/address-bar';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, Modal, Segmented } from '@/shared/ui/interactive';
import { Empty, PageHead, Trail } from '@/shared/ui/primitives';
import { deleteDashboardAction, duplicateDashboardAction, saveDashboardAction } from '../actions';
import { BoardGrid } from './board-grid';
import { BoardPlanner } from './board-planner';
import type { DashboardSources } from './labels';
import { sourceNames, useWidgetTitle } from './labels';
import type { WidgetProject } from './widget-parts';
import { WidgetContent } from './widget-content';
import { WidgetEditor } from './widget-editor';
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
  widgets: PlacedWidget[];
}

const UNDO_STEPS = 100;
const FRESH_MS = 2_400;
const NOTHING_FRESH: readonly string[] = [];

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
  kinds,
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
  kinds: readonly WidgetKind[];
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
  const [saved, setSaved] = useState<Draft>(() => ({ name: dashboard.name, description: dashboard.description, range: dashboard.range, widgets: arrange(dashboard.widgets) }));
  const [draft, setDraft] = useState<Draft>(() => ({ ...saved, widgets: settle(saved.widgets) }));
  const [base, setBase] = useState<Draft>(draft);
  const [past, setPast] = useState<Draft[]>([]);
  const [future, setFuture] = useState<Draft[]>([]);
  const [editing, setEditing] = useState(startEditing && canEdit);
  const [editor, setEditor] = useState<{ widget: Widget | null } | null>(null);
  const [planner, setPlanner] = useState(false);
  const [planned, setPlanned] = useState<string | null>(null);
  const [details, setDetails] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fresh, setFresh] = useState<readonly string[]>(NOTHING_FRESH);

  const shown = editing ? draft : saved;
  const dirty = editing && !same(draft, base);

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
    showAddress(url);
  }, [range, saved.range, custom, resolving]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  useEffect(() => {
    if (!fresh.length) return;
    const timer = setTimeout(() => setFresh(NOTHING_FRESH), FRESH_MS);
    return () => clearTimeout(timer);
  }, [fresh]);

  const change = (next: Draft) => {
    if (same(next, draft)) return;
    setPast([...past.slice(1 - UNDO_STEPS), draft]);
    setFuture([]);
    setDraft(next);
  };

  const setWidgets = (widgets: PlacedWidget[], touched: readonly string[] = NOTHING_FRESH) => {
    change({ ...draft, widgets });
    setFresh(touched);
  };

  const showRange = (value: DashboardRange) => {
    setCustom(null);
    setRange(value);
  };

  const pickRange = (value: DashboardRange) => {
    showRange(value);
    if (!editing) return;
    const keep = (step: Draft) => ({ ...step, range: value });
    setDraft(keep);
    setPast(past.map(keep));
    setFuture(future.map(keep));
  };

  const travel = (from: Draft[], to: Draft[], setFrom: (drafts: Draft[]) => void, setTo: (drafts: Draft[]) => void) => {
    const next = from[from.length - 1];
    if (!next) return;
    setFrom(from.slice(0, -1));
    setTo([...to, draft]);
    setDraft(next);
    if (next.range !== draft.range) showRange(next.range);
  };
  const undo = () => travel(past, future, setPast, setFuture);
  const redo = () => travel(future, past, setFuture, setPast);

  useEffect(() => {
    if (!editing) return;
    const onKey = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if (!(event.metaKey || event.ctrlKey) || event.altKey || (key !== 'z' && key !== 'y')) return;
      if ((event.target as HTMLElement | null)?.closest('input, textarea, select, [contenteditable="true"]') || document.querySelector('[role="dialog"]')) return;
      event.preventDefault();
      if (key === 'y' || event.shiftKey) redo();
      else undo();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const beginEdit = (): Draft => {
    const start = { ...saved, range, widgets: settle(saved.widgets) };
    setBase({ ...start, range: saved.range });
    setDraft(start);
    setPast([]);
    setFuture([]);
    setEditing(true);
    setError(null);
    return start;
  };

  const applyPlan = (plan: PlannedBoard) => {
    const from = editing ? draft : beginEdit();
    const { widgets, touched } = applyChanges(from.widgets, plan.changes);
    setPast([...(editing ? past.slice(1 - UNDO_STEPS) : []), from]);
    setFuture([]);
    setDraft({ name: plan.name ?? from.name, description: plan.description ?? from.description, range: plan.range ?? from.range, widgets });
    if (plan.range) showRange(plan.range);
    setFresh(touched);
    setPlanned(plan.summary);
    setPlanner(false);
  };

  const cancelEdit = () => {
    if (dirty && !window.confirm(t('dashboards.discardConfirm'))) return;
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

  const titleFor = useCallback((widget: Widget) => titleOf(widget, sources), [titleOf, sources]);
  const content = useCallback((widget: PlacedWidget) => (resolving ? <ChartSkeleton fit /> : <WidgetContent widget={widget} project={project} range={period} names={names} />), [resolving, project, period, names]);
  const widgets = shown.widgets;
  const claudeButton = allowed('dashboards.edit.claude') ? (
    <button type="button" className="btn" disabled={pending} onClick={() => setPlanner(true)}>
      <Icon name="assistant" size={16} />
      {t(widgets.length ? 'dashboards.plan.change' : 'dashboards.plan.open')}
    </button>
  ) : null;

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
                pickRange(value);
              }}
            />
            {editing ? (
              <>
                <span className="dash-steps">
                  <button type="button" className="icon-btn" disabled={!past.length || pending} title={t('dashboards.undo')} aria-label={t('dashboards.undo')} onClick={undo}>
                    <Icon name="undo" size={16} />
                  </button>
                  <button type="button" className="icon-btn" disabled={!future.length || pending} title={t('dashboards.redo')} aria-label={t('dashboards.redo')} onClick={redo}>
                    <Icon name="redo" size={16} />
                  </button>
                </span>
                <button type="button" className="btn" onClick={() => setDetails(true)}>
                  <Icon name="settings" size={16} />
                  {t('dashboards.details')}
                </button>
                {claudeButton}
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
                {canEdit && widgets.length ? claudeButton : null}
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
          ownersRights={saved.widgets.some((widget) => needsAccess(widget.kind))}
          onClose={() => {
            setSharing(false);
            router.refresh();
          }}
        />
      ) : null}
      {error ? <div className="notice crit">{hasKey(error) ? t(error as MessageKey) : error}</div> : null}
      {editing ? (
        <div className="notice">
          <Icon name="grip" size={14} />
          <span className="dash-hint-wide">{t('dashboards.editHint')}</span>
          <span className="dash-hint-narrow">{t('dashboards.editHintNarrow')}</span>
        </div>
      ) : null}
      {editing && planned ? (
        <div className="notice ok plan-applied">
          <Icon name="assistant" size={14} />
          <span>{t('dashboards.plan.applied', { summary: planned })}</span>
        </div>
      ) : null}

      {widgets.length ? (
        <BoardGrid
          widgets={widgets}
          editing={editing}
          fresh={fresh}
          full={widgets.length >= MAX_WIDGETS}
          titleOf={titleFor}
          content={content}
          onChange={setWidgets}
          onEdit={(widget) => setEditor({ widget })}
          onDuplicate={(id) => {
            const next = duplicateWidget(draft.widgets, id);
            setWidgets(next, [nextWidgetId(draft.widgets)]);
          }}
          onRemove={(id) => setWidgets(without(draft.widgets, id))}
        />
      ) : (
        <Empty
          title={t('dashboards.emptyBoard')}
          body={canEdit ? t('dashboards.emptyBoardBody') : undefined}
          action={
            canEdit ? (
              <div className="row wrap" style={{ justifyContent: 'center' }}>
                {claudeButton}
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
          allowed={kinds}
          onClose={() => setEditor(null)}
          onApply={(widget) => {
            setWidgets(replaceWidget(draft.widgets, widget), [widget.id]);
            setEditor(null);
          }}
        />
      ) : null}
      {planner ? (
        <BoardPlanner
          project={project}
          range={period}
          sources={sources}
          board={editing ? draft : { ...saved, range, widgets: settle(saved.widgets) }}
          onClose={() => setPlanner(false)}
          onApply={applyPlan}
        />
      ) : null}
      {details ? (
        <DetailsDialog
          draft={draft}
          onClose={() => setDetails(false)}
          onApply={(patch) => {
            change({ ...draft, ...patch });
            setDetails(false);
          }}
        />
      ) : null}
    </div>
  );
}
