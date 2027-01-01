'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useEffectEvent, useMemo, useRef, useState, useTransition } from 'react';
import type { FlowDefinition, FlowForm, FlowView } from '@/core/botflow/model';
import { FLOW_NAME_MAX, stepById } from '@/core/botflow/model';
import type { FlowChanges } from '@/core/botflow/plan';
import { MAX_DESIGN_TURNS, flowChanges, relink } from '@/core/botflow/plan';
import type { OutsideMode } from '@/core/bots/model';
import { describeError } from '@/core/format/errors';
import type { DesignedFlow, FlowDesignResult } from '@/services/bots/flow-designer';
import type { Locale } from '@/shared/i18n/config';
import { useTranslator } from '@/shared/i18n/provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { InlineMarkdown } from '@/shared/ui/markdown';
import { Modal, Segmented } from '@/shared/ui/interactive';
import { Chip, Notice } from '@/shared/ui/primitives';
import { settled } from '@/features/assistant/deferred';
import type { Deferred } from '@/services/claude/deferred';
import type { Attachments } from '@/features/claude-files/use-attachments';
import { useAttachments } from '@/features/claude-files/use-attachments';
import { ClaudeTextarea, overLimit } from '@/shared/ui/claude-text';
import { ReferenceField } from '../components/reference-field';
import { createFlowsAction, designFlowsAction, saveFlowModeAction } from '../flow-actions';
import { errorText, stepName, worstLevel } from './bits';
import { FlowChecks } from './checks';
import { FlowOutline } from './outline';
import { StepPreview } from './preview';
import { Simulator } from './simulator';

export interface DesignBot {
  name: string;
  timeZone: string;
  outside: OutsideMode;
}

interface Material {
  reference: string;
  attachments: Attachments;
}

type Current = readonly { id: string; form: FlowForm }[];

export interface DesignRequestInput {
  prompt: string;
  reference: string;
  earlier: string[];
  current: { id: string; form: FlowForm }[];
  files: string[];
}

export interface DesignSession {
  brief: string;
  design: FlowDesignResult | null;
  earlier: string[];
  stale: boolean;
  ask: (input: DesignRequestInput) => Promise<Deferred<FlowDesignResult | { error: string }>>;
}

const EXAMPLES = ['menu', 'order', 'booking', 'campaign'] as const;
const NO_REACH: Record<string, number> = {};

function useDesign(botId: string, only: boolean, session?: DesignSession) {
  const [design, setDesign] = useState<FlowDesignResult | null>(session?.design ?? null);
  const [earlier, setEarlier] = useState<string[]>(session?.earlier ?? []);
  const [error, setError] = useState<string | null>(null);
  const [since, setSince] = useState(0);
  const [running, start] = useTransition();
  const run = (prompt: string, material: Material, current: Current, done: () => void) => {
    const before = design ? earlier : [];
    setSince(Date.now());
    setError(null);
    start(async () => {
      try {
        const input = { prompt, reference: material.reference, earlier: before, current: current.map(({ id, form }) => ({ id, form })), files: material.attachments.ids };
        const answer = await settled(await (session ? session.ask(input) : designFlowsAction(botId, { ...input, only })));
        if ('error' in answer) {
          setError(answer.error);
          return;
        }
        setDesign(answer);
        setEarlier([...before, prompt || material.attachments.files.map((file) => file.name).join(', ')].filter(Boolean).slice(-MAX_DESIGN_TURNS));
        done();
      } catch (failed) {
        setError(describeError(failed));
      }
    });
  };
  const rename = (id: string, name: string) => setDesign((value) => (value ? { ...value, flows: value.flows.map((flow) => (flow.id === id ? { ...flow, form: { ...flow.form, name } } : flow)) } : value));
  const restart = () => {
    setDesign(null);
    setEarlier([]);
    setError(null);
  };
  return { design, error, running, since, run, rename, restart, setError };
}

function useFirstRun(session: DesignSession | undefined, problem: string | null, run: (prompt: string) => void) {
  const started = useRef(false);
  const begin = useEffectEvent(() => {
    if (!session || session.design || session.stale || problem || started.current) return;
    started.current = true;
    run(session.brief);
  });
  useEffect(() => begin(), []);
}

function Stale({ session }: { session: DesignSession | undefined }) {
  const t = useTranslator();
  return session?.stale ? <Notice tone="warn">{t('bots.advisor.flow.stale')}</Notice> : null;
}

