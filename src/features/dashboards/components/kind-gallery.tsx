'use client';

import type { ReactNode } from 'react';
import type { WidgetKind } from '@/core/dashboards/model';
import { WIDGET_GROUPS, WIDGET_GROUP_KEYS } from '@/core/dashboards/model';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import type { DashboardSources } from './labels';

export const KIND_ICON: Record<WidgetKind, IconName> = {
  metric: 'activity',
  stat: 'digits',
  gauge: 'gauge',
  ranking: 'ranking',
  heatmap: 'heat',
  resources: 'resources',
  states: 'strips',
  check: 'pulse',
  slo: 'target',
  findings: 'insights',
  incidents: 'incident',
  oncall: 'phone',
  deploys: 'rocket',
  pipelines: 'flows',
  security: 'shield',
  certificates: 'lock',
  costs: 'bars',
  budget: 'coins',
  query: 'database',
  text: 'edit',
};

const PILLS = [
  { x: 12, y: 10, tone: 'ks-ok' },
  { x: 72, y: 10, tone: 'ks-ok' },
  { x: 132, y: 10, tone: 'ks-warn' },
  { x: 12, y: 30, tone: 'ks-ok' },
  { x: 72, y: 30, tone: 'ks-crit' },
  { x: 132, y: 30, tone: 'ks-ok' },
  { x: 12, y: 50, tone: 'ks-ok' },
  { x: 72, y: 50, tone: 'ks-ok' },
];

const STRIPS: { tone: string; x: number; w: number }[][] = [
  [{ tone: 'ks-ok', x: 62, w: 84 }, { tone: 'ks-crit', x: 148, w: 10 }, { tone: 'ks-ok', x: 160, w: 28 }],
  [{ tone: 'ks-ok', x: 62, w: 40 }, { tone: 'ks-warn', x: 104, w: 22 }, { tone: 'ks-ok', x: 128, w: 60 }],
  [{ tone: 'ks-ok', x: 62, w: 126 }],
];
const HEAT = [0.18, 0.26, 0.2, 0.42, 0.72, 0.94, 0.88, 0.7, 0.8, 0.52, 0.34, 0.22];
const STACKS = [
  [16, 8],
  [20, 10],
  [14, 14],
  [24, 9],
  [18, 16],
  [28, 12],
  [22, 8],
  [26, 14],
  [30, 10],
];

function SketchRows({ pill }: { pill: boolean }) {
  return (
    <>
      {[0, 1, 2].map((row) => (
        <g key={row}>
          <rect className={row === 0 ? 'ks-crit' : 'ks-warn'} x="12" y={10 + row * 19} width="4" height="13" rx="2" />
          <rect className="ks-text" x="24" y={14 + row * 19} width={[104, 84, 116][row]} height="6" rx="3" />
          <rect className={pill ? 'ks-accent' : 'ks-track'} x="160" y={14 + row * 19} width="28" height="6" rx="3" />
        </g>
      ))}
    </>
  );
}

