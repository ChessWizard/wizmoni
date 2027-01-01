'use client';

import Link from 'next/link';
import { explorerHref } from '@/core/explorer/catalog';
import type { ZitadelDerived } from '@/core/zitadel/derive';
import { zitadelAdvice } from '@/core/zitadel/derive';
import { EVENT_GROUPS } from '@/core/zitadel/events';
import { useAllowed } from '@/features/access/components/access-provider';
import { ExploreButton, ExploreText } from '@/features/explorer/components/explore-link';
import type { ChartPreset } from '@/features/nats/components/history-chart';
import { HistoryChart } from '@/features/nats/components/history-chart';
import type { ScreenProject } from '@/features/resources/components/screen-parts';
import { AnalysisPanel, Count, ScreenHead, ScreenWaiting, Tile, useLiveResource } from '@/features/resources/components/screen-parts';
import type { ResourceLive } from '@/services/live/views';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Meter } from '@/shared/ui/charts';
import { Icon } from '@/shared/ui/icons';
import { ButtonLink, Chip, Empty, Kv, Notice, Panel } from '@/shared/ui/primitives';
import { InstancesPanel, PlatformNotice } from '@/features/resources/components/platform-view';

const PARTS = ['instance', 'events', 'views', 'failures', 'organizations', 'users', 'sessions', 'admins'];
const PROJECTIONS_SHOWN = 12;

const sum = (values: number[] | undefined) => (values?.length ? values.reduce((total, value) => total + value, 0) : null);

