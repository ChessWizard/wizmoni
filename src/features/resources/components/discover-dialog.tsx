'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { FoundField, FoundFields } from '@/core/discovery/model';
import { askedFor } from '@/core/discovery/model';
import type { ResourceKind } from '@/core/resources/kinds';
import type { DiscoveryView, FoundView, lookingConnections } from '@/services/discovery';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { DialogButtons, Modal } from '@/shared/ui/interactive';
import { ButtonLink, Empty, Notice } from '@/shared/ui/primitives';
import { PasswordInput } from '@/shared/ui/password-input';
import { SelectBox } from '@/shared/ui/select-box';
import { ResourceMark } from '@/shared/ui/tech-logos';
import { addFoundAction, discoverAction } from '../discover-actions';
import { useKindReason } from './kind-review';

export type LookingConnection = Awaited<ReturnType<typeof lookingConnections>>[number];

const SEARCH_FROM = 10;
const HINTS: Record<FoundField, string> = { address: '', url: 'https://app.example.com', database: 'postgres', username: 'wizmoni', password: '' };
const ADDRESS_HINT: Partial<Record<ResourceKind, string>> = { postgres: 'db.internal:5432', redis: 'redis://cache.internal:6379', clickhouse: 'http://clickhouse.internal:8123', nats: 'http://nats.internal:8222' };

type Failure = { error: string; detail?: string };

function FoundRow({ item, picked, kind, fields, onPick, onKind, onField }: { item: FoundView; picked: boolean; kind: ResourceKind; fields: FoundFields; onPick: (on: boolean) => void; onKind: (kind: ResourceKind) => void; onField: (name: FoundField, value: string) => void }) {
  const t = useTranslator();
  const reasonOf = useKindReason();
  const about = [t(`host.type.${item.type}`), item.place, item.detail].filter(Boolean).join(' · ');
  const why = item.choices.length > 1 ? [item.label, item.helper ? t('discover.helper') : reasonOf(item)].filter(Boolean).join(' · ') : item.helper ? t('discover.helper') : '';
  const asked = picked ? askedFor(kind, item.type) : [];
  return (
    <li data-on={picked}>
      <label className="check">
        <input type="checkbox" checked={picked} onChange={(event) => onPick(event.target.checked)} />
        <ResourceMark kind={kind} variant={kind === item.kind ? (item.engine ?? item.framework) : null} size={18} />
        <span className="kind-review-name">
          <strong className="break">
            {item.name}
            {item.up === false ? <span className="xs muted"> · {t('discover.down')}</span> : null}
          </strong>
          <span className="xs muted break">{about}</span>
          {why ? <span className="xs faint break">{why}</span> : null}
        </span>
      </label>
      {item.choices.length > 1 ? (
        <div className="kind-review-change">
          <SelectBox className="select" aria-label={t('recognize.review.newKind', { name: item.name })} value={kind} onChange={(event) => onKind(event.target.value as ResourceKind)}>
            {item.choices.map((choice) => (
              <option key={choice} value={choice}>
                {t(`kind.${choice}`)}
              </option>
            ))}
          </SelectBox>
        </div>
      ) : null}
      {asked.length ? (
        <div className="kind-review-address form-grid">
          {asked.map(({ name, required }) => {
            const id = `found-${item.key}-${name}`;
            const value = fields[name] ?? (name === 'password' ? '' : item[name]);
            return (
              <div className="field" key={name}>
                <label htmlFor={id}>{t(`discover.field.${name}`)}</label>
                {name === 'password' ? (
                  <PasswordInput id={id} className="input" value={value} onChange={(event) => onField(name, event.target.value)} autoComplete="off" />
                ) : (
                  <input id={id} className="input mono" required={required} spellCheck={false} placeholder={name === 'address' ? ADDRESS_HINT[kind] : HINTS[name]} value={value} onChange={(event) => onField(name, event.target.value)} />
                )}
              </div>
            );
          })}
        </div>
      ) : null}
    </li>
  );
}