function Working({ since, document }: { since: number; document: boolean }) {
  const t = useTranslator();
  const format = useFormat();
  const [now, setNow] = useState(since);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="bf-working" role="status">
      <span className="bf-working-icon">
        <Icon name="assistant" size={24} />
      </span>
      <b>{t('botflow.claude.working')}</b>
      <p className="small muted">{t(document ? 'botflow.claude.workingDocument' : 'botflow.claude.workingText')}</p>
      <span className="xs faint mono">{format.duration(Math.max(0, Math.round((now - since) / 1000)))}</span>
    </div>
  );
}

function Problem({ problem }: { problem: string }) {
  const t = useTranslator();
  return (
    <Notice tone="warn">
      {errorText(t, problem)} <Link href="/settings?tab=assistant">{t('bots.draft.setUp')}</Link>
    </Notice>
  );
}

function AskForm({ id, prompt, material, busy, placeholder, hint, examples, submit, onPrompt, onReference, onSubmit }: { id: string; prompt: string; material: Material; busy: boolean; placeholder: string; hint: string; examples: boolean; submit: string; onPrompt: (value: string) => void; onReference: (value: string) => void; onSubmit: () => void }) {
  const t = useTranslator();
  const texts = EXAMPLES.map((key) => t(`botflow.claude.sample.${key}.text`));
  const ready = !material.attachments.busy && !overLimit(prompt, material.reference) && Boolean(prompt.trim() || material.reference.trim() || material.attachments.ids.length);
  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready && !busy) onSubmit();
      }}
    >
      <div className="field">
        <label htmlFor={id}>{t('botflow.claude.prompt')}</label>
        <ClaudeTextarea id={id} className="textarea is-text bf-design-prompt" rows={7} value={prompt} placeholder={placeholder} disabled={busy} onChange={(event) => onPrompt(event.target.value)} />
        <span className="hint">{hint}</span>
      </div>
      {examples ? (
        <div className="stack-xs">
          <span className="label">{t('botflow.claude.samples')}</span>
          <div className="bf-samples">
            {EXAMPLES.map((key, index) => (
              <button key={key} type="button" className={cn('bf-sample', prompt === texts[index] && 'is-on')} disabled={busy || (prompt.trim() !== '' && !texts.includes(prompt))} onClick={() => onPrompt(texts[index])}>
                <strong>{t(`botflow.claude.sample.${key}.title`)}</strong>
                <small>{texts[index]}</small>
              </button>
            ))}
          </div>
        </div>
      ) : null}
      <ReferenceField value={material.reference} disabled={busy} hint={t('botflow.claude.material')} onChange={onReference} attachments={material.attachments} />
      <div className="row wrap">
        <button type="submit" className="btn btn-primary" disabled={busy || !ready}>
          <Icon name="assistant" size={15} />
          {submit}
        </button>
        <span className="hint">{t('botflow.claude.privacy')}</span>
      </div>
    </form>
  );
}

function FollowUp({ questions, material, busy, onReference, onSubmit }: { questions: readonly string[]; material: Material; busy: boolean; onReference: (value: string) => void; onSubmit: (prompt: string) => void }) {
  const t = useTranslator();
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [more, setMore] = useState('');
  const text = [...questions.flatMap((question, index) => (answers[index]?.trim() ? [`${question}\n${answers[index].trim()}`] : [])), more.trim()].filter(Boolean).join('\n\n');
  return (
    <form
      className="stack bf-follow"
      onSubmit={(event) => {
        event.preventDefault();
        if (text || material.attachments.ids.length) onSubmit(text);
      }}
    >
      {questions.length ? (
        <div className="bf-asks">
          <b>{t('botflow.claude.questions')}</b>
          <ol>
            {questions.map((question, index) => (
              <li key={index}>
                <label htmlFor={`bf-ask-${index}`}>{question}</label>
                <input id={`bf-ask-${index}`} className="input input-sm" value={answers[index] ?? ''} disabled={busy} placeholder={t('botflow.claude.answer')} onChange={(event) => setAnswers({ ...answers, [index]: event.target.value })} />
              </li>
            ))}
          </ol>
        </div>
      ) : null}
      <div className="field">
        <label htmlFor="bf-more">{t('botflow.claude.more')}</label>
        <ClaudeTextarea id="bf-more" className="textarea is-text" rows={3} value={more} disabled={busy} placeholder={t('botflow.claude.moreHint')} onChange={(event) => setMore(event.target.value)} />
      </div>
      <ReferenceField value={material.reference} disabled={busy} hint={t('botflow.claude.material')} onChange={onReference} attachments={material.attachments} />
      <button type="submit" className="btn" disabled={busy || material.attachments.busy || overLimit(text, material.reference) || (!text && !material.attachments.ids.length)}>
        <Icon name="assistant" size={15} />
        {t('botflow.claude.again')}
      </button>
    </form>
  );
}

