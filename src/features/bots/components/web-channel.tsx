'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import type { WebAppearance, WebCorner, WebLayout, WebMode, WebSettings, WebVisitors } from '@/core/webchat/model';
import { WEB_CORNERS, WEB_GREETING_MAX, WEB_LAYOUTS, WEB_MESSAGE_MAX, WEB_MESSAGE_MIN, WEB_MODES, WEB_PRESETS, WEB_STARTERS_MAX, WEB_SUBTITLE_MAX, WEB_TEASER_MAX, WEB_TITLE_MAX, WEB_VISITORS, webSettingsSchema } from '@/core/webchat/model';
import { PRESET_SKETCH } from '@/core/webchat/presets';
import type { InstallWay } from '@/core/webchat/snippets';
import { INSTALL_COMMAND, INSTALL_WAYS, installSnippet, sessionSnippet } from '@/core/webchat/snippets';
import { studioHref } from '@/core/sdk/links';
import { useAllowed, useCanOpen } from '@/features/access/components/access-provider';
import { PictureField } from '@/features/pictures/picture-field';
import { PlaceInput } from '@/features/sdk/components/place-field';
import type { FormResult } from '@/features/settings/actions';
import { FormResultLine } from '@/features/settings/components/form-result';
import type { BotDetail, ChannelView } from '@/services/bots/views';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { CommandBlock, Segmented } from '@/shared/ui/interactive';
import { ButtonLink } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { saveWebChannelAction } from '../actions';
import { AmountField } from './bot-limits';
import { WebPreview, sketchStyle } from './web-preview';

const WITH_BUTTON: readonly WebLayout[] = ['bubble', 'popup', 'sidebar'];
const FLOATING: readonly WebLayout[] = [...WITH_BUTTON, 'bar'];

