'use client';

import { useState, useTransition } from 'react';
import type { ReactNode } from 'react';
import type { MeetBackend, MeetLanguage, MeetSettings, MeetTranscription, MeetingMode, RecallRegion } from '@/core/meet/model';
import { MAX_WAKE_WORDS, MEETING_MODES, MEET_BACKENDS, MEET_LANGUAGES, MEET_LOCALE, MEET_TRANSCRIPTIONS, RECALL_REGIONS, meetLanguageProblem } from '@/core/meet/model';
import type { SlackAskers, SlackSettings } from '@/core/slack/model';
import { SLACK_ASKERS, slackManifest } from '@/core/slack/model';
import type { WhatsAppContacts, WhatsAppVia } from '@/core/whatsapp/model';
import { DEFAULT_GRAPH_VERSION, WHATSAPP_CONTACTS, WHATSAPP_VIA, contactId } from '@/core/whatsapp/model';
import type { BotDetail, ChannelView } from '@/services/bots/views';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { translateDynamic } from '@/shared/i18n/translate';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, CopyButton, Segmented } from '@/shared/ui/interactive';
import { PasswordInput } from '@/shared/ui/password-input';
import { Chip, Empty, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import type { FormResult } from '@/features/settings/actions';
import { FormResultLine } from '@/features/settings/components/form-result';
import type { TemplatesRead } from '../actions';
import { deleteChannelAction, saveMeetChannelAction, saveSlackChannelAction, saveWhatsAppChannelAction, setChannelEnabledAction, testMeetChannelAction, testSlackChannelAction, testWhatsAppChannelAction } from '../actions';
import { channelStatus, channelTone } from './bot-bits';
import { WebForm, WebInstall, webSummary } from './web-channel';

type Projects = { id: string; slug: string; name: string }[];

function splitList(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[\s,]+/)
        .map((item) => item.trim().toUpperCase())
        .filter(Boolean),
    ),
  ];
}

function mapText(map: Record<string, string>, projects: Projects): string {
  return Object.entries(map)
    .map(([channel, id]) => `${channel}=${projects.find((project) => project.id === id)?.slug ?? id}`)
    .join('\n');
}

function readMap(text: string, projects: Projects): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const [channel, slug] = trimmed.split('=').map((part) => part.trim());
    const project = projects.find((item) => item.slug === slug || item.id === slug);
    if (!channel || !project) return null;
    out[channel.toUpperCase()] = project.id;
  }
  return out;
}

const BLANK: SlackSettings = { channels: [], allowDms: true, askers: 'members', userIds: [], defaultProjectId: null, channelProjects: {}, ticketRoom: '' };