function DesignedFlowView({ flow, all, botId, bot, locale, marks, onRename }: { flow: DesignedFlow; all: readonly DesignedFlow[]; botId: string; bot: DesignBot; locale: Locale; marks?: ReadonlyMap<string, 'added' | 'changed'>; onRename?: (name: string) => void }) {
  const t = useTranslator();
  const format = useFormat();
  const [view, setView] = useState<'steps' | 'try' | 'checks'>('steps');
  const [open, setOpen] = useState<string | null>(null);
  const views = useMemo<FlowView[]>(() => all.map((item) => ({ id: item.id, name: item.form.name, description: item.form.description, definition: item.form.definition })), [all]);
  const names = useMemo(() => new Map(views.map((item) => [item.id, item.name])), [views]);
  const linked = useMemo(() => views.filter((item) => item.id !== flow.id), [views, flow.id]);
  const levels = useMemo(() => worstLevel(flow.issues), [flow.issues]);
  const self = views.find((item) => item.id === flow.id) as FlowView;
  const { definition } = flow.form;
  const problems = flow.issues.filter((issue) => issue.level !== 'info').length;
  return (
    <section className="bf-designed">
      {onRename ? <input className="input bf-designed-name" value={flow.form.name} maxLength={FLOW_NAME_MAX} aria-label={t('botflow.settings.name')} onChange={(event) => onRename(event.target.value)} /> : null}
      {flow.form.description ? <p className="small muted">{flow.form.description}</p> : null}
      {definition.settings.words.length ? (
        <div className="bf-flow-words">
          <span className="faint xs">{t('botflow.list.startsWith')}</span>
          {definition.settings.words.map((word) => (
            <span key={word} className="bf-word is-plain">
              {word}
            </span>
          ))}
        </div>
      ) : null}
      <Segmented<'steps' | 'try' | 'checks'>
        value={view}
        onChange={setView}
        options={[
          { value: 'steps', label: `${t('botflow.list.steps')} · ${format.number(definition.steps.length)}` },
          { value: 'try', label: t('botflow.tab.try') },
          { value: 'checks', label: problems ? `${t('botflow.tab.checks')} · ${format.number(problems)}` : t('botflow.tab.checks') },
        ]}
      />
      {view === 'steps' ? (
        <FlowOutline
          definition={definition}
          flows={names}
          selected={open}
          current={null}
          levels={levels}
          reach={NO_REACH}
          started={0}
          marks={marks}
          detail={(step) => <StepPreview step={step} flow={self} bot={bot} locale={locale} />}
          onSelect={(id) => setOpen((value) => (value === id ? null : id))}
        />
      ) : view === 'try' ? (
        <Simulator key={flow.id} botId={botId} flow={self} linked={linked} bot={bot} locale={locale} />
      ) : (
        <FlowChecks issues={flow.issues} definition={definition} onOpen={(step) => (setOpen(step), setView('steps'))} />
      )}
    </section>
  );
}

function ChangeList({ before, after, changes }: { before: FlowDefinition; after: FlowDefinition; changes: FlowChanges }) {
  const t = useTranslator();
  const nameIn = (definition: FlowDefinition, id: string) => {
    const step = stepById(definition, id);
    return step ? stepName(step, t) : id;
  };
  const rows: { key: 'added' | 'changed' | 'removed'; tone: 'ok' | 'info' | 'crit'; names: string[] }[] = [
    { key: 'added', tone: 'ok', names: changes.added.map((id) => nameIn(after, id)) },
    { key: 'changed', tone: 'info', names: changes.changed.map((id) => nameIn(after, id)) },
    { key: 'removed', tone: 'crit', names: changes.removed.map((id) => nameIn(before, id)) },
  ];
  const shown = rows.filter((row) => row.names.length);
  if (!shown.length && !changes.settings) return <Notice>{t('botflow.claude.same')}</Notice>;
  return (
    <ul className="bf-changes">
      {shown.map((row) => (
        <li key={row.key}>
          <Chip tone={row.tone}>{t(`botflow.claude.count.${row.key}`, { count: row.names.length })}</Chip>
          <span className="small">{row.names.join(', ')}</span>
        </li>
      ))}
      {changes.settings ? (
        <li>
          <Chip tone="muted">{t('botflow.claude.settingsChanged')}</Chip>
        </li>
      ) : null}
    </ul>
  );
}

