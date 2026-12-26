'use client';

import { useState, useTransition } from 'react';
import type { ChannelDraft, ChannelEditView, ChannelKind } from '@/core/notifications/channels';
import { CHANNEL_KINDS, CHANNEL_LABEL } from '@/core/notifications/channels';
import type { NotificationKind } from '@/core/notifications/types';
import { NOTIFICATION_GROUPS, SELECTABLE_KINDS } from '@/core/notifications/types';
import { useAllowed } from '@/features/access/components/access-provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, CopyButton, Modal, Segmented } from '@/shared/ui/interactive';
import { Chip } from '@/shared/ui/primitives';
import { deleteChannelAction, saveChannelAction, testChannelAction, updateChannelAction } from '../actions';
import { PasswordInput } from '@/shared/ui/password-input';
import { SelectBox } from '@/shared/ui/select-box';

type Severity = 'INFO' | 'WARN' | 'CRIT';

export interface ChannelRow {
  id: string;
  name: string;
  kind: string;
  minSeverity: Severity;
  kinds: string[];
  locale: 'en' | 'tr';
  enabled: boolean;
  /** Present only for people who may change the channel. */
  config: ChannelEditView | null;
  target: string | null;
  createdAt: number;
  deliveries: { ok: boolean; error: string | null; at: number }[];
}

interface Draft {
  name: string;
  channelKind: ChannelKind;
  url: string;
  secret: string;
  clearSecret: boolean;
  headers: { name: string; value: string; kept: boolean }[];
  region: 'us' | 'eu';
  to: string;
  locale: 'en' | 'tr';
  minSeverity: Severity;
  mode: 'all' | 'only';
  kinds: NotificationKind[];
  enabled: boolean;
}

export function channelLabel(kind: string, t: ReturnType<typeof useTranslator>): string {
  return kind === 'email' ? t('mail.title') : (CHANNEL_LABEL[kind as ChannelKind] ?? kind);
}

function draftOf(channel: ChannelRow | null, locale: Draft['locale']): Draft {
  const kinds = (channel?.kinds ?? []).filter((kind): kind is NotificationKind => (SELECTABLE_KINDS as readonly string[]).includes(kind));
  const config = channel?.config ?? null;
  return {
    name: channel?.name ?? '',
    channelKind: config?.kind ?? (channel && (CHANNEL_KINDS as readonly string[]).includes(channel.kind) ? (channel.kind as ChannelKind) : 'slack'),
    url: config?.kind === 'slack' || config?.kind === 'webhook' ? config.url : '',
    secret: '',
    clearSecret: false,
    headers: config?.kind === 'webhook' ? config.headers.map((header) => ({ name: header.name, value: '', kept: header.hasValue })) : [],
    region: config?.kind === 'opsgenie' ? config.region : 'us',
    to: config?.kind === 'email' ? config.to.join(', ') : '',
    locale: channel?.locale ?? locale,
    minSeverity: channel?.minSeverity ?? 'WARN',
    mode: kinds.length ? 'only' : 'all',
    kinds,
    enabled: channel?.enabled ?? true,
  };
}

function sameDraft(a: Draft, b: Draft): boolean {
  return (
    a.name === b.name &&
    a.channelKind === b.channelKind &&
    a.url === b.url &&
    a.secret === b.secret &&
    a.region === b.region &&
    a.to === b.to &&
    JSON.stringify(a.headers) === JSON.stringify(b.headers) &&
    a.locale === b.locale &&
    a.minSeverity === b.minSeverity &&
    a.mode === b.mode &&
    a.enabled === b.enabled &&
    [...a.kinds].sort().join() === [...b.kinds].sort().join()
  );
}

/**
 * One place for everything about a channel: where it posts, in which language, from which
 * severity up and which kinds of event. Used both to add a channel and to change one.
 */
