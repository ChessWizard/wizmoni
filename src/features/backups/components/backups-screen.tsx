'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useState, useTransition } from 'react';
import type { CoverageRow } from '@/core/backups/coverage';
import type { BackupStrategy, TargetKind } from '@/core/backups/types';
import { STRATEGY_KEEPS_EVERYTHING, TARGET_CLOUD } from '@/core/backups/types';
import type { CloudId } from '@/core/providers/registry';
import { useAllowed } from '@/features/access/components/access-provider';
import type { BackupRunView } from '@/services/backups/history';
import type { BackupPlan } from '@/services/backups/runner';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import type { PageOf } from '@/shared/lib/use-paged';
import { usePaged } from '@/shared/lib/use-paged';
import { AutoRefresh } from '@/shared/ui/auto-refresh';
import { Icon } from '@/shared/ui/icons';
import { ActionButton, CommandBlock, ConfirmButton, LoadMore, Modal, Segmented } from '@/shared/ui/interactive';
import { Chip, Empty, Notice, PageHead, Panel } from '@/shared/ui/primitives';
import { ResourceMark } from '@/shared/ui/tech-logos';
import {
  backupRunsAction,
  checkPolicyAction,
  deletePolicyAction,
  deleteTargetAction,
  runPolicyNowAction,
  saveTargetAction,
  scanHostKeysAction,
  setPolicyEnabledAction,
  verifyRunAction,
} from '../actions';
import { PasswordInput } from '@/shared/ui/password-input';
import { SelectBox } from '@/shared/ui/select-box';
import type { BackupResourceOption, BackupTargetRow } from './policy-dialog';
import { PlanView, PolicyDialog } from './policy-dialog';

export type { BackupResourceOption, BackupTargetRow } from './policy-dialog';

export interface BackupPolicyRow {
  id: string;
  name: string;
  resourceId: string;
  resourceName: string;
  strategy: BackupStrategy;
  targetId: string | null;
  targetName: string | null;
  options: Record<string, unknown>;
  everyMinutes: number;
  retain: number;
  retention: { keepLast: number; daily: number; weekly: number; monthly: number } | null;
  copies: string[];
  overdue: boolean;
  enabled: boolean;
  lastRunAt: number | null;
  lastStatus: string | null;
}

export type BackupRunRow = BackupRunView;

