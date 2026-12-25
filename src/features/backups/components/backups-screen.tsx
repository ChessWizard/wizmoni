'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useState, useTransition } from 'react';
import type { BackupStrategy } from '@/core/backups/types';
import { STRATEGY_KEEPS_EVERYTHING, STRATEGY_STORAGE } from '@/core/backups/types';
import type { ResourceKind } from '@/core/resources/kinds';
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
import {
  backupRunsAction,
  checkDraftAction,
  checkPolicyAction,
  deletePolicyAction,
  deleteTargetAction,
  runPolicyNowAction,
  savePolicyAction,
  saveTargetAction,
  scanHostKeysAction,
  setPolicyEnabledAction,
  verifyRunAction,
} from '../actions';
import { PasswordInput } from '@/shared/ui/password-input';
import { SelectBox } from '@/shared/ui/select-box';

export interface BackupTargetRow {
  id: string;
  kind: 'local' | 'gcs' | 'sftp';
  encrypted: boolean;
  name: string;
  summary: string;
}

export interface BackupPolicyRow {
  id: string;
  name: string;
  resourceName: string;
  strategy: BackupStrategy;
  targetName: string | null;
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

export interface BackupResourceOption {
  id: string;
  name: string;
  kind: ResourceKind;
  memberKind: string | null;
  /** The strategies that fit the resource, from what it is and where it runs. */
  strategies: BackupStrategy[];
  /** A NATS stream backup has a server to go through: the resource's client address, or a member's. */
  hasClient: boolean;
  gce: { project: string; zone: string; disks: string[] } | null;
  database: string;
  clusterName: string | null;
}

const STATUS_TONE = { RUNNING: 'info', SUCCEEDED: 'ok', FAILED: 'crit' } as const;

function TargetDialog({ projectId, credentials, onClose }: { projectId: string; credentials: { id: string; name: string }[]; onClose: () => void }) {
  const t = useTranslator();
  const [kind, setKind] = useState<'local' | 'gcs' | 'sftp'>('local');
  const [name, setName] = useState('');
  const [path, setPath] = useState('backups');
  const [bucket, setBucket] = useState('');
  const [prefix, setPrefix] = useState('wizmoni');
  const [credentialId, setCredentialId] = useState<string>(credentials[0]?.id ?? '');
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
                : kind === 'gcs'
                  ? await saveTargetAction(projectId, { kind, name, config: { bucket, prefix, encrypt }, credentialId: credentialId || null, secret })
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
          {kind === 'gcs' ? (
            <>
              <div className="field">
                <label htmlFor="bt-bucket">{t('backup.field.bucket')}</label>
                <input id="bt-bucket" className="input mono" value={bucket} onChange={(event) => setBucket(event.target.value)} required />
              </div>
              <div className="field">
                <label htmlFor="bt-prefix">{t('backup.field.prefix')}</label>
                <input id="bt-prefix" className="input mono" value={prefix} onChange={(event) => setPrefix(event.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="bt-cred">{t('resources.field.credential')}</label>
                <SelectBox id="bt-cred" className="select" value={credentialId} onChange={(event) => setCredentialId(event.target.value)}>
                  <option value="">{t('resources.field.noCredential')}</option>
                  {credentials.map((credential) => (
                    <option key={credential.id} value={credential.id}>
                      {credential.name}
                    </option>
                  ))}
                </SelectBox>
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

function list(value: string): string[] {
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

/** Why a resource has nothing to back up, in words that say what to do instead. */
function noStrategyKey(resource: BackupResourceOption): MessageKey {
  if (resource.kind === 'endpoint') return 'backup.noStrategy.endpoint';
  if (resource.kind === 'machine') return 'backup.noStrategy.machine';
  if (resource.kind === 'cluster') return 'backup.noStrategy.cluster';
  return 'backup.noStrategy.host';
}

/** A dry run: what would be backed up, with the sizes the source reports, and what to know first. */
function PlanView({ plan }: { plan: BackupPlan }) {
  const t = useTranslator();
  const format = useFormat();
  const sized = plan.items.filter((item) => item.bytes !== null);
  const total = sized.reduce((sum, item) => sum + (item.bytes ?? 0), 0);
  return (
    <div className="plan-view stack" style={{ gap: 8 }}>
      <div className="row spread wrap">
        <b className="small">{t('backup.plan.title')}</b>
        <span className="xs muted">{t('backup.plan.summary', { count: plan.items.length, size: sized.length ? format.bytes(total) : '—' })}</span>
      </div>
      {plan.items.length ? (
        <div className="table-wrap">
          <table className="table compact">
            <thead>
              <tr>
                <th>{t('backup.plan.item')}</th>
                <th className="num">{t('backup.plan.rows')}</th>
                <th className="num">{t('backup.plan.size')}</th>
              </tr>
            </thead>
            <tbody>
              {plan.items.map((item) => (
                <tr key={item.name}>
                  <td className="mono xs break">{item.name}</td>
                  <td className="num">{item.rows === null ? '—' : format.number(item.rows)}</td>
                  <td className="num">{item.bytes === null ? '—' : format.bytes(item.bytes)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {plan.notes.map((note) => (
        <div key={note.key} className={note.tone === 'warn' ? 'notice small warn' : 'notice small'}>
          {t(note.key as MessageKey, { ...(note.params ?? {}), size: note.size === undefined ? '' : format.bytes(note.size) })}
        </div>
      ))}
    </div>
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

function PolicyDialog({ projectId, resources, targets, onClose, onSaved }: { projectId: string; resources: BackupResourceOption[]; targets: BackupTargetRow[]; onClose: () => void; onSaved: () => void }) {
  const t = useTranslator();
  const [name, setName] = useState('');
  const [chosenResource, setResourceId] = useState(resources.find((item) => item.strategies.length)?.id ?? resources[0]?.id ?? '');
  const resourceId = resources.some((item) => item.id === chosenResource) ? chosenResource : (resources[0]?.id ?? '');
  const resource = resources.find((item) => item.id === resourceId);
  const [chosenStrategy, setStrategy] = useState<BackupStrategy | null>(null);
  const strategy = resource && chosenStrategy && resource.strategies.includes(chosenStrategy) ? chosenStrategy : (resource?.strategies[0] ?? null);
  const storage = strategy ? STRATEGY_STORAGE[strategy] : null;
  const usable = storage === 'bucket' ? targets.filter((target) => target.kind === 'gcs' && !target.encrypted) : targets;
  const [chosenTarget, setTargetId] = useState('');
  const targetId = usable.some((item) => item.id === chosenTarget) ? chosenTarget : (usable[0]?.id ?? '');
  const [everyMinutes, setEveryMinutes] = useState(1440);
  const [retain, setRetain] = useState(7);
  const [daily, setDaily] = useState(7);
  const [weekly, setWeekly] = useState(4);
  const [monthly, setMonthly] = useState(6);
  const [copies, setCopies] = useState<string[]>([]);
  const [streams, setStreams] = useState('');
  const [consumers, setConsumers] = useState(true);
  const [disk, setDisk] = useState<{ project: string; zone: string; disks: string; storageLocation: string } | null>(null);
  const gce = disk ?? { project: resource?.gce?.project ?? '', zone: resource?.gce?.zone ?? '', disks: resource?.gce?.disks.join(', ') ?? '', storageLocation: '' };
  const [database, setDatabase] = useState<string | null>(null);
  const chDatabase = database ?? resource?.database ?? '';
  const [tables, setTables] = useState('');
  const [chDisk, setChDisk] = useState('backups');
  const [chPath, setChPath] = useState('wizmoni');
  const [pgDatabases, setPgDatabases] = useState('');
  const [pgAll, setPgAll] = useState(false);
  const [pgGlobals, setPgGlobals] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<BackupPlan | null>(null);
  const [pending, start] = useTransition();

  const payload = () => {
    const retention = { keepLast: retain, daily, weekly, monthly };
    const copyTargetIds = copies.filter((id) => id !== targetId);
    const options: Record<string, unknown> = (() => {
      switch (strategy) {
        case 'nats-stream-backup':
          return { streams: list(streams), consumers, copyTargetIds, retention };
        case 'gce-disk-snapshot':
          return { project: gce.project, zone: gce.zone, disks: list(gce.disks), storageLocation: gce.storageLocation, retention };
        case 'clickhouse-export':
          return { database: chDatabase, tables: list(tables), copyTargetIds, retention };
        case 'clickhouse-native':
          return { database: chDatabase, tables: list(tables), disk: chDisk, path: chPath };
        case 'postgres-dump':
          return { databases: pgAll ? [] : list(pgDatabases || resource?.database || ''), allDatabases: pgAll, globals: pgGlobals, copyTargetIds, retention };
        case 'memorystore-export':
          return { retention };
        default:
          return { copyTargetIds, retention };
      }
    })();
    return {
      name: name || resource?.name || 'backup',
      resourceId,
      strategy: strategy ?? 'nats-stream-backup',
      targetId: storage === 'provider' ? null : targetId || null,
      everyMinutes,
      retain,
      options,
      enabled: false,
    };
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={t('backup.policy.add')}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn"
            disabled={pending || !strategy}
            onClick={() =>
              start(async () => {
                setError(null);
                setPlan(null);
                const result = await checkDraftAction(projectId, payload());
                if ('plan' in result) setPlan(result.plan);
                else setError(result.error);
              })
            }
          >
            {pending ? <Icon name="refresh" size={14} className="spin" /> : <Icon name="search" size={14} />}
            {t('backup.check')}
          </button>
          <button type="submit" form="backup-policy" className="btn btn-primary" disabled={pending || !strategy}>
            {t('common.save')}
          </button>
        </>
      }
    >
      <form
        id="backup-policy"
        className="form"
        onChange={() => setPlan(null)}
        onSubmit={(event) => {
          event.preventDefault();
          start(async () => {
            setError(null);
            const result = await savePolicyAction(projectId, null, payload());
            if (result?.error) setError(result.error);
            else onSaved();
          });
        }}
      >
        <div className="form-grid">
          <div className="field">
            <label htmlFor="bp-name">{t('backup.field.name')}</label>
            <input id="bp-name" className="input" value={name} onChange={(event) => setName(event.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="bp-resource">{t('backup.field.resource')}</label>
            <SelectBox
              id="bp-resource"
              className="select"
              value={resourceId}
              onChange={(event) => {
                setResourceId(event.target.value);
                setDisk(null);
                setDatabase(null);
                setPgDatabases('');
                setPgAll(false);
                setCopies([]);
              }}
            >
              {[...new Set(resources.map((item) => item.kind))].map((kind) => (
                <optgroup key={kind} label={t(`kind.${kind}` as MessageKey)}>
                  {resources
                    .filter((item) => item.kind === kind)
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                        {item.clusterName ? ` · ${item.clusterName}` : ''}
                        {item.strategies.length ? '' : ` · ${t('backup.field.resourceNothing')}`}
                      </option>
                    ))}
                </optgroup>
              ))}
            </SelectBox>
            <span className="hint">{t('backup.field.resourceHint')}</span>
          </div>
        </div>
        {resource && !strategy ? <Notice tone="warn">{t(noStrategyKey(resource))}</Notice> : null}
        {resource && strategy ? (
          <>
            <Segmented
              value={strategy}
              onChange={(value) => {
                setStrategy(value);
                setPlan(null);
              }}
              options={resource.strategies.map((item) => ({ value: item, label: t(`backup.strategy.${item}` as MessageKey) }))}
            />
            <span className="hint">{t(`backup.strategyHint.${strategy}` as MessageKey)}</span>
            <div className="form-grid">
              {storage !== 'provider' ? (
                <div className="field">
                  <label htmlFor="bp-target">{t('backup.field.target')}</label>
                  <SelectBox id="bp-target" className="select" value={targetId} onChange={(event) => setTargetId(event.target.value)}>
                    {usable.map((target) => (
                      <option key={target.id} value={target.id}>
                        {target.name} · {target.summary}
                      </option>
                    ))}
                  </SelectBox>
                  {!usable.length ? <span className="hint">{t(storage === 'bucket' ? 'backup.needGcsTarget' : 'backup.needTarget')}</span> : null}
                </div>
              ) : null}
              {strategy === 'nats-stream-backup' ? (
                <>
                  <div className="field">
                    <label htmlFor="bp-streams">{t('backup.field.streams')}</label>
                    <input id="bp-streams" className="input mono" value={streams} onChange={(event) => setStreams(event.target.value)} placeholder={t('backup.field.streamsAll')} />
                  </div>
                  <label className="check">
                    <input type="checkbox" checked={consumers} onChange={(event) => setConsumers(event.target.checked)} />
                    {t('backup.field.consumers')}
                  </label>
                  {!resource.hasClient ? <Notice tone="warn">{t('backup.needClient')}</Notice> : null}
                </>
              ) : null}
              {strategy === 'gce-disk-snapshot' ? (
                <>
                  <div className="field">
                    <label htmlFor="bp-project">{t('gcp.field.project')}</label>
                    <input id="bp-project" className="input mono" value={gce.project} onChange={(event) => setDisk({ ...gce, project: event.target.value })} required />
                  </div>
                  <div className="field">
                    <label htmlFor="bp-zone">{t('gcp.field.zone')}</label>
                    <input id="bp-zone" className="input mono" value={gce.zone} onChange={(event) => setDisk({ ...gce, zone: event.target.value })} required />
                  </div>
                  <div className="field">
                    <label htmlFor="bp-disks">{t('gcp.field.disks')}</label>
                    <input id="bp-disks" className="input mono" value={gce.disks} onChange={(event) => setDisk({ ...gce, disks: event.target.value })} required />
                  </div>
                  <div className="field">
                    <label htmlFor="bp-loc">{t('backup.field.storageLocation')}</label>
                    <input id="bp-loc" className="input mono" value={gce.storageLocation} onChange={(event) => setDisk({ ...gce, storageLocation: event.target.value })} />
                  </div>
                </>
              ) : null}
              {strategy === 'clickhouse-export' || strategy === 'clickhouse-native' ? (
                <>
                  <div className="field">
                    <label htmlFor="bp-db">{t('backup.field.database')}</label>
                    <input id="bp-db" className="input mono" value={chDatabase} onChange={(event) => setDatabase(event.target.value)} required />
                  </div>
                  <div className="field">
                    <label htmlFor="bp-tables">{t('backup.field.tables')}</label>
                    <input id="bp-tables" className="input mono" value={tables} onChange={(event) => setTables(event.target.value)} placeholder={t('backup.field.tablesAll')} />
                  </div>
                </>
              ) : null}
              {strategy === 'postgres-dump' ? (
                <>
                  <div className="field">
                    <label htmlFor="bp-pgdb">{t('backup.field.pgDatabases')}</label>
                    <input id="bp-pgdb" className="input mono" value={pgAll ? '' : pgDatabases} disabled={pgAll} onChange={(event) => setPgDatabases(event.target.value)} placeholder={resource.database || 'postgres'} />
                    <span className="hint">{t('backup.field.pgDatabasesHint')}</span>
                  </div>
                  <label className="check">
                    <input type="checkbox" checked={pgAll} onChange={(event) => setPgAll(event.target.checked)} />
                    {t('backup.field.pgAll')}
                  </label>
                  <label className="check">
                    <input type="checkbox" checked={pgGlobals} onChange={(event) => setPgGlobals(event.target.checked)} />
                    {t('backup.field.pgGlobals')}
                  </label>
                </>
              ) : null}
              {strategy === 'clickhouse-native' ? (
                <>
                  <div className="field">
                    <label htmlFor="bp-chdisk">{t('backup.field.chDisk')}</label>
                    <input id="bp-chdisk" className="input mono" value={chDisk} onChange={(event) => setChDisk(event.target.value)} required />
                    <span className="hint">{t('backup.field.chDiskHint')}</span>
                  </div>
                  <div className="field">
                    <label htmlFor="bp-chpath">{t('backup.field.chPath')}</label>
                    <input id="bp-chpath" className="input mono" value={chPath} onChange={(event) => setChPath(event.target.value)} />
                  </div>
                </>
              ) : null}
              {storage === 'targets' && targets.length > 1 ? (
                <div className="field full">
                  <span className="label">{t('backup.field.copies')}</span>
                  <div className="row wrap">
                    {targets
                      .filter((target) => target.id !== targetId)
                      .map((target) => (
                        <label key={target.id} className="check">
                          <input
                            type="checkbox"
                            checked={copies.includes(target.id)}
                            onChange={(event) => setCopies((current) => (event.target.checked ? [...current, target.id] : current.filter((id) => id !== target.id)))}
                          />
                          {target.name}
                        </label>
                      ))}
                  </div>
                  <span className="hint">{t('backup.field.copiesHint')}</span>
                </div>
              ) : null}
              <div className="field">
                <label htmlFor="bp-every">{t('backup.field.every')}</label>
                <input id="bp-every" className="input" type="number" min={5} value={everyMinutes} onChange={(event) => setEveryMinutes(Number(event.target.value))} />
              </div>
              {STRATEGY_KEEPS_EVERYTHING.has(strategy) ? (
                <div className="field full">
                  <Notice tone="warn">{t('backup.policy.noPrune')}</Notice>
                </div>
              ) : (
                <div className="field full">
                  <span className="label">{t('backup.field.retention')}</span>
                  <div className="grid cols-4" style={{ gap: 8 }}>
                    <label className="field">
                      <span className="hint">{t('backup.field.keepLast')}</span>
                      <input className="input" type="number" min={1} value={retain} onChange={(event) => setRetain(Number(event.target.value))} />
                    </label>
                    <label className="field">
                      <span className="hint">{t('backup.field.daily')}</span>
                      <input className="input" type="number" min={0} value={daily} onChange={(event) => setDaily(Number(event.target.value))} />
                    </label>
                    <label className="field">
                      <span className="hint">{t('backup.field.weekly')}</span>
                      <input className="input" type="number" min={0} value={weekly} onChange={(event) => setWeekly(Number(event.target.value))} />
                    </label>
                    <label className="field">
                      <span className="hint">{t('backup.field.monthly')}</span>
                      <input className="input" type="number" min={0} value={monthly} onChange={(event) => setMonthly(Number(event.target.value))} />
                    </label>
                  </div>
                  <span className="hint">{t('backup.field.retentionHint')}</span>
                </div>
              )}
            </div>
          </>
        ) : null}
        {error ? <div className="error-text break">{t(error as MessageKey)}</div> : null}
        {plan ? <PlanView plan={plan} /> : null}
        <span className="hint">{t('backup.policy.startsOff')}</span>
      </form>
    </Modal>
  );
}

export function BackupsScreen({
  project,
  targets,
  policies,
  runs: firstRuns,
  runFilter,
  resources,
  credentials,
  canOperate,
  canConfigure,
}: {
  project: { id: string; slug: string };
  targets: BackupTargetRow[];
  policies: BackupPolicyRow[];
  runs: PageOf<BackupRunRow>;
  runFilter: string | null;
  resources: BackupResourceOption[];
  credentials: { id: string; name: string }[];
  canOperate: boolean;
  canConfigure: boolean;
}) {
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const paged = usePaged(firstRuns, (cursor) => backupRunsAction(project.id, { policyId: runFilter, cursor }));
  const runs = paged.items;
  const running = firstRuns.items.some((run) => run.status === 'RUNNING');
  const [adding, setAdding] = useState<'policy' | 'target' | null>(null);
  const [saved, setSaved] = useState(false);
  const closeDialog = useCallback(() => setAdding(null), []);
  const filterRuns = (policyId: string) => router.push(`/p/${project.slug}/backups${policyId ? `?policy=${encodeURIComponent(policyId)}` : ''}`, { scroll: false });
  return (
    <div className="page">
      <AutoRefresh when={running} />
      <PageHead eyebrow={t('nav.section.operate')} title={t('backups.title')} lede={t('backups.lede')} />
      {saved ? <Notice tone="ok">{t('backup.policy.savedOff')}</Notice> : null}
      <div className="split">
        <Panel
          title={t('backups.policies')}
          icon="backups"
          actions={
            canConfigure ? (
              <button type="button" className="btn btn-sm" disabled={!resources.length} title={resources.length ? undefined : t('backup.needResource')} onClick={() => setAdding('policy')}>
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
                    {canOperate ? (
                      <>
                        <ActionButton action={() => runPolicyNowAction(policy.id)} icon="play" small>
                          {t('backup.runNow')}
                        </ActionButton>
                        <PolicyCheck policyId={policy.id} />
                      </>
                    ) : null}
                    {canConfigure ? (
                      <>
                        <button type="button" className="btn btn-sm" onClick={() => setPolicyEnabledAction(policy.id, !policy.enabled)}>
                          {policy.enabled ? t('flow.disable') : t('flow.enable')}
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
            canConfigure ? (
              <button type="button" className="btn btn-sm" onClick={() => setAdding('target')}>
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
                  {canConfigure ? (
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
                  {run.error ? <div className="notice crit small">{run.error}</div> : null}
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
                  {run.status === 'SUCCEEDED' && run.location && run.destinations.length && canOperate ? <VerifyRun runId={run.id} /> : null}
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
      {adding === 'policy' ? (
        <PolicyDialog
          projectId={project.id}
          resources={resources}
          targets={targets}
          onClose={closeDialog}
          onSaved={() => {
            setSaved(true);
            setAdding(null);
          }}
        />
      ) : null}
      {adding === 'target' ? <TargetDialog projectId={project.id} credentials={credentials} onClose={closeDialog} /> : null}
    </div>
  );
}
