'use client';

import useSWR from 'swr';
import type { ContainerTrouble, MachineContainer, MachineDerived } from '@/core/machines/derive';
import { fullestDisk, withoutContainers } from '@/core/machines/derive';
import { useAllowed } from '@/features/access/components/access-provider';
import type { ResourceLive } from '@/services/live/views';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { fetchJson } from '@/shared/lib/fetcher';
import { useFormat } from '@/shared/lib/format';
import { AnimatedNumber, Sparkline } from '@/shared/ui/charts';
import { Icon } from '@/shared/ui/icons';
import { ActionButton } from '@/shared/ui/interactive';
import { ButtonLink, Chip, Empty, Kv, PageHead, Panel, Trail } from '@/shared/ui/primitives';
import { StatusChip } from '@/shared/ui/status';
import { ResourceMark } from '@/shared/ui/tech-logos';
import { AskClaudeButton } from '@/features/assistant/components/ask-claude';
import type { ChartPreset } from '@/features/nats/components/history-chart';
import { HistoryChart } from '@/features/nats/components/history-chart';
import { collectNowAction } from '@/features/resources/actions';
import { CollectNotice } from '@/features/resources/components/collect-error';

const TROUBLE_TONE: Record<ContainerTrouble, 'crit' | 'warn'> = { stopped: 'crit', restarting: 'crit', unhealthy: 'warn' };
const DISK_TITLE: Record<string, MessageKey> = { app: 'machine.disk.app', docker: 'machine.disk.docker', system: 'machine.disk.system' };

function toneOf(value: number | null, warn: number, crit: number): string {
  if (value === null) return '';
  return value >= crit ? 'crit' : value >= warn ? 'warn' : '';
}

function ContainerState({ container }: { container: MachineContainer }) {
  const t = useTranslator();
  if (container.trouble) return <Chip tone={TROUBLE_TONE[container.trouble]}>{t(`machine.trouble.${container.trouble}` as MessageKey)}</Chip>;
  return <Chip tone={container.state === 'running' ? 'ok' : 'muted'}>{container.state === 'running' ? t('machine.state.running') : t('machine.state.finished')}</Chip>;
}