/** Looks through a connection for what runs there and makes resources of what is chosen. */
export function DiscoverDialog({ project, connections, initial, onClose }: { project: { id: string; slug: string }; connections: LookingConnection[]; initial: string | null; onClose: () => void }) {
  const t = useTranslator();
  const router = useRouter();
  const [credentialId, setCredentialId] = useState(() => (connections.some((item) => item.id === initial) ? (initial as string) : (connections[0]?.id ?? '')));
  const [place, setPlace] = useState('');
  const [view, setView] = useState<DiscoveryView | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [kinds, setKinds] = useState<Record<string, ResourceKind>>({});
  const [fields, setFields] = useState<Record<string, FoundFields>>({});
  const [text, setText] = useState('');
  const [failure, setFailure] = useState<Failure | null>(null);
  const [refused, setRefused] = useState<{ name: string; error: string }[]>([]);
  const [looking, startLooking] = useTransition();
  const [adding, startAdding] = useTransition();
  const connection = connections.find((item) => item.id === credentialId);
  const open = view?.things.filter((item) => !item.watched) ?? [];
  const known = view?.things.filter((item) => item.watched) ?? [];
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = open.filter((item) => words.every((word) => `${item.name} ${item.place} ${item.detail} ${t(`host.type.${item.type}`)}`.toLowerCase().includes(word)));
  const kindOf = (item: FoundView) => kinds[item.key] ?? item.kind;
  const reset = () => {
    setView(null);
    setFailure(null);
    setRefused([]);
    setPicked(new Set());
  };
  const look = (fresh: boolean) =>
    startLooking(async () => {
      setFailure(null);
      const outcome = await discoverAction(project.id, credentialId, place, fresh);
      if ('error' in outcome) return setFailure(outcome);
      setView(outcome);
      setPicked((current) => new Set(outcome.things.filter((item) => !item.watched && current.has(item.key)).map((item) => item.key)));
    });
  const add = () =>
    startAdding(async () => {
      const wanted = open.filter((item) => picked.has(item.key)).map((item) => ({ key: item.key, kind: kindOf(item), fields: fields[item.key] }));
      const outcome = await addFoundAction(project.id, credentialId, place, wanted);
      if ('error' in outcome) return setFailure(outcome);
      router.refresh();
      if (!outcome.failed.length) return onClose();
      setRefused(outcome.failed);
      look(false);
    });
  const all = shown.length > 0 && shown.every((item) => picked.has(item.key));
  const toggle = (keys: string[], on: boolean) =>
    setPicked((current) => {
      const next = new Set(current);
      for (const key of keys) {
        if (on) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      title={t('discover.title')}
      footer={
        <DialogButtons form="discover-add" onCancel={onClose} pending={adding} disabled={!picked.size || looking} icon="plus" label={t('discover.add', { count: picked.size })}>
          {view ? (
            <button type="button" className="btn" disabled={looking || adding} onClick={() => look(true)}>
              <Icon name="refresh" size={14} />
              {t('discover.again')}
            </button>
          ) : null}
        </DialogButtons>
      }
    >
      {connections.length === 0 ? (
        <Empty title={t('discover.none.title')} body={t('discover.none.body')} action={<ButtonLink href={`/p/${project.slug}/settings?tab=providers`}>{t('env.store.openSettings')}</ButtonLink>} />
      ) : (
        <div className="stack">
          <p className="small muted">{t('discover.lede')}</p>
          <form
            className="form-grid"
            onSubmit={(event) => {
              event.preventDefault();
              look(true);
            }}
          >
            <div className="field">
              <label htmlFor="discover-connection">{t('discover.connection')}</label>
              <SelectBox
                id="discover-connection"
                className="select"
                value={credentialId}
                onChange={(event) => {
                  setCredentialId(event.target.value);
                  setPlace('');
                  reset();
                }}
              >
                {connections.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </SelectBox>
            </div>
            {connection && connection.source !== 'docker' ? (
              <div className="field">
                <label htmlFor="discover-place">{t(`discover.place.${connection.source}`)}</label>
                <input id="discover-place" className="input mono" value={place} spellCheck={false} placeholder={connection.place} onChange={(event) => setPlace(event.target.value)} />
                <span className="hint">{t(`discover.placeHint.${connection.source}`)}</span>
              </div>
            ) : null}
            <div className="field" style={{ alignSelf: 'end' }}>
              <button type="submit" className="btn btn-primary" disabled={looking || !credentialId}>
                <Icon name="search" size={14} />
                {t(looking ? 'discover.looking' : 'discover.look')}
              </button>
            </div>
          </form>
          {failure ? (
            <Notice tone="crit">
              {t(failure.error as MessageKey)}
              {failure.detail ? <div className="mono xs break">{failure.detail}</div> : null}
            </Notice>
          ) : null}
          {refused.length ? (
            <Notice tone="crit">
              <ul className="plain">
                {refused.map((item) => (
                  <li key={item.name}>
                    <b>{item.name}</b>: {t(item.error as MessageKey)}
                  </li>
                ))}
              </ul>
            </Notice>
          ) : null}
          {view?.problems.length ? (
            <Notice tone="warn">
              {t('discover.problems')}
              <ul className="plain">
                {view.problems.map((problem) => (
                  <li key={problem.part} className="small break">
                    <b>{problem.part}</b>: <span className="mono xs">{problem.message}</span>
                  </li>
                ))}
              </ul>
            </Notice>
          ) : null}
          {view && !open.length ? <Empty title={t(known.length ? 'discover.allKnown' : 'discover.nothing')} body={t(known.length ? 'discover.allKnownBody' : 'discover.nothingBody')} /> : null}
          {open.length ? (
            <form
              id="discover-add"
              className="stack"
              onSubmit={(event) => {
                event.preventDefault();
                add();
              }}
            >
              <div className="row spread wrap">
                <label className="check small">
                  <input type="checkbox" checked={all} onChange={(event) => toggle(shown.map((item) => item.key), event.target.checked)} />
                  {t('discover.all', { count: shown.length })}
                </label>
                {open.length > SEARCH_FROM ? <input type="search" className="input input-sm" aria-label={t('discover.search')} placeholder={t('discover.search')} value={text} onChange={(event) => setText(event.target.value)} /> : null}
              </div>
              <ul className="kind-review">
                {shown.map((item) => (
                  <FoundRow
                    key={item.key}
                    item={item}
                    picked={picked.has(item.key)}
                    kind={kindOf(item)}
                    fields={fields[item.key] ?? {}}
                    onPick={(on) => toggle([item.key], on)}
                    onKind={(kind) => setKinds((current) => ({ ...current, [item.key]: kind }))}
                    onField={(name, value) => setFields((current) => ({ ...current, [item.key]: { ...current[item.key], [name]: value } }))}
                  />
                ))}
              </ul>
            </form>
          ) : null}
          {known.length ? (
            <details>
              <summary className="small muted">{t('discover.known', { count: known.length })}</summary>
              <ul className="plain small">
                {known.map((item) => (
                  <li key={item.key} className="break">
                    {item.name} <span className="faint">→ {item.watched?.name}</span>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      )}
    </Modal>
  );
}
