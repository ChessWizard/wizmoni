'use client';

import useSWR from 'swr';
import type { ClickHouseDerived } from '@/core/clickhouse/derive';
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

/**
 * A ClickHouse server as an operator reads one: the real query and insert load (wizmoni's own
 * statement taken out), how full memory and disks are, whether parts pile up towards the
 * insert limits, how far replicas lag, what is merging and mutating, the largest tables, and
 * the errors it counted. Every table leads into the explorer for the detail.
 */
export function ClickHouseScreen({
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
  const derived = live.derived?.kind === 'clickhouse' ? (live.derived as ClickHouseDerived) : null;
  const explore = (query: string, params: Record<string, string> = {}) => explorerHref(project.slug, live.id, query, params);

  const actions = (
    <>
      {allowed('resources.manage') ? <ButtonLink href={`/p/${project.slug}/resources/${live.id}/edit`} icon="settings">{t('common.edit')}</ButtonLink> : null}
      <ExploreButton large feature="resources.explorer.sql" href={explore('ch.sql')}>{t('clickhouse.openSql')}</ExploreButton>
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

  const { load, memory, parts, replication } = derived;
  const partsRatio = parts.maxPerPartition !== null && parts.delayAt ? parts.maxPerPartition / parts.delayAt : null;
  const presets: ChartPreset[] = [
    { id: 'queries', label: 'chart.chQueries', unit: 'rate', keys: [{ key: 'ch.query_rate', label: t('clickhouse.queries') }, { key: 'ch.select_rate', label: 'SELECT' }, { key: 'ch.insert_rate', label: 'INSERT' }, { key: 'ch.failed_rate', label: t('clickhouse.failed') }] },
    { id: 'rows', label: 'chart.chRows', unit: 'rate', keys: [{ key: 'ch.inserted_rows_rate', label: t('clickhouse.insertedRows') }, { key: 'ch.read_rows_rate', label: t('clickhouse.readRows') }] },
    { id: 'bytes', label: 'chart.chBytes', unit: 'bytes', keys: [{ key: 'ch.inserted_bytes_rate', label: t('clickhouse.insertedBytes') }, { key: 'ch.read_bytes_rate', label: t('clickhouse.readBytes') }] },
    { id: 'latency', label: 'chart.latency', unit: 'number', keys: [{ key: 'ch.mean_query_ms', label: t('clickhouse.meanQuery') }, { key: 'ch.latency_ms', label: t('clickhouse.rtt') }] },
    { id: 'memory', label: 'chart.memory', unit: 'percent', keys: [{ key: 'ch.memory_pct', label: t('clickhouse.memory') }] },
    { id: 'cpu', label: 'chart.cpu', unit: 'percent', keys: [{ key: 'ch.cpu', label: 'CPU' }] },
    { id: 'parts', label: 'chart.chParts', unit: 'number', keys: [{ key: 'ch.max_parts', label: t('clickhouse.maxParts') }, { key: 'ch.merges', label: t('clickhouse.merges') }] },
    { id: 'replicas', label: 'chart.chReplicas', unit: 'number', keys: [{ key: 'ch.replica_delay', label: t('clickhouse.replicaDelay') }, { key: 'ch.replica_queue', label: t('clickhouse.replicaQueue') }] },
    { id: 'connections', label: 'chart.chConnections', unit: 'number', keys: [{ key: 'ch.connections', label: t('clickhouse.connections') }, { key: 'ch.queries_running', label: t('clickhouse.running') }] },
  ];

  return (
    <div className="page">
      <PageHead
        eyebrow={<Trail steps={[{ label: t('nav.resources'), href: `/p/${project.slug}/resources` }]} />}
        title={
          <span className="row" style={{ gap: 12 }}>
            <TechLogo tech="clickhouse" size={24} />
            {live.name}
            <StatusChip status={live.status} />
          </span>
        }
        lede={
          <span className="row wrap" style={{ gap: 8 }}>
            <span className="mono">{derived.server.hostName}</span>
            <span className="faint">·</span>
            <span>{t('clickhouse.versionUptime', { version: derived.server.version, uptime: format.duration(derived.server.uptimeSec) })}</span>
            {users.length ? (
              <>
                <span className="faint">·</span>
                <span>{t('clickhouse.usedBy', { names: users.join(', ') })}</span>
              </>
            ) : null}
          </span>
        }
        actions={actions}
      />
      <CollectNotice error={live.error} />
      {derived.server.restarted ? <Notice tone="warn">{t('clickhouse.notice.restarted')}</Notice> : null}
      {replication.keeperSession === false ? <Notice tone="crit">{t('clickhouse.notice.keeper')}</Notice> : null}
      {replication.readonly > 0 ? <Notice tone="crit">{t('clickhouse.notice.readonly', { count: replication.readonly })}</Notice> : null}
      {(parts.rejectedRate ?? 0) > 0 ? <Notice tone="crit">{t('clickhouse.notice.rejected')}</Notice> : parts.delayedNow > 0 ? <Notice tone="warn">{t('clickhouse.notice.delayed')}</Notice> : null}
      {derived.distributed.brokenFiles > 0 ? <Notice tone="warn">{t('clickhouse.notice.broken', { count: derived.distributed.brokenFiles })}</Notice> : null}
      <Notice>{t('clickhouse.notice.own', { count: load.ownQueriesPerCollection })}</Notice>

      <div className="grid cols-4">
        <div className="panel tile">
          <span className="tile-label">
            <Icon name="activity" size={14} />
            {t('clickhouse.kpi.queries')}
          </span>
          <span className="tile-value">
            <AnimatedNumber value={load.queryRate} format={(value) => format.compact(value)} />
            <small>{t('unit.queriesPerSec')}</small>
          </span>
          <span className="tile-sub">{t('clickhouse.kpi.queriesSub', { select: format.compact(load.selectRate), insert: format.compact(load.insertRate) })}</span>
          <Sparkline values={live.recent['ch.query_rate'] ?? []} fluid color="var(--chart-1)" />
        </div>
        <div className="panel tile">
          <span className="tile-label">
            <Icon name="upload" size={14} />
            {t('clickhouse.kpi.inserted')}
          </span>
          <span className="tile-value">
            <AnimatedNumber value={load.insertedRowsRate} format={(value) => format.compact(value)} />
            <small>{t('clickhouse.rowsPerSec')}</small>
          </span>
          <span className="tile-sub">{t('clickhouse.kpi.insertedSub', { bytes: format.bytes(load.insertedBytesRate) })}</span>
          <Sparkline values={live.recent['ch.inserted_rows_rate'] ?? []} fluid color="var(--chart-3)" />
        </div>
        <div className={`panel tile ${(load.failedShare ?? 0) >= 0.05 ? 'crit' : (load.failedShare ?? 0) >= 0.01 ? 'warn' : ''}`}>
          <span className="tile-label">
            <Icon name="alert" size={14} />
            {t('clickhouse.kpi.failed')}
          </span>
          <span className="tile-value">{format.percent(load.failedShare, 2)}</span>
          <span className="tile-sub">{t('clickhouse.kpi.failedSub', { mean: load.meanQueryMs === null ? '—' : `${format.number(load.meanQueryMs, 1)} ms` })}</span>
          <Sparkline values={live.recent['ch.failed_pct'] ?? []} fluid color="var(--chart-5)" />
        </div>
        <div className={`panel tile ${(memory.share ?? 0) >= 0.9 ? 'crit' : (memory.share ?? 0) >= 0.75 ? 'warn' : ''}`}>
          <span className="tile-label">
            <Icon name="gauge" size={14} />
            {t('clickhouse.kpi.memory')}
          </span>
          <span className="tile-value">{format.percent(memory.share, 0)}</span>
          <span className="tile-sub">{t('clickhouse.kpi.memorySub', { used: format.bytes(memory.tracked), limit: format.bytes(memory.limit) })}</span>
          <Meter ratio={memory.share} />
        </div>
      </div>
      <div className="grid cols-4">
        <div className="panel tile">
          <span className="tile-label">{t('clickhouse.kpi.running')}</span>
          <span className="tile-value small">{derived.queries.running}</span>
          <span className="tile-sub">{t('clickhouse.kpi.runningSub', { longest: format.duration(derived.queries.longestSec), memory: format.bytes(derived.queries.memoryBytes) })}</span>
        </div>
        <div className="panel tile">
          <span className="tile-label">{t('clickhouse.kpi.connections')}</span>
          <span className="tile-value small">{derived.connections.total}</span>
          <span className="tile-sub">{t('clickhouse.kpi.connectionsSub', { tcp: derived.connections.tcp, http: derived.connections.http, interserver: derived.connections.interserver })}</span>
        </div>
        <div className={`panel tile ${partsRatio !== null && partsRatio >= 1 ? 'crit' : partsRatio !== null && partsRatio >= 0.5 ? 'warn' : ''}`}>
          <span className="tile-label">{t('clickhouse.kpi.parts')}</span>
          <span className="tile-value small">{parts.maxPerPartition ?? '—'}</span>
          <span className="tile-sub">{t('clickhouse.kpi.partsSub', { delay: parts.delayAt ?? '—', throw: parts.throwAt ?? '—' })}</span>
          <Meter ratio={partsRatio} />
        </div>
        <div className={`panel tile ${(replication.maxDelaySec ?? 0) >= 300 ? 'crit' : (replication.maxDelaySec ?? 0) >= 60 ? 'warn' : ''}`}>
          <span className="tile-label">{t('clickhouse.kpi.replication')}</span>
          <span className="tile-value small">{replication.replicatedTables ? format.duration(replication.maxDelaySec ?? 0) : '—'}</span>
          <span className="tile-sub">{replication.replicatedTables ? t('clickhouse.kpi.replicationSub', { tables: replication.replicatedTables, queue: replication.sumQueue ?? 0 }) : t('clickhouse.kpi.noReplication')}</span>
        </div>
      </div>

      <div className="grid cols-2 align-start">
        <Panel title={t('resources.history')} icon="activity">
          <HistoryChart resourceId={live.id} presets={presets} />
        </Panel>
        <div className="stack-lg">
          <Panel title={t('clickhouse.server')} icon="server">
            <Kv
              items={[
                [t('clickhouse.version'), <span key="v" className="mono">{derived.server.version}</span>],
                [t('clickhouse.host'), <span key="h" className="mono">{derived.server.hostName}</span>],
                [t('clickhouse.timezone'), derived.server.timezone],
                [t('clickhouse.cores'), derived.server.cores ?? '—'],
                [t('clickhouse.rtt'), `${format.number(derived.server.latencyMs, 1)} ms`],
                [t('clickhouse.cpu'), format.percent(derived.cpu.share, 0)],
                [t('clickhouse.resident'), format.bytes(memory.resident)],
                [t('clickhouse.osMemory'), t('clickhouse.osMemoryValue', { available: format.bytes(memory.osAvailable), total: format.bytes(memory.osTotal) })],
                [t('clickhouse.storage'), t('clickhouse.storageValue', { bytes: format.bytes(derived.storage.bytes), rows: format.compact(derived.storage.rows), tables: derived.storage.tables ?? '—' })],
              ]}
            />
          </Panel>
          <Panel title={t('clickhouse.disks')} icon="database" actions={<ExploreButton href={explore('ch.disks')}>{t('clickhouse.explore')}</ExploreButton>}>
            <div className="stack">
              {derived.disks.map((disk) => (
                <div key={disk.name} className="stack" style={{ gap: 4 }}>
                  <div className="row" style={{ justifyContent: 'space-between' }}>
                    <span className="mono xs">{disk.name}</span>
                    <span className="faint xs">{t('clickhouse.diskValue', { free: format.bytes(disk.free), total: format.bytes(disk.total) })}</span>
                  </div>
                  <Meter ratio={disk.usedShare} />
                </div>
              ))}
            </div>
          </Panel>
          <Panel title={t('clickhouse.background')} icon="layers" actions={<ExploreButton href={explore('ch.merges')}>{t('clickhouse.explore')}</ExploreButton>}>
            <Kv
              items={[
                [t('clickhouse.merges'), derived.merges.running],
                [t('clickhouse.mutationsRunning'), derived.merges.mutationsRunning],
                [t('clickhouse.pool'), derived.merges.poolSize ? `${derived.merges.poolUsed ?? 0}/${derived.merges.poolSize}` : '—'],
                [t('clickhouse.pendingMutations'), derived.mutations.pending ? t('clickhouse.pendingMutationsValue', { count: derived.mutations.pending, age: format.duration(derived.mutations.oldestAgeSec ?? 0) }) : 0],
                [t('clickhouse.distributed'), t('clickhouse.distributedValue', { pending: derived.distributed.pendingFiles, broken: derived.distributed.brokenFiles })],
              ]}
            />
          </Panel>
        </div>
      </div>

      <div className="grid cols-2 align-start">
        <Panel title={t('clickhouse.tables')} icon="columns" actions={<ExploreButton href={explore('ch.tables')}>{t('clickhouse.explore')}</ExploreButton>}>
          {derived.tables.length ? (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>{t('clickhouse.table')}</th>
                    <th>{t('clickhouse.engine')}</th>
                    <th className="num">{t('clickhouse.rows')}</th>
                    <th className="num">{t('clickhouse.size')}</th>
                    <th className="num">{t('clickhouse.partsCol')}</th>
                  </tr>
                </thead>
                <tbody>
                  {derived.tables.slice(0, 12).map((table) => (
                    <tr key={`${table.database}.${table.table}`}>
                      <td className="mono xs">
                        <ExploreText href={explore('ch.columns', { database: table.database, table: table.table })}>{`${table.database}.${table.table}`}</ExploreText>
                      </td>
                      <td className="xs">{table.engine}</td>
                      <td className="num">{format.compact(table.rows)}</td>
                      <td className="num">{format.bytes(table.bytes)}</td>
                      <td className="num">{table.parts}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title={t('clickhouse.noTables')} />
          )}
        </Panel>
        <div className="stack-lg">
          <Panel title={t('clickhouse.errors')} icon="alert" actions={<ExploreButton href={explore('ch.errors')}>{t('clickhouse.explore')}</ExploreButton>}>
            {derived.errors.recent.length ? (
              <div className="stack">
                <span className="faint xs">{t('clickhouse.errorsRate', { rate: derived.errors.newPerMin === null ? '—' : format.number(derived.errors.newPerMin, 1) })}</span>
                <div className="table-wrap">
                  <table className="table">
                    <tbody>
                      {derived.errors.recent.slice(0, 8).map((error) => (
                        <tr key={error.name}>
                          <td className="mono xs">{error.name}</td>
                          <td className="num">{format.number(error.count)}</td>
                          <td className="xs">{format.dateTime(error.lastAt.includes('T') ? error.lastAt : `${error.lastAt.replace(' ', 'T')}Z`)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <Empty title={t('clickhouse.noErrors')} />
            )}
          </Panel>
          {derived.mutations.failing.length ? (
            <Panel title={t('clickhouse.failingMutations')} icon="alert" actions={<ExploreButton href={explore('ch.mutations')}>{t('clickhouse.explore')}</ExploreButton>}>
              <div className="stack">
                {derived.mutations.failing.map((mutation) => (
                  <div key={`${mutation.database}.${mutation.table}.${mutation.id}`} className="row wrap">
                    <span className="mono xs">{`${mutation.database}.${mutation.table}`}</span>
                    <Chip tone="crit">{mutation.code || mutation.id}</Chip>
                    <span className="faint xs">{mutation.ageSec === null ? '' : format.duration(mutation.ageSec)}</span>
                  </div>
                ))}
              </div>
            </Panel>
          ) : null}
        </div>
      </div>
    </div>
  );
}
