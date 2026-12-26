'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import useSWR from 'swr';
import type { ClusterDerived, ReplicatedEntry } from '@/core/clusters/derive';
import { entryRate } from '@/core/clusters/derive';
import { explorerHref } from '@/core/explorer/catalog';
import { useAllowed } from '@/features/access/components/access-provider';
import { ExploreButton } from '@/features/explorer/components/explore-link';
import type { ResourceLive } from '@/services/live/views';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { fetchJson } from '@/shared/lib/fetcher';
import { useFormat } from '@/shared/lib/format';
import { AnimatedNumber, Meter, Sparkline } from '@/shared/ui/charts';
import { Icon } from '@/shared/ui/icons';
import { ActionButton, ConfirmButton } from '@/shared/ui/interactive';
import { ButtonLink, Chip, Empty, Notice, PageHead, Panel, Trail } from '@/shared/ui/primitives';
import { StatusChip, StatusDot } from '@/shared/ui/status';
import { ResourceMark } from '@/shared/ui/tech-logos';
import { AskClaudeButton } from '@/features/assistant/components/ask-claude';
import type { ChartPreset } from '@/features/nats/components/history-chart';
import { HistoryChart } from '@/features/nats/components/history-chart';
import { PipelineView } from '@/features/nats/components/pipeline-view';
import { collectNowAction, moveRelationsToClusterAction, setEntryStreamAction } from '@/features/resources/actions';
import { CollectLine, CollectNotice } from '@/features/resources/components/collect-error';

/**
 * A cluster as one system: whether enough members are up, the real load clients put on it
 * apart from what the members tell each other, each member's share and role, and — for NATS —
 * every stream and consumer once, read from the member that leads it.
 */