function SlackForm({ data, channel, onDone }: { data: BotDetail; channel: ChannelView | null; onDone: () => void }) {
  const t = useTranslator();
  const base = channel?.slack?.settings ?? { ...BLANK, askers: data.bot.audience === 'external' ? ('anyone' as const) : ('members' as const) };
  const projects: Projects = data.grants.map((grant) => ({ id: grant.projectId, slug: grant.slug, name: grant.name }));
  const [enabled, setEnabled] = useState(channel ? channel.enabled || channel.needsKeys : true);
  const [askers, setAskers] = useState<SlackAskers>(base.askers);
  const [userIds, setUserIds] = useState<string[]>(base.userIds);
  const [channels, setChannels] = useState(base.channels.join(', '));
  const [allowDms, setAllowDms] = useState(base.allowDms);
  const [defaultProjectId, setDefaultProjectId] = useState<string | null>(base.defaultProjectId && projects.some((project) => project.id === base.defaultProjectId) ? base.defaultProjectId : null);
  const [channelMap, setChannelMap] = useState(mapText(base.channelProjects, projects));
  const [ticketRoom, setTicketRoom] = useState(base.ticketRoom);
  const [botToken, setBotToken] = useState('');
  const [appToken, setAppToken] = useState('');
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  const manifest = JSON.stringify(slackManifest(data.bot.name, data.bot.description || t('bots.slack.manifestDescription', { name: data.bot.name })), null, 2);

  const save = () =>
    start(async () => {
      const channelProjects = readMap(channelMap, projects);
      if (!channelProjects) {
        setResult({ error: 'slack.error.channelMap' });
        return;
      }
      const saved = await saveSlackChannelAction(data.bot.id, channel?.id ?? null, {
        enabled,
        botToken,
        appToken,
        settings: { channels: splitList(channels), allowDms, askers, userIds: askers === 'members' ? userIds : [], defaultProjectId, channelProjects, ticketRoom },
      });
      setResult(saved);
      if (saved && 'ok' in saved) {
        setBotToken('');
        setAppToken('');
        onDone();
      }
    });

  return (
    <form
      className="form bot-card"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <div className="form-grid">
        <div className="field">
          <label htmlFor="slack-bot-token">{t('slack.field.botToken')}</label>
          <PasswordInput id="slack-bot-token" className="input mono" value={botToken} onChange={(event) => setBotToken(event.target.value)} autoComplete="off" placeholder={channel?.slack?.botTokenHint ? `${t('channel.keepSecret')} (${channel.slack.botTokenHint})` : 'xoxb-…'} />
          <span className="hint">{t('slack.field.botTokenHint')}</span>
        </div>
        <div className="field">
          <label htmlFor="slack-app-token">{t('slack.field.appToken')}</label>
          <PasswordInput id="slack-app-token" className="input mono" value={appToken} onChange={(event) => setAppToken(event.target.value)} autoComplete="off" placeholder={channel?.slack?.appTokenHint ? `${t('channel.keepSecret')} (${channel.slack.appTokenHint})` : 'xapp-…'} />
          <span className="hint">{t('slack.field.appTokenHint')}</span>
        </div>
      </div>
      <div className="row wrap">
        <CopyButton text={manifest} label={t('slack.manifest.copyFor', { name: data.bot.name })} />
        <span className="hint">{t('slack.manifest.perBot')}</span>
      </div>

      <div className="field">
        <span className="label">{t('bots.slack.askers')}</span>
        <Segmented<SlackAskers> value={askers} onChange={setAskers} options={SLACK_ASKERS.map((value) => ({ value, label: t(`bots.slack.askers.${value}`) }))} />
        <span className="hint">{t(`bots.slack.askers.${askers}Hint`)}</span>
      </div>
      {askers === 'members' ? (
        <fieldset className="bot-group stack-xs">
          <legend className="label">{t('slack.field.users')}</legend>
          <span className="hint">{t('slack.field.usersHint')}</span>
          <div className="check-grid">
            {data.users.map((user) => (
              <label key={user.id} className="check">
                <input type="checkbox" checked={userIds.includes(user.id)} onChange={(event) => setUserIds((current) => (event.target.checked ? [...current, user.id] : current.filter((id) => id !== user.id)))} />
                <span className="check-two">
                  {user.name}
                  <small>{user.email}</small>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}

      <div className="form-grid">
        <div className="field">
          <label htmlFor="slack-channels">{t('slack.field.channels')}</label>
          <input id="slack-channels" className="input mono" value={channels} onChange={(event) => setChannels(event.target.value)} placeholder="C0123ABCD, C0456EFGH" spellCheck={false} />
          <span className="hint">{t('slack.field.channelsHint')}</span>
        </div>
        <div className="field">
          <span className="label">{t('slack.field.dms')}</span>
          <label className="check">
            <input type="checkbox" checked={allowDms} onChange={(event) => setAllowDms(event.target.checked)} />
            {t('slack.field.dmsHint')}
          </label>
        </div>
        <div className="field">
          <label htmlFor="slack-default">{t('slack.field.defaultProject')}</label>
          <SelectBox id="slack-default" className="select" value={defaultProjectId ?? ''} onChange={(event) => setDefaultProjectId(event.target.value || null)}>
            <option value="">{t('slack.field.defaultNone')}</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </SelectBox>
          <span className="hint">{t('slack.field.defaultHint')}</span>
        </div>
        <div className="field">
          <label htmlFor="slack-channel-map">{t('slack.field.channelMap')}</label>
          <textarea id="slack-channel-map" className="input mono" rows={3} value={channelMap} onChange={(event) => setChannelMap(event.target.value)} placeholder={projects[0] ? `C0123ABCD=${projects[0].slug}` : 'C0123ABCD=project'} spellCheck={false} />
          <span className="hint">{t('slack.field.channelMapHint')}</span>
        </div>
        <div className="field">
          <label htmlFor="slack-ticket-room">{t('slack.field.ticketRoom')}</label>
          <input id="slack-ticket-room" className="input mono" value={ticketRoom} onChange={(event) => setTicketRoom(event.target.value)} placeholder="C0123ABCD" spellCheck={false} />
          <span className="hint">{t('slack.field.ticketRoomHint')}</span>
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
        <button type="button" className="btn" disabled={pending} onClick={() => start(async () => setResult(await testSlackChannelAction(data.bot.id, channel?.id ?? null, { botToken, appToken })))}>
          {t('slack.test.run')}
        </button>
        <button type="button" className="btn btn-ghost" disabled={pending} onClick={onDone}>
          {t('common.cancel')}
        </button>
      </div>
      <FormResultLine result={result} />
    </form>
  );
}

function ChannelCard({ data, channel, title, summary, children, onEdit }: { data: BotDetail; channel: ChannelView; title: string; summary: string | null; children?: ReactNode; onEdit: () => void }) {
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  const live = channel.enabled && data.bot.enabled;
  const times = [channel.connectedAt ? t('bots.channel.connectedAt', { time: format.ago(channel.connectedAt) }) : null, channel.lastEventAt ? t('bots.channel.lastEvent', { time: format.ago(channel.lastEventAt) }) : null].filter(Boolean).join(' · ');
  return (
    <div className="bot-card stack-xs">
      <div className="row spread wrap">
        <div className="row" style={{ minWidth: 0 }}>
          <strong className="trunc">{title}</strong>
          {channel.needsKeys ? <Chip tone="warn">{t('bots.channel.status.keys')}</Chip> : <Chip tone={channelTone(live, channel.status)}>{t(`bots.channel.status.${channel.enabled ? channelStatus(channel.status) : 'off'}`)}</Chip>}
        </div>
        <div className="row">
          {channel.needsKeys ? null : (
            <button type="button" className="btn btn-sm" disabled={pending} onClick={() => start(async () => setResult(await setChannelEnabledAction(data.bot.id, channel.id, !channel.enabled)))}>
              {channel.enabled ? t('bots.channel.disable') : t('bots.channel.enable')}
            </button>
          )}
          <button type="button" className={channel.needsKeys ? 'btn btn-sm btn-primary' : 'btn btn-sm'} onClick={onEdit}>
            {channel.needsKeys ? t('bots.channel.enterKeys') : t('common.edit')}
          </button>
          <ConfirmButton
            small
            variant="danger"
            icon="trash"
            label={t('common.delete')}
            title={t('bots.channel.deleteTitle', { provider: t(`bots.provider.${channel.provider}`) })}
            body={t('bots.channel.deleteBody')}
            confirmLabel={t('common.delete')}
            disabled={pending}
            onConfirm={async () => setResult(await deleteChannelAction(data.bot.id, channel.id))}
          />
        </div>
      </div>
      {summary ? <div className="small muted">{summary}</div> : null}
      {times ? <div className="xs muted">{times}</div> : null}
      {channel.lastError && channel.status === 'error' ? <p className="notice crit small">{t('slack.lastError', { error: translateDynamic(locale, channel.lastError, undefined, channel.lastError) })}</p> : null}
      {channel.needsKeys ? null : children}
      <FormResultLine result={result} />
    </div>
  );
}

function slackSummary(channel: ChannelView, t: ReturnType<typeof useTranslator>): string | null {
  const settings = channel.slack?.settings;
  if (!settings) return null;
  return [t(`bots.slack.askers.${settings.askers}`), settings.channels.length ? t('bots.slack.channelCount', { count: settings.channels.length }) : t('bots.slack.anyChannel'), settings.allowDms ? t('bots.slack.dmsOn') : t('bots.slack.dmsOff')].join(' · ');
}

function splitContacts(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[\n,;]+/)
        .map(contactId)
        .filter(Boolean),
    ),
  ];
}

function TemplatesLine({ read }: { read: TemplatesRead }) {
  const t = useTranslator();
  if ('count' in read) return <div className="ok-text small">{t('whatsapp.templates.count', { count: read.count })}</div>;
  return (
    <div className="notice warn small">
      {t(`whatsapp.templates.problem.${read.problem}`)}
      {read.detail ? <div className="mono xs">{read.detail}</div> : null}
    </div>
  );
}

function WhatsAppForm({ data, channel, onDone }: { data: BotDetail; channel: ChannelView | null; onDone: () => void }) {
  const t = useTranslator();
  const internal = data.bot.audience === 'internal';
  const base = channel?.whatsapp?.settings ?? { via: 'meta' as const, phoneNumberId: '', phone: '', graphVersion: DEFAULT_GRAPH_VERSION, wabaId: '', contacts: internal ? ('list' as const) : ('anyone' as const), allowList: [], defaultProjectId: null, webhookBase: '' };
  const projects: Projects = data.grants.map((grant) => ({ id: grant.projectId, slug: grant.slug, name: grant.name }));
  const [via, setVia] = useState<WhatsAppVia>(base.via);
  const [enabled, setEnabled] = useState(channel ? channel.enabled || channel.needsKeys : true);
  const [phoneNumberId, setPhoneNumberId] = useState(base.phoneNumberId);
  const [phone, setPhone] = useState(base.phone ? `+${base.phone}` : '');
  const [graphVersion, setGraphVersion] = useState(base.graphVersion);
  const [contacts, setContacts] = useState<WhatsAppContacts>(internal ? 'list' : base.contacts);
  const [allowList, setAllowList] = useState(base.allowList.join('\n'));
  const [defaultProjectId, setDefaultProjectId] = useState<string | null>(base.defaultProjectId && projects.some((project) => project.id === base.defaultProjectId) ? base.defaultProjectId : null);
  const [accessToken, setAccessToken] = useState('');
  const [appSecret, setAppSecret] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [wabaId, setWabaId] = useState(base.wabaId);
  const [templateToken, setTemplateToken] = useState('');
  const [dropToken, setDropToken] = useState(false);
  const [webhookBase, setWebhookBase] = useState(base.webhookBase);
  const [result, setResult] = useState<FormResult | null>(null);
  const [templates, setTemplates] = useState<TemplatesRead | null>(null);
  const [pending, start] = useTransition();
  const gateway = via === 'gateway';
  const readToken = dropToken && !templateToken.trim() ? null : templateToken;
  const path = `/api/bots/whatsapp/${channel?.id ?? '…'}`;
  const shownBase = webhookBase.trim().replace(/\/+$/, '') || data.webhookBase;

  const save = () =>
    start(async () => {
      const saved = await saveWhatsAppChannelAction(data.bot.id, channel?.id ?? null, {
        enabled,
        accessToken,
        appSecret,
        apiKey,
        templateToken: readToken,
        settings: { via, phoneNumberId: gateway ? '' : phoneNumberId.trim(), phone: gateway ? phone.trim() : '', graphVersion: graphVersion.trim(), wabaId: wabaId.trim(), contacts, allowList: contacts === 'list' ? splitContacts(allowList) : [], defaultProjectId, webhookBase: webhookBase.trim() },
      });
      setResult(saved);
      setTemplates(null);
      if (saved && 'ok' in saved) {
        setAccessToken('');
        setAppSecret('');
        setApiKey('');
        setTemplateToken('');
        setDropToken(false);
        onDone();
      }
    });
  const test = () =>
    start(async () => {
      const account = { wabaId: wabaId.trim(), templateToken: readToken };
      const tested = await testWhatsAppChannelAction(data.bot.id, channel?.id ?? null, gateway ? { via, phone: phone.trim(), apiKey, ...account } : { via, phoneNumberId: phoneNumberId.trim(), graphVersion: graphVersion.trim(), accessToken, ...account });
      setResult(tested);
      setTemplates(tested.templates ?? null);
    });

  return (
    <form
      className="form bot-card"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <div className="field">
        <span className="label">{t('whatsapp.field.via')}</span>
        {channel ? <span className="small">{t(`whatsapp.via.${via}`)}</span> : <Segmented<WhatsAppVia> value={via} onChange={setVia} options={WHATSAPP_VIA.map((value) => ({ value, label: t(`whatsapp.via.${value}`) }))} />}
        <span className="hint">{t(`whatsapp.via.${via}Hint`)}</span>
      </div>
      {gateway ? (
        <div className="form-grid">
          <div className="field">
            <label htmlFor="wa-phone">{t('whatsapp.field.phone')}</label>
            <input id="wa-phone" className="input mono" inputMode="tel" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="+90 555 123 45 67" spellCheck={false} required />
            <span className="hint">{t('whatsapp.field.phoneHint')}</span>
          </div>
          <div className="field">
            <label htmlFor="wa-key">{t('whatsapp.field.apiKey')}</label>
            <PasswordInput id="wa-key" className="input mono" value={apiKey} onChange={(event) => setApiKey(event.target.value)} autoComplete="off" placeholder={channel?.whatsapp?.apiKeyHint ? `${t('channel.keepSecret')} (${channel.whatsapp.apiKeyHint})` : 'sk_…'} />
            <span className="hint">{t('whatsapp.field.apiKeyHint')}</span>
          </div>
        </div>
      ) : (
        <div className="form-grid">
          <div className="field">
            <label htmlFor="wa-number">{t('whatsapp.field.phoneNumberId')}</label>
            <input id="wa-number" className="input mono" inputMode="numeric" value={phoneNumberId} onChange={(event) => setPhoneNumberId(event.target.value)} placeholder="106540352242922" spellCheck={false} required />
            <span className="hint">{t('whatsapp.field.phoneNumberIdHint')}</span>
          </div>
          <div className="field">
            <label htmlFor="wa-version">{t('whatsapp.field.version')}</label>
            <input id="wa-version" className="input mono" value={graphVersion} onChange={(event) => setGraphVersion(event.target.value)} placeholder={DEFAULT_GRAPH_VERSION} spellCheck={false} />
            <span className="hint">{t('whatsapp.field.versionHint')}</span>
          </div>
          <div className="field">
            <label htmlFor="wa-token">{t('whatsapp.field.accessToken')}</label>
            <PasswordInput id="wa-token" className="input mono" value={accessToken} onChange={(event) => setAccessToken(event.target.value)} autoComplete="off" placeholder={channel?.whatsapp?.accessTokenHint ? `${t('channel.keepSecret')} (${channel.whatsapp.accessTokenHint})` : 'EAA…'} />
            <span className="hint">{t('whatsapp.field.accessTokenHint')}</span>
          </div>
          <div className="field">
            <label htmlFor="wa-secret">{t('whatsapp.field.appSecret')}</label>
            <PasswordInput id="wa-secret" className="input mono" value={appSecret} onChange={(event) => setAppSecret(event.target.value)} autoComplete="off" placeholder={channel?.whatsapp?.appSecretHint ? `${t('channel.keepSecret')} (${channel.whatsapp.appSecretHint})` : ''} />
            <span className="hint">{t('whatsapp.field.appSecretHint')}</span>
          </div>
        </div>
      )}
      <div className="form-grid">
        <div className="field">
          <label htmlFor="wa-account">{t('whatsapp.field.wabaId')}</label>
          <input id="wa-account" className="input mono" inputMode="numeric" value={wabaId} onChange={(event) => setWabaId(event.target.value)} placeholder="102290129340398" spellCheck={false} />
          <span className="hint">{t(gateway ? 'whatsapp.field.wabaIdHintGateway' : 'whatsapp.field.wabaIdHint')}</span>
        </div>
        {gateway ? (
          <div className="field">
            <label htmlFor="wa-template-token">{t('whatsapp.field.templateToken')}</label>
            <PasswordInput id="wa-template-token" className="input mono" value={templateToken} onChange={(event) => setTemplateToken(event.target.value)} autoComplete="off" placeholder={channel?.whatsapp?.templateTokenHint && !dropToken ? `${t('channel.keepSecret')} (${channel.whatsapp.templateTokenHint})` : 'EAA…'} />
            <span className="hint">{t('whatsapp.field.templateTokenHint')}</span>
            {channel?.whatsapp?.templateTokenHint ? (
              <label className="check small">
                <input type="checkbox" checked={dropToken} onChange={(event) => setDropToken(event.target.checked)} />
                {t('whatsapp.field.templateTokenDrop')}
              </label>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="field">
        <span className="label">{t('whatsapp.field.contacts')}</span>
        {internal ? <span className="hint">{t('whatsapp.field.internalList')}</span> : <Segmented<WhatsAppContacts> value={contacts} onChange={setContacts} options={WHATSAPP_CONTACTS.map((value) => ({ value, label: t(`whatsapp.contacts.${value}`) }))} />}
        {!internal ? <span className="hint">{t(`whatsapp.contacts.${contacts}Hint`)}</span> : null}
      </div>
      <div className="form-grid">
        {contacts === 'list' ? (
          <div className="field">
            <label htmlFor="wa-list">{t('whatsapp.field.allowList')}</label>
            <textarea id="wa-list" className="input mono" rows={4} value={allowList} onChange={(event) => setAllowList(event.target.value)} placeholder={'+90 555 123 45 67\nTR.13491208655302741918'} spellCheck={false} />
            <span className="hint">{t('whatsapp.field.allowListHint')}</span>
          </div>
        ) : null}
        <div className="field">
          <label htmlFor="wa-default">{t('slack.field.defaultProject')}</label>
          <SelectBox id="wa-default" className="select" value={defaultProjectId ?? ''} onChange={(event) => setDefaultProjectId(event.target.value || null)}>
            <option value="">{t('slack.field.defaultNone')}</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </SelectBox>
          <span className="hint">{t('whatsapp.field.defaultHint')}</span>
        </div>
      </div>
      <div className="field">
        <label htmlFor="wa-webhook-base">{t('whatsapp.field.webhookBase')}</label>
        <input id="wa-webhook-base" className="input mono" inputMode="url" value={webhookBase} onChange={(event) => setWebhookBase(event.target.value)} placeholder={data.webhookBase ?? 'https://hooks.example.com'} spellCheck={false} />
        <span className="hint">{t('whatsapp.field.webhookBaseHint')}</span>
        <span className="hint">
          {shownBase ? t(channel ? 'whatsapp.field.webhookWillBe' : 'whatsapp.field.webhookWillBeNew', { url: `${shownBase}${path}` }) : t('whatsapp.field.webhookNoBase')}
        </span>
      </div>
      <label className="check">
        <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
        {t('bots.channel.enabledHint')}
      </label>

      <div className="row wrap">
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {t('common.save')}
        </button>
        <button type="button" className="btn" disabled={pending} onClick={test}>
          {t('slack.test.run')}
        </button>
        <button type="button" className="btn btn-ghost" disabled={pending} onClick={onDone}>
          {t('common.cancel')}
        </button>
      </div>
      <FormResultLine result={result} />
      {templates ? <TemplatesLine read={templates} /> : null}
    </form>
  );
}

function CopyLine({ label, value }: { label: string; value: string }) {
  return (
    <div className="stack-xs" style={{ minWidth: 0 }}>
      <span className="small muted">{label}</span>
      <div className="row" style={{ minWidth: 0 }}>
        <code className="small trunc" style={{ flex: 1, minWidth: 0 }}>
          {value}
        </code>
        <CopyButton text={value} />
      </div>
    </div>
  );
}

function WhatsAppWebhook({ channel }: { channel: ChannelView }) {
  const t = useTranslator();
  const info = channel.whatsapp;
  if (!info) return null;
  const gateway = info.settings.via === 'gateway';
  const custom = Boolean(info.settings.webhookBase);
  return (
    <div className="stack-xs">
      {info.webhookUrl ? (
        <div className="bot-webhook stack-xs">
          <CopyLine label={t(gateway ? 'whatsapp.gateway.webhook.address' : 'whatsapp.webhook.address')} value={info.webhookUrl} />
          <span className="xs muted">{custom ? t('whatsapp.webhook.fromCustom', { url: info.defaultWebhookUrl ?? '—' }) : t('whatsapp.webhook.fromDefault')}</span>
        </div>
      ) : (
        <p className="notice warn small">{t(gateway ? 'whatsapp.gateway.webhook.noUrl' : 'whatsapp.webhook.noUrl')}</p>
      )}
      {info.webhookUrl && !info.webhookUrl.startsWith('https://') ? <p className="notice warn small">{t(gateway ? 'whatsapp.gateway.webhook.notHttps' : 'whatsapp.webhook.notHttps')}</p> : null}
    <details className="stack-xs" open={channel.status === 'idle'}>
      <summary className="small">{t(gateway ? 'whatsapp.gateway.webhook.title' : 'whatsapp.webhook.title')}</summary>
      <div className="stack-xs">
        {gateway && info.webhookSecret ? (
          <>
            <CopyLine label={t('whatsapp.gateway.webhook.secret')} value={info.webhookSecret} />
            <CopyLine label={t('whatsapp.gateway.webhook.header')} value={`Bearer ${info.webhookSecret}`} />
          </>
        ) : null}
        {!gateway && info.verifyToken ? <CopyLine label={t('whatsapp.webhook.verifyToken')} value={info.verifyToken} /> : null}
        <span className="hint">{t(gateway ? 'whatsapp.gateway.webhook.fields' : 'whatsapp.webhook.fields')}</span>
      </div>
    </details>
    </div>
  );
}

function whatsappSummary(data: BotDetail, channel: ChannelView, t: ReturnType<typeof useTranslator>): string | null {
  const settings = channel.whatsapp?.settings;
  if (!settings) return null;
  const project = data.grants.find((grant) => grant.projectId === settings.defaultProjectId);
  return [
    t(`whatsapp.via.${settings.via}`),
    settings.contacts === 'list' ? t('whatsapp.summary.list', { count: settings.allowList.length }) : t('whatsapp.contacts.anyone'),
    project ? t('whatsapp.summary.project', { project: project.name }) : null,
    settings.via === 'meta' ? settings.graphVersion : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

const MEET_BLANK: MeetSettings = { backend: 'recall', region: 'us-west-2', baseUrl: '', language: 'tr', transcription: 'captions', replies: 'chat', voiceName: '', ttsCredentialId: null, wakeWords: [], answerLimit: 40, defaultProjectId: null };

function MeetForm({ data, channel, onDone }: { data: BotDetail; channel: ChannelView | null; onDone: () => void }) {
  const t = useTranslator();
  const base = channel?.meet?.settings ?? MEET_BLANK;
  const projects: Projects = data.grants.map((grant) => ({ id: grant.projectId, slug: grant.slug, name: grant.name }));
  const [enabled, setEnabled] = useState(channel ? channel.enabled || channel.needsKeys : true);
  const [backend, setBackend] = useState<MeetBackend>(base.backend);
  const [region, setRegion] = useState<RecallRegion>(base.region);
  const [baseUrl, setBaseUrl] = useState(base.baseUrl);
  const [language, setLanguage] = useState<MeetLanguage>(base.language);
  const [transcription, setTranscription] = useState<MeetTranscription>(base.transcription);
  const [replies, setReplies] = useState<MeetingMode>(base.replies);
  const [voiceName, setVoiceName] = useState(base.voiceName);
  const [ttsCredentialId, setTtsCredentialId] = useState<string | null>(base.ttsCredentialId && data.gcpCredentials.some((credential) => credential.id === base.ttsCredentialId) ? base.ttsCredentialId : null);
  const [wakeWords, setWakeWords] = useState(base.wakeWords.join(', '));
  const [answerLimit, setAnswerLimit] = useState(String(base.answerLimit));
  const [defaultProjectId, setDefaultProjectId] = useState<string | null>(base.defaultProjectId && projects.some((project) => project.id === base.defaultProjectId) ? base.defaultProjectId : null);
  const [apiKey, setApiKey] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [statusSecret, setStatusSecret] = useState('');
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  const keyHint = channel?.meet?.settings.backend === backend ? channel.meet.apiKeyHint : null;
  const secretHint = channel?.meet?.settings.backend === backend ? channel.meet.webhookSecretHint : null;
  const statusHint = channel?.meet?.settings.backend === backend ? channel.meet.statusSecretHint : null;
  const languageIssue = meetLanguageProblem({ backend, transcription, language, replies, voiceName: voiceName.trim() });

  const settings = () => ({
    backend,
    region,
    baseUrl: backend === 'attendee' ? baseUrl.trim() : '',
    language,
    transcription,
    replies,
    voiceName: voiceName.trim(),
    ttsCredentialId: backend === 'recall' && replies === 'voice' ? ttsCredentialId : null,
    wakeWords: splitList(wakeWords),
    answerLimit: Number(answerLimit) || 0,
    defaultProjectId,
  });

  const save = () =>
    start(async () => {
      const saved = await saveMeetChannelAction(data.bot.id, channel?.id ?? null, { enabled, settings: settings(), apiKey, webhookSecret, statusSecret });
      setResult(saved);
      if (saved && 'ok' in saved) {
        setApiKey('');
        setWebhookSecret('');
        setStatusSecret('');
        onDone();
      }
    });

  return (
    <form
      className="form bot-card"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <div className="field">
        <span className="label">{t('meet.field.backend')}</span>
        <Segmented<MeetBackend> value={backend} onChange={setBackend} options={MEET_BACKENDS.map((value) => ({ value, label: t(`meet.backend.${value}`) }))} />
        <span className="hint">{t(`meet.backend.${backend}Hint`)}</span>
      </div>
      <div className="form-grid">
        {backend === 'recall' ? (
          <div className="field">
            <label htmlFor="meet-region">{t('meet.field.region')}</label>
            <SelectBox id="meet-region" className="select" value={region} onChange={(event) => setRegion(event.target.value as RecallRegion)}>
              {RECALL_REGIONS.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </SelectBox>
            <span className="hint">{t('meet.field.regionHint')}</span>
          </div>
        ) : (
          <div className="field">
            <label htmlFor="meet-base">{t('meet.field.baseUrl')}</label>
            <input id="meet-base" className="input mono" type="url" value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} placeholder="https://attendee.example.com" spellCheck={false} required />
            <span className="hint">{t('meet.field.baseUrlHint')}</span>
          </div>
        )}
        <div className="field">
          <label htmlFor="meet-key">{t('meet.field.apiKey')}</label>
          <PasswordInput id="meet-key" className="input mono" value={apiKey} onChange={(event) => setApiKey(event.target.value)} autoComplete="off" placeholder={keyHint ? `${t('channel.keepSecret')} (${keyHint})` : ''} />
          <span className="hint">{t(`meet.field.apiKeyHint.${backend}`)}</span>
        </div>
        <div className="field">
          <label htmlFor="meet-secret">{t('meet.field.webhookSecret')}</label>
          <PasswordInput id="meet-secret" className="input mono" value={webhookSecret} onChange={(event) => setWebhookSecret(event.target.value)} autoComplete="off" placeholder={secretHint ? `${t('channel.keepSecret')} (${secretHint})` : backend === 'recall' ? 'whsec_…' : ''} />
          <span className="hint">{t(`meet.field.webhookSecretHint.${backend}`)}</span>
        </div>
        {backend === 'recall' ? (
          <div className="field">
            <label htmlFor="meet-status">{t('meet.field.statusSecret')}</label>
            <PasswordInput id="meet-status" className="input mono" value={statusSecret} onChange={(event) => setStatusSecret(event.target.value)} autoComplete="off" placeholder={statusHint ? `${t('channel.keepSecret')} (${statusHint})` : t('meet.field.statusSecretPlaceholder')} />
            <span className="hint">{t('meet.field.statusSecretHint')}</span>
          </div>
        ) : null}
      </div>

      <div className="form-grid">
        <div className="field">
          <label htmlFor="meet-language">{t('meet.field.language')}</label>
          <SelectBox id="meet-language" className="select" value={language} onChange={(event) => setLanguage(event.target.value as MeetLanguage)}>
            {MEET_LANGUAGES.map((value) => (
              <option key={value} value={value}>
                {t(`language.${value}`)}
              </option>
            ))}
          </SelectBox>
          <span className="hint">{t('meet.field.languageHint')}</span>
          {languageIssue && languageIssue !== 'meet.error.voiceLanguage' ? <span className="hint warn-text">{t(languageIssue)}</span> : null}
        </div>
        <div className="field">
          <span className="label">{t('meet.field.transcription')}</span>
          <Segmented<MeetTranscription> value={transcription} onChange={setTranscription} options={MEET_TRANSCRIPTIONS.map((value) => ({ value, label: t(`meet.transcription.${value}`) }))} />
          <span className="hint">{t(`meet.transcription.${transcription}Hint.${backend}`)}</span>
        </div>
      </div>

      <div className="field">
        <span className="label">{t('meet.field.replies')}</span>
        <Segmented<MeetingMode> value={replies} onChange={setReplies} options={MEETING_MODES.map((value) => ({ value, label: t(`meet.mode.${value}`) }))} />
        <span className="hint">{t(`meet.mode.${replies}Hint`)}</span>
      </div>
      {replies === 'voice' ? (
        <div className="form-grid">
          {backend === 'recall' ? (
            <div className="field">
              <label htmlFor="meet-tts">{t('meet.field.voiceCredential')}</label>
              <SelectBox id="meet-tts" className="select" value={ttsCredentialId ?? ''} onChange={(event) => setTtsCredentialId(event.target.value || null)}>
                <option value="">{t('meet.field.voiceCredentialNone')}</option>
                {data.gcpCredentials.map((credential) => (
                  <option key={credential.id} value={credential.id}>
                    {credential.project ? `${credential.name} · ${credential.project}` : credential.name}
                  </option>
                ))}
              </SelectBox>
              <span className="hint">{t('meet.field.voiceCredentialHint')}</span>
            </div>
          ) : null}
          <div className="field">
            <label htmlFor="meet-voice">{t('meet.field.voiceName')}</label>
            <input id="meet-voice" className="input mono" value={voiceName} onChange={(event) => setVoiceName(event.target.value)} placeholder={`${MEET_LOCALE[language]}-Wavenet-A`} spellCheck={false} />
            <span className="hint">{t(`meet.field.voiceNameHint.${backend}`)}</span>
            {languageIssue === 'meet.error.voiceLanguage' ? <span className="hint warn-text">{t('meet.error.voiceLanguage')}</span> : null}
          </div>
        </div>
      ) : null}

      <div className="form-grid">
        <div className="field">
          <label htmlFor="meet-wake">{t('meet.field.wakeWords')}</label>
          <input id="meet-wake" className="input" value={wakeWords} onChange={(event) => setWakeWords(event.target.value)} placeholder={t('meet.field.wakeWordsPlaceholder')} />
          <span className="hint">{t('meet.field.wakeWordsHint', { name: data.bot.name, max: MAX_WAKE_WORDS })}</span>
        </div>
        <div className="field">
          <label htmlFor="meet-limit">{t('meet.field.answerLimit')}</label>
          <input id="meet-limit" className="input" type="number" min={1} max={500} value={answerLimit} onChange={(event) => setAnswerLimit(event.target.value)} />
          <span className="hint">{t('meet.field.answerLimitHint')}</span>
        </div>
        <div className="field">
          <label htmlFor="meet-default">{t('slack.field.defaultProject')}</label>
          <SelectBox id="meet-default" className="select" value={defaultProjectId ?? ''} onChange={(event) => setDefaultProjectId(event.target.value || null)}>
            <option value="">{t('slack.field.defaultNone')}</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </SelectBox>
          <span className="hint">{t('meet.field.defaultHint')}</span>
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
        <button type="button" className="btn" disabled={pending} onClick={() => start(async () => setResult(await testMeetChannelAction(data.bot.id, channel?.id ?? null, { settings: settings(), apiKey })))}>
          {t('slack.test.run')}
        </button>
        <button type="button" className="btn btn-ghost" disabled={pending} onClick={onDone}>
          {t('common.cancel')}
        </button>
      </div>
      <FormResultLine result={result} />
    </form>
  );
}

function MeetWebhook({ channel }: { channel: ChannelView }) {
  const t = useTranslator();
  const info = channel.meet;
  if (!info) return null;
  return (
    <details className="stack-xs" open={channel.status === 'idle'}>
      <summary className="small">{t('meet.webhook.title')}</summary>
      <div className="stack-xs">
        {info.webhookUrl ? <CopyLine label={t('meet.webhook.url')} value={info.webhookUrl} /> : <p className="notice warn small">{t('meet.webhook.noUrl')}</p>}
        {info.webhookUrl && !info.webhookUrl.startsWith('https://') ? <p className="notice warn small">{t('meet.webhook.notHttps')}</p> : null}
        <span className="hint">{t(`meet.webhook.hint.${info.settings.backend}`)}</span>
      </div>
    </details>
  );
}

function meetSummary(data: BotDetail, channel: ChannelView, t: ReturnType<typeof useTranslator>): string | null {
  const settings = channel.meet?.settings;
  if (!settings) return null;
  const project = data.grants.find((grant) => grant.projectId === settings.defaultProjectId);
  let where = settings.region as string;
  if (settings.backend === 'attendee') {
    try {
      where = new URL(settings.baseUrl).host;
    } catch {
      where = settings.baseUrl;
    }
  }
  return [where, t(`language.${settings.language}`), t(`meet.transcription.${settings.transcription}`), t(`meet.mode.${settings.replies}`), project ? t('whatsapp.summary.project', { project: project.name }) : null].filter(Boolean).join(' · ');
}

export function BotChannels({ data }: { data: BotDetail }) {
  const t = useTranslator();
  const slack = data.channels.filter((channel) => channel.provider === 'slack');
  const numbers = data.channels.filter((channel) => channel.provider === 'whatsapp');
  const rooms = data.channels.filter((channel) => channel.provider === 'meet');
  const sites = data.channels.filter((channel) => channel.provider === 'web');
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const show = (key: string) => setOpen((current) => new Set(current).add(key));
  const hide = (key: string) =>
    setOpen((current) => {
      const next = new Set(current);
      next.delete(key);
      return next;
    });
  const add = (key: string, label: string) =>
    open.has(key) ? null : (
      <button type="button" className="btn btn-sm" onClick={() => show(key)}>
        <Icon name="plus" size={14} />
        {label}
      </button>
    );
  return (
    <div className="stack">
      <p className="small muted">{t('bots.channels.lede', { name: data.bot.name })}</p>
      <Panel title={t('bots.provider.web')} icon="globe" actions={sites.length ? null : add('new-web', t('webchat.add'))}>
        <div className="stack">
          <p className="small muted">{t('webchat.lede')}</p>
          {open.has('new-web') && !sites.length ? <WebForm data={data} channel={null} onDone={() => hide('new-web')} /> : null}
          {sites.map((channel) =>
            open.has(channel.id) ? (
              <WebForm key={channel.id} data={data} channel={channel} onDone={() => hide(channel.id)} />
            ) : (
              <ChannelCard key={channel.id} data={data} channel={channel} title={channel.web?.settings.appearance.title || t('bots.provider.web')} summary={webSummary(channel, t)} onEdit={() => show(channel.id)}>
                <WebInstall data={data} channel={channel} />
              </ChannelCard>
            ),
          )}
          {!sites.length && !open.has('new-web') ? <Empty title={t('webchat.empty')} body={t('webchat.emptyBody')} /> : null}
        </div>
      </Panel>
      <Panel title={t('bots.provider.slack')} icon="message" actions={add('new-slack', t('bots.slack.add'))}>
        <div className="stack">
          <p className="small muted">{t('bots.slack.lede')}</p>
          {open.has('new-slack') ? <SlackForm data={data} channel={null} onDone={() => hide('new-slack')} /> : null}
          {slack.map((channel) =>
            open.has(channel.id) ? (
              <SlackForm key={channel.id} data={data} channel={channel} onDone={() => hide(channel.id)} />
            ) : (
              <ChannelCard key={channel.id} data={data} channel={channel} title={channel.slack?.teamName || t('bots.provider.slack')} summary={slackSummary(channel, t)} onEdit={() => show(channel.id)} />
            ),
          )}
          {!slack.length && !open.has('new-slack') ? <Empty title={t('bots.slack.empty')} /> : null}
          <details className="stack-xs">
            <summary className="small">{t('slack.setup.title')}</summary>
            <ol className="small stack-xs">
              <li>{t('slack.setup.step1')}</li>
              <li>{t('slack.setup.step2')}</li>
              <li>{t('slack.setup.step3')}</li>
              <li>{t('bots.slack.step4')}</li>
              <li>{t('slack.setup.step5')}</li>
            </ol>
          </details>
        </div>
      </Panel>
      <Panel title={t('bots.provider.whatsapp')} icon="phone" actions={add('new-whatsapp', t('bots.whatsapp.add'))}>
        <div className="stack">
          <p className="small muted">{t('bots.whatsapp.lede')}</p>
          {open.has('new-whatsapp') ? <WhatsAppForm data={data} channel={null} onDone={() => hide('new-whatsapp')} /> : null}
          {numbers.map((channel) =>
            open.has(channel.id) ? (
              <WhatsAppForm key={channel.id} data={data} channel={channel} onDone={() => hide(channel.id)} />
            ) : (
              <ChannelCard
                key={channel.id}
                data={data}
                channel={channel}
                title={[channel.whatsapp?.verifiedName, channel.whatsapp?.displayPhone].filter(Boolean).join(' · ') || t('bots.provider.whatsapp')}
                summary={whatsappSummary(data, channel, t)}
                onEdit={() => show(channel.id)}
              >
                <WhatsAppWebhook channel={channel} />
              </ChannelCard>
            ),
          )}
          {!numbers.length && !open.has('new-whatsapp') ? <Empty title={t('bots.whatsapp.empty')} /> : null}
          <details className="stack-xs">
            <summary className="small">{t('whatsapp.setup.title')}</summary>
            <ol className="small stack-xs">
              <li>{t('whatsapp.setup.step1')}</li>
              <li>{t('whatsapp.setup.step2')}</li>
              <li>{t('whatsapp.setup.step3')}</li>
              <li>{t('whatsapp.setup.step4')}</li>
              <li>{t('whatsapp.setup.step5')}</li>
            </ol>
          </details>
          <details className="stack-xs">
            <summary className="small">{t('whatsapp.gateway.setup.title')}</summary>
            <ol className="small stack-xs">
              <li>{t('whatsapp.gateway.setup.step1')}</li>
              <li>{t('whatsapp.gateway.setup.step2')}</li>
              <li>{t('whatsapp.gateway.setup.step3')}</li>
              <li>{t('whatsapp.gateway.setup.step4')}</li>
              <li>{t('whatsapp.gateway.setup.step5')}</li>
            </ol>
          </details>
        </div>
      </Panel>
      <Panel title={t('bots.provider.meet')} icon="video" actions={add('new-meet', t('bots.meet.add'))}>
        <div className="stack">
          <p className="small muted">{t('bots.meet.lede')}</p>
          {open.has('new-meet') ? <MeetForm data={data} channel={null} onDone={() => hide('new-meet')} /> : null}
          {rooms.map((channel) =>
            open.has(channel.id) ? (
              <MeetForm key={channel.id} data={data} channel={channel} onDone={() => hide(channel.id)} />
            ) : (
              <ChannelCard key={channel.id} data={data} channel={channel} title={channel.meet ? t(`meet.backend.${channel.meet.settings.backend}`) : t('bots.provider.meet')} summary={meetSummary(data, channel, t)} onEdit={() => show(channel.id)}>
                <MeetWebhook channel={channel} />
              </ChannelCard>
            ),
          )}
          {!rooms.length && !open.has('new-meet') ? <Empty title={t('bots.meet.empty')} /> : null}
          <details className="stack-xs">
            <summary className="small">{t('meet.setup.title')}</summary>
            <ol className="small stack-xs">
              <li>{t('meet.setup.step1')}</li>
              <li>{t('meet.setup.step2')}</li>
              <li>{t('meet.setup.step3')}</li>
              <li>{t('meet.setup.step4')}</li>
              <li>{t('meet.setup.step5')}</li>
            </ol>
          </details>
        </div>
      </Panel>
    </div>
  );
}
