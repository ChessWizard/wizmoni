'use client';

import { useState, useTransition } from 'react';
import type { NotificationKind } from '@/core/notifications/types';
import { NOTIFICATION_GROUPS, SELECTABLE_KINDS } from '@/core/notifications/types';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, CopyButton, Modal, Segmented } from '@/shared/ui/interactive';
import { Chip } from '@/shared/ui/primitives';
import { deleteChannelAction, saveChannelAction, testChannelAction, updateChannelAction } from '../actions';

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
  webhookUrl: string | null;
  createdAt: number;
  deliveries: { ok: boolean; error: string | null; at: number }[];
}

interface Draft {
  name: string;
  webhookUrl: string;
  locale: 'en' | 'tr';
  minSeverity: Severity;
  mode: 'all' | 'only';
  kinds: NotificationKind[];
  enabled: boolean;
}

function draftOf(channel: ChannelRow | null): Draft {
  const kinds = (channel?.kinds ?? []).filter((kind): kind is NotificationKind => (SELECTABLE_KINDS as readonly string[]).includes(kind));
  return {
    name: channel?.name ?? '',
    webhookUrl: channel?.webhookUrl ?? '',
    locale: channel?.locale ?? 'en',
    minSeverity: channel?.minSeverity ?? 'WARN',
    mode: kinds.length ? 'only' : 'all',
    kinds,
    enabled: channel?.enabled ?? true,
  };
}

function sameDraft(a: Draft, b: Draft): boolean {
  return (
    a.name === b.name &&
    a.webhookUrl === b.webhookUrl &&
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
export function ChannelDialog({ projectId, channel, open, onClose }: { projectId: string; channel: ChannelRow | null; open: boolean; onClose: () => void }) {
  const t = useTranslator();
  const format = useFormat();
  const initial = draftOf(channel);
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
      const input = { name: draft.name, webhookUrl: draft.webhookUrl, locale: draft.locale, minSeverity: draft.minSeverity, kinds: draft.mode === 'all' ? [] : draft.kinds, enabled: draft.enabled };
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
          <Chip tone="accent">Slack</Chip>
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
                  disabled={pending || dirty}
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
            <select id="ch-locale" className="select" value={draft.locale} onChange={(event) => set('locale', event.target.value as 'en' | 'tr')}>
              <option value="en">English</option>
              <option value="tr">Türkçe</option>
            </select>
            <span className="hint">{t('channel.field.localeHint')}</span>
          </div>
          <div className="field full">
            <label htmlFor="ch-url">{t('channel.field.webhook')}</label>
            <div className="input-group">
              <input id="ch-url" className="input mono" type="url" inputMode="url" value={draft.webhookUrl} onChange={(event) => set('webhookUrl', event.target.value)} autoComplete="off" spellCheck={false} required />
              {draft.webhookUrl ? <CopyButton text={draft.webhookUrl} /> : null}
            </div>
            <span className="hint">{t('channel.field.webhookHint')}</span>
          </div>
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
