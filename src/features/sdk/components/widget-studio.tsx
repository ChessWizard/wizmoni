'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { pictureRefsIn, withPictures } from '@/core/pictures/model';
import type { LookPlan } from '@/core/sdk/design';
import { applyLook, pageTechnology, sessionServer } from '@/core/sdk/design';
import { keptOf, lookToKeep, withoutKept } from '@/core/sdk/kept';
import type { WidgetPart } from '@/core/sdk/manifest';
import { languageIn, said, seenWhen, settingName } from '@/core/sdk/manifest';
import type { Showing } from '@/core/sdk/protocol';
import type { Settings } from '@/core/sdk/settings';
import { changedNames, cleanSettings, readPlace, spoken } from '@/core/sdk/settings';
import { useAllowed } from '@/features/access/components/access-provider';
import { usePictureData } from '@/features/pictures/use-picture-data';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { saidText } from '@/shared/i18n/translate';
import { downloadText } from '@/shared/lib/download';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, Segmented } from '@/shared/ui/interactive';
import { Chip } from '@/shared/ui/primitives';
import { keepLookAction, planLookAction } from '../actions';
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
import { StageHints } from './stage-hints';
import type { Pane } from './shell';
import { StudioShell, UndoButtons } from './shell';
import { LanguagePicker, Stage } from './stage';
import { Scenes, Situations } from './stage-bar';
import { WidgetEditor } from './widget-editor';

type Side = 'edit' | 'claude';

const NOTHING: Settings = {};

const WHILE_PLACING: Settings = { draggable: true, dragPart: 'button', snap: 'none', rememberPlace: 'never' };

