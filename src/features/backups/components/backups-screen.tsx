'use client';

import { useState, useTransition } from 'react';
import type { BackupStrategy } from '@/core/backups/types';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { AutoRefresh } from '@/shared/ui/auto-refresh';
import { Icon } from '@/shared/ui/icons';
import { ActionButton, CommandBlock, ConfirmButton, Segmented } from '@/shared/ui/interactive';
import { Chip, Empty, Notice, PageHead, Panel } from '@/shared/ui/primitives';
import { deletePolicyAction, deleteTargetAction, runPolicyNowAction, savePolicyAction, saveTargetAction, scanHostKeysAction, setPolicyEnabledAction, verifyRunAction } from '../actions';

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

export interface BackupRunRow {
  id: string;
  policyName: string;
  trigger: string;
  status: 'RUNNING' | 'SUCCEEDED' | 'FAILED';
  startedAt: number;
  finishedAt: number | null;
  bytes: number | null;
  location: string | null;
  error: string | null;
  items: { name: string; bytes: number; location: string; command?: string; restoreCommand?: string }[];
  destinations: { name: string; kind: string; location: string; verified: boolean; encrypted: boolean }[];
}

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
  hasClient: boolean;
  gce: { project: string; zone: string; disks: string[] };
}

const STATUS_TONE = { RUNNING: 'info', SUCCEEDED: 'ok', FAILED: 'crit' } as const;

function TargetForm({ projectId, credentials }: { projectId: string; credentials: { id: string; name: string }[] }) {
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
    <form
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
          else {
            setName('');
            setPrivateKey('');
            setPassphrase('');
          }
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
              <select id="bt-cred" className="select" value={credentialId} onChange={(event) => setCredentialId(event.target.value)}>
                <option value="">{t('resources.field.noCredential')}</option>
                {credentials.map((credential) => (
                  <option key={credential.id} value={credential.id}>
                    {credential.name}
                  </option>
                ))}
              </select>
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
            <input id="bt-pass" className="input" type="password" value={passphrase} onChange={(event) => setPassphrase(event.target.value)} minLength={16} required autoComplete="new-password" />
            <span className="hint">{t('backup.field.passphraseHint')}</span>
          </div>
        ) : null}
      </div>
      {error ? <div className="error-text">{t(error as MessageKey)}</div> : null}
      <div className="row">
        <button type="submit" className="btn btn-primary" disabled={pending}>
          <Icon name="plus" size={16} />
          {t('backup.target.add')}
        </button>
      </div>
    </form>
  );
}

