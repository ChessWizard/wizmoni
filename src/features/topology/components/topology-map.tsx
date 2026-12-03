'use client';

import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { KindRole } from '@/core/resources/kinds';
import { KIND_ROLE } from '@/core/resources/kinds';
import type { ProjectLive, RelationLive, ResourceSummary } from '@/services/live/views';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import { ResourceMark, TechLogo, techOf } from '@/shared/ui/tech-logos';

const PAD = 24;
const TOP = 34;
const GAP = 170;
const MIN_GAP = 130;
const MAX_GAP = 300;
const MIN_SCALE = 0.72;
const STACK_BELOW = 560;
const CARD_GAP = 20;
const HUB_W = 280;
const SERVICE_W = 280;
const ENDPOINT_W = 250;
const HEAD = 54;
const CHANNEL_ROW = 32;
const PORT_ROW = 28;
const FOOT = 12;

type Tone = 'consumes' | 'produces' | 'calls' | 'uses' | 'stalled';
type Column = 'sources' | 'hubs' | 'services' | 'endpoints';

interface Port {
  relation: RelationLive;
  y: number;
  side: 'left' | 'right';
}

interface Card {
  resource: ResourceSummary;
  role: KindRole;
  column: Column;
  x: number;
  y: number;
  w: number;
  h: number;
  ports: Port[];
}

interface ChannelRow {
  key: string;
  hubId: string;
  name: string;
  rate: number | null;
  y: number;
}

const channelKey = (hubId: string, channel: string) => `${hubId}:${channel}`;

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function curve(x1: number, y1: number, x2: number, y2: number): string {
  const c = Math.max(40, Math.abs(x2 - x1) * 0.5) * Math.sign(x2 - x1 || 1);
  return `M${x1} ${y1} C ${x1 + c} ${y1}, ${x2 - c} ${y2}, ${x2} ${y2}`;
}

function loop(x1: number, y1: number, x2: number, y2: number): string {
  const out = Math.max(x1, x2) + 60;
  return `M${x1} ${y1} C ${out} ${y1}, ${out} ${y2}, ${x2} ${y2}`;
}

function particles(rate: number | null): { count: number; duration: number } {
  if (!rate || rate <= 0) return { count: 0, duration: 0 };
  return {
    count: Math.max(1, Math.min(5, Math.ceil(Math.log10(rate + 1) * 1.8))),
    duration: Math.max(1.4, Math.min(6, 8 / Math.log2(rate + 2))),
  };
}

function toneOf(relation: RelationLive): Tone {
  return relation.stalled ? 'stalled' : relation.kind;
}

/** Order channels the way messages travel: one a service writes into comes after the one it reads. */
function channelDepths(relations: RelationLive[]): Map<string, number> {
  const depth = new Map<string, number>();
  const onChannels = relations.filter((relation) => relation.stream !== null);
  for (const relation of onChannels) depth.set(channelKey(relation.toId, relation.stream as string), 0);
  const services = new Set(onChannels.map((relation) => relation.fromId));
  for (let pass = 0; pass < depth.size; pass++) {
    let changed = false;
    for (const service of services) {
      const reads = onChannels.filter((relation) => relation.fromId === service && relation.kind === 'consumes');
      if (!reads.length) continue;
      const inDepth = Math.min(...reads.map((relation) => depth.get(channelKey(relation.toId, relation.stream as string)) ?? 0));
      for (const relation of onChannels.filter((item) => item.fromId === service && item.kind === 'produces')) {
        const key = channelKey(relation.toId, relation.stream as string);
        if ((depth.get(key) ?? 0) < inDepth + 1) {
          depth.set(key, inDepth + 1);
          changed = true;
        }
      }
    }
    if (!changed) break;
  }
  return depth;
}