export function ZitadelScreen({ project, initial, users, group, store }: { project: ScreenProject; initial: ResourceLive; users: string[]; group: { id: string; name: string } | null; store: { id: string; name: string } | null }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const live = useLiveResource(initial);
  const derived = live.derived?.kind === 'zitadel' ? (live.derived as ZitadelDerived) : null;
  if (!derived) return <ScreenWaiting project={project} live={live} />;

  const { access, counts, events, metrics, policies, pool, process, projections, traffic, platformInfo: info } = derived;
  const explore = (query: string, params: Record<string, string> = {}) => explorerHref(project.slug, live.id, query, params);
  const ms = (value: number | null | undefined) => (value === null || value === undefined ? '—' : `${format.number(value)} ms`);
  const seconds = (value: number | null) => (value === null ? '—' : value < 1 ? `${format.number(value * 1000)} ms` : format.duration(value));
  const own = derived.hosting === 'self_hosted';
  const logins = sum(live.recent['zt.logins']);
  const failed = sum(live.recent['zt.logins_failed']);
  const windowSec = (live.recent['zt.logins']?.length ?? 0) * live.intervalSec;
  const tries = (logins ?? 0) + (failed ?? 0);
  const failShare = logins === null || failed === null || !tries ? null : failed / tries;
  const advice = zitadelAdvice(derived);
  const editHref = `/p/${project.slug}/resources/${live.id}/edit`;
  const canRead = access.token && !access.error;
  const seen = events ? EVENT_GROUPS.filter((item) => events.counts[item]) : [];

  const presets: ChartPreset[] = [
    { id: 'logins', label: 'zitadel.chart.logins', unit: 'number', keys: [{ key: 'zt.logins', label: t('zitadel.event.loginOk') }, { key: 'zt.logins_failed', label: t('zitadel.event.loginFailed') }, { key: 'zt.locked', label: t('zitadel.event.locked') }] },
    { id: 'latency', label: 'chart.latency', unit: 'number', keys: [{ key: 'zt.latency_ms', label: t('zitadel.kpi.latency') }, { key: 'zt.request_p95_ms', label: t('zitadel.traffic.p95') }] },
    ...(metrics.read
      ? [
          { id: 'traffic', label: 'chart.apiTraffic' as const, unit: 'rate' as const, keys: [{ key: 'zt.request_rate', label: t('api.kpi.requests') }] },
          { id: 'errors', label: 'chart.apiErrors' as const, unit: 'number' as const, keys: [{ key: 'zt.error_pct', label: '5xx %' }, { key: 'zt.client_error_pct', label: '4xx %' }] },
          { id: 'pool', label: 'zitadel.chart.pool' as const, unit: 'number' as const, keys: [{ key: 'zt.pool_used', label: t('zitadel.pool.used') }] },
          { id: 'lag', label: 'zitadel.chart.lag' as const, unit: 'number' as const, keys: [{ key: 'zt.projection_lag_sec', label: t('zitadel.kpi.lag') }] },
          { id: 'memory', label: 'zitadel.chart.memory' as const, unit: 'bytes' as const, keys: [{ key: 'zt.memory_bytes', label: t('nats.kpi.memory') }] },
        ]
      : []),
    { id: 'events', label: 'zitadel.chart.events', unit: 'rate', keys: [{ key: 'zt.event_rate', label: t('zitadel.kpi.events') }] },
    { id: 'people', label: 'zitadel.chart.people', unit: 'number', keys: [{ key: 'zt.users', label: t('zitadel.count.users') }, { key: 'zt.sessions', label: t('zitadel.count.sessions') }] },
  ];

  return (
    <div className="page">
      <ScreenHead
        project={project}
        live={live}
        kind="zitadel"
        lede={
          <span className="row wrap" style={{ gap: 8 }}>
            {[derived.version ? `ZITADEL ${derived.version}` : 'ZITADEL', t(`zitadel.hosting.${derived.hosting}`), derived.instance.name].filter(Boolean).join(' · ')}
            <a className="mono xs" href={derived.url} target="_blank" rel="noreferrer">
              {derived.url}
            </a>
          </span>
        }
        actions={
          canRead && allowed('resources.explorer') ? (
            <ButtonLink href={explore('zt.events')} icon="terminal">
              {t('zitadel.openEvents')}
            </ButtonLink>
          ) : null
        }
      />
      {!derived.up ? <Notice tone="crit">{t('zitadel.down', { error: derived.error ?? '—' })}</Notice> : derived.ready === false ? <Notice tone="crit">{t('zitadel.notReady', { error: derived.error ?? '—' })}</Notice> : null}
      {!access.token ? (
        <Notice>
          <div className="row wrap op-remote-add">
            <span className="grow">{t('zitadel.noToken')}</span>
            {allowed('resources.manage') ? (
              <ButtonLink small href={editHref} icon="key">
                {t('zitadel.addToken')}
              </ButtonLink>
            ) : null}
          </div>
        </Notice>
      ) : access.error ? (
        <Notice tone="warn">{t('zitadel.accessError', { error: access.error })}</Notice>
      ) : access.parts.length ? (
        <Notice tone="warn">{t('zitadel.partsError', { parts: access.parts.map((item) => (PARTS.includes(item.part) ? t(`zitadel.part.${item.part}` as MessageKey) : item.part)).join(', '), error: access.parts[0].error })}</Notice>
      ) : null}
      {own && metrics.error ? <Notice tone="warn">{t('zitadel.metricsError', { error: metrics.error })}</Notice> : null}
      <PlatformNotice info={info} />
      {own && !store ? (
        <Notice>
          <div className="row wrap op-remote-add">
            <span className="grow">{group ? t('zitadel.groupNoStore', { group: group.name }) : t('zitadel.noGroup')}</span>
            {allowed('resources.manage') ? (
              <ButtonLink small href={group ? `/p/${project.slug}/resources/${group.id}/edit` : `/p/${project.slug}/resources/new?kind=stack&template=zitadel&members=${live.id}`} icon="stack">
                {t(group ? 'zitadel.addStore' : 'zitadel.makeGroup')}
              </ButtonLink>
            ) : null}
          </div>
        </Notice>
      ) : null}

      <div className="grid cols-4">
        <Tile label={t('zitadel.kpi.latency')} icon="clock" value={<Count value={derived.latencyMs} format={(value) => format.number(value)} />} unit="ms" tone={derived.up && derived.ready !== false ? '' : 'crit'} sub={t('zitadel.kpi.latencySub', { p95: ms(derived.rolling.p95) })} spark={live.recent['zt.latency_ms'] ?? []} color="var(--chart-2)" />
        <Tile label={t('zitadel.kpi.logins')} icon="users" value={logins === null ? '—' : format.compact(logins)} sub={logins === null ? t('zitadel.kpi.needsToken') : t('zitadel.kpi.window', { window: format.duration(windowSec) })} spark={live.recent['zt.logins'] ?? []} color="var(--chart-3)" />
        <Tile
          label={t('zitadel.kpi.loginsFailed')}
          icon="alert"
          value={failed === null ? '—' : format.compact(failed)}
          tone={failShare !== null && (failed ?? 0) >= 5 ? (failShare >= 0.5 ? 'crit' : failShare >= 0.2 ? 'warn' : '') : ''}
          sub={failed === null ? t('zitadel.kpi.needsToken') : t('zitadel.kpi.failShare', { pct: format.percent(failShare, 0) })}
          spark={live.recent['zt.logins_failed'] ?? []}
          color="var(--chart-5)"
        />
        <Tile label={t('zitadel.count.users')} icon="identity" value={<Count value={counts.users} format={(value) => format.compact(value)} />} sub={counts.organizations === null ? t('zitadel.kpi.needsToken') : t('zitadel.kpi.usersSub', { organizations: format.number(counts.organizations), sessions: format.compact(counts.sessions) })} />
      </div>

      <div className="grid cols-2">
        <Panel title={t('zitadel.activity.title')} icon="activity" actions={canRead ? <ExploreButton href={explore('zt.logins')}>{t('zitadel.openLogins')}</ExploreButton> : null}>
          {events ? (
            <div className="stack">
              {seen.length ? (
                <Kv
                  items={seen.map((item) => [
                    <ExploreText key={item} href={explore('zt.events', { group: item })}>
                      {t(`zitadel.event.${item}`)}
                    </ExploreText>,
                    format.number(events.counts[item]),
                  ])}
                />
              ) : (
                <span className="muted small">{t('zitadel.activity.quiet')}</span>
              )}
              <span className="hint">{t(events.truncated ? 'zitadel.activity.windowPart' : 'zitadel.activity.window', { window: format.duration(events.windowSec ?? 0) })}</span>
              <div className="row wrap" style={{ gap: 6 }}>
                <ExploreButton href={explore('zt.audit')}>{t('explorer.q.zt.audit.title')}</ExploreButton>
                <ExploreButton href={explore('zt.login_users')}>{t('explorer.q.zt.login_users.title')}</ExploreButton>
                <ExploreButton href={explore('zt.users')}>{t('explorer.q.zt.users.title')}</ExploreButton>
                <ExploreButton href={explore('zt.admins')}>{t('explorer.q.zt.admins.title')}</ExploreButton>
              </div>
            </div>
          ) : (
            <span className="muted small">{t('zitadel.activity.none')}</span>
          )}
        </Panel>
        <Panel title={t('zitadel.advice.title')} icon="shield" actions={policies ? <ExploreButton href={explore('zt.policies')}>{t('clickhouse.explore')}</ExploreButton> : null}>
          {!policies ? (
            <span className="muted small">{t('zitadel.advice.unread')}</span>
          ) : advice.length ? (
            <ul className="advice-list is-lined">
              {advice.map((item) => (
                <li key={item.id}>
                  <Icon name="alert" size={14} />
                  <div className="stack" style={{ gap: 2 }}>
                    <strong className="small">{t(`zitadel.advice.${item.id}.title`)}</strong>
                    <span className="xs muted">{t(`zitadel.advice.${item.id}.body`, { value: item.value })}</span>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <div className="row" style={{ gap: 8 }}>
              <Chip tone="ok">{t('zitadel.advice.fine')}</Chip>
              <span className="small muted">{t('zitadel.advice.fineBody')}</span>
            </div>
          )}
        </Panel>
      </div>

      <Panel
        title={t('zitadel.projections.title')}
        icon="layers"
        bodyClassName="op-flush"
        actions={
          canRead ? (
            <span className="row" style={{ gap: 6 }}>
              {projections.failed !== null ? <Chip tone={projections.failed ? 'warn' : 'ok'}>{projections.failed ? t('zitadel.projections.failed', { count: projections.failed }) : t('zitadel.projections.noneFailed')}</Chip> : null}
              <ExploreButton href={explore(projections.failed ? 'zt.failed' : 'zt.views')}>{t('clickhouse.explore')}</ExploreButton>
            </span>
          ) : null
        }
      >
        {projections.items.length ? (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('zitadel.projections.name')}</th>
                  <th className="num">{t('zitadel.projections.lag')}</th>
                  <th className="num">{t('zitadel.projections.rate')}</th>
                  <th className="num">{t('zitadel.projections.handle')}</th>
                  <th className="num">{t('zitadel.projections.lastEvent')}</th>
                </tr>
              </thead>
              <tbody>
                {projections.items.slice(0, PROJECTIONS_SHOWN).map((item) => (
                  <tr key={item.name}>
                    <td className="mono xs break">{item.name}</td>
                    <td className="num">{seconds(item.lagSec)}</td>
                    <td className="num">{item.processedRate === null ? '—' : format.rate(item.processedRate)}</td>
                    <td className="num">{ms(item.handleMs)}</td>
                    <td className="num faint">{item.lastEventAt === null ? '—' : format.ago(item.lastEventAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title={t('zitadel.projections.none')} body={t(own ? 'zitadel.projections.noneOwn' : 'zitadel.projections.noneCloud')} />
        )}
        {projections.items.length > PROJECTIONS_SHOWN ? <div className="table-more xs muted">{t('proxy.more', { count: projections.items.length - PROJECTIONS_SHOWN })}</div> : null}
      </Panel>

      <InstancesPanel info={info} />

      <div className="split">
        <Panel title={t('nats.history')} icon="clock">
          <HistoryChart resourceId={live.id} presets={presets} />
        </Panel>
        <div className="stack-lg">
          {own ? (
            <Panel title={t('zitadel.pool.title')} icon="database" actions={store ? <Link className="chip" href={`/p/${project.slug}/resources/${store.id}`}>{store.name}</Link> : null}>
              <div className="stack">
                <div className="row spread">
                  <span className="muted small">{t('zitadel.pool.share')}</span>
                  <b className="num">{format.percent(pool.share, 0)}</b>
                </div>
                <Meter ratio={pool.share} />
                <Kv
                  items={[
                    [t('zitadel.pool.used'), pool.max === null ? format.number(pool.used) : t('machine.ofTotal', { used: format.number(pool.used), total: format.number(pool.max) })],
                    [t('zitadel.pool.idle'), format.number(pool.idle)],
                    [t('zitadel.pool.waits'), pool.waitsRate === null ? '—' : format.rate(pool.waitsRate)],
                    [t('zitadel.pool.waitMs'), ms(pool.waitMs)],
                  ]}
                />
              </div>
            </Panel>
          ) : null}
          <Panel title={t('zitadel.details')} icon="info">
            <Kv
              items={[
                [t('zitadel.instance'), derived.instance.name ?? derived.instance.id ?? '—'],
                [t('zitadel.domains'), derived.instance.domains.length ? <span key="domains" className="mono xs break">{derived.instance.domains.slice(0, 8).join(', ')}</span> : '—'],
                [t('endpoint.kpi.certificate'), derived.certificate ? `${t('endpoint.daysLeft', { days: derived.certificate.daysLeft })} · ${format.date(derived.certificate.validTo)}` : '—'],
                [t('zitadel.count.admins'), canRead ? <ExploreText key="admins" href={explore('zt.admins')}>{format.number(counts.admins)}</ExploreText> : '—'],
                ...(metrics.read
                  ? ([
                      [t('api.kpi.requests'), traffic.requestRate === null ? '—' : format.rate(traffic.requestRate)],
                      [t('zitadel.traffic.p95'), ms(traffic.p95)],
                      [t('api.kpi.errors'), format.percent(traffic.errorShare, 2)],
                      [t('zitadel.traffic.grpc'), format.percent(traffic.grpcErrorShare, 2)],
                      ['CPU', process.cpuPct === null ? '—' : format.percent(process.cpuPct / 100, 0)],
                      [t('nats.kpi.memory'), format.bytes(process.memoryBytes)],
                      [t('zitadel.process.goroutines'), format.number(process.goroutines)],
                      [t('proxy.uptime'), process.uptimeSec === null ? '—' : format.duration(process.uptimeSec)],
                    ] as [string, string][])
                  : []),
                ...(info ? ([[t('worker.kpi.instances'), format.number(info.instances)], [t('worker.restarts'), format.number(info.restarts)]] as [string, string][]) : []),
                [t('zitadel.usedBy'), users.length ? users.join(', ') : t('zitadel.usedByNone')],
              ]}
            />
          </Panel>
          <AnalysisPanel project={project} live={live} />
        </div>
      </div>
    </div>
  );
}
