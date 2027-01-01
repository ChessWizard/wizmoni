'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { DeployPlan, EnvChange, SplitTarget, TemplateChange } from '@/core/revisions/template';
import { checkPlan, CURRENT_TEMPLATE } from '@/core/revisions/template';
import { useAllowed } from '@/features/access/components/access-provider';
import type { DeployField, RevisionPlatform, RevisionRow, RevisionsView } from '@/core/revisions/view';
import { deployFields } from '@/core/revisions/view';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton } from '@/shared/ui/interactive';
import { Chip, Notice, Panel } from '@/shared/ui/primitives';
import type { DeployResult } from '../actions';
import { compareRevisionAction, deleteRevisionAction, deployRevisionAction, tagRevisionAction } from '../actions';
import { PasswordInput } from '@/shared/ui/password-input';
import { SelectBox } from '@/shared/ui/select-box';

type Translator = ReturnType<typeof useTranslator>;

const ABOUT: Partial<Record<RevisionPlatform, MessageKey>> = { aws_ecs: 'revisions.deploy.aboutEcs', aws_lambda: 'revisions.deploy.aboutLambda', azure_container_app: 'revisions.deploy.aboutApp', azure_app_service: 'revisions.deploy.aboutSite' };

function message(t: Translator, error: string): string {
  return /^revisions\.[a-zA-Z.]+$/.test(error) ? t(error as MessageKey) : error;
}

function must(t: Translator, result: { error: string } | { ok: true }): void {
  if ('error' in result) throw new Error(message(t, result.error));
}

