'use client';

import type { ScanArea } from '@/core/security/checks';
import { useAllowed } from '@/features/access/components/access-provider';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { ButtonLink, Empty, Panel } from '@/shared/ui/primitives';
import type { ScanResultRow } from '@/services/security/scans';
import { ResultGroups } from './scan-run-view';

export function ScannedArea({ projectId, slug, area, rows, checkedAt }: { projectId: string; slug: string; area: Extract<ScanArea, 'exposure' | 'encryption' | 'secrets'>; rows: ScanResultRow[]; checkedAt: number | null }) {
  const t = useTranslator();
  const format = useFormat();
  const allowed = useAllowed();
  const mine = rows.filter((row) => row.area === area);
  const open = mine.filter((row) => (row.state === 'fail' && !row.accepted) || row.state === 'error');
  const passed = mine.filter((row) => row.state === 'pass' || row.accepted).length;
  return (
    <Panel
      title={t(`security.scanned.${area}.title`)}
      icon="shield"
      bodyClassName="stack"
      actions={
        allowed('security.scans') ? (
          <ButtonLink small variant="ghost" href={`/p/${slug}/security?tab=scans`}>
            {t('security.tab.scans')}
          </ButtonLink>
        ) : null
      }
    >
      <p className="small muted">{t(`security.scanned.${area}.body`)}</p>
      {checkedAt === null ? (
        <Empty title={t('security.scanned.never')} body={t('security.scanned.neverBody')} />
      ) : open.length ? (
        <ResultGroups projectId={projectId} slug={slug} rows={open} by="resource" />
      ) : (
        <Empty title={passed ? t('security.plan.clean') : t('security.scanned.nothing')} body={passed ? t('security.scanned.passed', { count: passed }) : t('security.scanned.nothingBody')} />
      )}
      {checkedAt !== null ? <span className="xs faint">{t('security.posture.checked', { ago: format.ago(checkedAt) })}</span> : null}
    </Panel>
  );
}
