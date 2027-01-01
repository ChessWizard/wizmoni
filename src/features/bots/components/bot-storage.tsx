'use client';

import { useState, useTransition } from 'react';
import useSWR from 'swr';
import type { Amount } from '@/core/bots/amounts';
import { NOTHING } from '@/core/bots/amounts';
import type { KeepMode, Leaving } from '@/core/bots/storage';
import { STORAGE_RANGE, keepsLess } from '@/core/bots/storage';
import type { StoreState } from '@/core/bots/stores/model';
import { useAllowed } from '@/features/access/components/access-provider';
import type { BotStorageView, ForgetPreview } from '@/services/bots/storage';
import type { StoreView } from '@/services/bots/stores/repo';
import { useTranslator } from '@/shared/i18n/provider';
import { saidText } from '@/shared/i18n/translate';
import { useFormat } from '@/shared/lib/format';
import { AutoRefresh } from '@/shared/ui/auto-refresh';
import { Choices } from '@/shared/ui/choices';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, Modal } from '@/shared/ui/interactive';
import type { Tone } from '@/shared/ui/primitives';
import { Chip, Empty, Kv, Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { TechLogo } from '@/shared/ui/tech-logos';
import type { FormResult } from '@/features/settings/actions';
import { FormResultLine } from '@/features/settings/components/form-result';
import { checkStoreAction, deleteStoreAction, forgetPreviewAction, saveBotStorageAction, storedSizeAction } from '../storage-actions';
import { BuiltInStore, RestartStore } from './built-in-store';
import { StoreDialog } from './store-dialog';

const HERE = 'here';
const AGES = [30, 90, 180, 365, 730] as const;
const STATE_TONE: Record<StoreState, Tone> = { new: 'muted', ready: 'ok', error: 'crit' };

interface Draft {
  keep: KeepMode;
  quietHours: string;
  forever: boolean;
  days: string;
  localDays: string;
  mask: boolean;
  place: string;
  leaving: Leaving;
}

function draftOf({ storage, storeId }: BotStorageView): Draft {
  return { keep: storage.keep, quietHours: String(storage.quietHours), forever: !storage.days, days: String(storage.days || 90), localDays: String(storage.localDays), mask: storage.mask, place: storeId ?? HERE, leaving: 'bring' };
}

const storageOf = (draft: Draft) => ({ keep: draft.keep, quietHours: Number(draft.quietHours), days: draft.forever ? 0 : Number(draft.days), localDays: Number(draft.localDays), mask: draft.mask });

function NumberLine({ id, label, hint, value, range, onChange }: { id: string; label: string; hint?: string; value: string; range: { min: number; max: number }; onChange: (value: string) => void }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} className="input" type="number" min={Math.max(1, range.min)} max={range.max} value={value} onChange={(event) => onChange(event.target.value)} style={{ maxWidth: 160 }} />
      {hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}

function StoreRow({ botId, store, may, onEdit, onResult }: { botId: string; store: StoreView; may: boolean; onEdit: () => void; onResult: (result: FormResult) => void }) {
  const t = useTranslator();
  const format = useFormat();
  const [pending, start] = useTransition();
  return (
    <div className="bot-store">
      <div className="stack-xs" style={{ minWidth: 0 }}>
        <span className="row wrap">
          <TechLogo tech={store.kind} size={16} />
          <strong className="break">{store.name}</strong>
          <Chip tone={STATE_TONE[store.status]}>{t(`bots.stores.state.${store.status}`)}</Chip>
        </span>
        <span className="xs muted mono break">{store.place}</span>
        <span className="xs muted">
          {[store.bots.length ? t('bots.stores.usedBy', { names: store.bots.map((bot) => bot.name).join(', ') }) : t('bots.stores.unused'), store.writtenAt ? t('bots.stores.written', { ago: format.ago(store.writtenAt) }) : null, store.waiting ? t('bots.stores.waiting', { count: store.waiting }) : null, store.removals ? t('bots.stores.removals', { count: store.removals }) : null].filter(Boolean).join(' · ')}
        </span>
        {store.error ? <span className="error-text xs break">{saidText(t, store.error)}</span> : null}
      </div>
      <div className="row wrap">
        <button type="button" className="btn btn-sm" disabled={pending} onClick={() => start(async () => onResult(await checkStoreAction(botId, store.id)))}>
          {pending ? <Icon name="refresh" size={14} className="spin" /> : <Icon name="check" size={14} />}
          {t('bots.stores.check')}
        </button>
        {may && store.origin === 'docker' && store.status === 'error' ? <RestartStore onResult={onResult} /> : null}
        {may && store.origin === 'own' ? (
          <button type="button" className="btn btn-sm" onClick={onEdit}>
            <Icon name="edit" size={14} />
            {t('common.edit')}
          </button>
        ) : null}
        {may && store.origin !== 'installer' ? <ConfirmButton small variant="danger" icon="trash" label={t('bots.stores.remove')} title={t('bots.stores.removeTitle', { name: store.name })} body={[t(store.origin === 'docker' ? 'bots.stores.install.removeBody' : 'bots.stores.removeBody'), store.removals ? t('bots.stores.removeWaiting', { count: store.removals }) : ''].filter(Boolean).join(' ')} confirmLabel={t('bots.stores.remove')} disabled={pending || store.bots.length > 0} onConfirm={async () => onResult(await deleteStoreAction(botId, store.id))} /> : null}
      </div>
    </div>
  );
}

function StorageState({ botId, view, store }: { botId: string; view: BotStorageView; store: StoreView | null }) {
  const t = useTranslator();
  const format = useFormat();
  const { data } = useSWR(store ? ['bot-stored-size', botId, store.id, store.writtenAt] : null, () => storedSizeAction(botId), { revalidateOnFocus: false });
  const amount = (conversations: Amount, messages: Amount) => t('bots.storage.amount', { conversations: format.amount(conversations), messages: format.amount(messages) });
  return (
    <Panel title={t('bots.storage.state')} icon="database">
      <div className="stack">
        {store?.error ? <Notice tone="crit">{t('bots.storage.stuck', { name: store.name, reason: saidText(t, store.error) })}</Notice> : null}
        <Kv
          items={[
            [t('bots.storage.here'), amount(view.here.conversations, view.here.messages)],
            [t('bots.storage.oldestHere'), view.here.oldest ? format.date(view.here.oldest) : '—'],
            ...(store
              ? [
                  [t('bots.storage.there', { name: store.name }), !data ? '…' : 'error' in data ? <span className="error-text small break">{data.error}</span> : [amount({ count: data.size.conversations, about: data.size.about }, { count: data.size.messages, about: data.size.about }), data.size.bytes === null ? null : format.bytes(data.size.bytes)].filter(Boolean).join(' · ')] as [string, React.ReactNode],
                  [t('bots.storage.waiting'), view.waiting.count ? t('bots.storage.waitingCount', { count: format.amount(view.waiting) }) : t('bots.storage.upToDate')] as [string, React.ReactNode],
                  [t('bots.storage.lastWrite'), store.writtenAt ? format.ago(store.writtenAt) : '—'] as [string, React.ReactNode],
                ]
              : []),
          ]}
        />
        {view.away.count && !store ? <Notice tone="info">{t('bots.storage.returning', { count: format.amount(view.away) })}</Notice> : null}
      </div>
    </Panel>
  );
}

export function BotStorage({ botId, name, view }: { botId: string; name: string; view: BotStorageView }) {
  const t = useTranslator();
  const format = useFormat();
  const [draft, setDraft] = useState(() => draftOf(view));
  const [result, setResult] = useState<FormResult | null>(null);
  const [storeResult, setStoreResult] = useState<FormResult | null>(null);
  const [editing, setEditing] = useState<StoreView | 'new' | null>(null);
  const [asking, setAsking] = useState<ForgetPreview | null>(null);
  const [pending, start] = useTransition();
  const set = (patch: Partial<Draft>) => {
    setResult(null);
    setDraft((current) => ({ ...current, ...patch }));
  };
  const databases = useAllowed()('bots.storage.databases');
  const all = draft.keep === 'all';
  const chosen = all ? (view.stores.find((store) => store.id === draft.place) ?? null) : null;
  const saved = view.stores.find((store) => store.id === view.storeId) ?? null;
  const leaves = saved && chosen?.id !== saved.id ? saved : null;
  const leavings: readonly Leaving[] = all ? ['bring', 'delete', 'leave'] : ['delete', 'leave'];
  const leaving = leavings.includes(draft.leaving) ? draft.leaving : 'delete';
  const knownAge = draft.forever ? '0' : (AGES as readonly number[]).includes(Number(draft.days)) ? draft.days : 'other';
  const [ownAge, setOwnAge] = useState(knownAge === 'other');

  const save = () =>
    start(async () => {
      setAsking(null);
      setResult(await saveBotStorageAction(botId, { storage: storageOf(draft), storeId: chosen?.id ?? null, leaving }));
    });

  const submit = () =>
    start(async () => {
      if (!keepsLess(view.storage, storageOf(draft))) return save();
      const preview = await forgetPreviewAction(botId, storageOf(draft));
      if ('error' in preview) setResult({ error: preview.error });
      else if (preview.conversations.count || preview.messages.count) setAsking(preview);
      else save();
    });

  return (
    <div className="stack">
      <AutoRefresh when={view.waiting.count > 0 || view.away.count > 0} everyMs={10_000} />
      <Panel title={t('bots.storage.title')} icon="lock">
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <Choices<KeepMode>
            name="storage-keep"
            label={t('bots.storage.keep')}
            value={draft.keep}
            onChange={(keep) => set({ keep })}
            options={[
              { value: 'all', title: t('bots.storage.keep.all'), about: t('bots.storage.keep.allHint'), icon: 'message' },
              { value: 'needed', title: t('bots.storage.keep.needed'), about: t('bots.storage.keep.neededHint'), icon: 'clock' },
            ]}
          />
          {all ? (
            <div className="row wrap" style={{ alignItems: 'flex-start' }}>
              <div className="field">
                <label htmlFor="storage-age">{t('bots.storage.days')}</label>
                <SelectBox
                  id="storage-age"
                  className="select"
                  value={ownAge ? 'other' : knownAge}
                  onChange={(event) => {
                    const { value } = event.target;
                    setOwnAge(value === 'other');
                    if (value !== 'other') set({ forever: value === '0', ...(value === '0' ? {} : { days: value }) });
                    else set({ forever: false });
                  }}
                >
                  <option value="0">{t('bots.storage.days.never')}</option>
                  {AGES.map((days) => (
                    <option key={days} value={String(days)}>
                      {t('bots.storage.days.after', { days })}
                    </option>
                  ))}
                  <option value="other">{t('bots.storage.days.other')}</option>
                </SelectBox>
                {draft.forever ? null : <span className="hint">{t('bots.storage.daysHint')}</span>}
              </div>
              {ownAge ? <NumberLine id="storage-days" label={t('bots.storage.days.number')} value={draft.days} range={STORAGE_RANGE.days} onChange={(days) => set({ days, forever: false })} /> : null}
            </div>
          ) : (
            <NumberLine id="storage-quiet" label={t('bots.storage.quietHours')} hint={t('bots.storage.quietHoursHint')} value={draft.quietHours} range={STORAGE_RANGE.quietHours} onChange={(quietHours) => set({ quietHours })} />
          )}
          {all ? (
            <>
              <Choices<string>
                name="storage-place"
                label={t('bots.storage.place')}
                value={chosen?.id ?? HERE}
                onChange={(place) => set({ place })}
                options={[{ value: HERE, title: t('bots.storage.place.here'), about: t('bots.storage.place.hereHint'), icon: 'database' as const }, ...view.stores.map((store) => ({ value: store.id, title: store.name, about: store.origin === 'own' ? `${t(`bots.stores.kind.${store.kind}`)} · ${store.place}` : t('bots.stores.builtInHint'), mark: <TechLogo tech={store.kind} size={16} /> }))]}
              />
              {databases && !view.stores.some((store) => store.origin !== 'own') ? <BuiltInStore onReady={() => setStoreResult({ ok: 'bots.stores.install.done' })} /> : null}
              {databases ? (
                <div>
                  <button type="button" className="btn btn-sm" onClick={() => setEditing('new')}>
                    <Icon name="plus" size={14} />
                    {t('bots.stores.add')}
                  </button>
                </div>
              ) : null}
              {chosen ? <NumberLine id="storage-local" label={t('bots.storage.localDays')} hint={t('bots.storage.localDaysHint', { name: chosen.name })} value={draft.localDays} range={STORAGE_RANGE.localDays} onChange={(localDays) => set({ localDays })} /> : null}
            </>
          ) : null}
          {leaves ? (
            <Choices<Leaving> name="storage-leaving" label={t('bots.storage.leaving', { name: leaves.name })} value={leaving} onChange={(value) => set({ leaving: value })} options={leavings.map((value) => ({ value, title: t(all ? `bots.storage.leaving.${value}` : value === 'delete' ? 'bots.storage.leaving.drop' : 'bots.storage.leaving.leave'), about: t(all ? `bots.storage.leaving.${value}Hint` : value === 'delete' ? 'bots.storage.leaving.dropHint' : 'bots.storage.leaving.leaveHint') }))} />
          ) : null}
          <label className="check">
            <input type="checkbox" checked={draft.mask} onChange={(event) => set({ mask: event.target.checked })} />
            <span className="stack-xs">
              <span>{t('bots.storage.mask')}</span>
              <span className="hint">{t('bots.storage.maskHint')}</span>
            </span>
          </label>
          <div className="row wrap">
            <button type="submit" className="btn btn-primary" disabled={pending}>
              {pending ? <Icon name="refresh" size={14} className="spin" /> : null}
              {t('common.save')}
            </button>
            <FormResultLine result={result} />
          </div>
        </form>
      </Panel>
      <StorageState botId={botId} view={view} store={saved} />
      <Panel title={t('bots.stores.title')} icon="server">
        <div className="stack">
          <p className="small muted">{t('bots.stores.lede')}</p>
          {view.stores.length ? (
            <div className="stack-xs">
              {view.stores.map((store) => (
                <StoreRow key={store.id} botId={botId} store={store} may={databases} onEdit={() => setEditing(store)} onResult={setStoreResult} />
              ))}
            </div>
          ) : (
            <Empty title={t('bots.stores.none')} body={t('bots.stores.noneBody')} />
          )}
          <FormResultLine result={storeResult} />
        </div>
      </Panel>
      {editing ? (
        <StoreDialog
          botId={botId}
          store={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(id) => {
            if (editing === 'new') set({ place: id });
            setStoreResult({ ok: editing === 'new' ? 'bots.stores.added' : 'bots.stores.saved' });
            setEditing(null);
          }}
        />
      ) : null}
      <Modal
        open={asking !== null}
        onClose={() => setAsking(null)}
        title={t('bots.storage.confirm.title')}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setAsking(null)}>
              {t('common.cancel')}
            </button>
            <button type="button" className="btn btn-danger" disabled={pending} onClick={save}>
              {t('bots.storage.confirm.do')}
            </button>
          </>
        }
      >
        <p>{t('bots.storage.confirm.body', { name, conversations: format.amount(asking?.conversations ?? NOTHING), messages: format.amount(asking?.messages ?? NOTHING) })}</p>
      </Modal>
    </div>
  );
}
