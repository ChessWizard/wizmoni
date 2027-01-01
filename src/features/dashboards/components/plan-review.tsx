'use client';

import type { CSSProperties, ReactNode } from 'react';
import { useMemo } from 'react';
import type { BoardPeriod, Widget } from '@/core/dashboards/model';
import type { BoardPart, CurrentBoard, PlannedBoard, PlannedChange } from '@/core/dashboards/plan-changes';
import { BOARD_PARTS, applyChanges, changeKey, choosePlan } from '@/core/dashboards/plan-changes';
import type { ChangeLine } from '@/shared/i18n/dashboard-plan-text';
import { changeLines } from '@/shared/i18n/dashboard-plan-text';
import { DASH } from '@/core/format/units';
import type { MessageKey } from '@/shared/i18n/translate';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { cellOf } from './cells';
import { KIND_ICON } from './kind-gallery';
import type { DashboardSources } from './labels';
import { sourceNames, useWidgetTitle } from './labels';
import { WidgetFrame, widgetPixels } from './widget-editor';
import type { WidgetProject } from './widget-parts';

const ACTIONS = ['add', 'update', 'remove'] as const;
const PREVIEW_ROWS = 3;
const MAP = { room: 320, gap: 4, min: 9, max: 22 };
const SAME_LOOK = new Set<string>(['title', 'w', 'h']);
const PART_LABEL: Record<BoardPart, MessageKey> = { name: 'dashboards.field.name', description: 'dashboards.field.description', range: 'dashboards.plan.range' };

function BoardMap({ board, plan, titleOf }: { board: CurrentBoard; plan: PlannedBoard; titleOf: (widget: Widget) => string }) {
  const t = useTranslator();
  const { widgets } = useMemo(() => applyChanges(board.widgets, plan.changes), [board, plan]);
  const marks = new Map(plan.changes.map((change) => [change.widget.id, change.action]));
  if (!widgets.length) return null;
  const rows = Math.max(...widgets.map((widget) => widget.row + widget.h));
  const row = Math.max(MAP.min, Math.min(MAP.max, Math.floor(MAP.room / rows) - MAP.gap));
  return (
    <figure className="plan-map">
      <figcaption>
        <b>{t('dashboards.plan.map')}</b>
        {(['add', 'update', 'same'] as const).map((mark) => (
          <span key={mark} className="plan-map-key" data-action={mark}>
            <i aria-hidden="true" />
            {t(`dashboards.plan.map.${mark}`)}
          </span>
        ))}
      </figcaption>
      <div className="plan-map-grid" style={{ '--map-row': `${row}px` } as CSSProperties}>
        {widgets.map((widget) => (
          <span key={widget.id} className="plan-map-cell" data-action={marks.get(widget.id) ?? 'same'} style={cellOf(widget)} title={titleOf(widget)}>
            <span className="trunc">{titleOf(widget)}</span>
          </span>
        ))}
      </div>
    </figure>
  );
}

function Lines({ lines }: { lines: readonly ChangeLine[] }) {
  const t = useTranslator();
  return (
    <dl className="plan-lines">
      {lines.map((line) => (
        <div key={line.name}>
          <dt>{line.label}</dt>
          {line.block === undefined ? (
            <dd>
              <span className="plan-before">{line.before}</span>
              <span className="faint" aria-hidden="true">
                →
              </span>
              <span>{line.after}</span>
            </dd>
          ) : (
            <dd>
              <details>
                <summary>{t(line.name === 'sql' ? 'dashboards.plan.showSql' : 'dashboards.plan.showText')}</summary>
                <pre>{line.block}</pre>
              </details>
            </dd>
          )}
        </div>
      ))}
    </dl>
  );
}