/** The finished chat: every setting on the left, the page with it on the right. */
export function WidgetStudio({ bench, part }: StudioProps<WidgetPart>) {
  const { sdk, product, work, bots, bot, onBot, pickers, setups, asked } = bench;
  const { content, setSettings, change } = work;
  const { stage, target } = content;
  const t = useTranslator();
  const locale = useLocale();
  const router = useRouter();
  const allowed = useAllowed();
  const { session, view } = useLabSession();
  const [side, setSide] = useState<Side>(asked ? 'claude' : 'edit');
  const [pane, setPane] = useState<Pane>('try');
  const [isTaking, setTaking] = useState(false);
  const [picture, setPicture] = useState<string>();
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [isPlacing, setPlacing] = useState(false);
  const isSignedIn = signedIn ?? bot?.config.signIn === 'required';
  const person = isSignedIn ? SAMPLE_PERSON : null;
  const live = useLive(bot?.id ?? null, person);

  const settings = useMemo(() => cleanSettings(part, content.settings), [part, content.settings]);
  const base = useMemo(() => (bot ? keptOf(part, bot.config) : NOTHING), [part, bot]);
  const forPage = useMemo(() => spoken(part, settings, base), [part, settings, base]);
  const language = languageIn(part.texts.languages, stage.language, bot?.config.language, locale);
  const kind = stage.page === 'picture' && !picture ? 'shop' : stage.page;
  const uploaded = usePictureData(useMemo(() => pictureRefsIn([settings, bot?.config.appearance]), [settings, bot]));
  const showing = useMemo<Showing>(() => {
    const shown = <T,>(value: T): T => withPictures(value, (ref) => uploaded.get(ref));
    return {
      product: product.id,
      part: part.id,
      language,
      page: { kind, mode: stage.mode, ...(picture && kind === 'picture' ? { picture } : {}) },
      settings: { ...shown(settings), ...(isPlacing ? WHILE_PLACING : {}) },
      person,
      ...(bot ? { subject: shown(likeBot(bot)) } : {}),
      live: live.live,
    };
  }, [product.id, part.id, language, kind, stage.mode, picture, settings, uploaded, isPlacing, person, bot, live.live]);

  const isOpen = view.state?.isOpen ?? null;
  const turnTo = useCallback(
    (next: Settings) => {
      const seen = seenWhen(part, changedNames(settings, next));
      if (seen && isOpen !== null && isOpen !== (seen === 'open')) session.act(seen === 'open' ? 'open' : 'close');
    },
    [part, settings, isOpen, session],
  );
  const edit = useCallback(
    (next: Settings, mark?: string | null) => {
      turnTo(next);
      setSettings(next, mark);
    },
    [turnTo, setSettings],
  );

  const canPlace = part.events.some((event) => event.name === 'move');
  useEffect(() => {
    if (!isPlacing) return undefined;
    return session.follow((name, detail) => {
      const { part: moved, position } = (detail ?? {}) as { part?: unknown; position?: unknown };
      if (name === 'move' && moved === 'button' && typeof position === 'string' && readPlace(position)) setSettings({ ...settings, position }, 'position');
    });
  }, [isPlacing, session, settings, setSettings]);
  const placing = canPlace
    ? {
        isOn: isPlacing,
        toggle: () => {
          if (!isPlacing && isOpen) session.act('close');
          setPane('try');
          setPlacing(!isPlacing);
        },
      }
    : null;

  const ask = useCallback((asking: Asking) => planLookAction({ ...asking, part, settings, technology: target.page, bot: aboutBot(bot) }), [part, settings, target.page, bot]);
  const apply = useCallback(
    (plan: LookPlan): Applied => {
      const applied = applyLook(part, settings, plan);
      edit(applied.settings);
      const server = sessionServer(plan.sessionServer);
      change({ target: { ...target, page: pageTechnology(plan.technology, target.page), ...(server ? { session: server } : {}) } });
      return { changes: [...new Set(changedNames(settings, applied.settings).map((name) => settingName(part, name, locale)))], unknown: applied.unknown };
    },
    [part, settings, target, locale, edit, change],
  );
  const claude = useClaude(ask, apply, asked);
  const toKeep = bot && allowed('bots.channels') ? lookToKeep(part, settings) : null;
  const pictures = part.options.filter((option) => option.kind === 'picture').flatMap(({ name }) => (typeof base[name] === 'string' && settings[name] === undefined ? [base[name]] : []));
  const use: PageUse = { kind: 'page', part, settings: forPage, pictures, design: null };
  const isReady = view.phase === 'ready';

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
      editorName={t(side === 'edit' ? 'sdk.pane.settings' : 'sdk.pane.claude')}
      actions={
        <>
          <UndoButtons work={work} />
          {setups}
          {bot && toKeep ? (
            <ConfirmButton
              icon="bot"
              label={t('sdk.look.keep')}
              title={t('sdk.look.keepTitle', { name: bot.name })}
              confirmLabel={t('sdk.look.keepDo')}
              body={
                <div className="stack">
                  <p>{t('sdk.look.keepBody', { name: bot.name })}</p>
                  <span className="row wrap">
                    {[...Object.keys(toKeep.appearance), ...(toKeep.starters ? ['starters'] : []), ...(toKeep.privacyUrl ? ['privacyUrl'] : [])].map((name) => (
                      <Chip key={name} tone="accent">
                        {settingName(part, name, locale)}
                      </Chip>
                    ))}
                  </span>
                </div>
              }
              onConfirm={async () => {
                const kept = await keepLookAction(bot.id, toKeep);
                if (kept && 'error' in kept) throw new Error(saidText(t, kept.error));
                setSettings(withoutKept(part, settings));
                router.refresh();
              }}
            />
          ) : null}
          <button type="button" className="btn btn-primary" onClick={() => setTaking(true)}>
            <Icon name="code" size={15} />
            {t('sdk.take')}
          </button>
        </>
      }
      editor={
        <>
          <div className="sdk-side-head">
            <Segmented<Side> value={side} onChange={setSide} options={[{ value: 'edit', label: t('sdk.pane.settings') }, { value: 'claude', label: t('sdk.pane.claude') }]} />
            <button type="button" className="btn btn-sm btn-ghost" disabled={!Object.keys(settings).length} onClick={() => setSettings({})}>
              {t('sdk.edit.over')}
            </button>
          </div>
          {side === 'edit' ? (
            <WidgetEditor part={part} settings={settings} base={base} isDark={stage.mode === 'dark'} language={language} placing={placing} onChange={edit} onLanguage={(next) => change({ stage: { ...stage, language: next } })} />
          ) : (
            <ClaudePanel
              claude={claude}
              hint={t('sdk.claude.lookHint')}
              placeholder={t('sdk.claude.lookPlaceholder')}
              examples={[t('sdk.claude.look1'), t('sdk.claude.look2'), t('sdk.claude.look3'), t('sdk.claude.look4')]}
              undo={work.undo}
              downloads={(turn) => [
                { key: 'json', label: 'wizmoni-chat.json', get: () => downloadText('wizmoni-chat.json', JSON.stringify(settings, null, 2), 'application/json') },
                { key: 'md', label: t('sdk.claude.answer'), get: () => downloadText('wizmoni-chat.md', [turn.prompt && `> ${turn.prompt.replace(/\n/g, '\n> ')}`, turn.plan.summary, ...turn.changes.map((name) => `- ${name}`), ...turn.plan.questions].filter(Boolean).join('\n\n')) },
              ]}
            />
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
        onPicture={setPicture}
        label={said(part.name, locale)}
        notice={
          <>
            <LiveNotice bot={bot} live={live} />
            <StageHints settings={{ ...base, ...settings }} device={stage.device} isPlacing={isPlacing} onPlaced={() => setPlacing(false)} />
          </>
        }
        tools={
          <>
            <Scenes session={session} isReady={isReady} />
            <Situations key={sdk.choice.key} session={session} view={view} isLive={live.live !== null} isSignedIn={isSignedIn} onSignedIn={setSignedIn} />
          </>
        }
        language={<LanguagePicker languages={part.texts.languages} value={language} onPick={(next) => change({ stage: { ...stage, language: next } })} />}
      />
      {isTaking ? <IntegrationModal sdk={sdk} use={use} target={target} onTarget={(next) => change({ target: next })} bots={bots} botId={bot?.id ?? null} onBot={onBot} onClose={() => setTaking(false)} /> : null}
    </StudioShell>
  );
}
