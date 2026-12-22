'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition } from 'react';
import { MAX_DESIGN_PROMPT, MAX_DESIGN_REFERENCE, DESIGNED_ENTRY_MAX } from '@/core/bots/design';
import type { BotDraft, DraftField } from '@/core/bots/draft';
import { DRAFT_ACCESS, DRAFT_ACTIONS, MAX_DRAFT_TURNS, draftChanges, formOfDraft } from '@/core/bots/draft';
import type { Audience, BotPurpose, Grant, PresetRole } from '@/core/bots/model';
import { AUDIENCES, BOT_DESCRIPTION_MAX, BOT_MESSAGE_MAX, BOT_NAME_MAX, BOT_PERSONA_MAX, BOT_PURPOSES, KNOWLEDGE_TITLE_MAX, MAX_BOT_PROJECTS, ROLE_SCOPES } from '@/core/bots/model';
import { describeError } from '@/core/format/errors';
import { useTranslator } from '@/shared/i18n/provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { hasKey } from '@/shared/i18n/translate';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, Segmented } from '@/shared/ui/interactive';
import { Chip, Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import type { FormResult } from '@/features/settings/actions';
import { FormResultLine } from '@/features/settings/components/form-result';
import { draftBotAction, saveBotAction } from '../actions';
import { FIELD_LABEL } from './bot-bits';
import { BotBehaviourFields } from './bot-fields';

export interface DraftProjectOption {
  id: string;
  slug: string;
  name: string;
  open: boolean;
}

const EXAMPLES = ['support', 'team', 'meetings', 'reporter'] as const satisfies readonly BotPurpose[];
const TEXT_FILES = '.txt,.md,.markdown,.csv,.tsv,.json,.yaml,.yml,.html,.xml,text/*';

function ReferenceField({ value, disabled, onChange }: { value: string; disabled: boolean; onChange: (value: string) => void }) {
  const t = useTranslator();
  const format = useFormat();
  const input = useRef<HTMLInputElement | null>(null);
  const [problem, setProblem] = useState<MessageKey | null>(null);
  const read = async (file: File | undefined) => {
    if (!file) return;
    const text = await file.text().catch(() => null);
    if (input.current) input.current.value = '';
    if (text === null || text.includes('\0') || text.includes('\uFFFD')) return setProblem('bots.draft.fileUnreadable');
    const next = value.trim() ? `${value.trimEnd()}\n\n${text.trim()}` : text.trim();
    if (next.length > MAX_DESIGN_REFERENCE) return setProblem('bots.design.error.reference');
    setProblem(null);
    onChange(next);
  };
  return (
    <details className="bot-drafter-reference">
      <summary>
        {t('bots.draft.reference')}
        {value ? <Chip tone="accent">{t('bots.draft.referenceSize', { count: format.number(value.length) })}</Chip> : null}
      </summary>
      <div className="field">
        <textarea className="textarea mono" rows={6} maxLength={MAX_DESIGN_REFERENCE} value={value} disabled={disabled} aria-label={t('bots.draft.reference')} placeholder={t('bots.design.referencePlaceholder')} onChange={(event) => onChange(event.target.value)} />
        <div className="row wrap">
          <input ref={input} type="file" accept={TEXT_FILES} hidden onChange={(event) => void read(event.target.files?.[0])} />
          <button type="button" className="btn btn-sm" disabled={disabled} onClick={() => input.current?.click()}>
            <Icon name="upload" size={13} />
            {t('bots.draft.file')}
          </button>
          <span className="hint">{t('bots.design.referenceHint')}</span>
        </div>
        {problem ? <span className="error-text small">{t(problem)}</span> : null}
      </div>
    </details>
  );
}

function DraftProjects({ draft, projects, onChange }: { draft: BotDraft; projects: DraftProjectOption[]; onChange: (projects: BotDraft['projects']) => void }) {
  const t = useTranslator();
  const external = draft.audience === 'external';
  const rows = draft.projects.flatMap((item) => {
    const project = projects.find((option) => option.slug === item.slug);
    return project ? [{ ...item, project }] : [];
  });
  const rest = projects.filter((project) => !draft.projects.some((item) => item.slug === project.slug));
  return (
    <div className="stack">
      {rows.length ? (
        <ul className="bot-drafter-projects">
          {rows.map(({ project, access }) => (
            <li key={project.slug}>
              <div className="bot-drafter-project">
                <strong className="small trunc">{project.name}</strong>
                <span className="mono xs muted trunc">{project.slug}</span>
              </div>
              {external ? (
                <span className="small muted">{t('bots.access.externalScope')}</span>
              ) : (
                <SelectBox className="select" value={access} aria-label={t('bots.access.role')} onChange={(event) => onChange(draft.projects.map((item) => (item.slug === project.slug ? { ...item, access: event.target.value as PresetRole } : item)))}>
                  {DRAFT_ACCESS.map((value) => (
                    <option key={value} value={value}>
                      {t(`bots.role.${value}`)}
                    </option>
                  ))}
                </SelectBox>
              )}
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => onChange(draft.projects.filter((item) => item.slug !== project.slug))}>
                <Icon name="trash" size={13} />
                {t('bots.access.remove')}
              </button>
              <span className="hint">{external ? (project.open ? null : t('bots.draft.nothingPublic')) : t(`bots.role.${access}Hint`)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <span className="small muted">{t('bots.draft.noProjects')}</span>
      )}
      {rest.length && rows.length < MAX_BOT_PROJECTS ? (
        <SelectBox className="select" value="" aria-label={t('bots.access.add')} onChange={(event) => (event.target.value ? onChange([...draft.projects, { slug: event.target.value, access: external ? 'public' : 'observer' }]) : undefined)}>
          <option value="">{t('bots.access.add')}</option>
          {rest.map((project) => (
            <option key={project.id} value={project.slug}>
              {project.name}
            </option>
          ))}
        </SelectBox>
      ) : null}
    </div>
  );
}

function DraftKnowledge({ entries, onChange }: { entries: BotDraft['knowledge']; onChange: (entries: BotDraft['knowledge']) => void }) {
  const t = useTranslator();
  const format = useFormat();
  const change = (index: number, value: Partial<BotDraft['knowledge'][number]>) => onChange(entries.map((entry, at) => (at === index ? { ...entry, ...value } : entry)));
  if (!entries.length) return <span className="small muted">{t('bots.draft.noKnowledge')}</span>;
  return (
    <ul className="bot-design-list">
      {entries.map((entry, index) => (
        <li key={index} className="bot-design-row">
          <div className="row">
            <input className="input" style={{ flex: 1, minWidth: 0 }} value={entry.title} maxLength={KNOWLEDGE_TITLE_MAX} aria-label={t('bots.draft.entryTitle')} onChange={(event) => change(index, { title: event.target.value })} required />
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => onChange(entries.filter((_, at) => at !== index))}>
              <Icon name="trash" size={13} />
              {t('bots.access.remove')}
            </button>
          </div>
          <details className="bot-design-entry">
            <summary className="xs">{t('bots.design.showEntry', { count: format.number(entry.content.length) })}</summary>
            <textarea className="input" rows={6} value={entry.content} maxLength={DESIGNED_ENTRY_MAX} aria-label={entry.title} onChange={(event) => change(index, { content: event.target.value })} required />
          </details>
        </li>
      ))}
    </ul>
  );
}

export function BotDrafter({ projects, canGrant }: { projects: DraftProjectOption[]; canGrant: boolean }) {
  const t = useTranslator();
  const router = useRouter();
  const [prompt, setPrompt] = useState('');
  const [reference, setReference] = useState('');
  const [draft, setDraft] = useState<BotDraft | null>(null);
  const [earlier, setEarlier] = useState<string[]>([]);
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [more, setMore] = useState('');
  const [changed, setChanged] = useState<DraftField[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<FormResult | null>(null);
  const [running, startRun] = useTransition();
  const [creating, startCreate] = useTransition();
  const busy = running || creating;

  const examples: string[] = EXAMPLES.map((purpose) => t(`bots.draft.example.${purpose}`));
  const change = (value: Partial<BotDraft>) => {
    setResult(null);
    setDraft((current) => (current ? { ...current, ...value } : current));
  };
  const followUp = draft ? [...draft.questions.flatMap((question, index) => (answers[index]?.trim() ? [`${question}\n${answers[index].trim()}`] : [])), more.trim()].filter(Boolean).join('\n\n') : '';

  const send = (text: string, current: BotDraft | null) =>
    startRun(async () => {
      setError(null);
      setResult(null);
      try {
        const answer = await draftBotAction({ prompt: text, reference, earlier: current ? earlier : [], current });
        if ('error' in answer) return setError(answer.error);
        setDraft(answer.draft);
        setChanged(current ? draftChanges(current, answer.draft) : null);
        setEarlier((list) => [...(current ? list : []), text].filter(Boolean).slice(-MAX_DRAFT_TURNS));
        setAnswers({});
        setMore('');
      } catch (failed) {
        setError(describeError(failed));
      }
    });

  const create = () =>
    startCreate(async () => {
      if (!draft) return;
      const grants: Grant[] = canGrant
        ? draft.projects.flatMap((item) => {
            const project = projects.find((option) => option.slug === item.slug);
            const role = draft.audience === 'external' ? 'public' : item.access;
            return project ? [{ projectId: project.id, role, scopes: [...ROLE_SCOPES[role]], resources: [] }] : [];
          })
        : [];
      try {
        const saved = await saveBotAction(null, formOfDraft(draft), grants, draft.knowledge);
        setResult(saved);
        if (saved && 'ok' in saved && saved.id) router.push(`/bots/${saved.id}`);
      } catch (failed) {
        setResult({ error: 'bots.error.notCreated', detail: describeError(failed) });
      }
    });

  const restart = () => {
    setPrompt(earlier[0] ?? prompt);
    setDraft(null);
    setChanged(null);
    setEarlier([]);
    setAnswers({});
    setMore('');
    setError(null);
    setResult(null);
  };

  const problem = error ? <Notice tone="crit">{hasKey(error) ? t(error as MessageKey) : error}</Notice> : null;

  if (!draft) {
    return (
      <Panel title={t('bots.draft.ask')} icon="assistant">
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            send(prompt, null);
          }}
        >
          <div className="field">
            <textarea id="bot-drafter-prompt" className="input bot-drafter-prompt" rows={7} maxLength={MAX_DESIGN_PROMPT} value={prompt} disabled={busy} aria-label={t('bots.draft.ask')} placeholder={t('bots.design.promptPlaceholder')} onChange={(event) => setPrompt(event.target.value)} />
            <span className="hint">{t('bots.draft.askHint')}</span>
          </div>
          <div className="stack-xs">
            <span className="label">{t('bots.draft.examples')}</span>
            <div className="bot-presets bot-drafter-examples">
              {EXAMPLES.map((purpose, index) => (
                <button
                  key={purpose}
                  type="button"
                  className={`bot-preset${prompt === examples[index] ? ' is-on' : ''}`}
                  disabled={busy || (prompt.trim() !== '' && !examples.includes(prompt))}
                  onClick={() => setPrompt(examples[index])}
                >
                  <strong className="small">{t(`bots.purpose.${purpose}`)}</strong>
                  <span className="xs muted">{t(`bots.purpose.${purpose}Hint`)}</span>
                </button>
              ))}
            </div>
          </div>
          <ReferenceField value={reference} disabled={busy} onChange={setReference} />
          <div className="row wrap">
            <button type="submit" className="btn btn-primary" disabled={busy || (!prompt.trim() && !reference.trim())}>
              <Icon name={running ? 'refresh' : 'assistant'} size={16} className={running ? 'spin' : undefined} />
              {running ? t('bots.design.running') : t('bots.draft.run')}
            </button>
            <span className="hint">{running ? t('bots.draft.runningHint') : t('bots.draft.privacy')}</span>
          </div>
          {problem}
        </form>
      </Panel>
    );
  }

  const external = draft.audience === 'external';
  const channels = draft.channels.map((provider) => t(`bots.provider.${provider}`)).join(', ');
  const setAudience = (audience: Audience) => change(audience === 'external' ? { audience, actions: 'none', projects: draft.projects.map((item) => ({ ...item, access: 'public' })) } : { audience });

  return (
    <div className="bot-drafter">
      <form
        className="stack bot-drafter-main"
        onSubmit={(event) => {
          event.preventDefault();
          create();
        }}
      >
        <fieldset className="stack bot-drafter-fields" disabled={busy}>
          <Panel title={t('bots.identity.title')} icon="bot">
            <div className="form">
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="draft-name">{t('bots.field.name')}</label>
                  <input id="draft-name" className="input" value={draft.name} maxLength={BOT_NAME_MAX} onChange={(event) => change({ name: event.target.value })} required />
                </div>
                <div className="field">
                  <label htmlFor="draft-purpose">{t('bots.field.purpose')}</label>
                  <SelectBox id="draft-purpose" className="select" value={draft.purpose} onChange={(event) => change({ purpose: event.target.value as BotPurpose })}>
                    {BOT_PURPOSES.map((value) => (
                      <option key={value} value={value}>
                        {t(`bots.purpose.${value}`)}
                      </option>
                    ))}
                  </SelectBox>
                </div>
                <div className="field full">
                  <label htmlFor="draft-description">{t('bots.field.description')}</label>
                  <input id="draft-description" className="input" value={draft.description} maxLength={BOT_DESCRIPTION_MAX} onChange={(event) => change({ description: event.target.value })} />
                </div>
                <div className="field full">
                  <span className="label">{t('bots.field.audience')}</span>
                  <Segmented<Audience> value={draft.audience} onChange={setAudience} options={AUDIENCES.map((value) => ({ value, label: t(`bots.audience.${value}`) }))} />
                  <span className="hint">{t(`bots.audience.${draft.audience}Hint`)}</span>
                </div>
              </div>
              <div className="field">
                <label htmlFor="draft-persona">{t('bots.field.persona')}</label>
                <textarea id="draft-persona" className="input" rows={8} maxLength={BOT_PERSONA_MAX} value={draft.persona} onChange={(event) => change({ persona: event.target.value })} />
              </div>
              <div className="field">
                <label htmlFor="draft-greeting">{t('bots.field.greeting')}</label>
                <input id="draft-greeting" className="input" value={draft.greeting} maxLength={BOT_MESSAGE_MAX} onChange={(event) => change({ greeting: event.target.value })} placeholder={t('bots.field.greetingPlaceholder', { name: draft.name })} />
              </div>
            </div>
          </Panel>
          <Panel title={t('bots.draft.reading')} icon="shield">
            {canGrant ? <DraftProjects draft={draft} projects={projects} onChange={(next) => change({ projects: next })} /> : <span className="small muted">{t('bots.draft.noGrant')}</span>}
          </Panel>
          <Panel title={t('bots.behaviour.title')} icon="settings">
            <BotBehaviourFields
              config={draft}
              external={external}
              actions={DRAFT_ACTIONS}
              onChange={({ actions, ...rest }) => change({ ...rest, ...(actions && actions !== 'apply' ? { actions } : {}) })}
            />
          </Panel>
          <Panel title={t('bots.tab.knowledge')} icon="book">
            <div className="stack">
              {draft.knowledge.length ? <span className="small muted">{t('bots.draft.knowledgeHint')}</span> : null}
              <DraftKnowledge entries={draft.knowledge} onChange={(knowledge) => change({ knowledge })} />
            </div>
          </Panel>
        </fieldset>
        <div className="bot-drafter-bar">
          <div className="stack-xs">
            <Chip tone="info">{t('bots.draft.notCreated')}</Chip>
            <span className="xs muted">{channels ? t('bots.draft.channels', { list: channels }) : t('bots.draft.noChannels')}</span>
            <FormResultLine result={result} />
          </div>
          <div className="row">
            <ConfirmButton label={t('bots.draft.restart')} title={t('bots.draft.restartTitle')} body={t('bots.draft.restartBody')} confirmLabel={t('bots.draft.restart')} variant="ghost" disabled={busy} onConfirm={restart} />
            <button type="submit" className="btn btn-primary" disabled={busy || !draft.name.trim()}>
              <Icon name={creating ? 'refresh' : 'check'} size={15} className={creating ? 'spin' : undefined} />
              {t('bots.create')}
            </button>
          </div>
        </div>
      </form>
      <aside className="bot-drafter-side">
        <Panel title="Claude" icon="assistant">
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              send(followUp, draft);
            }}
          >
            {draft.summary ? <p className="small bot-drafter-summary">{draft.summary}</p> : null}
            {changed ? (
              <div className="row wrap bot-drafter-changed">
                <span className="xs muted">{t(changed.length ? 'bots.draft.changed' : 'bots.draft.unchanged')}</span>
                {changed.map((field) => (
                  <Chip key={field} tone="accent">
                    {t(FIELD_LABEL[field])}
                  </Chip>
                ))}
              </div>
            ) : null}
            {draft.questions.length ? (
              <div className="bot-drafter-questions">
                <span className="label">{t('bots.draft.questions')}</span>
                {draft.questions.map((question, index) => (
                  <label key={question} className="bot-drafter-question">
                    <span className="small">{question}</span>
                    <input className="input" value={answers[index] ?? ''} disabled={busy} placeholder={t('bots.draft.answer')} onChange={(event) => setAnswers((current) => ({ ...current, [index]: event.target.value }))} />
                  </label>
                ))}
              </div>
            ) : null}
            <div className="field">
              <label htmlFor="bot-drafter-more">{t('bots.draft.more')}</label>
              <textarea id="bot-drafter-more" className="input" rows={3} value={more} disabled={busy} placeholder={t('bots.draft.morePlaceholder')} onChange={(event) => setMore(event.target.value)} />
            </div>
            <ReferenceField value={reference} disabled={busy} onChange={setReference} />
            <button type="submit" className="btn" disabled={busy || !followUp || followUp.length > MAX_DESIGN_PROMPT}>
              <Icon name={running ? 'refresh' : 'assistant'} size={15} className={running ? 'spin' : undefined} />
              {running ? t('bots.design.running') : t('bots.draft.update')}
            </button>
            <span className="hint">{t(followUp.length > MAX_DESIGN_PROMPT ? 'bots.design.error.prompt' : 'bots.draft.updateHint')}</span>
            {problem}
          </form>
        </Panel>
      </aside>
    </div>
  );
}