function Item({ action, on, onToggle, title, icon, reason, meta, children, preview }: { action: PlannedChange['action'] | 'board'; on: boolean; onToggle: () => void; title: string; icon?: ReactNode; reason?: string; meta?: string; children?: ReactNode; preview?: { widget: Widget; frame: ReactNode } }) {
  const t = useTranslator();
  return (
    <li className="plan-item" data-action={action} data-off={on ? undefined : ''}>
      <div className="plan-item-text">
        <label className="plan-item-head">
          <input type="checkbox" checked={on} onChange={onToggle} aria-label={t('dashboards.plan.choose', { title })} />
          {icon}
          <b className="plan-item-title">{title}</b>
          {meta ? <span className="xs faint num">{meta}</span> : null}
        </label>
        {reason ? <p className="small muted">{reason}</p> : null}
        {children}
      </div>
      {preview ? (
        <div className="plan-item-preview" style={{ '--wide': `${widgetPixels(preview.widget).width}px` } as CSSProperties}>
          {preview.frame}
        </div>
      ) : null}
    </li>
  );
}

/** Everything a plan would do to a board, each change with a tick to leave it out, and the board as it would then stand. */
export function PlanReview({ plan, left, onLeave, board, project, range, sources }: { plan: PlannedBoard; left: ReadonlySet<string>; onLeave: (key: string) => void; board: CurrentBoard; project: WidgetProject; range: BoardPeriod; sources: DashboardSources }) {
  const t = useTranslator();
  const locale = useLocale();
  const nameWidget = useWidgetTitle();
  const names = useMemo(() => sourceNames(sources), [sources]);
  const chosen = useMemo(() => choosePlan(plan, left), [plan, left]);
  const titleOf = (widget: Widget) => nameWidget(widget, sources);
  const parts = BOARD_PARTS.filter((part) => plan[part] !== null);
  const sizeOf = ({ w, h }: Widget) => t('dashboards.preview.size', { w, h });
  const frame = (widget: Widget) => ({ widget, frame: <WidgetFrame widget={widget} project={project} range={range} sources={sources} names={names} height={widgetPixels({ w: widget.w, h: Math.min(widget.h, PREVIEW_ROWS) }).height} /> });
  return (
    <>
      <BoardMap board={board} plan={chosen} titleOf={titleOf} />
      {ACTIONS.map((action) => {
        const changes = plan.changes.filter((change) => change.action === action);
        if (!changes.length) return null;
        return (
          <section key={action} className="plan-group">
            <h4>
              {t(`dashboards.plan.action.${action}`)} <span className="faint num">{changes.length}</span>
            </h4>
            <ul>
              {changes.map((change) => {
                const key = changeKey(change);
                const shown = change.action === 'update' ? change.before : change.widget;
                const looksNew = change.action === 'add' || (change.action === 'update' && change.settings.some((name) => !SAME_LOOK.has(name)));
                return (
                  <Item
                    key={key}
                    action={action}
                    on={!left.has(key)}
                    onToggle={() => onLeave(key)}
                    title={titleOf(shown)}
                    icon={
                      <span className="widget-kind">
                        <Icon name={KIND_ICON[shown.kind]} size={14} />
                      </span>
                    }
                    reason={change.reason}
                    {...(change.action === 'add' ? { meta: sizeOf(change.widget) } : {})}
                    {...(looksNew ? { preview: frame(change.widget) } : {})}
                  >
                    {change.action === 'update' ? <Lines lines={changeLines(locale, change, sources)} /> : null}
                  </Item>
                );
              })}
            </ul>
          </section>
        );
      })}
      {parts.length ? (
        <section className="plan-group">
          <h4>{t('dashboards.plan.action.board')}</h4>
          <ul>
            {parts.map((part) => (
              <Item key={part} action="board" on={!left.has(part)} onToggle={() => onLeave(part)} title={t(PART_LABEL[part])}>
                <p className="small">
                  <span className="plan-before">{board[part] || DASH}</span>{' '}
                  <span className="faint" aria-hidden="true">
                    →
                  </span>{' '}
                  {plan[part]}
                </p>
              </Item>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
