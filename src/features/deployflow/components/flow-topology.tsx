'use client';

import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { FlowStep } from '@/core/deployflow/model';
import type { StepStatus } from '@/core/deployflow/run';
import type { TopologyNode } from '@/core/deployflow/topology';
import { CARD_H, CARD_W, PAD, releaseTopology } from '@/core/deployflow/topology';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import type { FlowCatalog } from './flow-parts';

const MIN_ZOOM = 0.3;
const FIT_MIN_ZOOM = 0.65;
const MAX_ZOOM = 2.5;

const GLYPH: Record<StepStatus, string> = { pending: '○', running: '◐', waiting: '⏸', success: '✓', failure: '✕', skipped: '–', cancelled: '–' };

function ZoomCanvas({ width, height, label, children }: { width: number; height: number; label: string; children: ReactNode }) {
  const t = useTranslator();
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ zoom: 1, x: 0, y: 0 });
  const drag = useRef<{ pointer: number; x: number; y: number; originX: number; originY: number } | null>(null);
  const fit = useCallback(() => {
    const available = box.current?.clientWidth ?? width;
    const zoom = Math.max(FIT_MIN_ZOOM, Math.min(1, available / width));
    setView({ zoom, x: 0, y: 0 });
  }, [width]);
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const frame = requestAnimationFrame(fit);
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      const px = event.clientX - rect.left;
      const py = event.clientY - rect.top;
      setView((current) => {
        const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, current.zoom * (event.deltaY < 0 ? 1.12 : 1 / 1.12)));
        const ratio = zoom / current.zoom;
        return { zoom, x: px - (px - current.x) * ratio, y: py - (py - current.y) * ratio };
      });
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      cancelAnimationFrame(frame);
      element.removeEventListener('wheel', onWheel);
    };
  }, [fit]);
  const zoomBy = (factor: number) => setView((current) => ({ ...current, zoom: Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, current.zoom * factor)) }));
  const down = (event: ReactPointerEvent<HTMLDivElement>) => {
    if ((event.target as Element).closest('[data-node]')) return;
    drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, originX: view.x, originY: view.y };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const move = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current || current.pointer !== event.pointerId) return;
    setView((value) => ({ ...value, x: current.originX + event.clientX - current.x, y: current.originY + event.clientY - current.y }));
  };
  const up = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointer === event.pointerId) drag.current = null;
  };
  const shownHeight = Math.max(160, Math.min(640, height * view.zoom + 24));
  return (
    <div className="flow-canvas">
      <div className="flow-canvas-tools">
        <button type="button" className="icon-btn" aria-label={t('deployflow.topology.zoomIn')} onClick={() => zoomBy(1.2)}>
          <Icon name="plus" size={14} />
        </button>
        <button type="button" className="icon-btn" aria-label={t('deployflow.topology.zoomOut')} onClick={() => zoomBy(1 / 1.2)}>
          <span aria-hidden="true">−</span>
        </button>
        <button type="button" className="icon-btn" aria-label={t('deployflow.topology.fit')} onClick={fit}>
          <Icon name="refresh" size={14} />
        </button>
      </div>
      <div ref={box} className="flow-canvas-stage" style={{ height: shownHeight }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <svg width="100%" height="100%" role="img" aria-label={label}>
          <g transform={`translate(${view.x} ${view.y}) scale(${view.zoom})`}>{children}</g>
        </svg>
      </div>
      <span className="xs faint">{t('deployflow.topology.hint')}</span>
    </div>
  );
}

