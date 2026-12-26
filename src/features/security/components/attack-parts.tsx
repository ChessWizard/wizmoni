'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useState, useTransition } from 'react';
import type { BlockingSettings } from '@/core/security/blocks';
import { blockSnippets } from '@/core/security/blocks';
import { useAllowed } from '@/features/access/components/access-provider';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { CommandBlock, ConfirmButton, Modal, Segmented } from '@/shared/ui/interactive';
import { Chip, Notice } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { SeverityChip } from '@/shared/ui/status';
import { ResourceMark } from '@/shared/ui/tech-logos';
import type { AttackRow } from '@/services/security/attacks';
import type { BlockRow } from '@/services/security/blocks';
import type { ScanActionResult } from '../scan-actions';
import { blockAction, liftBlockAction } from '../scan-actions';
import { ATTACK_STATUS_TONE, Outcome, STAGE_TONE, useDynamic } from './scan-bits';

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

const HOURS = [1, 6, 24, 72, 168, 720, 0];

export function BlockDialog({ projectId, addresses, attackId, blocking, onClose }: { projectId: string; addresses: string[]; attackId: string | null; blocking: BlockingSettings; onClose: () => void }) {
  const t = useTranslator();
  const router = useRouter();
  const id = useId();
  const [text, setText] = useState(addresses.join('\n'));
  const [hours, setHours] = useState(blocking.hours);
  const [reason, setReason] = useState('');
  const [result, setResult] = useState<ScanActionResult | null>(null);
  const [pending, start] = useTransition();
  const list = [...new Set(text.split(/[\s,;]+/).filter(Boolean))];
  return (
    <Modal
      open
      onClose={onClose}
      title={t('security.block.title')}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn btn-danger"
            disabled={pending || !list.length}
            onClick={() =>
              start(async () => {
                const outcome = await blockAction(projectId, { addresses: list, hours, reason, attackId });
                setResult(outcome);
                router.refresh();
                if ('ok' in outcome) onClose();
              })
            }
          >
            <Icon name={pending ? 'refresh' : 'shield'} size={14} className={pending ? 'spin' : undefined} />
            {t('security.block.submit', { count: list.length })}
          </button>
        </>
      }
    >
      <div className="stack">
        <Notice tone={blocking.method === 'manual' ? 'info' : 'warn'}>
          {blocking.method === 'manual'
            ? t('security.block.manualNote')
            : blocking.method === 'gcp_firewall'
              ? t('security.block.firewallNote', { account: blocking.account, network: blocking.network })
              : t('security.block.armorNote', { account: blocking.account, policy: blocking.policy })}
        </Notice>
        <div className="field">
          <label htmlFor={`${id}-list`}>{t('security.block.addresses')}</label>
          <textarea id={`${id}-list`} className="input mono" rows={Math.min(8, Math.max(2, list.length))} value={text} onChange={(event) => setText(event.target.value)} placeholder="203.0.113.7" />
          <span className="hint">{t('security.block.addressesHint')}</span>
        </div>
        <div className="form-grid">
          <div className="field">
            <label htmlFor={`${id}-hours`}>{t('security.block.hours')}</label>
            <SelectBox id={`${id}-hours`} className="select" value={String(hours)} onChange={(event) => setHours(Number(event.target.value))}>
              {[...new Set([...HOURS, blocking.hours])].map((value) => (
                <option key={value} value={String(value)}>
                  {value === 0 ? t('security.block.forever') : value >= 48 ? t('security.scan.lookbackDays', { count: Math.round(value / 24) }) : t('security.scan.lookbackHours', { count: value })}
                </option>
              ))}
            </SelectBox>
          </div>
          <div className="field">
            <label htmlFor={`${id}-reason`}>{t('security.block.reason')}</label>
            <input id={`${id}-reason`} className="input" value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} />
          </div>
        </div>
        {result && 'error' in result ? <Outcome result={result} /> : null}
      </div>
    </Modal>
  );
}

export function Snippets({ addresses }: { addresses: string[] }) {
  const t = useTranslator();
  const say = useDynamic();
  const snippets = blockSnippets(addresses);
  const [kind, setKind] = useState(snippets[0]?.kind ?? 'nginx');
  const shown = snippets.find((snippet) => snippet.kind === kind) ?? snippets[0];
  if (!shown) return null;
  return (
    <div className="stack" style={{ gap: 8 }}>
      <Segmented value={shown.kind} onChange={setKind} options={snippets.map((snippet) => ({ value: snippet.kind, label: say(`security.snippet.${snippet.kind}`) }))} />
      {shown.file ? <span className="xs muted">{t('security.snippet.file', { file: shown.file })}</span> : null}
      <CommandBlock command={shown.body} />
      <span className="hint">{say(`security.snippet.${shown.kind}Hint`)}</span>
    </div>
  );
}

export function BlockTable({ projectId, slug, rows }: { projectId: string; slug: string; rows: BlockRow[] }) {
  const t = useTranslator();
  const say = useDynamic();
  const format = useFormat();
  const router = useRouter();
  const allowed = useAllowed();
  return (
    <div className="table-wrap">
      <table className="table compact">
        <thead>
          <tr>
            <th>{t('security.block.col.address')}</th>
            <th>{t('security.block.col.where')}</th>
            <th className="hide-md">{t('security.block.col.by')}</th>
            <th className="hide-sm">{t('security.block.col.until')}</th>
            <th>{t('security.block.col.status')}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td>
                <span className="mono small break">{row.address}</span>
                {row.reason || row.attackId ? (
                  <div className="xs faint">
                    {row.attackId ? <Link href={`/p/${slug}/security/attacks/${row.attackId}`}>{t('security.block.forAttack')}</Link> : null}
                    {row.attackId && row.reason ? ' · ' : ''}
                    {row.reason}
                  </div>
                ) : null}
              </td>
              <td className="small">
                {t(`security.block.method.${row.method}`)}
                {row.target.policy ? <div className="xs faint mono break">{row.target.policy}</div> : null}
              </td>
              <td className="small hide-md">
                {row.createdBy ?? t(`security.block.origin.${row.origin}`)}
                <div className="xs faint">{format.dateTime(row.createdAt)}</div>
              </td>
              <td className="small hide-sm">{row.status === 'ACTIVE' ? (row.expiresAt === null ? t('security.block.forever') : format.dateTime(row.expiresAt)) : row.removedAt ? format.dateTime(row.removedAt) : '—'}</td>
              <td>
                <Chip tone={row.status === 'ACTIVE' ? 'ok' : row.status === 'FAILED' ? 'crit' : 'muted'}>{t(`security.block.status.${row.status}`)}</Chip>
                {row.error ? <div className="xs error-text break">{say(row.error, undefined, row.error)}</div> : null}
              </td>
              <td className="right">
                {row.status === 'ACTIVE' && allowed('security.attacks.block') ? (
                  <ConfirmButton
                    small
                    variant="ghost"
                    label={t('security.block.lift')}
                    title={t('security.block.liftTitle', { address: row.address })}
                    body={row.method === 'manual' ? t('security.block.liftManual') : t('security.block.liftBody')}
                    confirmLabel={t('security.block.lift')}
                    onConfirm={async () => {
                      const outcome = await liftBlockAction(projectId, row.id);
                      router.refresh();
                      if ('error' in outcome) throw new Error(say(outcome.error, outcome.params, outcome.error));
                    }}
                  />
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
