'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { CertificateFacts, ExpirySteps } from '@/core/certs/types';
import { effectiveSteps, expiryLevel } from '@/core/certs/types';
import { useAllowed } from '@/features/access/components/access-provider';
import type { CertificateRow, UploadKind } from '@/services/certs/store';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, Modal, Segmented } from '@/shared/ui/interactive';
import { Chip, Empty, Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { certificatePemAction, deleteCertificateAction, setCertificateAlertAction, setCertificateUsageAction, uploadCertificateAction, validateCertificateKeyAction } from '../actions';
import { AlertEditor } from './alert-editor';
import { ProblemList } from './certificates-screen';

type Filter = 'attention' | 'all' | 'uploaded' | 'discovered';
type Tone = 'ok' | 'warn' | 'crit' | 'info' | 'muted';

export interface AreaResource {
  id: string;
  name: string;
  kind: string;
}

const KINDS: UploadKind[] = ['server', 'client', 'ca', 'chain'];

function toneOf(row: CertificateRow, steps: ExpirySteps): Tone {
  if (row.lastCheck?.status === 'problem' && row.lastCheck.confirmed) return 'crit';
  if (row.daysLeft !== null) {
    const level = expiryLevel(row.daysLeft, effectiveSteps(steps, row.alert) ?? steps);
    if (level === 'CRIT') return 'crit';
    if (level === 'WARN') return 'warn';
  }
  if (row.lastCheck?.status === 'unreachable') return 'info';
  return row.notAfter === null ? 'muted' : 'ok';
}

function StatusChip({ row, steps }: { row: CertificateRow; steps: ExpirySteps }) {
  const t = useTranslator();
  const tone = toneOf(row, steps);
  if (row.lastCheck?.status === 'problem' && row.lastCheck.confirmed) {
    const first = row.lastCheck.problems.find((problem) => problem.code !== 'expired') ?? row.lastCheck.problems[0];
    if (first) return <Chip tone="crit">{t(`certs.problem.${first.code}` as MessageKey)}</Chip>;
  }
  if (row.daysLeft !== null && row.daysLeft < 0) return <Chip tone="crit">{t('certs.expired')}</Chip>;
  if (row.lastCheck?.status === 'unreachable' && row.notAfter === null) return <Chip tone="info">{t('certs.failed')}</Chip>;
  if (row.daysLeft === null) return <Chip>{t('certs.status.unknown')}</Chip>;
  return <Chip tone={tone === 'muted' ? 'ok' : tone}>{t('certs.daysLeft', { days: row.daysLeft })}</Chip>;
}

function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/x-pem-file' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${name.replace(/[^A-Za-z0-9._-]+/g, '_') || 'certificate'}.pem`;
  link.click();
  URL.revokeObjectURL(url);
}

function FactsList({ facts }: { facts: CertificateFacts }) {
  const t = useTranslator();
  const format = useFormat();
  return (
    <dl className="kv">
      <dt>{t('certs.subject')}</dt>
      <dd className="mono xs">{facts.subjectDn || facts.subject}</dd>
      <dt>{t('certs.altNames')}</dt>
      <dd className="mono xs">{[...facts.dnsNames, ...facts.ipAddresses].join(', ') || '—'}</dd>
      <dt>{t('certs.issuer')}</dt>
      <dd className="mono xs">
        {facts.issuerDn || facts.issuer}
        {facts.selfSigned ? <Chip tone="warn">{t('certs.selfSigned')}</Chip> : null}
        {facts.isCa ? <Chip>{t('certs.isCa')}</Chip> : null}
      </dd>
      <dt>{t('certs.valid')}</dt>
      <dd>{t('certs.validRange', { from: format.dateTime(facts.validFrom), to: format.dateTime(facts.validTo) })}</dd>
      <dt>{t('certs.key')}</dt>
      <dd className="mono xs">
        {facts.keyType ? `${facts.keyType}${facts.keyBits ? ` ${facts.keyBits}` : ''}` : '—'}
        {facts.signatureAlgorithm ? ` · ${facts.signatureAlgorithm}` : ''}
      </dd>
      <dt>{t('certs.serial')}</dt>
      <dd className="mono xs">{facts.serial}</dd>
      <dt>SHA-256</dt>
      <dd className="mono xs cert-break">{facts.fingerprint256}</dd>
    </dl>
  );
}

