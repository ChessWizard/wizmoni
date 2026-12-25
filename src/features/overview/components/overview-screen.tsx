'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import useSWR from 'swr';
import type { ProjectLive } from '@/services/live/views';
import type { InstallationSummary } from '@/services/onprem/view';
import type { InvalidResource } from '@/services/resources/repo';
import { translateDynamic } from '@/shared/i18n/translate';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { fetchJson } from '@/shared/lib/fetcher';
import { useFormat } from '@/shared/lib/format';
import { AnimatedNumber, Gauge, Sparkline } from '@/shared/ui/charts';
import { Icon } from '@/shared/ui/icons';
import { ResourceMark } from '@/shared/ui/tech-logos';
import { ButtonLink, Empty, PageHead, Panel } from '@/shared/ui/primitives';
import { SeverityChip, StatusChip, StatusDot } from '@/shared/ui/status';
import type { Positions } from '@/core/topology/layout';
import { TopologyMap } from '@/features/topology/components/topology-map';
import { OnpremCard } from '@/features/onprem/components/onprem-card';
import { CollectLine } from '@/features/resources/components/collect-error';
import { InvalidResourcesNotice } from '@/features/resources/components/invalid-resources';

export interface OverviewFinding {
  id: string;
  ruleKey: string;
  severity: 'INFO' | 'WARN' | 'CRIT';
  params: Record<string, string | number>;
  resourceName: string | null;
  lastSeenAt: number;
}

const KEEP = 60;

function useTrail(value: number | null | undefined, stamp: number | undefined): number[] {
  const [trail, setTrail] = useState<number[]>([]);
  const last = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (stamp === undefined || stamp === last.current || value === null || value === undefined) return;
    last.current = stamp;
    setTrail((current) => [...current.slice(-(KEEP - 1)), value]);
  }, [value, stamp]);
  return trail;
}

