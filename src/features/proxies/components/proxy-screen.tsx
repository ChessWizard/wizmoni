'use client';

import Link from 'next/link';
import { STATUS_CLASSES } from '@/core/apis/derive';
import { explorerHref } from '@/core/explorer/catalog';
import type { ProxyDerived } from '@/core/proxies/derive';
import { downPools } from '@/core/proxies/derive';
import { ExploreButton } from '@/features/explorer/components/explore-link';
import type { ChartPreset } from '@/features/nats/components/history-chart';
import { HistoryChart } from '@/features/nats/components/history-chart';
import type { ScreenProject } from '@/features/resources/components/screen-parts';
import { AnalysisPanel, Count, ScreenHead, ScreenWaiting, Tile, useLiveResource } from '@/features/resources/components/screen-parts';
import type { ResourceLive } from '@/services/live/views';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Meter } from '@/shared/ui/charts';
import { Chip, Empty, Kv, Notice, Panel } from '@/shared/ui/primitives';
import { InstancesPanel, PlatformNotice } from '@/features/resources/components/platform-view';

const CLASS_TONE = { '2xx': 'ok', '3xx': 'accent', '4xx': 'warn', '5xx': 'crit' } as const;
const SHOWN = 30;

export function ProxyScreen({ project, initial, callers, behind }: { project: ScreenProject; initial: ResourceLive; callers: string[]; behind: { id: string; name: string }[] }) {
  const t = useTranslator();
  const format = useFormat();
  const live = useLiveResource(initial);
  const derived = live.derived?.kind === 'proxy' ? (live.derived as ProxyDerived) : null;
  if (!derived) return <ScreenWaiting project={project} live={live} />;

  const { traffic, connections, status, sites, routes, backends, certificates, log, workers, platformInfo: info } = derived;
  const explore = (query: string, params: Record<string, string> = {}) => explorerHref(project.slug, live.id, query, params);
  const ms = (value: number | null | undefined) => (value === null || value === undefined ? '—' : `${format.number(value)} ms`);
  const engine = t(`proxy.engine.${derived.engine}`);
  const sitesDown = sites.filter((site) => !site.up).length;
  const pools = downPools(derived);
  const errorPct = traffic.errorShare === null ? null : traffic.errorShare * 100;
  const total = traffic.byClass ? STATUS_CLASSES.reduce((sum, item) => sum + (traffic.byClass?.[item] ?? 0), 0) : 0;
  const readsLog = log !== null && !log.error;

  const presets: ChartPreset[] = [
    { id: 'traffic', label: 'chart.apiTraffic', unit: 'rate', keys: [{ key: 'px.request_rate', label: t('proxy.kpi.requests') }] },
    { id: 'errors', label: 'chart.apiErrors', unit: 'number', keys: [{ key: 'px.error_pct', label: '5xx %' }, { key: 'px.client_error_pct', label: '4xx %' }] },
    { id: 'latency', label: 'chart.latency', unit: 'number', keys: [{ key: 'px.latency_p50', label: 'p50' }, { key: 'px.latency_p95', label: 'p95' }, { key: 'px.latency_mean', label: t('proxy.latency.mean') }] },
    { id: 'connections', label: 'proxy.chart.connections', unit: 'number', keys: [{ key: 'px.connections', label: t('proxy.kpi.connections') }, { key: 'px.waiting', label: t('proxy.connections.waiting') }] },
    { id: 'bytes', label: 'proxy.chart.bytes', unit: 'bytes', keys: [{ key: 'px.in_bytes_rate', label: t('proxy.bytes.in') }, { key: 'px.out_bytes_rate', label: t('proxy.bytes.out') }] },
    ...(sites.length ? [{ id: 'sites', label: 'proxy.chart.sites' as const, unit: 'number' as const, keys: sites.slice(0, 6).map((site) => ({ key: `px.site.${site.url}.latency_ms`, label: site.url.replace(/^https?:\/\//, '') })) }] : []),
  ];

  return (
    <div className="page">
      <ScreenHead
        project={project}
        live={live}
        kind="proxy"
        variant={derived.engine}
        lede={[derived.version ? `${engine} ${derived.version}` : engine, derived.uptimeSec === null ? null : t('proxy.up', { time: format.duration(derived.uptimeSec) })].filter(Boolean).join(' · ')}
      />
      {status.configured && !status.reachable ? <Notice tone="warn">{t('proxy.statusError', { error: status.error ?? '—' })}</Notice> : null}
      {derived.configOk === false ? <Notice tone="warn">{t('proxy.configFailed')}</Notice> : null}
      {pools.length ? <Notice tone="warn">{t('proxy.poolsDown', { pools: pools.map((pool) => `${pool.pool} (${pool.down.length}/${pool.total})`).join(', ') })}</Notice> : null}
      {log?.error ? <Notice tone="warn">{t('proxy.logError', { error: log.error.startsWith('weblog.') ? t(log.error as MessageKey) : log.error })}</Notice> : null}
      <PlatformNotice info={info} />
      {!status.configured && !readsLog ? <Notice>{t('proxy.noNumbers')}</Notice> : null}

      <div className="grid cols-4">
        <Tile label={t('proxy.kpi.requests')} icon="activity" value={<Count value={traffic.requestRate} format={(value) => format.compact(value)} />} unit={t('unit.reqPerSec')} sub={traffic.source ? t(`proxy.source.${traffic.source}`) : t('proxy.source.none')} spark={live.recent['px.request_rate'] ?? []} color="var(--chart-4)" />
        <Tile
          label={t('api.kpi.errors')}
          icon="alert"
          value={format.percent(traffic.errorShare, 2)}
          tone={errorPct === null ? '' : errorPct >= derived.slo.errorPct ? 'crit' : 'ok'}
          sub={t('api.kpi.errorsSub', { target: format.number(derived.slo.errorPct, 2), client: format.percent(traffic.clientErrorShare, 1) })}
          spark={live.recent['px.error_pct'] ?? []}
          color="var(--chart-5)"
        />
        <Tile
          label={t('api.kpi.latency')}
          icon="clock"
          value={<Count value={traffic.latency.p95 ?? traffic.latency.mean} format={(value) => format.number(value)} />}
          unit="ms"
          tone={traffic.latency.p95 !== null && traffic.latency.p95 > derived.slo.latencyMs ? 'warn' : ''}
          sub={traffic.latency.p95 !== null ? t('proxy.latency.sub', { p50: ms(traffic.latency.p50), target: format.number(derived.slo.latencyMs) }) : traffic.latency.mean !== null ? t('proxy.latency.meanOnly') : t('proxy.latency.none')}
          spark={live.recent['px.latency_p95'] ?? []}
          color="var(--chart-2)"
        />
        <Tile
          label={t('proxy.kpi.connections')}
          icon="server"
          value={<Count value={connections.active} format={(value) => format.compact(value)} />}
          tone={connections.share !== null && connections.share >= 0.8 ? 'warn' : ''}
          sub={connections.limit !== null ? t('proxy.connections.of', { limit: format.compact(connections.limit), pct: format.percent(connections.share, 0) }) : connections.waiting !== null ? t('proxy.connections.sub', { waiting: format.compact(connections.waiting) }) : null}
          spark={live.recent['px.connections'] ?? []}
        />
      </div>

      <div className="grid cols-2">
        <Panel title={t('proxy.sites.title')} icon="globe" bodyClassName="op-flush" actions={sites.length ? <Chip tone={sitesDown ? 'crit' : 'ok'}>{sitesDown ? t('proxy.sites.down', { count: sitesDown }) : t('proxy.sites.allUp')}</Chip> : null}>
          {sites.length ? (
            <div className="table-wrap">
              <table className="table is-lead">
                <thead>
                  <tr>
                    <th>{t('proxy.field.siteUrl')}</th>
                    <th>{t('machine.containers.state')}</th>
                    <th className="num">{t('webapp.pages.latency')}</th>
                    <th className="num">{t('endpoint.kpi.certificate')}</th>
                  </tr>
                </thead>
                <tbody>
                  {sites.map((site) => (
                    <tr key={site.url}>
                      <td>
                        <div className="stack" style={{ gap: 2 }}>
                          <a href={site.url} target="_blank" rel="noreferrer" className="mono xs break">
                            {site.url}
                          </a>
                          {site.error ? <span className="xs error-text break">{site.error}</span> : null}
                        </div>
                      </td>
                      <td>
                        <Chip tone={!site.up ? 'crit' : site.slow ? 'warn' : 'ok'}>{site.up ? (site.statusCode ?? t('endpoint.up')) : t('endpoint.down')}</Chip>
                      </td>
                      <td className="num">{ms(site.latencyMs)}</td>
                      <td className="num">{site.certificate ? <span className={site.certificate.daysLeft <= 14 ? 'error-text' : undefined}>{t('endpoint.daysLeft', { days: site.certificate.daysLeft })}</span> : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title={t('proxy.sites.none')} body={t('proxy.sites.noneBody')} />
          )}
        </Panel>
        <Panel title={t('api.classes.title')} icon="layers" actions={readsLog ? <ExploreButton href={explore('req.statuses')}>{t('clickhouse.explore')}</ExploreButton> : null}>
          {traffic.byClass && total > 0 ? (
            <div className="stack">
              {STATUS_CLASSES.map((item) => {
                const share = (traffic.byClass?.[item] ?? 0) / total;
                return (
                  <div key={item} className="stack" style={{ gap: 4 }}>
                    <div className="row spread">
                      <span className="mono small">{item}</span>
                      <span className="num small">
                        {format.rate(traffic.byClass?.[item] ?? 0)} · {format.percent(share, 1)}
                      </span>
                    </div>
                    <Meter ratio={share} tone={CLASS_TONE[item]} />
                  </div>
                );
              })}
              <span className="hint">{t(`proxy.classSource.${traffic.classSource ?? 'log'}`)}</span>
            </div>
          ) : (
            <span className="muted small">{t(derived.log && !derived.log.error && derived.log.windowSec > 0 ? 'proxy.classes.quiet' : 'proxy.classes.none')}</span>
          )}
          {readsLog ? (
            <div className="row wrap" style={{ marginTop: 14, gap: 6 }}>
              <ExploreButton href={explore('req.paths')}>{t('explorer.q.req.paths.title')}</ExploreButton>
              <ExploreButton href={explore('req.clients')}>{t('explorer.q.req.clients.title')}</ExploreButton>
              <ExploreButton href={explore('req.agents')}>{t('explorer.q.req.agents.title')}</ExploreButton>
              <ExploreButton href={explore('req.recent')}>{t('explorer.q.req.recent.title')}</ExploreButton>
            </div>
          ) : null}
        </Panel>
      </div>

      {backends.length ? (
        <Panel title={t('proxy.backends.title')} icon="server" bodyClassName="op-flush" actions={<ExploreButton href={explore('px.upstreams')}>{t('clickhouse.explore')}</ExploreButton>}>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('proxy.backends.pool')}</th>
                  <th>{t('proxy.backends.server')}</th>
                  <th>{t('machine.containers.state')}</th>
                  <th className="num">{t('proxy.kpi.requests')}</th>
                  <th className="num">{t('proxy.backends.active')}</th>
                  <th className="num">{t('proxy.backends.failures')}</th>
                  <th className="num">{t('proxy.latency.mean')}</th>
                </tr>
              </thead>
              <tbody>
                {backends.slice(0, SHOWN).map((backend) => (
                  <tr key={backend.key}>
                    <td>{backend.pool}</td>
                    <td className="mono xs break">{backend.address}</td>
                    <td>
                      <Chip tone={backend.up === false ? 'crit' : backend.up ? 'ok' : 'muted'}>{backend.up === false ? t('endpoint.down') : backend.up ? t('endpoint.up') : t('proxy.backends.unchecked')}</Chip>
                    </td>
                    <td className="num">{backend.requestRate === null ? '—' : format.rate(backend.requestRate)}</td>
                    <td className="num">{format.number(backend.active)}</td>
                    <td className="num">{backend.failureRate === null ? '—' : format.rate(backend.failureRate)}</td>
                    <td className="num">{ms(backend.meanMs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {backends.length > SHOWN ? <div className="table-more xs muted">{t('proxy.more', { count: backends.length - SHOWN })}</div> : null}
        </Panel>
      ) : null}

      {routes.length ? (
        <Panel title={t('proxy.routes.title')} icon="flows" bodyClassName="op-flush" actions={<ExploreButton href={explore('px.routes')}>{t('clickhouse.explore')}</ExploreButton>}>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('proxy.routes.name')}</th>
                  <th>{t('proxy.routes.level')}</th>
                  <th className="num">{t('proxy.kpi.requests')}</th>
                  <th className="num">{t('api.kpi.errors')}</th>
                  <th className="num">{t('proxy.latency.mean')}</th>
                  <th className="num">{t('proxy.bytes.out')}</th>
                </tr>
              </thead>
              <tbody>
                {routes.slice(0, SHOWN).map((route) => (
                  <tr key={route.key}>
                    <td className="mono xs break">{route.name}</td>
                    <td>{t(`proxy.routes.level.${route.level}`)}</td>
                    <td className="num">{route.requestRate === null ? '—' : format.rate(route.requestRate)}</td>
                    <td className="num">{format.percent(route.errorShare, 2)}</td>
                    <td className="num">{ms(route.meanMs)}</td>
                    <td className="num">{route.bytesOutRate === null ? '—' : `${format.bytes(route.bytesOutRate)}/s`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {routes.length > SHOWN ? <div className="table-more xs muted">{t('proxy.more', { count: routes.length - SHOWN })}</div> : null}
        </Panel>
      ) : null}

      <InstancesPanel info={info} />

      <div className="split">
        <Panel title={t('nats.history')} icon="clock">
          <HistoryChart resourceId={live.id} presets={presets} />
        </Panel>
        <div className="stack-lg">
          <Panel title={t('proxy.details')} icon="info" actions={<ExploreButton href={explore('px.config')}>{t('proxy.openConfig')}</ExploreButton>}>
            <Kv
              items={[
                [t('proxy.field.engine'), derived.version ? `${engine} ${derived.version}` : engine],
                [t('proxy.uptime'), derived.uptimeSec === null ? '—' : format.duration(derived.uptimeSec)],
                [t('proxy.connections.accepted'), connections.acceptRate === null ? '—' : format.rate(connections.acceptRate)],
                [t('proxy.connections.dropped'), connections.droppedRate === null ? '—' : format.rate(connections.droppedRate)],
                [t('proxy.connections.readWrite'), connections.reading === null && connections.writing === null ? '—' : `${format.number(connections.reading)} / ${format.number(connections.writing)}`],
                ...(workers ? ([[t('proxy.workers'), t('proxy.workersBusy', { busy: format.number(workers.busy), total: format.number(workers.busy + workers.idle) })]] as [string, string][]) : []),
                [t('proxy.bytes.in'), traffic.bytesInRate === null ? '—' : `${format.bytes(traffic.bytesInRate)}/s`],
                [t('proxy.bytes.out'), traffic.bytesOutRate === null ? '—' : `${format.bytes(traffic.bytesOutRate)}/s`],
                [t('proxy.clients'), format.number(traffic.clients)],
                ...(log && !log.error ? ([[t('proxy.log.read'), t(log.truncated ? 'proxy.log.readPart' : 'proxy.log.readAll', { count: format.number(log.requests), window: format.duration(log.windowSec) })]] as [string, string][]) : []),
                ...(info ? ([[t('worker.kpi.instances'), format.number(info.instances)], [t('worker.restarts'), format.number(info.restarts)]] as [string, string][]) : []),
                [t('endpoint.calledBy'), callers.length ? callers.join(', ') : t('endpoint.noCallers')],
                [
                  t('proxy.behind'),
                  behind.length ? (
                    <span key="behind" className="row wrap" style={{ gap: 6 }}>
                      {behind.map((item) => (
                        <Link key={item.id} href={`/p/${project.slug}/resources/${item.id}`} className="chip">
                          {item.name}
                        </Link>
                      ))}
                    </span>
                  ) : (
                    '—'
                  ),
                ],
              ]}
            />
            {log && !log.error && (log.delaySec ?? 0) >= 60 ? <p className="hint" style={{ marginTop: 10 }}>{t('proxy.log.late', { delay: format.duration(log.delaySec ?? 0) })}</p> : null}
            {log && !log.error && log.unread ? <p className="hint" style={{ marginTop: 10 }}>{t('proxy.log.unread', { count: format.number(log.unread) })}</p> : null}
          </Panel>
          {certificates.length ? (
            <Panel title={t('proxy.certificates')} icon="lock">
              <Kv items={certificates.slice(0, 12).map((item): [string, string] => [item.name, `${t('endpoint.daysLeft', { days: item.daysLeft })} · ${format.date(item.validTo)}`])} />
            </Panel>
          ) : null}
          <AnalysisPanel project={project} live={live} />
        </div>
      </div>
    </div>
  );
}
