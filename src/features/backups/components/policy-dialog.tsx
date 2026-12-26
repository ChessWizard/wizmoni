'use client';

import type { ReactNode } from 'react';
import { useId, useState, useTransition } from 'react';
import type { BackupStrategy, RetentionRule } from '@/core/backups/types';
import { RETENTION_RULE_DEFAULT, STRATEGY_KEEPS_EVERYTHING, STRATEGY_STORAGE } from '@/core/backups/types';
import type { ResourceKind } from '@/core/resources/kinds';
import type { BackupPlan } from '@/services/backups/runner';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { Modal, Segmented } from '@/shared/ui/interactive';
import { Notice } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { checkDraftAction, savePolicyAction } from '../actions';

export interface BackupTargetRow {
  id: string;
  kind: 'local' | 'gcs' | 'sftp';
  encrypted: boolean;
  name: string;
  summary: string;
}

export interface BackupPart {
  id: string;
  name: string;
  kind: ResourceKind;
  strategies: BackupStrategy[];
}

export interface BackupResourceOption {
  id: string;
  name: string;
  kind: ResourceKind;
  memberKind: string | null;
  strategies: BackupStrategy[];
  hasClient: boolean;
  gce: { project: string; zone: string; disks: string[] } | null;
  database: string;
  groupName: string | null;
  product: string | null;
  parts: BackupPart[];
}

export interface PolicyDraft {
  id: string;
  name: string;
  resourceId: string;
  strategy: BackupStrategy;
  targetId: string | null;
  everyMinutes: number;
  retain: number;
  enabled: boolean;
  options: Record<string, unknown>;
}

const PRESETS = [60, 360, 720, 1440, 10_080];

function list(value: string): string[] {
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function joined(value: unknown): string {
  return Array.isArray(value) ? value.join(', ') : '';
}

export function noStrategyKey(resource: Pick<BackupResourceOption, 'kind'>): MessageKey {
  if (resource.kind === 'endpoint') return 'backup.noStrategy.endpoint';
  if (resource.kind === 'machine') return 'backup.noStrategy.machine';
  if (resource.kind === 'cluster') return 'backup.noStrategy.cluster';
  if (resource.kind === 'proxy') return 'backup.noStrategy.proxy';
  return 'backup.noStrategy.host';
}

export function PlanView({ plan }: { plan: BackupPlan }) {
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
        <div key={`${note.about ?? ''}:${note.key}`} className={note.tone === 'warn' ? 'notice small warn' : 'notice small'}>
          {note.about ? <b>{note.about}: </b> : null}
          {t(note.key as MessageKey, { ...(note.params ?? {}), size: note.size === undefined ? '' : format.bytes(note.size) })}
        </div>
      ))}
    </div>
  );
}

