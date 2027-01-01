'use client';

import { useId, useMemo } from 'react';
import type { PlacedNode, PlacedSequence, SequenceMark } from '@/core/diagrams/layout';
import { labelWidth, layoutFlow, layoutSequence } from '@/core/diagrams/layout';
import type { Diagram, Flowchart, Sequence } from '@/core/diagrams/mermaid';
import { readDiagram } from '@/core/diagrams/mermaid';
import { useTranslator } from '@/shared/i18n/provider';
import { diagramFiles } from '@/shared/lib/figure-files';
import { CodeBlock } from './code-block';
import { ChartBlock } from './chart-block';
import { RichFigure } from './figure';

const LINE = 16;

function Lines({ x, y, lines, className, anchor = 'middle' }: { x: number; y: number; lines: readonly string[]; className?: string; anchor?: 'start' | 'middle' }) {
  return (
    <text className={className} x={x} textAnchor={anchor}>
      {lines.map((line, index) => (
        <tspan key={index} x={x} y={y + (index - (lines.length - 1) / 2) * LINE + 4.5}>
          {line}
        </tspan>
      ))}
    </text>
  );
}

function shapePath({ shape, x, y, w, h }: PlacedNode): string {
  const cut = Math.min(16, w / 5);
  switch (shape) {
    case 'diamond':
      return `M${x + w / 2} ${y}L${x + w} ${y + h / 2}L${x + w / 2} ${y + h}L${x} ${y + h / 2}Z`;
    case 'hexagon':
      return `M${x + cut} ${y}H${x + w - cut}L${x + w} ${y + h / 2}L${x + w - cut} ${y + h}H${x + cut}L${x} ${y + h / 2}Z`;
    case 'slant':
      return `M${x + cut} ${y}H${x + w}L${x + w - cut} ${y + h}H${x}Z`;
    case 'flag':
      return `M${x} ${y}H${x + w}V${y + h}H${x}L${x + cut} ${y + h / 2}Z`;
    case 'database':
      return `M${x} ${y + 7}A${w / 2} 7 0 0 1 ${x + w} ${y + 7}V${y + h - 7}A${w / 2} 7 0 0 1 ${x} ${y + h - 7}ZM${x} ${y + 7}A${w / 2} 7 0 0 0 ${x + w} ${y + 7}`;
    default:
      return '';
  }
}

function NodeShape({ node }: { node: PlacedNode }) {
  const { x, y, w, h, shape } = node;
  const path = shapePath(node);
  if (path) return <path d={path} />;
  if (shape === 'circle') return <circle cx={x + w / 2} cy={y + h / 2} r={w / 2} />;
  return (
    <>
      <rect x={x} y={y} width={w} height={h} rx={shape === 'stadium' ? h / 2 : shape === 'round' ? 14 : 6} />
      {shape === 'subroutine' ? <path d={`M${x + 8} ${y}V${y + h}M${x + w - 8} ${y}V${y + h}`} /> : null}
    </>
  );
}

