'use client';

import Link from 'next/link';
import type { StackDerived, StackFact, StackMember } from '@/core/stacks/derive';
import type { ResourceKind } from '@/core/resources/kinds';
import { useAllowed } from '@/features/access/components/access-provider';
import type { ChartPreset } from '@/features/nats/components/history-chart';
import { HistoryChart } from '@/features/nats/components/history-chart';
import type { ScreenProject } from '@/features/resources/components/screen-parts';
import { AnalysisPanel, ScreenHead, ScreenWaiting, Tile, useLiveResource } from '@/features/resources/components/screen-parts';
import type { ResourceLive } from '@/services/live/views';
import { useTranslator } from '@/shared/i18n/provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { useFormat } from '@/shared/lib/format';
import { ButtonLink, Chip, Empty, Kv, Notice, Panel } from '@/shared/ui/primitives';
import { StatusChip } from '@/shared/ui/status';
import { ResourceMark } from '@/shared/ui/tech-logos';

const QUERIED: readonly ResourceKind[] = ['nats', 'redis', 'clickhouse', 'postgres', 'proxy', 'webapp', 'zitadel', 'cluster'];

function MemberCard({ project, member }: { project: ScreenProject; member: StackMember }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const base = `/p/${project.slug}/resources/${member.id}`;
  const shown = (fact: StackFact): string => {
    const { value, unit } = fact;
    if (typeof value === 'string') return value;
    if (unit === 'ms') return `${format.number(value)} ms`;
    if (unit === 'bytes') return format.bytes(value);
    if (unit === 'rate') return format.rate(value);
    if (unit === 'sec') return value < 1 ? `${format.number(value * 1000)} ms` : format.duration(value);
    return format.compact(value);
  };
  return (
    <article className="panel pad stack stack-member" data-status={member.status}>
      <div className="row spread">
        <Link href={base} className="row stack-member-name">
          <ResourceMark kind={member.kind} size={20} />
          <h3 className="trunc">{member.name}</h3>
        </Link>
        <StatusChip status={member.status} />
      </div>
      <div className="row wrap" style={{ gap: 6 }}>
        <Chip tone="accent">{t(`stack.role.${member.role}`)}</Chip>
        <Chip>{t(`kind.${member.kind}`)}</Chip>
        {!member.required ? <Chip>{t('stack.optional')}</Chip> : null}
        {!member.enabled ? <Chip tone="warn">{t('stack.paused')}</Chip> : null}
      </div>
      {member.facts.length ? <Kv items={member.facts.map((fact): [string, string] => [t(`stack.fact.${fact.id}`), shown(fact)])} /> : null}
      {member.error ? <p className="xs error-text break">{t(member.error as MessageKey)}</p> : null}
      <div className="row wrap stack-member-links">
        <span className="xs faint grow">{member.collectedAt === null ? t('resources.notCollected') : t('resources.collectedAgo', { ago: format.ago(member.collectedAt) })}</span>
        {allowed('resources.explorer') && QUERIED.includes(member.kind) ? (
          <ButtonLink small variant="ghost" href={`${base}/explorer`} icon="terminal">
            {t('resourceTab.explorer')}
          </ButtonLink>
        ) : null}
        <ButtonLink small variant="ghost" href={base} icon="chevron">
          {t('stack.open')}
        </ButtonLink>
      </div>
    </article>
  );
}

export function StackScreen({ project, initial }: { project: ScreenProject; initial: ResourceLive }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const live = useLiveResource(initial);
  const derived = live.derived?.kind === 'stack' ? (live.derived as StackDerived) : null;
  if (!derived) return <ScreenWaiting project={project} live={live} />;
  const { health, members, missing } = derived;
  const editHref = `/p/${project.slug}/resources/${live.id}/edit`;
  const presets: ChartPreset[] = [{ id: 'members', label: 'stack.chart.members', unit: 'number', keys: [{ key: 'stack.up', label: t('stack.kpi.up') }, { key: 'stack.degraded', label: t('stack.kpi.degraded') }, { key: 'stack.down', label: t('stack.kpi.down') }] }];
  return (
    <div className="page">
      <ScreenHead
        project={project}
        live={live}
        kind="stack"
        variant={derived.template}
        lede={[t(`stack.template.${derived.template}`), derived.note].filter(Boolean).join(' · ')}
        actions={
          allowed('backups.run') ? (
            <ButtonLink href={`/p/${project.slug}/resources/${live.id}/backups`} icon="backups">
              {t('nav.backups')}
            </ButtonLink>
          ) : null
        }
      />
      {missing.length ? (
        <Notice tone="warn">
          <div className="row wrap op-remote-add">
            <span className="grow">{t('stack.missing', { roles: missing.map((role) => t(`stack.role.${role}`)).join(', ') })}</span>
            {allowed('resources.manage') ? (
              <ButtonLink small href={editHref} icon="plus">
                {t('stack.addMember')}
              </ButtonLink>
            ) : null}
          </div>
        </Notice>
      ) : null}
      <div className="grid cols-4">
        <Tile label={t('stack.kpi.members')} icon="stack" value={format.number(health.total)} sub={t('stack.kpi.membersSub')} />
        <Tile label={t('stack.kpi.up')} icon="check" value={format.number(health.up)} tone={health.total && health.up === health.total ? 'ok' : ''} spark={live.recent['stack.up'] ?? []} color="var(--chart-3)" />
        <Tile label={t('stack.kpi.degraded')} icon="alert" value={format.number(health.degraded + health.unknown)} tone={health.degraded + health.unknown ? 'warn' : ''} sub={health.unknown ? t('stack.kpi.unknown', { count: health.unknown }) : null} />
        <Tile label={t('stack.kpi.down')} icon="x" value={format.number(health.down)} tone={health.down ? 'crit' : 'ok'} sub={health.requiredDown ? t('stack.kpi.requiredDown', { count: health.requiredDown }) : null} spark={live.recent['stack.down'] ?? []} color="var(--chart-5)" />
      </div>
      {members.length ? (
        <div className="grid cols-3 stack-members-grid">
          {members.map((member) => (
            <MemberCard key={member.id} project={project} member={member} />
          ))}
        </div>
      ) : (
        <div className="panel">
          <Empty title={t('stack.empty')} body={t('stack.emptyBody')} />
        </div>
      )}
      <div className="split">
        <Panel title={t('nats.history')} icon="clock">
          <HistoryChart resourceId={live.id} presets={presets} />
        </Panel>
        <AnalysisPanel project={project} live={live} />
      </div>
    </div>
  );
}
