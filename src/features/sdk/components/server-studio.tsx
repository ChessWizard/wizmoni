'use client';

import type { ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ProgramPlan } from '@/core/sdk/design';
import { serverTechnology } from '@/core/sdk/design';
import type { ServerTechnology } from '@/core/sdk/integrate';
import { PLACEHOLDERS, SERVER_TECHNOLOGIES, languageOfFile } from '@/core/sdk/integrate';
import { writeZip } from '@/core/sdk/zip';
import type { Effect, SdkOperation, SdkSnippet, ServerPart } from '@/core/sdk/manifest';
import { languageIn, said } from '@/core/sdk/manifest';
import type { Showing, ToldRequest } from '@/core/sdk/protocol';
import type { Settings } from '@/core/sdk/settings';
import { missingFields, startValues } from '@/core/sdk/settings';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { saidText } from '@/shared/i18n/translate';
import { cn } from '@/shared/lib/cn';
import { downloadBlob, downloadText } from '@/shared/lib/download';
import { useFormat } from '@/shared/lib/format';
import { useShownTheme } from '@/shared/lib/theme';
import { useSettled } from '@/shared/lib/use-settled';
import { DownloadMenu } from '@/shared/ui/download-menu';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, Modal, Segmented } from '@/shared/ui/interactive';
import type { Tone } from '@/shared/ui/primitives';
import { Chip, Notice } from '@/shared/ui/primitives';
import { CodeBlock } from '@/shared/ui/rich/code-block';
import { useAppearance } from '@/features/appearance/components/appearance-provider';
import { usePhoneLook } from '@/features/bots/try/look';
import { PhoneMenu } from '@/features/bots/try/phone-menu';
import { planProgramAction } from '../actions';
import type { StudioProps } from '../lib/bench';
import { aboutBot, likeBot } from '../lib/bench';
import type { CallUse } from '../lib/integration';
import { integrationOf } from '../lib/integration';
import type { Applied, Asking, Turn } from '../lib/use-claude';
import { useClaude } from '../lib/use-claude';
import type { Answer } from '../lib/use-call';
import { callOf, useCall } from '../lib/use-call';
import { consoleTypeface } from '../lib/typeface';
import { useLabSession } from '../lib/use-session';
import { ClaudePanel } from './claude-panel';
import { FileViewer } from './file-viewer';
import { IntegrationModal } from './integration-modal';
import { useMayLive } from './live-switch';
import { Json } from './log';
import { CallField } from './option-field';
import type { Pane } from './shell';
import { StudioShell, UndoButtons } from './shell';
import { LanguagePicker, Stage } from './stage';
import { TechMark } from './tech-mark';

type Side = 'call' | 'claude';

const EFFECT: Record<Effect, { tone: Tone; icon: IconName }> = { read: { tone: 'muted', icon: 'eye' }, write: { tone: 'warn', icon: 'edit' }, send: { tone: 'accent', icon: 'send' } };
const SPOKEN = [{ code: 'en', name: 'English', texts: {} }, { code: 'tr', name: 'Türkçe', texts: {} }];

function Operations({ part, open, onOpen }: { part: ServerPart; open: SdkOperation; onOpen: (id: string) => void }) {
  const t = useTranslator();
  const locale = useLocale();
  return (
    <div className="sdk-ops" role="radiogroup" aria-label={t('sdk.call.which')}>
      {part.operations.map((item) => (
        <button key={item.id} type="button" role="radio" aria-checked={item === open} className={cn('sdk-op', item === open && 'is-on')} title={said(item.about, locale)} onClick={() => onOpen(item.id)}>
          <span className="stack-0 grow">
            <span className="small">{said(item.label, locale)}</span>
            <code className="xs faint">{item.call}</code>
          </span>
          <Chip tone={EFFECT[item.effect].tone} title={t(`sdk.effect.${item.effect}Hint`)}>
            {t(`sdk.effect.${item.effect}`)}
          </Chip>
        </button>
      ))}
    </div>
  );
}

