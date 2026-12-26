'use client';

import Link from 'next/link';
import useSWR from 'swr';
import type { ApiDerived, StatusClass } from '@/core/apis/derive';
import { STATUS_CLASSES } from '@/core/apis/derive';
import { useAllowed } from '@/features/access/components/access-provider';
import type { ResourceLive } from '@/services/live/views';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { fetchJson } from '@/shared/lib/fetcher';
import { useFormat } from '@/shared/lib/format';
import { AnimatedNumber, Meter, Sparkline } from '@/shared/ui/charts';
import { Icon } from '@/shared/ui/icons';
import { ActionButton } from '@/shared/ui/interactive';
import { ButtonLink, Chip, Empty, Kv, Notice, PageHead, Panel, Trail } from '@/shared/ui/primitives';
import { StatusChip } from '@/shared/ui/status';
import { AnalyseButton, AskClaudeButton } from '@/features/assistant/components/ask-claude';
import type { ChartPreset } from '@/features/nats/components/history-chart';
import { HistoryChart } from '@/features/nats/components/history-chart';
import { collectNowAction } from '@/features/resources/actions';
import { CollectNotice } from '@/features/resources/components/collect-error';
import { ScaleControl, ScaledElsewhere } from '@/features/workers/components/scale-control';
import { ResourceMark } from '@/shared/ui/tech-logos';

const CLASS_TONE: Record<StatusClass, 'ok' | 'accent' | 'warn' | 'crit'> = { '2xx': 'ok', '3xx': 'accent', '4xx': 'warn', '5xx': 'crit' };

/**
 * A service that answers requests, read the way one is judged: how many requests, how many
 * failed, how long they took and how close the instances are to the most they may serve at
 * once — with its health check from outside, the NATS streams it writes or reads, and the
 * platform it runs on.
 */