function Heads({ id }: { id: string }) {
  return (
    <defs>
      <marker id={`${id}-arrow`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
        <path className="dg-head" d="M0 0.8L10 5L0 9.2Z" />
      </marker>
      <marker id={`${id}-circle`} viewBox="0 0 10 10" refX="5" refY="5" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse">
        <circle className="dg-head" cx="5" cy="5" r="4" />
      </marker>
      <marker id={`${id}-cross`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto">
        <path className="dg-cross" d="M1 1L9 9M9 1L1 9" />
      </marker>
      <marker id={`${id}-open`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
        <path className="dg-cross" d="M1 1L9 5L1 9" />
      </marker>
    </defs>
  );
}

const head = (id: string, kind: string) => (kind === 'none' ? undefined : `url(#${id}-${kind})`);

function FlowPicture({ chart, label }: { chart: Flowchart; label: string }) {
  const id = useId().replace(/[^\w-]/g, '');
  const placed = useMemo(() => layoutFlow(chart), [chart]);
  return (
    <svg className="dg" viewBox={`0 0 ${placed.width} ${placed.height}`} width={placed.width} height={placed.height} style={{ minWidth: Math.min(placed.width, placed.width * 0.62) }} role="img" aria-label={label}>
      <Heads id={id} />
      {placed.groups.map((group) => (
        <g key={group.id} className="dg-group">
          <rect x={group.x} y={group.y} width={group.w} height={group.h} rx={10} />
          <text x={group.x + 12} y={group.y + 19}>
            {group.title}
          </text>
        </g>
      ))}
      {placed.lines.map((line, index) => (line.style === 'none' ? null : <path key={index} className={`dg-line is-${line.style}`} d={line.d} markerStart={head(id, line.start)} markerEnd={head(id, line.end)} />))}
      {placed.nodes.map((node) => (
        <g key={node.id} className={`dg-node is-${node.shape}`}>
          <NodeShape node={node} />
          <Lines x={node.x + node.w / 2} y={node.y + node.h / 2 + (node.shape === 'database' ? 4 : 0)} lines={node.lines} />
        </g>
      ))}
      {placed.lines.map((line, index) =>
        line.label.length ? (
          <g key={index} className="dg-label">
            <rect x={line.x - labelWidth(line.label) / 2} y={line.y - (line.label.length * LINE) / 2 - 1} width={labelWidth(line.label)} height={line.label.length * LINE + 2} rx={4} />
            <Lines x={line.x} y={line.y} lines={line.label} />
          </g>
        ) : null,
      )}
    </svg>
  );
}

function SequenceMarkView({ mark, id, placed }: { mark: SequenceMark; id: string; placed: PlacedSequence }) {
  const t = useTranslator();
  if (mark.kind === 'frame')
    return (
      <g className="dg-frame">
        <rect x={mark.x} y={mark.y} width={mark.w} height={mark.h} rx={8} />
        <text x={mark.x + 10} y={mark.y + 17}>
          <tspan className="dg-frame-name">{mark.name === 'rect' ? '' : mark.name}</tspan>
          <tspan dx={6}>{mark.text}</tspan>
        </text>
      </g>
    );
  if (mark.kind === 'branch')
    return (
      <g className="dg-frame">
        <line x1={mark.x} x2={mark.x + mark.w} y1={mark.y} y2={mark.y} />
        <text x={mark.x + 10} y={mark.y + 15}>
          {mark.text || t('rich.otherwise')}
        </text>
      </g>
    );
  if (mark.kind === 'note')
    return (
      <g className="dg-note">
        <rect x={mark.x} y={mark.y} width={mark.w} height={mark.h} rx={4} />
        <Lines x={mark.x + mark.w / 2} y={mark.y + mark.h / 2} lines={mark.lines} />
      </g>
    );
  const middle = (mark.from + mark.to) / 2;
  const width = Math.min(placed.width, labelWidth(mark.label.length ? mark.label : ['']));
  const d = mark.self ? `M${mark.from} ${mark.y}H${mark.from + 34}V${mark.y + 18}H${mark.from + 3}` : `M${mark.from} ${mark.y}H${mark.to + (mark.to > mark.from ? -2 : 2)}`;
  const top = mark.y - 6 - (mark.label.length * LINE) / 2;
  return (
    <g>
      {mark.label.length ? (
        <g className="dg-label">
          {mark.self ? null : <rect x={middle - width / 2} y={top - (mark.label.length * LINE) / 2} width={width} height={mark.label.length * LINE} rx={4} />}
          <Lines x={mark.self ? mark.from + 42 : middle} y={mark.self ? mark.y + 9 : top} lines={mark.label} anchor={mark.self ? 'start' : 'middle'} />
        </g>
      ) : null}
      <path className={`dg-line is-${mark.dashed ? 'dotted' : 'solid'}`} d={d} markerEnd={head(id, mark.head)} />
      {mark.number !== null ? (
        <g className="dg-number">
          <circle cx={mark.from} cy={mark.y} r={8} />
          <text x={mark.from} y={mark.y + 3.5} textAnchor="middle">
            {mark.number}
          </text>
        </g>
      ) : null}
    </g>
  );
}

function SequencePicture({ sequence, label }: { sequence: Sequence; label: string }) {
  const id = useId().replace(/[^\w-]/g, '');
  const placed = useMemo(() => layoutSequence(sequence), [sequence]);
  return (
    <svg className="dg" viewBox={`0 0 ${placed.width} ${placed.height}`} width={placed.width} height={placed.height} style={{ minWidth: Math.min(placed.width, placed.width * 0.62) }} role="img" aria-label={label}>
      <Heads id={id} />
      {placed.marks.map((mark, index) => (mark.kind === 'frame' ? <SequenceMarkView key={index} mark={mark} id={id} placed={placed} /> : null))}
      {placed.columns.map((column) => (
        <line key={column.id} className="dg-life" x1={column.x} x2={column.x} y1={placed.head} y2={placed.bottom} />
      ))}
      {placed.columns.map((column) => (
        <g key={column.id} className={`dg-node is-${column.actor ? 'stadium' : 'box'}`}>
          <rect x={column.x - column.w / 2} y={1} width={column.w} height={placed.head - 2} rx={column.actor ? (placed.head - 2) / 2 : 6} />
          <Lines x={column.x} y={placed.head / 2} lines={column.lines} />
        </g>
      ))}
      {placed.marks.map((mark, index) => (mark.kind === 'frame' ? null : <SequenceMarkView key={index} mark={mark} id={id} placed={placed} />))}
    </svg>
  );
}

function Picture({ diagram, label }: { diagram: Exclude<Diagram, { kind: 'pie' }>; label: string }) {
  return <div className="dg-frame-view">{diagram.kind === 'flowchart' ? <FlowPicture chart={diagram} label={label} /> : <SequencePicture sequence={diagram} label={label} />}</div>;
}

export function DiagramBlock({ source }: { source: string }) {
  const t = useTranslator();
  const diagram = useMemo(() => readDiagram(source), [source]);
  if (!diagram)
    return (
      <div className="stack-xs">
        <span className="xs muted">{t('rich.cannotDraw')}</span>
        <CodeBlock code={source} lang="mermaid" />
      </div>
    );
  if (diagram.kind === 'pie')
    return <ChartBlock spec={{ type: 'pie', title: diagram.title, unit: '', stacked: false, labels: diagram.parts.map((part) => part.label), series: [{ name: diagram.title || '1', values: diagram.parts.map((part) => part.value) }] }} source={source} lang="mermaid" />;
  const title = (diagram.kind === 'sequence' && diagram.title) || t('rich.diagram');
  return (
    <RichFigure title={title} source={source} lang="mermaid" downloads={diagramFiles(title, diagram, t)} large={<Picture diagram={diagram} label={title} />}>
      <Picture diagram={diagram} label={title} />
    </RichFigure>
  );
}