export function ReleaseTopology({ steps, catalog, status, selected, onSelect, label }: { steps: readonly FlowStep[]; catalog: FlowCatalog; status: (step: FlowStep) => StepStatus | null; selected: string | null; onSelect?: (stepId: string) => void; label: string }) {
  const t = useTranslator();
  const uid = useId().replace(/:/g, '');
  const { nodes, edges, loose } = useMemo(() => releaseTopology(steps, catalog, status), [steps, catalog, status]);
  if (!nodes.length) return <p className="small muted">{t('deployflow.topology.empty')}</p>;
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const width = Math.max(...nodes.map((node) => node.x + CARD_W)) + PAD;
  const height = Math.max(...nodes.map((node) => node.y + CARD_H)) + PAD;
  const selectedNode = nodes.find((node) => node.steps.some((step) => step.id === selected))?.id ?? null;
  return (
    <div className="stack-xs">
      <ZoomCanvas width={width} height={height} label={label}>
        <defs>
          <marker id={`${uid}-arrow`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 0 L10 5 L0 10 z" className="flow-arrow" />
          </marker>
        </defs>
        {edges.map((edge) => {
          const from = byId.get(edge.from) as TopologyNode;
          const to = byId.get(edge.to) as TopologyNode;
          const leftToRight = to.x + CARD_W <= from.x;
          const x1 = leftToRight ? from.x : from.x + CARD_W;
          const x2 = leftToRight ? to.x + CARD_W : to.x;
          const y1 = from.y + CARD_H / 2;
          const y2 = to.y + CARD_H / 2;
          const mid = (x1 + x2) / 2;
          const live = to.status === 'success' && (from.status === 'running' || from.status === 'waiting');
          const done = to.status === 'success' && from.status === 'success';
          return <path key={`${edge.from}-${edge.to}`} className={`flow-edge${live ? ' is-live' : ''}${done ? ' is-done' : ''}`} d={`M${x1} ${y1} C${mid} ${y1} ${mid} ${y2} ${x2} ${y2}`} markerEnd={`url(#${uid}-arrow)`} />;
        })}
        {nodes.map((node) => (
          <g
            key={node.id}
            data-node=""
            className={`flow-node topo-release is-${node.status ?? 'plan'}${selectedNode === node.id ? ' is-selected' : ''}${onSelect ? ' is-clickable' : ''}`}
            transform={`translate(${node.x} ${node.y})`}
            tabIndex={onSelect ? 0 : undefined}
            role={onSelect ? 'button' : undefined}
            aria-label={node.name}
            onClick={() => onSelect?.(node.steps[0].id)}
            onKeyDown={(event) => {
              if (onSelect && (event.key === 'Enter' || event.key === ' ')) onSelect(node.steps[0].id);
            }}
          >
            {node.status === 'running' || node.status === 'waiting' ? <rect className="flow-halo" x={-5} y={-5} width={CARD_W + 10} height={CARD_H + 10} rx={14} /> : null}
            <rect className="flow-box" width={CARD_W} height={CARD_H} rx={10} />
            <rect className="flow-bar" width={4} height={CARD_H} rx={2} />
            <text className="flow-title" x={14} y={22}>
              {node.name.length > 26 ? `${node.name.slice(0, 25)}…` : node.name}
            </text>
            <text className="flow-sub" x={14} y={38}>
              {node.kind}
            </text>
            {node.steps.slice(0, 3).map((step, index) => (
              <text key={step.id} className={`flow-sub topo-step is-${step.status ?? 'plan'}`} x={14} y={56 + index * 14}>
                {step.status ? `${GLYPH[step.status]} ` : '· '}
                {t(`deployflow.kind.${step.kind}`)}
                {step.name.length > 22 ? ` · ${step.name.slice(0, 21)}…` : ` · ${step.name}`}
              </text>
            ))}
            {node.steps.length > 3 ? (
              <text className="flow-sub" x={CARD_W - 14} y={22} textAnchor="end">
                +{node.steps.length - 3}
              </text>
            ) : null}
          </g>
        ))}
      </ZoomCanvas>
      {loose.length ? (
        <span className="xs faint">
          {t('deployflow.topology.loose')}{' '}
          {loose.map((step) => {
            const value = status(step);
            return (
              <button key={step.id} type="button" className="link-button xs" onClick={() => onSelect?.(step.id)}>
                {value ? `${GLYPH[value]} ` : ''}
                {step.name}
              </button>
            );
          })}
        </span>
      ) : null}
    </div>
  );
}
