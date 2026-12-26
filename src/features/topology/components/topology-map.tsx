'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState, useTransition } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import type { KindRole } from '@/core/resources/kinds';
import { effectiveKind, KIND_TRAITS } from '@/core/resources/kinds';
import type { Anchor, Box, Point, Positions } from '@/core/topology/layout';
import { canvasOf, facingSides, fanOffsets, GRID, moved, route, sideX } from '@/core/topology/layout';
import type { ProjectLive, RelationLive, ResourceSummary } from '@/services/live/views';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { Chip } from '@/shared/ui/primitives';
import { ResourceMark, TechLogo, techOf, variantOf } from '@/shared/ui/tech-logos';
import { saveTopologyLayoutAction } from '../actions';

const PAD = 32;
const TOP = 48;
const GAP = 220;
const MIN_GAP = 150;
const MAX_GAP = 340;
const MIN_SCALE = 0.7;
const STACK_BELOW = 560;
const CARD_GAP = 30;
const HEAD = 58;
const MEMBER_ROW = 34;
const CHANNEL_ROW = 32;
const PORT_ROW = 28;
const DETAIL_ROW = 26;
const FOOT = 14;
const FRAME = 9;

type Tone = RelationLive['kind'] | 'stalled';
type Column = 'sources' | 'hubs' | 'services' | 'stores';

const TONES: readonly Tone[] = ['consumes', 'produces', 'calls', 'uses', 'depends', 'stalled'];
const WIDTH: Record<Column, number> = { sources: 290, hubs: 300, services: 290, stores: 270 };
const KIND_ORDER: Record<RelationLive['kind'], number> = { consumes: 0, produces: 1, calls: 2, uses: 3, depends: 4 };

interface PortRow {
  relation: RelationLive;
  dy: number;
}

interface ChannelRow {
  key: string;
  name: string;
  rate: number | null;
  dy: number;
}

interface Card extends Box {
  resource: ResourceSummary;
  role: KindRole;
  column: Column;
  members: ResourceSummary[];
  channels: ChannelRow[];
  ports: PortRow[];
  detailDy: number | null;
}

interface Arranged {
  cards: Card[];
  relations: RelationLive[];
  columns: { column: Column; x: number }[];
  size: { w: number; h: number };
}