function linesOf(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

export function WebForm({ data, channel, onDone }: { data: BotDetail; channel: ChannelView | null; onDone: () => void }) {
  const t = useTranslator();
  const canOpenSdk = useCanOpen('sdk');
  const internal = data.bot.audience === 'internal';
  const base: WebSettings = channel?.web?.settings ?? webSettingsSchema.parse({ visitors: internal ? 'signed' : 'anyone' });
  const [enabled, setEnabled] = useState(channel ? channel.enabled || channel.needsKeys : true);
  const [settings, setSettings] = useState<WebSettings>({ ...base, visitors: internal ? 'signed' : base.visitors });
  const [starters, setStarters] = useState(base.starters.join('\n'));
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  const look = settings.appearance;
  const set = (change: Partial<WebSettings>) => setSettings((current) => ({ ...current, ...change }));
  const dress = (change: Partial<WebAppearance>) => setSettings((current) => ({ ...current, appearance: { ...current.appearance, ...change } }));
  const ticketsReady = data.channels.some((item) => item.provider === 'slack' && item.enabled && Boolean(item.slack?.settings.ticketRoom));
  const projects = data.grants.map((grant) => ({ id: grant.projectId, name: grant.name }));

  const save = () =>
    start(async () => {
      const saved = await saveWebChannelAction(data.bot.id, channel?.id ?? null, { enabled, settings: { ...settings, starters: linesOf(starters) } });
      setResult(saved);
      if (saved && 'ok' in saved) onDone();
    });

  const toggles: { name: 'files' | 'rating' | 'history' | 'person' | 'tickets'; hint?: MessageKey; off?: boolean }[] = [
    { name: 'person', hint: data.bot.config.unknownPolicy === 'handoff' ? undefined : 'webchat.field.personHint' },
    { name: 'files', hint: data.bot.config.files ? undefined : 'webchat.field.filesHint' },
    { name: 'history' },
    { name: 'rating' },
    { name: 'tickets', hint: ticketsReady ? 'webchat.field.ticketsHint' : 'web.error.tickets', off: !ticketsReady && !settings.tickets },
  ];

  return (
    <form
      className="form bot-card"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <div className="field">
        <span className="label">{t('webchat.field.visitors')}</span>
        {internal ? <span className="hint">{t('webchat.field.internalOnly')}</span> : <Segmented<WebVisitors> value={settings.visitors} onChange={(visitors) => set({ visitors })} options={WEB_VISITORS.map((value) => ({ value, label: t(`webchat.visitors.${value}`) }))} />}
        <span className="hint">{t(`webchat.visitors.${settings.visitors}Hint`)}</span>
      </div>

      <div className="web-look">
        <div className="form">
          <fieldset className="bot-group stack">
            <legend className="label">{t('webchat.look')}</legend>
            <span className="hint">
              {t('webchat.lookHint')} {canOpenSdk && channel ? <Link href={studioHref('bots', 'chat', { subject: { kind: 'bot', id: data.bot.id } })}>{t('webchat.look.more')}</Link> : null}
            </span>
            <div className="field">
              <span className="label">{t('webchat.field.preset')}</span>
              <div className="web-presets">
                {WEB_PRESETS.map((preset) => (
                  <button key={preset} type="button" className={`web-swatch${look.preset === preset ? ' is-on' : ''}`} aria-pressed={look.preset === preset} style={sketchStyle(PRESET_SKETCH[preset])} onClick={() => dress({ preset })}>
                    <span className="web-swatch-face" aria-hidden="true">
                      <i />
                      <b />
                      <em />
                    </span>
                    <span className="xs">{t(`webchat.preset.${preset}`)}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="web-layout">{t('webchat.field.layout')}</label>
                <SelectBox id="web-layout" className="select" value={look.layout} onChange={(event) => dress({ layout: event.target.value as WebLayout })}>
                  {WEB_LAYOUTS.map((value) => (
                    <option key={value} value={value}>
                      {t(`webchat.layout.${value}`)}
                    </option>
                  ))}
                </SelectBox>
                <span className="hint">{t(`webchat.layoutHint.${look.layout}`)}</span>
              </div>
              <div className="field">
                <label htmlFor="web-corner">{t('webchat.field.corner')}</label>
                <SelectBox id="web-corner" className="select" value={look.corner} disabled={!WITH_BUTTON.includes(look.layout)} onChange={(event) => dress({ corner: event.target.value as WebCorner })}>
                  {WEB_CORNERS.map((value) => (
                    <option key={value} value={value}>
                      {t(`webchat.corner.${value}`)}
                    </option>
                  ))}
                </SelectBox>
                {FLOATING.includes(look.layout) ? (
                  <label className="check small">
                    <input type="checkbox" checked={look.draggable} onChange={(event) => dress({ draggable: event.target.checked })} />
                    {t('webchat.field.draggable')}
                  </label>
                ) : null}
              </div>
              <div className="field">
                <span className="label">{t('webchat.field.mode')}</span>
                <Segmented<WebMode> value={look.mode} onChange={(mode) => dress({ mode })} options={WEB_MODES.map((value) => ({ value, label: t(`webchat.mode.${value}`) }))} />
              </div>
              <div className="field">
                <label htmlFor="web-accent">{t('webchat.field.accent')}</label>
                <div className="row">
                  <input type="color" className="web-color" value={/^#[0-9a-fA-F]{6}$/.test(look.accent) ? look.accent : PRESET_SKETCH[look.preset].accent} onChange={(event) => dress({ accent: event.target.value.toUpperCase() })} aria-label={t('webchat.field.accent')} />
                  <input id="web-accent" className="input mono" value={look.accent} onChange={(event) => dress({ accent: event.target.value })} placeholder={PRESET_SKETCH[look.preset].accent} spellCheck={false} maxLength={7} />
                </div>
                <span className="hint">{t('webchat.field.accentHint')}</span>
              </div>
              <div className="field">
                <label htmlFor="web-title">{t('webchat.field.title')}</label>
                <input id="web-title" className="input" value={look.title} onChange={(event) => dress({ title: event.target.value })} placeholder={data.bot.name} maxLength={WEB_TITLE_MAX} />
              </div>
              <div className="field">
                <label htmlFor="web-subtitle">{t('webchat.field.subtitle')}</label>
                <input id="web-subtitle" className="input" value={look.subtitle} onChange={(event) => dress({ subtitle: event.target.value })} placeholder={t('webchat.field.subtitlePlaceholder')} maxLength={WEB_SUBTITLE_MAX} />
              </div>
              <div className="field">
                <label htmlFor="web-avatar">{t('webchat.field.avatarUrl')}</label>
                <PictureField id="web-avatar" label={t('webchat.field.avatarUrl')} value={look.avatarUrl} onChange={(avatarUrl) => dress({ avatarUrl })} />
                <span className="hint">{t('webchat.field.avatarUrlHint')}</span>
              </div>
              {FLOATING.includes(look.layout) ? (
                <div className="field">
                  <span className="sdk-field-head">
                    <label htmlFor="web-place">{t('webchat.field.position')}</label>
                    {look.position ? (
                      <span className="xs">
                        <button type="button" className="link-button" onClick={() => dress({ position: '' })}>
                          {t('webchat.field.positionBack')}
                        </button>
                      </span>
                    ) : null}
                  </span>
                  <PlaceInput id="web-place" label={t('webchat.field.position')} value={look.position} corner={look.corner} onChange={(position) => dress({ position })} />
                  <span className="hint">{t('webchat.field.positionHint')}</span>
                </div>
              ) : null}
              <div className="field">
                <label htmlFor="web-teaser">{t('webchat.field.teaser')}</label>
                <input id="web-teaser" className="input" value={look.teaser} onChange={(event) => dress({ teaser: event.target.value })} placeholder={t('webchat.field.teaserPlaceholder')} maxLength={WEB_TEASER_MAX} />
                <span className="hint">{t('webchat.field.teaserHint')}</span>
              </div>
            </div>
          </fieldset>
        </div>
        <div className="web-look-side stack-xs">
          <span className="label">{t('webchat.preview')}</span>
          <WebPreview appearance={look} botName={data.bot.name} greeting={settings.greeting || data.bot.config.greeting} starters={linesOf(starters)} />
        </div>
      </div>

      <div className="form-grid">
        <div className="field">
          <label htmlFor="web-greeting">{t('webchat.field.greeting')}</label>
          <textarea id="web-greeting" className="input" rows={3} value={settings.greeting} onChange={(event) => set({ greeting: event.target.value })} placeholder={data.bot.config.greeting} maxLength={WEB_GREETING_MAX} />
          <span className="hint">{t('webchat.field.greetingHint')}</span>
        </div>
        <div className="field">
          <label htmlFor="web-starters">{t('webchat.field.starters')}</label>
          <textarea id="web-starters" className="input" rows={3} value={starters} onChange={(event) => setStarters(event.target.value)} placeholder={t('webchat.field.startersPlaceholder')} />
          <span className="hint">{t('webchat.field.startersHint', { max: WEB_STARTERS_MAX })}</span>
        </div>
      </div>

      <fieldset className="bot-group stack-xs">
        <legend className="label">{t('webchat.field.people')}</legend>
        {toggles.map(({ name, hint, off }) => (
          <label key={name} className="check">
            <input type="checkbox" checked={settings[name]} disabled={off} onChange={(event) => set({ [name]: event.target.checked })} />
            <span className="check-two">
              {t(`webchat.field.${name}`)}
              {hint ? <small>{t(hint)}</small> : null}
            </span>
          </label>
        ))}
      </fieldset>

      <div className="form-grid">
        <AmountField id="web-message" label={t('webchat.field.messageMax')} hint={t('webchat.field.messageMaxHint')} value={settings.messageMax} range={{ min: WEB_MESSAGE_MIN, max: WEB_MESSAGE_MAX }} onChange={(messageMax) => set({ messageMax })} />
        <div className="field">
          <label htmlFor="web-privacy">{t('webchat.field.privacyUrl')}</label>
          <input id="web-privacy" className="input mono" inputMode="url" value={settings.privacyUrl} onChange={(event) => set({ privacyUrl: event.target.value })} placeholder="https://acme.com/privacy" spellCheck={false} />
          <span className="hint">{t('webchat.field.privacyUrlHint')}</span>
        </div>
        <div className="field">
          <label htmlFor="web-default">{t('slack.field.defaultProject')}</label>
          <SelectBox id="web-default" className="select" value={settings.defaultProjectId ?? ''} onChange={(event) => set({ defaultProjectId: event.target.value || null })}>
            <option value="">{t('slack.field.defaultNone')}</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </SelectBox>
          <span className="hint">{t('webchat.field.defaultHint')}</span>
        </div>
      </div>
      <label className="check">
        <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
        {t('bots.channel.enabledHint')}
      </label>

      <div className="row wrap">
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {t('common.save')}
        </button>
        <button type="button" className="btn btn-ghost" disabled={pending} onClick={onDone}>
          {t('common.cancel')}
        </button>
      </div>
      <FormResultLine result={result} />
    </form>
  );
}

/** How to put the chat on a page, with this bot's id and a key that already works on the chosen site. */
export function WebInstall({ data, channel }: { data: BotDetail; channel: ChannelView }) {
  const t = useTranslator();
  const allowed = useAllowed();
  const [way, setWay] = useState<InstallWay>('script');
  const [keyId, setKeyId] = useState<string | null>(null);
  const canOpenSdk = useCanOpen('sdk');
  const site = data.site;
  const settings = channel.web?.settings;
  if (!site || !settings) return null;
  const key = site.keys.find((item) => item.id === keyId) ?? site.keys[0];
  const settingsLink = allowed('bots.api') ? <Link href="/settings?tab=api">{t('webchat.install.openKeys')}</Link> : null;
  const signed = settings.visitors === 'signed';
  return (
    <details className="stack-xs" open={!channel.lastEventAt}>
      <summary className="small">{t('webchat.install.title')}</summary>
      <div className="stack">
        {canOpenSdk ? (
          <div className="row wrap">
            <ButtonLink href={studioHref('bots', 'chat', { subject: { kind: 'bot', id: data.bot.id } })} icon="code" small>
              {t('webchat.install.studio')}
            </ButtonLink>
            <span className="hint">{t('webchat.install.studioHint')}</span>
          </div>
        ) : null}
        {site.servers ? null : (
          <p className="notice warn small">
            {t('webchat.install.noServer')} {settingsLink}
          </p>
        )}
        {site.apiUrl ? null : <p className="notice warn small">{t('apiServer.noAddress')}</p>}
        {key && site.apiUrl ? (
          <>
            <div className="row wrap">
              <Segmented<InstallWay> value={way} onChange={setWay} options={INSTALL_WAYS.map((value) => ({ value, label: t(`webchat.install.way.${value}`) }))} />
              {site.keys.length > 1 ? (
                <SelectBox className="select" value={key.id} onChange={(event) => setKeyId(event.target.value)} aria-label={t('webchat.install.key')}>
                  {site.keys.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </SelectBox>
              ) : null}
            </div>
            {way === 'script' ? <span className="hint">{t('webchat.install.scriptHint')}</span> : <CommandBlock command={INSTALL_COMMAND} />}
            <CommandBlock command={installSnippet(way, { apiUrl: site.apiUrl, bot: data.bot.id, publishableKey: key.value, signed })} />
            <span className="hint">{t('webchat.install.sites', { sites: key.origins.join(', ') })}</span>
            {signed ? (
              <div className="stack-xs">
                <span className="small">{t('webchat.install.signed')}</span>
                <CommandBlock command={sessionSnippet({ apiUrl: site.apiUrl, bot: data.bot.id, publishableKey: key.value })} />
              </div>
            ) : null}
          </>
        ) : null}
        {key ? null : (
          <p className="notice small">
            {t(allowed('bots.api') ? 'webchat.install.noKey' : 'webchat.install.askKey')} {settingsLink}
          </p>
        )}
      </div>
    </details>
  );
}

export function webSummary(channel: ChannelView, t: ReturnType<typeof useTranslator>): string | null {
  const settings = channel.web?.settings;
  if (!settings) return null;
  const { appearance } = settings;
  return [t(`webchat.visitors.${settings.visitors}`), t(`webchat.preset.${appearance.preset}`), t(`webchat.layout.${appearance.layout}`), !WITH_BUTTON.includes(appearance.layout) ? null : appearance.position ? t('webchat.field.position') : t(`webchat.corner.${appearance.corner}`)].filter(Boolean).join(' · ');
}
