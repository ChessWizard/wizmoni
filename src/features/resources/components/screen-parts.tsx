'use client';

import type { ReactNode } from 'react';
import useSWR, { useSWRConfig } from 'swr';
import type { ResourceKind } from '@/core/resources/kinds';
import { useAllowed } from '@/features/access/components/access-provider';
import { AnalyseButton, AskClaudeButton } from '@/features/assistant/components/ask-claude';
import { collectNowAction } from '@/features/resources/actions';
import type { ResourceLive } from '@/services/live/views';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { fetchJson } from '@/shared/lib/fetcher';
import { AnimatedNumber, Sparkline } from '@/shared/ui/charts';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { ActionButton } from '@/shared/ui/interactive';
import { ButtonLink, Empty, PageHead, Panel, Trail } from '@/shared/ui/primitives';
import { StatusChip } from '@/shared/ui/status';
import { ResourceMark } from '@/shared/ui/tech-logos';
import { ManagedPanel } from '@/features/postgres/components/managed-panel';
import { CollectNotice } from './collect-error';
import { HostPanel } from './platform-view';

export interface ScreenProject {
  id: string;
  slug: string;
  name: string;
}

export function useLiveResource(initial: ResourceLive, everyMs = 3000): ResourceLive {
  const { data } = useSWR<ResourceLive>(`/api/resources/${initial.id}/live`, fetchJson, { refreshInterval: everyMs, fallbackData: initial });
  return data ?? initial;
}

/** Reads the resource now and shows what came back at once, instead of at the next turn of the page. */
export function CollectButton({ id }: { id: string }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const { mutate } = useSWRConfig();
  if (!allowed('resources.collect')) return null;
  return (
    <ActionButton action={() => collectNowAction(id).then(() => mutate(`/api/resources/${id}/live`))} icon="refresh">
      {t('resources.collectNow')}
    </ActionButton>
  );
}

export function ScreenActions({ project, live, children }: { project: ScreenProject; live: ResourceLive; children?: ReactNode }) {
  const allowed = useAllowed();
  const t = useTranslator();
  return (
    <>
      {children}
      {allowed('resources.manage') ? <ButtonLink href={`/p/${project.slug}/resources/${live.id}/edit`} icon="settings">{t('common.edit')}</ButtonLink> : null}
      <CollectButton id={live.id} />
      {allowed('assistant.chat') ? <AskClaudeButton projectId={project.id} slug={project.slug} resourceId={live.id} title={live.name} /> : null}
    </>
  );
}

/** The page of a resource that has told nothing yet: that it waits or could not be read, and what the place it runs in says about it. */
export function ScreenWaiting({ project, live, children }: { project: ScreenProject; live: ResourceLive; children?: ReactNode }) {
  const t = useTranslator();
  const { place, intervalSec: interval } = live;
  return (
    <div className="page">
      <PageHead
        eyebrow={<Trail steps={[{ label: t('nav.resources'), href: `/p/${project.slug}/resources` }]} />}
        title={
          <span className="row wrap" style={{ gap: 12 }}>
            {live.name}
            {live.error ? <StatusChip status={live.status} /> : null}
          </span>
        }
        actions={<ScreenActions project={project} live={live}>{children}</ScreenActions>}
      />
      <CollectNotice error={live.error} />
      <div className="panel">
        <Empty title={t(live.error ? 'resources.unread.title' : 'resources.waiting.title')} body={t(live.error ? (place ? 'resources.unread.place' : 'resources.unread.body') : 'resources.waiting.body', { interval })} />
      </div>
      <HostPanel info={place} />
      {place?.managed ? <ManagedPanel managed={place.managed} /> : null}
    </div>
  );
}

export function ScreenHead({ project, live, kind, variant, platform, lede, actions }: { project: ScreenProject; live: ResourceLive; kind: ResourceKind; variant?: string | null; platform?: string | null; lede: ReactNode; actions?: ReactNode }) {
  const t = useTranslator();
  return (
    <>
      <PageHead
        eyebrow={<Trail steps={[{ label: t('nav.resources'), href: `/p/${project.slug}/resources` }]} />}
        title={
          <span className="row wrap" style={{ gap: 12 }}>
            <ResourceMark kind={kind} variant={variant} platform={platform} size={24} />
            {live.name}
            <StatusChip status={live.status} />
          </span>
        }
        lede={lede}
        actions={
          <ScreenActions project={project} live={live}>
            {actions}
          </ScreenActions>
        }
      />
      <CollectNotice error={live.error} />
    </>
  );
}

export type TileTone = '' | 'ok' | 'warn' | 'crit' | 'accent';

export function Tile({ label, icon, value, unit, sub, tone = '', spark, color, children }: { label: ReactNode; icon: IconName; value: ReactNode; unit?: string; sub?: ReactNode; tone?: TileTone; spark?: number[]; color?: string; children?: ReactNode }) {
  return (
    <div className={cn('panel tile', tone)}>
      <span className="tile-label">
        <Icon name={icon} size={14} />
        {label}
      </span>
      <span className="tile-value">
        {value}
        {unit ? <small>{unit}</small> : null}
      </span>
      {sub ? <span className="tile-sub">{sub}</span> : null}
      {children}
      {spark ? <Sparkline values={spark} fluid color={color ?? 'var(--chart-1)'} /> : null}
    </div>
  );
}

export function Count({ value, format }: { value: number | null | undefined; format: (value: number | null) => string }) {
  return value === null || value === undefined ? <>—</> : <AnimatedNumber value={value} format={format} />;
}

export function AnalysisPanel({ project, live }: { project: ScreenProject; live: ResourceLive }) {
  const allowed = useAllowed();
  const t = useTranslator();
  return (
    <Panel title={t('analysis.title')} icon="assistant">
      {allowed('assistant.analyses') ? <AnalyseButton projectId={project.id} resourceId={live.id} /> : <span className="muted small">{t('analysis.noPermission')}</span>}
    </Panel>
  );
}