function AnswerView({ answer, onStop }: { answer: Answer; onStop: () => void }) {
  const t = useTranslator();
  const format = useFormat();
  const { isReal, isRunning, value, isList, error, status, requestId, ms } = answer;
  const count = isList && Array.isArray(value) ? value.length : null;
  return (
    <div className="sdk-answer">
      <header>
        <Chip tone={isReal ? 'warn' : 'info'}>{t(isReal ? 'sdk.call.real' : 'sdk.call.madeUp')}</Chip>
        {isRunning ? <Icon name="refresh" size={14} className="spin" /> : null}
        {status ? <span className="mono xs">{status}</span> : null}
        {ms === null ? null : <span className="mono xs faint">{format.duration(ms / 1000)}</span>}
        {count === null ? null : <span className="xs muted">{t('sdk.call.pieces', { count })}</span>}
        {requestId ? <span className="mono xs faint trunc">{requestId}</span> : null}
        <span className="grow" />
        {isRunning ? (
          <button type="button" className="btn btn-sm" onClick={onStop}>
            <Icon name="stop" size={13} />
            {t('sdk.call.stop')}
          </button>
        ) : null}
        {value === undefined ? null : <DownloadMenu look="icon" title={t('sdk.call.download')} choices={[{ key: 'json', label: t('sdk.call.download'), get: () => downloadText('answer.json', JSON.stringify(value, null, 2), 'application/json') }]} />}
      </header>
      {error ? (
        <Notice tone="crit">
          <span className="stack-0">
            <span>{saidText(t, error.message)}</span>
            {error.code ? <code className="xs">{error.code}</code> : null}
            {error.detail ? <span className="xs">{error.detail}</span> : null}
          </span>
        </Notice>
      ) : null}
      {value === undefined ? !isRunning && !error ? <p className="small muted">{t('sdk.call.nothing')}</p> : null : <Json value={value} />}
    </div>
  );
}

function Snippets({ rows }: { rows: readonly SdkSnippet[] }) {
  const t = useTranslator();
  const locale = useLocale();
  if (!rows.length) return null;
  return (
    <section className="sdk-snippets">
      <h3 className="hs-section-title">{t('sdk.call.examples')}</h3>
      {rows.map((row) => (
        <details key={row.id} className="sdk-group">
          <summary>
            <Icon name="book" size={14} />
            <span className="stack-0 grow">
              <span>{said(row.name, locale)}</span>
              <span className="xs muted">{said(row.about, locale)}</span>
            </span>
            <Icon name="chevron" size={13} className="sdk-group-arrow" />
          </summary>
          <CodeBlock code={row.code} lang="ts" name={`${row.id}.ts`} />
        </details>
      ))}
    </section>
  );
}

function ProgramFiles({ turn, onClose }: { turn: Turn<ProgramPlan>; onClose: () => void }) {
  const t = useTranslator();
  const [open, setOpen] = useState<string | null>(null);
  const { files, steps } = turn.plan;
  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      className="sdk-take"
      title={t('sdk.claude.program')}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('common.close')}
          </button>
          <button type="button" className="btn btn-primary" onClick={() => downloadBlob('wizmoni-program.zip', zipOf(turn.plan))}>
            <Icon name="download" size={15} />
            {t('sdk.take.zip')}
          </button>
        </>
      }
    >
      <div className="stack">
        {steps.length ? (
          <ol className="sdk-steps">
            {steps.map((step) => (
              <li key={step.text}>
                <p className="small">{step.text}</p>
                {step.command.trim() ? <CodeBlock code={step.command} lang="bash" /> : null}
              </li>
            ))}
          </ol>
        ) : null}
        <FileViewer files={files.map((file) => ({ path: file.path, code: file.content, note: file.about }))} open={open} onOpen={setOpen} />
      </div>
    </Modal>
  );
}