function PolicyForm({ projectId, resources, targets }: { projectId: string; resources: BackupResourceOption[]; targets: BackupTargetRow[] }) {
  const t = useTranslator();
  const [name, setName] = useState('');
  const [chosenResource, setResourceId] = useState(resources[0]?.id ?? '');
  const [strategy, setStrategy] = useState<BackupStrategy>('nats-stream-backup');
  const [chosenTarget, setTargetId] = useState<string>(targets[0]?.id ?? '');
  const resourceId = resources.some((item) => item.id === chosenResource) ? chosenResource : resources[0]?.id ?? '';
  const targetId = targets.some((item) => item.id === chosenTarget) ? chosenTarget : targets[0]?.id ?? '';
  const [everyMinutes, setEveryMinutes] = useState(1440);
  const [retain, setRetain] = useState(7);
  const [daily, setDaily] = useState(7);
  const [weekly, setWeekly] = useState(4);
  const [monthly, setMonthly] = useState(6);
  const [copies, setCopies] = useState<string[]>([]);
  const [streams, setStreams] = useState('');
  const [consumers, setConsumers] = useState(true);
  const resource = resources.find((item) => item.id === resourceId);
  const [disk, setDisk] = useState({ project: resource?.gce.project ?? '', zone: resource?.gce.zone ?? '', disks: resource?.gce.disks.join(', ') ?? '', storageLocation: '' });
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (!resources.length) return <Notice>{t('backup.needNats')}</Notice>;

  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault();
        start(async () => {
          setError(null);
          const options =
            strategy === 'nats-stream-backup'
              ? {
                  streams: streams.split(',').map((item) => item.trim()).filter(Boolean),
                  consumers,
                  copyTargetIds: copies.filter((id) => id !== targetId),
                  retention: { keepLast: retain, daily, weekly, monthly },
                }
              : {
                  project: disk.project,
                  zone: disk.zone,
                  disks: disk.disks.split(',').map((item) => item.trim()).filter(Boolean),
                  storageLocation: disk.storageLocation,
                  retention: { keepLast: retain, daily, weekly, monthly },
                };
          const result = await savePolicyAction(projectId, null, {
            name,
            resourceId,
            strategy,
            targetId: strategy === 'nats-stream-backup' ? targetId || null : null,
            everyMinutes,
            retain,
            options,
            enabled: true,
          });
          if (result?.error) setError(result.error);
          else setName('');
        });
      }}
    >
      <Segmented
        value={strategy}
        onChange={setStrategy}
        options={[
          { value: 'nats-stream-backup', label: t('backup.strategy.nats-stream-backup') },
          { value: 'gce-disk-snapshot', label: t('backup.strategy.gce-disk-snapshot') },
        ]}
      />
      <span className="hint">{t(`backup.strategyHint.${strategy}` as MessageKey)}</span>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="bp-name">{t('backup.field.name')}</label>
          <input id="bp-name" className="input" value={name} onChange={(event) => setName(event.target.value)} required />
        </div>
        <div className="field">
          <label htmlFor="bp-resource">{t('backup.field.resource')}</label>
          <select
            id="bp-resource"
            className="select"
            value={resourceId}
            onChange={(event) => {
              setResourceId(event.target.value);
              const next = resources.find((item) => item.id === event.target.value);
              if (next) setDisk({ project: next.gce.project, zone: next.gce.zone, disks: next.gce.disks.join(', '), storageLocation: '' });
            }}
          >
            {resources.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </div>
        {strategy === 'nats-stream-backup' ? (
          <>
            <div className="field">
              <label htmlFor="bp-target">{t('backup.field.target')}</label>
              <select id="bp-target" className="select" value={targetId} onChange={(event) => setTargetId(event.target.value)}>
                {targets.map((target) => (
                  <option key={target.id} value={target.id}>
                    {target.name} · {target.summary}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="bp-streams">{t('backup.field.streams')}</label>
              <input id="bp-streams" className="input mono" value={streams} onChange={(event) => setStreams(event.target.value)} placeholder={t('backup.field.streamsAll')} />
            </div>
            <label className="check">
              <input type="checkbox" checked={consumers} onChange={(event) => setConsumers(event.target.checked)} />
              {t('backup.field.consumers')}
            </label>
            {targets.length > 1 ? (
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
            {resource && !resource.hasClient ? <Notice tone="warn">{t('backup.needClient')}</Notice> : null}
          </>
        ) : (
          <>
            <div className="field">
              <label htmlFor="bp-project">{t('gcp.field.project')}</label>
              <input id="bp-project" className="input mono" value={disk.project} onChange={(event) => setDisk({ ...disk, project: event.target.value })} required />
            </div>
            <div className="field">
              <label htmlFor="bp-zone">{t('gcp.field.zone')}</label>
              <input id="bp-zone" className="input mono" value={disk.zone} onChange={(event) => setDisk({ ...disk, zone: event.target.value })} required />
            </div>
            <div className="field">
              <label htmlFor="bp-disks">{t('gcp.field.disks')}</label>
              <input id="bp-disks" className="input mono" value={disk.disks} onChange={(event) => setDisk({ ...disk, disks: event.target.value })} required />
            </div>
            <div className="field">
              <label htmlFor="bp-loc">{t('backup.field.storageLocation')}</label>
              <input id="bp-loc" className="input mono" value={disk.storageLocation} onChange={(event) => setDisk({ ...disk, storageLocation: event.target.value })} />
            </div>
          </>
        )}
        <div className="field">
          <label htmlFor="bp-every">{t('backup.field.every')}</label>
          <input id="bp-every" className="input" type="number" min={5} value={everyMinutes} onChange={(event) => setEveryMinutes(Number(event.target.value))} />
        </div>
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
      </div>
      {error ? <div className="error-text">{t(error as MessageKey)}</div> : null}
      <div className="row">
        <button type="submit" className="btn btn-primary" disabled={pending}>
          <Icon name="plus" size={16} />
          {t('backup.policy.add')}
        </button>
      </div>
    </form>
  );
}

export function BackupsScreen({
  project,
  targets,
  policies,
  runs,
  resources,
  credentials,
  canOperate,
  canConfigure,
}: {
  project: { id: string; slug: string };
  targets: BackupTargetRow[];
  policies: BackupPolicyRow[];
  runs: BackupRunRow[];
  resources: BackupResourceOption[];
  credentials: { id: string; name: string }[];
  canOperate: boolean;
  canConfigure: boolean;
}) {
  const t = useTranslator();
  const format = useFormat();
  const running = runs.some((run) => run.status === 'RUNNING');
  return (
    <div className="page">
      <AutoRefresh when={running} />
      <PageHead eyebrow={t('nav.backups')} title={t('backups.title')} lede={t('backups.lede')} />
      <div className="split">
        <Panel title={t('backups.policies')} icon="backups">
          {policies.length === 0 ? (
            <Empty title={t('backups.noPolicies.title')} body={t('backups.noPolicies.body')} />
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
                      target: policy.targetName ?? t('backup.target.gceSnapshots'),
                      every: format.duration(policy.everyMinutes * 60),
                      retain: policy.retain,
                    })}
                  </div>
                  {policy.retention ? (
                    <div className="xs muted">{t('backup.policy.retention', { last: policy.retention.keepLast, daily: policy.retention.daily, weekly: policy.retention.weekly, monthly: policy.retention.monthly })}</div>
                  ) : null}
                  {policy.copies.length ? <div className="xs muted">{t('backup.policy.copies', { targets: policy.copies.join(', ') })}</div> : null}
                  <div className="faint xs">
                    {policy.lastRunAt ? t('backup.policy.last', { ago: format.ago(policy.lastRunAt), status: policy.lastStatus ? t(`backup.status.${policy.lastStatus}` as MessageKey) : '—' }) : t('backup.policy.neverRun')}
                  </div>
                  <div className="row wrap">
                    {canOperate ? (
                      <ActionButton action={() => runPolicyNowAction(policy.id)} icon="play" small>
                        {t('backup.runNow')}
                      </ActionButton>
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
        <Panel title={t('backups.targets')} icon="cloud">
          {targets.length === 0 ? (
            <div className="muted small">{t('backups.noTargets')}</div>
          ) : (
            <div className="stack">
              {targets.map((target) => (
                <div key={target.id} className="row spread action-card">
                  <div>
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

      {canConfigure ? (
        <div className="grid cols-2">
          <Panel title={t('backup.policy.add')} icon="plus">
            <PolicyForm projectId={project.id} resources={resources} targets={targets} />
          </Panel>
          <Panel title={t('backup.target.add')} icon="plus">
            <TargetForm projectId={project.id} credentials={credentials} />
          </Panel>
        </div>
      ) : null}

      <Panel title={t('backups.runs')} icon="activity">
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
      </Panel>
    </div>
  );
}
