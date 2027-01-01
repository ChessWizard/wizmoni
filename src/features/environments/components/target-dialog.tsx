'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { TargetInput, TargetKind } from '@/core/environments/model';
import { ENV_FILE_FORMATS, TARGET_KINDS, targetNeeds } from '@/core/environments/model';
import { nameProblem, restartsRuntime } from '@/core/environments/plan';
import type { EnvironmentView, EnvironmentsData, TargetView } from '@/services/environments/view';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import { Notice } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { githubEnvironmentsAction, saveEnvTargetAction, scanServerKeysAction } from '../actions';
import type { Flash } from './env-bits';
import { ErrorLine, TYPE_ICON, TargetMark, useCall } from './env-bits';

type Config = Record<string, string | number | boolean>;
type ModeKind = 'cloud_run' | 'aws_ecs' | 'azure_container_app' | 'azure_app_service';
type KindGap = 'needRepository' | 'needResource' | 'needCustomerServer';

const MODES: readonly TargetKind[] = ['cloud_run', 'aws_ecs', 'azure_container_app', 'azure_app_service'];

function storeKind(data: EnvironmentsData, environment: EnvironmentView) {
  return data.stores.find((store) => store.id === environment.storeId)?.kind ?? null;
}

function startConfig(kind: TargetKind, data: EnvironmentsData, environment: EnvironmentView): Config {
  const base = `${data.project.slug}-${environment.key}`.slice(0, 50).replace(/-+$/, '');
  if (kind === 'github') return { scope: 'environment', environment: environment.key };
  if (kind === 'gitlab') return { scope: environment.key, protected: environment.stage === 'production' };
  if (kind === 'cloud_run' || kind === 'aws_ecs') return { secretMode: 'reference', container: '' };
  if (kind === 'azure_container_app') return { secretMode: 'reference', container: '', identity: '' };
  if (kind === 'azure_app_service') return { secretMode: storeKind(data, environment) === 'azure' ? 'reference' : 'plain' };
  if (kind === 'aws_lambda') return { moveAlias: true };
  if (kind === 'kubernetes') return { secretName: `${base}-secrets`, configName: `${base}-config`, attach: true };
  if (kind === 'docker') return { keepOld: true };
  if (kind === 'customer_server') return {};
  return { host: '', port: 22, username: '', path: '', hostKeys: '', format: 'dotenv' };
}

/** What has to exist before values can go to this kind of place. */
function gapOf(kind: TargetKind, choices: EnvironmentsData['choices']): KindGap | null {
  const needs = targetNeeds(kind);
  if (needs === 'repository') return choices.repositories.some((item) => item.kind === kind) ? null : 'needRepository';
  if (needs === 'resource') return choices.resources.some((item) => item.kind === kind) ? null : kind === 'customer_server' ? 'needCustomerServer' : 'needResource';
  return null;
}

function KindStep({ data, onPick }: { data: EnvironmentsData; onPick: (kind: TargetKind) => void }) {
  const t = useTranslator();
  const base = `/p/${data.project.slug}`;
  const wayOut: Record<KindGap, string | null> = {
    needRepository: data.rights.repositories ? `${base}/delivery?tab=repositories` : null,
    needResource: data.rights.resources ? `${base}/resources/new` : null,
    needCustomerServer: data.rights.remote ? `${base}/onprem?tab=remote` : null,
  };
  return (
    <div className="env-kinds">
      {TARGET_KINDS.map((kind) => {
        const gap = gapOf(kind, data.choices);
        const href = gap ? wayOut[gap] : null;
        const face = (
          <>
            <span className="env-target-mark">
              <TargetMark kind={kind} size={20} />
            </span>
            <strong>{t(`env.target.${kind}`)}</strong>
            <span className="xs muted">{gap ? t(`env.target.${gap}`) : t(`env.target.${kind}What`)}</span>
          </>
        );
        return href ? (
          <Link key={kind} href={href} className="env-kind is-gap">
            {face}
          </Link>
        ) : (
          <button key={kind} type="button" className="env-kind" disabled={gap !== null} onClick={() => onPick(kind)}>
            {face}
          </button>
        );
      })}
    </div>
  );
}

