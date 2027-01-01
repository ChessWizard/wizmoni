'use client';

import { useCallback, useMemo, useState } from 'react';
import type { CodePlan } from '@/core/sdk/design';
import { pageTechnology } from '@/core/sdk/design';
import { inLanguage, shownDesign } from '@/core/sdk/faces';
import type { HeadlessPart, SdkNamed } from '@/core/sdk/manifest';
import { languageIn, said } from '@/core/sdk/manifest';
import type { Showing } from '@/core/sdk/protocol';
import type { OwnDesign } from '@/core/sdk/setup';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { downloadText } from '@/shared/lib/download';
import { useSettled } from '@/shared/lib/use-settled';
import { CodeEditor } from '@/shared/ui/code-editor';
import { Icon } from '@/shared/ui/icons';
import { Segmented } from '@/shared/ui/interactive';
import { Notice } from '@/shared/ui/primitives';
import { planCodeAction } from '../actions';
import type { StudioProps } from '../lib/bench';
import { aboutBot, likeBot } from '../lib/bench';
import type { PageUse } from '../lib/integration';
import type { Applied, Asking } from '../lib/use-claude';
import { useClaude } from '../lib/use-claude';
import { SAMPLE_PERSON, useLive } from '../lib/use-live';
import { useLabSession } from '../lib/use-session';
import { ClaudePanel } from './claude-panel';
import { IntegrationModal } from './integration-modal';
import { LiveNotice, LiveSwitch } from './live-switch';
import type { Pane } from './shell';
import { StudioShell, UndoButtons } from './shell';
import { LanguagePicker, Stage } from './stage';

type Side = 'design' | 'code' | 'claude';
type Sheet = 'code' | 'css';

const SETTLED_MS = 700;