function ReplicatedTable({
  entries,
  slug,
  clusterId,
  kind,
  rates,
  marking,
}: {
  entries: ReplicatedEntry[];
  slug: string;
  clusterId: string;
  kind: 'stream' | 'consumer';
  rates?: Map<string, number | null>;
  marking?: { streams: string[]; canConfigure: boolean; busy: string | null; toggle: (stream: string, on: boolean) => void };
}) {
  const t = useTranslator();
  const format = useFormat();
  if (!entries.length) return <Empty title={t(kind === 'stream' ? 'cluster.noStreams' : 'cluster.noConsumers')} />;
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>{t(kind === 'stream' ? 'cluster.col.stream' : 'cluster.col.consumer')}</th>
            {rates ? <th className="num">{t('cluster.col.rate')}</th> : null}
            {marking ? <th>{t('cluster.col.entry')}</th> : null}
            <th>{t('cluster.col.leader')}</th>
            <th>{t('cluster.col.replicas')}</th>
            <th>{t('cluster.col.peers')}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => {
            const [stream, consumer] = entry.key.split('/');
            return (
              <tr key={entry.key}>
                <td className="mono xs">{entry.key}</td>
                {rates ? <td className="num">{format.rate(rates.get(entry.key) ?? null)}</td> : null}
                {marking ? (
                  <td>
                    {marking.canConfigure ? (
                      <button
                        type="button"
                        className={`btn btn-sm${marking.streams.includes(entry.key) ? ' btn-primary' : ''}`}
                        aria-pressed={marking.streams.includes(entry.key)}
                        disabled={marking.busy !== null}
                        title={t(marking.streams.includes(entry.key) ? 'cluster.entry.unmark' : 'cluster.entry.mark')}
                        onClick={() => marking.toggle(entry.key, !marking.streams.includes(entry.key))}
                      >
                        {t(marking.streams.includes(entry.key) ? 'cluster.entry.on' : 'cluster.entry.off')}
                      </button>
                    ) : marking.streams.includes(entry.key) ? (
                      <Chip tone="accent">{t('cluster.entry.on')}</Chip>
                    ) : null}
                  </td>
                ) : null}
                <td>
                  <span className="row">
                    <span className="mono xs">{entry.leader ?? '—'}</span>
                    {entry.fromLeader ? <Chip tone="ok">{t('cluster.fromLeader')}</Chip> : <Chip tone="warn">{t('cluster.fromFollower', { source: entry.source ?? '—' })}</Chip>}
                  </span>
                </td>
                <td className="num">{entry.replicas}</td>
                <td>
                  <span className="row wrap">
                    {entry.peers.map((peer) => (
                      <Chip key={peer.name} tone={peer.offline ? 'crit' : peer.current ? 'ok' : 'warn'}>
                        {peer.name}
                        {peer.lag ? ` · ${t('cluster.lag', { lag: peer.lag })}` : ''}
                      </Chip>
                    ))}
                  </span>
                </td>
                <td>
                  <ExploreButton href={kind === 'stream' ? explorerHref(slug, clusterId, 'nats.stream', { stream }) : explorerHref(slug, clusterId, 'nats.consumer', { stream, consumer })}>
                    {t('cluster.explore')}
                  </ExploreButton>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function ClusterScreen({
  project,
  initial,
  workerNames,
  relationsOnMembers,
  entryStreams: savedEntry = [],
}: {
  project: { id: string; slug: string; name: string };
  initial: ResourceLive;
  workerNames: Record<string, string>;
  relationsOnMembers: number;
  entryStreams?: string[];
}) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const { data } = useSWR<ResourceLive>(`/api/resources/${initial.id}/live`, fetchJson, { refreshInterval: 5000, fallbackData: initial });
  const live = data ?? initial;
  const [entryStreams, setEntryStreams] = useState(savedEntry);
  const [entryBusy, setEntryBusy] = useState<string | null>(null);
  const [entryError, setEntryError] = useState<string | null>(null);
  const [, startEntry] = useTransition();
  const toggleEntry = (stream: string, on: boolean) => {
    setEntryBusy(stream);
    setEntryError(null);
    startEntry(async () => {
      const result = await setEntryStreamAction(live.id, { stream, entry: on });
      if ('error' in result) setEntryError(result.error);
      else setEntryStreams(result.entryStreams);
      setEntryBusy(null);
    });
  };
  const derived = live.derived?.kind === 'cluster' ? (live.derived as ClusterDerived) : null;
  const unit = derived?.load.unit === 'ops' ? t('unit.opsPerSec') : derived?.load.unit === 'queries' ? t('unit.queriesPerSec') : t('unit.perSec');

  const actions = (
    <>
      {allowed('resources.manage') ? <ButtonLink href={`/p/${project.slug}/resources/${live.id}/edit`} icon="settings">{t('common.edit')}</ButtonLink> : null}
      {allowed('resources.relations') && relationsOnMembers > 0 ? (
        <ConfirmButton
          icon="link"
          label={t('cluster.move.button', { count: relationsOnMembers })}
          title={t('cluster.move.title')}
          body={t('cluster.move.body', { count: relationsOnMembers })}
          confirmLabel={t('cluster.move.confirm')}
          onConfirm={async () => {
            const result = await moveRelationsToClusterAction(live.id);
            if ('error' in result) throw new Error(t(result.error as MessageKey));
            router.refresh();
          }}
        />
      ) : null}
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
          <Empty title={t('cluster.waiting.title')} body={t('cluster.waiting.body')} />
        </div>
      </div>
    );
  }

  const { health, load } = derived;
  const liveEntryRate = derived.nats ? entryRate(derived.nats.streams, entryStreams) : null;
  const streamRates = new Map((derived.nats?.streams ?? []).map((stream) => [stream.name, stream.pubRate]));
  const membersTile = (
    <div className={`panel tile ${!health.hasQuorum ? 'crit' : health.up < health.size ? 'warn' : 'ok'}`}>
      <span className="tile-label">
        <Icon name="cluster" size={14} />
        {t('cluster.kpi.members')}
      </span>
      <span className="tile-value">
        {health.up}
        <small>/ {health.size}</small>
      </span>
      <span className="tile-sub">{t('cluster.kpi.membersSub', { quorum: health.quorum })}</span>
    </div>
  );
  const total = (load.inRate ?? 0) + (load.internalInRate ?? 0);
  const realShare = total > 0 ? (load.inRate ?? 0) / total : null;
  const work = derived.nats !== null;
  const presets: ChartPreset[] = [
    ...(work
      ? [
          {
            id: 'work',
            label: 'chart.work' as const,
            unit: 'rate' as const,
            keys: [
              ...(entryStreams.length ? [{ key: 'cluster.entry_rate', label: t('cluster.kpi.entry') }] : []),
              { key: 'total.pub_rate', label: t('nats.kpi.published') },
              { key: 'total.processed_rate', label: t('nats.kpi.processed') },
            ],
          },
        ]
      : []),
    { id: 'load', label: work ? 'chart.clientTraffic' : 'chart.clusterLoad', unit: 'rate', keys: [{ key: 'cluster.load_in', label: t('cluster.loadIn') }, { key: 'cluster.load_out', label: t('cluster.loadOut') }] },
    { id: 'internal', label: 'chart.clusterInternal', unit: 'rate', keys: [{ key: 'cluster.internal_in', label: t('cluster.internalIn') }, { key: 'cluster.internal_out', label: t('cluster.internalOut') }] },
    { id: 'members', label: 'chart.clusterUp', unit: 'number', keys: [{ key: 'cluster.up', label: t('cluster.membersUp') }] },
    { id: 'perMember', label: 'chart.clusterPerMember', unit: 'rate', keys: derived.members.map((member) => ({ key: `member.${member.id}.in`, label: member.name })) },
    ...(derived.nats ? [{ id: 'backlog', label: 'chart.backlog' as const, unit: 'number' as const, keys: [{ key: 'total.backlog', label: t('cluster.backlog') }] }] : []),
  ];

  return (
    <div className="page">
      <PageHead
        eyebrow={<Trail steps={[{ label: t('nav.resources'), href: `/p/${project.slug}/resources` }]} />}
        title={
          <span className="row" style={{ gap: 12 }}>
            <ResourceMark kind="cluster" memberKind={derived.memberKind} size={26} />
            {live.name}
            <StatusChip status={live.status} />
          </span>
        }
        lede={t('cluster.lede', { up: health.up, size: health.size, quorum: health.quorum, leader: health.leader ?? '—' })}
        actions={actions}
      />
      {!health.hasQuorum ? <Notice tone="crit">{t('cluster.notice.quorum', { up: health.up, quorum: health.quorum })}</Notice> : health.up < health.size ? <Notice tone="warn">{t('cluster.notice.down', { count: health.size - health.up })}</Notice> : null}
      {health.unmonitored.length ? <Notice>{t('cluster.notice.unmonitored', { peers: health.unmonitored.join(', ') })}</Notice> : null}
      {health.versions.length > 1 ? <Notice tone="warn">{t('cluster.notice.versions', { versions: health.versions.join(', ') })}</Notice> : null}
      {load.source === 'partial' ? <Notice>{t('cluster.notice.partial')}</Notice> : null}
      {relationsOnMembers > 0 ? <Notice tone="warn">{t('cluster.notice.relations', { count: relationsOnMembers })}</Notice> : null}

      <div className="grid cols-4">
        {work ? (
          <div className="tile-pair">
            <div className="panel tile accent" title={t('cluster.kpi.entryHint')}>
              <span className="tile-label">
                <Icon name="download" size={14} />
                {t('cluster.kpi.entry')}
              </span>
              {entryStreams.length ? (
                <>
                  <span className="tile-value">
                    {format.compact(liveEntryRate)}
                    <small>{unit}</small>
                  </span>
                  <span className="tile-sub">{t('cluster.kpi.entrySub', { streams: entryStreams.join(', ') })}</span>
                </>
              ) : (
                <>
                  <span className="tile-value">—</span>
                  <span className="tile-sub">{t(allowed('resources.manage') ? 'cluster.kpi.entryNone' : 'cluster.kpi.entryNoneViewer')}</span>
                </>
              )}
            </div>
            {membersTile}
          </div>
        ) : (
          membersTile
        )}
        {work ? (
          <>
            <div className="panel tile">
              <span className="tile-label">
                <Icon name="activity" size={14} />
                {t('nats.kpi.published')}
              </span>
              <span className="tile-value">
                <AnimatedNumber value={load.publishedRate} format={(value) => format.compact(value)} />
                <small>{unit}</small>
              </span>
              <span className="tile-sub">{t('cluster.kpi.publishedSub')}</span>
              <Sparkline values={live.recent['total.pub_rate'] ?? []} fluid color="var(--chart-1)" />
            </div>
            <div className="panel tile">
              <span className="tile-label">
                <Icon name="zap" size={14} />
                {t('nats.kpi.processed')}
              </span>
              <span className="tile-value">
                <AnimatedNumber value={load.processedRate} format={(value) => format.compact(value)} />
                <small>{unit}</small>
              </span>
              <span className="tile-sub">{t('cluster.kpi.processedSub')}</span>
              <Sparkline values={live.recent['total.processed_rate'] ?? []} fluid color="var(--chart-3)" />
            </div>
            <div className="tile-pair">
              <div className="panel tile" title={t('nats.kpi.clientTrafficHint')}>
                <span className="tile-label">
                  <Icon name="split" size={14} />
                  {t('cluster.kpi.traffic')}
                </span>
                <span className="tile-value">
                  {format.compact(load.inRate)}
                  <small>{t('cluster.kpi.in')}</small> {format.compact(load.outRate)}
                  <small>{t('cluster.kpi.out')}</small>
                </span>
                <span className="tile-sub">{t('cluster.kpi.trafficSub')}</span>
              </div>
              <div className="panel tile">
                <span className="tile-label">
                  <Icon name="cluster" size={14} />
                  {t('cluster.kpi.between')}
                </span>
                <span className="tile-value">
                  {format.compact(load.internalInRate)}
                  <small>{unit}</small>
                </span>
                <span className="tile-sub">{t('cluster.kpi.betweenSub')}</span>
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="panel tile">
              <span className="tile-label">
                <Icon name="activity" size={14} />
                {t('cluster.kpi.loadIn')}
              </span>
              <span className="tile-value">
                <AnimatedNumber value={load.inRate} format={(value) => format.compact(value)} />
                <small>{unit}</small>
              </span>
              <span className="tile-sub">{t('cluster.kpi.loadInSub')}</span>
              <Sparkline values={live.recent['cluster.load_in'] ?? []} fluid color="var(--chart-1)" />
            </div>
            <div className="panel tile">
              <span className="tile-label">
                <Icon name="send" size={14} />
                {t('cluster.kpi.loadOut')}
              </span>
              <span className="tile-value">
                <AnimatedNumber value={load.outRate} format={(value) => format.compact(value)} />
                <small>{unit}</small>
              </span>
              <span className="tile-sub">{t('cluster.kpi.loadOutSub')}</span>
              <Sparkline values={live.recent['cluster.load_out'] ?? []} fluid color="var(--chart-3)" />
            </div>
            <div className="panel tile">
              <span className="tile-label">
                <Icon name="split" size={14} />
                {t('cluster.kpi.internal')}
              </span>
              <span className="tile-value small">{t('cluster.kpi.internalValue', { rate: format.compact(load.internalInRate), unit })}</span>
              <span className="tile-sub">{realShare === null ? t('cluster.kpi.internalNone') : t('cluster.kpi.internalSub', { share: format.percent(realShare, 0) })}</span>
              <Meter ratio={realShare} tone="accent" />
            </div>
          </>
        )}
      </div>

      <div className="grid cols-2 align-start">
        <Panel title={t('resources.history')} icon="activity">
          <HistoryChart resourceId={live.id} presets={presets} />
        </Panel>
        <Panel title={t('cluster.members')} icon="server">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('cluster.col.member')}</th>
                  <th>{t('cluster.col.role')}</th>
                  {work ? <th className="num" title={t('cluster.col.publishedHint')}>{t('cluster.col.published')}</th> : null}
                  {work ? <th className="num" title={t('cluster.col.processedHint')}>{t('cluster.col.processed')}</th> : null}
                  <th className="num">{t('cluster.col.in')}</th>
                  <th className="num">{t('cluster.col.internal')}</th>
                  <th className="num">{t('cluster.col.connections')}</th>
                  <th className="num">CPU</th>
                  <th className="num">{t('cluster.col.leads')}</th>
                </tr>
              </thead>
              <tbody>
                {derived.members.map((member) => (
                  <tr key={member.id}>
                    <td>
                      <span className="row">
                        <StatusDot status={member.status} />
                        <Link href={`/p/${project.slug}/resources/${member.id}`}>{member.name}</Link>
                        {!member.fresh ? <Chip tone="warn">{t('cluster.stale', { age: member.ageSec === null ? '—' : format.duration(member.ageSec) })}</Chip> : null}
                      </span>
                      <CollectLine error={member.error} />
                      <div className="faint xs mono">{[member.serverName, member.version].filter(Boolean).join(' · ')}</div>
                    </td>
                    <td>{member.role ? <Chip tone={member.role === 'leader' || member.role === 'primary' ? 'accent' : 'muted'}>{t(`cluster.role.${member.role}` as MessageKey)}</Chip> : '—'}</td>
                    {work ? <td className="num">{format.compact(member.publishedRate)}</td> : null}
                    {work ? <td className="num">{format.compact(member.processedRate)}</td> : null}
                    <td className="num">{format.compact(member.clientInRate)}</td>
                    <td className="num faint">{format.compact(member.internalInRate)}</td>
                    <td className="num">{member.connections ?? '—'}</td>
                    <td className="num">{format.percent(member.cpuShare, 0)}</td>
                    <td className="num">{member.leads}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>

      {derived.natsCluster ? (
        <>
          <Panel title={t('cluster.streams')} icon="layers" actions={<ExploreButton href={explorerHref(project.slug, live.id, 'nats.streams')}>{t('cluster.explore')}</ExploreButton>}>
            <div className="stack">
              <p className="muted small">{t('cluster.streamsAbout', { meta: derived.natsCluster.metaLeader ?? '—' })}</p>
              <p className="muted small">{t('cluster.entry.about')}</p>
              {entryError ? <Notice tone="crit">{t(entryError as MessageKey)}</Notice> : null}
              <ReplicatedTable
                entries={derived.natsCluster.streams}
                slug={project.slug}
                clusterId={live.id}
                kind="stream"
                rates={streamRates}
                marking={{ streams: entryStreams, canConfigure: allowed('resources.manage'), busy: entryBusy, toggle: toggleEntry }}
              />
            </div>
          </Panel>
          <Panel title={t('cluster.consumers')} icon="worker">
            <ReplicatedTable entries={derived.natsCluster.consumers} slug={project.slug} clusterId={live.id} kind="consumer" />
          </Panel>
        </>
      ) : null}
      {derived.nats ? (
        <Panel title={t('cluster.pipeline')} icon="flows">
          <PipelineView derived={derived.nats} workerNames={workerNames} />
        </Panel>
      ) : null}
      {derived.redis ? (
        <Panel title={t('cluster.redis')} icon="database">
          <div className="stack">
            <span className="muted small">{t('cluster.redisPrimaries', { primaries: derived.redis.primaries.join(', ') || '—' })}</span>
            {derived.redis.replicas.map((replica) => (
              <div key={replica.member} className="row">
                <Chip tone={replica.linkUp ? 'ok' : 'crit'}>{replica.member}</Chip>
                <span className="faint xs">{replica.lagSec === null ? '' : t('cluster.redisLag', { lag: format.duration(replica.lagSec) })}</span>
              </div>
            ))}
          </div>
        </Panel>
      ) : null}
      {derived.clickhouse ? (
        <Panel title={t('cluster.clickhouse')} icon="columns">
          <dl className="kv">
            <dt>{t('cluster.chQueries')}</dt>
            <dd>{format.compact(derived.clickhouse.queryRate)}</dd>
            <dt>{t('cluster.chInserted')}</dt>
            <dd>{format.compact(derived.clickhouse.insertedRowsRate)}</dd>
            <dt>{t('cluster.chDelay')}</dt>
            <dd>{derived.clickhouse.maxReplicaDelaySec === null ? '—' : format.duration(derived.clickhouse.maxReplicaDelaySec)}</dd>
            <dt>{t('cluster.chReadonly')}</dt>
            <dd>{derived.clickhouse.readonlyReplicas}</dd>
            <dt>{t('cluster.chKeeper')}</dt>
            <dd>{derived.clickhouse.keeperDown.length ? derived.clickhouse.keeperDown.join(', ') : '✓'}</dd>
            <dt>{t('cluster.chBytes')}</dt>
            <dd>{format.bytes(derived.clickhouse.bytes)}</dd>
          </dl>
        </Panel>
      ) : null}
    </div>
  );
}
