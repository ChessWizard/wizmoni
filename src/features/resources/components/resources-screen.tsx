'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useAllowed } from '@/features/access/components/access-provider';
import useSWR from 'swr';
import type { ProjectLive, ResourceSummary } from '@/services/live/views';
import type { KindSuggestion } from '@/services/resources/recognition';
import { useTranslator } from '@/shared/i18n/provider';
import { fetchJson } from '@/shared/lib/fetcher';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ResourceMark, variantOf } from '@/shared/ui/tech-logos';
import { ButtonLink, Empty, PageHead } from '@/shared/ui/primitives';
import { StatusChip, StatusDot } from '@/shared/ui/status';
import { CollectLine } from './collect-error';
import type { LookingConnection } from './discover-dialog';
import { DiscoverDialog } from './discover-dialog';
import { KindReview } from './kind-review';

interface Figure {
  label: string;
  value: string;
}

type FiguresOf = (kind: string, head: Record<string, number | string | null>) => Figure[];

function useFigures(): FiguresOf {
  const t = useTranslator();
  const format = useFormat();
  const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
  const millis = (value: number | null) => (value === null ? '—' : `${format.number(value)} ms`);
  const share = (whole: number | null, off: number | null) => (whole === null ? '—' : `${format.number(whole - (off ?? 0))}/${format.number(whole)}`);
  return (kind, head) => {
    switch (kind) {
      case 'nats':
        return [
          { label: head.pubRate === null || head.pubRate === undefined ? t('nats.kpi.clientIn') : t('nats.kpi.published'), value: format.rate(num(head.workRate)) },
          { label: t('nats.kpi.backlog'), value: format.compact(num(head.backlog)) },
          { label: t('nats.kpi.storage'), value: format.percent(num(head.storagePct), 0) },
        ];
      case 'redis':
        return [
          { label: t('redis.kpi.ops'), value: format.rate(num(head.opsRate)) },
          { label: t('redis.kpi.memory'), value: num(head.memPct) === null ? format.bytes(num(head.memUsed)) : format.percent(num(head.memPct), 0) },
          { label: t('redis.kpi.hitRatio'), value: format.percent(num(head.hitRatio), 0) },
        ];
      case 'clickhouse':
        return [
          { label: t('clickhouse.kpi.queries'), value: format.rate(num(head.queryRate)) },
          { label: t('clickhouse.kpi.inserted'), value: format.rate(num(head.insertedRowsRate)) },
          { label: t('clickhouse.kpi.memory'), value: num(head.memPct) === null ? format.bytes(num(head.bytes)) : format.percent(num(head.memPct), 0) },
        ];
      case 'postgres':
        return [
          { label: t('postgres.kpi.tps'), value: format.rate(num(head.tps)) },
          { label: t('postgres.kpi.cache'), value: format.percent(num(head.cacheHit), 1) },
          {
            label: t('postgres.kpi.connections'),
            value: num(head.connectionsPct) === null ? format.number(num(head.connections)) : `${format.number(num(head.connections))} · ${format.percent((num(head.connectionsPct) as number) / 100, 0)}`,
          },
        ];
      case 'cluster': {
        const members = num(head.size) === null ? '—' : `${format.number(num(head.up) ?? 0)}/${format.number(num(head.size))}`;
        if (head.memberKind === 'redis') {
          return [
            { label: t('cluster.kpi.members'), value: members },
            { label: t('redis.kpi.ops'), value: format.rate(num(head.workRate)) },
            { label: t('resources.card.leader'), value: head.leader ? String(head.leader) : '—' },
          ];
        }
        if (head.memberKind === 'clickhouse') {
          return [
            { label: t('cluster.kpi.members'), value: members },
            { label: t('clickhouse.kpi.queries'), value: format.rate(num(head.workRate)) },
            { label: t('clickhouse.kpi.inserted'), value: format.rate(num(head.outRate)) },
          ];
        }
        return [
          { label: t('cluster.kpi.members'), value: members },
          { label: head.pubRate === null || head.pubRate === undefined ? t('nats.kpi.clientIn') : t('nats.kpi.published'), value: format.rate(num(head.workRate)) },
          { label: t('nats.kpi.backlog'), value: format.compact(num(head.backlog)) },
        ];
      }
      case 'api':
        return [
          { label: t('api.kpi.requests'), value: num(head.requestRate) === null ? '—' : format.rate(num(head.requestRate)) },
          { label: t('api.kpi.errors'), value: num(head.errorPct) === null ? '—' : format.percent((num(head.errorPct) as number) / 100, 2) },
          {
            label: t('api.kpi.latency'),
            value: num(head.p95) === null ? (num(head.healthLatencyMs) ? `${format.number(num(head.healthLatencyMs))} ms` : '—') : `${format.number(num(head.p95))} ms`,
          },
        ];
      case 'machine':
        return [
          { label: t('machine.kpi.cpu'), value: format.percent(num(head.cpuPct) === null ? null : (num(head.cpuPct) as number) / 100, 0) },
          { label: t('machine.kpi.memory'), value: format.percent(num(head.memPct) === null ? null : (num(head.memPct) as number) / 100, 0) },
          { label: t('machine.kpi.disk'), value: format.percent(num(head.diskPct) === null ? null : (num(head.diskPct) as number) / 100, 0) },
        ];
      case 'endpoint':
        return [
          { label: t('endpoint.kpi.latency'), value: num(head.latencyMs) === null ? '—' : `${format.number(num(head.latencyMs))} ms` },
          { label: t('endpoint.kpi.status'), value: String(head.statusCode ?? (head.up === 1 ? 'tcp' : '—')) },
          { label: t('endpoint.kpi.certificate'), value: num(head.certDaysLeft) === null ? '—' : t('endpoint.daysLeft', { days: num(head.certDaysLeft) as number }) },
        ];
      case 'webapp':
        return [
          { label: t('webapp.kpi.home'), value: millis(num(head.latencyMs)) },
          { label: t('webapp.kpi.pages'), value: share(num(head.pages), num(head.pagesDown)) },
          num(head.requestRate) === null
            ? { label: t('webapp.kpi.weight'), value: num(head.assetsKb) === null ? '—' : format.bytes((num(head.assetsKb) as number) * 1024) }
            : { label: t('api.kpi.requests'), value: format.rate(num(head.requestRate)) },
        ];
      case 'proxy':
        return [
          { label: t('proxy.kpi.requests'), value: num(head.requestRate) === null ? '—' : format.rate(num(head.requestRate)) },
          { label: t('api.kpi.errors'), value: num(head.errorPct) === null ? '—' : format.percent((num(head.errorPct) as number) / 100, 2) },
          num(head.sites) ? { label: t('proxy.sites.title'), value: share(num(head.sites), num(head.sitesDown)) } : { label: t('proxy.kpi.connections'), value: format.compact(num(head.connections)) },
        ];
      case 'zitadel':
        return [
          { label: t('zitadel.kpi.latency'), value: millis(num(head.latencyMs)) },
          { label: t('zitadel.kpi.logins'), value: format.number(num(head.logins)) },
          { label: t('zitadel.kpi.loginsFailed'), value: format.number(num(head.loginsFailed)) },
        ];
      case 'stack':
        return [
          { label: t('stack.kpi.members'), value: num(head.size) === null ? '—' : `${format.number(num(head.up) ?? 0)}/${format.number(num(head.size))}` },
          { label: t('stack.kpi.degraded'), value: format.number(num(head.degraded)) },
          { label: t('stack.kpi.down'), value: format.number(num(head.down)) },
        ];
      default:
        return [
          { label: t('worker.kpi.instances'), value: format.number(num(head.instances)) },
          { label: t('worker.kpi.ack'), value: format.rate(num(head.ackRate)) },
          { label: t('worker.kpi.backlog'), value: format.compact(num(head.backlog)) },
        ];
    }
  };
}

