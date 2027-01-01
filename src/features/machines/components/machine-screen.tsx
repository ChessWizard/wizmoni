'use client';

import type { ReactNode } from 'react';
import useSWR from 'swr';
import type { MachineDerived } from '@/core/machines/derive';
import { fullestDisk, machineInstances, machineStopped, withoutContainers } from '@/core/machines/derive';
import type { ContainerOwner } from '@/core/remote/drafts';
import { useAllowed } from '@/features/access/components/access-provider';
import type { ResourceLive } from '@/services/live/views';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { fetchJson } from '@/shared/lib/fetcher';
import { useFormat } from '@/shared/lib/format';
import { AnimatedNumber, Sparkline } from '@/shared/ui/charts';
import { Icon } from '@/shared/ui/icons';
import { ButtonLink, Empty, Kv, Notice, PageHead, Panel, Trail } from '@/shared/ui/primitives';
import { StatusChip } from '@/shared/ui/status';
import { ResourceMark, TechLogo } from '@/shared/ui/tech-logos';
import { AskClaudeButton } from '@/features/assistant/components/ask-claude';
import type { ChartPreset } from '@/features/nats/components/history-chart';
import { HistoryChart } from '@/features/nats/components/history-chart';
import { CollectNotice } from '@/features/resources/components/collect-error';
import { CollectButton, ScreenWaiting } from '@/features/resources/components/screen-parts';
import type { InstanceLinks } from '@/features/resources/components/platform-view';
import { InstancesTable } from '@/features/resources/components/platform-view';

const CLOUD_LOGO = { gce: 'gcp', aws_ec2: 'aws', azure_vm: 'azure' } as const;
const AGENT_NOTE = { gce: 'machine.cloud.agent.gce', aws_ec2: 'machine.cloud.agent.aws_ec2', azure_vm: 'machine.cloud.agent.azure_vm' } as const;
const DISK_TITLE: Record<string, MessageKey> = { app: 'machine.disk.app', docker: 'machine.disk.docker', system: 'machine.disk.system' };

function toneOf(value: number | null, warn: number, crit: number): string {
  if (value === null) return '';
  return value >= crit ? 'crit' : value >= warn ? 'warn' : '';
}

