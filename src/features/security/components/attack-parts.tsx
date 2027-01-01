'use client';

import Link from 'next/link';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Chip } from '@/shared/ui/primitives';
import { SeverityChip } from '@/shared/ui/status';
import { ResourceMark } from '@/shared/ui/tech-logos';
import type { AttackRow } from '@/services/security/attacks';
import { ATTACK_STATUS_TONE, STAGE_TONE } from './scan-bits';

export function AttackList({ slug, rows }: { slug: string; rows: AttackRow[] }) {
  const t = useTranslator();
  const format = useFormat();
  return (
    <ul className="sec-attacks">
      {rows.map((row) => (
        <li key={row.id}>
          <Link href={`/p/${slug}/security/attacks/${row.id}`} className="sec-attack">
            <span className="stack grow" style={{ gap: 2 }}>
              <b className="small">{t(`attack.type.${row.type}`)}</b>
              <span className="xs muted trunc">
                {row.resourceName} · {t('attack.requests', { count: format.number(row.requests) })} · {t('attack.addresses', { count: format.number(row.addresses) })}
              </span>
            </span>
            <span className="row" style={{ gap: 4 }}>
              {row.stage === 'attempt' ? null : <Chip tone={STAGE_TONE[row.stage]}>{t(`attack.stage.${row.stage}`)}</Chip>}
              <SeverityChip severity={row.severity} />
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function AttackTable({ slug, rows, showResource = true }: { slug: string; rows: AttackRow[]; showResource?: boolean }) {
  const t = useTranslator();
  const format = useFormat();
  return (
    <div className="table-wrap">
      <table className="table compact">
        <thead>
          <tr>
            <th>{t('attack.col.what')}</th>
            {showResource ? <th className="hide-sm">{t('attack.col.resource')}</th> : null}
            <th>{t('attack.col.stage')}</th>
            <th className="num">{t('attack.col.requests')}</th>
            <th className="num hide-md">{t('attack.col.addresses')}</th>
            <th className="hide-md">{t('attack.col.status')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td>
                <Link href={`/p/${slug}/security/attacks/${row.id}`}>{t(`attack.type.${row.type}`)}</Link>
                <div className="xs faint">
                  {format.dateTime(row.startedAt)} · {t('attack.lasted', { duration: format.duration(Math.max(1, Math.round((row.lastSeenAt - row.startedAt) / 1000))) })}
                </div>
              </td>
              {showResource ? (
                <td className="hide-sm">
                  <span className="row" style={{ gap: 6 }}>
                    <ResourceMark kind={row.resourceKind} memberKind={row.memberKind} size={14} />
                    <Link href={`/p/${slug}/resources/${row.resourceId}/security`}>{row.resourceName}</Link>
                  </span>
                </td>
              ) : null}
              <td>
                <span className="row wrap" style={{ gap: 4 }}>
                  <SeverityChip severity={row.severity} />
                  <Chip tone={STAGE_TONE[row.stage]}>{t(`attack.stage.${row.stage}`)}</Chip>
                </span>
              </td>
              <td className="num small">{format.number(row.requests)}</td>
              <td className="num small hide-md">
                {format.number(row.addresses)}
                {row.blocked ? <div className="xs ok-text">{t('attack.blockedCount', { count: row.blocked })}</div> : null}
              </td>
              <td className="hide-md">
                <Chip tone={ATTACK_STATUS_TONE[row.status]}>{t(`attack.status.${row.status}`)}</Chip>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
