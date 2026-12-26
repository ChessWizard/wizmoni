'use client';

import useSWR from 'swr';
import type { NatsDerived } from '@/core/nats/derive';
import { useAllowed } from '@/features/access/components/access-provider';
import type { ResourceLive } from '@/services/live/views';
import { useTranslator } from '@/shared/i18n/provider';
import { fetchJson } from '@/shared/lib/fetcher';
import { useFormat } from '@/shared/lib/format';
import { AnimatedNumber, Gauge, Meter, QueueTank, Sparkline } from '@/shared/ui/charts';
import { Icon } from '@/shared/ui/icons';
import { ActionButton } from '@/shared/ui/interactive';
import { ButtonLink, Chip, Empty, Kv, Notice, PageHead, Panel, Trail } from '@/shared/ui/primitives';
import { StatusChip } from '@/shared/ui/status';
import { AnalyseButton, AskClaudeButton } from '@/features/assistant/components/ask-claude';
import { collectNowAction } from '@/features/resources/actions';
import { CollectNotice } from '@/features/resources/components/collect-error';
import type { ChartPreset } from './history-chart';
import { HistoryChart } from './history-chart';
import { PipelineView } from './pipeline-view';
import { StreamTools } from './stream-tools';
import { TechLogo } from '@/shared/ui/tech-logos';

