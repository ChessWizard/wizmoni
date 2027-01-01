'use client';

import { useMemo, useState } from 'react';
import { blankWidget } from '@/core/dashboards/blank';
import type { BoardPeriod, QueryDefinition, Widget, WidgetKind } from '@/core/dashboards/model';
import { WIDGET_HEIGHTS, WIDGET_WIDTHS, widgetSchema } from '@/core/dashboards/model';
import { GRID_COLUMNS, MAX_HEIGHT, MIN_COLUMNS } from '@/core/dashboards/layout';
import type { MessageKey } from '@/shared/i18n/translate';
import { hasKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { FieldLabel, HelpTip } from '@/shared/ui/help-tip';
import { Icon } from '@/shared/ui/icons';
import { Modal, Segmented } from '@/shared/ui/interactive';
import { usePeriodLabel } from './board-period';
import { GAP_PX, rowsHeight } from './cells';
import { KIND_ICON, KindGallery, showTop } from './kind-gallery';
import type { DashboardSources, MetricNames } from './labels';
import { sourceNames, useWidgetTitle } from './labels';
import { definitionOf } from './query-widget';
import { WidgetContent } from './widget-content';
import { WidgetFields } from './widget-fields';
import type { WidgetProject } from './widget-parts';

const BOARD_PX = 1180;

export function WidgetFrame({
  widget,
  project,
  range,
  sources,
  names,
  width,
  height,
  note,
  noteLabel,
}: {
  widget: Widget;
  project: WidgetProject;
  range: BoardPeriod;
  sources: DashboardSources;
  names: MetricNames;
  width?: number;
  height?: number;
  note?: string;
  noteLabel?: string;
}) {
  const titleOf = useWidgetTitle();
  return (
    <section
      className={cn('panel dash-widget preview-frame', `kind-${widget.kind}`)}
      style={{ ...(width ? { width: `min(100%, ${width}px)` } : {}), ...(height ? { height } : {}) }}
      onClickCapture={(event) => {
        if ((event.target as HTMLElement).closest('a')) event.preventDefault();
      }}
    >
      <header className="dash-widget-head">
        <span className="widget-kind">
          <Icon name={KIND_ICON[widget.kind]} size={14} />
        </span>
        <h3 className="trunc grow">{titleOf(widget, sources)}</h3>
        {note ? <HelpTip label={noteLabel ?? note}>{note}</HelpTip> : null}
      </header>
      <div className="dash-widget-body">
        <WidgetContent widget={widget} project={project} range={range} names={names} />
      </div>
    </section>
  );
}

export function widgetPixels(widget: { w: number; h: number }): { width: number; height: number } {
  return { width: Math.max(280, Math.round((widget.w / 12) * BOARD_PX - GAP_PX)), height: rowsHeight(widget.h) };
}

function WidgetPreview({ widget, size, message, project, range, sources, names }: { widget: Widget | null; size: { w: number; h: number }; message: string; project: WidgetProject; range: BoardPeriod; sources: DashboardSources; names: MetricNames }) {
  const t = useTranslator();
  const periodLabel = usePeriodLabel();
  const pixels = widgetPixels(size);
  return (
    <aside className="widget-editor-preview" aria-label={t('dashboards.preview.title')}>
      <div className="preview-head">
        <b>{t('dashboards.preview.title')}</b>
        <span className="row" style={{ gap: 8 }}>
          <span>{t('dashboards.preview.size', { w: size.w, h: size.h })}</span>
          <span className="preview-footprint" aria-hidden="true">
            {Array.from({ length: 12 }, (_, index) => (
              <i key={index} className={cn(index < size.w && 'is-on')} />
            ))}
          </span>
        </span>
      </div>
      <div className="preview-stage">
        {widget ? (
          <WidgetFrame widget={widget} project={project} range={range} sources={sources} names={names} width={pixels.width} height={pixels.height} />
        ) : (
          <section className="panel dash-widget preview-frame" style={{ width: `min(100%, ${pixels.width}px)`, height: pixels.height }}>
            <div className="preview-empty">
              <Icon name="eye" size={18} />
              <span>{message}</span>
            </div>
          </section>
        )}
      </div>
      <span className="xs faint">{t('dashboards.preview.range', { range: periodLabel(range) })}</span>
    </aside>
  );
}

function SizeSlider({ label, value, low, high, text, onChange }: { label: string; value: number; low: number; high: number; text: string; onChange: (value: number) => void }) {
  return (
    <label className="size-slider">
      <input type="range" min={low} max={high} step={1} value={value} aria-label={label} aria-valuetext={text} onChange={(event) => onChange(Number(event.target.value))} />
      <span className="xs faint num">{text}</span>
    </label>
  );
}

export function WidgetEditor({
  project,
  range,
  initial,
  nextId,
  sources,
  allowed,
  onApply,
  onClose,
}: {
  project: WidgetProject;
  range: BoardPeriod;
  initial: Widget | null;
  nextId: string;
  sources: DashboardSources;
  allowed: readonly WidgetKind[];
  onApply: (widget: Widget) => void;
  onClose: () => void;
}) {
  const t = useTranslator();
  const names = useMemo(() => sourceNames(sources), [sources]);
  const [draft, setDraft] = useState<Widget | null>(initial);
  const [applied, setApplied] = useState<QueryDefinition | null>(initial?.kind === 'query' && initial.query ? definitionOf(initial) : null);
  const [error, setError] = useState<string | null>(null);
  const update = (patch: Partial<Widget>) => setDraft((current) => (current ? ({ ...current, ...patch } as Widget) : current));
  const parsed = useMemo(() => (draft ? widgetSchema.safeParse(draft) : null), [draft]);
  const help = (key: string) => t(`dashboards.help.${key}` as MessageKey);
  const helpLabel = t('dashboards.help.aria');

  const apply = () => {
    if (!parsed) return;
    if (!parsed.success) {
      const message = parsed.error.issues[0]?.message ?? '';
      setError(hasKey(message) ? message : 'dashboards.error.invalid');
      return;
    }
    onApply(parsed.data);
  };

  const issue = parsed && !parsed.success ? (parsed.error.issues[0]?.message ?? '') : '';
  const footer = draft ? (
    <div className="row">
      {error ? <span className="error-text grow">{t(error as MessageKey)}</span> : <span className="grow" />}
      <button type="button" className="btn" onClick={initial ? onClose : () => setDraft(null)}>
        {initial ? t('common.cancel') : t('dashboards.editor.back')}
      </button>
      <button type="button" className="btn btn-primary" onClick={apply}>
        <Icon name="check" size={16} />
        {initial ? t('dashboards.editor.apply') : t('dashboards.editor.add')}
      </button>
    </div>
  ) : null;

  return (
    <Modal open onClose={onClose} title={initial ? t('dashboards.editor.editTitle') : draft ? t(`dashboards.kind.${draft.kind}` as MessageKey) : t('dashboards.editor.addTitle')} size={draft ? 'xl' : 'lg'} footer={footer}>
      {!draft ? (
        <KindGallery
          sources={sources}
          allowed={allowed}
          onPick={(kind) => {
            setDraft(blankWidget(kind, nextId, sources));
            setApplied(null);
          }}
        />
      ) : (
        <div className="widget-editor" ref={showTop}>
          <div className="widget-editor-form stack">
            <div className="field">
              <FieldLabel htmlFor="widget-title" help={help('title')} helpLabel={helpLabel}>
                {t('dashboards.editor.title')}
              </FieldLabel>
              <input id="widget-title" className="input" value={draft.title} maxLength={80} onChange={(event) => update({ title: event.target.value })} placeholder={t('dashboards.editor.titlePlaceholder')} />
            </div>

            <WidgetFields project={project} range={range} draft={draft} sources={sources} names={names} applied={applied} update={update} onRun={setApplied} />

            <div className="field">
              <FieldLabel help={help('width')} helpLabel={helpLabel}>
                {t('dashboards.editor.width')}
              </FieldLabel>
              <Segmented<string> value={String(draft.w)} options={WIDGET_WIDTHS.map((width) => ({ value: String(width), label: t(`dashboards.width.${width}` as MessageKey) }))} onChange={(value) => update({ w: Number(value) })} />
              <SizeSlider label={t('dashboards.editor.width')} value={draft.w} low={MIN_COLUMNS} high={GRID_COLUMNS} text={t('dashboards.size.columns', { count: draft.w })} onChange={(w) => update({ w })} />
            </div>
            <div className="field">
              <FieldLabel help={help('height')} helpLabel={helpLabel}>
                {t('dashboards.editor.height')}
              </FieldLabel>
              <Segmented<string> value={String(draft.h)} options={WIDGET_HEIGHTS.map((height) => ({ value: String(height), label: t(`dashboards.height.${height}` as MessageKey) }))} onChange={(value) => update({ h: Number(value) })} />
              <SizeSlider label={t('dashboards.editor.height')} value={draft.h} low={1} high={MAX_HEIGHT} text={t('dashboards.size.rows', { count: draft.h })} onChange={(h) => update({ h })} />
            </div>
          </div>
          <WidgetPreview
            widget={parsed?.success ? (parsed.data.kind === 'query' ? (applied ? { ...parsed.data, ...applied } : null) : parsed.data) : null}
            size={{ w: draft.w, h: draft.h }}
            message={hasKey(issue) ? t(issue as MessageKey) : draft.kind === 'query' && parsed?.success ? t('dashboards.query.runToPreview') : t('dashboards.preview.incomplete')}
            project={project}
            range={range}
            sources={sources}
            names={names}
          />
        </div>
      )}
    </Modal>
  );
}
