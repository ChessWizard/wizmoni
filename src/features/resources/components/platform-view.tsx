'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { isRuntime, shortImage } from '@/core/deploys/model';
import { dockerGap } from '@/core/docker/errors';
import type { PlatformInfo } from '@/core/workers/derive';
import type { InstanceState, PlatformInstance, PlatformNoteCode } from '@/core/workers/instances';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Meter } from '@/shared/ui/charts';
import { Icon } from '@/shared/ui/icons';
import type { Tone } from '@/shared/ui/primitives';
import { Chip, Kv, Notice, Panel } from '@/shared/ui/primitives';

const STATE_TONE: Record<InstanceState, Tone> = {
  running: 'ok',
  starting: 'info',
  unhealthy: 'crit',
  restarting: 'crit',
  waiting: 'warn',
  paused: 'warn',
  created: 'warn',
  stopping: 'muted',
  finished: 'muted',
  stopped: 'crit',
  failed: 'crit',
  unknown: 'muted',
};

const NOTE_TONE: Partial<Record<PlatformNoteCode, 'crit' | 'warn'>> = { missing: 'warn', stopped: 'crit', restarting: 'crit', unhealthy: 'crit', created: 'warn', paused: 'warn', partly: 'warn', waiting: 'warn' };

const MODES: Record<string, MessageKey> = { AUTOMATIC: 'worker.mode.automatic', MANUAL: 'worker.mode.manual' };

type Info = PlatformInfo | null | undefined;
type Row = [ReactNode, ReactNode];

/** Why nothing runs, or less than it should, in one sentence; and that the platform did not answer at all. */
export function PlatformNotice({ info }: { info: Info }) {
  const t = useTranslator();
  if (!info) return null;
  if (!info.reachable) {
    if (!info.error) return null;
    const gap = dockerGap(info.error);
    return <Notice tone="warn">{[t('worker.platformError', { error: info.error }), gap ? t(`platform.gap.${gap}`) : ''].filter(Boolean).join(' ')}</Notice>;
  }
  if (!info.note) return null;
  const { code } = info.note;
  const exit = /^exit (\d+)$/.exec(info.note.detail);
  const detail = exit ? t('instance.exit', { code: exit[1] }) : info.note.detail;
  const text = code === 'missing' && detail ? t('platform.note.similar', { names: detail }) : t(`platform.note.${code}`, { detail: detail ? `: ${detail}` : '' });
  return <Notice tone={NOTE_TONE[code] ?? 'info'}>{text}</Notice>;
}

/** Only what this platform has: a container has no scaling mode, and a machine no revision. */
export function usePlatformRows(info: PlatformInfo, place: string): Row[] {
  const t = useTranslator();
  const format = useFormat();
  const rows: [ReactNode, ReactNode | null][] = [
    [t('worker.platform.label'), place],
    [t('worker.min'), info.minInstances === null ? null : format.number(info.minInstances)],
    [t('worker.max'), info.maxInstances === null ? null : format.number(info.maxInstances)],
    [t(info.scalingMode === 'AUTOMATIC' ? 'worker.wanted' : 'worker.manual'), info.manualInstances === null ? null : format.number(info.manualInstances)],
    [t('worker.mode'), info.scalingMode ? (MODES[info.scalingMode] ? t(MODES[info.scalingMode]) : info.scalingMode) : null],
    [t('api.platform.concurrency'), info.concurrencyLimit === null ? null : format.number(info.concurrencyLimit)],
    [t('api.platform.cpuAllocation'), info.cpuThrottled === null ? null : t(info.cpuThrottled ? 'api.platform.cpuRequests' : 'api.platform.cpuAlways')],
    [t('api.platform.limits'), info.cpuLimit || info.memoryLimit ? [info.cpuLimit ? `${info.cpuLimit} CPU` : '', info.memoryLimit ?? ''].filter(Boolean).join(' · ') : null],
    ['CPU', info.cpuUtilization === null ? null : format.percent(info.cpuUtilization, 0)],
    [t('nats.kpi.memory'), info.memoryUtilization === null ? null : format.percent(info.memoryUtilization, 0)],
    [t('worker.revision'), info.revision ? <span className="mono xs break">{info.revision}</span> : null],
    [t(isRuntime(info.image) ? 'platform.runtime' : 'platform.image'), info.image ? <span className="mono xs break" title={info.image}>{shortImage(info.image)}</span> : null],
    [t('worker.restarts'), info.restarts === null ? null : format.number(info.restarts)],
  ];
  return rows.filter((row): row is Row => row[1] !== null);
}