function Named({ title, rows }: { title: string; rows: readonly SdkNamed[] }) {
  const locale = useLocale();
  if (!rows.length) return null;
  return (
    <details className="sdk-group">
      <summary>
        <span className="grow">{title}</span>
        <span className="xs faint">{rows.length}</span>
        <Icon name="chevron" size={13} className="sdk-group-arrow" />
      </summary>
      <dl className="sdk-named">
        {rows.map((row) => (
          <div key={row.name}>
            <dt>
              <code>{row.name}</code>
              {row.type ? <span className="xs faint mono">{row.type}</span> : null}
            </dt>
            <dd className="small muted">{said(row.about, locale)}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

/** A chat that looks entirely your own: a finished design to begin with, its code, and the page it runs on. */
export function OwnStudio({ bench, part }: StudioProps<HeadlessPart>) {
  const { sdk, product, work, bots, bot, onBot, pickers, setups, asked } = bench;
  const { content, setDesign, change } = work;
  const { stage, target } = content;
  const t = useTranslator();
  const locale = useLocale();
  const { session, view } = useLabSession();
  const [side, setSide] = useState<Side>(asked ? 'claude' : 'design');
  const [sheet, setSheet] = useState<Sheet>('code');
  const [pane, setPane] = useState<Pane>('try');
  const [isTaking, setTaking] = useState(false);
  const [picture, setPicture] = useState<string>();
  const usual = languageIn(part.languages, bot?.config.language, locale);
  const design = useMemo(() => shownDesign(part, content.design, usual), [part, content.design, usual]);
  const { face, language, code, css } = design;
  const person = bot?.config.signIn === 'required' ? SAMPLE_PERSON : null;
  const live = useLive(bot?.id ?? null, person);
  const current: OwnDesign = content.design ?? { face: face.id, language, code: null, css: null };

  const written = useSettled(useMemo(() => ({ script: code, css, place: face.place }), [code, css, face.place]), SETTLED_MS);
  const kind = stage.page === 'picture' && !picture ? 'shop' : stage.page;
  const showing = useMemo<Showing>(
    () => ({ product: product.id, part: part.id, language, page: { kind, mode: stage.mode, ...(picture && kind === 'picture' ? { picture } : {}) }, settings: written, person, ...(bot ? { subject: likeBot(bot) } : {}), live: live.live }),
    [product.id, part.id, language, kind, stage.mode, picture, written, person, bot, live.live],
  );

  const ask = useCallback((asking: Asking) => planCodeAction({ ...asking, part, code, css, technology: target.page, bot: aboutBot(bot) }), [part, code, css, target.page, bot]);
  const apply = useCallback(
    (plan: CodePlan): Applied => {
      setDesign({ face: face.id, language, code: plan.code, css: plan.css.trim() ? plan.css : css });
      change({ target: { ...target, page: pageTechnology(plan.technology, target.page) } });
      return { changes: ['chat.js', ...(plan.css.trim() ? ['chat.css'] : [])] };
    },
    [face.id, language, css, target, setDesign, change],
  );
  const claude = useClaude(ask, apply, asked);
  const use: PageUse = { kind: 'page', part, settings: {}, design: { code, react: design.react, css, place: face.place } };
  const last = view.log.at(-1);
  const inTongue = (next: string): OwnDesign => ({ ...current, language: next, code: current.code === null ? null : inLanguage(part, face, current.code, next) });

  return (
    <StudioShell
      pane={pane}
      onPane={setPane}
      pickers={
        <>
          {pickers}
          <LiveSwitch bot={bot} live={live} />
        </>
      }
      isWide={side === 'code'}
      editorName={t(`sdk.own.${side}`)}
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
            <Segmented<Side> value={side} onChange={setSide} options={(['design', 'code', 'claude'] as const).map((value) => ({ value, label: t(`sdk.own.${value}`) }))} />
            {design.isChanged ? (
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setDesign({ ...current, code: null, css: null })}>
                {t('sdk.edit.over')}
              </button>
            ) : null}
          </div>
          {side === 'design' ? (
            <div className="stack">
              <p className="small muted">{t('sdk.own.hint')}</p>
              <div className="sdk-faces" role="radiogroup" aria-label={t('sdk.own.design')}>
                {part.faces.map((item) => (
                  <button key={item.id} type="button" role="radio" aria-checked={item.id === face.id} className={cn('sdk-face', item.id === face.id && 'is-on')} onClick={() => setDesign({ face: item.id, language, code: null, css: null })}>
                    <strong>{said(item.name, locale)}</strong>
                    <span className="small muted">{said(item.about, locale)}</span>
                  </button>
                ))}
              </div>
              <Named title={t('sdk.own.state')} rows={part.state} />
              <Named title={t('sdk.own.methods')} rows={part.methods} />
              <Named title={t('sdk.own.events')} rows={part.events} />
            </div>
          ) : null}
          {side === 'code' ? (
            <div className="stack">
              <Segmented<Sheet> value={sheet} onChange={setSheet} options={[{ value: 'code', label: 'chat.js' }, { value: 'css', label: 'chat.css' }]} />
              {sheet === 'code' ? (
                <CodeEditor key={`${face.id} ${language}`} value={code} label="chat.js" minLines={24} maxLines={44} onChange={(next) => setDesign({ ...current, code: next }, 'code')} />
              ) : (
                <CodeEditor key={`${face.id} css`} value={css} label="chat.css" minLines={24} maxLines={44} onChange={(next) => setDesign({ ...current, css: next }, 'css')} />
              )}
              <span className="hint">{t('sdk.own.codeHint', { mount: part.use.mount })}</span>
            </div>
          ) : null}
          {side === 'claude' ? (
            <ClaudePanel
              claude={claude}
              hint={t('sdk.claude.codeHint')}
              placeholder={t('sdk.claude.codePlaceholder')}
              examples={[t('sdk.claude.code1'), t('sdk.claude.code2'), t('sdk.claude.code3')]}
              undo={work.undo}
              downloads={(turn) => [
                { key: 'js', label: 'chat.js', get: () => downloadText('chat.js', turn.plan.code, 'text/javascript;charset=utf-8') },
                { key: 'css', label: 'chat.css', get: () => downloadText('chat.css', turn.plan.css, 'text/css;charset=utf-8') },
              ]}
            >
              {() => (
                <span>
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => setSide('code')}>
                    <Icon name="code" size={13} />
                    {t('sdk.own.see')}
                  </button>
                </span>
              )}
            </ClaudePanel>
          ) : null}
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
        onPicture={setPicture}
        label={said(part.name, locale)}
        notice={<LiveNotice bot={bot} live={live} />}
        under={last?.kind === 'problem' ? <Notice tone="crit">{t('sdk.own.problem', { message: last.message })}</Notice> : null}
        tools={
          <button type="button" className="btn btn-sm" disabled={view.phase !== 'ready'} onClick={() => session.act('reload')}>
            <Icon name="refresh" size={14} />
            {t('sdk.act.reload')}
          </button>
        }
        language={<LanguagePicker languages={part.languages} value={language} onPick={(next) => setDesign(inTongue(next))} />}
      />
      {isTaking ? <IntegrationModal sdk={sdk} use={use} target={target} onTarget={(next) => change({ target: next })} bots={bots} botId={bot?.id ?? null} onBot={onBot} onClose={() => setTaking(false)} /> : null}
    </StudioShell>
  );
}