export function MachineScreen({ project, initial, owners }: { project: { id: string; slug: string; name: string }; initial: ResourceLive; owners: Record<string, ContainerOwner> }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const { data } = useSWR<ResourceLive>(`/api/resources/${initial.id}/live`, fetchJson, { refreshInterval: 5000, fallbackData: initial });
  const live = data ?? initial;
  const derived = live.derived?.kind === 'machine' ? (live.derived as MachineDerived) : null;

  const actions = (
    <>
      {allowed('resources.manage') ? <ButtonLink href={`/p/${project.slug}/resources/${live.id}/edit`} icon="settings">{t('common.edit')}</ButtonLink> : null}
      <CollectButton id={live.id} />
      {allowed('assistant.chat') ? <AskClaudeButton projectId={project.id} slug={project.slug} resourceId={live.id} title={live.name} /> : null}
    </>
  );
  const eyebrow = <Trail steps={[{ label: t('nav.resources'), href: `/p/${project.slug}/resources` }]} />;

  if (!derived) return <ScreenWaiting project={project} live={live} />;

  const disk = fullestDisk(derived);
  const running = derived.containers.filter((container) => container.state === 'running').length;
  const troubled = derived.containers.filter((container) => container.trouble).length;
  const plain = withoutContainers(derived);
  const links: InstanceLinks = Object.fromEntries(
    derived.containers.flatMap((container) => {
      const owner = owners[container.service || container.name];
      return owner ? [[container.id || container.name, { href: `/p/${project.slug}/resources/${owner.id}`, name: owner.name }]] : [];
    }),
  );
  const { cloud } = derived;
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
    ...(derived.load ? [{ id: 'load', label: 'machine.chart.load' as const, unit: 'number' as const, keys: [{ key: 'machine.load', label: t('machine.load') }] }] : []),
  ];

  return (
    <div className="page">
      <PageHead
        eyebrow={eyebrow}
        title={
          <span className="row wrap" style={{ gap: 12 }}>
            {cloud ? <TechLogo tech={CLOUD_LOGO[cloud.host]} size={24} /> : <ResourceMark kind="machine" platform={null} size={24} />}
            {live.name}
            <StatusChip status={live.status} />
          </span>
        }
        lede={t('machine.lede', { name: derived.name || live.name, cores: derived.cores || '—', memory: format.bytes(derived.memory.total) })}
        actions={actions}
      />
      <CollectNotice error={live.error} />
      {cloud && (machineStopped(derived) || cloud.state === 'unhealthy') ? <Notice tone="crit">{t('machine.cloud.trouble', { state: t(`instance.state.${cloud.state}`), detail: cloud.detail ? `: ${cloud.detail}` : '' })}</Notice> : null}
      {cloud && derived.memory.usedPct === null ? <Notice>{t(AGENT_NOTE[cloud.host])}</Notice> : null}

      <div className="grid cols-4">
        <div className={`panel tile ${toneOf(derived.cpuPct, 85, 95)}`}>
          <span className="tile-label">
            <Icon name="activity" size={14} />
            {t('machine.kpi.cpu')}
          </span>
          <span className="tile-value">
            <AnimatedNumber value={derived.cpuPct} format={(value) => format.percent(value === null ? null : value / 100, 0)} />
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
            <AnimatedNumber value={derived.memory.usedPct} format={(value) => format.percent(value === null ? null : value / 100, 0)} />
          </span>
          <span className="tile-sub">{t('machine.ofTotal', { used: format.bytes(derived.memory.used), total: format.bytes(derived.memory.total) })}</span>
        </div>
        <div className={`panel tile ${toneOf(disk?.usedPct ?? null, 85, 95)}`}>
          <span className="tile-label">
            <Icon name="database" size={14} />
            {t('machine.kpi.disk')}
          </span>
          <span className="tile-value">
            <AnimatedNumber value={disk?.usedPct ?? null} format={(value) => format.percent(value === null ? null : value / 100, 0)} />
          </span>
          <span className="tile-sub">{disk ? t('machine.freeOf', { free: format.bytes(disk.free), total: format.bytes(disk.total) }) : cloud ? t('machine.disk.unread') : '—'}</span>
        </div>
        {cloud ? <div className={`panel tile ${machineStopped(derived) || cloud.state === 'unhealthy' ? 'crit' : cloud.state === 'running' ? 'ok' : ''}`}>
          <span className="tile-label">
            <Icon name="server" size={14} />
            {t('machine.kpi.state')}
          </span>
          <span className="tile-value small">{t(`instance.state.${cloud.state}`)}</span>
          <span className="tile-sub">{[cloud.size, cloud.zone].filter(Boolean).join(' · ') || '—'}</span>
        </div> : <div className={`panel tile ${troubled ? 'crit' : 'ok'}`}>
          <span className="tile-label">
            <Icon name="resources" size={14} />
            {t(plain ? 'machine.kpi.services' : 'machine.kpi.containers')}
          </span>
          <span className="tile-value">{format.number(running)}</span>
          <span className="tile-sub">{troubled ? t('machine.troubled', { count: troubled }) : t('machine.allWell')}</span>
        </div>}
      </div>

      <div className="split">
        <Panel title={t('nats.history')} icon="clock">
          <HistoryChart resourceId={live.id} presets={presets} />
        </Panel>
        <Panel title={t('machine.details')} icon="info">
          <Kv
            items={[
              ...(cloud
                ? ([
                    [t('machine.cloud.provider'), t(`server.host.${cloud.host}`)],
                    [t('machine.cloud.size'), cloud.size || '—'],
                    [t('machine.cloud.zone'), cloud.zone || '—'],
                    [t('machine.cloud.private'), <span key="private" className="mono xs">{cloud.privateAddress || '—'}</span>],
                    [t('machine.cloud.public'), <span key="public" className="mono xs">{cloud.publicAddress || t('machine.cloud.noPublic')}</span>],
                  ] as [string, ReactNode][])
                : []),
              [t('machine.uptime'), derived.uptimeSec === null ? '—' : format.duration(derived.uptimeSec)],
              ...(cloud
                ? []
                : ([
                    [t('machine.load'), derived.load ? derived.load.map((value) => format.number(value, 2)).join(' · ') : '—'],
                    [t('machine.steal'), pct(derived.stealPct)],
                    [t('machine.swap'), derived.memory.swapTotal ? t('machine.ofTotal', { used: format.bytes(derived.memory.swapUsed), total: format.bytes(derived.memory.swapTotal) }) : t('machine.noSwap')],
                  ] as [string, ReactNode][])),
              ...derived.disks.map((item): [string, string] => [Object.hasOwn(DISK_TITLE, item.name) ? t(DISK_TITLE[item.name]) : item.name, t('machine.freeOf', { free: format.bytes(item.free), total: format.bytes(item.total) })]),
              [t(cloud ? 'machine.cloud.system' : 'machine.kernel'), <span key="kernel" className="mono xs break">{`${derived.kernel} ${derived.arch}`.trim() || '—'}</span>],
              [t('machine.readIn'), `${format.number(derived.latencyMs)} ms`],
            ]}
          />
        </Panel>
      </div>

      {cloud ? null : <Panel title={t(plain ? 'machine.services.title' : 'machine.containers.title')} icon="resources" bodyClassName="op-flush">
        {derived.containers.length ? (
          <InstancesTable list={machineInstances(derived)} links={links} />
        ) : (
          <Empty title={t('machine.containers.empty')} />
        )}
      </Panel>}
    </div>
  );
}