function KindSketch({ kind }: { kind: WidgetKind }) {
  const body: Record<WidgetKind, ReactNode> = {
    metric: (
      <>
        <line className="ks-grid" x1="10" x2="190" y1="16" y2="16" />
        <line className="ks-grid" x1="10" x2="190" y1="34" y2="34" />
        <line className="ks-grid" x1="10" x2="190" y1="52" y2="52" />
        <path className="ks-area" d="M10 50 L40 42 L70 46 L100 28 L130 34 L160 18 L190 24 L190 64 L10 64 Z" />
        <path className="ks-line" d="M10 50 L40 42 L70 46 L100 28 L130 34 L160 18 L190 24" />
        <path className="ks-line is-2" d="M10 58 L40 55 L70 57 L100 48 L130 52 L160 44 L190 47" />
      </>
    ),
    stat: (
      <>
        <rect className="ks-strong" x="12" y="10" width="66" height="17" rx="3" />
        <rect className="ks-text" x="12" y="33" width="92" height="5" rx="2.5" />
        <path className="ks-area" d="M12 60 L40 54 L68 57 L96 47 L124 50 L152 41 L188 44 L188 66 L12 66 Z" />
        <path className="ks-line" d="M12 60 L40 54 L68 57 L96 47 L124 50 L152 41 L188 44" />
      </>
    ),
    gauge: (
      <>
        <path className="ks-ring" d="M62 60 A38 38 0 0 1 138 60" />
        <path className="ks-ring is-on" d="M62 60 A38 38 0 0 1 120.4 27.9" />
        <rect className="ks-strong" x="86" y="46" width="28" height="12" rx="3" />
      </>
    ),
    ranking: (
      <>
        {[116, 88, 61, 34].map((width, row) => (
          <g key={row}>
            <rect className="ks-text" x="12" y={11 + row * 14} width={[40, 32, 44, 28][row]} height="6" rx="3" />
            <rect className="ks-bar" x="66" y={9 + row * 14} width={width} height="10" rx="2" />
          </g>
        ))}
      </>
    ),
    heatmap: (
      <>
        {[0, 1, 2, 3, 4].map((row) =>
          HEAT.map((level, column) => <rect key={`${row}-${column}`} className="ks-bar" fillOpacity={row === 4 ? level * 0.4 : HEAT[(column + row) % HEAT.length] * 0.5 + level * 0.5} x={12 + column * 14.8} y={9 + row * 11.2} width="12.8" height="9.2" rx="2" />),
        )}
      </>
    ),
    states: (
      <>
        {STRIPS.map((parts, row) => (
          <g key={row}>
            <rect className="ks-text" x="12" y={14 + row * 19} width={[36, 42, 30][row]} height="6" rx="3" />
            {parts.map((part) => (
              <rect key={part.x} className={part.tone} x={part.x} y={10 + row * 19} width={part.w} height="13" rx="2" />
            ))}
          </g>
        ))}
      </>
    ),
    oncall: (
      <>
        {[0, 1].map((row) => (
          <g key={row}>
            <circle className={row ? 'ks-track' : 'ks-accent'} cx="24" cy={22 + row * 28} r="10" />
            <rect className={row ? 'ks-text' : 'ks-strong'} x="42" y={14 + row * 28} width={row ? 62 : 74} height="7" rx="3.5" />
            <rect className="ks-text" x="42" y={26 + row * 28} width={row ? 88 : 106} height="5" rx="2.5" />
          </g>
        ))}
      </>
    ),
    deploys: (
      <>
        <line className="ks-grid" x1="18" x2="18" y1="10" y2="62" />
        {[0, 1, 2].map((row) => (
          <g key={row}>
            <circle className="ks-accent" cx="18" cy={17 + row * 19} r="4" />
            <rect className={row ? 'ks-text' : 'ks-strong'} x="32" y={14 + row * 19} width={[72, 92, 64][row]} height="6" rx="3" />
            <rect className={['ks-ok', 'ks-ok', 'ks-crit'][row]} x="162" y={14 + row * 19} width="26" height="6" rx="3" />
          </g>
        ))}
      </>
    ),
    pipelines: (
      <>
        {[0, 1, 2].map((row) => (
          <g key={row}>
            <rect className={['ks-accent', 'ks-ok', 'ks-crit'][row]} x="12" y={11 + row * 19} width="34" height="12" rx="6" />
            <rect className="ks-text" x="54" y={14 + row * 19} width={[92, 74, 84][row]} height="6" rx="3" />
            <rect className="ks-track" x="168" y={14 + row * 19} width="20" height="6" rx="3" />
          </g>
        ))}
      </>
    ),
    security: (
      <>
        <rect className="ks-strong" x="12" y="10" width="46" height="17" rx="3" />
        <rect className="ks-text" x="66" y="16" width="88" height="6" rx="3" />
        <rect className="ks-crit" x="12" y="36" width="36" height="12" rx="4" />
        <rect className="ks-warn" x="54" y="36" width="36" height="12" rx="4" />
        <rect className="ks-track" x="96" y="36" width="36" height="12" rx="4" />
        <rect className="ks-text" x="12" y="57" width="116" height="5" rx="2.5" />
      </>
    ),
    certificates: (
      <>
        {[0, 1, 2].map((row) => (
          <g key={row}>
            <rect className="ks-accent" x="12" y={12 + row * 19} width="10" height="10" rx="3" />
            <rect className="ks-text" x="30" y={14 + row * 19} width={[96, 82, 104][row]} height="6" rx="3" />
            <rect className={['ks-crit', 'ks-warn', 'ks-track'][row]} x="156" y={11 + row * 19} width="32" height="12" rx="6" />
          </g>
        ))}
      </>
    ),
    costs: (
      <>
        <rect className="ks-strong" x="12" y="9" width="58" height="13" rx="3" />
        {STACKS.map(([low, high], index) => (
          <g key={index}>
            <rect className="ks-bar" x={12 + index * 20} y={66 - low * 0.9} width="14" height={low * 0.9} />
            <rect className="ks-bar is-2" x={12 + index * 20} y={66 - low * 0.9 - high * 0.9 - 1} width="14" height={high * 0.9} rx="1.5" />
          </g>
        ))}
      </>
    ),
    findings: <SketchRows pill={false} />,
    incidents: <SketchRows pill />,
    slo: (
      <>
        <rect className="ks-ok" x="12" y="10" width="72" height="17" rx="3" />
        <rect className="ks-text" x="12" y="33" width="112" height="5" rx="2.5" />
        <rect className="ks-track" x="12" y="46" width="176" height="8" rx="4" />
        <rect className="ks-ok" x="12" y="46" width="122" height="8" rx="4" />
      </>
    ),
    check: (
      <>
        <circle className="ks-ok" cx="18" cy="15" r="5" />
        <rect className="ks-strong" x="30" y="11" width="84" height="8" rx="4" />
        <rect className="ks-strong" x="12" y="30" width="60" height="15" rx="3" />
        <rect className="ks-text" x="80" y="36" width="42" height="5" rx="2.5" />
        <rect className="ks-text" x="12" y="54" width="132" height="5" rx="2.5" />
      </>
    ),
    resources: (
      <>
        {PILLS.map((pill, index) => (
          <g key={index}>
            <rect className="ks-track" x={pill.x} y={pill.y} width="54" height="13" rx="6.5" />
            <circle className={pill.tone} cx={pill.x + 8} cy={pill.y + 6.5} r="3" />
          </g>
        ))}
      </>
    ),
    budget: (
      <>
        <rect className="ks-strong" x="12" y="10" width="64" height="17" rx="3" />
        <rect className="ks-text" x="84" y="16" width="42" height="6" rx="3" />
        <rect className="ks-track" x="12" y="36" width="176" height="8" rx="4" />
        <rect className="ks-warn" x="12" y="36" width="148" height="8" rx="4" />
        <rect className="ks-text" x="12" y="54" width="122" height="5" rx="2.5" />
      </>
    ),
    text: (
      <>
        <rect className="ks-strong" x="12" y="10" width="92" height="9" rx="3" />
        <rect className="ks-text" x="12" y="27" width="172" height="5" rx="2.5" />
        <rect className="ks-text" x="12" y="38" width="152" height="5" rx="2.5" />
        <rect className="ks-accent" x="12" y="49" width="62" height="5" rx="2.5" />
        <rect className="ks-text" x="12" y="60" width="122" height="5" rx="2.5" />
      </>
    ),
    query: (
      <>
        <rect className="ks-accent" x="12" y="9" width="30" height="7" rx="3" />
        <rect className="ks-text" x="47" y="10" width="74" height="5" rx="2.5" />
        <rect className="ks-text" x="126" y="10" width="38" height="5" rx="2.5" />
        <line className="ks-grid" x1="10" x2="190" y1="24" y2="24" />
        {[0, 1, 2].map((row) => (
          <g key={row}>
            <rect className="ks-text" x="12" y={31 + row * 13} width={[58, 46, 64][row]} height="5" rx="2.5" />
            <rect className="ks-text" x="86" y={31 + row * 13} width={[34, 42, 28][row]} height="5" rx="2.5" />
            <rect className="ks-strong" x={188 - [30, 44, 20][row]} y={30 + row * 13} width={[30, 44, 20][row]} height="7" rx="2" />
          </g>
        ))}
      </>
    ),
  };
  return (
    <svg className="kind-sketch" viewBox="0 0 200 72" aria-hidden="true">
      {body[kind]}
    </svg>
  );
}