function VerifyRun({ runId }: { runId: string }) {
  const t = useTranslator();
  const [result, setResult] = useState<{ ok: boolean; lines: string[] } | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="row">
        <button type="button" className="btn btn-sm" disabled={pending} onClick={() => start(async () => setResult(await verifyRunAction(runId)))}>
          {pending ? <Icon name="refresh" size={13} className="spin" /> : <Icon name="shield" size={13} />}
          {t('backup.verify')}
        </button>
      </div>
      {result ? (
        <div className={`notice small ${result.ok ? 'ok' : 'crit'}`}>
          {result.lines.map((line) => (
            <div key={line} className="break">
              {line}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

const STATUS_TONE = { RUNNING: 'info', SUCCEEDED: 'ok', FAILED: 'crit' } as const;

interface TargetCredential {
  id: string;
  name: string;
  cloud: CloudId;
}

function TargetDialog({ projectId, credentials, onClose }: { projectId: string; credentials: TargetCredential[]; onClose: () => void }) {
  const t = useTranslator();
  const [kind, setKind] = useState<TargetKind>('local');
  const [name, setName] = useState('');
  const [path, setPath] = useState('backups');
  const [bucket, setBucket] = useState('');
  const [prefix, setPrefix] = useState('wizmoni');
  const [account, setAccount] = useState('');
  const [container, setContainer] = useState('');
  const [chosenCredential, setCredentialId] = useState('');
  const fitting = credentials.filter((credential) => credential.cloud === TARGET_CLOUD[kind]);
  const credentialId = fitting.some((credential) => credential.id === chosenCredential) ? chosenCredential : (fitting[0]?.id ?? '');
  const [host, setHost] = useState('');
  const [port, setPort] = useState(22);
  const [username, setUsername] = useState('');
  const [remotePath, setRemotePath] = useState('backups/wizmoni');
  const [hostKeys, setHostKeys] = useState('');
  const [privateKey, setPrivateKey] = useState('');
  const [scanned, setScanned] = useState<{ type: string; fingerprint: string }[] | null>(null);
  const [encrypt, setEncrypt] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [scanning, startScan] = useTransition();
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={t('backup.target.add')}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="submit" form="backup-target" className="btn btn-primary" disabled={pending}>
            {t('common.save')}
          </button>
        </>
      }
    >
      <form
        id="backup-target"
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          start(async () => {
            setError(null);
            const secret = { privateKey: privateKey || undefined, passphrase: encrypt ? passphrase || undefined : undefined };
            const result =
              kind === 'local'
                ? await saveTargetAction(projectId, { kind, name, config: { path, encrypt }, secret })
                : kind === 'gcs' || kind === 's3'
                  ? await saveTargetAction(projectId, { kind, name, config: { bucket, prefix, encrypt }, credentialId: credentialId || null, secret })
                  : kind === 'azblob'
                    ? await saveTargetAction(projectId, { kind, name, config: { account, container, prefix, encrypt }, credentialId: credentialId || null, secret })
                    : await saveTargetAction(projectId, { kind, name, config: { host, port, username, path: remotePath, hostKeys, encrypt }, secret });
            if (result?.error) setError(result.error);
            else onClose();
          });
        }}
      >
        <Segmented
          value={kind}
          onChange={setKind}
          options={[
            { value: 'local', label: t('backup.target.local') },
            { value: 'gcs', label: t('backup.target.gcs') },
            { value: 's3', label: t('backup.target.s3') },
            { value: 'azblob', label: t('backup.target.azblob') },
            { value: 'sftp', label: t('backup.target.sftp') },
          ]}
        />
        <div className="form-grid">
          <div className="field">
            <label htmlFor="bt-name">{t('backup.field.name')}</label>
            <input id="bt-name" className="input" value={name} onChange={(event) => setName(event.target.value)} required />
          </div>
          {kind === 'local' ? (
            <div className="field">
              <label htmlFor="bt-path">{t('backup.field.path')}</label>
              <input id="bt-path" className="input mono" value={path} onChange={(event) => setPath(event.target.value)} required />
              <span className="hint">{t('backup.field.pathHint')}</span>
            </div>
          ) : null}
          {TARGET_CLOUD[kind] ? (
            <>
              {kind === 'azblob' ? (
                <>
                  <div className="field">
                    <label htmlFor="bt-account">{t('backup.field.account')}</label>
                    <input id="bt-account" className="input mono" value={account} onChange={(event) => setAccount(event.target.value.toLowerCase())} pattern="[a-z0-9]{3,24}" required />
                    <span className="hint">{t('backup.field.accountHint')}</span>
                  </div>
                  <div className="field">
                    <label htmlFor="bt-container">{t('backup.field.container')}</label>
                    <input id="bt-container" className="input mono" value={container} onChange={(event) => setContainer(event.target.value)} required />
                  </div>
                </>
              ) : (
                <div className="field">
                  <label htmlFor="bt-bucket">{t('backup.field.bucket')}</label>
                  <input id="bt-bucket" className="input mono" value={bucket} onChange={(event) => setBucket(event.target.value)} required />
                </div>
              )}
              <div className="field">
                <label htmlFor="bt-prefix">{t('backup.field.prefix')}</label>
                <input id="bt-prefix" className="input mono" value={prefix} onChange={(event) => setPrefix(event.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="bt-cred">{t('resources.field.cloudConnection', { cloud: t(`provider.${TARGET_CLOUD[kind] ?? 'gcp'}`) })}</label>
                <SelectBox id="bt-cred" className="select" value={credentialId} onChange={(event) => setCredentialId(event.target.value)}>
                  {fitting.length ? null : <option value="">{t('resources.field.noCloudConnection')}</option>}
                  {fitting.map((credential) => (
                    <option key={credential.id} value={credential.id}>
                      {credential.name}
                    </option>
                  ))}
                </SelectBox>
                {kind === 'gcs' ? null : <span className="hint">{t(kind === 's3' ? 'backup.field.s3Rights' : 'backup.field.azblobRights')}</span>}
              </div>
            </>
          ) : null}
          {kind === 'sftp' ? (
            <>
              <div className="field">
                <label htmlFor="bt-host">{t('backup.field.host')}</label>
                <input id="bt-host" className="input mono" value={host} onChange={(event) => setHost(event.target.value)} required />
              </div>
              <div className="field">
                <label htmlFor="bt-port">{t('backup.field.port')}</label>
                <input id="bt-port" className="input" type="number" min={1} max={65535} value={port} onChange={(event) => setPort(Number(event.target.value))} />
              </div>
              <div className="field">
                <label htmlFor="bt-user">{t('backup.field.username')}</label>
                <input id="bt-user" className="input mono" value={username} onChange={(event) => setUsername(event.target.value)} required autoComplete="off" />
              </div>
              <div className="field">
                <label htmlFor="bt-rpath">{t('backup.field.remotePath')}</label>
                <input id="bt-rpath" className="input mono" value={remotePath} onChange={(event) => setRemotePath(event.target.value)} required />
                <span className="hint">{t('backup.field.remotePathHint')}</span>
              </div>
              <div className="field full">
                <label htmlFor="bt-key">{t('backup.field.privateKey')}</label>
                <textarea id="bt-key" className="textarea" value={privateKey} onChange={(event) => setPrivateKey(event.target.value)} placeholder="-----BEGIN OPENSSH PRIVATE KEY-----" spellCheck={false} required />
                <span className="hint">{t('backup.field.privateKeyHint')}</span>
              </div>
              <div className="field full">
                <label htmlFor="bt-hostkeys">{t('backup.field.hostKeys')}</label>
                <textarea id="bt-hostkeys" className="textarea" value={hostKeys} onChange={(event) => setHostKeys(event.target.value)} spellCheck={false} required />
                <span className="hint">{t('backup.field.hostKeysHint')}</span>
                <div className="row wrap">
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={!host || scanning}
                    onClick={() =>
                      startScan(async () => {
                        const result = await scanHostKeysAction(host, port);
                        if ('error' in result) {
                          setError(result.error);
                          setScanned(null);
                        } else {
                          setError(null);
                          setScanned(result.keys.map((key) => ({ type: key.type, fingerprint: key.fingerprint })));
                          setHostKeys(result.keys.map((key) => key.line).join('\n'));
                        }
                      })
                    }
                  >
                    <Icon name="search" size={13} />
                    {t('backup.field.scanHostKeys')}
                  </button>
                </div>
                {scanned ? (
                  <div className="notice warn small">
                    <div>{t('backup.field.compareFingerprints')}</div>
                    {scanned.map((key) => (
                      <div key={key.fingerprint} className="mono xs break">
                        {key.type} {key.fingerprint}
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            </>
          ) : null}
          <div className="field full">
            <label className="check">
              <input type="checkbox" checked={encrypt} onChange={(event) => setEncrypt(event.target.checked)} />
              {t('backup.field.encrypt')}
            </label>
            <span className="hint">{t('backup.field.encryptHint')}</span>
          </div>
          {encrypt ? (
            <div className="field full">
              <label htmlFor="bt-pass">{t('backup.field.passphrase')}</label>
              <PasswordInput id="bt-pass" className="input" value={passphrase} onChange={(event) => setPassphrase(event.target.value)} minLength={16} required autoComplete="new-password" />
              <span className="hint">{t('backup.field.passphraseHint')}</span>
            </div>
          ) : null}
        </div>
        {error ? <div className="error-text">{t(error as MessageKey)}</div> : null}
      </form>
    </Modal>
  );
}

function PolicyCheck({ policyId }: { policyId: string }) {
  const t = useTranslator();
  const [result, setResult] = useState<{ plan: BackupPlan } | { error: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <>
      <button type="button" className="btn btn-sm" disabled={pending} onClick={() => start(async () => setResult(await checkPolicyAction(policyId)))}>
        {pending ? <Icon name="refresh" size={13} className="spin" /> : <Icon name="search" size={13} />}
        {t('backup.check')}
      </button>
      {result ? <div className="full-row">{'plan' in result ? <PlanView plan={result.plan} /> : <div className="notice small crit break">{result.error}</div>}</div> : null}
    </>
  );
}

const COVERAGE_TONE = { ok: 'ok', waiting: 'info', late: 'warn', definition: 'warn', off: 'warn', none: 'crit' } as const;

function Coverage({ rows, slug, canAdd, onAdd }: { rows: CoverageRow[]; slug: string; canAdd: boolean; onAdd: (resourceId: string) => void }) {
  const t = useTranslator();
  const format = useFormat();
  const [settings, setSettings] = useState(false);
  const data = rows.filter((row) => row.holds === 'data');
  const others = rows.filter((row) => row.holds === 'settings').length;
  const shown = settings || !data.length ? rows : rows.filter((row) => row.holds !== 'settings');
  const covered = data.filter((row) => row.state === 'ok').length;
  return (
    <Panel
      title={t('backups.coverage')}
      icon="shield"
      actions={
        others && data.length ? (
          <button type="button" className="btn btn-sm btn-ghost" aria-pressed={settings} onClick={() => setSettings(!settings)}>
            {settings ? t('backups.coverage.dataOnly') : t('backups.coverage.withSettings', { count: others })}
          </button>
        ) : null
      }
    >
      <p className="small muted">{data.length ? t('backups.coverage.summary', { covered, total: data.length }) : t('backups.coverage.noData')}</p>
      {shown.length ? (
        <div className="table-wrap">
          <table className="table compact">
            <thead>
              <tr>
                <th>{t('backup.field.resource')}</th>
                <th>{t('backups.coverage.state')}</th>
                <th className="hide-sm">{t('backups.coverage.last')}</th>
                <th className="hide-md">{t('backups.coverage.ways')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => (
                <tr key={row.id}>
                  <td>
                    <span className="row" style={{ gap: 6, minWidth: 0 }}>
                      <ResourceMark kind={row.kind} platform={null} memberKind={row.memberKind} size={14} />
                      <Link href={`/p/${slug}/resources/${row.id}`} className="truncate">
                        {row.name}
                      </Link>
                    </span>
                    {row.group ? <div className="xs faint">{row.group}</div> : null}
                  </td>
                  <td>
                    <Chip tone={row.holds === 'settings' && row.state === 'none' ? 'muted' : COVERAGE_TONE[row.state]}>{t(`backups.coverage.state.${row.state}`)}</Chip>
                    {row.policies.length ? (
                      <div className="xs faint">{row.policies.map((policy) => policy.name).join(', ')}</div>
                    ) : row.members ? (
                      <div className="xs faint">{t('backups.coverage.members', row.members)}</div>
                    ) : null}
                  </td>
                  <td className="hide-sm small">{row.lastSuccess === null ? '—' : t('backups.coverage.ago', { ago: format.ago(row.lastSuccess) })}</td>
                  <td className="hide-md small muted">{row.strategies.map((strategy) => t(`backup.strategy.${strategy}` as MessageKey)).join(' · ')}</td>
                  <td className="num">
                    {canAdd && !row.policies.some((policy) => !policy.shared) ? (
                      <button type="button" className="btn btn-sm" onClick={() => onAdd(row.id)} aria-label={t('backups.coverage.add', { name: row.name })}>
                        <Icon name="plus" size={13} />
                        <span className="hide-sm">{t('backup.policy.add')}</span>
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </Panel>
  );
}

export interface BackupScreenData {
  targets: BackupTargetRow[];
  policies: BackupPolicyRow[];
  runs: PageOf<BackupRunView>;
  runFilter: string | null;
  resources: BackupResourceOption[];
  coverage: CoverageRow[];
  resourceFilter: { id: string; name: string } | null;
  credentials: TargetCredential[];
}

export function BackupsScreen({ project, data, inside = false }: { project: { id: string; slug: string }; data: BackupScreenData; inside?: boolean }) {
  const { targets, policies, runs: firstRuns, runFilter, resources, coverage, resourceFilter, credentials } = data;
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const paged = usePaged(firstRuns, (cursor) => backupRunsAction(project.id, { policyId: runFilter, resourceId: resourceFilter?.id ?? null, cursor }));
  const runs = paged.items;
  const running = firstRuns.items.some((run) => run.status === 'RUNNING');
  const [adding, setAdding] = useState<{ what: 'target' } | { what: 'policy'; resourceId: string | null; editing: BackupPolicyRow | null } | null>(null);
  const [saved, setSaved] = useState<MessageKey | null>(null);
  const closeDialog = useCallback(() => setAdding(null), []);
  const addPolicy = (resourceId: string | null) => setAdding({ what: 'policy', resourceId, editing: null });
  const filterRuns = (policyId: string) => {
    const query = new URLSearchParams({ ...(resourceFilter && !inside ? { resource: resourceFilter.id } : {}), ...(policyId ? { policy: policyId } : {}) }).toString();
    router.push(`/p/${project.slug}/${inside ? `resources/${resourceFilter?.id}/` : ''}backups${query ? `?${query}` : ''}`, { scroll: false });
  };
  return (
    <div className="page">
      <AutoRefresh when={running} />
      <PageHead
        eyebrow={inside ? undefined : t('nav.section.operate')}
        title={t('backups.title')}
        lede={inside && resourceFilter ? t('backups.resourceLede', { name: resourceFilter.name }) : t('backups.lede')}
        actions={
          inside ? (
            <Link href={`/p/${project.slug}/backups`} className="btn">
              <Icon name="backups" size={14} />
              {t('backups.showAll')}
            </Link>
          ) : undefined
        }
      />
      {saved ? <Notice tone="ok">{t(saved)}</Notice> : null}
      {resourceFilter && !inside ? (
        <div className="row wrap">
          <Chip tone="accent">{t('backups.onlyResource', { name: resourceFilter.name })}</Chip>
          <Link href={`/p/${project.slug}/backups`} className="btn btn-sm btn-ghost">
            <Icon name="x" size={13} />
            {t('backups.showAll')}
          </Link>
        </div>
      ) : null}
      {coverage.length ? <Coverage rows={coverage} slug={project.slug} canAdd={allowed('backups.policies')} onAdd={addPolicy} /> : null}
      <div className="split">
        <Panel
          title={t('backups.policies')}
          icon="backups"
          actions={
            allowed('backups.policies') ? (
              <button type="button" className="btn btn-sm" disabled={!resources.length} title={resources.length ? undefined : t('backup.needResource')} onClick={() => addPolicy(resourceFilter?.id ?? null)}>
                <Icon name="plus" size={14} />
                {t('backup.policy.add')}
              </button>
            ) : null
          }
        >
          {policies.length === 0 ? (
            <Empty title={t('backups.noPolicies.title')} body={resources.length ? t('backups.noPolicies.body') : t('backup.needResource')} />
          ) : (
            <div className="stack">
              {policies.map((policy) => (
                <div key={policy.id} className="action-card">
                  <div className="row spread wrap">
                    <b>{policy.name}</b>
                    <div className="row">
                      <Chip tone="accent">{t(`backup.strategy.${policy.strategy}` as MessageKey)}</Chip>
                      <Chip tone={policy.enabled ? 'ok' : 'muted'}>{policy.enabled ? t('flow.on') : t('flow.off')}</Chip>
                      {policy.overdue ? <Chip tone="warn">{t('backup.overdue')}</Chip> : null}
                    </div>
                  </div>
                  <div className="small muted">
                    {t('backup.policy.summary', {
                      resource: policy.resourceName,
                      target: policy.targetName ?? t(`backup.storedBy.${policy.strategy}` as MessageKey),
                      every: format.duration(policy.everyMinutes * 60),
                      retain: policy.retain,
                    })}
                  </div>
                  {policy.retention ? (
                    <div className="xs muted">{t('backup.policy.retention', { last: policy.retention.keepLast, daily: policy.retention.daily, weekly: policy.retention.weekly, monthly: policy.retention.monthly })}</div>
                  ) : null}
                  {policy.copies.length ? <div className="xs muted">{t('backup.policy.copies', { targets: policy.copies.join(', ') })}</div> : null}
                  {STRATEGY_KEEPS_EVERYTHING.has(policy.strategy) ? <div className="xs muted">{t('backup.policy.noPrune')}</div> : null}
                  <div className="faint xs">
                    {policy.lastRunAt ? t('backup.policy.last', { ago: format.ago(policy.lastRunAt), status: policy.lastStatus ? t(`backup.status.${policy.lastStatus}` as MessageKey) : '—' }) : t('backup.policy.neverRun')}
                  </div>
                  <div className="row wrap">
                    {allowed('backups.run') ? (
                      <>
                        <ActionButton action={() => runPolicyNowAction(policy.id)} icon="play" small>
                          {t('backup.runNow')}
                        </ActionButton>
                        <PolicyCheck policyId={policy.id} />
                      </>
                    ) : null}
                    {allowed('backups.policies') ? (
                      <>
                        <button type="button" className="btn btn-sm" onClick={() => setPolicyEnabledAction(policy.id, !policy.enabled)}>
                          {policy.enabled ? t('flow.disable') : t('flow.enable')}
                        </button>
                        <button type="button" className="btn btn-sm" onClick={() => setAdding({ what: 'policy', resourceId: policy.resourceId, editing: policy })}>
                          <Icon name="edit" size={13} />
                          {t('common.edit')}
                        </button>
                        <ConfirmButton
                          label=""
                          icon="trash"
                          small
                          variant="ghost"
                          title={t('backup.policy.deleteTitle', { name: policy.name })}
                          body={t('backup.policy.deleteBody')}
                          confirmLabel={t('common.delete')}
                          onConfirm={() => deletePolicyAction(policy.id)}
                        />
                      </>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>
        <Panel
          title={t('backups.targets')}
          icon="cloud"
          actions={
            allowed('backups.targets') ? (
              <button type="button" className="btn btn-sm" onClick={() => setAdding({ what: 'target' })}>
                <Icon name="plus" size={14} />
                {t('backup.target.add')}
              </button>
            ) : null
          }
        >
          {targets.length === 0 ? (
            <div className="muted small">{t('backups.noTargets')}</div>
          ) : (
            <div className="stack">
              {targets.map((target) => (
                <div key={target.id} className="action-card is-row">
                  <div className="grow">
                    <b className="row">
                      {target.name}
                      {target.encrypted ? <Chip tone="info">{t('backup.encrypted')}</Chip> : null}
                    </b>
                    <div className="mono xs faint break">{target.summary}</div>
                  </div>
                  {allowed('backups.targets') ? (
                    <ConfirmButton
                      label=""
                      icon="trash"
                      small
                      variant="ghost"
                      title={t('backup.target.deleteTitle', { name: target.name })}
                      body={t('backup.target.deleteBody')}
                      confirmLabel={t('common.delete')}
                      onConfirm={() => deleteTargetAction(target.id)}
                    />
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>

      <Panel
        title={t('backups.runs')}
        icon="activity"
        actions={
          policies.length > 1 ? (
            <SelectBox className="select select-sm" aria-label={t('backups.runs.filter')} value={runFilter ?? ''} onChange={(event) => filterRuns(event.target.value)}>
              <option value="">{t('backups.runs.all')}</option>
              {policies.map((policy) => (
                <option key={policy.id} value={policy.id}>
                  {policy.name}
                </option>
              ))}
            </SelectBox>
          ) : null
        }
      >
        {runs.length === 0 ? (
          <div className="muted small">{t('backups.noRuns')}</div>
        ) : (
          <div className="stack">
            {runs.map((run) => (
              <details key={run.id} className="action-card">
                <summary className="row spread wrap" style={{ cursor: 'pointer', listStyle: 'none' }}>
                  <span className="row">
                    <Chip tone={STATUS_TONE[run.status]}>
                      {run.status === 'RUNNING' ? <Icon name="refresh" size={12} className="spin" /> : null}
                      {t(`backup.status.${run.status}` as MessageKey)}
                    </Chip>
                    <b>{run.policyName}</b>
                    <span className="faint xs">{t(`backup.trigger.${run.trigger}` as MessageKey)}</span>
                  </span>
                  <span className="faint xs">
                    {format.dateTime(run.startedAt)} · {run.finishedAt ? format.duration((run.finishedAt - run.startedAt) / 1000) : '…'} · {format.bytes(run.bytes)}
                  </span>
                </summary>
                <div className="stack" style={{ marginTop: 10 }}>
                  {run.error ? <div className="notice crit small break">{t(run.error as MessageKey)}</div> : null}
                  {run.location ? (
                    <div className="small">
                      {t('backup.location')}: <span className="mono xs break">{run.location}</span>
                    </div>
                  ) : run.status === 'SUCCEEDED' ? (
                    <div className="faint xs">{t('backup.pruned')}</div>
                  ) : null}
                  {run.destinations.length ? (
                    <div className="stack" style={{ gap: 4 }}>
                      {run.destinations.map((destination) => (
                        <div key={`${destination.name}-${destination.location}`} className="row wrap xs">
                          <Chip tone={destination.verified ? 'ok' : 'crit'}>{destination.verified ? t('backup.verified') : t('backup.notVerified')}</Chip>
                          {destination.encrypted ? <Chip tone="info">{t('backup.encrypted')}</Chip> : null}
                          <b>{destination.name}</b>
                          <span className="mono break faint">{destination.location}</span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  {run.status === 'SUCCEEDED' && run.location && run.destinations.length && allowed('backups.verify') ? <VerifyRun runId={run.id} /> : null}
                  {run.destinations.length ? <span className="hint">{t('backup.restoreFile')}</span> : null}
                  {run.items.map((item) => (
                    <div key={item.name} className="stack" style={{ gap: 6 }}>
                      <div className="row spread">
                        <b className="small">{item.name}</b>
                        <span className="num xs">{format.bytes(item.bytes)}</span>
                      </div>
                      {item.restoreCommand ? (
                        <>
                          <span className="hint">{t('backup.restore')}</span>
                          <CommandBlock command={item.restoreCommand} />
                        </>
                      ) : null}
                    </div>
                  ))}
                </div>
              </details>
            ))}
          </div>
        )}
        <LoadMore shown={runs.length} next={paged.next} pending={paged.pending} error={paged.error} onMore={paged.loadMore} />
      </Panel>
      {adding?.what === 'policy' ? (
        <PolicyDialog
          projectId={project.id}
          resources={resources}
          targets={targets}
          resourceId={adding.resourceId}
          initial={adding.editing}
          onClose={closeDialog}
          onSaved={() => {
            setSaved(adding.editing ? 'backup.policy.saved' : 'backup.policy.savedOff');
            setAdding(null);
          }}
        />
      ) : null}
      {adding?.what === 'target' ? <TargetDialog projectId={project.id} credentials={credentials} onClose={closeDialog} /> : null}
    </div>
  );
}
