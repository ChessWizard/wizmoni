'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { SecuritySettings } from '@/core/security/settings';
import { useAllowed } from '@/features/access/components/access-provider';
import { useNumberLocale, useTranslator } from '@/shared/i18n/provider';
import { useTimeZone } from '@/shared/lib/clock';
import { useFormat } from '@/shared/lib/format';
import { AutoRefresh } from '@/shared/ui/auto-refresh';
import type { StackedBucket } from '@/shared/ui/charts';
import { StackedBars } from '@/shared/ui/charts';
import { Icon } from '@/shared/ui/icons';
import { ButtonLink, Notice, Panel } from '@/shared/ui/primitives';
import type { AttackRow } from '@/services/security/attacks';
import type { ScanProfileRow, ScanRunRow, SecurityPosture } from '@/services/security/scans';
import { AttackList } from './attack-parts';
import { ReportMenu } from './report-parts';
import type { ScanOptions } from './scan-dialog';
import { ScanDialog } from './scan-dialog';
import { AreaBars, OwaspGrid, PlanList, PostureRing, RunTable, RunningScan } from './scan-parts';
import { useDynamic } from './scan-bits';

export function PostureView({
  projectId,
  slug,
  posture,
  attacks,
  runs,
  trend,
  profiles,
  settings,
  options,
  extra,
}: {
  projectId: string;
  slug: string;
  posture: Omit<SecurityPosture, 'results'>;
  attacks: AttackRow[] | null;
  runs: ScanRunRow[];
  trend: { at: number; passed: number; failed: number; crit: number; warn: number }[];
  profiles: ScanProfileRow[];
  settings: Pick<SecuritySettings, 'watch'>;
  options: ScanOptions;
  extra?: React.ReactNode;
}) {
  const t = useTranslator();
  const say = useDynamic();
  const format = useFormat();
  const allowed = useAllowed();
  const zone = useTimeZone();
  const locale = useNumberLocale();
  const [scanning, setScanning] = useState(false);
  const running = runs.find((run) => run.status === 'RUNNING') ?? null;
  const latest = runs.find((run) => run.status !== 'RUNNING') ?? null;
  const next = profiles.filter((profile) => profile.enabled && profile.nextRunAt !== null).sort((a, b) => (a.nextRunAt ?? 0) - (b.nextRunAt ?? 0))[0] ?? null;
  const counts = posture.posture;
  const scanned = posture.checkedAt !== null;
  const breaches = attacks?.filter((attack) => attack.stage === 'breach').length ?? 0;
  const buckets: StackedBucket[] = trend.slice(-30).map((point) => ({
    key: String(point.at),
    label: new Date(point.at).toLocaleDateString(locale, { month: 'short', day: 'numeric', timeZone: zone }),
    total: point.failed,
    values: { crit: point.crit, warn: point.warn, info: Math.max(0, point.failed - point.crit - point.warn) },
  }));

  return (
    <div className="stack-lg">
      <AutoRefresh when={running !== null} everyMs={3000} />
      {running ? <RunningScan projectId={projectId} slug={slug} run={running} /> : null}
      {breaches ? (
        <Notice tone="crit">
          <div className="row spread wrap" style={{ gap: 8 }}>
            <span>
              <b>{t('security.breach.title', { count: breaches })}</b> {t('security.breach.body')}
            </span>
            <ButtonLink small href={`/p/${slug}/security?tab=attacks`}>
              {t('security.breach.look')}
            </ButtonLink>
          </div>
        </Notice>
      ) : null}
      <div className="sec-head">
        <section className="panel sec-posture">
          <PostureRing posture={counts} />
          <div className="stack grow" style={{ gap: 10 }}>
            <div>
              <h3>{scanned ? (counts.crit ? t('security.posture.crit') : counts.warn ? t('security.posture.warn') : t('security.posture.ok')) : t('security.posture.never')}</h3>
              <p className="small muted">{scanned ? t('security.posture.summary', { crit: counts.crit, warn: counts.warn, info: counts.info }) : t('security.posture.neverBody')}</p>
            </div>
            <div className="row wrap" style={{ gap: 8 }}>
              {allowed('security.scans.run') ? (
                <button type="button" className="btn btn-primary btn-sm" disabled={running !== null} onClick={() => setScanning(true)}>
                  <Icon name="play" size={14} />
                  {t('security.scan.startNow')}
                </button>
              ) : null}
              {extra}
              {scanned && allowed('security.scans') ? <ReportMenu projectId={projectId} of="posture" id={projectId} /> : null}
            </div>
            <span className="xs faint">
              {posture.checkedAt !== null ? t('security.posture.checked', { ago: format.ago(posture.checkedAt) }) : null}
              {posture.accepted ? ` · ${t('security.posture.accepted', { count: posture.accepted })}` : ''}
            </span>
          </div>
        </section>
        <div className="sec-tiles">
          <div className={`panel tile ${breaches ? 'crit' : attacks?.length ? 'warn' : attacks ? 'ok' : ''}`}>
            <span className="tile-label">{t('security.tile.attacks')}</span>
            <span className="tile-value">{attacks ? format.number(attacks.length) : '—'}</span>
            <span className="tile-sub">{settings.watch.enabled ? t('security.tile.attacksSub', { minutes: settings.watch.everyMin }) : t('security.watch.off')}</span>
          </div>
          <div className={`panel tile ${counts.crit ? 'crit' : ''}`}>
            <span className="tile-label">{t('security.tile.critical')}</span>
            <span className="tile-value">{scanned ? format.number(counts.crit) : '—'}</span>
            <span className="tile-sub">{t('security.tile.criticalSub')}</span>
          </div>
          <div className="panel tile">
            <span className="tile-label">{t('security.tile.unread')}</span>
            <span className="tile-value">{scanned ? format.number(counts.unread) : '—'}</span>
            <span className="tile-sub">{latest && counts.unread ? <Link href={`/p/${slug}/security/scans/${latest.id}?state=error`}>{t('security.tile.unreadSub')}</Link> : counts.skipped ? t('security.tile.skippedSub', { count: counts.skipped }) : t('security.tile.unreadSub')}</span>
          </div>
          <div className="panel tile">
            <span className="tile-label">{t('security.tile.next')}</span>
            <span className="tile-value small">{next?.nextRunAt ? format.dateTime(next.nextRunAt) : '—'}</span>
            <span className="tile-sub">{next ? say(next.name, undefined, next.name) : t('security.tile.nextNone')}</span>
          </div>
        </div>
      </div>

      <div className="split">
        <Panel title={t('security.plan.title')} icon="list">
          <PlanList projectId={projectId} slug={slug} plan={posture.plan} scanned={scanned} />
        </Panel>
        <div className="stack-lg">
          {attacks?.length ? (
            <Panel title={t('security.attacks.now')} icon="target" actions={<ButtonLink small variant="ghost" href={`/p/${slug}/security?tab=attacks`}>{t('common.viewAll')}</ButtonLink>}>
              <AttackList slug={slug} rows={attacks.slice(0, 5)} />
            </Panel>
          ) : null}
          <Panel title={t('security.posture.areas')} icon="shield">
            <AreaBars posture={counts} />
          </Panel>
          <Panel title={t('security.posture.owasp')} icon="book">
            <OwaspGrid posture={counts} />
          </Panel>
        </div>
      </div>

      {buckets.length > 1 ? (
        <Panel title={t('security.trend.title')} icon="activity">
          <StackedBars
            buckets={buckets}
            series={[
              { key: 'crit', label: t('severity.CRIT'), color: 'var(--crit)' },
              { key: 'warn', label: t('severity.WARN'), color: 'var(--warn)' },
              { key: 'info', label: t('severity.INFO'), color: 'var(--info)' },
            ]}
            format={(value) => format.number(value)}
            empty={t('security.trend.empty')}
            height={170}
          />
        </Panel>
      ) : null}

      {runs.length && allowed('security.scans') ? (
        <Panel title={t('security.runs.latest')} icon="logs" actions={<ButtonLink small variant="ghost" href={`/p/${slug}/security?tab=scans`}>{t('common.viewAll')}</ButtonLink>}>
          <RunTable slug={slug} rows={runs.slice(0, 5)} />
        </Panel>
      ) : null}
      {scanning ? <ScanDialog projectId={projectId} mode="once" options={options} onClose={() => setScanning(false)} /> : null}
    </div>
  );
}