export function ApiScreen({
  project,
  initial,
  natsNames,
  callers,
  elsewhere,
}: {
  project: { id: string; slug: string; name: string };
  initial: ResourceLive;
  natsNames: Record<string, string>;
  callers: string[];
  elsewhere: { href: string | null } | null;
}) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const { data } = useSWR<ResourceLive>(`/api/resources/${initial.id}/live`, fetchJson, { refreshInterval: 3000, fallbackData: initial });
  const live = data ?? initial;
  const derived = live.derived?.kind === 'api' ? (live.derived as ApiDerived) : null;
  const ms = (value: number | null | undefined) => (value === null || value === undefined ? '—' : `${format.number(value)} ms`);

  const actions = (
    <>
      {allowed('resources.manage') ? <ButtonLink href={`/p/${project.slug}/resources/${live.id}/edit`} icon="settings">{t('common.edit')}</ButtonLink> : null}
      {allowed('resources.collect') ? (
        <ActionButton action={() => collectNowAction(live.id)} icon="refresh">
          {t('resources.collectNow')}
        </ActionButton>
      ) : null}
      {allowed('assistant.chat') ? <AskClaudeButton projectId={project.id} slug={project.slug} resourceId={live.id} title={live.name} /> : null}
    </>
  );

  if (!derived) {
    return (
      <div className="page">
        <PageHead eyebrow={<Trail steps={[{ label: t('nav.resources'), href: `/p/${project.slug}/resources` }]} />} title={live.name} actions={actions} />
        <CollectNotice error={live.error} />
        <div className="panel">
          <Empty title={t('resources.waiting.title')} body={t('resources.waiting.body', { interval: live.intervalSec })} />
        </div>
      </div>
    );
  }

  const info = derived.platformInfo;
  const traffic = derived.traffic;
  const health = derived.health;
  const capacity = derived.capacity;
  const errorTone = derived.errorShare !== null && derived.errorShare * 100 >= derived.slo.errorPct ? 'crit' : 'ok';
  const latencyTone = traffic?.latency.p95 !== null && traffic?.latency.p95 !== undefined && traffic.latency.p95 > derived.slo.latencyMs ? 'warn' : '';
  const certificate = health?.certificate ?? null;

  const presets: ChartPreset[] = [
    ...(traffic
      ? [
          {
            id: 'traffic',
            label: 'chart.apiTraffic' as const,
            unit: 'rate' as const,
            keys: [{ key: 'api.request_rate', label: t('api.kpi.requests') }, ...STATUS_CLASSES.map((item) => ({ key: `api.rate.${item}`, label: item }))],
          },
          { id: 'errors', label: 'chart.apiErrors' as const, unit: 'number' as const, keys: [{ key: 'api.error_pct', label: '5xx %' }, { key: 'api.client_error_pct', label: '4xx %' }] },
          {
            id: 'latency',
            label: 'chart.latency' as const,
            unit: 'number' as const,
            keys: [{ key: 'api.latency_p50', label: 'p50' }, { key: 'api.latency_p95', label: 'p95' }, { key: 'api.latency_p99', label: 'p99' }],
          },
          { id: 'concurrency', label: 'chart.apiConcurrency' as const, unit: 'number' as const, keys: [{ key: 'api.concurrency', label: 'p95' }, { key: 'api.concurrency_peak', label: t('api.capacity.peak') }] },
        ]
      : []),
    ...(health
      ? [
          { id: 'health', label: 'chart.healthLatency' as const, unit: 'number' as const, keys: [{ key: 'health.latency_ms', label: t('api.health.latency') }] },
          { id: 'up', label: 'chart.availability' as const, unit: 'number' as const, keys: [{ key: 'health.up', label: t('api.health.title') }] },
        ]
      : []),
    { id: 'instances', label: 'chart.instances', unit: 'number', keys: [{ key: 'api.instances', label: t('worker.kpi.instances') }] },
    { id: 'cpu', label: 'chart.cpu', unit: 'percent', keys: [{ key: 'platform.cpu', label: 'CPU' }, { key: 'platform.memory', label: t('nats.kpi.memory') }] },
    ...derived.produces.map((item) => ({ id: `out-${item.relationId}`, label: 'chart.publishRate' as const, unit: 'rate' as const, keys: [{ key: `out.${item.relationId}.pub_rate`, label: item.stream }] })),
  ];

  return (
    <div className="page">
      <PageHead
        eyebrow={<Trail steps={[{ label: t('nav.resources'), href: `/p/${project.slug}/resources` }]} />}
        title={
          <span className="row" style={{ gap: 12 }}>
            <ResourceMark kind="api" platform={derived.platform} size={24} />
            {live.name}
            <StatusChip status={live.status} />
          </span>
        }
        lede={
          <span className="row wrap" style={{ gap: 8 }}>
            {t(`worker.platform.${derived.platform}` as MessageKey)}
            {info.url ? <span className="mono xs faint">{info.url}</span> : null}
          </span>
        }
        actions={actions}
      />
      <CollectNotice error={live.error} />
      {derived.platform !== 'none' && !info.reachable ? <Notice tone="warn">{t('worker.platformError', { error: info.error ?? '' })}</Notice> : null}
      {derived.trafficError ? <Notice tone="warn">{t('api.trafficError', { error: derived.trafficError })}</Notice> : null}
      {health && !health.up ? <Notice tone="crit">{t('api.health.failed', { error: health.error ?? '—' })}</Notice> : null}
      {info.cpuThrottled && (derived.produces.length || derived.consumes.length) ? <Notice tone="warn">{t('api.cpuThrottled')}</Notice> : null}
      {derived.platform !== 'cloud_run_service' ? <Notice>{t('api.noTraffic')}</Notice> : null}

      <div className="grid cols-4">
        {traffic ? (
          <>
            <div className="panel tile">
              <span className="tile-label">
                <Icon name="activity" size={14} />
                {t('api.kpi.requests')}
              </span>
              <span className="tile-value">
                <AnimatedNumber value={traffic.requestRate} format={(value) => format.compact(value)} />
                <small>{t('unit.reqPerSec')}</small>
              </span>
              <span className="tile-sub">{t('api.kpi.requestsSub', { minute: format.number(traffic.requestRate * 60) })}</span>
              <Sparkline values={live.recent['api.request_rate'] ?? []} fluid color="var(--chart-4)" />
            </div>
            <div className={`panel tile ${errorTone}`}>
              <span className="tile-label">
                <Icon name="alert" size={14} />
                {t('api.kpi.errors')}
              </span>
              <span className="tile-value">{format.percent(derived.errorShare, 2)}</span>
              <span className="tile-sub">{t('api.kpi.errorsSub', { target: format.number(derived.slo.errorPct, 2), client: format.percent(derived.clientErrorShare, 1) })}</span>
              <Sparkline values={live.recent['api.error_pct'] ?? []} fluid color="var(--chart-5)" />
            </div>
            <div className={`panel tile ${latencyTone}`}>
              <span className="tile-label">
                <Icon name="clock" size={14} />
                {t('api.kpi.latency')}
              </span>
              <span className="tile-value">
                <AnimatedNumber value={traffic.latency.p95} format={(value) => format.number(value)} />
                <small>ms</small>
              </span>
              <span className="tile-sub">{t('api.kpi.latencySub', { p50: ms(traffic.latency.p50), p99: ms(traffic.latency.p99), target: format.number(derived.slo.latencyMs) })}</span>
              <Sparkline values={live.recent['api.latency_p95'] ?? []} fluid color="var(--chart-2)" />
            </div>
          </>
        ) : (
          <>
            <div className={`panel tile ${health ? (health.up ? 'ok' : 'crit') : ''}`}>
              <span className="tile-label">
                <Icon name="activity" size={14} />
                {t('api.health.title')}
              </span>
              <span className="tile-value">{health ? (health.up ? t('endpoint.up') : t('endpoint.down')) : '—'}</span>
              <span className="tile-sub">{health ? health.target : t('api.health.none')}</span>
            </div>
            <div className="panel tile">
              <span className="tile-label">
                <Icon name="clock" size={14} />
                {t('api.health.latency')}
              </span>
              <span className="tile-value">
                <AnimatedNumber value={health?.latencyMs ?? null} format={(value) => format.number(value)} />
                <small>ms</small>
              </span>
              <Sparkline values={live.recent['health.latency_ms'] ?? []} fluid color="var(--chart-2)" />
            </div>
            <div className="panel tile">
              <span className="tile-label">
                <Icon name="check" size={14} />
                {t('endpoint.kpi.status')}
              </span>
              <span className="tile-value">{health?.statusCode ?? '—'}</span>
              <span className="tile-sub">{health ? t('endpoint.expected', { expected: health.expected }) : ''}</span>
            </div>
          </>
        )}
        <div className="panel tile">
          <span className="tile-label">
            <Icon name="server" size={14} />
            {t('worker.kpi.instances')}
          </span>
          <span className="tile-value">
            <AnimatedNumber value={derived.instances} format={(value) => format.number(value)} />
          </span>
          <span className="tile-sub">
            {t(`worker.source.${derived.instancesSource}` as MessageKey)}
            {info.maxInstances !== null ? ` · ${t('api.kpi.instancesRange', { min: format.number(info.minInstances), max: format.number(info.maxInstances) })}` : ''}
          </span>
          <Sparkline values={live.recent['api.instances'] ?? []} fluid />
        </div>
      </div>

      <div className="grid cols-3">
        {traffic ? (
          <Panel title={t('api.classes.title')} icon="layers">
            <div className="stack">
              {STATUS_CLASSES.map((item) => {
                const share = traffic.requestRate > 0 ? traffic.byClass[item] / traffic.requestRate : null;
                return (
                  <div key={item} className="stack" style={{ gap: 4 }}>
                    <div className="row spread">
                      <span className="mono small">{item}</span>
                      <span className="num small">
                        {format.rate(traffic.byClass[item])} · {format.percent(share, 1)}
                      </span>
                    </div>
                    <Meter ratio={share} tone={CLASS_TONE[item]} />
                  </div>
                );
              })}
            </div>
            <div className="hint" style={{ marginTop: 10 }}>
              {t('api.classes.hint', { at: format.ago(traffic.at) })}
            </div>
          </Panel>
        ) : null}
        <Panel title={t('api.health.title')} icon="shield">
          {health ? (
            <Kv
              items={[
                [t('endpoint.field.target'), <span key="target" className="mono xs break">{health.target}</span>],
                [t('api.health.state'), <Chip key="state" tone={health.up ? 'ok' : 'crit'}>{health.up ? t('endpoint.up') : t('endpoint.down')}</Chip>],
                [t('api.health.latency'), ms(health.latencyMs)],
                [t('endpoint.kpi.status'), String(health.statusCode ?? '—')],
                [t('endpoint.kpi.certificate'), certificate ? `${t('endpoint.daysLeft', { days: certificate.daysLeft })} · ${format.dateTime(certificate.validTo)}` : '—'],
                [t('endpoint.checked'), format.ago(health.at)],
              ]}
            />
          ) : (
            <div className="stack">
              <span className="muted small">{t('api.health.none')}</span>
              {allowed('resources.manage') ? (
                <ButtonLink href={`/p/${project.slug}/resources/${live.id}/edit`} small icon="plus">
                  {t('api.health.add')}
                </ButtonLink>
              ) : null}
            </div>
          )}
        </Panel>
        <Panel title={t('api.capacity.title')} icon="gauge">
          <div className="stack">
            <div className="row spread">
              <span className="muted small">{t('api.capacity.utilization')}</span>
              <b className="num">{format.percent(capacity.utilization, 1)}</b>
            </div>
            <Meter ratio={capacity.utilization} />
            <Kv
              items={[
                [t('api.capacity.used'), format.number(capacity.used, 1)],
                [t('api.capacity.limit'), format.number(capacity.limit)],
                [t('api.capacity.peak'), format.number(capacity.peak, 1)],
                [
                  <span key="in-flight" title={t('api.capacity.inFlightHint')}>
                    {t('api.capacity.inFlight')}
                  </span>,
                  format.number(capacity.inFlight, 2),
                ],
                ['CPU', format.percent(info.cpuUtilization, 0)],
                [t('nats.kpi.memory'), format.percent(info.memoryUtilization, 0)],
              ]}
            />
            {capacity.limit === null ? <span className="hint">{t('api.capacity.noLimit')}</span> : null}
          </div>
        </Panel>
      </div>

      {derived.produces.length === 0 && derived.consumes.length === 0 ? (
        <Notice>
          {t('api.noRelations')} <Link href={`/p/${project.slug}/topology`}>{t('nav.topology')}</Link>
        </Notice>
      ) : null}

      {derived.produces.length || derived.consumes.length ? (
        <div className="grid cols-2">
          {derived.produces.map((item) => (
            <Panel key={item.relationId} title={t('worker.producesInto', { stream: item.stream })} icon="send" actions={<Chip tone="accent">{natsNames[item.natsResourceId] ?? '—'}</Chip>}>
              {!item.found ? <Notice tone="warn">{t('worker.relationMissing')}</Notice> : null}
              <Kv
                items={[
                  [t('worker.subjects'), <span key="s" className="mono xs">{item.subjects.join(', ') || '—'}</span>],
                  [t('stream.col.rate'), format.rate(item.pubRate)],
                  [t('worker.bytesRate'), `${format.bytes(item.bytesRate)}/s`],
                ]}
              />
              <Sparkline values={live.recent[`out.${item.relationId}.pub_rate`] ?? []} fluid color="var(--chart-3)" />
            </Panel>
          ))}
          {derived.consumes.map((item) => (
            <Panel key={item.relationId} title={`${item.stream} / ${item.consumer || item.subject || 'core'}`} icon="flows" actions={<Chip tone="accent">{natsNames[item.natsResourceId] ?? '—'}</Chip>}>
              {!item.found ? <Notice tone="warn">{t('worker.relationMissing')}</Notice> : null}
              <Kv
                items={[
                  [t('worker.arrival'), format.rate(item.arrivalRate)],
                  [t('worker.processing'), format.rate(item.ackRate)],
                  [t('worker.kpi.backlog'), format.compact(item.backlog)],
                  [t('consumer.redelivered'), format.number(item.redelivered)],
                ]}
              />
            </Panel>
          ))}
        </div>
      ) : null}

      <div className="split">
        <Panel title={t('nats.history')} icon="clock">
          <HistoryChart resourceId={live.id} presets={presets} />
        </Panel>
        <div className="stack-lg">
          <Panel title={t('worker.platform')} icon="cloud">
            <Kv
              items={[
                [t('worker.platform.label'), t(`worker.platform.${derived.platform}` as MessageKey)],
                [t('worker.min'), format.number(info.minInstances)],
                [t('worker.max'), format.number(info.maxInstances)],
                [t('worker.manual'), format.number(info.manualInstances)],
                [t('worker.mode'), info.scalingMode ?? '—'],
                [t('api.platform.concurrency'), format.number(info.concurrencyLimit)],
                [t('api.platform.cpuAllocation'), info.cpuThrottled === null ? '—' : info.cpuThrottled ? t('api.platform.cpuRequests') : t('api.platform.cpuAlways')],
                [t('api.platform.limits'), info.cpuLimit || info.memoryLimit ? `${info.cpuLimit ?? '—'} CPU · ${info.memoryLimit ?? '—'}` : '—'],
                [t('worker.revision'), info.revision ?? '—'],
                [t('worker.restarts'), format.number(info.restarts)],
                [
                  t('endpoint.calledBy'),
                  callers.length ? (
                    <span key="callers" className="row wrap">
                      {callers.map((name) => (
                        <Chip key={name}>{name}</Chip>
                      ))}
                    </span>
                  ) : (
                    t('endpoint.noCallers')
                  ),
                ],
              ]}
            />
            {allowed('resources.scale') && derived.platform !== 'none' ? (
              <div className="stack" style={{ marginTop: 14 }}>
                <span className="label">{t('worker.scale.label')}</span>
                {elsewhere ? <ScaledElsewhere href={elsewhere.href} /> : <ScaleControl workerId={live.id} current={derived.instances} />}
              </div>
            ) : null}
          </Panel>
          <Panel title={t('analysis.title')} icon="assistant">
            {allowed('assistant.analyses') ? <AnalyseButton projectId={project.id} resourceId={live.id} /> : <span className="muted small">{t('analysis.noPermission')}</span>}
          </Panel>
        </div>
      </div>
    </div>
  );
}