function UsageEditor({ projectId, row, resources, onSaved }: { projectId: string; row: CertificateRow; resources: AreaResource[]; onSaved: () => void }) {
  const t = useTranslator();
  const [picked, setPicked] = useState<string[]>(row.usage.map((item) => item.id));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="stack">
      <ResourcePicker resources={resources} picked={picked} onChange={setPicked} />
      <div className="row" style={{ gap: 8 }}>
        <button
          type="button"
          className="btn btn-sm"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const result = await setCertificateUsageAction(projectId, row.id, picked);
              if ('error' in result) setError(result.error);
              else {
                setError(null);
                onSaved();
              }
            })
          }
        >
          {t('certs.usage.save')}
        </button>
        {error ? <span className="error-text small">{t(error as MessageKey)}</span> : null}
      </div>
    </div>
  );
}

function ResourcePicker({ resources, picked, onChange }: { resources: AreaResource[]; picked: string[]; onChange: (ids: string[]) => void }) {
  const t = useTranslator();
  if (!resources.length) return <p className="small muted">{t('certs.usage.none')}</p>;
  return (
    <div className="cert-usage">
      {resources.map((resource) => (
        <label key={resource.id} className="row small" style={{ gap: 6 }}>
          <input type="checkbox" checked={picked.includes(resource.id)} onChange={(event) => onChange(event.target.checked ? [...picked, resource.id] : picked.filter((id) => id !== resource.id))} />
          <span>{resource.name}</span>
          <span className="xs faint">{resource.kind}</span>
        </label>
      ))}
    </div>
  );
}

function KeyCheck({ projectId, row }: { projectId: string; row: CertificateRow }) {
  const t = useTranslator();
  const [key, setKey] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [result, setResult] = useState<{ matches: boolean } | { error: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="stack">
      <p className="small muted">{t('certs.keyCheck.body')}</p>
      <textarea className="input mono" rows={4} value={key} placeholder="-----BEGIN PRIVATE KEY-----" aria-label={t('certs.upload.key')} onChange={(event) => setKey(event.target.value)} />
      <input className="input" type="password" autoComplete="off" value={passphrase} placeholder={t('certs.upload.passphrase')} aria-label={t('certs.upload.passphrase')} onChange={(event) => setPassphrase(event.target.value)} />
      <div className="row" style={{ gap: 8 }}>
        <button
          type="button"
          className="btn btn-sm"
          disabled={pending || !key.trim()}
          onClick={() =>
            start(async () => {
              setResult(await validateCertificateKeyAction(projectId, row.id, key, passphrase));
              setKey('');
              setPassphrase('');
            })
          }
        >
          {t('certs.keyCheck.run')}
        </button>
        {result ? 'error' in result ? <span className="error-text small">{t(result.error as MessageKey)}</span> : <Chip tone={result.matches ? 'ok' : 'crit'}>{t(result.matches ? 'certs.keyCheck.matches' : 'certs.keyCheck.mismatch')}</Chip> : null}
      </div>
    </div>
  );
}