function Figures({ items }: { items: Figure[] }) {
  return (
    <div className="figures">
      {items.map((figure) => (
        <div key={figure.label}>
          <div className="faint xs">{figure.label}</div>
          <div className="num">{figure.value}</div>
        </div>
      ))}
    </div>
  );
}

function CardFace({ resource, partOf }: { resource: ResourceSummary; partOf?: string }) {
  const t = useTranslator();
  const format = useFormat();
  return (
    <>
      <div className="row spread">
        <div className="row" style={{ minWidth: 0 }}>
          <ResourceMark kind={resource.kind} platform={resource.headline.platform as string | null | undefined} memberKind={resource.memberKind} variant={variantOf(resource.headline)} size={20} />
          <h3 className="trunc" title={resource.name}>{resource.name}</h3>
        </div>
        <StatusChip status={resource.status} />
      </div>
      <div className="faint xs row">
        <StatusDot status={resource.status} />
        {partOf ? t('resourceTab.memberOf', { cluster: partOf }) : t(`kind.${resource.kind}`)} · {resource.collectedAt === null ? t('resources.notCollected') : t('resources.collectedAgo', { ago: format.ago(resource.collectedAt) })}
      </div>
    </>
  );
}

function ResourceCard({ slug, resource, figuresOf, partOf }: { slug: string; resource: ResourceSummary; figuresOf: FiguresOf; partOf?: string }) {
  return (
    <Link href={`/p/${slug}/resources/${resource.id}`} className="panel pad stack resource-card">
      <CardFace resource={resource} partOf={partOf} />
      <Figures items={figuresOf(resource.kind, resource.headline)} />
      <CollectLine error={resource.error} />
    </Link>
  );
}

