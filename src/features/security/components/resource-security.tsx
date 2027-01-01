'use client';

import { useState } from 'react';
import { useAllowed } from '@/features/access/components/access-provider';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { AutoRefresh } from '@/shared/ui/auto-refresh';
import { Icon } from '@/shared/ui/icons';
import { Segmented } from '@/shared/ui/interactive';
import { ButtonLink, Empty, PageHead, Panel, Trail } from '@/shared/ui/primitives';
import type { AttackRow } from '@/services/security/attacks';
import type { ScanRunRow, SecurityPosture } from '@/services/security/scans';
import { AttackTable } from './attack-parts';
import { ReportMenu } from './report-parts';
import type { ScanOptions } from './scan-dialog';
import { ScanDialog } from './scan-dialog';
import { AreaBars, PlanList, PostureRing, RunTable, RunningScan } from './scan-parts';
import { ResultGroups } from './scan-run-view';

export function ResourceSecurity({
  projectId,
  slug,
  resource,
  group,
  posture,
  attacks,
  runs,
  running,
  options,
  extra,
}: {
  projectId: string;
  slug: string;
  resource: { id: string; name: string };
  group: boolean;
  posture: SecurityPosture;
  attacks: AttackRow[] | null;
  runs: ScanRunRow[] | null;
  running: ScanRunRow | null;
  options: ScanOptions;
  extra?: React.ReactNode;
}) {
  const t = useTranslator();
  const format = useFormat();
  const allowed = useAllowed();
  const [scanning, setScanning] = useState(false);
  const [show, setShow] = useState<'open' | 'all'>('open');
  const counts = posture.posture;
  const scanned = posture.checkedAt !== null;
  const active = attacks?.filter((attack) => attack.status === 'ACTIVE') ?? [];
  const earlier = attacks?.filter((attack) => attack.status !== 'ACTIVE') ?? [];
  const allAttacks = (
    <ButtonLink small variant="ghost" href={`/p/${slug}/security?tab=attacks${group ? '' : `&resource=${resource.id}`}`}>
      {t('common.viewAll')}
    </ButtonLink>
  );
  const shown = show === 'all' ? posture.results : posture.results.filter((row) => (row.state === 'fail' && !row.accepted) || row.state === 'error');
  return (
    <div className="page">
      <PageHead eyebrow={<Trail steps={[{ label: t('nav.resources'), href: `/p/${slug}/resources` }]} />} title={resource.name} lede={t('security.resource.lede')} />
      <AutoRefresh when={running !== null} everyMs={3000} />
      {running ? <RunningScan projectId={projectId} slug={slug} run={running} /> : null}
      <div className="sec-head">
        <section className="panel sec-posture">
          <PostureRing posture={counts} />
          <div className="stack grow" style={{ gap: 10 }}>
            <div>
              <h3>{scanned ? (counts.crit ? t('security.posture.crit') : counts.warn ? t('security.posture.warn') : t('security.posture.ok')) : t('security.resource.never')}</h3>
              <p className="small muted">{scanned ? t('security.posture.summary', { crit: counts.crit, warn: counts.warn, info: counts.info }) : t('security.resource.neverBody')}</p>
            </div>
            <div className="row wrap" style={{ gap: 8 }}>
              {allowed('security.scans.run') ? (
                <button type="button" className="btn btn-primary btn-sm" disabled={running !== null} onClick={() => setScanning(true)}>
                  <Icon name="play" size={14} />
                  {t('security.resource.scan')}
                </button>
              ) : null}
              <ButtonLink small icon="shield" href={`/p/${slug}/security`}>
                {t('security.resource.section')}
              </ButtonLink>
              {extra}
              {scanned ? <ReportMenu projectId={projectId} of="resource" id={resource.id} /> : null}
            </div>
            <span className="xs faint">
              {posture.checkedAt !== null ? t('security.posture.checked', { ago: format.ago(posture.checkedAt) }) : null}
              {posture.accepted ? ` · ${t('security.posture.accepted', { count: posture.accepted })}` : ''}
              {counts.unread ? ` · ${t('security.posture.unread', { count: counts.unread })}` : ''}
            </span>
          </div>
        </section>
        <Panel title={t('security.posture.areas')} icon="shield">
          <AreaBars posture={counts} />
        </Panel>
      </div>

      {active.length ? (
        <Panel title={t('security.attacks.now')} icon="target" actions={allAttacks}>
          <AttackTable slug={slug} rows={active} showResource={group} />
        </Panel>
      ) : null}

      <Panel title={t('security.plan.title')} icon="list">
        <PlanList projectId={projectId} slug={slug} plan={posture.plan} showResource={group} scanned={scanned} />
      </Panel>

      {scanned ? (
        <Panel
          title={t('security.resource.checks')}
          icon="check"
          bodyClassName="stack"
          actions={
            <Segmented
              value={show}
              onChange={setShow}
              options={[
                { value: 'open', label: t('security.resource.open') },
                { value: 'all', label: `${t('security.run.all')} ${posture.results.length}` },
              ]}
            />
          }
        >
          {shown.length ? <ResultGroups projectId={projectId} slug={slug} rows={shown} by={group ? 'resource' : 'area'} showResource={group} /> : <Empty title={t('security.plan.clean')} body={t('security.plan.cleanBody')} />}
        </Panel>
      ) : null}

      {attacks && (earlier.length || !active.length) ? (
        <Panel title={t(active.length ? 'security.resource.attacksEarlier' : 'security.resource.attacks')} icon="target" actions={active.length ? undefined : allAttacks}>
          {earlier.length ? <AttackTable slug={slug} rows={earlier} showResource={group} /> : <Empty title={t('security.attacks.none')} body={t('security.attacks.noneBody')} />}
        </Panel>
      ) : null}

      {runs?.length ? (
        <Panel title={t('security.resource.runs')} icon="logs" actions={<ButtonLink small variant="ghost" href={`/p/${slug}/security?tab=scans`}>{t('common.viewAll')}</ButtonLink>}>
          <RunTable slug={slug} rows={runs} />
        </Panel>
      ) : null}
      {scanning ? <ScanDialog projectId={projectId} mode="once" options={options} only={resource.id} onClose={() => setScanning(false)} /> : null}
    </div>
  );
}