export function ClaudeFlows({ botId, bot, mode, problem, locale, session, onCreated, onClose }: { botId: string; bot: DesignBot; mode: { outside: OutsideMode; flowIntro: string; timeZone: string }; problem: string | null; locale: Locale; session?: DesignSession; onCreated?: (made: { id: string; name: string }[]) => Promise<void>; onClose: () => void }) {
  const t = useTranslator();
  const router = useRouter();
  const { design, error, running, since, run, rename, restart, setError } = useDesign(botId, false, session);
  const [prompt, setPrompt] = useState(session?.brief ?? '');
  const [reference, setReference] = useState('');
  const attachments = useAttachments('bots', null);
  const material = { reference, attachments };
  const [picked, setPicked] = useState<string | null>(null);
  const [follow, setFollow] = useState(0);
  const [outside, setOutside] = useState(true);
  const [creating, startCreate] = useTransition();
  const flow = design?.flows.find((item) => item.id === picked) ?? design?.flows[0] ?? null;
  const suggested = design && design.outside !== 'keep' && design.outside !== mode.outside ? design.outside : null;
  useFirstRun(session, problem, (brief) => run(brief, material, [], () => setPicked(null)));

  const create = () => {
    if (!design) return;
    setError(null);
    startCreate(async () => {
      const ids = new Map(design.flows.map((item, index) => [item.id, `#${index + 1}`]));
      const flows = design.flows.map((item) => ({ ...item.form, name: item.form.name.trim() || t('botflow.claude.unnamed'), definition: relink(item.form.definition, ids) }));
      const made = await createFlowsAction(botId, { source: 'claude', flows });
      if ('error' in made) {
        setError(made.error);
        return;
      }
      if (suggested && outside) await saveFlowModeAction(botId, { ...mode, outside: suggested });
      if (onCreated) {
        await onCreated(made.ids.map((id, index) => ({ id, name: flows[index]?.name ?? '' })));
        return;
      }
      if (made.ids.length === 1) {
        router.push(`/bots/${botId}/flows/${made.ids[0]}`);
        return;
      }
      router.refresh();
      onClose();
    });
  };

  return (
    <Modal
      open
      size="xl"
      className={cn('bf-claude', design && 'is-wide')}
      title={t('botflow.claude.title')}
      onClose={running || creating ? () => undefined : onClose}
      footer={
        design && !running ? (
          <>
            <button type="button" className="btn btn-ghost" disabled={creating} onClick={() => (restart(), setPicked(null))}>
              {t('botflow.claude.restart')}
            </button>
            <button type="button" className="btn btn-primary" disabled={creating || !design.flows.length} onClick={create}>
              {creating ? <Icon name="refresh" size={15} className="spin" /> : <Icon name="check" size={15} />}
              {t('botflow.claude.create', { count: design.flows.length })}
            </button>
          </>
        ) : (
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
        )
      }
    >
      <div className="stack">
        {problem ? <Problem problem={problem} /> : null}
        {design ? null : <Stale session={session} />}
        {error ? <Notice tone="crit">{errorText(t, error)}</Notice> : null}
        {running ? (
          <Working since={since} document={Boolean(attachments.ids.length || reference.length > 4000)} />
        ) : !design || !flow ? (
          <AskForm id="bf-design-prompt" prompt={prompt} material={material} busy={running} placeholder={t('botflow.claude.placeholder')} hint={t('botflow.claude.promptHint')} examples submit={t('botflow.claude.run')} onPrompt={setPrompt} onReference={setReference} onSubmit={() => run(prompt.trim(), material, [], () => setPicked(null))} />
        ) : (
          <div className="bf-design">
            <div className="bf-design-side">
              <Notice><InlineMarkdown text={design.summary || t('botflow.claude.ready')} /></Notice>
              <ul className="bf-design-list">
                {design.flows.map((item) => {
                  const errors = item.issues.filter((issue) => issue.level === 'error').length;
                  return (
                    <li key={item.id}>
                      <button type="button" className={cn('bf-design-item', item.id === flow.id && 'is-on')} aria-pressed={item.id === flow.id} onClick={() => setPicked(item.id)}>
                        <Icon name="split" size={15} />
                        <span className="trunc">{item.form.name || t('botflow.claude.unnamed')}</span>
                        {errors ? <Chip tone="crit">{errors}</Chip> : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
              {suggested ? (
                <label className="check bf-check">
                  <input type="checkbox" checked={outside} onChange={(event) => setOutside(event.target.checked)} />
                  <span>
                    {t(`botflow.claude.outside.${suggested}` as MessageKey)}
                    <small>{t('botflow.claude.outsideHint')}</small>
                  </span>
                </label>
              ) : null}
              <FollowUp
                key={follow}
                questions={design.questions}
                material={material}
                busy={creating}
                onReference={setReference}
                onSubmit={(text) => run(text, material, design.flows, () => setFollow((value) => value + 1))}
              />
            </div>
            <DesignedFlowView key={flow.id} flow={flow} all={design.flows} botId={botId} bot={bot} locale={locale} onRename={(name) => rename(flow.id, name)} />
          </div>
        )}
      </div>
    </Modal>
  );
}

export function ClaudeEdit({ botId, flowId, form, bot, problem, locale, session, onApply, onClose }: { botId: string; flowId: string; form: FlowForm; bot: DesignBot; problem: string | null; locale: Locale; session?: DesignSession; onApply: (next: FlowForm) => void | Promise<string | null>; onClose: () => void }) {
  const t = useTranslator();
  const { design, error, running, since, run, restart, setError } = useDesign(botId, true, session);
  const [prompt, setPrompt] = useState(session?.brief ?? '');
  const [applying, startApply] = useTransition();
  const [reference, setReference] = useState('');
  const attachments = useAttachments('bots', null);
  const material = { reference, attachments };
  const [follow, setFollow] = useState(0);
  const named = { ...form, name: form.name.trim() || t('botflow.claude.unnamed') };
  const flow = design?.flows[0] ?? null;
  const changes = useMemo(() => (flow ? flowChanges(form, flow.form) : null), [flow, form]);
  const marks = useMemo(() => new Map<string, 'added' | 'changed'>([...(changes?.added.map((id) => [id, 'added'] as const) ?? []), ...(changes?.changed.map((id) => [id, 'changed'] as const) ?? [])]), [changes]);
  const same = !changes || (!changes.added.length && !changes.changed.length && !changes.removed.length && !changes.settings);
  useFirstRun(session, problem, (brief) => run(brief, material, [{ id: flowId, form: named }], () => undefined));
  const apply = (next: FlowForm) =>
    startApply(async () => {
      setError(null);
      const failed = await onApply(next);
      if (failed) setError(failed);
    });

  return (
    <Modal
      open
      size="xl"
      className={cn('bf-claude', design && 'is-wide')}
      title={t('botflow.claude.change')}
      onClose={running || applying ? () => undefined : onClose}
      footer={
        flow && !running ? (
          <>
            <button type="button" className="btn btn-ghost" disabled={applying} onClick={restart}>
              {t('botflow.claude.restart')}
            </button>
            <button type="button" className="btn btn-primary" disabled={same || applying} onClick={() => apply(flow.form)}>
              <Icon name={applying ? 'refresh' : 'check'} size={15} className={applying ? 'spin' : undefined} />
              {t('botflow.claude.apply')}
            </button>
          </>
        ) : (
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
        )
      }
    >
      <div className="stack">
        {problem ? <Problem problem={problem} /> : null}
        {design ? null : <Stale session={session} />}
        {error ? <Notice tone="crit">{errorText(t, error)}</Notice> : null}
        {running ? (
          <Working since={since} document={Boolean(attachments.ids.length || reference.length > 4000)} />
        ) : !design || !flow || !changes ? (
          <AskForm id="bf-change-prompt" prompt={prompt} material={material} busy={running} placeholder={t('botflow.claude.changePlaceholder')} hint={t('botflow.claude.changeHint')} examples={false} submit={t('botflow.claude.runChange')} onPrompt={setPrompt} onReference={setReference} onSubmit={() => run(prompt.trim(), material, [{ id: flowId, form: named }], () => undefined)} />
        ) : (
          <div className="bf-design">
            <div className="bf-design-side">
              {design.summary ? <Notice><InlineMarkdown text={design.summary} /></Notice> : null}
              <ChangeList before={form.definition} after={flow.form.definition} changes={changes} />
              <FollowUp key={follow} questions={design.questions} material={material} busy={applying} onReference={setReference} onSubmit={(text) => run(text, material, [{ id: flowId, form: flow.form }], () => setFollow((value) => value + 1))} />
            </div>
            <DesignedFlowView flow={flow} all={design.flows} botId={botId} bot={bot} locale={locale} marks={marks} />
          </div>
        )}
      </div>
    </Modal>
  );
}
