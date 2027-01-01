'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import type { LintIssue, TemplateKey } from '@/core/delivery/workflows';
import { WORKFLOW_PATH, blockingIssues, lintWorkflow, workflowTemplate } from '@/core/delivery/workflows';
import type { HostTarget } from '@/core/hosts/target';
import { useAllowed } from '@/features/access/components/access-provider';
import { ModelPicker, useModelChoice, useModelPick } from '@/features/assistant/components/ask-claude';
import type { WorkflowFileItem } from '@/services/delivery/authoring';
import { useTranslator } from '@/shared/i18n/provider';
import type { MessageKey } from '@/shared/i18n/translate';
import type { LineMark } from '@/shared/ui/code-editor';
import { CodeEditor } from '@/shared/ui/code-editor';
import { HelpTip } from '@/shared/ui/help-tip';
import { Icon } from '@/shared/ui/icons';
import { InlineMarkdown } from '@/shared/ui/markdown';
import { ConfirmButton, Segmented } from '@/shared/ui/interactive';
import { ButtonLink, Chip, Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { draftWorkflowAction, saveWorkflowAction } from '../actions';
import { useErrorText } from './delivery-parts';
import { LineDiff } from './line-diff';
import { RunWorkflowDialog } from './run-workflow-dialog';
import { settled } from '@/features/assistant/deferred';
import { AttachField } from '@/features/claude-files/components/attach';
import { useAttachments } from '@/features/claude-files/use-attachments';
import { ClaudeTextarea } from '@/shared/ui/claude-text';

export interface StudioRepository {
  id: string;
  fullName: string;
  defaultBranch: string | null;
  url: string | null;
}

export interface StudioResource {
  id: string;
  name: string;
  kind: string;
  host: HostTarget;
  templates: TemplateKey[];
  linkedHere: boolean;
}

export interface StudioInitial {
  source: 'new' | 'file' | 'patch';
  path: string;
  content: string;
  original: string | null;
  note: string | null;
  runId: string | null;
}

interface Need {
  name: string;
  kind: 'secret' | 'variable';
  purpose: string | null;
}

type Saved = { mode: 'pull'; number: number; url: string | null; branch: string; linked: boolean } | { mode: 'direct'; sha: string; url: string | null; branch: string; linked: boolean };

const KNOWN_NEEDS = new Set(['GCP_WORKLOAD_IDENTITY_PROVIDER', 'GCP_SERVICE_ACCOUNT', 'ARTIFACT_REPOSITORY_URL', 'GKE_CLUSTER', 'GKE_LOCATION', 'KUBECONFIG', 'DEPLOY_SSH_KEY', 'DEPLOY_KNOWN_HOSTS', 'DEPLOY_HOST', 'DEPLOY_USER', 'COMPOSE_DIR', 'DEPLOY_COMMAND']);

const FALLBACK_TEMPLATES: TemplateKey[] = ['image', 'ssh', 'blank'];

function issueTone(level: LintIssue['level']): 'crit' | 'warn' | 'muted' {
  return level === 'error' ? 'crit' : level === 'warning' ? 'warn' : 'muted';
}

export function WorkflowStudio({
  project,
  repositories,
  repository,
  files,
  filesError,
  branches,
  resources,
  initial,
}: {
  project: { id: string; slug: string };
  repositories: StudioRepository[];
  repository: StudioRepository;
  files: WorkflowFileItem[];
  filesError: string | null;
  branches: string[];
  resources: StudioResource[];
  initial: StudioInitial;
}) {
  const allowed = useAllowed();
  const t = useTranslator();
  const router = useRouter();
  const errorText = useErrorText();
  const base = `/p/${project.slug}/delivery`;
  const studioHref = (query: Record<string, string | null>) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) if (value) params.set(key, value);
    const text = params.toString();
    return `${base}/workflow${text ? `?${text}` : ''}`;
  };

  const [running, setRunning] = useState(false);
  const [path, setPath] = useState(initial.path);
  const [content, setContent] = useState(initial.content);
  const [previous, setPrevious] = useState<string | null>(null);
  const [needs, setNeeds] = useState<Need[]>([]);
  const [draftInfo, setDraftInfo] = useState<{ summary: string; setup: string[]; warnings: string[]; model: string } | null>(null);
  const [resourceId, setResourceId] = useState(() => resources.find((item) => item.linkedHere)?.id ?? '');
  const resource = resources.find((item) => item.id === resourceId) ?? null;
  const templateKeys = resource ? resource.templates : FALLBACK_TEMPLATES;
  const [templateKey, setTemplateKey] = useState<TemplateKey | null>(null);
  const activeTemplate = templateKey && templateKeys.includes(templateKey) ? templateKey : templateKeys[0];
  const [name, setName] = useState('');
  const [request, setRequest] = useState('');
  const attachments = useAttachments('workflow', project.id);
  const choice = useModelChoice(project.id, 'workflows');
  const [pick, setPick] = useModelPick(choice);
  const [drafting, startDraft] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ line: number; nonce: number } | null>(null);
  const [view, setView] = useState<'edit' | 'diff'>('edit');
  const defaultBranch = repository.defaultBranch ?? branches[0] ?? 'main';
  const [branch, setBranch] = useState(defaultBranch);
  const [mode, setMode] = useState<'pull' | 'direct'>('pull');
  const [message, setMessage] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [link, setLink] = useState(() => resources.find((item) => item.linkedHere)?.id ?? '');
  const [saved, setSaved] = useState<Saved | null>(null);

  const existing = files.find((file) => file.path === path) ?? null;
  const original = initial.original ?? '';
  const issues = useMemo(() => lintWorkflow(content), [content]);
  const blocking = blockingIssues(issues);
  const pathValid = WORKFLOW_PATH.test(path);
  const marks = useMemo(() => {
    const map = new Map<number, LineMark>();
    for (const issue of issues) if (issue.line !== null && (issue.level !== 'info' || !map.has(issue.line))) map.set(issue.line, issue.level === 'error' ? 'error' : issue.level === 'warning' ? 'warning' : 'info');
    return map;
  }, [issues]);
  const verb = existing || initial.source !== 'new' ? 'update' : 'add';
  const effectiveMessage = message ?? (initial.source === 'patch' ? t('delivery.workflow.message.fix', { path }) : verb === 'update' ? t('delivery.workflow.message.update', { path }) : t('delivery.workflow.message.add', { path }));
  const unchanged = existing !== null && content === original && path === initial.path;
  const canSave = allowed('delivery.workflows.save') && pathValid && !blocking.length && Boolean(content.trim()) && Boolean(effectiveMessage.trim()) && !unchanged;

  const replace = (next: string) => {
    setPrevious(content);
    setContent(next);
    setSaved(null);
    setView('edit');
  };

  const applyTemplate = () => {
    const template = workflowTemplate(activeTemplate, { name: name.trim() || (resource ? `Deploy ${resource.name}` : 'Deploy'), branch: defaultBranch, host: resource?.host ?? { type: 'none' } });
    replace(template.content);
    if (initial.source === 'new' && !existing) setPath(template.path);
    setNeeds(template.needs.map((need) => ({ ...need, purpose: null })));
    setDraftInfo(null);
    if (resource) setLink(resource.id);
  };

  const draft = () => {
    setError(null);
    const editing = Boolean(content.trim()) && (initial.source !== 'new' || existing !== null || previous !== null);
    startDraft(async () => {
      const result = await draftWorkflowAction(project.id, { repositoryId: repository.id, request, path: editing && pathValid ? path : null, current: editing ? content : null, resourceId: resourceId || null, files: attachments.ids }, pick).then((first) => settled(first)).catch(() => ({
        error: 'delivery.workflow.error.draft',
      }));
      if ('error' in result) {
        setError(result.error);
        return;
      }
      replace(result.draft.content);
      if (!editing || !pathValid) setPath(result.draft.path);
      setNeeds(result.draft.needs.map((need) => ({ name: need.name, kind: need.kind, purpose: need.purpose })));
      setDraftInfo({ summary: result.draft.summary, setup: result.draft.setup, warnings: result.draft.warnings, model: result.model });
    });
  };

  const save = async () => {
    const result = await saveWorkflowAction(project.id, {
      repositoryId: repository.id,
      path,
      content,
      ...(branch === defaultBranch ? { baseSha: existing?.sha ?? null } : {}),
      branch,
      mode,
      message: effectiveMessage,
      title: title || effectiveMessage,
      body: body || (draftInfo ? draftInfo.summary : initial.note ?? ''),
      linkResourceId: link || null,
    });
    if ('error' in result) throw new Error(result.detail ? `${errorText(result.error)} — ${result.detail}` : errorText(result.error));
    setSaved(result);
    router.refresh();
  };

  const needText = (need: Need) => need.purpose ?? (KNOWN_NEEDS.has(need.name) ? t(`delivery.workflow.need.${need.name}` as MessageKey) : t('delivery.workflow.need.other'));
  const secretsUrl = repository.url ? `${repository.url.replace(/\/+$/, '')}/settings/secrets/actions` : null;
  const variablesUrl = repository.url ? `${repository.url.replace(/\/+$/, '')}/settings/variables/actions` : null;

  return (
    <div className="stack" style={{ gap: 16 }}>
      {initial.source === 'patch' ? (
        <Notice>
          <div className="stack" style={{ gap: 4 }}>
            <strong>{t('delivery.workflow.patchNotice')}</strong>
            {initial.note ? <span>{initial.note}</span> : null}
            {initial.runId ? (
              <Link href={`${base}?run=${initial.runId}`} className="xs">
                {t('delivery.workflow.backToRun')}
              </Link>
            ) : null}
          </div>
        </Notice>
      ) : null}
      {filesError ? <Notice tone="warn">{errorText(filesError)}</Notice> : null}
      <div className="workflow-studio">
        <div className="stack" style={{ gap: 16, minWidth: 0 }}>
          <Panel
            title={
              <span className="row" style={{ gap: 6 }}>
                {t('delivery.workflow.file')}
                <HelpTip label={t('delivery.help.aria')}>{t('delivery.workflow.fileHelp')}</HelpTip>
              </span>
            }
            icon="code"
            actions={
              <div className="row wrap" style={{ gap: 6 }}>
                {previous !== null ? (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => {
                      setContent(previous);
                      setPrevious(null);
                    }}
                  >
                    {t('delivery.workflow.undo')}
                  </button>
                ) : null}
                {initial.original !== null || existing ? (
                  <Segmented
                    value={view}
                    onChange={(value) => setView(value)}
                    options={[
                      { value: 'edit', label: t('delivery.workflow.view.edit') },
                      { value: 'diff', label: t('delivery.workflow.view.diff') },
                    ]}
                  />
                ) : null}
              </div>
            }
          >
            <div className="stack" style={{ gap: 10 }}>
              <div className="row wrap" style={{ gap: 8 }}>
                <input
                  className="input mono"
                  value={path}
                  onChange={(event) => setPath(event.target.value.trim())}
                  aria-label={t('delivery.workflow.path')}
                  placeholder=".github/workflows/deploy.yml"
                  style={{ flex: '1 1 320px' }}
                  readOnly={initial.source !== 'new'}
                />
                {existing ? <Chip tone="info">{t('delivery.workflow.existing')}</Chip> : <Chip tone="ok">{t('delivery.workflow.newFile')}</Chip>}
              </div>
              {!pathValid && path ? <div className="xs workflow-error">{t('delivery.workflow.error.path')}</div> : null}
              {initial.source === 'new' && existing && content !== original ? <Notice tone="warn">{t('delivery.workflow.overwrite', { path })}</Notice> : null}
              {view === 'diff' ? (
                <LineDiff before={original} after={content} />
              ) : (
                <CodeEditor value={content} onChange={(next) => { setContent(next); setSaved(null); }} marks={marks} focus={focus} label={t('delivery.workflow.editor')} minLines={18} maxLines={36} />
              )}
              <div className="xs faint">{t('delivery.workflow.editorKeys')}</div>
              {issues.length ? (
                <ul className="workflow-issues">
                  {issues.map((issue, index) => (
                    <li key={index}>
                      <Chip tone={issueTone(issue.level)}>{t(`delivery.workflow.level.${issue.level}` as MessageKey)}</Chip>
                      <span className="small">
                        {t(`delivery.workflow.lint.${issue.code}` as MessageKey)}
                        {issue.detail ? <span className="mono xs"> {issue.detail}</span> : null}
                      </span>
                      {issue.line !== null ? (
                        <button type="button" className="btn btn-sm btn-ghost" onClick={() => { setView('edit'); setFocus({ line: issue.line as number, nonce: Date.now() }); }}>
                          {t('delivery.workflow.goLine', { line: issue.line })}
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : content.trim() ? (
                <div className="row xs workflow-ok" style={{ gap: 4 }}>
                  <Icon name="check" size={13} />
                  {t('delivery.workflow.clean')}
                </div>
              ) : null}
            </div>
          </Panel>
          {needs.length ? (
            <Panel title={t('delivery.workflow.needs')} icon="key">
              <div className="stack" style={{ gap: 8 }}>
                <p className="small muted" style={{ margin: 0 }}>
                  {t('delivery.workflow.needsLede')}
                </p>
                <div className="table-wrap">
                  <table className="table">
                    <tbody>
                      {needs.map((need) => (
                        <tr key={`${need.kind}:${need.name}`}>
                          <td className="mono small">{need.name}</td>
                          <td>
                            <Chip tone={need.kind === 'secret' ? 'warn' : 'muted'}>{t(`delivery.workflow.kind.${need.kind}` as MessageKey)}</Chip>
                          </td>
                          <td className="small">{needText(need)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="row wrap" style={{ gap: 12 }}>
                  {secretsUrl ? (
                    <a className="xs" href={secretsUrl} target="_blank" rel="noreferrer">
                      {t('delivery.workflow.openSecrets')}
                    </a>
                  ) : null}
                  {variablesUrl ? (
                    <a className="xs" href={variablesUrl} target="_blank" rel="noreferrer">
                      {t('delivery.workflow.openVariables')}
                    </a>
                  ) : null}
                </div>
              </div>
            </Panel>
          ) : null}
        </div>
        <div className="stack" style={{ gap: 16, minWidth: 0 }}>
          <Panel title={t('delivery.workflow.start')} icon="rocket">
            <div className="stack" style={{ gap: 10 }}>
              {repositories.length > 1 ? (
                <label className="stack" style={{ gap: 4 }}>
                  <span className="xs muted">{t('delivery.workflow.repository')}</span>
                  <SelectBox className="select" value={repository.id} onChange={(event) => router.push(studioHref({ repo: event.target.value }))}>
                    {repositories.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.fullName}
                      </option>
                    ))}
                  </SelectBox>
                </label>
              ) : (
                <div className="small mono">{repository.fullName}</div>
              )}
              <div className="stack" style={{ gap: 4 }}>
                <span className="xs muted">{t('delivery.workflow.files', { count: files.length })}</span>
                <div className="workflow-files">
                  {files.map((file) => (
                    <Link key={file.path} href={studioHref({ repo: repository.id, path: file.path })} className={`workflow-file${file.path === path ? ' is-on' : ''}`}>
                      <Icon name="code" size={13} />
                      <span className="mono xs">{file.name}</span>
                    </Link>
                  ))}
                  <Link href={studioHref({ repo: repository.id })} className={`workflow-file${initial.source === 'new' ? ' is-on' : ''}`}>
                    <Icon name="plus" size={13} />
                    <span className="xs">{t('delivery.workflow.newWorkflow')}</span>
                  </Link>
                </div>
              </div>
              {allowed('delivery.runs.start') && initial.source === 'file' && WORKFLOW_PATH.test(initial.path) ? (
                <button type="button" className="btn btn-sm btn-primary" onClick={() => setRunning(true)}>
                  <Icon name="play" size={14} />
                  {t('delivery.workflow.run')}
                </button>
              ) : null}
              <div className="workflow-divider" />
              <span className="xs muted">{t('delivery.workflow.fromTemplate')}</span>
              <SelectBox className="select" value={resourceId} onChange={(event) => setResourceId(event.target.value)} aria-label={t('delivery.workflow.server')}>
                <option value="">{t('delivery.workflow.noServer')}</option>
                {resources.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                    {item.linkedHere ? ` · ${t('delivery.workflow.linked')}` : ''}
                  </option>
                ))}
              </SelectBox>
              <div className="delivery-picker" role="radiogroup" aria-label={t('delivery.workflow.template')}>
                {templateKeys.map((key) => (
                  <button key={key} type="button" role="radio" aria-checked={activeTemplate === key} className={`delivery-pick${activeTemplate === key ? ' is-on' : ''}`} onClick={() => setTemplateKey(key)}>
                    <span className="small">{t(`delivery.workflow.template.${key}.name` as MessageKey)}</span>
                    <span className="xs muted">{t(`delivery.workflow.template.${key}.hint` as MessageKey)}</span>
                  </button>
                ))}
              </div>
              <input className="input" value={name} onChange={(event) => setName(event.target.value)} placeholder={resource ? `Deploy ${resource.name}` : 'Deploy'} aria-label={t('delivery.workflow.name')} />
              <button type="button" className="btn btn-sm" onClick={applyTemplate}>
                <Icon name="layers" size={13} />
                {content.trim() ? t('delivery.workflow.replaceWithTemplate') : t('delivery.workflow.useTemplate')}
              </button>
            </div>
          </Panel>
          {allowed('delivery.workflows.draft') ? (
            <Panel title={t('delivery.workflow.claude')} icon="assistant">
              <div className="stack" style={{ gap: 10 }}>
                <p className="small muted" style={{ margin: 0 }}>
                  {content.trim() ? t('delivery.workflow.claudeEditLede') : t('delivery.workflow.claudeLede')}
                </p>
                <ClaudeTextarea className="textarea" rows={4} value={request} onChange={(event) => setRequest(event.target.value)} placeholder={content.trim() ? t('delivery.workflow.claudeEditPlaceholder') : t('delivery.workflow.claudePlaceholder')} />
                <AttachField attachments={attachments} disabled={drafting} hint={t('delivery.workflow.files')} />
                <div className="row wrap" style={{ gap: 8 }}>
                  <ModelPicker choice={choice} value={pick} onChange={setPick} />
                  <button type="button" className="btn btn-sm btn-primary" disabled={drafting || attachments.busy || request.trim().length < 3} onClick={draft}>
                    <Icon name={drafting ? 'refresh' : 'assistant'} size={13} className={drafting ? 'spin' : undefined} />
                    {content.trim() ? t('delivery.workflow.claudeEdit') : t('delivery.workflow.claudeWrite')}
                  </button>
                </div>
                {drafting ? <Notice>{t('delivery.workflow.claudeRunning')}</Notice> : null}
                {error ? <Notice tone="crit">{errorText(error)}</Notice> : null}
                {draftInfo ? (
                  <div className="stack" style={{ gap: 6 }}>
                    <p className="small" style={{ margin: 0 }}>
                      <InlineMarkdown text={draftInfo.summary} />
                    </p>
                    {draftInfo.setup.length ? (
                      <>
                        <span className="xs muted">{t('delivery.workflow.setup')}</span>
                        <ol className="delivery-steps-guide small">
                          {draftInfo.setup.map((item, index) => (
                            <li key={index}>{item}</li>
                          ))}
                        </ol>
                      </>
                    ) : null}
                    {draftInfo.warnings.length ? (
                      <Notice tone="warn">
                        <ul className="delivery-help-list">
                          {draftInfo.warnings.map((item, index) => (
                            <li key={index}>{item}</li>
                          ))}
                        </ul>
                      </Notice>
                    ) : null}
                    <span className="xs faint">{t('delivery.workflow.claudeModel', { model: draftInfo.model })}</span>
                  </div>
                ) : null}
              </div>
            </Panel>
          ) : null}
          <Panel title={t('delivery.workflow.save')} icon="upload">
            {allowed('delivery.workflows.save') ? (
              <div className="stack" style={{ gap: 10 }}>
                <Segmented
                  value={mode}
                  onChange={(value) => setMode(value)}
                  options={[
                    { value: 'pull', label: t('delivery.workflow.mode.pull') },
                    { value: 'direct', label: t('delivery.workflow.mode.direct') },
                  ]}
                />
                <p className="xs muted" style={{ margin: 0 }}>
                  {mode === 'pull' ? t('delivery.workflow.mode.pullHint', { branch }) : t('delivery.workflow.mode.directHint', { branch })}
                </p>
                <label className="stack" style={{ gap: 4 }}>
                  <span className="xs muted">{mode === 'pull' ? t('delivery.workflow.baseBranch') : t('delivery.workflow.branch')}</span>
                  <SelectBox className="select" value={branch} onChange={(event) => setBranch(event.target.value)}>
                    {(branches.length ? branches : [defaultBranch]).map((item) => (
                      <option key={item} value={item}>
                        {item}
                      </option>
                    ))}
                  </SelectBox>
                </label>
                <label className="stack" style={{ gap: 4 }}>
                  <span className="xs muted">{t('delivery.workflow.commitMessage')}</span>
                  <input className="input" value={effectiveMessage} onChange={(event) => setMessage(event.target.value)} maxLength={300} />
                </label>
                {mode === 'pull' ? (
                  <>
                    <label className="stack" style={{ gap: 4 }}>
                      <span className="xs muted">{t('delivery.workflow.pullTitle')}</span>
                      <input className="input" value={title} onChange={(event) => setTitle(event.target.value)} placeholder={effectiveMessage} maxLength={200} />
                    </label>
                    <label className="stack" style={{ gap: 4 }}>
                      <span className="xs muted">{t('delivery.workflow.pullBody')}</span>
                      <textarea className="textarea" rows={3} value={body} onChange={(event) => setBody(event.target.value)} placeholder={draftInfo?.summary ?? initial.note ?? ''} />
                    </label>
                  </>
                ) : null}
                <label className="stack" style={{ gap: 4 }}>
                  <span className="xs muted">{t('delivery.workflow.linkTo')}</span>
                  <SelectBox className="select" value={link} onChange={(event) => setLink(event.target.value)}>
                    <option value="">{t('delivery.workflow.noLink')}</option>
                    {resources.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </SelectBox>
                  <span className="xs faint">{t('delivery.workflow.linkHint')}</span>
                </label>
                {unchanged ? <div className="xs muted">{t('delivery.workflow.unchanged')}</div> : null}
                {blocking.length ? <div className="xs workflow-error">{t('delivery.workflow.blocked', { count: blocking.length })}</div> : null}
                <ConfirmButton
                  variant="primary"
                  icon={mode === 'pull' ? 'split' : 'upload'}
                  label={mode === 'pull' ? t('delivery.workflow.openPull') : t('delivery.workflow.commit')}
                  title={mode === 'pull' ? t('delivery.workflow.confirmPullTitle') : t('delivery.workflow.confirmCommitTitle')}
                  body={mode === 'pull' ? t('delivery.workflow.confirmPullBody', { path, branch, repository: repository.fullName }) : t('delivery.workflow.confirmCommitBody', { path, branch, repository: repository.fullName })}
                  confirmLabel={mode === 'pull' ? t('delivery.workflow.openPull') : t('delivery.workflow.commit')}
                  disabled={!canSave}
                  onConfirm={save}
                />
                {saved ? (
                  <Notice tone="ok">
                    <div className="stack" style={{ gap: 4 }}>
                      <strong>{saved.mode === 'pull' ? t('delivery.workflow.savedPull', { number: saved.number }) : t('delivery.workflow.savedCommit', { sha: saved.sha.slice(0, 7) })}</strong>
                      {saved.linked ? <span className="xs">{t('delivery.workflow.savedLinked')}</span> : null}
                      <div className="row wrap" style={{ gap: 10 }}>
                        {saved.mode === 'pull' ? (
                          <ButtonLink href={`${base}/pull/${repository.id}/${saved.number}`} small icon="split">
                            {t('delivery.workflow.openInPanel')}
                          </ButtonLink>
                        ) : null}
                        {saved.url ? (
                          <a className="xs" href={saved.url} target="_blank" rel="noreferrer">
                            {t('delivery.log.onGitHub')}
                          </a>
                        ) : null}
                      </div>
                    </div>
                  </Notice>
                ) : null}
              </div>
            ) : (
              <Notice>{t('delivery.workflow.needsConfigure')}</Notice>
            )}
          </Panel>
        </div>
      </div>
      {running ? (
        <RunWorkflowDialog
          project={project}
          repositories={repositories.map((item) => ({ id: item.id, fullName: item.fullName }))}
          initial={{ repositoryId: repository.id, workflow: initial.path, locked: true }}
          onClose={() => setRunning(false)}
          onStarted={(result) => {
            setRunning(false);
            router.push(result.runId ? `${base}?run=${result.runId}` : `${base}?filter=active`);
          }}
        />
      ) : null}
    </div>
  );
}