function useSubtitle() {
  const t = useTranslator();
  const format = useFormat();
  return (resource: ResourceSummary): string => {
    const head = resource.headline;
    switch (resource.kind) {
      case 'nats':
        return t('topology.natsSub', { rate: format.rate(head.inRate as number | null), backlog: format.compact(head.backlog as number | null) });
      case 'worker':
        return t('topology.workerSub', { instances: format.number(head.instances as number | null), rate: format.rate(head.ackRate as number | null) });
      case 'api':
        if (head.requestRate === null || head.requestRate === undefined) {
          return head.healthUp === 0 ? t('topology.endpointDown') : t('topology.apiSubHealth', { instances: format.number(head.instances as number | null), latency: format.number(head.healthLatencyMs as number | null) });
        }
        return t('topology.apiSub', {
          instances: format.number(head.instances as number | null),
          rate: format.rate(head.requestRate as number | null),
          p95: format.number(head.p95 as number | null),
        });
      case 'redis':
        return t('topology.redisSub', {
          rate: format.rate(head.opsRate as number | null),
          memory: format.percent(head.memPct as number | null, 0),
          hits: format.percent(head.hitRatio as number | null, 0),
        });
      case 'endpoint':
        return head.up === 1
          ? t('topology.endpointSub', { latency: format.number(head.latencyMs as number | null), status: String(head.statusCode ?? 'tcp') })
          : t('topology.endpointDown');
      default:
        return '';
    }
  };
}

function relationWord(relation: RelationLive, t: ReturnType<typeof useTranslator>): string {
  if (relation.kind === 'consumes') return t('topology.reads');
  if (relation.kind === 'produces') return t('topology.publishes');
  return relation.kind === 'uses' ? t('topology.uses') : t('topology.calls');
}

/** Calls and uses point at another resource rather than at a channel on a hub. */
function pointsAtResource(relation: RelationLive): boolean {
  return relation.kind === 'calls' || relation.kind === 'uses';
}

function PortList({ ports, names }: { ports: Port[]; names: Map<string, string> }) {
  const t = useTranslator();
  const format = useFormat();
  if (!ports.length) return null;
  return (
    <div className="topo-rows">
      {ports.map(({ relation }) => (
        <div key={relation.id} className={`topo-row is-${toneOf(relation)}`} title={relation.label}>
          <span className="topo-kind">{relationWord(relation, t)}</span>
          <span className="mono trunc grow">{relation.stream ?? names.get(relation.toId) ?? relation.label}</span>
          <span className="mono muted">{pointsAtResource(relation) ? '' : format.rate(relation.rate)}</span>
        </div>
      ))}
    </div>
  );
}

/**
 * Resources placed by role, not by name: hubs in the middle with the channels the project
 * uses, the services that read them on the right with one row per relation, services that
 * only publish on the left, and the endpoints services call on the far right. Every line
 * ends at the row that explains it, so the map reads without labels on the lines; a new
 * kind of resource takes its place through its role.
 */
