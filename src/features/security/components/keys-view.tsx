'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { ExpirySteps } from '@/core/certs/types';
import type { SecurityKind } from '@/core/security/inventory';
import type { SecuritySettings } from '@/core/security/settings';
import { useAllowed } from '@/features/access/components/access-provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { CopyButton, Modal, Segmented } from '@/shared/ui/interactive';
import { Empty, Notice, Panel } from '@/shared/ui/primitives';
import type { SecurityRow } from '@/services/security/scan';
import { AlertEditor } from '@/features/certificates/components/alert-editor';
import type { SecurityResult } from '../actions';
import { replaceKeyAction, rotateIngestTokenAction, setSecurityItemAlertAction } from '../actions';
import { AcceptControls, AcceptDialog, AcceptedNote, isoDay, KIND_ICON, StateChip, useReason } from './shared';

type Filter = 'attention' | 'all';

function ReplaceKeyDialog({ projectId, row, onClose }: { projectId: string; row: SecurityRow; onClose: () => void }) {
  const t = useTranslator();
  const router = useRouter();
  const [text, setText] = useState('');
  const [result, setResult] = useState<SecurityResult | null>(null);
  const [pending, start] = useTransition();
  return (
    <Modal
      open
      onClose={onClose}
      title={t('security.rotate.keyTitle', { name: row.name })}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={pending || !text.trim() || !row.credentialId}
            onClick={() =>
              start(async () => {
                const outcome = await replaceKeyAction(projectId, row.credentialId ?? '', text);
                setResult(outcome);
                if ('ok' in outcome) {
                  router.refresh();
                  onClose();
                }
              })
            }
          >
            {t('security.rotate.replace')}
          </button>
        </>
      }
    >
      <ol className="small muted" style={{ margin: 0, paddingLeft: 18 }}>
        <li>{t('security.rotate.keyStep1', { email: String(row.detail.email ?? row.account) })}</li>
        <li>{t('security.rotate.keyStep2')}</li>
        <li>{t('security.rotate.keyStep3')}</li>
      </ol>
      <div className="field">
        <label htmlFor="security-key">{t('security.rotate.keyFile')}</label>
        <textarea id="security-key" className="input mono" rows={8} value={text} placeholder='{ "type": "service_account", … }' onChange={(event) => setText(event.target.value)} />
      </div>
      {result && 'error' in result ? <div className="error-text small">{t(result.error as MessageKey)}</div> : null}
    </Modal>
  );
}

function TokenDialog({ token, graceUntil, onClose }: { token: string; graceUntil: number; onClose: () => void }) {
  const t = useTranslator();
  return (
    <Modal
      open
      onClose={onClose}
      title={t('security.rotate.tokenTitle')}
      footer={
        <button type="button" className="btn btn-primary" onClick={onClose}>
          {t('security.done')}
        </button>
      }
    >
      <Notice tone="warn">{t('security.rotate.tokenOnce')}</Notice>
      <div className="row" style={{ gap: 8 }}>
        <code className="mono" style={{ wordBreak: 'break-all' }}>
          {token}
        </code>
        <CopyButton text={token} />
      </div>
      <p className="small muted">{t('security.rotate.tokenGrace', { date: new Date(graceUntil).toISOString().replace('T', ' ').slice(0, 16) })}</p>
    </Modal>
  );
}

const CERT_KINDS: SecurityKind[] = ['client-cert', 'ca-cert'];

