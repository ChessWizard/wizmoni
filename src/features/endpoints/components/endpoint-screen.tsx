'use client';

import useSWR from 'swr';
import type { EndpointDerived } from '@/core/endpoints/derive';
import { useAllowed } from '@/features/access/components/access-provider';
import type { ResourceLive } from '@/services/live/views';
import { useTranslator } from '@/shared/i18n/provider';
import { fetchJson } from '@/shared/lib/fetcher';
import { useFormat } from '@/shared/lib/format';
import { AnimatedNumber, Sparkline } from '@/shared/ui/charts';
import { Icon } from '@/shared/ui/icons';
import { ActionButton } from '@/shared/ui/interactive';
import { ButtonLink, Chip, Empty, Kv, Notice, PageHead, Panel, Trail } from '@/shared/ui/primitives';
import { StatusChip } from '@/shared/ui/status';
import { AskClaudeButton } from '@/features/assistant/components/ask-claude';
import type { ChartPreset } from '@/features/nats/components/history-chart';
import { HistoryChart } from '@/features/nats/components/history-chart';
import { collectNowAction } from '@/features/resources/actions';
import { CollectNotice } from '@/features/resources/components/collect-error';
import { ResourceMark } from '@/shared/ui/tech-logos';

/** An address checked on an interval: reachable or not, how fast, what it answered, and when its certificate runs out. */
export function EndpointScreen({
  project,
  initial,
  callers,
}: {
  project: { id: string; slug: string; name: string };
  initial: ResourceLive;
  callers: string[];
}) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const { data } = useSWR<ResourceLive>(`/api/resources/${initial.id}/live`, fetchJson, { refreshInterval: 3000, fallbackData: initial });
  const live = data ?? initial;
  const derived = live.derived?.kind === 'endpoint' ? (live.derived as EndpointDerived) : null;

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

  const presets: ChartPreset[] = [
    { id: 'latency', label: 'chart.latency', unit: 'number', keys: [{ key: 'endpoint.latency_ms', label: t('endpoint.kpi.latency') }] },
    { id: 'up', label: 'chart.availability', unit: 'number', keys: [{ key: 'endpoint.up', label: t('endpoint.kpi.up') }] },
  ];
  const certificate = derived.certificate;
  const certTone = !certificate ? 'muted' : certificate.daysLeft <= 5 ? 'crit' : certificate.daysLeft <= 21 ? 'warn' : 'ok';

  return (
    <div className="page">
      <PageHead
        eyebrow={<Trail steps={[{ label: t('nav.resources'), href: `/p/${project.slug}/resources` }]} />}
        title={
          <span className="row" style={{ gap: 12 }}>
            <ResourceMark kind="endpoint" platform={null} size={24} />
            {live.name}
            <StatusChip status={live.status} />
          </span>
        }
        lede={<span className="mono">{derived.target}</span>}
        actions={actions}
      />
      {derived.error ? <Notice tone={derived.up ? 'warn' : 'crit'}>{t('endpoint.lastError', { error: derived.error })}</Notice> : null}

      <div className="grid cols-4">
        <div className={`panel tile ${derived.up ? 'ok' : 'crit'}`}>
          <span className="tile-label">
            <Icon name="activity" size={14} />
            {t('endpoint.kpi.up')}
          </span>
          <span className="tile-value">{derived.up ? t('endpoint.up') : t('endpoint.down')}</span>
          <span className="tile-sub">{derived.scheme.toUpperCase()}</span>
        </div>
        <div className={`panel tile ${derived.slow ? 'warn' : ''}`}>
          <span className="tile-label">
            <Icon name="clock" size={14} />
            {t('endpoint.kpi.latency')}
          </span>
          <span className="tile-value">
            <AnimatedNumber value={derived.latencyMs} format={(value) => format.number(value)} />
            <small>ms</small>
          </span>
          <div className="tile-spark">
            <Sparkline values={live.recent['endpoint.latency_ms'] ?? []} fluid color="var(--chart-2)" />
          </div>
        </div>
        <div className="panel tile">
          <span className="tile-label">
            <Icon name="check" size={14} />
            {t('endpoint.kpi.status')}
          </span>
          <span className="tile-value">{derived.statusCode ?? '—'}</span>
          <span className="tile-sub">{derived.scheme === 'tcp' ? t('endpoint.tcp') : t('endpoint.expected', { expected: derived.expected })}</span>
        </div>
        <div className={`panel tile ${certTone === 'crit' ? 'crit' : certTone === 'warn' ? 'warn' : ''}`}>
          <span className="tile-label">
            <Icon name="shield" size={14} />
            {t('endpoint.kpi.certificate')}
          </span>
          <span className="tile-value">{certificate ? t('endpoint.daysLeft', { days: certificate.daysLeft }) : '—'}</span>
          <span className="tile-sub">{certificate ? format.dateTime(certificate.validTo) : t('endpoint.noCertificate')}</span>
        </div>
      </div>

      <div className="split">
        <Panel title={t('nats.history')} icon="clock">
          <HistoryChart resourceId={live.id} presets={presets} />
        </Panel>
        <Panel title={t('endpoint.details')} icon="info">
          <Kv
            items={[
              [t('endpoint.field.target'), <span key="target" className="mono break">{derived.target}</span>],
              [t('endpoint.checked'), format.ago(derived.at)],
              [t('endpoint.certificateIssuer'), certificate ? <span key="issuer" className="xs break">{certificate.issuer}</span> : '—'],
              [
                t('endpoint.calledBy'),
                callers.length ? (
                  <span key="callers" className="row wrap">
                    {callers.map((name) => (
                      <Chip key={name}>{name}</Chip>
                    ))}
                  </span>
                ) : (
                  t('endpoint.noCallers')
                ),
              ],
            ]}
          />
        </Panel>
      </div>
    </div>
  );
}
