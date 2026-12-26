'use client';

import { explorerHref } from '@/core/explorer/catalog';
import { headerScore } from '@/core/web/headers';
import type { WebappDerived } from '@/core/webapps/derive';
import { useAllowed } from '@/features/access/components/access-provider';
import { ExploreButton, ExploreText } from '@/features/explorer/components/explore-link';
import type { ChartPreset } from '@/features/nats/components/history-chart';
import { HistoryChart } from '@/features/nats/components/history-chart';
import type { ScreenProject } from '@/features/resources/components/screen-parts';
import { AnalysisPanel, Count, ScreenHead, ScreenWaiting, Tile, useLiveResource } from '@/features/resources/components/screen-parts';
import { ScaleControl, ScaledElsewhere } from '@/features/workers/components/scale-control';
import type { ResourceLive } from '@/services/live/views';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Meter } from '@/shared/ui/charts';
import { Chip, Empty, Kv, Notice, Panel } from '@/shared/ui/primitives';

const HEADER_TONE = { ok: 'ok', weak: 'warn', missing: 'crit' } as const;

export function WebappScreen({ project, initial, callers, elsewhere }: { project: ScreenProject; initial: ResourceLive; callers: string[]; elsewhere: { href: string | null } | null }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const live = useLiveResource(initial);
  const derived = live.derived?.kind === 'webapp' ? (live.derived as WebappDerived) : null;
  if (!derived) return <ScreenWaiting project={project} live={live} />;

  const { web, traffic, health, platformInfo: info } = derived;
  const explore = (query: string, params: Record<string, string> = {}) => explorerHref(project.slug, live.id, query, params);
  const ms = (value: number | null | undefined) => (value === null || value === undefined ? '—' : `${format.number(value)} ms`);
  const home = web?.pages[0] ?? null;
  const down = web?.pages.filter((page) => !page.up).length ?? 0;
  const assets = web?.assets ?? null;
  const score = web?.headers.length ? headerScore(web.headers) : null;
  const heavy = assets ? assets.totalKb > (web?.budgetKb ?? Infinity) : false;

  const presets: ChartPreset[] = [
    ...(web
      ? [
          {
            id: 'latency',
            label: 'webapp.chart.latency' as const,
            unit: 'number' as const,
            keys: [{ key: 'web.latency_ms', label: t('webapp.kpi.home') }, ...web.pages.slice(1, 6).map((page) => ({ key: `web.page.${page.path}.latency_ms`, label: page.path }))],
          },
          { id: 'weight', label: 'webapp.chart.weight' as const, unit: 'bytes' as const, keys: [{ key: 'web.assets_bytes', label: t('webapp.assets.total') }, { key: 'web.script_bytes', label: t('webapp.assets.scripts') }, { key: 'web.style_bytes', label: t('webapp.assets.styles') }] },
          { id: 'up', label: 'chart.availability' as const, unit: 'number' as const, keys: [{ key: 'web.up', label: t('webapp.kpi.home') }] },
        ]
      : []),
    ...(traffic ? [{ id: 'traffic', label: 'chart.apiTraffic' as const, unit: 'rate' as const, keys: [{ key: 'api.request_rate', label: t('api.kpi.requests') }] }, { id: 'errors', label: 'chart.apiErrors' as const, unit: 'number' as const, keys: [{ key: 'api.error_pct', label: '5xx %' }, { key: 'api.client_error_pct', label: '4xx %' }] }] : []),
    { id: 'instances', label: 'chart.instances', unit: 'number', keys: [{ key: 'api.instances', label: t('worker.kpi.instances') }] },
    { id: 'cpu', label: 'chart.cpu', unit: 'percent', keys: [{ key: 'platform.cpu', label: 'CPU' }, { key: 'platform.memory', label: t('nats.kpi.memory') }] },
  ];

  return (
    <div className="page">
      <ScreenHead
        project={project}
        live={live}
        kind="webapp"
        variant={web?.framework ?? null}
        platform={derived.platform}
        lede={
          <span className="row wrap" style={{ gap: 8 }}>
            {web?.framework ? t(`web.framework.${web.framework}`) : t('kind.webapp')}
            {web?.url ? (
              <a className="mono xs" href={web.url} target="_blank" rel="noreferrer">
                {web.url}
              </a>
            ) : null}
          </span>
        }
      />
      {derived.platform !== 'none' && !info.reachable ? <Notice tone="warn">{t('worker.platformError', { error: info.error ?? '' })}</Notice> : null}
      {derived.trafficError ? <Notice tone="warn">{t('api.trafficError', { error: derived.trafficError })}</Notice> : null}
      {home && !home.up ? <Notice tone="crit">{t('webapp.homeDown', { error: home.error ?? '—' })}</Notice> : null}
      {health && !health.up ? <Notice tone="crit">{t('api.health.failed', { error: health.error ?? '—' })}</Notice> : null}
      {!web ? <Notice>{t('webapp.noAddress')}</Notice> : null}

      <div className="grid cols-4">
        <Tile
          label={t('webapp.kpi.home')}
          icon="clock"
          value={<Count value={home?.latencyMs} format={(value) => format.number(value)} />}
          unit="ms"
          tone={home && !home.up ? 'crit' : home?.slow ? 'warn' : ''}
          sub={web ? t('webapp.kpi.homeSub', { p95: ms(web.rolling.p95), target: format.number(web.slowMs) }) : null}
          spark={live.recent['web.latency_ms'] ?? []}
          color="var(--chart-2)"
        />
        <Tile label={t('webapp.kpi.pages')} icon="browser" value={web ? `${format.number(web.pages.length - down)}/${format.number(web.pages.length)}` : '—'} tone={!web ? '' : down ? 'crit' : 'ok'} sub={web ? (down ? t('webapp.kpi.pagesDown', { count: down }) : t('webapp.kpi.pagesUp')) : null} />
        <Tile label={t('webapp.kpi.weight')} icon="layers" value={assets ? format.bytes(assets.totalKb * 1024) : '—'} tone={assets ? (heavy ? 'warn' : 'ok') : ''} sub={assets && web ? t('webapp.kpi.weightSub', { budget: format.bytes(web.budgetKb * 1024) }) : t('webapp.assets.off')} />
        <Tile label={t('webapp.kpi.headers')} icon="shield" value={score ? `${score.ok}/${score.total}` : '—'} tone={!score ? '' : score.ok === score.total ? 'ok' : 'warn'} sub={score ? (score.ok === score.total ? t('webapp.headers.allSet') : t('webapp.headers.some', { count: score.total - score.ok })) : null} />
      </div>

      {web ? (
        <Panel title={t('webapp.pages.title')} icon="browser" bodyClassName="op-flush" actions={<ExploreButton href={explore('web.page')}>{t('clickhouse.explore')}</ExploreButton>}>
          <div className="table-wrap">
            <table className="table is-lead">
              <thead>
                <tr>
                  <th>{t('webapp.pages.path')}</th>
                  <th>{t('machine.containers.state')}</th>
                  <th className="num">{t('webapp.pages.latency')}</th>
                  <th className="num">{t('endpoint.kpi.status')}</th>
                  <th className="num">{t('webapp.pages.size')}</th>
                  <th>{t('webapp.pages.compressed')}</th>
                  <th>{t('webapp.pages.cache')}</th>
                </tr>
              </thead>
              <tbody>
                {web.pages.map((page) => (
                  <tr key={page.path}>
                    <td>
                      <div className="stack" style={{ gap: 2 }}>
                        <span className="mono break">
                          <ExploreText href={explore('web.page', { path: page.path })}>{page.path}</ExploreText>
                        </span>
                        {page.error ? <span className="xs error-text break">{page.error}</span> : page.redirects ? <span className="xs faint break">{t('webapp.pages.redirected', { url: page.finalUrl })}</span> : null}
                      </div>
                    </td>
                    <td>
                      <Chip tone={!page.up ? 'crit' : page.slow ? 'warn' : 'ok'}>{!page.up ? t('endpoint.down') : page.slow ? t('webapp.pages.slow') : t('endpoint.up')}</Chip>
                    </td>
                    <td className="num">{ms(page.latencyMs)}</td>
                    <td className="num">{page.statusCode ?? '—'}</td>
                    <td className="num">{page.kb === null ? '—' : format.bytes(page.kb * 1024)}</td>
                    <td>{page.compressed ? t('common.yes') : t('common.no')}</td>
                    <td className="mono xs">{page.cache || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      ) : null}

      <div className="grid cols-2">
        <Panel title={t('webapp.headers.title')} icon="shield" bodyClassName="op-flush" actions={web ? <ExploreButton href={explore('web.headers')}>{t('clickhouse.explore')}</ExploreButton> : null}>
          {web?.headers.length ? (
            <div className="table-wrap">
              <table className="table">
                <tbody>
                  {web.headers.map((check) => (
                    <tr key={check.id}>
                      <td>
                        <div className="stack" style={{ gap: 2 }}>
                          <span>{t(`web.header.${check.id}`)}</span>
                          <span className="xs muted">{t(`web.headerHint.${check.id}`)}</span>
                        </div>
                      </td>
                      <td className="mono xs break header-value">{check.value || '—'}</td>
                      <td>
                        <Chip tone={HEADER_TONE[check.state]}>{t(`web.headerState.${check.state}`)}</Chip>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title={t('webapp.headers.none')} />
          )}
        </Panel>
        <div className="stack-lg">
          <Panel title={t('webapp.assets.title')} icon="layers" actions={assets ? <ExploreButton href={explore('web.assets')}>{t('clickhouse.explore')}</ExploreButton> : null}>
            {assets && web ? (
              <div className="stack">
                <div className="row spread">
                  <span className="muted small">{t('webapp.assets.budget')}</span>
                  <b className="num">{format.percent(assets.totalKb / web.budgetKb, 0)}</b>
                </div>
                <Meter ratio={assets.totalKb / web.budgetKb} />
                <Kv
                  items={[
                    [t('webapp.assets.scripts'), format.bytes(assets.scriptKb * 1024)],
                    [t('webapp.assets.styles'), format.bytes(assets.styleKb * 1024)],
                    [t('webapp.assets.images'), format.bytes(assets.imageKb * 1024)],
                    [t('webapp.assets.checked'), assets.skipped ? t('webapp.assets.checkedSome', { count: assets.checked, skipped: assets.skipped }) : format.number(assets.checked)],
                    [t('webapp.assets.broken'), assets.broken.length ? <Chip key="broken" tone="crit">{format.number(assets.broken.length)}</Chip> : '0'],
                    [t('webapp.assets.uncompressed'), format.number(assets.uncompressed)],
                    [t('webapp.assets.uncached'), format.number(assets.uncached)],
                    [t('webapp.assets.sourceMaps'), assets.sourceMaps.length ? <Chip key="maps" tone="warn">{format.number(assets.sourceMaps.length)}</Chip> : '0'],
                  ]}
                />
                {assets.broken.length ? (
                  <ul className="plain-list xs mono">
                    {assets.broken.slice(0, 5).map((item) => (
                      <li key={item.url} className="break">
                        {item.statusCode ?? '—'} · {item.url}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : (
              <span className="muted small">{t('webapp.assets.off')}</span>
            )}
          </Panel>
          {web?.facts ? (
            <Panel title={t('webapp.build.title')} icon="info">
              <Kv
                items={[
                  [t('webapp.field.framework'), web.framework ? `${t(`web.framework.${web.framework}`)}${web.frameworkSource === 'detected' ? ` · ${t('webapp.build.detected')}` : ''}` : '—'],
                  [t('webapp.build.id'), <span key="build" className="mono xs break">{web.buildId ?? '—'}</span>],
                  [t('webapp.build.mode'), web.facts.development ? <Chip key="dev" tone="crit">{t('webapp.build.development')}</Chip> : t('webapp.build.production')],
                  [t('webapp.build.pageTitle'), web.facts.title || '—'],
                  [t('webapp.build.lang'), web.facts.lang || '—'],
                  [t('webapp.build.search'), web.facts.noindex ? t('webapp.build.hidden') : t('webapp.build.indexed')],
                  [t('webapp.build.thirdParty'), format.number(web.facts.thirdParty)],
                ]}
              />
            </Panel>
          ) : null}
        </div>
      </div>

      <div className="split">
        <Panel title={t('nats.history')} icon="clock">
          <HistoryChart resourceId={live.id} presets={presets} />
        </Panel>
        <div className="stack-lg">
          <Panel title={t('worker.platform')} icon="cloud">
            <Kv
              items={[
                [t('worker.platform.label'), t(`worker.platform.${derived.platform}` as MessageKey)],
                [t('worker.kpi.instances'), format.number(derived.instances)],
                ...(traffic
                  ? ([
                      [t('api.kpi.requests'), format.rate(traffic.requestRate)],
                      [t('api.kpi.errors'), format.percent(derived.errorShare, 2)],
                      [t('api.kpi.latency'), ms(traffic.latency.p95)],
                    ] as [string, string][])
                  : []),
                ['CPU', format.percent(info.cpuUtilization, 0)],
                [t('nats.kpi.memory'), format.percent(info.memoryUtilization, 0)],
                [t('worker.revision'), <span key="revision" className="mono xs break">{info.revision ?? '—'}</span>],
                [t('worker.restarts'), format.number(info.restarts)],
                [t('endpoint.calledBy'), callers.length ? callers.join(', ') : t('endpoint.noCallers')],
              ]}
            />
            {allowed('resources.scale') && derived.platform !== 'none' ? (
              <div className="stack" style={{ marginTop: 14 }}>
                <span className="label">{t('worker.scale.label')}</span>
                {elsewhere ? <ScaledElsewhere href={elsewhere.href} /> : <ScaleControl workerId={live.id} current={derived.instances} />}
              </div>
            ) : null}
          </Panel>
          <AnalysisPanel project={project} live={live} />
        </div>
      </div>
    </div>
  );
}
