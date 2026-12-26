'use client';

import Link from 'next/link';
import useSWR from 'swr';
import type { WorkerDerived } from '@/core/workers/derive';
import { useAllowed } from '@/features/access/components/access-provider';
import type { ResourceLive } from '@/services/live/views';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { fetchJson } from '@/shared/lib/fetcher';
import { useFormat } from '@/shared/lib/format';
import { AnimatedNumber, Meter, QueueTank, Sparkline } from '@/shared/ui/charts';
import { Icon } from '@/shared/ui/icons';
import { ActionButton } from '@/shared/ui/interactive';
import { ButtonLink, Chip, Empty, Kv, Notice, PageHead, Panel, Trail } from '@/shared/ui/primitives';
import { StatusChip } from '@/shared/ui/status';
import { AnalyseButton, AskClaudeButton } from '@/features/assistant/components/ask-claude';
import type { ChartPreset } from '@/features/nats/components/history-chart';
import { HistoryChart } from '@/features/nats/components/history-chart';
import { collectNowAction } from '@/features/resources/actions';
import { CollectNotice } from '@/features/resources/components/collect-error';
import { ScaleControl, ScaledElsewhere } from './scale-control';
import { ResourceMark } from '@/shared/ui/tech-logos';

const SOURCE_TONE = { measured: 'ok', configured: 'info', 'lower-bound': 'warn', unknown: 'muted' } as const;

