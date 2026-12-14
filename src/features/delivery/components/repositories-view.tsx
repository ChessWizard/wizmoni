'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import { inputsText, matchingTags, parseInputs, workflowFile } from '@/core/delivery/model';
import type { ConnectionView, LinkView, RepositoryChoice, RepositoryView } from '@/services/delivery/repos';
import { useTranslator } from '@/shared/i18n/provider';
import { useNow } from '@/shared/lib/clock';
import { useFormat } from '@/shared/lib/format';
import { FieldLabel, HelpTip } from '@/shared/ui/help-tip';
import { Icon } from '@/shared/ui/icons';
import { ActionButton, ConfirmButton, Modal } from '@/shared/ui/interactive';
import { ButtonLink, Chip, Empty, Notice, Panel } from '@/shared/ui/primitives';
import {
  addRepositoryAction,
  availableRepositoriesAction,
  connectGitHubAction,
  deleteLinkAction,
  removeConnectionAction,
  removeRepositoryAction,
  replaceTokenAction,
  repositoryOptionsAction,
  saveLinkAction,
  syncRepositoryAction,
  testConnectionAction,
} from '../actions';
import { StateChip, useErrorText } from './delivery-parts';
import { TableSkeleton } from '@/shared/ui/skeleton';
import { PasswordInput } from '@/shared/ui/password-input';

type Resource = { id: string; name: string; kind: string };

function TokenHelp() {
  const t = useTranslator();
  return (
    <div className="stack" style={{ gap: 6 }}>
      <p>{t('delivery.token.helpLede')}</p>
      <ul className="delivery-help-list">
        <li>{t('delivery.token.permActions')}</li>
        <li>{t('delivery.token.permDeployments')}</li>
        <li>{t('delivery.token.permContents')}</li>
        <li>{t('delivery.token.permPulls')}</li>
        <li>{t('delivery.token.permChecks')}</li>
        <li>{t('delivery.token.permStatuses')}</li>
        <li>{t('delivery.token.permMetadata')}</li>
      </ul>
      <p>{t('delivery.token.helpClassic')}</p>
      <p>{t('delivery.token.helpStorage')}</p>
    </div>
  );
}

function ConnectDialog({ project, onClose }: { project: { id: string }; onClose: () => void }) {
  const t = useTranslator();
  const errorText = useErrorText();
  const router = useRouter();
  const [name, setName] = useState('GitHub');
  const [token, setToken] = useState('');
  const [apiUrl, setApiUrl] = useState('');
  const [enterprise, setEnterprise] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const helpLabel = t('delivery.help.aria');
  const save = () =>
    start(async () => {
      setError(null);
      const result = await connectGitHubAction(project.id, { name, token, apiUrl: enterprise ? apiUrl : '' });
      if ('error' in result) setError(result.error);
      else {
        router.refresh();
        onClose();
      }
    });
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={t('delivery.connect.title')}
      footer={
        <div className="row">
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={pending || !token.trim() || !name.trim()} onClick={save}>
            {pending ? <Icon name="refresh" size={14} className="spin" /> : <Icon name="check" size={14} />}
            {t('delivery.connect.save')}
          </button>
        </div>
      }
    >
      <div className="form">
        <p className="small muted">{t('delivery.connect.lede')}</p>
        <div className="field">
          <FieldLabel htmlFor="gh-name" help={t('delivery.help.connectionName')} helpLabel={helpLabel}>
            {t('delivery.field.connectionName')}
          </FieldLabel>
          <input id="gh-name" className="input" value={name} onChange={(event) => setName(event.target.value)} maxLength={60} />
        </div>
        <div className="field">
          <FieldLabel htmlFor="gh-token" help={<TokenHelp />} helpLabel={helpLabel}>
            {t('delivery.field.token')}
          </FieldLabel>
          <PasswordInput id="gh-token" className="input mono" autoComplete="off" spellCheck={false} value={token} onChange={(event) => setToken(event.target.value)} maxLength={400} placeholder="github_pat_…" />
          <span className="hint">{t('delivery.connect.tokenHint')}</span>
        </div>
        <label className="row small" style={{ gap: 8 }}>
          <input type="checkbox" checked={enterprise} onChange={(event) => setEnterprise(event.target.checked)} />
          {t('delivery.connect.enterprise')}
          <HelpTip label={helpLabel}>{t('delivery.help.apiUrl')}</HelpTip>
        </label>
        {enterprise ? (
          <div className="field">
            <FieldLabel htmlFor="gh-api" help={t('delivery.help.apiUrl')} helpLabel={helpLabel}>
              {t('delivery.field.apiUrl')}
            </FieldLabel>
            <input id="gh-api" className="input mono" value={apiUrl} onChange={(event) => setApiUrl(event.target.value)} maxLength={300} placeholder="https://github.example.com/api/v3" />
          </div>
        ) : null}
        <Notice>{t('delivery.connect.safety')}</Notice>
        {error ? <div className="error-text small">{errorText(error)}</div> : null}
      </div>
    </Modal>
  );
}