const channelKey = (hubId: string, channel: string) => `${hubId}:${channel}`;

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, Math.max(1, max - 1))}…` : text;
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

function onChannel(relation: RelationLive): boolean {
  return (relation.kind === 'consumes' || relation.kind === 'produces') && relation.stream !== null;
}

function roleOf(resource: ResourceSummary, members: ResourceSummary[] = []): KindRole {
  const role = KIND_TRAITS[effectiveKind(resource.kind, resource.memberKind)].role;
  if (role !== 'group') return role;
  return members.some((member) => roleOf(member) === 'hub') ? 'hub' : 'service';
}

function statusTone(status: ResourceSummary['status']): 'ok' | 'warn' | 'crit' | 'idle' {
  return status === 'UP' ? 'ok' : status === 'DEGRADED' ? 'warn' : status === 'DOWN' ? 'crit' : 'idle';
}

/** Order channels the way messages travel: one a service writes into comes after the one it reads. */
function channelDepths(relations: RelationLive[]): Map<string, number> {
  const depth = new Map<string, number>();
  const channels = relations.filter(onChannel);
  for (const relation of channels) depth.set(channelKey(relation.toId, relation.stream as string), 0);
  const services = new Set(channels.map((relation) => relation.fromId));
  for (let pass = 0; pass < depth.size; pass++) {
    let changed = false;
    for (const service of services) {
      const reads = channels.filter((relation) => relation.fromId === service && relation.kind === 'consumes');
      if (!reads.length) continue;
      const inDepth = Math.min(...reads.map((relation) => depth.get(channelKey(relation.toId, relation.stream as string)) ?? 0));
      for (const relation of channels.filter((item) => item.fromId === service && item.kind === 'produces')) {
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

/**
 * The automatic layout. Members of a cluster are drawn inside the cluster's box and their
 * relations are drawn to the cluster, since a replicated stream is one stream; hubs sit in the
 * middle with their channels, services that read them on the right with one row per relation,
 * services that only publish on the left, and stores and endpoints on the far right. Roles come
 * from each kind's traits, so a new kind finds its column without changes here.
 */
function arrange(live: ProjectLive, gap: number, grouped: boolean): Arranged {
  const filled = new Set(live.resources.map((resource) => resource.stackId));
  const resources = live.resources.filter((resource) => grouped || resource.kind !== 'stack' || !filled.has(resource.id));
  const byId = new Map(resources.map((resource) => [resource.id, resource]));
  const parentOf = (resource: ResourceSummary): string | null => {
    if (resource.clusterId && byId.get(resource.clusterId)?.kind === 'cluster') return resource.clusterId;
    return grouped && resource.stackId && byId.get(resource.stackId)?.kind === 'stack' ? resource.stackId : null;
  };
  const hidden = (resource: ResourceSummary) => parentOf(resource) !== null;
  const hostOf = (id: string): string => {
    const resource = byId.get(id);
    const parent = resource ? parentOf(resource) : null;
    return parent ? hostOf(parent) : id;
  };
  const membersOf = new Map<string, ResourceSummary[]>();
  for (const resource of resources) {
    const parent = parentOf(resource);
    if (parent) membersOf.set(parent, [...(membersOf.get(parent) ?? []), resource]);
  }
  const visible = resources.filter((resource) => !hidden(resource));
  const drawn = new Set<string>();
  const relations = live.relations
    .map((relation) => ({ ...relation, fromId: hostOf(relation.fromId), toId: hostOf(relation.toId) }))
    .filter((relation) => relation.fromId !== relation.toId && byId.has(relation.fromId) && byId.has(relation.toId))
    .sort((a, b) => Number(b.stalled) - Number(a.stalled))
    .filter((relation) => {
      const key = onChannel(relation) ? relation.id : `${relation.kind}:${relation.fromId}:${relation.toId}`;
      if (drawn.has(key)) return false;
      drawn.add(key);
      return true;
    });
  const placeOf = (resource: ResourceSummary) => roleOf(resource, membersOf.get(resource.id));

  const hubs = visible.filter((resource) => placeOf(resource) === 'hub');
  const stores = visible.filter((resource) => ['store', 'endpoint', 'host'].includes(placeOf(resource)));
  const services = visible.filter((resource) => placeOf(resource) === 'service');
  const readers = new Set(relations.filter((relation) => relation.kind === 'consumes').map((relation) => relation.fromId));
  const sourceIds = new Set(hubs.length ? relations.filter((relation) => relation.kind === 'produces' && !readers.has(relation.fromId)).map((relation) => relation.fromId) : []);
  const sources = services.filter((resource) => sourceIds.has(resource.id));
  const rightServices = services.filter((resource) => !sourceIds.has(resource.id));

  const used: Column[] = [];
  if (sources.length) used.push('sources');
  if (hubs.length) used.push('hubs');
  if (rightServices.length) used.push('services');
  if (stores.length) used.push('stores');
  const xOf = new Map<Column, number>();
  let cursor = PAD;
  for (const column of used) {
    xOf.set(column, cursor);
    cursor += WIDTH[column] + gap;
  }

  const depth = channelDepths(relations);
  const order = new Map(relations.map((relation, index) => [relation.stream === null ? relation.id : channelKey(relation.toId, relation.stream), index]));
  const hubCards = new Map<string, Card>();
  const channelY = (relation: RelationLive): number | undefined => {
    if (!onChannel(relation)) return undefined;
    const hub = hubCards.get(relation.toId);
    const row = hub?.channels.find((channel) => channel.key === channelKey(relation.toId, relation.stream as string));
    return hub && row ? hub.y + row.dy : undefined;
  };
  const outgoing = (id: string) =>
    relations.filter((relation) => relation.fromId === id).sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || (channelY(a) ?? 0) - (channelY(b) ?? 0) || a.label.localeCompare(b.label));

  const build = (resource: ResourceSummary, column: Column, y: number): Card => {
    const members = membersOf.get(resource.id) ?? [];
    let dy = HEAD + (members.length ? MEMBER_ROW : 0);
    const channels: ChannelRow[] = [];
    if (column === 'hubs') {
      const names = [...new Set(relations.filter((relation) => relation.toId === resource.id && onChannel(relation)).map((relation) => relation.stream as string))].sort((a, b) => {
        const ka = channelKey(resource.id, a);
        const kb = channelKey(resource.id, b);
        return (depth.get(ka) ?? 0) - (depth.get(kb) ?? 0) || (order.get(ka) ?? 0) - (order.get(kb) ?? 0);
      });
      for (const name of names) {
        const key = channelKey(resource.id, name);
        channels.push({ key, name, rate: relations.find((relation) => relation.toId === resource.id && relation.stream === name)?.streamRate ?? null, dy: dy + CHANNEL_ROW / 2 });
        dy += CHANNEL_ROW;
      }
    }
    let detailDy: number | null = null;
    if (column === 'stores') {
      detailDy = dy + DETAIL_ROW / 2;
      dy += DETAIL_ROW;
    }
    const ports = outgoing(resource.id).map((relation) => {
      const row = { relation, dy: dy + PORT_ROW / 2 };
      dy += PORT_ROW;
      return row;
    });
    return { resource, role: placeOf(resource), column, x: xOf.get(column) ?? PAD, y, w: WIDTH[column], h: dy > HEAD ? dy + FOOT : HEAD, members, channels, ports, detailDy };
  };

  let hubY = TOP;
  for (const resource of hubs) {
    const card = build(resource, 'hubs', hubY);
    hubCards.set(resource.id, card);
    hubY += card.h + CARD_GAP;
  }
  const anchorOf = (resource: ResourceSummary) => {
    const own = relations.filter((relation) => relation.fromId === resource.id);
    const reads = own.filter((relation) => relation.kind === 'consumes');
    const ys = (reads.length ? reads : own).map(channelY).filter((value): value is number => value !== undefined);
    return ys.length ? ys.reduce((sum, value) => sum + value, 0) / ys.length : Number.MAX_SAFE_INTEGER;
  };
  const stack = (list: ResourceSummary[], column: Column, anchor: (resource: ResourceSummary) => number): Card[] => {
    let y = TOP;
    return [...list]
      .sort((a, b) => anchor(a) - anchor(b) || a.name.localeCompare(b.name))
      .map((resource) => {
        const card = build(resource, column, y);
        y += card.h + CARD_GAP;
        return card;
      });
  };
  const sourceCards = stack(sources, 'sources', anchorOf);
  const serviceCards = stack(rightServices, 'services', anchorOf);
  const callers = new Map<string, number[]>();
  for (const card of [...sourceCards, ...serviceCards, ...hubCards.values()]) {
    for (const port of card.ports) if (!onChannel(port.relation)) callers.set(port.relation.toId, [...(callers.get(port.relation.toId) ?? []), card.y + port.dy]);
  }
  const storeCards = stack(stores, 'stores', (resource) => {
    const ys = callers.get(resource.id);
    return ys?.length ? ys.reduce((sum, value) => sum + value, 0) / ys.length : Number.MAX_SAFE_INTEGER;
  });

  const groups = [[...hubCards.values()], sourceCards, serviceCards, storeCards];
  const bottom = (cards: Card[]) => (cards.length ? Math.max(...cards.map((card) => card.y + card.h)) : TOP);
  const contentH = Math.max(...groups.map(bottom));
  for (const cards of groups) {
    const shift = Math.max(0, (contentH - bottom(cards)) / 2);
    for (const card of cards) card.y += shift;
  }
  return {
    cards: groups.flat(),
    relations,
    columns: used.map((column) => ({ column, x: xOf.get(column) ?? PAD })),
    size: { w: cursor - gap + PAD, h: contentH + PAD },
  };
}

function useSubtitle() {
  const t = useTranslator();
  const format = useFormat();
  return (resource: ResourceSummary): string => {
    const head = resource.headline;
    const n = (key: string) => (typeof head[key] === 'number' ? (head[key] as number) : null);
    switch (resource.kind) {
      case 'nats':
        return t('topology.natsSub', { rate: format.rate(n('inRate')), backlog: format.compact(n('backlog')) });
      case 'worker':
        return t('topology.workerSub', { instances: format.number(n('instances')), rate: format.rate(n('ackRate')) });
      case 'api':
        if (n('requestRate') === null) {
          return head.healthUp === 0 ? t('topology.endpointDown') : t('topology.apiSubHealth', { instances: format.number(n('instances')), latency: format.number(n('healthLatencyMs')) });
        }
        return t('topology.apiSub', { instances: format.number(n('instances')), rate: format.rate(n('requestRate')), p95: format.number(n('p95')) });
      case 'redis':
        return t('topology.redisSub', { rate: format.rate(n('opsRate')), memory: format.percent(n('memPct'), 0), hits: format.percent(n('hitRatio'), 0) });
      case 'postgres':
        return t('topology.postgresSub', { tps: format.rate(n('tps')), connections: format.percent(n('connectionsPct') === null ? null : (n('connectionsPct') as number) / 100, 0), hits: format.percent(n('cacheHit'), 1) });
      case 'clickhouse':
        return t('topology.clickhouseSub', { queries: format.rate(n('queryRate')), rows: format.rate(n('insertedRowsRate')) });
      case 'cluster':
        return t('topology.clusterSub', { up: format.number(n('up')), size: format.number(n('size')), rate: format.rate(n('inRate')) });
      case 'machine':
        return t('topology.machineSub', { cpu: format.percent(n('cpuPct') === null ? null : (n('cpuPct') as number) / 100, 0), memory: format.percent(n('memPct') === null ? null : (n('memPct') as number) / 100, 0), containers: format.number(n('containers')) });
      case 'webapp':
        if (head.up === 0) return t('topology.endpointDown');
        return n('pages') === null ? '' : t('topology.webappSub', { latency: format.number(n('latencyMs')), open: format.number((n('pages') as number) - (n('pagesDown') ?? 0)), pages: format.number(n('pages')) });
      case 'proxy':
        if (n('requestRate') !== null) return n('errorPct') === null ? format.rate(n('requestRate')) : t('topology.proxySub', { rate: format.rate(n('requestRate')), errors: format.percent((n('errorPct') as number) / 100, 1) });
        return n('sites') ? t('topology.proxySites', { open: format.number((n('sites') as number) - (n('sitesDown') ?? 0)), sites: format.number(n('sites')) }) : '';
      case 'zitadel':
        if (n('latencyMs') === null) return t('topology.endpointDown');
        return n('logins') === null ? `${format.number(n('latencyMs'))} ms` : t('topology.zitadelSub', { latency: format.number(n('latencyMs')), logins: format.number(n('logins')), failed: format.number(n('loginsFailed')) });
      case 'stack':
        return n('size') === null ? '' : t('topology.stackSub', { up: format.number(n('up') ?? 0), size: format.number(n('size')) });
      case 'endpoint':
        return head.up === 1 ? t('topology.endpointSub', { latency: format.number(n('latencyMs')), status: String(head.statusCode ?? 'tcp') }) : t('topology.endpointDown');
      default:
        return '';
    }
  };
}

function relationWord(relation: RelationLive, t: ReturnType<typeof useTranslator>): string {
  switch (relation.kind) {
    case 'consumes':
      return t('topology.reads');
    case 'produces':
      return t('topology.publishes');
    case 'uses':
      return t('topology.uses');
    case 'depends':
      return t('topology.depends');
    default:
      return t('topology.calls');
  }
}

function detailOf(resource: ResourceSummary): string {
  const head = resource.headline;
  if (head.target) return String(head.target);
  if (head.version) return `${resource.kind === 'redis' ? 'Redis' : resource.kind === 'clickhouse' ? 'ClickHouse' : resource.kind === 'postgres' ? 'PostgreSQL' : ''} ${String(head.version)}`.trim();
  return '';
}

function MemberChips({ members }: { members: ResourceSummary[] }) {
  if (!members.length) return null;
  return (
    <div className="topo-members">
      {members.map((member) => (
        <span key={member.id} className={cn('chip', statusTone(member.status) === 'idle' ? '' : statusTone(member.status))}>
          {member.name}
        </span>
      ))}
    </div>
  );
}

function PortList({ ports, names }: { ports: PortRow[]; names: Map<string, string> }) {
  const t = useTranslator();
  const format = useFormat();
  if (!ports.length) return null;
  return (
    <div className="topo-rows">
      {ports.map(({ relation }) => (
        <div key={relation.id} className={`topo-row is-${toneOf(relation)}`} title={relation.label}>
          <span className="topo-kind">{relationWord(relation, t)}</span>
          <span className="mono trunc grow">{relation.stream ?? names.get(relation.toId) ?? relation.label}</span>
          <span className="mono muted">{onChannel(relation) ? format.rate(relation.rate) : ''}</span>
        </div>
      ))}
    </div>
  );
}

/**
 * The live map. Boxes sit where the automatic layout puts them unless someone arranged them by
 * hand; arranging moves boxes on an 8-pixel grid (by mouse, touch or arrow keys) and saving
 * keeps the positions for the whole project. Lines leave from the side of a box that faces the
 * other end, so they stay untangled wherever the boxes are.
 */
export function TopologyMap({ live, slug, projectId, layout, canArrange }: { live: ProjectLive; slug: string; projectId: string; layout: Positions; canArrange: boolean }) {
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const subtitle = useSubtitle();
  const uid = useId().replace(/:/g, '');
  const [focus, setFocus] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [grouped, setGrouped] = useState(true);
  const [positions, setPositions] = useState<Positions>(layout);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const drag = useRef<{ id: string; pointer: number; startX: number; startY: number; origin: Point } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState<number | null>(null);
  useEffect(() => {
    if (!box.current) return;
    const observer = new ResizeObserver((entries) => setAvailable(entries[0].contentRect.width));
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);

  if (!live.resources.length) return <div className="empty small">{t('topology.empty')}</div>;

  const names = new Map(live.resources.map((resource) => [resource.id, resource.name]));
  const preliminary = arrange(live, GAP, grouped);
  const gapCount = Math.max(1, preliminary.columns.length - 1);
  const cardsWidth = preliminary.columns.reduce((sum, item) => sum + WIDTH[item.column], 0) + PAD * 2;
  const gap = available ? Math.max(MIN_GAP, Math.min(MAX_GAP, Math.floor((available - cardsWidth) / gapCount))) : GAP;
  const arranged = gap === GAP ? preliminary : arrange(live, gap, grouped);
  const cards = arranged.cards.map((card) => (positions[card.resource.id] ? { ...card, ...positions[card.resource.id] } : card));
  const byId = new Map(cards.map((card) => [card.resource.id, card]));
  const size = canvasOf(cards, PAD, arranged.size);
  const shown = available ? Math.max(Math.min(Math.floor(available), size.w), Math.round(size.w * MIN_SCALE)) : size.w;
  const scale = size.w / shown;
  const custom = Object.keys(layout).length > 0;
  const grouping = live.resources.some((resource) => resource.stackId !== null) ? (
    <button type="button" className="btn btn-sm" aria-pressed={!grouped} onClick={() => setGrouped((current) => !current)}>
      <Icon name="stack" size={13} />
      {t(grouped ? 'topology.openGroups' : 'topology.closeGroups')}
    </button>
  ) : null;

  if (available !== null && available < STACK_BELOW) {
    const section = (title: string, column: Column, render: (card: Card) => ReactNode) => {
      const list = arranged.cards.filter((card) => card.column === column);
      return list.length ? (
        <>
          <div className="eyebrow">{title}</div>
          {list.map((card) => (
            <Link key={card.resource.id} href={`/p/${slug}/resources/${card.resource.id}`} className={cn('topo-tile', `status-${card.resource.status}`, card.members.length > 0 && 'is-cluster')}>
              <div className="topo-tile-head">
                <span className={cn('dot', statusTone(card.resource.status))} />
                <ResourceMark kind={card.resource.kind} platform={card.resource.headline.platform as string | null | undefined} memberKind={card.resource.memberKind} variant={variantOf(card.resource.headline)} size={15} />
                <b className="trunc">{card.resource.name}</b>
              </div>
              <div className="xs faint mono">{subtitle(card.resource)}</div>
              <MemberChips members={card.members} />
              {render(card)}
            </Link>
          ))}
        </>
      ) : null;
    };
    return (
      <div ref={box} className="topo-measure">
        {grouping ? <div className="topo-toolbar">{grouping}</div> : null}
        <div className="topo-stack">
          {section(t('topology.col.sources'), 'sources', (card) => <PortList ports={card.ports} names={names} />)}
          {section(t('topology.col.hubs'), 'hubs', (card) => (
            <div className="topo-rows">
              {card.channels.map((row) => (
                <div key={row.key} className="topo-row">
                  <span className="mono trunc">{row.name}</span>
                  <span className="mono muted">{format.rate(row.rate)}</span>
                </div>
              ))}
              <PortList ports={card.ports} names={names} />
            </div>
          ))}
          {section(t('topology.col.services'), 'services', (card) => <PortList ports={card.ports} names={names} />)}
          {section(t('topology.col.endpoints'), 'stores', (card) => (
            <>
              <div className="xs mono trunc muted">{detailOf(card.resource)}</div>
              <PortList ports={card.ports} names={names} />
            </>
          ))}
        </div>
      </div>
    );
  }

  const related = (relation: RelationLive) =>
    focus === null || focus === relation.id || focus === relation.fromId || focus === relation.toId || (relation.stream !== null && focus === channelKey(relation.toId, relation.stream));

  interface EdgeSpec {
    relation: RelationLive;
    from: Anchor;
    to: Anchor;
    key: string;
  }
  const specs: EdgeSpec[] = [];
  const portSide = new Map<string, Anchor['side']>();
  const channelSides = new Set<string>();
  for (const card of cards) {
    for (const port of card.ports) {
      const relation = port.relation;
      const target = byId.get(relation.toId);
      if (!target) continue;
      const sides = facingSides(card, target);
      const channel = onChannel(relation) ? target.channels.find((row) => row.key === channelKey(target.resource.id, relation.stream as string)) : undefined;
      const targetY = target.y + (channel ? channel.dy : HEAD / 2);
      portSide.set(relation.id, sides.from);
      if (channel) channelSides.add(`${channel.key}:${sides.to}`);
      specs.push({
        relation,
        from: { x: sideX(card, sides.from), y: card.y + port.dy, side: sides.from },
        to: { x: sideX(target, sides.to), y: targetY, side: sides.to },
        key: `${target.resource.id}:${channel?.key ?? 'head'}:${sides.to}`,
      });
    }
  }
  const byKey = new Map<string, EdgeSpec[]>();
  for (const spec of specs) byKey.set(spec.key, [...(byKey.get(spec.key) ?? []), spec]);
  for (const list of byKey.values()) {
    const offsets = fanOffsets(list.length);
    list.sort((a, b) => a.from.y - b.from.y).forEach((spec, index) => (spec.to = { ...spec.to, y: spec.to.y + offsets[index] }));
  }

  const edges = specs.map((spec) => {
    const relation = spec.relation;
    const d = relation.kind === 'consumes' ? route(spec.to, spec.from) : route(spec.from, spec.to);
    const tone = toneOf(relation);
    const active = onChannel(relation) ? (relation.rate ?? 0) > 0 : !relation.stalled;
    const { count, duration } = relation.stalled || !onChannel(relation) ? { count: 0, duration: 0 } : particles(relation.rate);
    return (
      <g
        key={relation.id}
        className={cn('topo-edge', `is-${tone}`, !active && 'is-idle', focus !== null && (related(relation) ? 'is-related' : 'is-dim'))}
        onMouseEnter={() => setFocus(relation.id)}
        onMouseLeave={() => setFocus(null)}
      >
        <title>{onChannel(relation) ? `${relation.label} · ${format.rate(relation.rate)}` : `${names.get(relation.fromId) ?? ''} → ${names.get(relation.toId) ?? ''}${relation.label ? ` · ${relation.label}` : ''}`}</title>
        <path className="hit" d={d} />
        <path className="line" d={d} markerEnd={`url(#${uid}-${tone})`} />
        {Array.from({ length: count }, (_, index) => (
          <circle key={`${count}-${index}`} className="dot" r="3">
            <animateMotion dur={`${duration}s`} begin={`${-(index * duration) / count}s`} repeatCount="indefinite" path={d} />
          </circle>
        ))}
      </g>
    );
  });

  const startDrag = (event: ReactPointerEvent<SVGGElement>, card: Card) => {
    if (!editing || event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.ownerSVGElement?.setPointerCapture(event.pointerId);
    drag.current = { id: card.resource.id, pointer: event.pointerId, startX: event.clientX, startY: event.clientY, origin: { x: card.x, y: card.y } };
    setFocus(card.resource.id);
  };
  const onMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    const current = drag.current;
    if (!current || current.pointer !== event.pointerId) return;
    const next = moved(current.origin, (event.clientX - current.startX) * scale, (event.clientY - current.startY) * scale);
    setPositions((previous) => ({ ...previous, [current.id]: next }));
  };
  const endDrag = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (drag.current?.pointer !== event.pointerId) return;
    drag.current = null;
    setFocus(null);
  };
  const nudge = (event: ReactKeyboardEvent<SVGGElement>, card: Card) => {
    if (!editing) return;
    const step = GRID * (event.shiftKey ? 4 : 1);
    const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
    if (!delta) return;
    event.preventDefault();
    setPositions((previous) => ({ ...previous, [card.resource.id]: moved({ x: card.x, y: card.y }, delta[0], delta[1]) }));
  };

  const cardBody = (card: Card) => {
    const tech = techOf(card.resource.kind, card.resource.headline.platform as string | null | undefined, card.resource.memberKind, variantOf(card.resource.headline));
    const stacked = card.resource.kind === 'stack';
    const cluster = card.resource.kind === 'cluster' || stacked;
    const tagWidth = stacked ? 84 : 64;
    const pillGap = 6;
    const maxPills = Math.max(1, Math.floor((card.w - 24 + pillGap) / (72 + pillGap)));
    const overflow = card.members.length > maxPills ? card.members.length - (maxPills - 1) : 0;
    const pills = overflow ? card.members.slice(0, maxPills - 1) : card.members;
    const slots = pills.length + (overflow ? 1 : 0);
    const pillW = slots ? Math.min(132, (card.w - 24 - pillGap * (slots - 1)) / slots) : 0;
    return (
      <g className={cn('topo-card', `status-${card.resource.status}`, cluster && 'is-cluster', focus === card.resource.id && 'is-focus', editing && 'is-draggable')} transform={`translate(${card.x} ${card.y})`}>
        {cluster ? <rect className="cluster-frame" x={-FRAME} y={-FRAME} width={card.w + FRAME * 2} height={card.h + FRAME * 2} rx="18" /> : null}
        <rect className="card" width={card.w} height={card.h} rx="14" />
        <circle className={`status status-${card.resource.status}`} cx="18" cy="22" r="5" />
        <text className="name" x="32" y="27">
          {clip(card.resource.name, stacked ? 15 : cluster ? 18 : 24)}
        </text>
        <text className="sub" x="18" y="45">
          {clip(subtitle(card.resource), 40)}
        </text>
        {cluster ? (
          <g transform={`translate(${card.w - tagWidth - (tech ? 40 : 10)} 12)`}>
            <rect className="cluster-tag" width={tagWidth} height="18" rx="9" />
            <text className="cluster-tag-text" x={tagWidth / 2} y="13" textAnchor="middle">
              {t(stacked ? 'topology.stackTag' : 'topology.clusterTag')}
            </text>
          </g>
        ) : null}
        {tech ? <TechLogo tech={tech} size={18} x={card.w - 30} y={12} /> : null}
        {pills.map((member, index) => {
          const x = 12 + index * (pillW + pillGap);
          return (
            <g key={member.id} className={cn('member-pill', `status-${member.status}`)} transform={`translate(${x} ${HEAD + 4})`}>
              <title>{member.name}</title>
              <rect width={pillW} height="22" rx="11" />
              <circle className={`status status-${member.status}`} cx="11" cy="11" r="3.5" />
              <text x="20" y="15">
                {clip(member.name, Math.max(3, Math.floor((pillW - 26) / 6.4)))}
              </text>
            </g>
          );
        })}
        {overflow ? (
          <g className="member-pill" transform={`translate(${12 + pills.length * (pillW + pillGap)} ${HEAD + 4})`}>
            <rect width={pillW} height="22" rx="11" />
            <text x={pillW / 2} y="15" textAnchor="middle">{`+${overflow}`}</text>
          </g>
        ) : null}
        {card.channels.map((row) => (
          <g key={row.key} className={cn('stream-row', focus === row.key && 'is-focus')} onMouseEnter={() => setFocus(row.key)} onMouseLeave={() => setFocus(card.resource.id)}>
            <rect className="row-bg" x="8" y={row.dy - CHANNEL_ROW / 2 + 2} width={card.w - 16} height={CHANNEL_ROW - 4} rx="8" />
            <text className="row-name" x="18" y={row.dy + 4}>
              {clip(row.name, 24)}
            </text>
            <text className="row-rate" x={card.w - 18} y={row.dy + 4} textAnchor="end">
              {format.rate(row.rate)}
            </text>
            {channelSides.has(`${row.key}:left`) ? <circle className="port" cx="0" cy={row.dy} r="3.5" /> : null}
            {channelSides.has(`${row.key}:right`) ? <circle className="port" cx={card.w} cy={row.dy} r="3.5" /> : null}
          </g>
        ))}
        {card.detailDy !== null ? (
          <text className="row-name" x="18" y={card.detailDy + 4}>
            {clip(detailOf(card.resource), 34)}
          </text>
        ) : null}
        {card.ports.map((port) => {
          const relation = port.relation;
          const side = portSide.get(relation.id) ?? 'right';
          return (
            <g key={relation.id} className={`port-row is-${toneOf(relation)}`}>
              <title>{onChannel(relation) ? `${relation.label} · ${format.rate(relation.rate)}` : (names.get(relation.toId) ?? relation.label)}</title>
              <text className="row-kind" x="18" y={port.dy + 4}>
                {relationWord(relation, t)}
              </text>
              <text className="row-name" x="100" y={port.dy + 4}>
                {clip(relation.stream ?? names.get(relation.toId) ?? relation.label, 17)}
              </text>
              <text className="row-rate" x={card.w - 18} y={port.dy + 4} textAnchor="end">
                {onChannel(relation) ? format.rate(relation.rate) : ''}
              </text>
              <circle className="port" cx={side === 'right' ? card.w : 0} cy={port.dy} r="3.5" />
            </g>
          );
        })}
      </g>
    );
  };

  const columnTitle: Record<Column, string> = {
    sources: t('topology.col.sources'),
    hubs: t('topology.col.hubs'),
    services: t('topology.col.services'),
    stores: t('topology.col.endpoints'),
  };

  const save = () =>
    start(async () => {
      setError(null);
      const result = await saveTopologyLayoutAction(projectId, positions);
      if ('error' in result) {
        setError(t(result.error as MessageKey));
        return;
      }
      setEditing(false);
      router.refresh();
    });

  return (
    <div ref={box} className="topo-measure">
      {canArrange || grouping ? (
        <div className="topo-toolbar">
          {editing ? (
            <>
              <span className="hint grow">{t('topology.arrangeHint')}</span>
              {error ? <span className="error-text">{error}</span> : null}
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPositions({})}>
                <Icon name="refresh" size={13} />
                {t('topology.resetLayout')}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setPositions(layout);
                  setEditing(false);
                  setError(null);
                }}
              >
                {t('common.cancel')}
              </button>
              <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={save}>
                <Icon name="check" size={13} />
                {t('topology.saveLayout')}
              </button>
            </>
          ) : (
            <>
              <span className="grow" />
              {custom ? <Chip>{t('topology.layoutCustom')}</Chip> : null}
              {grouping}
              {canArrange ? (
                <button type="button" className="btn btn-sm" onClick={() => setEditing(true)}>
                  <Icon name="grip" size={13} />
                  {t('topology.arrange')}
                </button>
              ) : null}
            </>
          )}
        </div>
      ) : null}
      <div className={cn('flowmap topo', focus !== null && 'has-focus', editing && 'is-editing')}>
        <svg
          viewBox={`0 0 ${size.w} ${size.h}`}
          width={shown}
          height={Math.round((size.h * shown) / size.w)}
          role="img"
          aria-label={t('topology.map')}
          onPointerMove={onMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          <defs>
            {TONES.map((tone) => (
              <marker key={tone} id={`${uid}-${tone}`} className={`arrow is-${tone}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M0 0 L10 5 L0 10 z" />
              </marker>
            ))}
          </defs>
          {custom || editing
            ? null
            : arranged.columns.map((item) => (
                <text key={item.column} className="column-title" x={item.x} y={18}>
                  {columnTitle[item.column]}
                </text>
              ))}
          {edges}
          {cards.map((card) =>
            editing ? (
              <g
                key={card.resource.id}
                tabIndex={0}
                role="button"
                aria-label={card.resource.name}
                onPointerDown={(event) => startDrag(event, card)}
                onKeyDown={(event) => nudge(event, card)}
              >
                {cardBody(card)}
              </g>
            ) : (
              <Link key={card.resource.id} href={`/p/${slug}/resources/${card.resource.id}`} onMouseEnter={() => setFocus(card.resource.id)} onMouseLeave={() => setFocus(null)}>
                {cardBody(card)}
              </Link>
            ),
          )}
        </svg>
        <div className="legend topo-legend">
          {(['consumes', 'produces', 'calls', 'uses', 'depends', 'stalled'] as const).map((tone) => (
            <span key={tone}>
              <i className={`is-${tone}`} />
              {t(`topology.legend.${tone}`)}
            </span>
          ))}
          <span>
            <i className="is-cluster" />
            {t('topology.legend.cluster')}
          </span>
          <span className="faint">{t(editing ? 'topology.arrangeKeys' : 'topology.legend.hint')}</span>
        </div>
      </div>
    </div>
  );
}