const zipOf = ({ summary, files, steps }: ProgramPlan): Blob =>
  new Blob([writeZip([...files.map(({ path, content }) => ({ path, content })), ...(files.some((file) => file.path === 'README.md') ? [] : [{ path: 'README.md', content: `${[summary, ...steps.map((step, index) => `${index + 1}. ${step.text}${step.command.trim() ? `\n\n   \`\`\`bash\n   ${step.command.trim().replace(/\n/g, '\n   ')}\n   \`\`\`` : ''}`)].join('\n\n')}\n` }])])], { type: 'application/zip' });

/** What a server can do with the SDK: every call with a form, the desk it happens on, and the code that makes it. */
export function ServerStudio({ bench, part }: StudioProps<ServerPart>) {
  const { sdk, product, work, bots, bot, onBot, pickers, setups, asked } = bench;
  const { content, change } = work;
  const { stage, target } = content;
  const t = useTranslator();
  const locale = useLocale();
  const mayLive = useMayLive();
  const { session, view } = useLabSession();
  const [side, setSide] = useState<Side>(asked ? 'claude' : 'call');
  const [pane, setPane] = useState<Pane>('try');
  const [isTaking, setTaking] = useState(false);
  const [isRealWanted, setRealWanted] = useState(false);
  const [program, setProgram] = useState<Turn<ProgramPlan> | null>(null);
  const operation = part.operations.find((item) => item.id === content.operation) ?? part.operations[0];
  const language = languageIn(SPOKEN, stage.language, bot?.config.language, locale);
  const values = useMemo(() => content.values[operation.id] ?? startValues(operation.fields, language), [content.values, operation, language]);
  const missing = missingFields(operation.fields, values);
  const isReal = isRealWanted && mayLive && bot !== null;
  const isPage = part.channel === 'web';
  const isPhone = part.channel === 'whatsapp' && (view.phase !== 'ready' || view.phones.length > 0);
  const theme = useShownTheme();
  const look = usePhoneLook('iphone');
  const { answer, run, runReally, stop, clear } = useCall(session);

  const page = useMemo<Showing['page']>(() => {
    const kind = stage.page === 'picture' ? 'shop' : stage.page;
    return isPhone ? { kind, mode: theme, phone: { kind: look.phone, mode: look.theme === 'panel' ? theme : look.theme } } : { kind, mode: stage.mode };
  }, [stage.page, stage.mode, isPhone, theme, look]);
  const showing = useMemo<Showing>(() => ({ product: product.id, part: part.id, language, page, settings: {}, person: null, subject: bot ? likeBot(bot) : { id: PLACEHOLDERS.bot } }), [product.id, part.id, language, page, bot]);

  const { look: panelLook } = useAppearance();
  useEffect(() => {
    if (!isPhone) return;
    let isGone = false;
    void consoleTypeface().then((typeface) => {
      if (!isGone) session.write(typeface);
    });
    return () => {
      isGone = true;
    };
  }, [session, isPhone, panelLook]);

  const typed = useSettled(useMemo(() => ({ of: operation, values }), [operation, values]), 350);
  const settled = typed.of === operation ? typed.values : values;
  const isWhole = !missingFields(operation.fields, settled).length;
  const [dry, setDry] = useState<{ of: SdkOperation | null; values: Settings | null; request: ToldRequest | null; problem: string | null }>({ of: null, values: null, request: null, problem: null });
  const isReady = view.phase === 'ready';
  useEffect(() => {
    if (!isReady || !isWhole) return;
    let isGone = false;
    void session.requestsOf(callOf(operation, settled)).then((told) => {
      if (!isGone) setDry({ of: operation, values: settled, request: Array.isArray(told) ? (told[0] ?? null) : null, problem: Array.isArray(told) ? null : told.message });
    });
    return () => {
      isGone = true;
    };
  }, [session, isReady, isWhole, operation, settled, showing]);
  const told = dry.of === operation && isWhole ? dry.request : null;
  const isTold = told !== null && dry.values === values;
  const problem = dry.of === operation && dry.values === values && !missing.length ? dry.problem : null;

  const use = useMemo<CallUse>(() => ({ kind: 'call', part, operation, values: settled, told }), [part, operation, settled, told]);
  const shown = useMemo(() => integrationOf(sdk, use, { ...target, session: null }, { ...PLACEHOLDERS, bot: bot?.id ?? PLACEHOLDERS.bot }, null).files[0], [sdk, use, target, bot]);

  const servers = useMemo(() => product.parts.filter((item): item is ServerPart => item.kind === 'server'), [product.parts]);
  const [files, setFiles] = useState<ProgramPlan['files']>([]);
  const ask = useCallback(
    (asking: Asking) => planProgramAction({ ...asking, parts: servers, open: part.id, module: sdk.manifest.client.module, technology: target.server, bot: aboutBot(bot), current: files.map((file) => ({ path: file.path, content: file.content })) }),
    [servers, part.id, sdk.manifest.client.module, target.server, bot, files],
  );
  const apply = useCallback(
    (plan: ProgramPlan): Applied => {
      setFiles(plan.files);
      change({ target: { ...target, server: serverTechnology(plan.technology, target.server) } });
      return { changes: plan.files.map((file) => file.path) };
    },
    [target, change],
  );
  const claude = useClaude(ask, apply, asked);

  const open = (id: string) => {
    clear();
    change({ operation: id });
  };
  const chooseReal = (isWanted: boolean) => {
    clear();
    setRealWanted(isWanted);
  };
  const make = () => {
    setPane('try');
    void run(operation, values);
  };
  const makeReally = () => {
    if (!isTold || !told || !bot) return;
    setPane('try');
    void runReally(bot.id, told);
  };
  const runButton = (label: ReactNode, onClick: () => void, isHeld = false) => (
    <button type="button" className="btn btn-primary" disabled={!isReady || isHeld || missing.length > 0} onClick={onClick}>
      <Icon name="play" size={14} />
      {label}
    </button>
  );

  return (
    <StudioShell
      pane={pane}
      onPane={setPane}
      pickers={pickers}
      editorName={t(side === 'call' ? 'sdk.pane.call' : 'sdk.pane.claude')}
      actions={
        <>
          <UndoButtons work={work} />
          {setups}
          <button type="button" className="btn btn-primary" onClick={() => setTaking(true)}>
            <Icon name="code" size={15} />
            {t('sdk.take')}
          </button>
        </>
      }
      editor={
        <>
          <div className="sdk-side-head">
            <Segmented<Side> value={side} onChange={setSide} options={[{ value: 'call', label: t('sdk.pane.call') }, { value: 'claude', label: t('sdk.pane.claude') }]} />
          </div>
          {side === 'call' ? (
            <div className="stack">
              <Operations part={part} open={operation} onOpen={open} />
              <form
                className="sdk-call"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!isReal && isReady && !missing.length) make();
                }}
              >
                <p className="small muted">{said(operation.about, locale)}</p>
                {operation.fields.map((field) => (
                  <CallField key={`${operation.id} ${field.name}`} field={field} value={values[field.name]} onChange={(value) => change({ values: { ...content.values, [operation.id]: { ...values, [field.name]: value } } })} />
                ))}
                {mayLive && bot ? (
                  <div className="field">
                    <Segmented value={isReal ? 'real' : 'made-up'} onChange={(value) => chooseReal(value === 'real')} options={[{ value: 'made-up', label: t('sdk.live.off') }, { value: 'real', label: t('sdk.live.on') }]} />
                    <span className="hint">{t(isReal ? 'sdk.call.realHint' : 'sdk.call.madeUpHint', { name: bot.name })}</span>
                  </div>
                ) : null}
                {missing.length ? <span className="hint">{t('sdk.call.missing', { list: missing.map((field) => said(field.label, locale)).join(', ') })}</span> : null}
                {problem ? <span className="error-text xs">{problem}</span> : null}
                <span className="row wrap">
                  {!isReal ? (
                    runButton(t('sdk.call.run'), make)
                  ) : operation.effect === 'read' ? (
                    runButton(t('sdk.call.runReal'), makeReally, !isTold)
                  ) : (
                    <ConfirmButton
                      variant="primary"
                      icon="play"
                      label={t('sdk.call.runReal')}
                      title={t('sdk.call.confirm', { name: bot?.name ?? '' })}
                      confirmLabel={t('sdk.call.confirmDo')}
                      disabled={!isTold || missing.length > 0}
                      body={
                        <div className="stack">
                          <p>{t(operation.effect === 'send' ? 'sdk.call.confirmSend' : 'sdk.call.confirmWrite')}</p>
                          {told ? (
                            <>
                              <code className="small break">{`${told.method} ${told.path}`}</code>
                              {told.body ? <Json value={told.body} /> : null}
                            </>
                          ) : null}
                        </div>
                      }
                      onConfirm={makeReally}
                    />
                  )}
                  <button type="button" className="btn btn-ghost" onClick={() => change({ values: Object.fromEntries(Object.entries(content.values).filter(([id]) => id !== operation.id)) })}>
                    {t('sdk.call.reset')}
                  </button>
                </span>
              </form>
            </div>
          ) : (
            <ClaudePanel claude={claude} hint={t('sdk.claude.programHint')} placeholder={t('sdk.claude.programPlaceholder')} examples={[t('sdk.claude.program1'), t('sdk.claude.program2'), t('sdk.claude.program3')]} undo={null} downloads={(turn) => [{ key: 'zip', label: t('sdk.take.zip'), get: () => downloadBlob('wizmoni-program.zip', zipOf(turn.plan)) }]}>
              {(turn) => (
                <span>
                  <button type="button" className="btn btn-sm" onClick={() => setProgram(turn)}>
                    <Icon name="code" size={13} />
                    {t('sdk.claude.seeFiles', { count: turn.plan.files.length })}
                  </button>
                </span>
              )}
            </ClaudePanel>
          )}
        </>
      }
    >
      <Stage
        sdk={sdk}
        session={session}
        view={view}
        showing={showing}
        stage={stage}
        onStage={(next) => change({ stage: next })}
        withPage={isPage}
        look={isPhone ? <PhoneMenu start="iphone" /> : undefined}
        isHidden={isReal}
        label={said(part.name, locale)}
        language={<LanguagePicker languages={SPOKEN} value={language} onPick={(next) => change({ stage: { ...stage, language: next } })} />}
        under={
          <>
            {answer ? <AnswerView answer={answer} onStop={stop} /> : isReal ? <p className="sdk-answer-place">{t('sdk.call.realWaiting')}</p> : null}
            <section className="sdk-code">
              <header>
                <h3 className="hs-section-title">{t('sdk.call.code')}</h3>
                <span className="sdk-langs" role="radiogroup" aria-label={t('sdk.techs.call')}>
                  {SERVER_TECHNOLOGIES.map((item: ServerTechnology) => (
                    <button key={item} type="button" role="radio" aria-checked={item === target.server} className={cn('sdk-lang', item === target.server && 'is-on')} title={t(`sdk.tech.${item}`)} aria-label={t(`sdk.tech.${item}`)} onClick={() => change({ target: { ...target, server: item } })}>
                      <TechMark technology={item} size={20} />
                    </button>
                  ))}
                </span>
              </header>
              {shown?.code ? <CodeBlock code={shown.code} lang={languageOfFile(shown)} name={shown.path} /> : <p className="small muted">{t('sdk.call.noCode')}</p>}
            </section>
            <Snippets rows={part.snippets} />
          </>
        }
      />
      {program ? <ProgramFiles turn={program} onClose={() => setProgram(null)} /> : null}
      {isTaking ? <IntegrationModal sdk={sdk} use={use} target={target} onTarget={(next) => change({ target: next })} bots={bots} botId={bot?.id ?? null} onBot={onBot} onClose={() => setTaking(false)} /> : null}
    </StudioShell>
  );
}