function TokenDialog({ project, connection, onClose }: { project: { id: string }; connection: ConnectionView; onClose: () => void }) {
  const t = useTranslator();
  const errorText = useErrorText();
  const router = useRouter();
  const [token, setToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const save = () =>
    start(async () => {
      setError(null);
      const result = await replaceTokenAction(project.id, connection.id, { token });
      if ('error' in result) setError(result.error);
      else {
        router.refresh();
        onClose();
      }
    });
  return (
    <Modal
      open
      onClose={onClose}
      title={t('delivery.token.replaceTitle', { name: connection.name })}
      footer={
        <div className="row">
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={pending || !token.trim()} onClick={save}>
            <Icon name="key" size={14} />
            {t('delivery.token.replace')}
          </button>
        </div>
      }
    >
      <div className="form">
        <div className="field">
          <FieldLabel htmlFor="gh-new-token" help={<TokenHelp />} helpLabel={t('delivery.help.aria')}>
            {t('delivery.field.token')}
          </FieldLabel>
          <PasswordInput id="gh-new-token" className="input mono" autoComplete="off" spellCheck={false} value={token} onChange={(event) => setToken(event.target.value)} maxLength={400} />
          <span className="hint">{t('delivery.token.replaceHint')}</span>
        </div>
        {error ? <div className="error-text small">{errorText(error)}</div> : null}
      </div>
    </Modal>
  );
}

function AddRepositoryDialog({ project, connections, onClose }: { project: { id: string }; connections: ConnectionView[]; onClose: () => void }) {
  const t = useTranslator();
  const format = useFormat();
  const errorText = useErrorText();
  const router = useRouter();
  const [connectionId, setConnectionId] = useState(connections[0]?.id ?? '');
  const [query, setQuery] = useState('');
  const [fullName, setFullName] = useState('');
  const [choices, setChoices] = useState<RepositoryChoice[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    if (!connectionId) return;
    let live = true;
    const timer = window.setTimeout(() => {
      availableRepositoriesAction(project.id, connectionId, query).then((result) => {
        if (!live) return;
        if ('error' in result) {
          setListError(result.error);
          setChoices([]);
        } else {
          setListError(null);
          setChoices(result.items);
        }
      });
    }, 300);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [project.id, connectionId, query]);

  const save = () =>
    start(async () => {
      setError(null);
      const result = await addRepositoryAction(project.id, connectionId, fullName);
      if ('error' in result) setError(result.error);
      else {
        router.refresh();
        onClose();
      }
    });

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={t('delivery.repo.addTitle')}
      footer={
        <div className="row">
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={pending || !fullName.trim() || !connectionId} onClick={save}>
            {pending ? <Icon name="refresh" size={14} className="spin" /> : <Icon name="plus" size={14} />}
            {t('delivery.repo.add')}
          </button>
        </div>
      }
    >
      <div className="form">
        {connections.length > 1 ? (
          <div className="field">
            <label className="label" htmlFor="repo-connection">
              {t('delivery.field.connection')}
            </label>
            <select id="repo-connection" className="select" value={connectionId} onChange={(event) => setConnectionId(event.target.value)}>
              {connections.map((connection) => (
                <option key={connection.id} value={connection.id}>
                  {connection.name} · {connection.login ?? connection.host}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        <div className="field">
          <FieldLabel htmlFor="repo-search" help={t('delivery.help.repoSearch')} helpLabel={t('delivery.help.aria')}>
            {t('delivery.repo.search')}
          </FieldLabel>
          <input id="repo-search" className="input" value={query} onChange={(event) => setQuery(event.target.value)} maxLength={100} placeholder={t('delivery.repo.searchPlaceholder')} />
        </div>
        <div className="delivery-picker" role="listbox" aria-label={t('delivery.repo.search')}>
          {choices === null ? (
            <div style={{ padding: 8 }}>
              <TableSkeleton rows={4} columns={2} />
            </div>
          ) : choices.length ? (
            choices.map((choice) => (
              <button key={choice.fullName} type="button" role="option" aria-selected={fullName === choice.fullName} className={`delivery-pick${fullName === choice.fullName ? ' is-on' : ''}`} onClick={() => setFullName(choice.fullName)}>
                <span className="row" style={{ gap: 6 }}>
                  <b className="small mono">{choice.fullName}</b>
                  {choice.private ? <Chip>{t('delivery.repo.private')}</Chip> : null}
                  {choice.archived ? <Chip tone="warn">{t('delivery.repo.archived')}</Chip> : null}
                </span>
                <span className="xs muted">
                  {choice.description ?? ''}
                  {choice.pushedAt ? ` · ${t('delivery.repo.pushed', { time: format.ago(new Date(choice.pushedAt)) })}` : ''}
                </span>
              </button>
            ))
          ) : (
            <div className="small muted" style={{ padding: 8 }}>
              {listError ? errorText(listError) : t('delivery.repo.none')}
            </div>
          )}
        </div>
        <div className="field">
          <FieldLabel htmlFor="repo-full" help={t('delivery.help.fullName')} helpLabel={t('delivery.help.aria')}>
            {t('delivery.field.fullName')}
          </FieldLabel>
          <input id="repo-full" className="input mono" value={fullName} onChange={(event) => setFullName(event.target.value)} maxLength={220} placeholder="acme/payments-api" />
        </div>
        {error ? <div className="error-text small">{errorText(error)}</div> : null}
      </div>
    </Modal>
  );
}

function LinkDialog({ project, repository, resources, link, onClose }: { project: { id: string }; repository: RepositoryView; resources: Resource[]; link: LinkView | null; onClose: () => void }) {
  const t = useTranslator();
  const errorText = useErrorText();
  const router = useRouter();
  const [resourceId, setResourceId] = useState(link?.resourceId ?? '');
  const [workflow, setWorkflow] = useState(link?.workflow ?? '');
  const [ref, setRef] = useState(link?.ref ?? '');
  const [tagPattern, setTagPattern] = useState(link?.tagPattern ?? '');
  const [environment, setEnvironment] = useState(link?.environment ?? '');
  const [paths, setPaths] = useState((link?.paths ?? []).join('\n'));
  const [inputs, setInputs] = useState(inputsText(link?.inputs ?? {}));
  const [options, setOptions] = useState<{ workflows: { name: string; path: string; active: boolean }[]; branches: string[]; tags: string[] } | null>(null);
  const [optionsError, setOptionsError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const helpLabel = t('delivery.help.aria');

  useEffect(() => {
    let live = true;
    repositoryOptionsAction(project.id, repository.id).then((result) => {
      if (!live) return;
      if ('error' in result) setOptionsError(result.error);
      else setOptions(result);
    });
    return () => {
      live = false;
    };
  }, [project.id, repository.id]);

  const taken = new Set(repository.links.filter((item) => item.id !== link?.id).map((item) => item.resourceId));
  const parsedInputs = parseInputs(inputs);
  const save = () =>
    start(async () => {
      setError(null);
      if (!parsedInputs) {
        setError('delivery.error.inputs');
        return;
      }
      const result = await saveLinkAction(
        project.id,
        {
          repositoryId: repository.id,
          resourceId,
          workflow,
          ref,
          tagPattern,
          environment,
          paths: paths
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean),
          inputs: parsedInputs,
        },
        link?.id,
      );
      if ('error' in result) setError(result.error);
      else {
        router.refresh();
        onClose();
      }
    });

  const workflowKnown = !workflow || !options || options.workflows.some((item) => item.path === workflow);

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={link ? t('delivery.link.editTitle', { repository: repository.fullName }) : t('delivery.link.addTitle', { repository: repository.fullName })}
      footer={
        <div className="row">
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={pending || !resourceId} onClick={save}>
            <Icon name="check" size={14} />
            {t('common.save')}
          </button>
        </div>
      }
    >
      <div className="form">
        <p className="small muted">{t('delivery.link.lede')}</p>
        <details className="delivery-gains">
          <summary className="small">{t('delivery.link.gains.title')}</summary>
          <ul className="delivery-help-list small">
            <li>{t('delivery.link.gains.timeline')}</li>
            <li>{t('delivery.link.gains.deploy')}</li>
            <li>{t('delivery.link.gains.regression')}</li>
            <li>{t('delivery.link.gains.pulls')}</li>
            <li>{t('delivery.link.gains.claude')}</li>
          </ul>
        </details>
        <div className="field">
          <FieldLabel htmlFor="link-resource" help={t('delivery.help.linkResource')} helpLabel={helpLabel}>
            {t('delivery.field.resource')}
          </FieldLabel>
          <select id="link-resource" className="select" value={resourceId} onChange={(event) => setResourceId(event.target.value)}>
            <option value="">{t('delivery.link.chooseResource')}</option>
            {resources.map((resource) => (
              <option key={resource.id} value={resource.id} disabled={taken.has(resource.id)}>
                {resource.name} · {resource.kind}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <FieldLabel htmlFor="link-workflow" help={t('delivery.help.linkWorkflow')} helpLabel={helpLabel}>
            {t('delivery.field.workflow')}
          </FieldLabel>
          {options && options.workflows.length ? (
            <select id="link-workflow" className="select mono" value={workflowKnown ? workflow : '__custom'} onChange={(event) => setWorkflow(event.target.value === '__custom' ? workflow : event.target.value)}>
              <option value="">{t('delivery.link.noWorkflow')}</option>
              {options.workflows.map((item) => (
                <option key={item.path} value={item.path}>
                  {item.name} · {workflowFile(item.path)}
                  {item.active ? '' : ` (${t('delivery.link.disabledWorkflow')})`}
                </option>
              ))}
              {!workflowKnown ? <option value="__custom">{workflow}</option> : null}
            </select>
          ) : (
            <input id="link-workflow" className="input mono" value={workflow} onChange={(event) => setWorkflow(event.target.value)} maxLength={300} placeholder=".github/workflows/deploy.yml" />
          )}
          {optionsError ? <span className="hint">{t('delivery.link.optionsFailed', { error: errorText(optionsError) })}</span> : null}
        </div>
        <div className="grid cols-2" style={{ gap: 'var(--space-3)' }}>
          <div className="field">
            <FieldLabel htmlFor="link-ref" help={t('delivery.help.linkRef')} helpLabel={helpLabel}>
              {t('delivery.field.ref')}
            </FieldLabel>
            {options ? (
              <select id="link-ref" className="select mono" value={ref} onChange={(event) => setRef(event.target.value)}>
                <option value="">{tagPattern.trim() ? t('delivery.link.tagsOnly') : t('delivery.link.defaultBranch', { branch: repository.defaultBranch ?? '—' })}</option>
                {[...new Set([ref, ...options.branches].filter(Boolean))].map((branch) => (
                  <option key={branch} value={branch}>
                    {branch}
                  </option>
                ))}
              </select>
            ) : (
              <input id="link-ref" className="input mono" value={ref} onChange={(event) => setRef(event.target.value)} maxLength={200} placeholder={repository.defaultBranch ?? 'main'} />
            )}
          </div>
          <div className="field">
            <FieldLabel htmlFor="link-env" help={t('delivery.help.linkEnvironment')} helpLabel={helpLabel}>
              {t('delivery.field.environment')}
            </FieldLabel>
            <input id="link-env" className="input mono" value={environment} onChange={(event) => setEnvironment(event.target.value)} maxLength={100} placeholder="production" />
          </div>
        </div>
        <div className="field">
          <FieldLabel htmlFor="link-tags" help={t('delivery.help.linkTagPattern')} helpLabel={helpLabel}>
            {t('delivery.field.tagPattern')}
          </FieldLabel>
          <input id="link-tags" className="input mono" value={tagPattern} onChange={(event) => setTagPattern(event.target.value)} maxLength={100} placeholder="v*" />
          {options && tagPattern.trim() ? (
            <span className="hint">
              {(() => {
                const matched = matchingTags(tagPattern.trim(), options.tags);
                return matched.length ? t('delivery.link.tagsMatched', { count: matched.length, sample: matched.slice(0, 3).join(', ') }) : t('delivery.link.tagsNone');
              })()}
            </span>
          ) : null}
        </div>
        <div className="field">
          <FieldLabel htmlFor="link-paths" help={t('delivery.help.linkPaths')} helpLabel={helpLabel}>
            {t('delivery.field.paths')}
          </FieldLabel>
          <textarea id="link-paths" className="input mono" rows={3} value={paths} onChange={(event) => setPaths(event.target.value)} maxLength={10000} placeholder={'services/payments/**\nlibs/billing/**'} />
        </div>
        <div className="field">
          <FieldLabel htmlFor="link-inputs" help={t('delivery.help.linkInputs')} helpLabel={helpLabel}>
            {t('delivery.field.inputs')}
          </FieldLabel>
          <textarea id="link-inputs" className="input mono" rows={3} value={inputs} onChange={(event) => setInputs(event.target.value)} maxLength={20000} placeholder={'environment=production\nimage_tag=latest'} />
          {!parsedInputs ? <span className="error-text xs">{t('delivery.error.inputs')}</span> : null}
        </div>
        {error ? <div className="error-text small">{errorText(error)}</div> : null}
      </div>
    </Modal>
  );
}

function ConnectionRow({ project, connection, canConfigure, onToken }: { project: { id: string }; connection: ConnectionView; canConfigure: boolean; onToken: () => void }) {
  const t = useTranslator();
  const format = useFormat();
  const errorText = useErrorText();
  const router = useRouter();
  const now = useNow();
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const expires = connection.expiresAt ? new Date(connection.expiresAt) : null;
  const soon = expires ? expires.getTime() - now < 14 * 86_400_000 : false;
  return (
    <li className="delivery-list-row">
      <Icon name="key" size={16} />
      <div className="stack" style={{ gap: 2, minWidth: 0 }}>
        <span className="row wrap" style={{ gap: 6 }}>
          <b className="small">{connection.name}</b>
          <Chip>{connection.host}</Chip>
          <Chip tone={connection.tokenKind === 'fine-grained' ? 'ok' : 'muted'}>{t(`delivery.tokenKind.${connection.tokenKind === 'fine-grained' ? 'fine' : connection.tokenKind === 'classic' ? 'classic' : 'other'}`)}</Chip>
          {expires ? <Chip tone={soon ? 'warn' : 'muted'}>{t('delivery.connection.expires', { date: format.dateTime(expires) })}</Chip> : null}
        </span>
        <span className="xs muted">
          {connection.login ? t('delivery.connection.as', { login: connection.login }) : ''}
          {' · '}
          {t('delivery.connection.repos', { count: connection.repositories })}
          {connection.scopes ? ` · ${t('delivery.connection.scopes', { scopes: connection.scopes })}` : ''}
        </span>
        {result ? <span className={result.ok ? 'xs ok-text' : 'xs error-text'}>{result.text}</span> : null}
      </div>
      {canConfigure ? (
        <div className="row wrap" style={{ gap: 6 }}>
          <ActionButton
            small
            icon="pulse"
            action={async () => {
              const outcome = await testConnectionAction(project.id, connection.id);
              setResult('error' in outcome ? { ok: false, text: errorText(outcome.error) } : { ok: true, text: t('delivery.connection.tested', { login: outcome.login }) });
            }}
          >
            {t('delivery.connection.test')}
          </ActionButton>
          <button type="button" className="btn btn-sm" onClick={onToken}>
            <Icon name="key" size={14} />
            {t('delivery.token.replace')}
          </button>
          <ConfirmButton
            small
            variant="danger"
            icon="trash"
            label={t('common.remove')}
            title={t('delivery.connection.removeTitle', { name: connection.name })}
            body={t('delivery.connection.removeBody', { count: connection.repositories })}
            confirmLabel={t('common.remove')}
            onConfirm={async () => {
              const outcome = await removeConnectionAction(project.id, connection.id);
              if ('error' in outcome) throw new Error(errorText(outcome.error));
              router.refresh();
            }}
          />
        </div>
      ) : null}
    </li>
  );
}

function RepositoryCard({ project, repository, canOperate, canConfigure, onLink }: { project: { id: string; slug: string }; repository: RepositoryView; canOperate: boolean; canConfigure: boolean; onLink: (link: LinkView | null) => void }) {
  const t = useTranslator();
  const format = useFormat();
  const errorText = useErrorText();
  const router = useRouter();
  return (
    <article className="delivery-repo">
      <header className="delivery-repo-head">
        <div className="stack" style={{ gap: 2, minWidth: 0 }}>
          <span className="row wrap" style={{ gap: 6 }}>
            <Icon name="code" size={16} />
            {repository.url ? (
              <a href={repository.url} target="_blank" rel="noreferrer" className="mono">
                <b>{repository.fullName}</b>
              </a>
            ) : (
              <b className="mono">{repository.fullName}</b>
            )}
            {repository.private ? <Chip>{t('delivery.repo.private')}</Chip> : null}
            {repository.lastRun ? <StateChip state={repository.lastRun.state} /> : null}
          </span>
          <span className="xs muted">
            {t('delivery.repo.meta', { branch: repository.defaultBranch ?? '—', connection: repository.connection.name })}
            {' · '}
            {repository.syncedAt ? t('delivery.repo.synced', { time: format.ago(repository.syncedAt) }) : t('delivery.repo.neverSynced')}
          </span>
          {repository.syncError ? <span className="xs error-text">{t('delivery.repo.syncError', { error: errorText(repository.syncError) })}</span> : null}
        </div>
        <div className="row wrap" style={{ gap: 6 }}>
          <ButtonLink small href={`/p/${project.slug}/delivery/workflow?repo=${repository.id}`} icon="code">
            {t('delivery.workflow.entry')}
          </ButtonLink>
          {canOperate ? (
            <ActionButton
              small
              icon="refresh"
              action={async () => {
                const outcome = await syncRepositoryAction(project.id, repository.id);
                if ('error' in outcome) throw new Error(errorText(outcome.error));
                router.refresh();
              }}
            >
              {t('delivery.repo.sync')}
            </ActionButton>
          ) : null}
          {canConfigure ? (
            <>
              <button type="button" className="btn btn-sm btn-primary" onClick={() => onLink(null)}>
                <Icon name="link" size={14} />
                {t('delivery.link.add')}
              </button>
              <ConfirmButton
                small
                variant="danger"
                icon="trash"
                label={t('common.remove')}
                title={t('delivery.repo.removeTitle', { repository: repository.fullName })}
                body={t('delivery.repo.removeBody')}
                confirmLabel={t('common.remove')}
                onConfirm={async () => {
                  const outcome = await removeRepositoryAction(project.id, repository.id);
                  if ('error' in outcome) throw new Error(errorText(outcome.error));
                  router.refresh();
                }}
              />
            </>
          ) : null}
        </div>
      </header>
      {repository.links.length ? (
        <div className="table-wrap">
          <table className="table compact">
            <thead>
              <tr>
                <th>{t('delivery.field.resource')}</th>
                <th>{t('delivery.field.workflow')}</th>
                <th>{t('delivery.field.ref')}</th>
                <th>{t('delivery.field.environment')}</th>
                <th>{t('delivery.field.paths')}</th>
                <th aria-label={t('delivery.field.actions')} />
              </tr>
            </thead>
            <tbody>
              {repository.links.map((link) => (
                <tr key={link.id}>
                  <td>
                    <b className="small">{link.resourceName}</b> <span className="xs faint">{link.resourceKind}</span>
                  </td>
                  <td className="mono xs">{link.workflow ? workflowFile(link.workflow) : <span className="faint">{t('delivery.link.noWorkflow')}</span>}</td>
                  <td className="mono xs">
                    {link.ref ?? (link.tagPattern ? null : <span className="faint">{t('delivery.link.defaultBranch', { branch: repository.defaultBranch ?? '—' })}</span>)}
                    {link.tagPattern ? <span className="faint">{link.ref ? ' · ' : ''}{t('delivery.link.tagCell', { pattern: link.tagPattern })}</span> : null}
                  </td>
                  <td className="mono xs">{link.environment ?? '—'}</td>
                  <td className="mono xs" title={link.paths.join('\n')}>
                    {link.paths.length ? (link.paths.length > 2 ? `${link.paths.slice(0, 2).join(', ')} +${link.paths.length - 2}` : link.paths.join(', ')) : <span className="faint">{t('delivery.link.allPaths')}</span>}
                  </td>
                  <td className="right">
                    {canConfigure ? (
                      <span className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
                        <button type="button" className="btn btn-sm btn-ghost" onClick={() => onLink(link)} title={t('common.edit')} aria-label={t('common.edit')}>
                          <Icon name="edit" size={14} />
                        </button>
                        <ConfirmButton
                          small
                          variant="ghost"
                          icon="trash"
                          label={t('common.remove')}
                          title={t('delivery.link.removeTitle', { resource: link.resourceName })}
                          body={t('delivery.link.removeBody')}
                          confirmLabel={t('common.remove')}
                          onConfirm={async () => {
                            const outcome = await deleteLinkAction(project.id, link.id);
                            if ('error' in outcome) throw new Error(errorText(outcome.error));
                            router.refresh();
                          }}
                        />
                      </span>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="small muted delivery-repo-empty">{t(canConfigure ? 'delivery.repo.noLinks' : 'delivery.repo.noLinksViewer')}</p>
      )}
    </article>
  );
}

export function RepositoriesView({
  project,
  connections,
  repositories,
  resources,
  canOperate,
  canConfigure,
}: {
  project: { id: string; slug: string };
  connections: ConnectionView[];
  repositories: RepositoryView[];
  resources: Resource[];
  canOperate: boolean;
  canConfigure: boolean;
}) {
  const t = useTranslator();
  const [connecting, setConnecting] = useState(false);
  const [tokenFor, setTokenFor] = useState<ConnectionView | null>(null);
  const [adding, setAdding] = useState(false);
  const [linking, setLinking] = useState<{ repository: RepositoryView; link: LinkView | null } | null>(null);

  return (
    <div className="stack-lg">
      <Panel
        title={t('delivery.connections.title')}
        icon="key"
        actions={
          canConfigure ? (
            <button type="button" className="btn btn-sm btn-primary" onClick={() => setConnecting(true)}>
              <Icon name="plus" size={14} />
              {t('delivery.connect.open')}
            </button>
          ) : undefined
        }
      >
        {connections.length ? (
          <ul className="delivery-list">
            {connections.map((connection) => (
              <ConnectionRow key={connection.id} project={project} connection={connection} canConfigure={canConfigure} onToken={() => setTokenFor(connection)} />
            ))}
          </ul>
        ) : (
          <div className="stack" style={{ gap: 8 }}>
            <p className="small muted">{t('delivery.connections.empty')}</p>
            <ol className="delivery-steps-guide small">
              <li>{t('delivery.connections.step1')}</li>
              <li>{t('delivery.connections.step2')}</li>
              <li>{t('delivery.connections.step3')}</li>
              <li>{t('delivery.connections.step4')}</li>
            </ol>
          </div>
        )}
      </Panel>

      <Panel
        title={t('delivery.repos.title', { count: repositories.length })}
        icon="code"
        actions={
          canConfigure ? (
            <button type="button" className="btn btn-sm btn-primary" disabled={!connections.length} title={connections.length ? undefined : t('delivery.repos.needConnection')} onClick={() => setAdding(true)}>
              <Icon name="plus" size={14} />
              {t('delivery.repo.add')}
            </button>
          ) : undefined
        }
      >
        {repositories.length ? (
          <div className="stack" style={{ gap: 'var(--space-3)' }}>
            {repositories.map((repository) => (
              <RepositoryCard key={repository.id} project={project} repository={repository} canOperate={canOperate} canConfigure={canConfigure} onLink={(link) => setLinking({ repository, link })} />
            ))}
            <p className="xs faint">{t('delivery.repos.cadence')}</p>
          </div>
        ) : (
          <Empty title={t('delivery.repos.emptyTitle')} body={t(connections.length ? 'delivery.repos.emptyBody' : 'delivery.repos.needConnection')} />
        )}
      </Panel>

      {connecting ? <ConnectDialog project={project} onClose={() => setConnecting(false)} /> : null}
      {tokenFor ? <TokenDialog project={project} connection={tokenFor} onClose={() => setTokenFor(null)} /> : null}
      {adding ? <AddRepositoryDialog project={project} connections={connections} onClose={() => setAdding(false)} /> : null}
      {linking ? <LinkDialog project={project} repository={linking.repository} resources={resources} link={linking.link} onClose={() => setLinking(null)} /> : null}
    </div>
  );
}