export function OverviewScreen({
  project,
  layout,
  initial,
  findings,
  invalid = [],
  canConfigure = false,
  installation = null,
}: {
  project: { id: string; slug: string; name: string; description: string | null };
  layout: Positions;
  initial: ProjectLive;
  findings: OverviewFinding[];
  invalid?: InvalidResource[];
  canConfigure?: boolean;
  installation?: { summary: InstallationSummary | null } | null;
}) {
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  const { data } = useSWR<ProjectLive>(`/api/projects/${project.id}/live`, fetchJson, {
    refreshInterval: 2500,
    fallbackData: initial,
  });
  const live = data ?? initial;
  const inTrail = useTrail(live.work.incoming, live.at);
  const outTrail = useTrail(live.work.processed, live.at);
  const backlogTrail = useTrail(live.work.waiting, live.at);

  if (!live.resources.length) {
    return (
      <div className="page">
        <PageHead eyebrow={t('nav.overview')} title={project.name} lede={project.description ?? undefined} />
        <InvalidResourcesNotice slug={project.slug} resources={invalid} canConfigure={canConfigure} />
        {installation ? <OnpremCard slug={project.slug} summary={installation.summary} /> : null}
        <div className="panel">
          <Empty
            title={t('overview.empty.title')}
            body={t('overview.empty.body')}
            action={<ButtonLink href={`/p/${project.slug}/resources/new`} variant="primary" icon="plus">{t('resources.add')}</ButtonLink>}
          />
        </div>
      </div>
    );
  }

  const busiest = live.work.busiest;
  return (
    <div className="page">
      <PageHead
        eyebrow={t('nav.overview')}
        title={project.name}
        lede={project.description ?? t('overview.lede')}
        actions={
          <>
            <ButtonLink href={`/p/${project.slug}/insights`} icon="insights">{t('nav.insights')}</ButtonLink>
            <ButtonLink href={`/p/${project.slug}/assistant`} variant="primary" icon="assistant">{t('overview.askClaude')}</ButtonLink>
          </>
        }
      />
      <InvalidResourcesNotice slug={project.slug} resources={invalid} canConfigure={canConfigure} />
      {installation ? <OnpremCard slug={project.slug} summary={installation.summary} /> : null}

      <div className="grid cols-6">
        <div className="panel tile span-2">
          <span className="tile-label" title={t('overview.kpi.inHint')}>
            <Icon name="activity" size={14} />
            {t('overview.kpi.in')}
          </span>
          <span className="tile-value">
            <AnimatedNumber value={live.work.incoming} format={(value) => format.compact(value)} />
            <small>{t('unit.workPerSec')}</small>
          </span>
          <Sparkline values={inTrail} fluid height={34} />
        </div>
        <div className="panel tile span-2">
          <span className="tile-label" title={t('overview.kpi.outHint')}>
            <Icon name="zap" size={14} />
            {t('overview.kpi.out')}
          </span>
          <span className="tile-value">
            <AnimatedNumber value={live.work.processed} format={(value) => format.compact(value)} />
            <small>{t('unit.workPerSec')}</small>
          </span>
          <Sparkline values={outTrail} fluid height={34} color="var(--chart-2)" />
        </div>
        <div className={`panel tile span-2 ${(live.work.waiting ?? 0) > 1000 ? 'warn' : ''}`}>
          <span className="tile-label" title={t('overview.kpi.backlogHint')}>
            <Icon name="layers" size={14} />
            {t('overview.kpi.backlog')}
          </span>
          <span className="tile-value">
            <AnimatedNumber value={live.work.waiting} format={(value) => format.compact(value)} />
          </span>
          <Sparkline values={backlogTrail} fluid height={34} color="var(--chart-4)" />
        </div>
      </div>

      <Panel title={t('overview.topology')} icon="topology" actions={<ButtonLink href={`/p/${project.slug}/topology`} small variant="ghost">{t('common.open')}</ButtonLink>} glow>
        <TopologyMap key={JSON.stringify(layout)} live={live} slug={project.slug} projectId={project.id} layout={layout} canArrange={false} />
      </Panel>

      <div className="overview-pair">
        <Panel title={t('overview.health')} icon="shield" className="fill">
          <div className="health">
            <div className="health-gauge">
              <Gauge ratio={busiest?.ratio ?? null} label={format.percent(busiest?.ratio ?? null, 0)} size={112} />
              <span className="health-caption">
                {busiest ? t('overview.busiest', { resource: busiest.name, what: translateDynamic(locale, busiest.labelKey, busiest.params, busiest.labelKey) }) : t('overview.busiestNone')}
              </span>
            </div>
            <div className="health-body">
              <div className="health-group">
                <span className="eyebrow">{t('overview.openFindings')}</span>
                <div className="health-severities">
                  {(['CRIT', 'WARN', 'INFO'] as const).map((severity) => (
                    <Link key={severity} href={`/p/${project.slug}/insights`} className={`health-sev sev-${severity}${live.findings[severity] ? ' has' : ''}`}>
                      <b className="num">{live.findings[severity]}</b>
                      <span>{t(`severity.${severity}`)}</span>
                    </Link>
                  ))}
                </div>
              </div>
              <div className="health-group">
                <span className="eyebrow">{t('overview.running')}</span>
                <dl className="health-list">
                  <dt>{t('overview.resourcesUp')}</dt>
                  <dd className="num">{t('overview.resourcesUpValue', { up: live.work.up, total: live.work.total })}</dd>
                  {live.totals.instances !== null ? (
                    <>
                      <dt>{t('overview.workerInstances')}</dt>
                      <dd className="num">{format.number(live.totals.instances)}</dd>
                    </>
                  ) : null}
                  {live.totals.apiInstances !== null ? (
                    <>
                      <dt>{t('overview.apiInstances')}</dt>
                      <dd className="num">{format.number(live.totals.apiInstances)}</dd>
                    </>
                  ) : null}
                  {live.totals.apiRequestRate !== null ? (
                    <>
                      <dt>{t('overview.apiRequests')}</dt>
                      <dd className="num">{format.rate(live.totals.apiRequestRate)}</dd>
                    </>
                  ) : null}
                  {live.totals.storeOps !== null ? (
                    <>
                      <dt>{t('overview.storeOps')}</dt>
                      <dd className="num">{format.rate(live.totals.storeOps)}</dd>
                    </>
                  ) : null}
                </dl>
              </div>
            </div>
          </div>
        </Panel>
        <Panel title={t('overview.findings')} icon="alert" actions={<ButtonLink href={`/p/${project.slug}/insights`} small variant="ghost">{t('common.viewAll')}</ButtonLink>} className="fill" bodyClassName="fill-scroll">
          <div className="fill-scroll-inner">
            {findings.length ? (
              <div className="stack">
                {findings.map((finding) => (
                  <Link key={finding.id} href={`/p/${project.slug}/insights?f=${finding.id}`} className="finding">
                    <span className={`sev-bar ${finding.severity}`} />
                    <div className="grow">
                      <div className="row spread">
                        <span className="title small">{translateDynamic(locale, `rule.${finding.ruleKey}.title`, undefined, finding.ruleKey)}</span>
                        <SeverityChip severity={finding.severity} />
                      </div>
                      <div className="msg">{translateDynamic(locale, `rule.${finding.ruleKey}.message`, finding.params)}</div>
                    </div>
                  </Link>
                ))}
              </div>
            ) : (
              <div className="row muted small">
                <Icon name="check" size={16} /> {t('overview.noFindings')}
              </div>
            )}
          </div>
        </Panel>
      </div>

      <Panel title={t('nav.resources')} icon="resources">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{t('resources.col.name')}</th>
                <th>{t('resources.col.kind')}</th>
                <th>{t('resources.col.status')}</th>
                <th className="num">{t('resources.col.throughput')}</th>
                <th className="num">{t('overview.kpi.backlog')}</th>
                <th className="num">{t('resources.col.collected')}</th>
              </tr>
            </thead>
            <tbody>
              {live.resources.map((resource) => (
                <tr key={resource.id}>
                  <td>
                    <Link href={`/p/${project.slug}/resources/${resource.id}`} className="row">
                      <StatusDot status={resource.status} />
                      <b>{resource.name}</b>
                    </Link>
                    <CollectLine error={resource.error} />
                  </td>
                  <td>
                    <span className="row small">
                      <ResourceMark kind={resource.kind} platform={resource.headline.platform as string | null | undefined} size={15} />
                      {t(`kind.${resource.kind}`)}
                    </span>
                  </td>
                  <td>
                    <StatusChip status={resource.status} />
                  </td>
                  <td className="num">
                    {resource.kind === 'nats' || resource.kind === 'cluster'
                      ? format.rate(resource.headline.workRate as number | null)
                      : resource.kind === 'api'
                        ? format.rate(resource.headline.requestRate as number | null)
                        : resource.kind === 'redis'
                          ? format.rate(resource.headline.opsRate as number | null)
                        : resource.kind === 'clickhouse'
                          ? format.rate(resource.headline.queryRate as number | null)
                        : resource.kind === 'postgres'
                          ? format.rate(resource.headline.tps as number | null)
                        : resource.kind === 'machine'
                          ? format.percent(resource.headline.cpuPct === null || resource.headline.cpuPct === undefined ? null : (resource.headline.cpuPct as number) / 100, 0)
                        : resource.kind === 'endpoint'
                        ? resource.headline.latencyMs === null || resource.headline.latencyMs === undefined
                          ? '—'
                          : `${format.number(resource.headline.latencyMs as number)} ms`
                        : format.rate(resource.headline.ackRate as number | null)}
                  </td>
                  <td className="num">{format.compact(resource.headline.backlog as number | null)}</td>
                  <td className="num faint">{format.ago(resource.collectedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