function unavailable(kind: WidgetKind, sources: DashboardSources, allowed: readonly WidgetKind[]): MessageKey | null {
  if (!allowed.includes(kind)) return 'dashboards.editor.noAccess';
  switch (kind) {
    case 'metric':
    case 'stat':
    case 'gauge':
    case 'ranking':
    case 'heatmap':
    case 'query':
      return sources.resources.length ? null : 'dashboards.editor.noResources';
    case 'states':
      return sources.resources.length || sources.checks.length ? null : 'dashboards.editor.noResources';
    case 'slo':
      return sources.slos.length ? null : 'dashboards.editor.noSlos';
    case 'check':
      return sources.checks.length ? null : 'dashboards.editor.noChecks';
    case 'budget':
      return sources.budgets.length ? null : 'dashboards.editor.noBudgets';
    case 'oncall':
      return sources.schedules.length ? null : 'dashboards.editor.noSchedules';
    default:
      return null;
  }
}

/** Every kind of widget by what it is about, with a sketch of each; one that cannot be added says why. */
/** Shows a view that replaces another one in the same dialog from its beginning. */
export function showTop(view: HTMLElement | null): void {
  view?.closest('.modal-body')?.scrollTo({ top: 0 });
}

export function KindGallery({ sources, allowed, onPick }: { sources: DashboardSources; allowed: readonly WidgetKind[]; onPick: (kind: WidgetKind) => void }) {
  const t = useTranslator();
  return (
    <div className="kind-groups" ref={showTop}>
      {WIDGET_GROUP_KEYS.map((group) => (
        <section key={group} aria-labelledby={`kind-group-${group}`}>
          <h3 id={`kind-group-${group}`} className="kind-group-title">
            {t(`dashboards.group.${group}`)}
          </h3>
          <div className="kind-grid">
            {WIDGET_GROUPS[group].map((kind) => {
              const blocked = unavailable(kind, sources, allowed);
              return (
                <button key={kind} type="button" className="kind-card" disabled={blocked !== null} onClick={() => onPick(kind)}>
                  <KindSketch kind={kind} />
                  <span className="row" style={{ gap: 8 }}>
                    <Icon name={KIND_ICON[kind]} size={16} />
                    <b>{t(`dashboards.kind.${kind}`)}</b>
                  </span>
                  <span className="xs faint">{t(blocked ?? `dashboards.kindHint.${kind}`)}</span>
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
