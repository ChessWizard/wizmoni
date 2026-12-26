'use client';

import type { ReactNode } from 'react';
import useSWR from 'swr';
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
import { CollectNotice } from './collect-error';

export interface ScreenProject {
  id: string;
  slug: string;
  name: string;
}

export function useLiveResource(initial: ResourceLive, everyMs = 3000): ResourceLive {
  const { data } = useSWR<ResourceLive>(`/api/resources/${initial.id}/live`, fetchJson, { refreshInterval: everyMs, fallbackData: initial });
  return data ?? initial;
}

export function ScreenActions({ project, live, children }: { project: ScreenProject; live: ResourceLive; children?: ReactNode }) {
  const allowed = useAllowed();
  const t = useTranslator();
  return (
    <>
      {children}
      {allowed('resources.manage') ? <ButtonLink href={`/p/${project.slug}/resources/${live.id}/edit`} icon="settings">{t('common.edit')}</ButtonLink> : null}
      {allowed('resources.collect') ? (
        <ActionButton action={() => collectNowAction(live.id)} icon="refresh">
          {t('resources.collectNow')}
        </ActionButton>
      ) : null}
      {allowed('assistant.chat') ? <AskClaudeButton projectId={project.id} slug={project.slug} resourceId={live.id} title={live.name} /> : null}
    </>
  );
}

export function ScreenWaiting({ project, live }: { project: ScreenProject; live: ResourceLive }) {
  const t = useTranslator();
  return (
    <div className="page">
      <PageHead eyebrow={<Trail steps={[{ label: t('nav.resources'), href: `/p/${project.slug}/resources` }]} />} title={live.name} actions={<ScreenActions project={project} live={live} />} />
      <CollectNotice error={live.error} />
      <div className="panel">
        <Empty title={t('resources.waiting.title')} body={t('resources.waiting.body', { interval: live.intervalSec })} />
      </div>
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