export function ChangeList({ changes }: { changes: TemplateChange[] }) {
  const t = useTranslator();
  if (!changes.length) return <p className="muted small">{t('revisions.diff.none')}</p>;
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>{t('revisions.diff.field')}</th>
            <th>{t('revisions.diff.before')}</th>
            <th>{t('revisions.diff.after')}</th>
          </tr>
        </thead>
        <tbody>
          {changes.map((change) => (
            <tr key={change.field}>
              <td className="mono xs">{change.field}</td>
              <td className="mono xs explorer-cell" title={change.before ?? ''}>
                {change.before ?? '—'}
              </td>
              <td className="mono xs explorer-cell" title={change.after ?? ''}>
                {change.after ?? '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function splitText(split: SplitTarget[], percent: (ratio: number) => string): string {
  return split.map((target) => `${target.revision ?? 'latest'} ${percent((target.percent ?? 0) / 100)}${target.tag ? ` (${target.tag})` : ''}`).join(' · ');
}

export function RevisionDetail({ resourceId, row, view, onRedeploy }: { resourceId: string; row: RevisionRow; view: RevisionsView; onRedeploy: (revision: string) => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const router = useRouter();
  const [changes, setChanges] = useState<TemplateChange[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tag, setTag] = useState('');
  const [pending, start] = useTransition();
  const config = row.config;
  if (!config) return null;
  const items: [string, string][] = [
    [t('revisions.config.image'), config.image || '—'],
    [t('revisions.config.command'), [...config.command, ...config.args].join(' ') || '—'],
    [t('revisions.config.resources'), [config.cpu ? `${config.cpu} CPU` : '', config.memory ?? '', config.cpuIdle === false ? t('revisions.config.alwaysCpu') : '', config.startupCpuBoost ? t('revisions.config.boost') : ''].filter(Boolean).join(' · ') || '—'],
    [t('revisions.config.scaling'), config.minInstances === null && config.maxInstances === null ? '—' : `${config.minInstances ?? 0} – ${config.maxInstances ?? '∞'}`],
    [t('revisions.config.concurrency'), config.concurrency === null ? '—' : String(config.concurrency)],
    [t('revisions.config.timeout'), config.timeout ?? '—'],
    [t('revisions.config.ports'), config.ports.join(', ') || '—'],
    [t('revisions.config.account'), config.serviceAccount ?? '—'],
    [t('revisions.config.network'), config.vpc ?? '—'],
    [t('revisions.config.environment'), config.executionEnvironment ?? '—'],
    [t('revisions.config.labels'), Object.entries(config.labels).map(([key, value]) => `${key}=${value}`).join(', ') || '—'],
  ];
  if (config.sidecars) items.push([t('revisions.config.sidecars'), String(config.sidecars)]);
  return (
    <div className="stack">
      <dl className="kv">
        {items.map(([label, value]) => (
          <div key={label} style={{ display: 'contents' }}>
            <dt>{label}</dt>
            <dd className="mono xs">{value}</dd>
          </div>
        ))}
        <dt>{t('revisions.config.env', { count: config.env.length })}</dt>
        <dd>
          <span className="row wrap">
            {config.env.map((entry) => (
              <Chip key={entry.name} tone={entry.source === 'secret' ? 'info' : 'muted'}>
                <span className="mono xs">{entry.source === 'secret' ? `${entry.name} ← ${entry.secret}` : entry.name}</span>
              </Chip>
            ))}
          </span>
        </dd>
      </dl>
      <p className="faint xs">{t('revisions.config.envHidden')}</p>
      <div className="row wrap">
        {!row.current ? (
          <button
            type="button"
            className="btn btn-sm"
            disabled={pending}
            onClick={() =>
              start(async () => {
                setError(null);
                const result = await compareRevisionAction(resourceId, row.name);
                if ('error' in result) setError(message(t, result.error));
                else setChanges(result.changes);
              })
            }
          >
            <Icon name="columns" size={14} />
            {t('revisions.compare')}
          </button>
        ) : null}
        {allowed('resources.revisions.change') && view.abilities.deploy && deployFields(view).has('source') ? (
          <button type="button" className="btn btn-sm" onClick={() => onRedeploy(row.name)}>
            <Icon name="upload" size={14} />
            {t('revisions.redeploy')}
          </button>
        ) : null}
        {allowed('resources.revisions.change') && view.platform === 'cloud_run' && view.kind === 'service' ? (
          <span className="row">
            <input className="input input-sm mono" style={{ width: 140 }} placeholder={t('revisions.tag.placeholder')} value={tag} onChange={(event) => setTag(event.target.value.trim().toLowerCase())} />
            <ConfirmButton
              small
              icon="link"
              disabled={!tag}
              label={t('revisions.tag.add')}
              title={t('revisions.tag.add')}
              body={t('revisions.tag.addBody', { revision: row.name, tag })}
              confirmLabel={t('revisions.tag.add')}
              onConfirm={async () => {
                must(t, await tagRevisionAction(resourceId, row.name, tag, true));
                must(t, await tagRevisionAction(resourceId, row.name, tag, false));
                setTag('');
                router.refresh();
              }}
            />
            {row.tags.length ? (
              <ConfirmButton
                small
                variant="ghost"
                icon="x"
                label={t('revisions.tag.remove')}
                title={t('revisions.tag.remove')}
                body={t('revisions.tag.removeBody', { revision: row.name, tags: row.tags.join(', ') })}
                confirmLabel={t('revisions.tag.remove')}
                onConfirm={async () => {
                  must(t, await tagRevisionAction(resourceId, row.name, null, true));
                  must(t, await tagRevisionAction(resourceId, row.name, null, false));
                  router.refresh();
                }}
              />
            ) : null}
          </span>
        ) : null}
        {allowed('resources.revisions.change') && row.deletable ? (
          <ConfirmButton
            small
            variant="danger"
            icon="trash"
            label={t('revisions.delete.action')}
            title={t('revisions.delete.action')}
            body={t('revisions.delete.body', { revision: row.name })}
            confirmLabel={t('revisions.delete.action')}
            onConfirm={async () => {
              must(t, await deleteRevisionAction(resourceId, row.name, true));
              must(t, await deleteRevisionAction(resourceId, row.name, false));
              router.refresh();
            }}
          />
        ) : null}
      </div>
      {error ? <Notice tone="crit">{error}</Notice> : null}
      {changes ? (
        <div className="stack">
          <p className="muted small">{t('revisions.compareAbout', { revision: row.name })}</p>
          <ChangeList changes={changes} />
        </div>
      ) : null}
    </div>
  );
}

interface EnvRow {
  name: string;
  value: string;
  remove: boolean;
}

function numberOrUndefined(value: string): number | undefined {
  return value.trim() === '' ? undefined : Number(value);
}

function textOrUndefined(value: string): string | undefined {
  return value.trim() === '' ? undefined : value.trim();
}

export function DeployPanel({ resourceId, view, source, onSource }: { resourceId: string; view: RevisionsView; source: string; onSource: (source: string) => void }) {
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const pool = view.kind === 'workerPool';
  const isRun = view.platform === 'cloud_run';
  const shown = deployFields(view);
  const has = (field: DeployField): boolean => shown.has(field);
  const current = view.rows.find((row) => row.current) ?? view.rows[0];
  const [fields, setFields] = useState({ image: '', cpu: '', memory: '', concurrency: '', timeout: '', min: '', max: '', suffix: '', tag: '' });
  const [env, setEnv] = useState<EnvRow[]>([]);
  const [chosen, setTraffic] = useState<'none' | 'latest'>('none');
  const traffic = has('traffic') ? chosen : 'latest';
  const [restart, setRestart] = useState(false);
  const [checked, setChecked] = useState<Extract<DeployResult, { ok: true }> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const set = (key: keyof typeof fields, value: string) => {
    setChecked(null);
    setFields({ ...fields, [key]: value });
  };
  const envChanges: EnvChange[] = env.filter((row) => row.name.trim()).map((row) => (row.remove ? { name: row.name.trim(), remove: true } : { name: row.name.trim(), value: row.value }));
  const plan: DeployPlan = {
    source: has('source') ? source : CURRENT_TEMPLATE,
    image: textOrUndefined(fields.image),
    cpu: textOrUndefined(fields.cpu),
    memory: textOrUndefined(fields.memory),
    concurrency: numberOrUndefined(fields.concurrency),
    timeoutSec: numberOrUndefined(fields.timeout),
    minInstances: numberOrUndefined(fields.min),
    maxInstances: numberOrUndefined(fields.max),
    revisionSuffix: textOrUndefined(fields.suffix),
    tag: textOrUndefined(fields.tag),
    env: envChanges.length ? envChanges : undefined,
    traffic,
    restart,
  };
  const invalid = checkPlan(plan, isRun && !pool ? 'service' : 'workerPool');
  const envNames = current?.config?.env.map((entry) => entry.name) ?? [];
  const input = (key: keyof typeof fields, label: string, placeholder: string, mono = true) => (
    <div className="field">
      <label htmlFor={`deploy-${key}`}>{label}</label>
      <input id={`deploy-${key}`} className={`input${mono ? ' mono' : ''}`} placeholder={placeholder} value={fields[key]} onChange={(event) => set(key, event.target.value)} />
    </div>
  );
  return (
    <Panel title={t('revisions.deploy.title')} icon="upload">
      <div className="stack">
        <p className="muted small">{t(ABOUT[view.platform] ?? (pool ? 'revisions.deploy.aboutPool' : 'revisions.deploy.about'))}</p>
        <div className="form-grid">
          {has('source') ? <div className="field full">
            <label htmlFor="deploy-source">{t('revisions.deploy.source')}</label>
            <SelectBox
              id="deploy-source"
              className="select mono"
              value={source}
              onChange={(event) => {
                setChecked(null);
                onSource(event.target.value);
              }}
            >
              <option value={CURRENT_TEMPLATE}>{t('revisions.deploy.sourceCurrent')}</option>
              {view.rows.map((row) => (
                <option key={row.name} value={row.name}>
                  {row.name}
                  {row.current ? ` · ${t('revisions.latest')}` : ''}
                </option>
              ))}
            </SelectBox>
          </div> : null}
          <div className="field full">
            <label htmlFor="deploy-image">{t('revisions.deploy.image')}</label>
            <input id="deploy-image" className="input mono" placeholder={current?.image ?? ''} value={fields.image} onChange={(event) => set('image', event.target.value)} />
          </div>
          {has('cpu') ? input('cpu', t('revisions.deploy.cpu'), current?.config?.cpu ?? '1') : null}
          {has('memory') ? input('memory', t('revisions.deploy.memory'), current?.config?.memory ?? '512Mi') : null}
          {has('concurrency') ? input('concurrency', t('revisions.deploy.concurrency'), String(current?.config?.concurrency ?? 80)) : null}
          {has('timeout') ? input('timeout', t('revisions.deploy.timeout'), (current?.config?.timeout ?? '300s').replace(/s$/, '')) : null}
          {has('min') ? input('min', t('revisions.deploy.min'), String(current?.config?.minInstances ?? 0)) : null}
          {has('max') ? input('max', t('revisions.deploy.max'), String(current?.config?.maxInstances ?? (isRun ? 100 : 10))) : null}
          {has('suffix') ? input('suffix', t('revisions.deploy.suffix', { name: `${view.resourceName}${isRun ? '-' : '--'}…` }), 'v42') : null}
          {has('tag') ? input('tag', t('revisions.deploy.tag'), 'canary') : null}
        </div>
        {has('env') ? <div className="stack">
          <span className="label">{t('revisions.deploy.env')}</span>
          <p className="faint xs">{t('revisions.deploy.envAbout')}</p>
          <datalist id="deploy-env-names">
            {envNames.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
          {env.map((row, index) => (
            <div key={index} className="row wrap">
              <input
                className="input input-sm mono"
                style={{ width: 260 }}
                list="deploy-env-names"
                placeholder="NAME"
                value={row.name}
                onChange={(event) => {
                  setChecked(null);
                  setEnv(env.map((item, at) => (at === index ? { ...item, name: event.target.value } : item)));
                }}
              />
              <PasswordInput
                className="input input-sm mono"
                style={{ flex: 1, minWidth: 200 }}
                autoComplete="off"
                disabled={row.remove}
                placeholder={t('revisions.deploy.envValue')}
                value={row.value}
                onChange={(event) => {
                  setChecked(null);
                  setEnv(env.map((item, at) => (at === index ? { ...item, value: event.target.value } : item)));
                }}
              />
              <label className="check">
                <input
                  type="checkbox"
                  checked={row.remove}
                  onChange={(event) => {
                    setChecked(null);
                    setEnv(env.map((item, at) => (at === index ? { ...item, remove: event.target.checked } : item)));
                  }}
                />
                {t('revisions.deploy.envRemove')}
              </label>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEnv(env.filter((_, at) => at !== index))} aria-label={t('revisions.deploy.envDrop')}>
                <Icon name="x" size={14} />
              </button>
            </div>
          ))}
          <div>
            <button type="button" className="btn btn-sm" onClick={() => setEnv([...env, { name: '', value: '', remove: false }])}>
              <Icon name="plus" size={14} />
              {t('revisions.deploy.envAdd')}
            </button>
          </div>
        </div> : null}
        {has('traffic') || has('restart') ? <div className="stack">
          {has('traffic') ? (
            <>
              <span className="label">{t(pool ? 'revisions.deploy.instances' : 'revisions.deploy.traffic')}</span>
              <label className="check">
                <input type="radio" name="deploy-traffic" checked={traffic === 'none'} onChange={() => { setChecked(null); setTraffic('none'); }} />
                {t(pool ? 'revisions.deploy.instancesNone' : 'revisions.deploy.trafficNone')}
              </label>
              <label className="check">
                <input type="radio" name="deploy-traffic" checked={traffic === 'latest'} onChange={() => { setChecked(null); setTraffic('latest'); }} />
                {t(pool ? 'revisions.deploy.instancesLatest' : 'revisions.deploy.trafficLatest')}
              </label>
            </>
          ) : null}
          {has('restart') ? <label className="check">
            <input
              type="checkbox"
              checked={restart}
              onChange={(event) => {
                setChecked(null);
                setRestart(event.target.checked);
              }}
            />
            {t('revisions.deploy.restart')}
          </label> : null}
        </div> : null}
        <Notice tone="warn">{t('revisions.deploy.ciNote')}</Notice>
        {invalid ? <span className="error-text xs">{t(invalid)}</span> : null}
        {error ? <Notice tone="crit">{error}</Notice> : null}
        {checked ? (
          <div className="stack">
            <Notice tone="ok">{t(isRun ? 'revisions.deploy.checked' : 'revisions.deploy.checkedOwn', { revision: checked.newRevision ?? t('revisions.deploy.autoName'), split: splitText(checked.split, format.percent) })}</Notice>
            <ChangeList changes={checked.changes} />
          </div>
        ) : null}
        <div className="row wrap">
          <button
            type="button"
            className="btn"
            disabled={Boolean(invalid) || pending}
            onClick={() =>
              start(async () => {
                setError(null);
                setChecked(null);
                const result = await deployRevisionAction(resourceId, plan, true);
                if ('error' in result) setError(message(t, result.error));
                else setChecked(result);
              })
            }
          >
            <Icon name="check" size={14} />
            {t('revisions.check')}
          </button>
          <ConfirmButton
            variant="primary"
            icon="upload"
            disabled={Boolean(invalid) || !checked}
            label={t('revisions.deploy.apply')}
            title={t('revisions.deploy.apply')}
            body={t(traffic === 'latest' ? 'revisions.deploy.confirmLatest' : 'revisions.deploy.confirmNone', { name: view.resourceName, count: checked?.changes.length ?? 0 })}
            confirmLabel={t('revisions.deploy.apply')}
            onConfirm={async () => {
              must(t, await deployRevisionAction(resourceId, plan, true));
              must(t, await deployRevisionAction(resourceId, plan, false));
              setChecked(null);
              setEnv([]);
              setFields({ image: '', cpu: '', memory: '', concurrency: '', timeout: '', min: '', max: '', suffix: '', tag: '' });
              setRestart(false);
              router.refresh();
            }}
          />
          {!checked && !invalid ? <span className="faint xs">{t('revisions.deploy.checkFirst')}</span> : null}
        </div>
      </div>
    </Panel>
  );
}