export function ChannelDialog({ projectId, channel, open, onClose, mailReady }: { projectId: string; channel: ChannelRow | null; open: boolean; onClose: () => void; mailReady: boolean }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const locale = useLocale();
  const initial = draftOf(channel, locale);
  const [draft, setDraft] = useState<Draft>(initial);
  const [error, setError] = useState<string | null>(null);
  const [tested, setTested] = useState<{ ok: boolean; error: string | null } | null>(null);
  const [pending, start] = useTransition();
  const dirty = !sameDraft(draft, initial);
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((current) => ({ ...current, [key]: value }));
  const toggle = (kind: NotificationKind, on: boolean) => set('kinds', on ? [...new Set([...draft.kinds, kind])] : draft.kinds.filter((item) => item !== kind));

  const save = () =>
    start(async () => {
      setError(null);
      if (draft.mode === 'only' && draft.kinds.length === 0) {
        setError('channel.error.noKinds');
        return;
      }
      const input = { name: draft.name, config: configOf(draft, channel?.config ?? null), locale: draft.locale, minSeverity: draft.minSeverity, kinds: draft.mode === 'all' ? [] : draft.kinds, enabled: draft.enabled };
      const result = channel ? await updateChannelAction(channel.id, input) : await saveChannelAction(projectId, input);
      if (result && 'error' in result) setError(result.error);
      else onClose();
    });

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={
        <span className="row" style={{ gap: 8 }}>
          <Icon name="send" size={16} />
          {channel ? channel.name : t('channel.add')}
          <Chip tone="accent">{channelLabel(draft.channelKind, t)}</Chip>
        </span>
      }
      footer={
        <div className="row spread wrap" style={{ width: '100%' }}>
          <div className="row wrap">
            {channel ? (
              <>
                <ConfirmButton
                  label={t('common.delete')}
                  icon="trash"
                  small
                  variant="ghost"
                  title={t('channel.deleteTitle', { name: channel.name })}
                  body={t('channel.deleteBody')}
                  confirmLabel={t('common.delete')}
                  onConfirm={async () => {
                    await deleteChannelAction(channel.id);
                    onClose();
                  }}
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={pending || dirty || !allowed('notifications.channels.test')}
                  title={dirty ? t('channel.testSaveFirst') : undefined}
                  onClick={() =>
                    start(async () => {
                      setTested(null);
                      setTested(await testChannelAction(channel.id));
                    })
                  }
                >
                  <Icon name="zap" size={14} />
                  {t('channel.testOne')}
                </button>
              </>
            ) : null}
          </div>
          <div className="row">
            <button type="button" className="btn" onClick={onClose}>
              {t('common.cancel')}
            </button>
            <button type="button" className="btn btn-primary" disabled={pending || (channel !== null && !dirty)} onClick={save}>
              {pending ? <Icon name="refresh" size={14} className="spin" /> : <Icon name="check" size={14} />}
              {channel ? t('common.save') : t('channel.add')}
            </button>
          </div>
        </div>
      }
    >
      <form
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <div className="form-grid">
          <div className="field">
            <label htmlFor="ch-name">{t('channel.field.name')}</label>
            <input id="ch-name" className="input" value={draft.name} onChange={(event) => set('name', event.target.value)} maxLength={80} required autoComplete="off" />
            <span className="hint">{t('channel.field.nameHint')}</span>
          </div>
          <div className="field">
            <label htmlFor="ch-locale">{t('channel.field.locale')}</label>
            <SelectBox id="ch-locale" className="select" value={draft.locale} onChange={(event) => set('locale', event.target.value as 'en' | 'tr')}>
              <option value="en">English</option>
              <option value="tr">Türkçe</option>
            </SelectBox>
            <span className="hint">{t('channel.field.localeHint')}</span>
          </div>
          <div className="field full">
            <span className="label">{t('channel.field.kind')}</span>
            <Segmented<ChannelKind> value={draft.channelKind} onChange={(value) => set('channelKind', value)} options={CHANNEL_KINDS.map((value) => ({ value, label: channelLabel(value, t) }))} />
            <span className="hint">{t(`channel.kindHint.${draft.channelKind}` as MessageKey)}</span>
          </div>
          <TargetFields draft={draft} set={set} saved={channel?.config ?? null} mailReady={mailReady} />
          <div className="field full">
            <span className="label">{t('channel.field.minSeverity')}</span>
            <Segmented<Severity>
              value={draft.minSeverity}
              onChange={(value) => set('minSeverity', value)}
              options={(['INFO', 'WARN', 'CRIT'] as const).map((value) => ({ value, label: t(`severity.${value}`) }))}
            />
            <span className="hint">{t(`channel.floor.${draft.minSeverity}` as MessageKey)}</span>
          </div>
          <div className="field full">
            <span className="label">{t('channel.field.kinds')}</span>
            <Segmented<'all' | 'only'>
              value={draft.mode}
              onChange={(value) => set('mode', value)}
              options={[
                { value: 'all', label: t('channel.allKinds') },
                { value: 'only', label: t('channel.onlyKinds') },
              ]}
            />
            <span className="hint">{draft.mode === 'all' ? t('channel.allKindsHint') : t('channel.onlyKindsHint', { count: draft.kinds.length, total: SELECTABLE_KINDS.length })}</span>
            {draft.mode === 'only' ? (
              <div className="kind-groups">
                {NOTIFICATION_GROUPS.map((group) => {
                  const all = group.kinds.every((kind) => draft.kinds.includes(kind));
                  return (
                    <fieldset key={group.key} className="kind-group">
                      <div className="kind-group-head">
                        <b className="small">{t(`notif.group.${group.key}` as MessageKey)}</b>
                        <button
                          type="button"
                          className="link-btn"
                          onClick={() => set('kinds', all ? draft.kinds.filter((kind) => !group.kinds.includes(kind)) : [...new Set([...draft.kinds, ...group.kinds])])}
                        >
                          {all ? t('channel.groupNone') : t('channel.groupAll')}
                        </button>
                      </div>
                      {group.kinds.map((kind) => (
                        <label key={kind} className="check">
                          <input type="checkbox" checked={draft.kinds.includes(kind)} onChange={(event) => toggle(kind, event.target.checked)} />
                          <span className="kind-option">
                            <span>{t(`notif.kind.${kind}` as MessageKey)}</span>
                            <span className="hint">{t(`notif.kindAbout.${kind}` as MessageKey)}</span>
                          </span>
                        </label>
                      ))}
                    </fieldset>
                  );
                })}
              </div>
            ) : null}
          </div>
          <div className="field full">
            <label className="check">
              <input type="checkbox" checked={draft.enabled} onChange={(event) => set('enabled', event.target.checked)} />
              {t('channel.field.enabled')}
            </label>
          </div>
        </div>
        {error ? <div className="error-text small">{t(error as MessageKey)}</div> : null}
        {tested ? <div className={`notice small ${tested.ok ? 'ok' : 'crit'}`}>{tested.ok ? t('channel.testSent') : t('channel.testFailed', { error: tested.error ?? '' })}</div> : null}
        {channel?.deliveries.length ? (
          <div className="stack" style={{ gap: 6 }}>
            <span className="eyebrow">{t('channel.recent')}</span>
            <div className="delivery-list">
              {channel.deliveries.map((delivery, index) => (
                <div key={index} className="row xs">
                  <Chip tone={delivery.ok ? 'ok' : 'crit'}>
                    <Icon name={delivery.ok ? 'check' : 'x'} size={11} />
                    {delivery.ok ? t('channel.delivered') : t('channel.failed')}
                  </Chip>
                  <span className="faint">{format.dateTime(delivery.at)}</span>
                  {delivery.error ? <span className="error-text">{delivery.error}</span> : null}
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </form>
    </Modal>
  );
}

function configOf(draft: Draft, saved: ChannelEditView | null): ChannelDraft {
  const same = saved?.kind === draft.channelKind;
  switch (draft.channelKind) {
    case 'slack':
      return { kind: 'slack', url: draft.url };
    case 'webhook':
      return { kind: 'webhook', url: draft.url, signingSecret: draft.secret ? draft.secret : !draft.clearSecret && same && saved?.kind === 'webhook' && saved.hasSigningSecret ? null : '', headers: draft.headers.map((header) => ({ name: header.name, value: header.value })) };
    case 'pagerduty':
      return { kind: 'pagerduty', routingKey: draft.secret || (same ? null : '') };
    case 'opsgenie':
      return { kind: 'opsgenie', apiKey: draft.secret || (same ? null : ''), region: draft.region };
    case 'email':
      return { kind: 'email', to: draft.to.split(/[\s,;]+/).filter(Boolean) };
  }
}

function TargetFields({ draft, set, saved, mailReady }: { draft: Draft; set: <K extends keyof Draft>(key: K, value: Draft[K]) => void; saved: ChannelEditView | null; mailReady: boolean }) {
  const t = useTranslator();
  const same = saved?.kind === draft.channelKind ? saved : null;
  if (draft.channelKind === 'slack' || draft.channelKind === 'webhook') {
    return (
      <>
        <div className="field full">
          <label htmlFor="ch-url">{t(draft.channelKind === 'slack' ? 'channel.field.webhook' : 'channel.field.url')}</label>
          <div className="input-group">
            <input id="ch-url" className="input mono" type="url" inputMode="url" value={draft.url} onChange={(event) => set('url', event.target.value)} autoComplete="off" spellCheck={false} required />
            {draft.url ? <CopyButton text={draft.url} /> : null}
          </div>
          <span className="hint">{t(draft.channelKind === 'slack' ? 'channel.field.webhookHint' : 'channel.field.urlHint')}</span>
        </div>
        {draft.channelKind === 'webhook' ? (
          <>
            <div className="field full">
              <label htmlFor="ch-secret">{t('channel.field.signingSecret')}</label>
              <PasswordInput id="ch-secret" className="input mono" value={draft.secret} onChange={(event) => set('secret', event.target.value)} autoComplete="new-password" disabled={draft.clearSecret} placeholder={same?.kind === 'webhook' && same.hasSigningSecret ? t('channel.keepSecret') : ''} />
              {same?.kind === 'webhook' && same.hasSigningSecret ? (
                <label className="check small">
                  <input type="checkbox" checked={draft.clearSecret} onChange={(event) => set('clearSecret', event.target.checked)} />
                  {t('channel.clearSecret')}
                </label>
              ) : null}
              <span className="hint">{t('channel.field.signingSecretHint')}</span>
            </div>
            <div className="field full">
              <span className="label">{t('channel.field.headers')}</span>
              <div className="stack" style={{ gap: 6 }}>
                {draft.headers.map((header, index) => (
                  <div key={index} className="row" style={{ gap: 6 }}>
                    <input className="input input-sm mono" placeholder="Authorization" value={header.name} onChange={(event) => set('headers', draft.headers.map((item, at) => (at === index ? { ...item, name: event.target.value } : item)))} aria-label={t('channel.field.headerName')} />
                    <PasswordInput className="input input-sm mono grow" value={header.value} placeholder={header.kept ? t('channel.keepSecret') : ''} onChange={(event) => set('headers', draft.headers.map((item, at) => (at === index ? { ...item, value: event.target.value } : item)))} aria-label={t('channel.field.headerValue')} autoComplete="new-password" />
                    <button type="button" className="icon-btn" aria-label={t('common.delete')} onClick={() => set('headers', draft.headers.filter((_, at) => at !== index))}>
                      <Icon name="x" size={14} />
                    </button>
                  </div>
                ))}
                {draft.headers.length < 10 ? (
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => set('headers', [...draft.headers, { name: '', value: '', kept: false }])}>
                    <Icon name="plus" size={13} />
                    {t('channel.addHeader')}
                  </button>
                ) : null}
              </div>
              <span className="hint">{t('channel.field.headersHint')}</span>
            </div>
          </>
        ) : null}
      </>
    );
  }
  if (draft.channelKind === 'pagerduty' || draft.channelKind === 'opsgenie') {
    const hint = same && (same.kind === 'pagerduty' || same.kind === 'opsgenie') ? same.hint : null;
    return (
      <>
        <div className="field full">
          <label htmlFor="ch-key">{t(draft.channelKind === 'pagerduty' ? 'channel.field.routingKey' : 'channel.field.apiKey')}</label>
          <PasswordInput id="ch-key" className="input mono" value={draft.secret} onChange={(event) => set('secret', event.target.value)} autoComplete="new-password" placeholder={hint ? t('channel.keepKey', { hint }) : ''} required={!hint} />
          <span className="hint">{t(draft.channelKind === 'pagerduty' ? 'channel.field.routingKeyHint' : 'channel.field.apiKeyHint')}</span>
        </div>
        {draft.channelKind === 'opsgenie' ? (
          <div className="field">
            <label htmlFor="ch-region">{t('channel.field.region')}</label>
            <SelectBox id="ch-region" className="select" value={draft.region} onChange={(event) => set('region', event.target.value as 'us' | 'eu')}>
              <option value="us">US · api.opsgenie.com</option>
              <option value="eu">EU · api.eu.opsgenie.com</option>
            </SelectBox>
          </div>
        ) : null}
      </>
    );
  }
  return (
    <div className="field full">
      <label htmlFor="ch-to">{t('channel.field.to')}</label>
      <input id="ch-to" className="input" value={draft.to} onChange={(event) => set('to', event.target.value)} placeholder="oncall@example.com, ops@example.com" autoComplete="off" required />
      <span className="hint">{t('channel.field.toHint')}</span>
      {!mailReady ? <div className="notice warn small">{t('channel.mailMissing')}</div> : null}
    </div>
  );
}
