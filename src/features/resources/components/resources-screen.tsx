'use client';

import Link from 'next/link';
import useSWR from 'swr';
import type { ProjectLive } from '@/services/live/views';
import { useTranslator } from '@/shared/i18n/provider';
import { fetchJson } from '@/shared/lib/fetcher';
import { useFormat } from '@/shared/lib/format';
import { ResourceMark } from '@/shared/ui/tech-logos';
import { ButtonLink, Empty, PageHead } from '@/shared/ui/primitives';
import { StatusChip, StatusDot } from '@/shared/ui/status';
import { CollectLine } from './collect-error';

export function ResourcesScreen({ project, initial, canConfigure }: { project: { id: string; slug: string }; initial: ProjectLive; canConfigure: boolean }) {
  const t = useTranslator();
  const format = useFormat();
  const { data } = useSWR<ProjectLive>(`/api/projects/${project.id}/live`, fetchJson, { refreshInterval: 3000, fallbackData: initial });
  const live = data ?? initial;
  const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
  const figuresOf = (kind: string, head: Record<string, number | string | null>): { label: string; value: string }[] => {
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
      default:
        return [
          { label: t('worker.kpi.instances'), value: format.number(num(head.instances)) },
          { label: t('worker.kpi.ack'), value: format.rate(num(head.ackRate)) },
          { label: t('worker.kpi.backlog'), value: format.compact(num(head.backlog)) },
        ];
    }
  };
  const add = canConfigure ? <ButtonLink href={`/p/${project.slug}/resources/new`} variant="primary" icon="plus">{t('resources.add')}</ButtonLink> : null;

  return (
    <div className="page">
      <PageHead eyebrow={t('nav.section.observe')} title={t('resources.title')} lede={t('resources.lede')} actions={add} />
      {live.resources.length === 0 ? (
        <div className="panel">
          <Empty title={t('resources.empty.title')} body={t('resources.empty.body')} action={add} />
        </div>
      ) : (
        <div className="grid cols-3">
          {live.resources.map((resource) => {
            const head = resource.headline;
            return (
              <Link key={resource.id} href={`/p/${project.slug}/resources/${resource.id}`} className="panel pad stack" style={{ color: 'inherit', textDecoration: 'none' }}>
                <div className="row spread">
                  <div className="row">
                    <ResourceMark kind={resource.kind} platform={resource.headline.platform as string | null | undefined} size={20} />
                    <h3 className="trunc">{resource.name}</h3>
                  </div>
                  <StatusChip status={resource.status} />
                </div>
                <div className="faint xs row">
                  <StatusDot status={resource.status} />
                  {t(`kind.${resource.kind}`)} · {t('resources.collectedAgo', { ago: format.ago(resource.collectedAt) })}
                </div>
                <div className="figures">
                  {figuresOf(resource.kind, head).map((figure) => (
                    <div key={figure.label}>
                      <div className="faint xs">{figure.label}</div>
                      <div className="num">{figure.value}</div>
                    </div>
                  ))}
                </div>
                <CollectLine error={resource.error} />
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
