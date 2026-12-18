'use client';

import type { FlowStep, StepKind } from '@/core/deployflow/model';
import { layersOf } from '@/core/deployflow/model';
import type { StepStatus } from '@/core/deployflow/run';
import type { IconName } from '@/shared/ui/icons';

const NODE_W = 196;
const NODE_H = 62;
const GAP_X = 74;
const GAP_Y = 22;
const PAD = 16;

export const KIND_ICON: Record<StepKind, IconName> = { deploy: 'rocket', test: 'flask', gate: 'shield', approval: 'users', wait: 'clock' };

const KIND_GLYPH: Record<StepKind, string> = { deploy: '⇪', test: '✓', gate: '◈', approval: '☑', wait: '◷' };

export interface GraphNodeInfo {
  title: string;
  sub: string | null;
  status: StepStatus | null;
  issue: 'error' | 'warn' | null;
}

export function FlowGraph({ steps, info, selected, onSelect, label }: { steps: FlowStep[]; info: (step: FlowStep) => GraphNodeInfo; selected: string | null; onSelect?: (id: string) => void; label: string }) {
  if (!steps.length) return null;
  const layers = layersOf(steps);
  const tallest = Math.max(...layers.map((layer) => layer.length));
  const height = PAD * 2 + tallest * NODE_H + (tallest - 1) * GAP_Y;
  const width = PAD * 2 + layers.length * NODE_W + (layers.length - 1) * GAP_X;
  const position = new Map<string, { x: number; y: number }>();
  layers.forEach((layer, column) => {
    const columnHeight = layer.length * NODE_H + (layer.length - 1) * GAP_Y;
    const top = (height - columnHeight) / 2;
    layer.forEach((id, row) => position.set(id, { x: PAD + column * (NODE_W + GAP_X), y: top + row * (NODE_H + GAP_Y) }));
  });
  const byId = new Map(steps.map((step) => [step.id, step]));

  return (
    <div className="flow-graph" role="group" aria-label={label}>
      <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height}>
        <defs>
          <marker id="flow-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 0 L10 5 L0 10 z" className="flow-arrow" />
          </marker>
        </defs>
        {steps.flatMap((step) =>
          step.needs.map((need) => {
            const from = position.get(need);
            const to = position.get(step.id);
            if (!from || !to || !byId.has(need)) return null;
            const x1 = from.x + NODE_W;
            const y1 = from.y + NODE_H / 2;
            const x2 = to.x - 2;
            const y2 = to.y + NODE_H / 2;
            const bend = Math.max(28, (x2 - x1) / 2);
            const fromStatus = info(byId.get(need) as FlowStep).status;
            const toStatus = info(step).status;
            const live = toStatus === 'running' || toStatus === 'waiting';
            const done = fromStatus === 'success' || fromStatus === 'skipped';
            return <path key={`${need}->${step.id}`} d={`M${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`} className={`flow-edge${live ? ' is-live' : done ? ' is-done' : ''}`} markerEnd="url(#flow-arrow)" />;
          }),
        )}
        {steps.map((step) => {
          const at = position.get(step.id);
          if (!at) return null;
          const node = info(step);
          const classes = ['flow-node', `kind-${step.kind}`, node.status ? `is-${node.status}` : '', selected === step.id ? 'is-selected' : '', node.issue ? `has-${node.issue}` : '', onSelect ? 'is-clickable' : ''].filter(Boolean).join(' ');
          return (
            <g
              key={step.id}
              className={classes}
              transform={`translate(${at.x} ${at.y})`}
              onClick={onSelect ? () => onSelect(step.id) : undefined}
              role={onSelect ? 'button' : undefined}
              tabIndex={onSelect ? 0 : undefined}
              aria-label={`${node.title}${node.status ? ` · ${node.status}` : ''}`}
              onKeyDown={
                onSelect
                  ? (event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        onSelect(step.id);
                      }
                    }
                  : undefined
              }
            >
              {node.status === 'running' || node.status === 'waiting' ? <rect className="flow-halo" x={-4} y={-4} width={NODE_W + 8} height={NODE_H + 8} rx={14} /> : null}
              <rect className="flow-box" width={NODE_W} height={NODE_H} rx={11} />
              <rect className="flow-bar" x={0} y={9} width={4} height={NODE_H - 18} rx={2} />
              <text className="flow-glyph" x={16} y={25}>
                {KIND_GLYPH[step.kind]}
              </text>
              <text className="flow-title" x={34} y={25}>
                {node.title.length > 21 ? `${node.title.slice(0, 20)}…` : node.title}
              </text>
              {node.sub ? (
                <text className="flow-sub" x={16} y={46}>
                  {node.sub.length > 28 ? `${node.sub.slice(0, 27)}…` : node.sub}
                </text>
              ) : null}
              {node.issue ? <circle className={`flow-issue ${node.issue}`} cx={NODE_W - 12} cy={12} r={5} /> : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
