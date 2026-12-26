'use client';

import type { ReactNode } from 'react';
import useSWR from 'swr';
import type { RedisDerived } from '@/core/redis/derive';
import { evictsWhenFull } from '@/core/redis/derive';
import { readableAddress } from '@/core/remote/model';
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
import { TechLogo } from '@/shared/ui/tech-logos';
import { AnalyseButton, AskClaudeButton } from '@/features/assistant/components/ask-claude';
import type { ChartPreset } from '@/features/nats/components/history-chart';
import { HistoryChart } from '@/features/nats/components/history-chart';
import { collectNowAction } from '@/features/resources/actions';
import { CollectNotice } from '@/features/resources/components/collect-error';

/**
 * A Redis server as an operator reads one: how busy it is, how full, how well it caches,
 * how fast it answers (from here and inside the server, per command), who is connected,
 * and whether its data is safe — persisted and replicated.
 */
export function RedisScreen({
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
  const { data } = useSWR<ResourceLive>(`/api/resources/${initial.id}/live`, fetchJson, { refreshInterval: 3000, fallbackData: initial });
  const live = data ?? initial;
  const derived = live.derived?.kind === 'redis' ? (live.derived as RedisDerived) : null;
  const ms = (value: number | null | undefined, digits = 1) => (value === null || value === undefined ? '—' : `${format.number(value, digits)} ms`);
  const usec = (value: number | null | undefined) => (value === null || value === undefined ? '—' : value >= 1000 ? `${format.number(value / 1000, 2)} ms` : `${format.number(value, 0)} µs`);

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

  const memory = derived.memory;
  const rates = derived.rates;
  const persistenceFailed = derived.persistence.rdbStatus === 'err' || (derived.persistence.aofEnabled && derived.persistence.aofStatus === 'err');
  const presets: ChartPreset[] = [
    { id: 'ops', label: 'chart.redisOps', unit: 'rate', keys: [{ key: 'redis.ops_rate', label: t('redis.kpi.ops') }, { key: 'redis.hits_rate', label: t('redis.hits') }, { key: 'redis.misses_rate', label: t('redis.misses') }] },
    { id: 'latency', label: 'chart.latency', unit: 'number', keys: [{ key: 'redis.latency_ms', label: t('redis.rtt') }, { key: 'redis.rtt_p50', label: 'p50' }, { key: 'redis.rtt_p95', label: 'p95' }, { key: 'redis.rtt_p99', label: 'p99' }] },
    { id: 'memory', label: 'chart.redisMemory', unit: 'percent', keys: [{ key: 'redis.mem_pct', label: t('redis.memoryUsed') }] },
    { id: 'memoryBytes', label: 'chart.redisMemoryBytes', unit: 'bytes', keys: [{ key: 'redis.mem_used', label: t('redis.memoryUsed') }, { key: 'redis.mem_rss', label: 'RSS' }] },
    { id: 'hits', label: 'chart.redisHitRatio', unit: 'percent', keys: [{ key: 'redis.hit_ratio', label: t('redis.kpi.hitRatio') }] },
    { id: 'evictions', label: 'chart.redisEvictions', unit: 'rate', keys: [{ key: 'redis.evicted_rate', label: t('redis.evicted') }, { key: 'redis.expired_rate', label: t('redis.expired') }] },
    { id: 'clients', label: 'chart.redisClients', unit: 'number', keys: [{ key: 'redis.clients', label: t('redis.kpi.clients') }, { key: 'redis.blocked', label: t('redis.blocked') }] },
    { id: 'network', label: 'chart.redisNetwork', unit: 'bytes', keys: [{ key: 'redis.net_in_rate', label: t('redis.netIn') }, { key: 'redis.net_out_rate', label: t('redis.netOut') }] },
    { id: 'cpu', label: 'chart.cpu', unit: 'percent', keys: [{ key: 'redis.cpu', label: 'CPU' }] },
    { id: 'keys', label: 'chart.redisKeys', unit: 'number', keys: [{ key: 'redis.keys', label: t('redis.keys') }, { key: 'redis.expires', label: t('redis.withTtl') }] },
    ...derived.commands.slice(0, 5).map((command) => ({
      id: `cmd-${command.name}`,
      label: 'chart.redisCommand' as const,
      unit: 'number' as const,
      keys: [
        { key: `redis.cmd.${command.name}.p50`, label: `${command.name} p50 (µs)` },
        { key: `redis.cmd.${command.name}.p99`, label: `${command.name} p99 (µs)` },
      ],
    })),
  ];

  return (
    <div className="page">
      <PageHead
        eyebrow={<Trail steps={[{ label: t('nav.resources'), href: `/p/${project.slug}/resources` }]} />}
        title={
          <span className="row" style={{ gap: 12 }}>
            <TechLogo tech="redis" size={24} />
            {live.name}
            <StatusChip status={live.status} />
          </span>
        }
        lede={
          <span className="row wrap" style={{ gap: 8 }}>
            <span className="mono">{readableAddress(derived.address)}</span>
            <span className="faint">·</span>
            <span>{t('redis.versionRole', { version: derived.version ?? '—', role: derived.replication.role ?? '—' })}</span>
          </span>
        }
        actions={actions}
      />
      <CollectNotice error={live.error} />
      {(rates.oom ?? 0) > 0 ? <Notice tone="crit">{t('redis.notice.oom')}</Notice> : null}
      {persistenceFailed ? <Notice tone="crit">{t('redis.notice.persistence')}</Notice> : null}
      {derived.restarted ? <Notice tone="warn">{t('redis.notice.restarted')}</Notice> : null}
      {memory.max === null && derived.source.direct ? <Notice tone="warn">{t('redis.notice.noMaxmemory')}</Notice> : null}
      {!derived.source.direct && derived.source.provider ? <Notice>{t('redis.notice.providerOnly', { error: derived.source.directError ?? t('redis.notice.noAddress') })}</Notice> : null}
      {derived.source.providerError ? <Notice tone="warn">{t('redis.notice.providerError', { error: derived.source.providerError })}</Notice> : null}

      <div className="grid cols-4">
        <div className="panel tile">
          <span className="tile-label">
            <Icon name="activity" size={14} />
            {t('redis.kpi.ops')}
          </span>
          <span className="tile-value">
            <AnimatedNumber value={rates.ops} format={(value) => format.compact(value)} />
            <small>{t('unit.opsPerSec')}</small>
          </span>
          <span className="tile-sub">{t('redis.kpi.opsSub', { cpu: format.percent(rates.cpuPct === null ? null : rates.cpuPct / 100, 0) })}</span>
          <Sparkline values={live.recent['redis.ops_rate'] ?? []} fluid color="var(--chart-4)" />
        </div>
        <div className={`panel tile ${evictsWhenFull(memory.policy) ? '' : (memory.usedPct ?? 0) >= 0.95 ? 'crit' : (memory.usedPct ?? 0) >= 0.8 ? 'warn' : ''}`}>
          <span className="tile-label">
            <Icon name="database" size={14} />
            {t('redis.kpi.memory')}
          </span>
          <span className="tile-value">{memory.usedPct === null ? format.bytes(memory.used) : format.percent(memory.usedPct, 0)}</span>
          <span className="tile-sub">
            {memory.max === null ? t('redis.kpi.memoryNoMax') : t('redis.kpi.memorySub', { used: format.bytes(memory.used), max: format.bytes(memory.max) })}
            {evictsWhenFull(memory.policy) ? ` · ${t('redis.kpi.evictsWhenFull')}` : ''}
          </span>
          <Sparkline values={live.recent[memory.max === null ? 'redis.mem_used' : 'redis.mem_pct'] ?? []} fluid color="var(--chart-5)" />
        </div>
        <div className={`panel tile ${rates.hitRatio !== null && rates.hitRatio < 0.8 ? 'warn' : ''}`}>
          <span className="tile-label">
            <Icon name="check" size={14} />
            {t('redis.kpi.hitRatio')}
          </span>
          <span className="tile-value">{format.percent(rates.hitRatio, 1)}</span>
          <span className="tile-sub">{t('redis.kpi.hitRatioSub', { lifetime: format.percent(derived.lifetimeHitRatio, 1) })}</span>
          <Sparkline values={live.recent['redis.hit_ratio'] ?? []} fluid color="var(--chart-2)" />
        </div>
        <div className="panel tile">
          <span className="tile-label">
            <Icon name="clock" size={14} />
            {t('redis.kpi.latency')}
          </span>
          <span className="tile-value">
            <AnimatedNumber value={derived.latencyMs} format={(value) => format.number(value, 1)} />
            <small>ms</small>
          </span>
          <span className="tile-sub">{derived.latencyMs === null ? t('redis.kpi.latencyNoDirect') : t('redis.kpi.latencySub', { p50: ms(derived.rtt.p50), p95: ms(derived.rtt.p95), p99: ms(derived.rtt.p99) })}</span>
          <Sparkline values={live.recent['redis.latency_ms'] ?? []} fluid color="var(--chart-1)" />
        </div>
      </div>

      <div className="grid cols-3">
        <Panel title={t('redis.memory')} icon="database">
          <div className="stack">
            {memory.usedPct !== null ? (
              <>
                <div className="row spread">
                  <span className="muted small">{t('redis.memoryUsed')}</span>
                  <b className="num">{format.percent(memory.usedPct, 1)}</b>
                </div>
                <Meter ratio={memory.usedPct} tone={evictsWhenFull(memory.policy) ? 'accent' : undefined} />
              </>
            ) : null}
            <Kv
              items={[
                [t('redis.memoryUsed'), format.bytes(memory.used)],
                [t('redis.memoryPeak'), format.bytes(memory.peak)],
                ['RSS', format.bytes(memory.rss)],
                [t('redis.maxmemory'), memory.max === null ? t('redis.unlimited') : format.bytes(memory.max)],
                [t('redis.policy'), <span key="policy" className="mono xs">{memory.policy ?? '—'}</span>],
                [t('redis.fragmentation'), memory.fragmentation === null ? '—' : `×${format.number(memory.fragmentation, 2)}`],
                [t('redis.evicted'), format.rate(rates.evicted)],
                [t('redis.expired'), format.rate(rates.expired)],
              ]}
            />
          </div>
        </Panel>
        <Panel title={t('redis.clientsNetwork')} icon="users">
          <div className="stack">
            {derived.clients.usedPct !== null ? (
              <>
                <div className="row spread">
                  <span className="muted small">{t('redis.kpi.clients')}</span>
                  <b className="num">
                    {format.number(derived.clients.connected)} / {format.number(derived.clients.max)}
                  </b>
                </div>
                <Meter ratio={derived.clients.usedPct} />
              </>
            ) : null}
            <Kv
              items={[
                [t('redis.kpi.clients'), format.number(derived.clients.connected)],
                [t('redis.blocked'), format.number(derived.clients.blocked)],
                [t('redis.rejected'), format.rate(rates.rejected)],
                [t('redis.newConnections'), format.rate(rates.connections)],
                [t('redis.netIn'), `${format.bytes(rates.netIn)}/s`],
                [t('redis.netOut'), `${format.bytes(rates.netOut)}/s`],
                [t('redis.errorReplies'), format.rate(rates.errors)],
              ]}
            />
          </div>
        </Panel>
        <Panel title={t('redis.durability')} icon="shield">
          <Kv
            items={[
              [t('redis.role'), derived.replication.role ?? '—'],
              ...(derived.replication.role === 'slave'
                ? ([
                    [t('redis.link'), <Chip key="link" tone={derived.replication.linkStatus === 'up' ? 'ok' : 'crit'}>{derived.replication.linkStatus ?? '—'}</Chip>],
                    [t('redis.lastIo'), derived.replication.lastIoSec === null ? '—' : format.duration(derived.replication.lastIoSec)],
                  ] as [string, ReactNode][])
                : ([[t('redis.replicas'), format.number(derived.replication.connectedReplicas)]] as [string, ReactNode][])),
              ...derived.replication.replicas.map(
                (replica) =>
                  [
                    <span key={`r-${replica.address}`} className="mono xs">{replica.address}</span>,
                    t('redis.replicaState', { state: replica.state, lag: replica.lagSec === null ? '—' : format.duration(replica.lagSec) }),
                  ] as [ReactNode, ReactNode],
              ),
              [t('redis.rdb'), <Chip key="rdb" tone={derived.persistence.rdbStatus === 'err' ? 'crit' : 'ok'}>{derived.persistence.rdbStatus ?? '—'}</Chip>],
              [t('redis.lastSave'), derived.persistence.rdbLastSaveAgeSec === null ? '—' : t('redis.ago', { ago: format.duration(derived.persistence.rdbLastSaveAgeSec) })],
              [t('redis.unsaved'), format.number(derived.persistence.rdbChangesSinceSave)],
              [t('redis.aof'), derived.persistence.aofEnabled ? <Chip key="aof" tone={derived.persistence.aofStatus === 'err' ? 'crit' : 'ok'}>{derived.persistence.aofStatus ?? 'on'}</Chip> : t('redis.off')],
            ]}
          />
        </Panel>
      </div>

      {derived.managed ? (
        <Panel title={t('redis.managed.title')} icon="cloud" actions={<TechLogo tech="gcp" size={18} />}>
          <div className="grid cols-2" style={{ gap: 16 }}>
            <Kv
              items={[
                [t('redis.managed.service'), t(`redis.platform.${derived.platform}` as MessageKey)],
                [t('redis.managed.state'), <Chip key="state" tone={derived.managed.state === 'READY' ? 'ok' : 'warn'}>{derived.managed.state ?? '—'}</Chip>],
                [t('redis.managed.tier'), derived.managed.tier ?? '—'],
                [t('redis.managed.size'), derived.managed.memorySizeGb === null ? '—' : `${format.number(derived.managed.memorySizeGb)} GB`],
                [t('redis.version'), derived.managed.version ?? '—'],
                [t('redis.managed.endpoint'), <span key="host" className="mono xs">{derived.managed.host ? `${derived.managed.host}:${derived.managed.port ?? 6379}` : '—'}</span>],
              ]}
            />
            <Kv
              items={[
                [t('redis.replicas'), `${format.number(derived.managed.replicaCount)}${derived.managed.readReplicas ? ` · ${t('redis.managed.readReplicas')}` : ''}`],
                [t('redis.managed.auth'), derived.managed.authEnabled === null ? '—' : derived.managed.authEnabled ? t('redis.on') : t('redis.off')],
                [t('redis.managed.transit'), derived.managed.transitEncryption === null ? '—' : derived.managed.transitEncryption ? 'TLS' : t('redis.off')],
                [t('redis.managed.persistence'), derived.managed.persistenceMode ?? '—'],
                [
                  t('redis.managed.maintenance'),
                  derived.managed.maintenance ? `${format.dateTime(derived.managed.maintenance.start)} · ${t('redis.managed.in', { time: format.ago(derived.managed.maintenance.start) })}` : t('redis.managed.noMaintenance'),
                ],
                [t('redis.managed.systemMemory'), format.percent(derived.systemMemoryRatio, 0)],
              ]}
            />
          </div>
        </Panel>
      ) : null}

      <div className="grid cols-2">
        <Panel title={t('redis.commands')} icon="zap">
          {derived.commands.length ? (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>{t('redis.command')}</th>
                    <th className="num">{t('redis.calls')}</th>
                    <th className="num">{t('redis.avg')}</th>
                    <th className="num">p50</th>
                    <th className="num">p99</th>
                    <th className="num">p99.9</th>
                    <th className="num">{t('redis.failed')}</th>
                  </tr>
                </thead>
                <tbody>
                  {derived.commands.map((command) => (
                    <tr key={command.name}>
                      <td className="mono">{command.name}</td>
                      <td className="num">{command.callsRate !== null ? format.rate(command.callsRate) : format.compact(command.calls)}</td>
                      <td className="num">{usec(command.usecPerCall)}</td>
                      <td className="num">{usec(command.p50)}</td>
                      <td className="num">{usec(command.p99)}</td>
                      <td className="num">{usec(command.p999)}</td>
                      <td className="num">{format.compact(command.failed + command.rejected)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <span className="muted small">{t('redis.noCommands')}</span>
          )}
          <div className="hint" style={{ marginTop: 8 }}>
            {t('redis.commandsHint')}
          </div>
        </Panel>
        <Panel title={t('redis.keyspace')} icon="layers">
          <div className="stack">
            <Kv
              items={[
                [t('redis.keys'), format.number(derived.keyspace.keys)],
                [t('redis.withTtl'), format.number(derived.keyspace.expires)],
              ]}
            />
            {derived.keyspace.dbs.length ? (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>{t('redis.db')}</th>
                      <th className="num">{t('redis.keys')}</th>
                      <th className="num">{t('redis.withTtl')}</th>
                      <th className="num">{t('redis.avgTtl')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {derived.keyspace.dbs.map((db) => (
                      <tr key={db.db}>
                        <td className="mono">{db.db}</td>
                        <td className="num">{format.number(db.keys)}</td>
                        <td className="num">{format.number(db.expires)}</td>
                        <td className="num">{db.avgTtlMs === null ? '—' : format.duration(db.avgTtlMs / 1000)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
            {derived.errors.length ? (
              <>
                <span className="label">{t('redis.errorTypes')}</span>
                <div className="row wrap" style={{ gap: 6 }}>
                  {derived.errors.slice(0, 6).map((error) => (
                    <Chip key={error.type} tone={error.type === 'OOM' ? 'crit' : 'warn'}>
                      {error.type} · {format.compact(error.count)}
                    </Chip>
                  ))}
                </div>
              </>
            ) : null}
          </div>
        </Panel>
      </div>

      <div className="split">
        <Panel title={t('nats.history')} icon="clock">
          <HistoryChart resourceId={live.id} presets={presets} />
        </Panel>
        <div className="stack-lg">
          <Panel title={t('redis.server')} icon="server">
            <Kv
              items={[
                [t('redis.version'), derived.version ?? '—'],
                [t('redis.mode'), derived.mode ?? '—'],
                [t('redis.uptime'), derived.uptimeSec === null ? '—' : format.duration(derived.uptimeSec)],
                ['CPU', format.percent(rates.cpuPct === null ? null : rates.cpuPct / 100, 0)],
                [t('redis.slowlog'), format.number(derived.slowlogLen)],
                [
                  t('redis.usedBy'),
                  users.length ? (
                    <span key="users" className="row wrap">
                      {users.map((name) => (
                        <Chip key={name}>{name}</Chip>
                      ))}
                    </span>
                  ) : (
                    t('redis.noUsers')
                  ),
                ],
              ]}
            />
          </Panel>
          <Panel title={t('analysis.title')} icon="assistant">
            {allowed('assistant.analyses') ? <AnalyseButton projectId={project.id} resourceId={live.id} /> : <span className="muted small">{t('analysis.noPermission')}</span>}
          </Panel>
        </div>
      </div>
    </div>
  );
}