function CertificateDetail({
  projectId,
  slug,
  row,
  resources,
  steps,
  onClose,
  onReplace,
}: {
  projectId: string;
  slug: string;
  row: CertificateRow;
  resources: AreaResource[];
  steps: ExpirySteps;
  onClose: () => void;
  onReplace: (row: CertificateRow) => void;
}) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const uploaded = row.source === 'uploaded';
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={row.name}
      footer={
        <div className="row wrap" style={{ gap: 8, justifyContent: 'flex-end' }}>
          <button
            type="button"
            className="btn btn-sm"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const result = await certificatePemAction(projectId, row.id);
                if ('error' in result) setError(result.error);
                else download(result.name, result.pem);
              })
            }
          >
            <Icon name="download" size={13} />
            {t('certs.download')}
          </button>
          {uploaded && allowed('resources.certificates.manage') ? (
            <>
              <button type="button" className="btn btn-sm" onClick={() => onReplace(row)}>
                <Icon name="refresh" size={13} />
                {t('certs.replace')}
              </button>
              <ConfirmButton
                small
                variant="danger"
                icon="trash"
                label={t('common.delete')}
                title={t('certs.delete.title', { name: row.name })}
                body={t('certs.delete.body')}
                confirmLabel={t('common.delete')}
                onConfirm={async () => {
                  const result = await deleteCertificateAction(projectId, row.id);
                  if ('error' in result) setError(result.error);
                  else {
                    onClose();
                    router.refresh();
                  }
                }}
              />
            </>
          ) : null}
          <button type="button" className="btn btn-sm btn-ghost" onClick={onClose}>
            {t('common.close')}
          </button>
        </div>
      }
    >
      <div className="stack">
        {error ? <div className="error-text small">{t(error as MessageKey)}</div> : null}
        <div className="row wrap" style={{ gap: 6 }}>
          <Chip tone={uploaded ? 'accent' : 'muted'}>{t(`certs.source.${row.source}` as MessageKey)}</Chip>
          <Chip>{t(`certs.kind.${row.kind}` as MessageKey)}</Chip>
          {row.hasKey ? <Chip tone="info">{t('certs.hasKey')}</Chip> : null}
          <StatusChip row={row} steps={steps} />
        </div>
        {row.warnings.map((warning) => (
          <Notice key={warning} tone="warn">
            {t(warning as MessageKey)}
          </Notice>
        ))}
        {row.leaf ? <FactsList facts={row.leaf} /> : <p className="small muted">{t('certs.noReading')}</p>}
        {row.chain.length ? (
          <div className="stack">
            <span className="eyebrow">{t('certs.chain')}</span>
            <ol className="cert-chain">
              {row.chain.map((link) => (
                <li key={link.fingerprint256}>
                  <span className="mono xs">{link.subjectDn || link.subject}</span>
                  <span className="faint xs">
                    {t('certs.chainIssuer', { issuer: link.issuer })} · {format.dateTime(link.validTo)}
                    {link.selfSigned ? ` · ${t('certs.selfSigned')}` : ''}
                  </span>
                </li>
              ))}
            </ol>
          </div>
        ) : null}
        <div className="stack">
          <span className="eyebrow">{t('certs.usage.title')}</span>
          {row.address ? <div className="mono xs">{row.address}</div> : null}
          {uploaded && allowed('resources.certificates.manage') ? (
            <UsageEditor projectId={projectId} row={row} resources={resources} onSaved={() => router.refresh()} />
          ) : row.usage.length ? (
            <div className="row wrap" style={{ gap: 6 }}>
              {row.usage.map((item) => (
                <Link key={item.id} className="chip" href={`/p/${slug}/resources/${item.id}/certificates`}>
                  {item.name}
                </Link>
              ))}
            </div>
          ) : (
            <p className="small muted">{t('certs.usage.unused')}</p>
          )}
        </div>
        {row.lastCheck ? (
          <div className="stack">
            <span className="eyebrow">{t('certs.lastCheck', { at: format.ago(row.lastCheck.checkedAt) })}</span>
            <ProblemList check={row.lastCheck} />
            {row.lastCheck.status === 'valid' && !(row.lastCheck.problems ?? []).length ? <Chip tone="ok">{t('certs.status.valid')}</Chip> : null}
          </div>
        ) : null}
        <div className="stack">
          <span className="eyebrow">{t('certs.alert.title')}</span>
          <AlertEditor
            value={row.alert}
            defaults={steps}
            slug={slug}
            disabled={!allowed('resources.certificates.manage')}
            defaultsLabel={t('certs.alert.defaults', { ...steps })}
            onSave={async (alert) => {
              const result = await setCertificateAlertAction(projectId, row.id, alert);
              if ('error' in result) return { error: result.error };
              router.refresh();
              return {};
            }}
          />
        </div>
        {allowed('resources.certificates.renew') && (row.kind === 'server' || row.kind === 'client') ? (
          <div className="stack">
            <span className="eyebrow">{t('certs.keyCheck.title')}</span>
            <KeyCheck projectId={projectId} row={row} />
          </div>
        ) : null}
        {row.history.length ? (
          <div className="stack">
            <span className="eyebrow">{t('certs.history')}</span>
            <ul className="xs faint" style={{ margin: 0, paddingLeft: 18 }}>
              {row.history.map((item) => (
                <li key={`${item.at}-${item.event}`}>
                  {format.dateTime(item.at)} · {t(`certs.event.${item.event}` as MessageKey)}
                  {item.by ? ` · ${item.by}` : ''}
                  {item.notAfter ? ` · ${t('certs.until', { date: format.dateTime(item.notAfter) })}` : ''}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}

function UploadDialog({ projectId, resources, replacing, onClose }: { projectId: string; resources: AreaResource[]; replacing: CertificateRow | null; onClose: () => void }) {
  const t = useTranslator();
  const router = useRouter();
  const [name, setName] = useState(replacing?.name ?? '');
  const [kind, setKind] = useState<UploadKind>(replacing && KINDS.includes(replacing.kind as UploadKind) ? (replacing.kind as UploadKind) : 'ca');
  const [pem, setPem] = useState('');
  const [key, setKey] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [usage, setUsage] = useState<string[]>(replacing?.usage.map((item) => item.id) ?? []);
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [pending, start] = useTransition();
  const withKey = kind === 'server' || kind === 'client';

  const readFile = async (file: File | undefined, into: (text: string) => void) => {
    if (!file || file.size > 256 * 1024) {
      setError(file ? 'certs.error.tooLarge' : null);
      return;
    }
    into(await file.text());
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={replacing ? t('certs.upload.replaceTitle', { name: replacing.name }) : t('certs.upload.title')}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={pending || !name.trim() || !pem.trim()}
            onClick={() =>
              start(async () => {
                const result = await uploadCertificateAction(projectId, { id: replacing?.id ?? null, name, kind, pem, key: withKey ? key : '', passphrase: withKey ? passphrase : '', usage });
                if ('error' in result) {
                  setError(result.error);
                  return;
                }
                setKey('');
                setPassphrase('');
                router.refresh();
                if (result.warnings?.length) {
                  setError(null);
                  setWarnings(result.warnings);
                } else onClose();
              })
            }
          >
            {replacing ? t('certs.replace') : t('certs.upload.submit')}
          </button>
        </>
      }
    >
      <div className="stack">
        {warnings.length ? (
          <Notice tone="warn">
            {t('certs.upload.savedWithWarnings')} {warnings.map((warning) => t(warning as MessageKey)).join(' ')}
          </Notice>
        ) : null}
        <div className="field">
          <label htmlFor="cert-name">{t('certs.upload.name')}</label>
          <input id="cert-name" className="input" value={name} maxLength={120} onChange={(event) => setName(event.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="cert-kind">{t('certs.upload.kind')}</label>
          <SelectBox id="cert-kind" className="select" value={kind} disabled={Boolean(replacing)} onChange={(event) => setKind(event.target.value as UploadKind)}>
            {KINDS.map((item) => (
              <option key={item} value={item}>
                {t(`certs.kind.${item}` as MessageKey)}
              </option>
            ))}
          </SelectBox>
          <p className="xs faint">{t(`certs.kindHint.${kind}` as MessageKey)}</p>
        </div>
        <div className="field">
          <label htmlFor="cert-pem">{t('certs.upload.pem')}</label>
          <input type="file" accept=".pem,.crt,.cer,.txt" aria-label={t('certs.upload.file')} onChange={(event) => void readFile(event.target.files?.[0], setPem)} />
          <textarea id="cert-pem" className="input mono" rows={6} value={pem} placeholder="-----BEGIN CERTIFICATE-----" onChange={(event) => setPem(event.target.value)} />
        </div>
        {withKey ? (
          <div className="field">
            <label htmlFor="cert-key">{kind === 'client' ? t('certs.upload.keyRequired') : t('certs.upload.key')}</label>
            <input type="file" accept=".pem,.key,.txt" aria-label={t('certs.upload.keyFile')} onChange={(event) => void readFile(event.target.files?.[0], setKey)} />
            <textarea id="cert-key" className="input mono" rows={4} value={key} autoComplete="off" placeholder="-----BEGIN PRIVATE KEY-----" onChange={(event) => setKey(event.target.value)} />
            <input className="input" type="password" autoComplete="off" value={passphrase} placeholder={t('certs.upload.passphrase')} aria-label={t('certs.upload.passphrase')} onChange={(event) => setPassphrase(event.target.value)} />
            <p className="xs faint">{t('certs.upload.keyNote')}</p>
          </div>
        ) : null}
        <div className="field">
          <span className="eyebrow">{t('certs.usage.title')}</span>
          <p className="xs faint">{t('certs.usage.hint')}</p>
          <ResourcePicker resources={resources} picked={usage} onChange={setUsage} />
        </div>
        {error ? <div className="error-text small">{t(error as MessageKey)}</div> : null}
      </div>
    </Modal>
  );
}

export function CertificatesArea({
  projectId,
  slug,
  rows,
  resources,
  steps,
}: {
  projectId: string;
  slug: string;
  rows: CertificateRow[];
  resources: AreaResource[];
  steps: ExpirySteps;
}) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const attention = rows.filter((row) => ['crit', 'warn'].includes(toneOf(row, steps)));
  const [filter, setFilter] = useState<Filter>(attention.length ? 'attention' : 'all');
  const [openId, setOpenId] = useState<string | null>(null);
  const [uploading, setUploading] = useState<{ replacing: CertificateRow | null } | null>(null);
  const shown = filter === 'attention' ? attention : filter === 'all' ? rows : rows.filter((row) => row.source === filter);
  const open = rows.find((row) => row.id === openId) ?? null;
  return (
    <div className="stack-lg">
      <Panel
        title={t('certs.area.title')}
        icon="lock"
        bodyClassName="stack"
        actions={
          allowed('resources.certificates.manage') ? (
            <button type="button" className="btn btn-sm btn-primary" onClick={() => setUploading({ replacing: null })}>
              <Icon name="upload" size={13} />
              {t('certs.upload.open')}
            </button>
          ) : null
        }
      >
        <p className="small muted">{t('certs.area.lede', { ...steps })}</p>
        <Segmented<Filter>
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'attention', label: `${t('certs.filter.attention')} (${attention.length})` },
            { value: 'all', label: t('certs.filter.all') },
            { value: 'discovered', label: t('certs.filter.discovered') },
            { value: 'uploaded', label: t('certs.filter.uploaded') },
          ]}
        />
      </Panel>
      {shown.length === 0 ? (
        <Panel>
          <Empty title={filter === 'attention' ? t('certs.area.emptyAttention') : t('certs.area.empty')} body={t('certs.area.emptyBody')} />
        </Panel>
      ) : (
        <Panel>
          <div className="table-wrap">
            <table className="table compact">
              <thead>
                <tr>
                  <th>{t('certs.col.certificate')}</th>
                  <th>{t('certs.col.usedBy')}</th>
                  <th>{t('certs.col.expires')}</th>
                  <th>{t('certs.col.state')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {shown.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <div className="row wrap" style={{ gap: 6 }}>
                        <span>{row.name}</span>
                        <Chip tone={row.source === 'uploaded' ? 'accent' : 'muted'}>{t(`certs.kind.${row.kind}` as MessageKey)}</Chip>
                      </div>
                      <div className="xs faint mono">{row.leaf?.subject ?? '—'}</div>
                      {row.alert && row.alert.mode !== 'default' ? <div className="xs muted">{t(row.alert.mode === 'off' ? 'certs.alert.offNote' : 'certs.alert.customNote')}</div> : null}
                    </td>
                    <td className="small">{row.usage.map((item) => item.name).join(', ') || '—'}</td>
                    <td className="small">{row.notAfter === null ? '—' : format.dateTime(row.notAfter)}</td>
                    <td>
                      <StatusChip row={row} steps={steps} />
                    </td>
                    <td className="right">
                      <button type="button" className="btn btn-sm btn-ghost" onClick={() => setOpenId(row.id)}>
                        {t('certs.details')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
      {open ? (
        <CertificateDetail
          projectId={projectId}
          slug={slug}
          row={open}
          resources={resources}
          steps={steps}
          onClose={() => setOpenId(null)}
          onReplace={(row) => {
            setOpenId(null);
            setUploading({ replacing: row });
          }}
        />
      ) : null}
      {uploading ? <UploadDialog projectId={projectId} resources={resources} replacing={uploading.replacing} onClose={() => setUploading(null)} /> : null}
    </div>
  );
}