interface Node {
  resource: ResourceSummary;
  children: Node[];
}

function treeOf(resources: ResourceSummary[]): Node[] {
  const nodes = new Map(resources.map((resource) => [resource.id, { resource, children: [] as Node[] }]));
  const roots: Node[] = [];
  for (const node of nodes.values()) {
    const parent = nodes.get(node.resource.clusterId ?? '') ?? nodes.get(node.resource.stackId ?? '');
    if (parent && parent !== node) parent.children.push(node);
    else roots.push(node);
  }
  return [...roots.filter((node) => node.children.length), ...roots.filter((node) => !node.children.length)];
}

function ResourceGroup({ slug, node, figuresOf }: { slug: string; node: Node; figuresOf: FiguresOf }) {
  const { resource, children } = node;
  const cards = children.flatMap((child) => [{ resource: child.resource, partOf: undefined as string | undefined }, ...child.children.map((member) => ({ resource: member.resource, partOf: child.resource.name }))]);
  return (
    <section className="resource-group" aria-label={resource.name}>
      <Link href={`/p/${slug}/resources/${resource.id}`} className="resource-group-head">
        <div className="resource-group-face">
          <CardFace resource={resource} />
        </div>
        <Figures items={figuresOf(resource.kind, resource.headline)} />
      </Link>
      <CollectLine error={resource.error} />
      <div className="grid cols-3">
        {cards.map((card) => (
          <ResourceCard key={card.resource.id} slug={slug} resource={card.resource} partOf={card.partOf} figuresOf={figuresOf} />
        ))}
      </div>
    </section>
  );
}

export function ResourcesScreen({ project, initial, suggestions, connections, discover }: { project: { id: string; slug: string }; initial: ProjectLive; suggestions: KindSuggestion[]; connections: LookingConnection[]; discover: string | null }) {
  const allowed = useAllowed();
  const manages = allowed('resources.manage');
  const [looking, setLooking] = useState(discover !== null && manages);
  const t = useTranslator();
  const figuresOf = useFigures();
  const { data } = useSWR<ProjectLive>(`/api/projects/${project.id}/live`, fetchJson, { refreshInterval: 3000, fallbackData: initial });
  const live = data ?? initial;
  const nodes = treeOf(live.resources);
  const groups = nodes.filter((node) => node.children.length);
  const single = nodes.filter((node) => !node.children.length);
  const add = manages ? (
    <>
      <button type="button" className="btn" onClick={() => setLooking(true)}>
        <Icon name="search" size={16} />
        {t('discover.open')}
      </button>
      <ButtonLink href={`/p/${project.slug}/resources/new`} variant="primary" icon="plus">
        {t('resources.add')}
      </ButtonLink>
    </>
  ) : null;

  return (
    <div className="page">
      <PageHead eyebrow={t('nav.section.observe')} title={t('resources.title')} lede={t('resources.lede')} actions={add} />
      {looking ? <DiscoverDialog project={project} connections={connections} initial={discover} onClose={() => setLooking(false)} /> : null}
      {suggestions.length ? <KindReview projectId={project.id} suggestions={suggestions} /> : null}
      {live.resources.length === 0 ? (
        <div className="panel">
          <Empty title={t('resources.empty.title')} body={t('resources.empty.body')} action={add} />
        </div>
      ) : (
        <>
          {groups.map((node) => (
            <ResourceGroup key={node.resource.id} slug={project.slug} node={node} figuresOf={figuresOf} />
          ))}
          {single.length ? (
            <div className="grid cols-3">
              {single.map((node) => (
                <ResourceCard key={node.resource.id} slug={project.slug} resource={node.resource} figuresOf={figuresOf} />
              ))}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