function GithubFields({ data, config, repositoryId, onConfig }: { data: EnvironmentsData; config: Config; repositoryId: string; onConfig: (patch: Config) => void }) {
  const t = useTranslator();
  const [names, setNames] = useState<string[] | null>(null);
  const { pending, failure, call } = useCall();
  return (
    <>
      <div className="field">
        <span className="label">{t('env.target.githubScope')}</span>
        <div className="env-options">
          {(['environment', 'repository'] as const).map((scope) => (
            <label key={scope} className={cn('env-option', config.scope === scope && 'is-on')}>
              <input type="radio" className="sr-only" name="gh-scope" checked={config.scope === scope} onChange={() => onConfig({ scope })} />
              <strong>{t(`env.target.githubScope.${scope}`)}</strong>
              <span className="xs muted">{t(`env.target.githubScope.${scope}Hint`)}</span>
            </label>
          ))}
        </div>
      </div>
      {config.scope === 'environment' ? (
        <div className="field">
          <label htmlFor="gh-environment">{t('env.target.githubEnvironment')}</label>
          <div className="row">
            <input id="gh-environment" className="input grow" value={String(config.environment ?? '')} maxLength={255} onChange={(event) => onConfig({ environment: event.target.value })} />
            <button
              type="button"
              className="btn"
              disabled={!repositoryId || pending}
              onClick={() =>
                call(
                  () => githubEnvironmentsAction(data.project.id, repositoryId),
                  (answer) => setNames(answer.names),
                )
              }
            >
              <Icon name="refresh" size={14} className={pending ? 'spin' : undefined} />
              {t('env.target.githubList')}
            </button>
          </div>
          {names ? (
            <div className="row wrap">
              {names.map((name) => (
                <button key={name} type="button" className={cn('filter-chip', config.environment === name && 'is-on')} onClick={() => onConfig({ environment: name })}>
                  {name}
                </button>
              ))}
              {!names.length ? <span className="xs muted">{t('env.target.githubNone')}</span> : null}
            </div>
          ) : (
            <span className="xs muted">{t('env.target.githubEnvironmentHint')}</span>
          )}
          <ErrorLine {...(failure ?? { error: null })} />
        </div>
      ) : null}
    </>
  );
}

function ServerFields({ data, config, secret, saved, onConfig, onSecret }: { data: EnvironmentsData; config: Config; secret: string; saved: boolean; onConfig: (patch: Config) => void; onSecret: (value: string) => void }) {
  const t = useTranslator();
  const [found, setFound] = useState<{ line: string; type: string; fingerprint: string }[] | null>(null);
  const { pending, failure, call } = useCall();
  const trusted = String(config.hostKeys ?? '');
  return (
    <>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="file-host">{t('env.target.file.host')}</label>
          <input id="file-host" className="input mono" value={String(config.host ?? '')} placeholder="web-1.example.com" spellCheck={false} onChange={(event) => onConfig({ host: event.target.value.trim(), hostKeys: '' })} />
        </div>
        <div className="field">
          <label htmlFor="file-port">{t('env.target.file.port')}</label>
          <input id="file-port" type="number" className="input" min={1} max={65535} value={Number(config.port ?? 22)} onChange={(event) => onConfig({ port: Number(event.target.value) || 22, hostKeys: '' })} />
        </div>
        <div className="field">
          <label htmlFor="file-user">{t('env.target.file.username')}</label>
          <input id="file-user" className="input mono" value={String(config.username ?? '')} placeholder="deploy" spellCheck={false} onChange={(event) => onConfig({ username: event.target.value.trim() })} />
        </div>
        <div className="field">
          <label htmlFor="file-path">{t('env.target.file.path')}</label>
          <input id="file-path" className="input mono" value={String(config.path ?? '')} placeholder="/srv/app/.env" spellCheck={false} onChange={(event) => onConfig({ path: event.target.value })} />
        </div>
        <div className="field full">
          <label htmlFor="file-format">{t('env.target.file.format')}</label>
          <SelectBox id="file-format" className="select" value={String(config.format ?? 'dotenv')} onChange={(event) => onConfig({ format: event.target.value })}>
            {ENV_FILE_FORMATS.map((format) => (
              <option key={format} value={format}>
                {t(`env.target.file.format.${format}`)}
              </option>
            ))}
          </SelectBox>
        </div>
      </div>
      <div className="field">
        <label htmlFor="file-key">{t('env.target.file.key')}</label>
        <textarea id="file-key" className="textarea env-value is-masked" rows={3} value={secret} spellCheck={false} autoComplete="off" placeholder={saved ? t('env.entry.keep') : '-----BEGIN OPENSSH PRIVATE KEY-----'} onChange={(event) => onSecret(event.target.value)} />
        <span className="xs muted">{t('env.target.file.keyHint')}</span>
      </div>
      <div className="field">
        <span className="label">{t('env.target.file.hostKey')}</span>
        {trusted ? (
          <div className="row wrap">
            <Icon name="shield" size={14} />
            <span className="small">{t('env.target.file.trusted')}</span>
            <button type="button" className="link-btn" onClick={() => onConfig({ hostKeys: '' })}>
              {t('env.target.file.forget')}
            </button>
          </div>
        ) : (
          <>
            <button
              type="button"
              className="btn btn-sm"
              disabled={!config.host || pending}
              onClick={() => {
                setFound(null);
                call(
                  () => scanServerKeysAction(data.project.id, { host: String(config.host), port: Number(config.port) }),
                  (answer) => setFound(answer.keys),
                );
              }}
            >
              <Icon name={pending ? 'refresh' : 'search'} size={14} className={pending ? 'spin' : undefined} />
              {t('env.target.file.scan')}
            </button>
            {found ? (
              <div className="env-fingerprints">
                <p className="small">{t('env.target.file.compare')}</p>
                <ul>
                  {found.map((key) => (
                    <li key={key.fingerprint} className="mono xs break">
                      {key.type} · {key.fingerprint}
                    </li>
                  ))}
                </ul>
                <button type="button" className="btn btn-sm btn-primary" onClick={() => onConfig({ hostKeys: found.map((key) => key.line).join('\n') })}>
                  {t('env.target.file.trust')}
                </button>
              </div>
            ) : (
              <span className="xs muted">{t('env.target.file.hostKeyHint')}</span>
            )}
          </>
        )}
        <ErrorLine {...(failure ?? { error: null })} />
      </div>
    </>
  );
}