export function MachineScreen({ project, initial }: { project: { id: string; slug: string; name: string }; initial: ResourceLive }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const { data } = useSWR<ResourceLive>(`/api/resources/${initial.id}/live`, fetchJson, { refreshInterval: 5000, fallbackData: initial });
  const live = data ?? initial;
  const derived = live.derived?.kind === 'machine' ? (live.derived as MachineDerived) : null;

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
  const eyebrow = <Trail steps={[{ label: t('nav.resources'), href: `/p/${project.slug}/resources` }]} />;

  if (!derived) {
    return (
      <div className="page">
        <PageHead eyebrow={eyebrow} title={live.name} actions={actions} />
        <CollectNotice error={live.error} />
        <div className="panel">
          <Empty title={t('resources.waiting.title')} body={t('resources.waiting.body', { interval: live.intervalSec })} />
        </div>
      </div>
    );
  }

  const disk = fullestDisk(derived);
  const running = derived.containers.filter((container) => container.state === 'running').length;
  const troubled = derived.containers.filter((container) => container.trouble).length;
  const plain = withoutContainers(derived);
  const pct = (value: number | null) => format.percent(value === null ? null : value / 100, 0);
  const presets: ChartPreset[] = [
    {
      id: 'use',
      label: 'machine.chart.use',
      unit: 'number',
      keys: [
        { key: 'machine.cpu_pct', label: t('machine.kpi.cpu') },
        { key: 'machine.mem_pct', label: t('machine.kpi.memory') },
        { key: 'machine.disk_pct', label: t('machine.kpi.disk') },
      ],
    },
    { id: 'load', label: 'machine.chart.load', unit: 'number', keys: [{ key: 'machine.load', label: t('machine.load') }] },
  ];

  return (
    <div className="page">
      <PageHead
        eyebrow={eyebrow}
        title={
          <span className="row wrap" style={{ gap: 12 }}>
            <ResourceMark kind="machine" platform={null} size={24} />
            {live.name}
            <StatusChip status={live.status} />
          </span>
        }
        lede={t('machine.lede', { name: derived.name || live.name, cores: derived.cores, memory: format.bytes(derived.memory.total) })}
        actions={actions}
      />
      <CollectNotice error={live.error} />

      <div className="grid cols-4">
        <div className={`panel tile ${toneOf(derived.cpuPct, 85, 95)}`}>
          <span className="tile-label">
            <Icon name="activity" size={14} />
            {t('machine.kpi.cpu')}
          </span>
          <span className="tile-value">
            <AnimatedNumber value={derived.cpuPct} format={(value) => format.number(value)} />
            <small>%</small>
          </span>
          <div className="tile-spark">
            <Sparkline values={live.recent['machine.cpu_pct'] ?? []} fluid color="var(--chart-1)" />
          </div>
        </div>
        <div className={`panel tile ${toneOf(derived.memory.usedPct, 90, 96)}`}>
          <span className="tile-label">
            <Icon name="layers" size={14} />
            {t('machine.kpi.memory')}
          </span>
          <span className="tile-value">
            <AnimatedNumber value={derived.memory.usedPct} format={(value) => format.number(value)} />
            <small>%</small>
          </span>
          <span className="tile-sub">{t('machine.ofTotal', { used: format.bytes(derived.memory.used), total: format.bytes(derived.memory.total) })}</span>
        </div>
        <div className={`panel tile ${toneOf(disk?.usedPct ?? null, 85, 95)}`}>
          <span className="tile-label">
            <Icon name="database" size={14} />
            {t('machine.kpi.disk')}
          </span>
          <span className="tile-value">
            <AnimatedNumber value={disk?.usedPct ?? null} format={(value) => format.number(value)} />
            <small>%</small>
          </span>
          <span className="tile-sub">{disk ? t('machine.freeOf', { free: format.bytes(disk.free), total: format.bytes(disk.total) }) : '—'}</span>
        </div>
        <div className={`panel tile ${troubled ? 'crit' : 'ok'}`}>
          <span className="tile-label">
            <Icon name="resources" size={14} />
            {t(plain ? 'machine.kpi.services' : 'machine.kpi.containers')}
          </span>
          <span className="tile-value">{format.number(running)}</span>
          <span className="tile-sub">{troubled ? t('machine.troubled', { count: troubled }) : t('machine.allWell')}</span>
        </div>
      </div>

      <div className="split">
        <Panel title={t('nats.history')} icon="clock">
          <HistoryChart resourceId={live.id} presets={presets} />
        </Panel>
        <Panel title={t('machine.details')} icon="info">
          <Kv
            items={[
              [t('machine.uptime'), derived.uptimeSec === null ? '—' : format.duration(derived.uptimeSec)],
              [t('machine.load'), derived.load ? derived.load.map((value) => format.number(value, 2)).join(' · ') : '—'],
              [t('machine.steal'), pct(derived.stealPct)],
              [t('machine.swap'), derived.memory.swapTotal ? t('machine.ofTotal', { used: format.bytes(derived.memory.swapUsed), total: format.bytes(derived.memory.swapTotal) }) : t('machine.noSwap')],
              ...derived.disks.map((item): [string, string] => [Object.hasOwn(DISK_TITLE, item.name) ? t(DISK_TITLE[item.name]) : item.name, t('machine.freeOf', { free: format.bytes(item.free), total: format.bytes(item.total) })]),
              [t('machine.kernel'), <span key="kernel" className="mono xs break">{`${derived.kernel} ${derived.arch}`}</span>],
              [t('machine.readIn'), `${format.number(derived.latencyMs)} ms`],
            ]}
          />
        </Panel>
      </div>

      <Panel title={t(plain ? 'machine.services.title' : 'machine.containers.title')} icon="resources" bodyClassName="op-flush">
        {derived.containers.length ? (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('machine.containers.name')}</th>
                  <th>{t('machine.containers.state')}</th>
                  <th className="num">{t('machine.containers.cpu')}</th>
                  <th className="num">{t('machine.containers.memory')}</th>
                  <th className="num">{t('machine.containers.restarts')}</th>
                  <th className="num">{t('machine.containers.since')}</th>
                </tr>
              </thead>
              <tbody>
                {derived.containers.map((container) => (
                  <tr key={container.name}>
                    <td>
                      <div className="stack" style={{ gap: 2 }}>
                        <span>{container.service || container.name}</span>
                        <span className="mono xs faint break">{container.image}</span>
                      </div>
                    </td>
                    <td><ContainerState container={container} /></td>
                    <td className="num">{container.cores === null ? '—' : format.number(container.cores, 2)}</td>
                    <td className="num">{format.bytes(container.memory)}</td>
                    <td className="num">{format.number(container.restarts)}</td>
                    <td className="num faint">{container.startedAt === null ? '—' : format.ago(container.startedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title={t('machine.containers.empty')} />
        )}
      </Panel>
    </div>
  );
}
