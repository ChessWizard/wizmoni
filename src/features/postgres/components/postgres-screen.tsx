'use client';

import useSWR from 'swr';
import type { PostgresDerived } from '@/core/postgres/derive';
import { explorerHref } from '@/core/explorer/catalog';
import { useAllowed } from '@/features/access/components/access-provider';
import { ExploreButton, ExploreText } from '@/features/explorer/components/explore-link';
import type { ResourceLive } from '@/services/live/views';
import { useTranslator } from '@/shared/i18n/provider';
import { fetchJson } from '@/shared/lib/fetcher';
import { useFormat } from '@/shared/lib/format';
import { AnimatedNumber, Meter, Sparkline } from '@/shared/ui/charts';
import { Icon } from '@/shared/ui/icons';
import { ActionButton } from '@/shared/ui/interactive';
import { ButtonLink, Chip, Empty, Kv, Notice, PageHead, Panel, Trail } from '@/shared/ui/primitives';
import { StatusChip } from '@/shared/ui/status';
import { TechLogo } from '@/shared/ui/tech-logos';
import { AskClaudeButton } from '@/features/assistant/components/ask-claude';
import type { ChartPreset } from '@/features/nats/components/history-chart';
import { HistoryChart } from '@/features/nats/components/history-chart';
import { collectNowAction } from '@/features/resources/actions';
import { CollectNotice } from '@/features/resources/components/collect-error';