function Field({ label, hint, full, children }: { label: string; hint?: string; full?: boolean; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className={full ? 'field full' : 'field'}>
      <label htmlFor={id}>{label}</label>
      {children(id)}
      {hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}

function Check({ checked, onChange, disabled, children }: { checked: boolean; onChange: (next: boolean) => void; disabled?: boolean; children: ReactNode }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      {children}
    </label>
  );
}

type Options = Record<string, unknown>;

function startOptions(strategy: BackupStrategy, resource: BackupResourceOption, saved: Options): Options {
  switch (strategy) {
    case 'nats-stream-backup':
      return { streams: joined(saved.streams), consumers: saved.consumers !== false };
    case 'gce-disk-snapshot':
      return { project: saved.project ?? resource.gce?.project ?? '', zone: saved.zone ?? resource.gce?.zone ?? '', disks: joined(saved.disks ?? resource.gce?.disks), storageLocation: saved.storageLocation ?? '' };
    case 'clickhouse-export':
      return { database: saved.database || resource.database, tables: joined(saved.tables) };
    case 'clickhouse-native':
      return { database: saved.database || resource.database, tables: joined(saved.tables), disk: saved.disk ?? 'backups', path: saved.path ?? 'wizmoni' };
    case 'postgres-dump':
      return { databases: joined(saved.databases), allDatabases: saved.allDatabases === true, globals: saved.globals === true };
    case 'zitadel-export':
      return { organizations: joined(saved.organizations), passwords: saved.passwords === true, otp: saved.otp === true, settings: saved.settings !== false };
    case 'stack-set':
      return { members: Array.isArray(saved.members) ? saved.members : [], definitions: saved.definitions !== false };
    default:
      return {};
  }
}

function sentOptions(strategy: BackupStrategy, resource: BackupResourceOption, options: Options): Options {
  const text = (key: string) => String(options[key] ?? '');
  switch (strategy) {
    case 'nats-stream-backup':
      return { streams: list(text('streams')), consumers: options.consumers };
    case 'gce-disk-snapshot':
      return { project: options.project, zone: options.zone, disks: list(text('disks')), storageLocation: options.storageLocation };
    case 'clickhouse-export':
      return { database: options.database, tables: list(text('tables')) };
    case 'clickhouse-native':
      return { database: options.database, tables: list(text('tables')), disk: options.disk, path: options.path };
    case 'postgres-dump':
      return { databases: options.allDatabases ? [] : list(text('databases') || resource.database), allDatabases: options.allDatabases, globals: options.globals };
    case 'zitadel-export':
      return { organizations: list(text('organizations')), passwords: options.passwords, otp: options.otp, settings: options.settings };
    case 'stack-set':
      return { members: options.members, definitions: options.definitions };
    default:
      return {};
  }
}

function StrategyFields({ strategy, resource, options, encrypted, onChange }: { strategy: BackupStrategy; resource: BackupResourceOption; options: Options; encrypted: boolean; onChange: (patch: Options) => void }) {
  const t = useTranslator();
  const text = (key: string) => String(options[key] ?? '');
  const input = (key: string, label: MessageKey, more: { hint?: MessageKey; placeholder?: string; required?: boolean; disabled?: boolean } = {}) => (
    <Field label={t(label)} hint={more.hint ? t(more.hint) : undefined}>
      {(id) => <input id={id} className="input mono" value={text(key)} onChange={(event) => onChange({ [key]: event.target.value })} placeholder={more.placeholder} required={more.required} disabled={more.disabled} />}
    </Field>
  );
  switch (strategy) {
    case 'nats-stream-backup':
      return (
        <>
          {input('streams', 'backup.field.streams', { placeholder: t('backup.field.streamsAll') })}
          <Check checked={options.consumers === true} onChange={(consumers) => onChange({ consumers })}>
            {t('backup.field.consumers')}
          </Check>
          {!resource.hasClient ? <Notice tone="warn">{t('backup.needClient')}</Notice> : null}
        </>
      );
    case 'gce-disk-snapshot':
      return (
        <>
          {input('project', 'gcp.field.project', { required: true })}
          {input('zone', 'gcp.field.zone', { required: true })}
          {input('disks', 'gcp.field.disks', { required: true })}
          {input('storageLocation', 'backup.field.storageLocation')}
        </>
      );
    case 'clickhouse-export':
    case 'clickhouse-native':
      return (
        <>
          {input('database', 'backup.field.database', { required: true })}
          {input('tables', 'backup.field.tables', { placeholder: t('backup.field.tablesAll') })}
          {strategy === 'clickhouse-native' ? (
            <>
              {input('disk', 'backup.field.chDisk', { hint: 'backup.field.chDiskHint', required: true })}
              {input('path', 'backup.field.chPath')}
            </>
          ) : null}
        </>
      );
    case 'postgres-dump':
      return (
        <>
          {input('databases', 'backup.field.pgDatabases', { hint: 'backup.field.pgDatabasesHint', placeholder: resource.database || 'postgres', disabled: options.allDatabases === true })}
          <div className="stack" style={{ gap: 6 }}>
            <Check checked={options.allDatabases === true} onChange={(allDatabases) => onChange({ allDatabases })}>
              {t('backup.field.pgAll')}
            </Check>
            <Check checked={options.globals === true} onChange={(globals) => onChange({ globals })}>
              {t('backup.field.pgGlobals')}
            </Check>
          </div>
          {resource.product === 'zitadel' ? (
            <div className="field full">
              <Notice tone="warn">{t('backup.plan.zitadelMasterkey')}</Notice>
            </div>
          ) : null}
        </>
      );
    case 'zitadel-export':
      return (
        <>
          {input('organizations', 'backup.field.organizations', { hint: 'backup.field.organizationsHint', placeholder: t('backup.field.organizationsAll') })}
          <div className="stack" style={{ gap: 6 }}>
            <Check checked={options.settings === true} onChange={(settings) => onChange({ settings })}>
              {t('backup.field.zitadelSettings')}
            </Check>
            <Check checked={options.passwords === true && encrypted} disabled={!encrypted} onChange={(passwords) => onChange({ passwords })}>
              {t('backup.field.zitadelPasswords')}
            </Check>
            <Check checked={options.otp === true && encrypted} disabled={!encrypted} onChange={(otp) => onChange({ otp })}>
              {t('backup.field.zitadelOtp')}
            </Check>
            {!encrypted ? <span className="hint">{t('backup.field.zitadelEncrypt')}</span> : null}
          </div>
        </>
      );
    case 'stack-set': {
      const members = options.members as string[];
      const usable = resource.parts.map((part) => ({ ...part, strategies: options.definitions ? part.strategies : part.strategies.filter((item) => item !== 'platform-config') })).filter((part) => part.strategies.length);
      const all = !members.length;
      return (
        <div className="field full">
          <span className="label">{t('backup.field.parts')}</span>
          {usable.length ? (
            <div className="backup-parts">
              {usable.map((part) => (
                <label key={part.id} className="check backup-part">
                  <input
                    type="checkbox"
                    checked={all || members.includes(part.id)}
                    onChange={(event) => {
                      const before = all ? usable.map((item) => item.id) : members;
                      const next = event.target.checked ? [...before, part.id] : before.filter((id) => id !== part.id);
                      onChange({ members: next.length === usable.length ? [] : next.length ? next : before });
                    }}
                  />
                  <span className="stack" style={{ gap: 2, minWidth: 0 }}>
                    <b className="small truncate">{part.name}</b>
                    <span className="xs muted">{part.strategies.map((item) => t(`backup.strategy.${item}` as MessageKey)).join(' · ')}</span>
                  </span>
                </label>
              ))}
            </div>
          ) : (
            <Notice tone="warn">{t('backup.plan.stackEmpty')}</Notice>
          )}
          <Check checked={options.definitions === true} onChange={(definitions) => onChange({ definitions, members: [] })}>
            {t('backup.field.definitions')}
          </Check>
          <span className="hint">{t('backup.field.partsHint')}</span>
          {resource.product === 'zitadel' ? <Notice tone="warn">{t('backup.plan.zitadelMasterkey')}</Notice> : null}
        </div>
      );
    }
    default:
      return null;
  }
}

export function PolicyDialog({
  projectId,
  resources,
  targets,
  initial,
  resourceId: wanted,
  onClose,
  onSaved,
}: {
  projectId: string;
  resources: BackupResourceOption[];
  targets: BackupTargetRow[];
  initial?: PolicyDraft | null;
  resourceId?: string | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslator();
  const saved = initial?.options ?? {};
  const first = resources.find((item) => item.id === (initial?.resourceId ?? wanted)) ?? resources.find((item) => item.strategies.length) ?? resources[0];
  const [name, setName] = useState(initial?.name ?? '');
  const [resourceId, setResourceId] = useState(first?.id ?? '');
  const resource = resources.find((item) => item.id === resourceId) ?? null;
  const [chosen, setChosen] = useState<BackupStrategy | null>(initial?.strategy ?? null);
  const strategy = resource && chosen && resource.strategies.includes(chosen) ? chosen : (resource?.strategies[0] ?? null);
  const [edited, setEdited] = useState<Record<string, Options>>({});
  const place = `${resourceId}:${strategy}`;
  const options = edited[place] ?? (resource && strategy ? startOptions(strategy, resource, initial && initial.resourceId === resourceId && initial.strategy === strategy ? saved : {}) : {});
  const storage = strategy ? STRATEGY_STORAGE[strategy] : null;
  const usable = storage === 'bucket' ? targets.filter((target) => target.kind === 'gcs' && !target.encrypted) : targets;
  const [chosenTarget, setTargetId] = useState(initial?.targetId ?? '');
  const targetId = usable.some((item) => item.id === chosenTarget) ? chosenTarget : (usable[0]?.id ?? '');
  const [copies, setCopies] = useState<string[]>(Array.isArray(saved.copyTargetIds) ? (saved.copyTargetIds as string[]) : []);
  const copyTargetIds = copies.filter((id) => id !== targetId && targets.some((target) => target.id === id));
  const [everyMinutes, setEveryMinutes] = useState(initial?.everyMinutes ?? 1440);
  const [custom, setCustom] = useState(!PRESETS.includes(initial?.everyMinutes ?? 1440));
  const [retention, setRetention] = useState<RetentionRule>((saved.retention as RetentionRule | undefined) ?? { ...RETENTION_RULE_DEFAULT, keepLast: initial?.retain ?? RETENTION_RULE_DEFAULT.keepLast });
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<BackupPlan | null>(null);
  const [pending, start] = useTransition();
  const receivers = [targetId, ...copyTargetIds].flatMap((id) => targets.find((target) => target.id === id) ?? []);
  const encrypted = storage === 'targets' && receivers.length > 0 && receivers.every((target) => target.encrypted);

  const payload = () => {
    const own = resource && strategy ? sentOptions(strategy, resource, options) : {};
    if (strategy === 'zitadel-export' && !encrypted) Object.assign(own, { passwords: false, otp: false });
    return {
      name: name.trim() || resource?.name || 'backup',
      resourceId,
      strategy: strategy ?? 'nats-stream-backup',
      targetId: storage === 'provider' ? null : targetId || null,
      everyMinutes,
      retain: retention.keepLast,
      options: { ...own, ...(storage === 'targets' ? { copyTargetIds } : {}), ...(strategy && STRATEGY_KEEPS_EVERYTHING.has(strategy) ? {} : { retention }) },
      enabled: initial?.enabled ?? false,
    };
  };
  const keep = (key: keyof RetentionRule, label: MessageKey, min: number) => (
    <label className="field">
      <span className="hint">{t(label)}</span>
      <input className="input" type="number" min={min} value={retention[key]} onChange={(event) => setRetention({ ...retention, [key]: Number(event.target.value) })} />
    </label>
  );

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={initial ? t('backup.policy.editTitle', { name: initial.name }) : t('backup.policy.add')}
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
            const result = await savePolicyAction(projectId, initial?.id ?? null, payload());
            if (result?.error) setError(result.error);
            else onSaved();
          });
        }}
      >
        <div className="form-grid">
          <Field label={t('backup.field.name')}>{(id) => <input id={id} className="input" value={name} onChange={(event) => setName(event.target.value)} placeholder={resource?.name} />}</Field>
          <Field label={t('backup.field.resource')} hint={t('backup.field.resourceHint')}>
            {(id) => (
              <SelectBox id={id} className="select" value={resourceId} onChange={(event) => setResourceId(event.target.value)}>
                {[...new Set(resources.map((item) => item.kind))].map((kind) => (
                  <optgroup key={kind} label={t(`kind.${kind}` as MessageKey)}>
                    {resources
                      .filter((item) => item.kind === kind)
                      .map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                          {item.groupName ? ` · ${item.groupName}` : ''}
                          {item.strategies.length ? '' : ` · ${t('backup.field.resourceNothing')}`}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </SelectBox>
            )}
          </Field>
        </div>
        {resource && !strategy ? <Notice tone="warn">{t(noStrategyKey(resource))}</Notice> : null}
        {resource && strategy ? (
          <>
            <Segmented
              value={strategy}
              onChange={(value) => {
                setChosen(value);
                setPlan(null);
              }}
              options={resource.strategies.map((item) => ({ value: item, label: t(`backup.strategy.${item}` as MessageKey) }))}
            />
            <span className="hint">{t(`backup.strategyHint.${strategy}` as MessageKey)}</span>
            <div className="form-grid">
              {storage !== 'provider' ? (
                <Field label={t('backup.field.target')} hint={usable.length ? undefined : t(storage === 'bucket' ? 'backup.needGcsTarget' : 'backup.needTarget')}>
                  {(id) => (
                    <SelectBox id={id} className="select" value={targetId} onChange={(event) => setTargetId(event.target.value)}>
                      {usable.map((target) => (
                        <option key={target.id} value={target.id}>
                          {target.name} · {target.summary}
                        </option>
                      ))}
                    </SelectBox>
                  )}
                </Field>
              ) : null}
              <Field label={t('backup.field.every')}>
                {(id) => (
                  <div className="row" style={{ gap: 8 }}>
                    <SelectBox id={id} className="select grow" value={custom ? 'custom' : String(everyMinutes)} onChange={(event) => (event.target.value === 'custom' ? setCustom(true) : (setCustom(false), setEveryMinutes(Number(event.target.value))))}>
                      {PRESETS.map((minutes) => (
                        <option key={minutes} value={minutes}>
                          {t(`backup.every.${minutes}` as MessageKey)}
                        </option>
                      ))}
                      <option value="custom">{t('backup.every.custom')}</option>
                    </SelectBox>
                    {custom ? <input className="input" style={{ maxWidth: 110 }} type="number" min={5} max={43_200} value={everyMinutes} onChange={(event) => setEveryMinutes(Number(event.target.value))} aria-label={t('backup.field.everyMinutes')} /> : null}
                  </div>
                )}
              </Field>
              <StrategyFields strategy={strategy} resource={resource} options={options} encrypted={encrypted} onChange={(patch) => setEdited({ ...edited, [place]: { ...options, ...patch } })} />
              {storage === 'targets' && targets.length > 1 ? (
                <div className="field full">
                  <span className="label">{t('backup.field.copies')}</span>
                  <div className="row wrap">
                    {targets
                      .filter((target) => target.id !== targetId)
                      .map((target) => (
                        <Check key={target.id} checked={copies.includes(target.id)} onChange={(next) => setCopies((current) => (next ? [...current, target.id] : current.filter((id) => id !== target.id)))}>
                          {target.name}
                        </Check>
                      ))}
                  </div>
                  <span className="hint">{t('backup.field.copiesHint')}</span>
                </div>
              ) : null}
              {STRATEGY_KEEPS_EVERYTHING.has(strategy) ? (
                <div className="field full">
                  <Notice tone="warn">{t('backup.policy.noPrune')}</Notice>
                </div>
              ) : (
                <div className="field full">
                  <span className="label">{t('backup.field.retention')}</span>
                  <div className="grid cols-4" style={{ gap: 8 }}>
                    {keep('keepLast', 'backup.field.keepLast', 1)}
                    {keep('daily', 'backup.field.daily', 0)}
                    {keep('weekly', 'backup.field.weekly', 0)}
                    {keep('monthly', 'backup.field.monthly', 0)}
                  </div>
                  <span className="hint">{t('backup.field.retentionHint')}</span>
                </div>
              )}
            </div>
          </>
        ) : null}
        {error ? <div className="error-text break">{t(error as MessageKey)}</div> : null}
        {plan ? <PlanView plan={plan} /> : null}
        {initial ? null : <span className="hint">{t('backup.policy.startsOff')}</span>}
      </form>
    </Modal>
  );
}
