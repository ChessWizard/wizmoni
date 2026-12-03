'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';

/**
 * A data-flow diagram: boxes, and curves between them that carry moving dots. The dots'
 * number and speed follow the measured rate, so a busy edge looks busy and a silent one
 * is still. A stalled edge is dashed red.
 */
export interface FlowNode {
  id: string;
  x: number;
  y: number;
  w?: number;
  h?: number;
  label: string;
  sub?: string;
  status?: 'UP' | 'DEGRADED' | 'DOWN' | 'UNKNOWN';
  href?: string;
  accent?: string;
  pulse?: boolean;
}

export interface FlowEdge {
  id: string;
  from: string;
  to: string;
  rate: number | null;
  label?: string;
  stalled?: boolean;
  color?: string;
}

const W = 168;
const H = 54;

function particleCount(rate: number | null): number {
  if (!rate || rate <= 0) return 0;
  return Math.max(1, Math.min(7, Math.ceil(Math.log10(rate + 1) * 2.4)));
}

function particleDuration(rate: number | null): number {
  if (!rate || rate <= 0) return 0;
  return Math.max(0.9, Math.min(6, 7 / Math.log2(rate + 2)));
}

export function FlowMap({
  nodes,
  edges,
  height,
  columns = [],
  empty,
}: {
  nodes: FlowNode[];
  edges: FlowEdge[];
  height: number;
  columns?: { x: number; title: string }[];
  empty?: ReactNode;
}) {
  if (!nodes.length) return <div className="empty small">{empty}</div>;
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const width = Math.max(...nodes.map((node) => node.x + (node.w ?? W))) + 24;

  return (
    <div className="flowmap">
      <svg viewBox={`0 0 ${width} ${height}`} height={height} preserveAspectRatio="xMidYMin meet">
        <defs>
          <linearGradient id="edge-gradient" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="var(--accent)" stopOpacity=".9" />
            <stop offset="1" stopColor="var(--accent-2)" stopOpacity=".9" />
          </linearGradient>
        </defs>
        {columns.map((column) => (
          <text key={column.title} className="column-title" x={column.x} y={14}>
            {column.title}
          </text>
        ))}
        {edges.map((edge) => {
          const from = byId.get(edge.from);
          const to = byId.get(edge.to);
          if (!from || !to) return null;
          const fromW = from.w ?? W;
          const fromH = from.h ?? H;
          const toH = to.h ?? H;
          const x1 = from.x + fromW;
          const y1 = from.y + fromH / 2;
          const x2 = to.x;
          const y2 = to.y + toH / 2;
          const backwards = x2 < x1;
          const bend = backwards ? Math.max(80, Math.abs(y2 - y1) / 2 + 60) : Math.max(40, (x2 - x1) / 2);
          const d = backwards
            ? `M${x1} ${y1} C ${x1 + bend} ${y1 - bend}, ${x2 - bend} ${y2 - bend}, ${x2} ${y2}`
            : `M${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`;
          const count = edge.stalled ? 0 : particleCount(edge.rate);
          const duration = particleDuration(edge.rate);
          const active = (edge.rate ?? 0) > 0;
          return (
            <g key={edge.id}>
              <path d={d} className={`edge${edge.stalled ? ' stalled' : active ? ' active' : ''}`} />
              {Array.from({ length: count }, (_, index) => (
                <circle key={`${edge.id}-${count}-${index}`} className="particle" r="3.2" fill={edge.color ?? 'var(--accent)'}>
                  <animateMotion dur={`${duration}s`} begin={`${-(index * duration) / count}s`} repeatCount="indefinite" path={d} />
                </circle>
              ))}
              {edge.label ? (
                <text className="edge-label" textAnchor="middle" dy="-6">
                  <textPath href={`#label-path-${edge.id}`} startOffset="50%">
                    {edge.label}
                  </textPath>
                </text>
              ) : null}
              <path id={`label-path-${edge.id}`} d={d} fill="none" stroke="none" />
            </g>
          );
        })}
        {nodes.map((node) => {
          const w = node.w ?? W;
          const h = node.h ?? H;
          const body = (
            <g className={`node status-${node.status ?? 'UNKNOWN'}`} transform={`translate(${node.x} ${node.y})`}>
              {node.pulse ? <rect className="halo" width={w} height={h} rx="12" fill="none" stroke={node.accent ?? 'var(--accent)'} strokeWidth="1.5" /> : null}
              <rect width={w} height={h} rx="12" />
              <rect width="4" height={h - 16} x="0" y="8" rx="2" fill={node.accent ?? 'var(--accent)'} />
              <text x="14" y={node.sub ? 22 : h / 2 + 4}>
                {node.label.length > 22 ? `${node.label.slice(0, 21)}…` : node.label}
              </text>
              {node.sub ? (
                <text className="sub" x="14" y="40">
                  {node.sub}
                </text>
              ) : null}
            </g>
          );
          return node.href ? (
            <Link key={node.id} href={node.href}>
              {body}
            </Link>
          ) : (
            <g key={node.id}>{body}</g>
          );
        })}
      </svg>
    </div>
  );
}
