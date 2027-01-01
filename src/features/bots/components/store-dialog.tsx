'use client';

import { useState, useTransition } from 'react';
import * as clickhouse from '@/core/bots/stores/clickhouse';
import type { StoreForm, StoreKind } from '@/core/bots/stores/model';
import { STORE_KINDS, STORE_NAME_MAX } from '@/core/bots/stores/model';
import * as postgres from '@/core/bots/stores/postgres';
import type { PostgresSslMode } from '@/core/resources/kinds';
import { POSTGRES_SSL_MODES } from '@/core/resources/kinds';
import type { StoreView } from '@/services/bots/stores/repo';
import { useTranslator } from '@/shared/i18n/provider';
import { Choices } from '@/shared/ui/choices';
import { CopyButton, DialogButtons, Modal } from '@/shared/ui/interactive';
import { PasswordInput } from '@/shared/ui/password-input';
import { SelectBox } from '@/shared/ui/select-box';
import { TechLogo } from '@/shared/ui/tech-logos';
import type { FormResult } from '@/features/settings/actions';
import { FormResultLine } from '@/features/settings/components/form-result';
import { saveStoreAction } from '../storage-actions';

interface Draft {
  kind: StoreKind;
  name: string;
  address: string;
  port: string;
  url: string;
  database: string;
  username: string;
  schema: string;
  sslMode: PostgresSslMode;
  ca: string;
  password: string;
}

function draftOf(store: StoreView | null): Draft {
  const empty: Draft = { kind: 'postgres', name: store?.name ?? '', address: '', port: '5432', url: '', database: '', username: '', schema: 'public', sslMode: 'require', ca: '', password: '' };
  if (!store) return empty;
  const { config } = store;
  if (config.kind === 'postgres') return { ...empty, ...config, port: String(config.port) };
  return { ...empty, ...config };
}

function formOf(draft: Draft): StoreForm {
  const { name, database, username, ca } = draft;
  const config = draft.kind === 'postgres' ? { kind: 'postgres' as const, address: draft.address, port: Number(draft.port), database, username, schema: draft.schema, sslMode: draft.sslMode, ca } : { kind: 'clickhouse' as const, url: draft.url, database, username, ca };
  return { name, config, password: draft.password || null };
}

const statementsOf = (draft: Draft) => (draft.kind === 'postgres' ? postgres.createTables(draft.schema || 'public') : clickhouse.createTables(draft.database || 'default'));

export function StoreDialog({ botId, store, onClose, onSaved }: { botId: string; store: StoreView | null; onClose: () => void; onSaved: (id: string) => void }) {
  const t = useTranslator();
  const [draft, setDraft] = useState(() => draftOf(store));
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  const set = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));
  const refused = result && 'error' in result && /^bots\.stores\.error\.(create|tables)\b/.test(result.error ?? '');
  const sql = `${statementsOf(draft).join(';\n\n')};`;
  const text = (name: 'address' | 'port' | 'url' | 'database' | 'username' | 'schema', placeholder = '') => (
    <div className="field">
      <label htmlFor={`bot-store-${name}`}>{t(`bots.stores.field.${name}`)}</label>
      <input id={`bot-store-${name}`} className="input mono" value={draft[name]} placeholder={placeholder} spellCheck={false} autoComplete="off" inputMode={name === 'port' ? 'numeric' : undefined} onChange={(event) => set({ [name]: event.target.value.trim() })} />
    </div>
  );

  return (
    <Modal open onClose={onClose} size="lg" title={store ? t('bots.stores.edit', { name: store.name }) : t('bots.stores.add')} footer={<DialogButtons form="bot-store" onCancel={onClose} pending={pending} disabled={!draft.name.trim()} label={t('bots.stores.save')} />}>
      <form
        id="bot-store"
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          start(async () => {
            const saved = await saveStoreAction(botId, store?.id ?? null, formOf(draft));
            setResult(saved);
            if ('ok' in saved && saved.id) onSaved(saved.id);
          });
        }}
      >
        {store ? null : <Choices<StoreKind> name="bot-store-kind" label={t('bots.stores.field.kind')} value={draft.kind} onChange={(kind) => set({ kind, database: '', username: '' })} options={STORE_KINDS.map((value) => ({ value, title: t(`bots.stores.kind.${value}`), about: t(`bots.stores.kind.${value}Hint`), mark: <TechLogo tech={value} size={16} /> }))} />}
        <div className="field">
          <label htmlFor="bot-store-name">{t('bots.stores.field.name')}</label>
          <input id="bot-store-name" className="input" value={draft.name} maxLength={STORE_NAME_MAX} placeholder={t('bots.stores.field.namePlaceholder')} onChange={(event) => set({ name: event.target.value })} />
        </div>
        <div className="form-grid">
          {draft.kind === 'postgres' ? (
            <>
              {text('address', 'db.example.com')}
              {text('port', '5432')}
              {text('database', 'conversations')}
              {text('schema', 'public')}
            </>
          ) : (
            <>
              {text('url', 'https://clickhouse.example.com:8443')}
              {text('database', 'default')}
            </>
          )}
          {text('username', draft.kind === 'postgres' ? 'wizmoni' : 'default')}
          <div className="field">
            <label htmlFor="bot-store-password">{t('bots.stores.field.password')}</label>
            <PasswordInput id="bot-store-password" className="input" value={draft.password} autoComplete="new-password" placeholder={store?.hasPassword ? t('bots.stores.field.keepPassword') : ''} onChange={(event) => set({ password: event.target.value })} />
          </div>
          {draft.kind === 'postgres' ? (
            <div className="field">
              <label htmlFor="bot-store-ssl">{t('bots.stores.field.ssl')}</label>
              <SelectBox id="bot-store-ssl" className="select" value={draft.sslMode} onChange={(event) => set({ sslMode: event.target.value as PostgresSslMode })}>
                {POSTGRES_SSL_MODES.map((mode) => (
                  <option key={mode} value={mode}>
                    {t(`postgres.ssl.${mode}`)}
                  </option>
                ))}
              </SelectBox>
            </div>
          ) : null}
        </div>
        <details className="env-details" open={Boolean(draft.ca)}>
          <summary>{t('bots.stores.field.ca')}</summary>
          <textarea className="textarea mono" rows={4} value={draft.ca} spellCheck={false} aria-label={t('bots.stores.field.ca')} placeholder="-----BEGIN CERTIFICATE-----" onChange={(event) => set({ ca: event.target.value })} />
        </details>
        <details className="env-details" open={refused || undefined}>
          <summary>{t('bots.stores.tables')}</summary>
          <div className="stack-xs">
            <p className="xs muted">{t('bots.stores.tablesHint')}</p>
            <pre className="bot-store-sql mono xs">{sql}</pre>
            <div>
              <CopyButton text={sql} />
            </div>
          </div>
        </details>
        <p className="xs muted">{t('bots.stores.saveHint')}</p>
        <FormResultLine result={result} />
      </form>
    </Modal>
  );
}
