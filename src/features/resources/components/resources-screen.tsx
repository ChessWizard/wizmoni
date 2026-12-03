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

export function ResourcesScreen({ project, initial, canConfigure }: { project: { id: string; slug: string }; initial: ProjectLive; canConfigure: boolean }) {
  const t = useTranslator();
  const format = useFormat();
  const { data } = useSWR<ProjectLive>(`/api/projects/${project.id}/live`, fetchJson, { refreshInterval: 3000, fallbackData: initial });
  const live = data ?? initial;
  const add = canConfigure ? <ButtonLink href={`/p/${project.slug}/resources/new`} variant="primary" icon="plus">{t('resources.add')}</ButtonLink> : null;

  return (
    <div className="page">
      <PageHead eyebrow={t('nav.resources')} title={t('resources.title')} lede={t('resources.lede')} actions={add} />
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
                {resource.kind === 'nats' ? (
                  <div className="grid cols-3" style={{ gap: 8 }}>
                    <div>
                      <div className="faint xs">{t('nats.kpi.in')}</div>
                      <div className="num">{format.rate(head.inRate as number | null)}</div>
                    </div>
                    <div>
                      <div className="faint xs">{t('nats.kpi.backlog')}</div>
                      <div className="num">{format.compact(head.backlog as number | null)}</div>
                    </div>
                    <div>
                      <div className="faint xs">{t('nats.kpi.storage')}</div>
                      <div className="num">{format.percent(head.storagePct as number | null, 0)}</div>
                    </div>
                  </div>
                ) : resource.kind === 'redis' ? (
                  <div className="grid cols-3" style={{ gap: 8 }}>
                    <div>
                      <div className="faint xs">{t('redis.kpi.ops')}</div>
                      <div className="num">{format.rate(head.opsRate as number | null)}</div>
                    </div>
                    <div>
                      <div className="faint xs">{t('redis.kpi.memory')}</div>
                      <div className="num">{head.memPct === null || head.memPct === undefined ? format.bytes(head.memUsed as number | null) : format.percent(head.memPct as number, 0)}</div>
                    </div>
                    <div>
                      <div className="faint xs">{t('redis.kpi.hitRatio')}</div>
                      <div className="num">{format.percent(head.hitRatio as number | null, 0)}</div>
                    </div>
                  </div>
                ) : resource.kind === 'api' ? (
                  <div className="grid cols-3" style={{ gap: 8 }}>
                    <div>
                      <div className="faint xs">{t('api.kpi.requests')}</div>
                      <div className="num">{head.requestRate === null || head.requestRate === undefined ? '—' : format.rate(head.requestRate as number)}</div>
                    </div>
                    <div>
                      <div className="faint xs">{t('api.kpi.errors')}</div>
                      <div className="num">{head.errorPct === null || head.errorPct === undefined ? '—' : format.percent((head.errorPct as number) / 100, 2)}</div>
                    </div>
                    <div>
                      <div className="faint xs">{t('api.kpi.latency')}</div>
                      <div className="num">{head.p95 === null || head.p95 === undefined ? (head.healthLatencyMs ? `${format.number(head.healthLatencyMs as number)} ms` : '—') : `${format.number(head.p95 as number)} ms`}</div>
                    </div>
                  </div>
                ) : resource.kind === 'endpoint' ? (
                  <div className="grid cols-3" style={{ gap: 8 }}>
                    <div>
                      <div className="faint xs">{t('endpoint.kpi.latency')}</div>
                      <div className="num">{head.latencyMs === null || head.latencyMs === undefined ? '—' : `${format.number(head.latencyMs as number)} ms`}</div>
                    </div>
                    <div>
                      <div className="faint xs">{t('endpoint.kpi.status')}</div>
                      <div className="num">{String(head.statusCode ?? (head.up === 1 ? 'tcp' : '—'))}</div>
                    </div>
                    <div>
                      <div className="faint xs">{t('endpoint.kpi.certificate')}</div>
                      <div className="num">{head.certDaysLeft === null || head.certDaysLeft === undefined ? '—' : t('endpoint.daysLeft', { days: Number(head.certDaysLeft) })}</div>
                    </div>
                  </div>
                ) : (
                  <div className="grid cols-3" style={{ gap: 8 }}>
                    <div>
                      <div className="faint xs">{t('worker.kpi.instances')}</div>
                      <div className="num">{format.number(head.instances as number | null)}</div>
                    </div>
                    <div>
                      <div className="faint xs">{t('worker.kpi.ack')}</div>
                      <div className="num">{format.rate(head.ackRate as number | null)}</div>
                    </div>
                    <div>
                      <div className="faint xs">{t('worker.kpi.backlog')}</div>
                      <div className="num">{format.compact(head.backlog as number | null)}</div>
                    </div>
                  </div>
                )}
                {resource.error ? <div className="error-text xs trunc" title={resource.error}>{resource.error}</div> : null}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