export function NatsScreen({
  project,
  initial,
  hasClient,
  workerNames,
}: {
  project: { id: string; slug: string; name: string };
  initial: ResourceLive;
  hasClient: boolean;
  workerNames: Record<string, string>;
}) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const { data } = useSWR<ResourceLive>(`/api/resources/${initial.id}/live`, fetchJson, { refreshInterval: 2000, fallbackData: initial });
  const live = data ?? initial;
  const derived = live.derived?.kind === 'nats' ? (live.derived as NatsDerived) : null;
  const recent = live.recent;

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

  const { server, jetstream } = derived;
  const clientIn = server.traffic.clientInMsgsRate ?? server.inMsgsRate;
  const clientOut = server.traffic.clientOutMsgsRate ?? server.outMsgsRate;
  const betweenRate = server.traffic.routeInMsgsRate === null ? null : server.traffic.routeInMsgsRate + (server.traffic.linkInMsgsRate ?? 0);
  const between = (
    <div className="panel tile">
      <span className="tile-label">
        <Icon name="cluster" size={14} />
        {t('nats.kpi.routeIn')}
      </span>
      <span className="tile-value">
        {format.compact(betweenRate)}
        <small>{t('unit.perSec')}</small>
      </span>
      <span className="tile-sub">{server.routes > 0 || server.leafnodes > 0 || server.gateways > 0 ? t('cluster.kpi.betweenSub') : t('nats.kpi.standalone')}</span>
    </div>
  );
  const presets: ChartPreset[] = [
    ...(jetstream.enabled
      ? [
          {
            id: 'work',
            label: 'chart.work' as const,
            unit: 'rate' as const,
            keys: [
              { key: 'total.pub_rate', label: t('nats.kpi.published') },
              { key: 'total.processed_rate', label: t('nats.kpi.processed') },
            ],
          },
        ]
      : []),
    {
      id: 'throughput',
      label: 'chart.clientTraffic',
      unit: 'rate',
      keys: [
        { key: 'server.client_in_rate', label: t('nats.kpi.clientIn') },
        { key: 'server.client_out_rate', label: t('nats.kpi.clientOut') },
        { key: 'server.route_in_rate', label: t('nats.kpi.routeIn') },
      ],
    },
    { id: 'bytes', label: 'chart.bytes', unit: 'bytes', keys: [{ key: 'server.in_bytes_rate', label: t('nats.kpi.inBytes') }, { key: 'server.out_bytes_rate', label: t('nats.kpi.outBytes') }] },
    { id: 'storage', label: 'chart.storage', unit: 'bytes', keys: [{ key: 'js.storage', label: t('nats.kpi.storage') }, { key: 'js.projected_storage', label: t('nats.kpi.projected') }] },
    { id: 'backlog', label: 'chart.backlog', unit: 'number', keys: [{ key: 'total.backlog', label: t('nats.kpi.backlog') }] },
    { id: 'cpu', label: 'chart.cpu', unit: 'percent', keys: [{ key: 'server.cpu', label: 'CPU' }] },
    { id: 'memory', label: 'chart.memory', unit: 'bytes', keys: [{ key: 'server.mem', label: t('nats.kpi.memory') }] },
    ...derived.streams.map((stream) => ({
      id: `stream-${stream.name}`,
      label: 'chart.stream' as const,
      unit: 'rate' as const,
      keys: [{ key: `stream.${stream.name}.pub_rate`, label: stream.name }],
    })),
    ...derived.consumers.map((consumer) => ({
      id: `consumer-${consumer.key}`,
      label: 'chart.consumer' as const,
      unit: 'number' as const,
      keys: [
        { key: `consumer.${consumer.key}.backlog`, label: `${consumer.key} · ${t('consumer.backlog')}` },
        { key: `consumer.${consumer.key}.ack_rate`, label: `${consumer.key} · ${t('consumer.ackRate')}` },
      ],
    })),
  ];

  const maxBacklog = Math.max(1, ...derived.consumers.map((consumer) => consumer.backlog));

  return (
    <div className="page">
      <PageHead
        eyebrow={<Trail steps={[{ label: t('nav.resources'), href: `/p/${project.slug}/resources` }]} />}
        title={
          <span className="row" style={{ gap: 12 }}>
            <TechLogo tech="nats" size={24} />
            {live.name}
            <StatusChip status={live.status} />
          </span>
        }
        lede={t('nats.lede', { version: server.version, uptime: format.duration(server.uptimeSec), latency: format.number(server.latencyMs) })}
        actions={actions}
      />
      <CollectNotice error={live.error} />
      {server.restarted ? <Notice tone="warn">{t('nats.restarted')}</Notice> : null}

      <div className="grid cols-6">
        {jetstream.enabled ? (
          <>
            <div className="panel tile span-2">
              <span className="tile-label">
                <Icon name="activity" size={14} />
                {t('nats.kpi.published')}
              </span>
              <span className="tile-value">
                <AnimatedNumber value={derived.totals.pubRate} format={(value) => format.compact(value)} />
                <small>{t('unit.perSec')}</small>
              </span>
              <span className="tile-sub">{t('nats.kpi.publishedSub', { bytes: format.bytes(derived.totals.bytesRate) })}</span>
              <Sparkline values={recent['total.pub_rate'] ?? []} fluid />
            </div>
            <div className="panel tile span-2">
              <span className="tile-label">
                <Icon name="zap" size={14} />
                {t('nats.kpi.processed')}
              </span>
              <span className="tile-value">
                <AnimatedNumber value={derived.totals.processedRate} format={(value) => format.compact(value)} />
                <small>{t('unit.perSec')}</small>
              </span>
              <span className="tile-sub">{t('nats.kpi.processedSub')}</span>
              <Sparkline values={recent['total.processed_rate'] ?? []} fluid color="var(--chart-2)" />
            </div>
            <div className="tile-pair span-2">
              <div className="panel tile" title={t('nats.kpi.clientTrafficHint')}>
                <span className="tile-label">
                  <Icon name="split" size={14} />
                  {t('cluster.kpi.traffic')}
                </span>
                <span className="tile-value">
                  {format.compact(clientIn)}
                  <small>{t('cluster.kpi.in')}</small> {format.compact(clientOut)}
                  <small>{t('cluster.kpi.out')}</small>
                </span>
                <span className="tile-sub">{t('cluster.kpi.trafficSub')}</span>
              </div>
              {between}
            </div>
          </>
        ) : (
          <>
            <div className="panel tile span-2">
              <span className="tile-label">
                <Icon name="activity" size={14} />
                {t('nats.kpi.clientIn')}
              </span>
              <span className="tile-value">
                <AnimatedNumber value={clientIn} format={(value) => format.compact(value)} />
                <small>{t('unit.perSec')}</small>
              </span>
              <span className="tile-sub">{format.bytes(server.traffic.clientInBytesRate ?? server.inBytesRate)}/s</span>
              <Sparkline values={recent['server.client_in_rate'] ?? []} fluid />
            </div>
            <div className="panel tile span-2">
              <span className="tile-label">
                <Icon name="zap" size={14} />
                {t('nats.kpi.clientOut')}
              </span>
              <span className="tile-value">
                <AnimatedNumber value={clientOut} format={(value) => format.compact(value)} />
                <small>{t('unit.perSec')}</small>
              </span>
              <span className="tile-sub">{format.bytes(server.traffic.clientOutBytesRate ?? server.outBytesRate)}/s</span>
              <Sparkline values={recent['server.client_out_rate'] ?? []} fluid color="var(--chart-2)" />
            </div>
            <div className="tile-pair span-2">{between}</div>
          </>
        )}
        <div className="panel tile span-2">
          <span className="tile-label">
            <Icon name="layers" size={14} />
            {t('nats.kpi.backlog')}
          </span>
          <span className="tile-value">
            <AnimatedNumber value={derived.totals.backlog} format={(value) => format.compact(value)} />
          </span>
          <span className="tile-sub">{t('nats.kpi.messagesStored', { count: format.compact(derived.totals.messages) })}</span>
          <Sparkline values={recent['total.backlog'] ?? []} fluid color="var(--chart-4)" />
        </div>
        <div className="tile-pair">
          <div className="panel tile">
            <span className="tile-label">CPU</span>
            <span className="tile-value">
              {format.number(server.cpu, 1)}
              <small>%</small>
            </span>
            <span className="tile-sub">{t('nats.kpi.cores', { cores: server.cores, procs: server.gomaxprocs })}</span>
          </div>
          <div className="panel tile">
            <span className="tile-label">{t('nats.kpi.memory')}</span>
            <span className="tile-value">{format.bytes(server.memBytes)}</span>
          </div>
        </div>
        <div className="tile-pair">
          <div className="panel tile">
            <span className="tile-label">{t('nats.kpi.connections')}</span>
            <span className="tile-value">{format.number(server.connections)}</span>
            <span className="tile-sub">{t('nats.kpi.totalConnections', { count: format.compact(server.totalConnections) })}</span>
          </div>
          <div className={`panel tile ${server.slowConsumers > 0 ? 'warn' : ''}`}>
            <span className="tile-label">{t('nats.kpi.slow')}</span>
            <span className="tile-value">{format.number(server.slowConsumers)}</span>
            <span className="tile-sub">{t('nats.kpi.sinceStart')}</span>
          </div>
        </div>
        <div className="panel tile span-2">
          <span className="tile-label">{t('nats.kpi.security')}</span>
          <div className="row wrap">
            <Chip tone={server.authRequired ? 'ok' : 'warn'}>{server.authRequired ? t('nats.auth.required') : t('nats.auth.open')}</Chip>
            <Chip tone={server.tlsRequired ? 'ok' : 'muted'}>{server.tlsRequired ? 'TLS' : t('nats.tls.off')}</Chip>
            {server.monitorPublic ? <Chip tone="crit">{t('nats.monitor.public')}</Chip> : <Chip tone="ok">{t('nats.monitor.private')}</Chip>}
          </div>
          <span className="tile-sub">{t('nats.kpi.maxPayload', { size: format.bytes(server.maxPayload) })}</span>
        </div>
      </div>

      <div className="split">
        <Panel title={t('nats.pipeline')} icon="topology" glow>
          <PipelineView derived={derived} workerNames={workerNames} />
        </Panel>
        <Panel title={t('nats.jetstream')} icon="resources">
          <div className="row wrap" style={{ gap: 18, alignItems: 'center' }}>
            <Gauge ratio={jetstream.storagePct} label={format.percent(jetstream.storagePct, 0)} sub={t('nats.kpi.storage')} />
            <div className="grow">
              <Kv
                items={[
                  [t('nats.js.used'), format.bytes(jetstream.storageUsed)],
                  [t('nats.js.limit'), format.bytes(jetstream.storageMax)],
                  [t('nats.js.projected'), format.bytes(jetstream.projectedStorage)],
                  [t('nats.js.storeDir'), <span key="dir" className="mono xs">{jetstream.storeDir || '—'}</span>],
                  [t('nats.js.sync'), format.duration(jetstream.syncIntervalSec)],
                  [t('nats.js.apiErrors'), format.number(jetstream.apiErrors)],
                ]}
              />
            </div>
          </div>
          {jetstream.projectedStorage !== null && jetstream.storageMax > 0 ? (
            <div className="stack" style={{ marginTop: 14 }}>
              <span className="faint xs">{t('nats.js.projectionNote')}</span>
              <Meter ratio={jetstream.projectedStorage / jetstream.storageMax} />
            </div>
          ) : null}
        </Panel>
      </div>

      <Panel title={t('nats.streams')} icon="layers">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{t('stream.col.name')}</th>
                <th className="num">{t('stream.col.messages')}</th>
                <th className="num">{t('stream.col.size')}</th>
                <th className="num">{t('stream.col.avg')}</th>
                <th className="num">{t('stream.col.rate')}</th>
                <th>{t('stream.col.trend')}</th>
                <th>{t('stream.col.limits')}</th>
                <th className="num">{t('stream.col.projected')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {derived.streams.map((stream) => (
                <tr key={stream.name}>
                  <td>
                    <div className="row">
                      <b>{stream.name}</b>
                      {stream.isDlq ? <Chip tone="crit">DLQ</Chip> : null}
                    </div>
                    <div className="mono xs faint trunc" style={{ maxWidth: 260 }} title={stream.subjects.join(', ')}>
                      {stream.subjects.join(', ')}
                    </div>
                  </td>
                  <td className="num">{format.compact(stream.messages)}</td>
                  <td className="num">{format.bytes(stream.bytes)}</td>
                  <td className="num">{format.bytes(stream.avgMsgSize)}</td>
                  <td className="num">{format.rate(stream.pubRate)}</td>
                  <td>
                    <Sparkline values={recent[`stream.${stream.name}.pub_rate`] ?? []} width={110} height={26} />
                  </td>
                  <td className="small">
                    <div>{t('stream.maxAge', { age: stream.maxAgeSec ? format.duration(stream.maxAgeSec) : '∞' })}</div>
                    <div className={stream.maxBytes > 0 ? 'faint xs' : 'xs'} style={stream.maxBytes > 0 ? undefined : { color: 'var(--warn)' }}>
                      {stream.maxBytes > 0 ? t('stream.maxBytes', { size: format.bytes(stream.maxBytes) }) : t('stream.noByteLimit')}
                    </div>
                  </td>
                  <td className="num">{format.bytes(stream.projectedBytes)}</td>
                  <td>
                    <StreamTools resourceId={live.id} stream={stream.name} hasClient={hasClient} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel title={t('nats.consumers')} icon="worker">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{t('consumer.col.name')}</th>
                <th>{t('consumer.col.queue')}</th>
                <th>{t('consumer.col.saturation')}</th>
                <th className="num">{t('consumer.ackRate')}</th>
                <th className="num">{t('consumer.arrival')}</th>
                <th className="num">{t('consumer.growth')}</th>
                <th className="num">{t('consumer.drain')}</th>
                <th className="num">{t('consumer.redelivered')}</th>
                <th className="num">{t('consumer.instances')}</th>
              </tr>
            </thead>
            <tbody>
              {derived.consumers.map((consumer) => {
                const tone = consumer.pushBound === false && consumer.backlog > 0 ? 'crit' : consumer.saturation !== null && consumer.saturation >= 0.9 ? 'crit' : consumer.backlog > 0 && (consumer.backlogGrowth ?? 0) > 0 ? 'warn' : 'ok';
                return (
                  <tr key={consumer.key}>
                    <td>
                      <b>{consumer.name}</b>
                      <div className="mono xs faint">
                        {consumer.stream} · {consumer.filter || '>'}
                      </div>
                      <div className="row xs faint" style={{ gap: 6 }}>
                        <span>{t('consumer.ackWait', { wait: format.duration(consumer.ackWaitSec) })}</span>
                        <span>· {t('consumer.maxDeliver', { max: consumer.maxDeliver > 0 ? consumer.maxDeliver : '∞' })}</span>
                      </div>
                    </td>
                    <td>
                      <div className="row" style={{ gap: 10 }}>
                        <QueueTank ratio={consumer.backlog / maxBacklog} label={format.compact(consumer.backlog)} tone={tone} width={56} height={64} />
                        <div className="xs faint">
                          <div>{t('consumer.pending', { count: format.compact(consumer.pending) })}</div>
                          <div>{t('consumer.ackPending', { count: format.compact(consumer.ackPending) })}</div>
                        </div>
                      </div>
                    </td>
                    <td style={{ minWidth: 140 }}>
                      <Meter ratio={consumer.saturation} />
                      <div className="xs faint" style={{ marginTop: 4 }}>
                        {format.number(consumer.ackPending)} / {format.number(consumer.maxAckPending)}
                      </div>
                    </td>
                    <td className="num">
                      {format.rate(consumer.ackRate)}
                      <Sparkline values={recent[`consumer.${consumer.key}.ack_rate`] ?? []} width={80} height={20} color="var(--chart-2)" area={false} />
                    </td>
                    <td className="num">{format.rate(consumer.arrivalRate)}</td>
                    <td className="num" style={{ color: (consumer.backlogGrowth ?? 0) > 0 ? 'var(--warn)' : undefined }}>
                      {consumer.backlogGrowth === null ? '—' : `${consumer.backlogGrowth > 0 ? '+' : ''}${format.number(consumer.backlogGrowth, 1)}/s`}
                    </td>
                    <td className="num">
                      {consumer.drainEtaSec === 0 ? '—' : consumer.drainEtaSec !== null ? format.duration(consumer.drainEtaSec) : <span style={{ color: 'var(--crit)' }}>{t('consumer.notDraining')}</span>}
                    </td>
                    <td className="num" style={{ color: consumer.redelivered > 0 ? 'var(--warn)' : undefined }}>
                      {format.number(consumer.redelivered)}
                    </td>
                    <td className="num">
                      {consumer.pushBound === false ? <Chip tone="crit">{t('consumer.unbound')}</Chip> : format.number(consumer.instances)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>

      <div className="split">
        <Panel title={t('nats.history')} icon="clock">
          <HistoryChart resourceId={live.id} presets={presets} />
        </Panel>
        <Panel title={t('analysis.title')} icon="assistant">
          {allowed('assistant.analyses') ? <AnalyseButton projectId={project.id} resourceId={live.id} /> : <span className="muted small">{t('analysis.noPermission')}</span>}
        </Panel>
      </div>

      <Panel title={t('nats.connections')} icon="link">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{t('connection.col.name')}</th>
                <th>{t('connection.col.address')}</th>
                <th className="num">RTT</th>
                <th className="num">{t('connection.col.in')}</th>
                <th className="num">{t('connection.col.out')}</th>
                <th className="num">{t('connection.col.pending')}</th>
                <th className="num">{t('connection.col.subs')}</th>
                <th>{t('connection.col.serves')}</th>
                <th className="num">{t('connection.col.uptime')}</th>
              </tr>
            </thead>
            <tbody>
              {derived.connections.slice(0, 50).map((connection) => (
                <tr key={connection.cid}>
                  <td>
                    <b>{connection.name || '—'}</b>
                    <div className="xs faint">
                      {connection.lang} {connection.version}
                    </div>
                  </td>
                  <td className="mono xs">{connection.ip}</td>
                  <td className="num">{connection.rttMs === null ? '—' : `${format.number(connection.rttMs, 1)} ms`}</td>
                  <td className="num">{format.rate(connection.inMsgsRate)}</td>
                  <td className="num">{format.rate(connection.outMsgsRate)}</td>
                  <td className="num" style={{ color: connection.pendingBytes > 0 ? 'var(--warn)' : undefined }}>
                    {format.bytes(connection.pendingBytes)}
                  </td>
                  <td className="num">{connection.subscriptions}</td>
                  <td className="xs mono">{connection.consumers.join(', ') || '—'}</td>
                  <td className="num faint">{format.duration(connection.uptimeSec)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