export function TopologyMap({ live, slug }: { live: ProjectLive; slug: string }) {
  const t = useTranslator();
  const format = useFormat();
  const subtitle = useSubtitle();
  const uid = useId().replace(/:/g, '');
  const [focus, setFocus] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState<number | null>(null);
  useEffect(() => {
    if (!box.current) return;
    const observer = new ResizeObserver((entries) => setAvailable(entries[0].contentRect.width));
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);

  if (!live.resources.length) return <div className="empty small">{t('topology.empty')}</div>;

  const relations = live.relations;
  const names = new Map(live.resources.map((resource) => [resource.id, resource.name]));
  const roleOf = (resource: ResourceSummary): KindRole => KIND_ROLE[resource.kind];
  const hubs = live.resources.filter((resource) => roleOf(resource) === 'hub');
  const endpoints = live.resources.filter((resource) => roleOf(resource) === 'endpoint' || roleOf(resource) === 'store');
  const consumers = new Set(relations.filter((relation) => relation.kind === 'consumes').map((relation) => relation.fromId));
  const sourceIds = new Set(
    hubs.length ? relations.filter((relation) => relation.kind === 'produces' && !consumers.has(relation.fromId)).map((relation) => relation.fromId) : [],
  );
  const services = live.resources.filter((resource) => roleOf(resource) === 'service');
  const sources = services.filter((resource) => sourceIds.has(resource.id));
  const rightServices = services.filter((resource) => !sourceIds.has(resource.id));

  const columns: { column: Column; width: number }[] = [];
  if (sources.length) columns.push({ column: 'sources', width: SERVICE_W });
  if (hubs.length) columns.push({ column: 'hubs', width: HUB_W });
  if (rightServices.length) columns.push({ column: 'services', width: SERVICE_W });
  if (endpoints.length) columns.push({ column: 'endpoints', width: ENDPOINT_W });
  const cardsWidth = columns.reduce((sum, item) => sum + item.width, 0) + PAD * 2;
  const gapCount = Math.max(1, columns.length - 1);
  const gap = available ? Math.max(MIN_GAP, Math.min(MAX_GAP, Math.floor((available - cardsWidth) / gapCount))) : GAP;
  const xOf = new Map<Column, number>();
  let cursor = PAD;
  for (const item of columns) {
    xOf.set(item.column, cursor);
    cursor += item.width + gap;
  }
  const width = cursor - gap + PAD;

  const depth = channelDepths(relations);
  const order = new Map(relations.map((relation, index) => [relation.stream === null ? relation.id : channelKey(relation.toId, relation.stream), index]));
  const rows = new Map<string, ChannelRow>();
  const hubCards: Card[] = [];
  let hubBottom = TOP;
  for (const resource of hubs) {
    const channels = [...new Set(relations.filter((relation) => relation.toId === resource.id && relation.stream !== null).map((relation) => relation.stream as string))].sort((a, b) => {
      const ka = channelKey(resource.id, a);
      const kb = channelKey(resource.id, b);
      return (depth.get(ka) ?? 0) - (depth.get(kb) ?? 0) || (order.get(ka) ?? 0) - (order.get(kb) ?? 0);
    });
    const h = HEAD + channels.length * CHANNEL_ROW + (channels.length ? FOOT : 0);
    const card: Card = { resource, role: 'hub', column: 'hubs', x: xOf.get('hubs') ?? PAD, y: hubBottom, w: HUB_W, h, ports: [] };
    channels.forEach((name, index) => {
      const key = channelKey(resource.id, name);
      const rate = relations.find((relation) => relation.toId === resource.id && relation.stream === name)?.streamRate ?? null;
      rows.set(key, { key, hubId: resource.id, name, rate, y: card.y + HEAD + index * CHANNEL_ROW + CHANNEL_ROW / 2 });
    });
    hubCards.push(card);
    hubBottom += h + CARD_GAP;
  }

  const rowY = (relation: RelationLive) => (relation.stream === null ? undefined : rows.get(channelKey(relation.toId, relation.stream))?.y);
  const kindOrder: Record<RelationLive['kind'], number> = { consumes: 0, produces: 1, calls: 2, uses: 3 };
  const portsOf = (resource: ResourceSummary) =>
    relations.filter((relation) => relation.fromId === resource.id).sort((a, b) => kindOrder[a.kind] - kindOrder[b.kind] || (rowY(a) ?? 0) - (rowY(b) ?? 0));
  const anchorOf = (resource: ResourceSummary) => {
    const own = portsOf(resource);
    const reads = own.filter((relation) => relation.kind === 'consumes');
    const pick = (reads.length ? reads : own).map(rowY).filter((value): value is number => value !== undefined);
    return pick.length ? pick.reduce((sum, y) => sum + y, 0) / pick.length : Number.MAX_SAFE_INTEGER;
  };

  const stack = (list: ResourceSummary[], column: Column, w: number, anchor: (resource: ResourceSummary) => number): Card[] => {
    let y = TOP;
    return [...list]
      .sort((a, b) => anchor(a) - anchor(b) || a.name.localeCompare(b.name))
      .map((resource) => {
        const own = column === 'endpoints' ? [] : portsOf(resource);
        const rowsHigh = column === 'endpoints' ? 1 : own.length;
        const h = HEAD + rowsHigh * PORT_ROW + (rowsHigh ? FOOT : 0);
        const card: Card = {
          resource,
          role: roleOf(resource),
          column,
          x: xOf.get(column) ?? PAD,
          y,
          w,
          h,
          ports: own.map((relation, index) => ({
            relation,
            y: y + HEAD + index * PORT_ROW + PORT_ROW / 2,
            side: pointsAtResource(relation) || column === 'sources' ? 'right' : 'left',
          })),
        };
        y += h + CARD_GAP;
        return card;
      });
  };
  const sourceCards = stack(sources, 'sources', SERVICE_W, anchorOf);
  const serviceCards = stack(rightServices, 'services', SERVICE_W, anchorOf);
  const callerY = new Map<string, number[]>();
  for (const card of [...sourceCards, ...serviceCards]) {
    for (const port of card.ports) if (pointsAtResource(port.relation)) callerY.set(port.relation.toId, [...(callerY.get(port.relation.toId) ?? []), port.y]);
  }
  const endpointCards = stack(endpoints, 'endpoints', ENDPOINT_W, (resource) => {
    const ys = callerY.get(resource.id);
    return ys?.length ? ys.reduce((sum, y) => sum + y, 0) / ys.length : Number.MAX_SAFE_INTEGER;
  });

  const bottom = (cards: Card[]) => (cards.length ? Math.max(...cards.map((card) => card.y + card.h)) : TOP);
  const contentH = Math.max(bottom(hubCards), bottom(sourceCards), bottom(serviceCards), bottom(endpointCards));
  const centre = (cards: Card[]) => {
    const shift = Math.max(0, (contentH - bottom(cards)) / 2);
    for (const card of cards) {
      card.y += shift;
      for (const port of card.ports) port.y += shift;
    }
    return shift;
  };
  const hubShift = centre(hubCards);
  for (const row of rows.values()) row.y += hubShift;
  centre(sourceCards);
  centre(serviceCards);
  centre(endpointCards);
  const height = contentH + PAD;
  const shown = available ? Math.max(Math.min(Math.floor(available), width), Math.round(width * MIN_SCALE)) : width;
  const allCards = [...hubCards, ...sourceCards, ...serviceCards, ...endpointCards];
  const cardById = new Map(allCards.map((card) => [card.resource.id, card]));

  if (available !== null && available < STACK_BELOW) {
    const tile = (card: Card, body: ReactNode) => (
      <Link key={card.resource.id} href={`/p/${slug}/resources/${card.resource.id}`} className={cn('topo-tile', `status-${card.resource.status}`)}>
        <div className="topo-tile-head">
          <span className={cn('dot', card.resource.status === 'UP' ? 'ok' : card.resource.status === 'DEGRADED' ? 'warn' : card.resource.status === 'DOWN' ? 'crit' : 'idle')} />
          <ResourceMark kind={card.resource.kind} platform={card.resource.headline.platform as string | null | undefined} size={15} />
          <b className="trunc">{card.resource.name}</b>
        </div>
        <div className="xs faint mono">{subtitle(card.resource)}</div>
        {body}
      </Link>
    );
    const section = (title: string, cards: Card[], render: (card: Card) => ReactNode) =>
      cards.length ? (
        <>
          <div className="eyebrow">{title}</div>
          {cards.map((card) => tile(card, render(card)))}
        </>
      ) : null;
    return (
      <div ref={box} className="topo-measure">
        <div className="topo-stack">
          {section(t('topology.col.sources'), sourceCards, (card) => <PortList ports={card.ports} names={names} />)}
          {section(t('topology.col.hubs'), hubCards, (card) => (
            <div className="topo-rows">
              {[...rows.values()]
                .filter((row) => row.hubId === card.resource.id)
                .map((row) => (
                  <div key={row.key} className="topo-row">
                    <span className="mono trunc">{row.name}</span>
                    <span className="mono muted">{format.rate(row.rate)}</span>
                  </div>
                ))}
            </div>
          ))}
          {section(t('topology.col.services'), serviceCards, (card) => <PortList ports={card.ports} names={names} />)}
          {section(t('topology.col.endpoints'), endpointCards, (card) => <div className="xs mono trunc muted">{String(card.resource.headline.target ?? card.resource.headline.version ?? '')}</div>)}
        </div>
      </div>
    );
  }

  const related = (relation: RelationLive) =>
    focus === null ||
    focus === relation.id ||
    focus === relation.fromId ||
    focus === relation.toId ||
    (relation.stream !== null && focus === channelKey(relation.toId, relation.stream));

  const fan = new Map<string, number>();
  const groups = new Map<string, { id: string; y: number }[]>();
  for (const card of [...sourceCards, ...serviceCards]) {
    for (const port of card.ports) {
      const key = pointsAtResource(port.relation) ? `call:${port.relation.toId}` : `${port.side}:${channelKey(port.relation.toId, port.relation.stream ?? '')}`;
      groups.set(key, [...(groups.get(key) ?? []), { id: port.relation.id, y: port.y }]);
    }
  }
  for (const list of groups.values()) {
    const step = list.length > 1 ? Math.min(7, 18 / (list.length - 1)) : 0;
    list.sort((a, b) => a.y - b.y).forEach((item, index) => fan.set(item.id, (index - (list.length - 1) / 2) * step));
  }

  const hubX = xOf.get('hubs') ?? PAD;
  const edges: ReactNode[] = [];
  for (const card of [...sourceCards, ...serviceCards]) {
    for (const port of card.ports) {
      const relation = port.relation;
      const offset = fan.get(relation.id) ?? 0;
      const portX = port.side === 'right' ? card.x + card.w : card.x;
      let d: string | null = null;
      if (pointsAtResource(relation)) {
        const target = cardById.get(relation.toId);
        if (!target) continue;
        d = target.column === 'endpoints' ? curve(portX, port.y, target.x, target.y + target.h / 2 + offset) : loop(portX, port.y, target.x + target.w, target.y + HEAD / 2 + offset);
      } else {
        const y = rowY(relation);
        if (y === undefined) continue;
        const hubSide = port.side === 'right' ? hubX : hubX + HUB_W;
        d = relation.kind === 'consumes' ? curve(hubSide, y + offset, portX, port.y) : curve(portX, port.y, hubSide, y + offset);
      }
      const tone = toneOf(relation);
      const active = pointsAtResource(relation) ? !relation.stalled : (relation.rate ?? 0) > 0;
      const { count, duration } = relation.stalled || pointsAtResource(relation) ? { count: 0, duration: 0 } : particles(relation.rate);
      edges.push(
        <g
          key={relation.id}
          className={cn('topo-edge', `is-${tone}`, !active && 'is-idle', focus !== null && (related(relation) ? 'is-related' : 'is-dim'))}
          onMouseEnter={() => setFocus(relation.id)}
          onMouseLeave={() => setFocus(null)}
        >
          <title>{pointsAtResource(relation) ? `${names.get(relation.fromId) ?? ''} → ${names.get(relation.toId) ?? ''}${relation.label ? ` · ${relation.label}` : ''}` : `${relation.label} · ${format.rate(relation.rate)}`}</title>
          <path className="hit" d={d} />
          <path className="line" d={d} markerEnd={`url(#${uid}-${tone})`} />
          {Array.from({ length: count }, (_, index) => (
            <circle key={`${count}-${index}`} className="dot" r="3">
              <animateMotion dur={`${duration}s`} begin={`${-(index * duration) / count}s`} repeatCount="indefinite" path={d} />
            </circle>
          ))}
        </g>,
      );
    }
  }

  const link = (resource: ResourceSummary, body: ReactNode) => (
    <Link key={resource.id} href={`/p/${slug}/resources/${resource.id}`} onMouseEnter={() => setFocus(resource.id)} onMouseLeave={() => setFocus(null)}>
      {body}
    </Link>
  );

  const header = (card: Card) => (
    <>
      <rect className="card" width={card.w} height={card.h} rx="14" />
      <circle className={`status status-${card.resource.status}`} cx="18" cy="22" r="5" />
      <text className="name" x="32" y="27">
        {clip(card.resource.name, 24)}
      </text>
      <text className="sub" x="18" y="44">
        {clip(subtitle(card.resource), 40)}
      </text>
      {(() => {
        const tech = techOf(card.resource.kind, card.resource.headline.platform as string | null | undefined);
        return tech ? <TechLogo tech={tech} size={18} x={card.w - 30} y={11} /> : null;
      })()}
    </>
  );

  const columnTitle: Record<Column, string> = {
    sources: t('topology.col.sources'),
    hubs: t('topology.col.hubs'),
    services: t('topology.col.services'),
    endpoints: t('topology.col.endpoints'),
  };

  return (
    <div ref={box} className="topo-measure">
      <div className={cn('flowmap topo', focus !== null && 'has-focus')}>
        <svg viewBox={`0 0 ${width} ${height}`} width={shown} height={Math.round((height * shown) / width)} role="img" aria-label={t('topology.map')}>
          <defs>
            {(['consumes', 'produces', 'calls', 'uses', 'stalled'] as const).map((tone) => (
              <marker key={tone} id={`${uid}-${tone}`} className={`arrow is-${tone}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M0 0 L10 5 L0 10 z" />
              </marker>
            ))}
          </defs>
          {columns.map((item) => (
            <text key={item.column} className="column-title" x={xOf.get(item.column)} y={16}>
              {columnTitle[item.column]}
            </text>
          ))}

          {edges}

          {hubCards.map((card) =>
            link(
              card.resource,
              <g className={cn('topo-card', `status-${card.resource.status}`, focus === card.resource.id && 'is-focus')} transform={`translate(${card.x} ${card.y})`}>
                {header(card)}
                {[...rows.values()]
                  .filter((row) => row.hubId === card.resource.id)
                  .map((row) => {
                    const y = row.y - card.y;
                    return (
                      <g key={row.key} className={cn('stream-row', focus === row.key && 'is-focus')} onMouseEnter={() => setFocus(row.key)} onMouseLeave={() => setFocus(card.resource.id)}>
                        <rect className="row-bg" x="8" y={y - CHANNEL_ROW / 2 + 2} width={card.w - 16} height={CHANNEL_ROW - 4} rx="8" />
                        <text className="row-name" x="18" y={y + 4}>
                          {clip(row.name, 22)}
                        </text>
                        <text className="row-rate" x={card.w - 18} y={y + 4} textAnchor="end">
                          {format.rate(row.rate)}
                        </text>
                        <circle className="port" cx={card.w} cy={y} r="3.5" />
                        {sourceCards.length ? <circle className="port" cx="0" cy={y} r="3.5" /> : null}
                      </g>
                    );
                  })}
              </g>,
            ),
          )}

          {[...sourceCards, ...serviceCards].map((card) =>
            link(
              card.resource,
              <g className={cn('topo-card', `status-${card.resource.status}`, focus === card.resource.id && 'is-focus')} transform={`translate(${card.x} ${card.y})`}>
                {header(card)}
                {card.ports.map((port) => {
                  const y = port.y - card.y;
                  const relation = port.relation;
                  return (
                    <g key={relation.id} className={`port-row is-${toneOf(relation)}`}>
                      <title>{pointsAtResource(relation) ? (names.get(relation.toId) ?? relation.label) : `${relation.label} · ${format.rate(relation.rate)}`}</title>
                      <text className="row-kind" x="18" y={y + 4}>
                        {relationWord(relation, t)}
                      </text>
                      <text className="row-name" x="98" y={y + 4}>
                        {clip(relation.stream ?? names.get(relation.toId) ?? relation.label, 16)}
                      </text>
                      <text className="row-rate" x={card.w - 18} y={y + 4} textAnchor="end">
                        {pointsAtResource(relation) ? '' : format.rate(relation.rate)}
                      </text>
                      <circle className="port" cx={port.side === 'right' ? card.w : 0} cy={y} r="3.5" />
                    </g>
                  );
                })}
              </g>,
            ),
          )}

          {endpointCards.map((card) =>
            link(
              card.resource,
              <g className={cn('topo-card', `status-${card.resource.status}`, focus === card.resource.id && 'is-focus')} transform={`translate(${card.x} ${card.y})`}>
                {header(card)}
                <text className="row-name" x="18" y={HEAD + PORT_ROW / 2 + 4}>
                  {clip(String(card.resource.headline.target ?? (card.resource.kind === 'redis' ? `Redis ${card.resource.headline.version ?? ''}` : '')), 32)}
                </text>
                <circle className="port" cx="0" cy={card.h / 2} r="3.5" />
              </g>,
            ),
          )}
        </svg>
        <div className="legend topo-legend">
          <span>
            <i className="is-consumes" />
            {t('topology.legend.consumes')}
          </span>
          <span>
            <i className="is-produces" />
            {t('topology.legend.produces')}
          </span>
          <span>
            <i className="is-calls" />
            {t('topology.legend.calls')}
          </span>
          <span>
            <i className="is-uses" />
            {t('topology.legend.uses')}
          </span>
          <span>
            <i className="is-stalled" />
            {t('topology.legend.stalled')}
          </span>
          <span className="faint">{t('topology.legend.hint')}</span>
        </div>
      </div>
    </div>
  );
}