function Use({ share, used, limit }: { share: number | null; used: string; limit: string | null }) {
  const format = useFormat();
  if (used === '—') return <span className="faint">—</span>;
  return (
    <div className="stack" style={{ gap: 4, minWidth: 104 }}>
      <span className="row spread xs num" style={{ gap: 8 }}>
        <span className="nowrap">{limit ? `${used} / ${limit}` : used}</span>
        {share === null ? null : <span className="faint">{format.percent(share, 0)}</span>}
      </span>
      {share === null ? null : <Meter ratio={share} />}
    </div>
  );
}

export type InstanceLinks = Record<string, { href: string; name: string }>;

function InstanceName({ instance, link }: { instance: PlatformInstance; link?: { href: string; name: string } }) {
  const place = [instance.node, instance.address, instance.ports].filter(Boolean).join(' · ');
  return (
    <div className="stack" style={{ gap: 2 }}>
      <span className="row wrap" style={{ gap: 8 }}>
        <span className="break">{instance.name}</span>
        {link ? (
          <Link className="chip accent" href={link.href}>
            <Icon name="link" size={11} />
            {link.name}
          </Link>
        ) : null}
      </span>
      {place ? <span className="mono xs faint break">{place}</span> : null}
      {instance.image ? <span className="mono xs faint break">{shortImage(instance.image)}</span> : null}
    </div>
  );
}

function StateCell({ instance }: { instance: PlatformInstance }) {
  const t = useTranslator();
  const why = [instance.oom ? t('instance.oom') : '', instance.detail, instance.exitCode === null ? '' : t('instance.exit', { code: instance.exitCode })].filter(Boolean).join(' · ');
  return (
    <div className="stack" style={{ gap: 2, alignItems: 'flex-start' }}>
      <Chip tone={STATE_TONE[instance.state]}>{t(`instance.state.${instance.state}`)}</Chip>
      {why ? <span className="xs muted break">{why}</span> : null}
    </div>
  );
}

export function InstancesTable({ list, links = {} }: { list: readonly PlatformInstance[]; links?: InstanceLinks }) {
  const t = useTranslator();
  const format = useFormat();
  const restarts = list.some((instance) => instance.restarts !== null);
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>{t('instance.name')}</th>
            <th>{t('machine.containers.state')}</th>
            <th>CPU</th>
            <th>{t('nats.kpi.memory')}</th>
            {restarts ? <th className="num">{t('machine.containers.restarts')}</th> : null}
            <th className="num">{t('machine.containers.since')}</th>
          </tr>
        </thead>
        <tbody>
          {list.map((instance) => (
            <tr key={instance.id}>
              <td style={{ minWidth: 180 }}>
                <InstanceName instance={instance} link={links[instance.id]} />
              </td>
              <td>
                <StateCell instance={instance} />
              </td>
              <td>
                <Use share={instance.cpuShare} used={instance.cores === null ? (instance.cpuShare === null ? '—' : format.percent(instance.cpuShare, 0)) : format.number(instance.cores, 2)} limit={instance.cores === null || instance.cpuLimit === null ? null : format.number(instance.cpuLimit, 2)} />
              </td>
              <td>
                <Use share={instance.memoryShare} used={instance.memory === null ? (instance.memoryShare === null ? '—' : format.percent(instance.memoryShare, 0)) : format.bytes(instance.memory)} limit={instance.memory === null || instance.memoryLimit === null ? null : format.bytes(instance.memoryLimit)} />
              </td>
              {restarts ? <td className="num">{instance.restarts === null ? '—' : format.number(instance.restarts)}</td> : null}
              <td className="num faint nowrap">{instance.startedAt === null ? '—' : format.ago(instance.startedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Every container, pod, task or machine behind a resource, with its state, its use against its own limits and its age. */
export function InstancesPanel({ info, place }: { info: Info; place?: string }) {
  const t = useTranslator();
  const list = info?.instanceList ?? [];
  if (!list.length) return null;
  return (
    <Panel title={t('instance.title')} icon="server" bodyClassName="op-flush" actions={place ? <Chip>{place}</Chip> : undefined}>
      <InstancesTable list={list} />
    </Panel>
  );
}

/** Where a server runs, for the pages of servers that have numbers of their own: the reason it is in trouble and its container, pod or machine. */
export function HostPanel({ info, host }: { info: Info; host?: string | null }) {
  const t = useTranslator();
  if (!info) return null;
  const place = host ? t(`server.host.${host}` as MessageKey) : undefined;
  return (
    <>
      <PlatformNotice info={info} />
      <InstancesPanel info={info} place={place} />
    </>
  );
}

export function PlatformRows({ info, place, more = [] }: { info: PlatformInfo; place: string; more?: Row[] }) {
  return <Kv items={[...usePlatformRows(info, place), ...more]} />;
}