export function WorkerScreen({
  project,
  initial,
  natsNames,
  elsewhere,
}: {
  project: { id: string; slug: string; name: string };
  initial: ResourceLive;
  natsNames: Record<string, string>;
  elsewhere: { href: string | null } | null;
}) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const { data } = useSWR<ResourceLive>(`/api/resources/${initial.id}/live`, fetchJson, { refreshInterval: 3000, fallbackData: initial });
  const live = data ?? initial;
  const derived = live.derived?.kind === 'worker' ? (live.derived as WorkerDerived) : null;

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
  const presets: ChartPreset[] = [
    { id: 'throughput', label: 'chart.workerThroughput', unit: 'rate', keys: [{ key: 'worker.arrival_rate', label: t('worker.kpi.arrival') }, { key: 'worker.ack_rate', label: t('worker.kpi.ack') }] },
    { id: 'instances', label: 'chart.instances', unit: 'number', keys: [{ key: 'worker.instances', label: t('worker.kpi.instances') }] },
    { id: 'backlog', label: 'chart.backlog', unit: 'number', keys: [{ key: 'worker.backlog', label: t('worker.kpi.backlog') }] },
    { id: 'cpu', label: 'chart.cpu', unit: 'percent', keys: [{ key: 'platform.cpu', label: 'CPU' }, { key: 'platform.memory', label: t('nats.kpi.memory') }] },
    ...derived.consumes.map((item) => ({
      id: `rel-${item.relationId}`,
      label: 'chart.utilization' as const,
      unit: 'percent' as const,
      keys: [{ key: `rel.${item.relationId}.utilization`, label: `${item.stream}/${item.consumer || item.subject}` }],
    })),
  ];

  return (
    <div className="page">
      <PageHead
        eyebrow={<Trail steps={[{ label: t('nav.resources'), href: `/p/${project.slug}/resources` }]} />}
        title={
          <span className="row" style={{ gap: 12 }}>
            <ResourceMark kind="worker" platform={derived.platform} size={24} />
            {live.name}
            <StatusChip status={live.status} />
          </span>
        }
        lede={t(`worker.platform.${derived.platform}` as MessageKey)}
        actions={actions}
      />
      <CollectNotice error={live.error} />
      {derived.platform !== 'none' && !info.reachable ? <Notice tone="warn">{t('worker.platformError', { error: info.error ?? '' })}</Notice> : null}
      {info.cpuThrottled ? <Notice tone="warn">{t('worker.cpuThrottled')}</Notice> : null}

      <div className="grid cols-4">
        <div className="panel tile">
          <span className="tile-label">
            <Icon name="server" size={14} />
            {t('worker.kpi.instances')}
          </span>
          <span className="tile-value">
            <AnimatedNumber value={derived.instances} format={(value) => format.number(value)} />
          </span>
          <span className="tile-sub">{t(`worker.source.${derived.instancesSource}` as MessageKey)}</span>
          <Sparkline values={live.recent['worker.instances'] ?? []} fluid />
        </div>
        <div className="panel tile">
          <span className="tile-label">{t('worker.kpi.arrival')}</span>
          <span className="tile-value">
            <AnimatedNumber value={derived.throughput.arrivalRate} format={(value) => format.compact(value)} />
            <small>{t('unit.perSec')}</small>
          </span>
          <Sparkline values={live.recent['worker.arrival_rate'] ?? []} fluid color="var(--chart-4)" />
        </div>
        <div className="panel tile">
          <span className="tile-label">{t('worker.kpi.ack')}</span>
          <span className="tile-value">
            <AnimatedNumber value={derived.throughput.ackRate} format={(value) => format.compact(value)} />
            <small>{t('unit.perSec')}</small>
          </span>
          <Sparkline values={live.recent['worker.ack_rate'] ?? []} fluid color="var(--chart-2)" />
        </div>
        <div className={`panel tile ${derived.throughput.backlog > 0 ? 'warn' : 'ok'}`}>
          <span className="tile-label">{t('worker.kpi.backlog')}</span>
          <span className="tile-value">
            <AnimatedNumber value={derived.throughput.backlog} format={(value) => format.compact(value)} />
          </span>
          <Sparkline values={live.recent['worker.backlog'] ?? []} fluid color="var(--chart-5)" />
        </div>
      </div>

      {derived.consumes.length === 0 && derived.produces.length === 0 ? (
        <Notice>
          {t('worker.noRelations')} <Link href={`/p/${project.slug}/topology`}>{t('nav.topology')}</Link>
        </Notice>
      ) : null}

      <div className="grid cols-2">
        {derived.consumes.map((item) => {
          const capacity = item.capacity;
          const tone = (item.saturation ?? 0) >= 0.9 || capacity.exceedsMax ? 'crit' : item.backlog > 0 && (item.backlogGrowth ?? 0) > 0 ? 'warn' : 'ok';
          return (
            <Panel key={item.relationId} title={`${item.stream} / ${item.consumer || item.subject || 'core'}`} icon="flows" actions={<Chip tone="accent">{natsNames[item.natsResourceId] ?? '—'}</Chip>}>
              {!item.found ? <Notice tone="warn">{t('worker.relationMissing')}</Notice> : null}
              <div className="row top wrap" style={{ gap: 18 }}>
                <QueueTank ratio={item.backlog > 0 ? Math.min(1, Math.log10(item.backlog + 1) / 5) : 0} label={format.compact(item.backlog)} tone={tone} />
                <div className="grow stack">
                  <div className="row spread">
                    <span className="muted small">{t('worker.utilization')}</span>
                    <b className="num">{format.percent(capacity.utilization, 0)}</b>
                  </div>
                  <Meter ratio={capacity.utilization} />
                  <Kv
                    items={[
                      [t('worker.arrival'), format.rate(item.arrivalRate)],
                      [t('worker.processing'), format.rate(item.ackRate)],
                      [
                        t('worker.perInstance'),
                        <span key="rate" className="row" style={{ gap: 6 }}>
                          {format.rate(capacity.perInstanceRate)}
                          <Chip tone={SOURCE_TONE[capacity.rateSource]}>{t(`capacity.source.${capacity.rateSource}` as MessageKey)}</Chip>
                        </span>,
                      ],
                      [
                        t('worker.required'),
                        <span key="req" style={{ color: capacity.exceedsMax ? 'var(--crit)' : undefined }}>
                          {capacity.requiredInstances === null ? '—' : `${capacity.requiredIsUpperBound ? '≤ ' : ''}${capacity.requiredInstances}`}
                          {' / '}
                          {format.number(derived.instances)}
                          {info.maxInstances !== null ? ` (max ${info.maxInstances})` : ''}
                        </span>,
                      ],
                      [t('worker.drain'), item.backlog === 0 || item.drainEtaSec === 0 ? '—' : item.drainEtaSec !== null ? format.duration(item.drainEtaSec) : t('consumer.notDraining')],
                      [t('consumer.redelivered'), format.number(item.redelivered)],
                      [t('worker.amplification'), item.deliveryAmplification === null ? '—' : `×${format.number(item.deliveryAmplification, 2)}`],
                    ]}
                  />
                </div>
              </div>
              {capacity.rateSource === 'lower-bound' ? <div className="hint" style={{ marginTop: 10 }}>{t('capacity.lowerBoundHint')}</div> : null}
            </Panel>
          );
        })}
        {derived.produces.map((item) => (
          <Panel key={item.relationId} title={t('worker.producesInto', { stream: item.stream })} icon="send" actions={<Chip tone="accent">{natsNames[item.natsResourceId] ?? '—'}</Chip>}>
            <Kv
              items={[
                [t('worker.subjects'), <span key="s" className="mono xs">{item.subjects.join(', ') || '—'}</span>],
                [t('stream.col.rate'), format.rate(item.pubRate)],
                [t('worker.bytesRate'), `${format.bytes(item.bytesRate)}/s`],
              ]}
            />
          </Panel>
        ))}
      </div>

      <div className="split">
        <Panel title={t('nats.history')} icon="clock">
          <HistoryChart resourceId={live.id} presets={presets} />
        </Panel>
        <div className="stack-lg">
          <Panel title={t('worker.platform')} icon="cloud">
            {info.job ? (
              <Kv
                items={[
                  [t('worker.platform.label'), t(`worker.platform.${derived.platform}` as MessageKey)],
                  [t('worker.job.running'), format.number(info.instances)],
                  [t('worker.job.tasks'), format.number(info.manualInstances)],
                  [t('worker.job.parallelism'), format.number(info.maxInstances)],
                  [t('worker.job.latest'), info.revision ?? '—'],
                  [t('worker.job.lastFinished'), info.job.lastFinished ?? '—'],
                  [t('worker.job.lastState'), info.job.lastState ? t(`executions.state.${info.job.lastState}` as MessageKey) : '—'],
                  [t('worker.job.retries'), format.number(info.restarts)],
                ]}
              />
            ) : (
            <Kv
              items={[
                [t('worker.platform.label'), t(`worker.platform.${derived.platform}` as MessageKey)],
                [t('worker.min'), format.number(info.minInstances)],
                [t('worker.max'), format.number(info.maxInstances)],
                [t('worker.manual'), format.number(info.manualInstances)],
                [t('worker.mode'), info.scalingMode ?? '—'],
                ['CPU', format.percent(info.cpuUtilization, 0)],
                [t('nats.kpi.memory'), format.percent(info.memoryUtilization, 0)],
                [t('worker.revision'), info.revision ?? '—'],
                [t('worker.restarts'), format.number(info.restarts)],
              ]}
            />
            )}
            {info.job ? (
              <div className="row" style={{ marginTop: 14 }}>
                <ButtonLink href={`/p/${project.slug}/resources/${live.id}/executions`} icon="play">
                  {t('worker.job.open')}
                </ButtonLink>
              </div>
            ) : null}
            {allowed('resources.scale') && derived.platform !== 'none' && !info.job ? (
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