export function PostgresScreen({
  project,
  initial,
  users,
}: {
  project: { id: string; slug: string; name: string };
  initial: ResourceLive;
  users: string[];
}) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const { data } = useSWR<ResourceLive>(`/api/resources/${initial.id}/live`, fetchJson, { refreshInterval: 5000, fallbackData: initial });
  const live = data ?? initial;
  const derived = live.derived?.kind === 'postgres' ? (live.derived as PostgresDerived) : null;
  const explore = (query: string, params: Record<string, string> = {}) => explorerHref(project.slug, live.id, query, params);

  const actions = (
    <>
      {allowed('resources.manage') ? <ButtonLink href={`/p/${project.slug}/resources/${live.id}/edit`} icon="settings">{t('common.edit')}</ButtonLink> : null}
      <ExploreButton large feature="resources.explorer.sql" href={explore('pg.sql')}>{t('postgres.openSql')}</ExploreButton>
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

  const { load, connections, activity, replication, wraparound, server } = derived;
  const idleTx = connections.idleInTransaction + connections.idleInTransactionAborted;
  const presets: ChartPreset[] = [
    { id: 'tps', label: 'chart.pgTransactions', unit: 'rate', keys: [{ key: 'pg.tps', label: t('postgres.tps') }, { key: 'pg.commit_rate', label: 'COMMIT' }, { key: 'pg.rollback_rate', label: 'ROLLBACK' }] },
    { id: 'rows', label: 'chart.pgRows', unit: 'rate', keys: [{ key: 'pg.rows_read_rate', label: t('postgres.rowsRead') }, { key: 'pg.insert_rate', label: 'INSERT' }, { key: 'pg.update_rate', label: 'UPDATE' }, { key: 'pg.delete_rate', label: 'DELETE' }] },
    { id: 'cache', label: 'chart.pgCache', unit: 'percent', keys: [{ key: 'pg.cache_hit_pct', label: t('postgres.cacheHit') }] },
    { id: 'connections', label: 'chart.pgConnections', unit: 'number', keys: [{ key: 'pg.connections', label: t('postgres.connections') }, { key: 'pg.connections_active', label: t('postgres.active') }, { key: 'pg.connections_idle_tx', label: t('postgres.idleTx') }, { key: 'pg.lock_waits', label: t('postgres.lockWaits') }] },
    { id: 'durations', label: 'chart.pgDurations', unit: 'number', keys: [{ key: 'pg.longest_query_sec', label: t('postgres.longestQuery') }, { key: 'pg.longest_tx_sec', label: t('postgres.longestTx') }, { key: 'pg.idle_tx_sec', label: t('postgres.oldestIdleTx') }] },
    { id: 'io', label: 'chart.pgIo', unit: 'bytes', keys: [{ key: 'pg.wal_bytes_rate', label: 'WAL' }, { key: 'pg.temp_bytes_rate', label: t('postgres.tempFiles') }] },
    { id: 'replication', label: 'chart.pgReplication', unit: 'bytes', keys: [{ key: 'pg.replication_lag_bytes', label: t('postgres.lag') }, { key: 'pg.slot_retained_bytes', label: t('postgres.slotRetained') }] },
    { id: 'latency', label: 'chart.latency', unit: 'number', keys: [{ key: 'pg.latency_ms', label: t('postgres.rtt') }] },
  ];
  const lostSlots = replication.slots.filter((slot) => slot.walStatus === 'lost');
  const inactiveSlots = replication.slots.filter((slot) => !slot.active);

  return (
    <div className="page">
      <PageHead
        eyebrow={<Trail steps={[{ label: t('nav.resources'), href: `/p/${project.slug}/resources` }]} />}
        title={
          <span className="row" style={{ gap: 12 }}>
            <TechLogo tech="postgres" size={24} />
            {live.name}
            <StatusChip status={live.status} />
          </span>
        }
        lede={
          <span className="row wrap" style={{ gap: 8 }}>
            <span>{t('postgres.versionUptime', { version: server.version, uptime: format.duration(server.uptimeSec) })}</span>
            <span className="faint">·</span>
            <Chip tone={server.role === 'primary' ? 'ok' : 'info'}>{t(`postgres.role.${server.role}`)}</Chip>
            {users.length ? (
              <>
                <span className="faint">·</span>
                <span>{t('postgres.usedBy', { names: users.join(', ') })}</span>
              </>
            ) : null}
          </span>
        }
        actions={actions}
      />
      <CollectNotice error={live.error} />
      {server.restarted ? <Notice tone="warn">{t('postgres.notice.restarted')}</Notice> : null}
      {lostSlots.length ? <Notice tone="crit">{t('postgres.notice.lostSlots', { names: lostSlots.map((slot) => slot.name).join(', ') })}</Notice> : null}
      {server.role === 'standby' && replication.receiver && replication.receiver.status !== 'streaming' ? <Notice tone="crit">{t('postgres.notice.receiver', { status: replication.receiver.status })}</Notice> : null}
      {wraparound.share >= 0.5 ? <Notice tone="crit">{t('postgres.notice.wraparound', { pct: format.percent(wraparound.share, 0) })}</Notice> : null}
      {derived.statements === null ? <Notice>{t('postgres.notice.noStatements')}</Notice> : null}
      <Notice>{t('postgres.notice.own')}</Notice>

      <div className="grid cols-4">
        <div className="panel tile">
          <span className="tile-label">
            <Icon name="activity" size={14} />
            {t('postgres.kpi.tps')}
          </span>
          <span className="tile-value">
            <AnimatedNumber value={load.tps} format={(value) => format.compact(value)} />
            <small>{t('postgres.perSec')}</small>
          </span>
          <span className="tile-sub">{t('postgres.kpi.tpsSub', { rollback: format.percent(load.rollbackShare, 1), read: format.compact(load.rowsReadRate), written: format.compact(load.rowsWrittenRate) })}</span>
          <Sparkline values={live.recent['pg.tps'] ?? []} fluid color="var(--chart-1)" />
        </div>
        <div className={`panel tile ${load.cacheHit !== null && load.cacheHit < 0.9 ? 'crit' : load.cacheHit !== null && load.cacheHit < 0.99 ? 'warn' : ''}`}>
          <span className="tile-label">
            <Icon name="gauge" size={14} />
            {t('postgres.kpi.cache')}
          </span>
          <span className="tile-value">{format.percent(load.cacheHit, 2)}</span>
          <span className="tile-sub">{t('postgres.kpi.cacheSub', { reads: format.compact(load.blocksReadRate) })}</span>
          <Sparkline values={live.recent['pg.cache_hit_pct'] ?? []} fluid color="var(--chart-3)" />
        </div>
        <div className={`panel tile ${(connections.share ?? 0) >= 0.9 ? 'crit' : (connections.share ?? 0) >= 0.75 ? 'warn' : ''}`}>
          <span className="tile-label">
            <Icon name="link" size={14} />
            {t('postgres.kpi.connections')}
          </span>
          <span className="tile-value">
            {connections.total}
            <small>/ {connections.usable}</small>
          </span>
          <span className="tile-sub">{t('postgres.kpi.connectionsSub', { active: connections.active, idle: connections.idle, idleTx })}</span>
          <Meter ratio={connections.share} />
        </div>
        <div className={`panel tile ${wraparound.share >= 0.5 ? 'crit' : wraparound.share >= 0.25 ? 'warn' : ''}`}>
          <span className="tile-label">
            <Icon name="alert" size={14} />
            {t('postgres.kpi.wraparound')}
          </span>
          <span className="tile-value">{format.percent(wraparound.share, 1)}</span>
          <span className="tile-sub">{t('postgres.kpi.wraparoundSub', { age: format.compact(wraparound.maxAge) })}</span>
          <Meter ratio={wraparound.share} />
        </div>
      </div>
      <div className="grid cols-4">
        <div className={`panel tile ${(activity.longestQuerySec ?? 0) >= 300 ? 'warn' : ''}`}>
          <span className="tile-label">{t('postgres.kpi.longest')}</span>
          <span className="tile-value small">{activity.longestQuerySec === null ? '—' : format.duration(activity.longestQuerySec)}</span>
          <span className="tile-sub">{t('postgres.kpi.longestSub', { tx: activity.longestTransactionSec === null ? '—' : format.duration(activity.longestTransactionSec) })}</span>
        </div>
        <div className={`panel tile ${(activity.oldestIdleInTransactionSec ?? 0) >= 300 ? 'warn' : ''}`}>
          <span className="tile-label">{t('postgres.kpi.idleTx')}</span>
          <span className="tile-value small">{idleTx}</span>
          <span className="tile-sub">{t('postgres.kpi.idleTxSub', { oldest: activity.oldestIdleInTransactionSec === null ? '—' : format.duration(activity.oldestIdleInTransactionSec) })}</span>
        </div>
        <div className={`panel tile ${connections.waitingOnLocks > 0 ? 'warn' : ''}`}>
          <span className="tile-label">{t('postgres.kpi.locks')}</span>
          <span className="tile-value small">{connections.waitingOnLocks}</span>
          <span className="tile-sub">{t('postgres.kpi.locksSub', { deadlocks: load.deadlocksNew ?? 0 })}</span>
        </div>
        <div className={`panel tile ${(replication.maxLagSec ?? 0) >= 300 ? 'crit' : (replication.maxLagSec ?? 0) >= 30 ? 'warn' : ''}`}>
          <span className="tile-label">{t('postgres.kpi.replication')}</span>
          <span className="tile-value small">{replication.maxLagBytes === null ? '—' : format.bytes(replication.maxLagBytes)}</span>
          <span className="tile-sub">
            {server.role === 'standby'
              ? t('postgres.kpi.replicationStandby', { delay: replication.replayDelaySec === null ? '—' : format.duration(replication.replayDelaySec) })
              : replication.standbys.length
                ? t('postgres.kpi.replicationPrimary', { count: replication.standbys.length })
                : t('postgres.kpi.noReplication')}
          </span>
        </div>
      </div>

      <div className="grid cols-2 align-start">
        <Panel title={t('resources.history')} icon="activity">
          <HistoryChart resourceId={live.id} presets={presets} />
        </Panel>
        <div className="stack-lg">
          <Panel title={t('postgres.server')} icon="server" actions={<ExploreButton href={explore('pg.settings')}>{t('postgres.explore')}</ExploreButton>}>
            <Kv
              items={[
                [t('postgres.version'), <span key="v" className="mono">{server.version}</span>],
                [t('postgres.roleLabel'), t(`postgres.role.${server.role}`)],
                [t('postgres.database'), <span key="d" className="mono">{server.database}</span>],
                [t('postgres.rtt'), `${format.number(server.latencyMs, 1)} ms`],
                [t('postgres.maxConnections'), t('postgres.maxConnectionsValue', { max: connections.max, usable: connections.usable })],
                [t('postgres.wal'), load.walBytesRate === null ? '—' : `${format.bytes(load.walBytesRate)}/s`],
                [t('postgres.tempFiles'), load.tempBytesRate === null ? '—' : `${format.bytes(load.tempBytesRate)}/s`],
                [t('postgres.checkpoints'), load.checkpointsRequestedShare === null ? '—' : t('postgres.checkpointsValue', { pct: format.percent(load.checkpointsRequestedShare, 0) })],
                [t('postgres.storage'), derived.storage.bytes === null ? '—' : t('postgres.storageValue', { bytes: format.bytes(derived.storage.bytes), count: derived.storage.databases ?? 0 })],
                ...Object.entries(derived.settings)
                  .filter(([name]) => ['shared_buffers', 'work_mem', 'max_wal_size', 'wal_level', 'shared_preload_libraries'].includes(name))
                  .map(([name, value]): [string, React.ReactNode] => [name, <span key={name} className="mono xs">{value || '—'}</span>]),
              ]}
            />
          </Panel>
          <Panel title={t('postgres.replication')} icon="layers" actions={<ExploreButton href={explore('pg.replication')}>{t('postgres.explore')}</ExploreButton>}>
            {replication.standbys.length || replication.slots.length || replication.receiver ? (
              <div className="stack">
                {replication.receiver ? (
                  <Kv
                    items={[
                      [t('postgres.receiver'), <Chip key="r" tone={replication.receiver.status === 'streaming' ? 'ok' : 'crit'}>{replication.receiver.status}</Chip>],
                      [t('postgres.sender'), replication.receiver.senderHost ?? '—'],
                      [t('postgres.replayDelay'), replication.replayDelaySec === null ? '—' : format.duration(replication.replayDelaySec)],
                    ]}
                  />
                ) : null}
                {replication.standbys.length ? (
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>{t('postgres.standby')}</th>
                          <th>{t('postgres.state')}</th>
                          <th className="num">{t('postgres.lag')}</th>
                          <th className="num">{t('postgres.replayLag')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {replication.standbys.map((standby) => (
                          <tr key={`${standby.name}-${standby.address ?? ''}`}>
                            <td className="mono xs">{standby.address ? `${standby.name} · ${standby.address}` : standby.name}</td>
                            <td className="xs">{`${standby.state} · ${standby.syncState}`}</td>
                            <td className="num">{standby.lagBytes === null ? '—' : format.bytes(standby.lagBytes)}</td>
                            <td className="num">{standby.replayLagSec === null ? '—' : format.duration(standby.replayLagSec)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}
                {replication.slots.length ? (
                  <div className="stack" style={{ gap: 6 }}>
                    {replication.slots.map((slot) => (
                      <div key={slot.name} className="row wrap">
                        <span className="mono xs">{slot.name}</span>
                        <Chip tone={slot.walStatus === 'lost' ? 'crit' : slot.active ? 'ok' : 'warn'}>{slot.active ? t('postgres.slotActive') : t('postgres.slotInactive')}</Chip>
                        <span className="faint xs">{`${slot.type}${slot.retainedBytes === null ? '' : ` · ${format.bytes(slot.retainedBytes)}`}${slot.walStatus ? ` · ${slot.walStatus}` : ''}`}</span>
                      </div>
                    ))}
                    {inactiveSlots.length ? <span className="hint">{t('postgres.inactiveSlotsHint')}</span> : null}
                  </div>
                ) : null}
              </div>
            ) : (
              <Empty title={t('postgres.noReplication')} />
            )}
          </Panel>
        </div>
      </div>

      <div className="grid cols-2 align-start">
        <Panel title={t('postgres.tables')} icon="columns" actions={<ExploreButton href={explore('pg.tables')}>{t('postgres.explore')}</ExploreButton>}>
          {derived.tables.length ? (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>{t('postgres.table')}</th>
                    <th className="num">{t('postgres.rows')}</th>
                    <th className="num">{t('postgres.dead')}</th>
                    <th className="num">{t('postgres.size')}</th>
                    <th>{t('postgres.vacuumed')}</th>
                  </tr>
                </thead>
                <tbody>
                  {derived.tables.slice(0, 12).map((table) => (
                    <tr key={`${table.schema}.${table.name}`}>
                      <td className="mono xs">
                        <ExploreText href={explore('pg.columns', { schema: table.schema, table: table.name })}>{`${table.schema}.${table.name}`}</ExploreText>
                      </td>
                      <td className="num">{format.compact(table.liveRows)}</td>
                      <td className={`num ${(table.deadShare ?? 0) >= 0.2 ? 'warn' : ''}`}>{format.percent(table.deadShare, 0)}</td>
                      <td className="num">{format.bytes(table.bytes)}</td>
                      <td className="xs">{table.lastAutovacuum ? format.dateTime(table.lastAutovacuum) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title={t('postgres.noTables')} />
          )}
        </Panel>
        <div className="stack-lg">
          <Panel title={t('postgres.databases')} icon="database" actions={<ExploreButton href={explore('pg.databases')}>{t('postgres.explore')}</ExploreButton>}>
            {derived.databases.length ? (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>{t('postgres.database')}</th>
                      <th className="num">{t('postgres.size')}</th>
                      <th className="num">{t('postgres.backends')}</th>
                      <th className="num">{t('postgres.xidAge')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {derived.databases.map((database) => (
                      <tr key={database.name}>
                        <td className="mono xs">{database.name}</td>
                        <td className="num">{format.bytes(database.bytes)}</td>
                        <td className="num">{database.backends}</td>
                        <td className="num">{format.compact(database.frozenAge)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty title={t('postgres.noDatabases')} />
            )}
          </Panel>
          <Panel title={t('postgres.statements')} icon="terminal" actions={<ExploreButton href={explore(derived.statements ? 'pg.statements' : 'pg.activity')}>{t('postgres.explore')}</ExploreButton>}>
            {derived.statements?.length ? (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>{t('postgres.query')}</th>
                      <th className="num">{t('postgres.calls')}</th>
                      <th className="num">{t('postgres.meanMs')}</th>
                      <th className="num">{t('postgres.totalTime')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {derived.statements.slice(0, 8).map((statement, index) => (
                      <tr key={index}>
                        <td className="mono xs" title={statement.query} style={{ maxWidth: 360, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {statement.query}
                        </td>
                        <td className="num">{format.compact(statement.calls)}</td>
                        <td className="num">{format.number(statement.meanMs, 1)}</td>
                        <td className="num">{format.duration(statement.totalMs / 1000)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty title={t(derived.statements === null ? 'postgres.noStatementsExtension' : 'postgres.noStatements')} />
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