function AlertDialog({ projectId, slug, row, settings, certSteps, onClose }: { projectId: string; slug: string; row: SecurityRow; settings: SecuritySettings; certSteps: ExpirySteps; onClose: () => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const router = useRouter();
  const cert = CERT_KINDS.includes(row.kind);
  const defaults: ExpirySteps = cert ? certSteps : { infoDays: settings.warnDays, warnDays: settings.warnDays, critDays: settings.critDays, finalDays: 0 };
  return (
    <Modal open onClose={onClose} title={t('certs.alert.titleFor', { name: row.name })}>
      <AlertEditor
        value={row.alert}
        defaults={defaults}
        slug={slug}
        disabled={!allowed('security.settings')}
        defaultsLabel={cert ? t('certs.alert.defaults', { ...certSteps }) : t('security.keys.alertDefaults', { warn: settings.warnDays, crit: settings.critDays })}
        onSave={async (alert) => {
          const result = await setSecurityItemAlertAction(projectId, row.id, alert);
          if ('error' in result) return { error: result.error };
          router.refresh();
          return {};
        }}
      />
    </Modal>
  );
}

function TokenFacts({ row }: { row: SecurityRow }) {
  const t = useTranslator();
  const detail = row.detail;
  const permissions = Array.isArray(detail.permissions) ? (detail.permissions as unknown[]).filter((item): item is string => typeof item === 'string') : [];
  const ssh = detail.ssh && typeof detail.ssh === 'object' ? (detail.ssh as { keyType?: string | null; bits?: number | null; encrypted?: boolean; weak?: boolean; format?: string; note?: string | null }) : null;
  return (
    <>
      {row.kind === 'token' && typeof detail.format === 'string' ? <div className="xs faint">{t(`security.token.format.${detail.format}` as MessageKey)}</div> : null}
      {permissions.length ? <div className="xs faint mono">{t('security.token.permissions', { list: permissions.join(' · ') })}</div> : null}
      {typeof detail.note === 'string' && detail.note ? <div className="xs muted">{detail.note}</div> : null}
      {ssh ? (
        <div className={ssh.weak ? 'xs' : 'xs faint'} style={ssh.weak ? { color: 'var(--warn)' } : undefined}>
          {ssh.format === 'unreadable' ? t('security.ssh.unreadable') : t('security.ssh.key', { type: ssh.keyType ?? '?', bits: ssh.bits ?? '?' })}
          {ssh.encrypted ? ` · ${t('security.ssh.encrypted')}` : ''}
          {ssh.weak ? ` · ${t('security.ssh.weak')}` : ''}
        </div>
      ) : null}
      {row.alert && row.alert.mode !== 'default' ? <div className="xs muted">{t(row.alert.mode === 'off' ? 'certs.alert.offNote' : 'certs.alert.customNote')}</div> : null}
    </>
  );
}

function ageText(row: SecurityRow, t: ReturnType<typeof useTranslator>): string {
  if (row.ageDays === null) return '—';
  return row.limitDays ? t('security.keys.ageOf', { age: row.ageDays, limit: row.limitDays }) : t('security.keys.age', { age: row.ageDays });
}

function SourceNote({ row }: { row: SecurityRow }) {
  const t = useTranslator();
  if (row.kind !== 'sa-key') return null;
  if (typeof row.detail.iamError === 'string' && row.detail.iamError) return <div className="xs" style={{ color: 'var(--warn)' }}>{t('security.keys.iamError', { error: row.detail.iamError })}</div>;
  if (row.detail.source !== 'iam') return <div className="xs faint">{t('security.keys.storedAge')}</div>;
  return <div className="xs faint">{t('security.keys.iamAge', { date: isoDay(typeof row.detail.validAfter === 'number' ? row.detail.validAfter : null) })}</div>;
}

export function KeysView({ projectId, slug, rows, settings, certSteps }: { projectId: string; slug: string; rows: SecurityRow[]; settings: SecuritySettings; certSteps: ExpirySteps }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const router = useRouter();
  const reason = useReason();
  const [filter, setFilter] = useState<Filter>(rows.some((row) => !row.accepted && row.severity !== 'OK') ? 'attention' : 'all');
  const [accepting, setAccepting] = useState<SecurityRow | null>(null);
  const [replacing, setReplacing] = useState<SecurityRow | null>(null);
  const [alerting, setAlerting] = useState<SecurityRow | null>(null);
  const [issued, setIssued] = useState<{ token: string; graceUntil: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const shown = filter === 'attention' ? rows.filter((row) => !row.accepted && row.severity !== 'OK') : rows;
  const kinds = [...new Set(shown.map((row) => row.kind))] as SecurityKind[];

  const rotate = (row: SecurityRow) =>
    start(async () => {
      const tokenId = typeof row.detail.tokenId === 'string' ? row.detail.tokenId : '';
      const outcome = await rotateIngestTokenAction(projectId, tokenId);
      if ('error' in outcome) setError(outcome.error);
      else {
        setError(null);
        setIssued(outcome);
      }
      router.refresh();
    });

  const openLink = (row: SecurityRow) => {
    if (row.resourceId) return `/p/${slug}/resources/${row.resourceId}/edit`;
    if (row.kind === 'ingest-token') return `/p/${slug}/settings?tab=ingest`;
    if (row.credentialId) return `/p/${slug}/settings?tab=providers`;
    if (row.detail.format === 'onprem') return `/p/${slug}/onprem?tab=servers`;
    if (row.detail.format === 'remote') return `/p/${slug}/onprem?tab=remote`;
    if (typeof row.detail.environment === 'string') return `/p/${slug}/environments?env=${encodeURIComponent(row.detail.environment)}${row.kind === 'token' ? '&tab=access' : ''}`;
    return null;
  };

  return (
    <div className="stack-lg">
      <Panel title={t('security.keys.title')} icon="key" bodyClassName="stack" actions={<Segmented<Filter> value={filter} onChange={setFilter} options={[{ value: 'attention', label: t('security.keys.attention') }, { value: 'all', label: t('security.keys.all') }]} />}>
        <p className="small muted">{t('security.keys.lede', { keys: settings.keyRotationDays, secrets: settings.secretRotationDays, warn: settings.warnDays })}</p>
        {error ? <div className="error-text small">{t(error as MessageKey)}</div> : null}
      </Panel>
      {shown.length === 0 ? (
        <Panel>
          <Empty title={filter === 'attention' ? t('security.keys.emptyAttention') : t('security.keys.empty')} body={t('security.keys.emptyBody')} />
        </Panel>
      ) : (
        kinds.map((kind) => (
          <Panel key={kind} title={t(`security.kind.${kind}`)} icon={KIND_ICON[kind]}>
            <p className="xs faint">{t(`security.kindHint.${kind}`)}</p>
            <div className="table-wrap">
              <table className="table compact">
                <thead>
                  <tr>
                    <th>{t('security.col.item')}</th>
                    <th>{t('security.col.age')}</th>
                    <th>{t('security.col.expires')}</th>
                    <th>{t('security.col.state')}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {shown
                    .filter((row) => row.kind === kind)
                    .map((row) => {
                      const link = openLink(row);
                      return (
                        <tr key={row.id}>
                          <td>
                            <div>{row.name}</div>
                            <div className="xs faint">{row.account}</div>
                            <div className="xs muted">{reason(row)}</div>
                            <SourceNote row={row} />
                            <TokenFacts row={row} />
                            <AcceptedNote row={row} />
                          </td>
                          <td className="small">{ageText(row, t)}</td>
                          <td className="small">{row.expiresAt === null ? t('security.keys.noExpiry') : `${isoDay(row.expiresAt)} (${t('security.keys.daysLeft', { days: row.daysLeft ?? 0 })})`}</td>
                          <td>
                            <StateChip row={row} />
                          </td>
                          <td className="right">
                            <div className="row wrap" style={{ gap: 4, justifyContent: 'flex-end' }}>
                              {row.kind === 'sa-key' && allowed('security.keys.replace') ? (
                                <button type="button" className="btn btn-sm" onClick={() => setReplacing(row)}>
                                  <Icon name="refresh" size={13} />
                                  {t('security.rotate.replaceKey')}
                                </button>
                              ) : null}
                              {row.kind === 'ingest-token' && allowed('security.keys.replace') ? (
                                <button type="button" className="btn btn-sm" disabled={pending} onClick={() => rotate(row)}>
                                  <Icon name="refresh" size={13} />
                                  {t('security.rotate.token')}
                                </button>
                              ) : null}
                              {row.expiresAt !== null || CERT_KINDS.includes(row.kind) ? (
                                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAlerting(row)}>
                                  <Icon name="bell" size={13} />
                                  {t('certs.alert.button')}
                                </button>
                              ) : null}
                              {link ? (
                                <Link className="btn btn-sm btn-ghost" href={link}>
                                  {t('common.open')}
                                </Link>
                              ) : null}
                              <AcceptControls projectId={projectId} row={row} onAccept={setAccepting} />
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          </Panel>
        ))
      )}
      {accepting ? <AcceptDialog projectId={projectId} row={accepting} onClose={() => setAccepting(null)} /> : null}
      {replacing ? <ReplaceKeyDialog projectId={projectId} row={replacing} onClose={() => setReplacing(null)} /> : null}
      {alerting ? <AlertDialog projectId={projectId} slug={slug} row={alerting} settings={settings} certSteps={certSteps} onClose={() => setAlerting(null)} /> : null}
      {issued ? <TokenDialog token={issued.token} graceUntil={issued.graceUntil} onClose={() => setIssued(null)} /> : null}
    </div>
  );
}