export function TargetDialog({ data, environment, target, onClose, onDone }: { data: EnvironmentsData; environment: EnvironmentView; target: TargetView | null; onClose: () => void; onDone: (flash: Flash) => void }) {
  const t = useTranslator();
  const [kind, setKind] = useState<TargetKind | null>(target?.kind ?? null);
  const [name, setName] = useState(target?.name ?? '');
  const [config, setConfig] = useState<Config>((target?.config as Config | undefined) ?? {});
  const [repositoryId, setRepositoryId] = useState(target?.repositoryId ?? '');
  const [resourceId, setResourceId] = useState(target?.resourceId ?? '');
  const [secret, setSecret] = useState('');
  const [secrets, setSecrets] = useState(target?.secrets ?? data.rights.secretTargets);
  const [picking, setPicking] = useState(target ? !target.takesAll : false);
  const [picked, setPicked] = useState<string[]>(target?.picked ?? []);
  const [prune, setPrune] = useState(target?.prune ?? true);
  const { pending, failure, setFailure, call } = useCall();
  const patch = (next: Config) => setConfig((current) => ({ ...current, ...next }));
  const choose = (next: TargetKind) => {
    const repositories = data.choices.repositories.filter((item) => item.kind === next);
    const resources = data.choices.resources.filter((item) => item.kind === next);
    setKind(next);
    setConfig(startConfig(next, data, environment));
    setRepositoryId(repositories[0]?.id ?? '');
    setResourceId(resources[0]?.id ?? '');
    setName(next === 'env_file' ? '' : `${t(`env.target.${next}`)}${repositories.length === 1 ? ` · ${repositories[0].name.split('/').pop()}` : resources.length === 1 ? ` · ${resources[0].name}` : ''}`.slice(0, 120));
    setFailure(null);
  };
  const needs = kind ? targetNeeds(kind) : null;
  const available = environment.entries.filter((entry) => secrets || entry.kind === 'variable');
  const refused = kind ? available.filter((entry) => (!picking || picked.includes(entry.key)) && nameProblem(entry.key, kind)) : [];
  const save = () => {
    if (!kind) return;
    const input: TargetInput = {
      kind,
      name: name.trim() || (kind === 'env_file' ? `${String(config.host)}:${String(config.path)}`.slice(0, 120) : t(`env.target.${kind}`)),
      repositoryId: needs === 'repository' ? repositoryId : null,
      resourceId: needs === 'resource' ? resourceId : null,
      config,
      secret: needs === 'server' && secret.trim() ? secret : null,
      secrets,
      picked: picking ? picked.filter((key) => available.some((entry) => entry.key === key)) : null,
      prune,
    };
    call(
      () => saveEnvTargetAction(data.project.id, environment.id, target?.id ?? null, input),
      () => onDone({ tone: 'ok', text: target ? t('form.saved') : t('env.target.created') }),
    );
  };
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={
        kind ? (
          <span className="row">
            <TargetMark kind={kind} />
            {target ? t('env.target.edit', { name: target.name }) : t(`env.target.${kind}`)}
          </span>
        ) : (
          t('env.target.pick')
        )
      }
      footer={
        <>
          {kind && !target ? (
            <button type="button" className="btn btn-ghost env-foot-left" onClick={() => setKind(null)}>
              {t('common.back')}
            </button>
          ) : null}
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          {kind ? (
            <button type="button" className="btn btn-primary" disabled={pending || (picking && !picked.length) || (needs === 'repository' && !repositoryId) || (needs === 'resource' && !resourceId)} onClick={save}>
              {pending ? <Icon name="refresh" size={14} className="spin" /> : null}
              {target ? t('common.save') : t('env.target.create')}
            </button>
          ) : null}
        </>
      }
    >
      {!kind ? (
        <div className="stack">
          <p className="small muted">{t('env.target.pickLede')}</p>
          <KindStep data={data} onPick={choose} />
        </div>
      ) : (
        <div className="stack">
          <p className="small muted">{t(`env.target.${kind}How`)}</p>
          {restartsRuntime(kind) ? <Notice tone="warn">{t('env.target.restartsHint')}</Notice> : null}
          <h4 className="env-section">{t('env.target.where')}</h4>
          {needs === 'repository' ? (
            <div className="field">
              <label htmlFor="target-repository">{t('env.target.repository')}</label>
              <SelectBox id="target-repository" className="select" value={repositoryId} onChange={(event) => setRepositoryId(event.target.value)}>
                {data.choices.repositories
                  .filter((item) => item.kind === kind)
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
              </SelectBox>
            </div>
          ) : null}
          {needs === 'resource' ? (
            <div className="field">
              <label htmlFor="target-resource">{t('env.target.resource')}</label>
              <SelectBox id="target-resource" className="select" value={resourceId} onChange={(event) => setResourceId(event.target.value)}>
                {data.choices.resources
                  .filter((item) => item.kind === kind)
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
              </SelectBox>
            </div>
          ) : null}
          {kind === 'github' ? <GithubFields data={data} config={config} repositoryId={repositoryId} onConfig={patch} /> : null}
          {kind === 'gitlab' ? (
            <>
              <div className="field">
                <label htmlFor="gl-scope">{t('env.target.gitlabScope')}</label>
                <input id="gl-scope" className="input mono" value={String(config.scope ?? '*')} maxLength={255} onChange={(event) => patch({ scope: event.target.value })} />
                <span className="xs muted">{t('env.target.gitlabScopeHint')}</span>
              </div>
              <label className="check">
                <input type="checkbox" checked={config.protected === true} onChange={(event) => patch({ protected: event.target.checked })} />
                {t('env.target.gitlabProtected')}
              </label>
            </>
          ) : null}
          {MODES.includes(kind) ? (
            <div className="field">
              <span className="label">{t('env.target.secretMode')}</span>
              <div className="env-options">
                {(['reference', 'plain'] as const).map((mode) => (
                  <label key={mode} className={cn('env-option', config.secretMode === mode && 'is-on')}>
                    <input type="radio" className="sr-only" name="run-mode" checked={config.secretMode === mode} onChange={() => patch({ secretMode: mode })} />
                    <strong>{t(`env.target.secretMode.${kind as ModeKind}.${mode}`)}</strong>
                    <span className="xs muted">{t(`env.target.secretMode.${kind as ModeKind}.${mode}Hint`)}</span>
                  </label>
                ))}
              </div>
            </div>
          ) : null}
          {kind === 'aws_ecs' || kind === 'azure_container_app' ? (
            <div className="form-grid">
              <div className="field">
                <label htmlFor="cloud-container">{t('env.target.container')}</label>
                <input id="cloud-container" className="input mono" value={String(config.container ?? '')} spellCheck={false} onChange={(event) => patch({ container: event.target.value.trim() })} />
                <span className="xs muted">{t('env.target.containerHint')}</span>
              </div>
              {kind === 'azure_container_app' && config.secretMode === 'reference' ? (
                <div className="field">
                  <label htmlFor="cloud-identity">{t('env.target.identity')}</label>
                  <input id="cloud-identity" className="input mono" value={String(config.identity ?? '')} placeholder="system" spellCheck={false} onChange={(event) => patch({ identity: event.target.value.trim() })} />
                  <span className="xs muted">{t('env.target.identityHint')}</span>
                </div>
              ) : null}
            </div>
          ) : null}
          {kind === 'aws_lambda' ? (
            <label className="check">
              <input type="checkbox" checked={config.moveAlias !== false} onChange={(event) => patch({ moveAlias: event.target.checked })} />
              {t('env.target.moveAlias')}
            </label>
          ) : null}
          {kind === 'kubernetes' ? (
            <>
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="kube-secret">{t('env.target.kubeSecret')}</label>
                  <input id="kube-secret" className="input mono" value={String(config.secretName ?? '')} spellCheck={false} onChange={(event) => patch({ secretName: event.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="kube-config">{t('env.target.kubeConfig')}</label>
                  <input id="kube-config" className="input mono" value={String(config.configName ?? '')} spellCheck={false} onChange={(event) => patch({ configName: event.target.value })} />
                </div>
              </div>
              <label className="check">
                <input type="checkbox" checked={config.attach !== false} onChange={(event) => patch({ attach: event.target.checked })} />
                {t('env.target.kubeAttach')}
              </label>
            </>
          ) : null}
          {kind === 'docker' ? (
            <label className="check">
              <input type="checkbox" checked={config.keepOld !== false} onChange={(event) => patch({ keepOld: event.target.checked })} />
              {t('env.target.keepOld')}
            </label>
          ) : null}
          {kind === 'env_file' ? <ServerFields data={data} config={config} secret={secret} saved={target !== null} onConfig={patch} onSecret={setSecret} /> : null}
          <h4 className="env-section">{t('env.target.what')}</h4>
          <label className={cn('env-switch', !data.rights.secretTargets && 'is-disabled')}>
            <input type="checkbox" checked={secrets} disabled={!data.rights.secretTargets} onChange={(event) => setSecrets(event.target.checked)} />
            <span>
              <strong>{t('env.target.secrets')}</strong>
              <span className="xs muted">{t('env.target.secretsHint')}</span>
            </span>
          </label>
          <div className="field">
            <div className="env-options">
              {([false, true] as const).map((mode) => (
                <label key={String(mode)} className={cn('env-option', picking === mode && 'is-on')}>
                  <input type="radio" className="sr-only" name="target-pick" checked={picking === mode} onChange={() => setPicking(mode)} />
                  <strong>{mode ? t('env.target.some') : t('env.target.all')}</strong>
                  <span className="xs muted">{mode ? t('env.target.someHint') : t('env.target.allHint')}</span>
                </label>
              ))}
            </div>
            {picking ? (
              <ul className="env-picks">
                {available.map((entry) => (
                  <li key={entry.id}>
                    <label className="check">
                      <input type="checkbox" checked={picked.includes(entry.key)} onChange={(event) => setPicked((current) => (event.target.checked ? [...current, entry.key] : current.filter((key) => key !== entry.key)))} />
                      <Icon name={TYPE_ICON[entry.type]} size={13} />
                      <span className="mono small break">{entry.key}</span>
                    </label>
                  </li>
                ))}
                {!available.length ? <li className="small muted">{t('env.none.values')}</li> : null}
              </ul>
            ) : null}
          </div>
          {refused.length ? <Notice tone="warn">{t('env.target.names', { names: refused.map((entry) => entry.key).join(', ') })}</Notice> : null}
          <label className="env-switch">
            <input type="checkbox" checked={prune} onChange={(event) => setPrune(event.target.checked)} />
            <span>
              <strong>{t('env.target.prune')}</strong>
              <span className="xs muted">{t('env.target.pruneHint')}</span>
            </span>
          </label>
          <div className="field">
            <label htmlFor="target-name">{t('env.target.name')}</label>
            <input id="target-name" className="input" value={name} maxLength={120} placeholder={kind === 'env_file' ? 'web-1 · .env' : t(`env.target.${kind}`)} onChange={(event) => setName(event.target.value)} />
          </div>
          <ErrorLine {...(failure ?? { error: null })} />
        </div>
      )}
    </Modal>
  );
}
