'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useState, useTransition } from 'react';
import useSWR from 'swr';
import type { ProxyEngine } from '@/core/resources/kinds';
import type { ListReader, PlaceSetup } from '@/core/security/block-places';
import { LIST_READERS, PLACES_MAX, placeSetupSchema } from '@/core/security/block-places';
import type { PlaceKind } from '@/core/security/blocks';
import { PLACE_KINDS } from '@/core/security/blocks';
import { CLOUD_PLACES, isCloudPlace } from '@/core/security/cloud-places';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { AutoRefresh } from '@/shared/ui/auto-refresh';
import { Choices } from '@/shared/ui/choices';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, CopyButton, DialogButtons, Modal } from '@/shared/ui/interactive';
import { Chip, Empty, Notice, Panel } from '@/shared/ui/primitives';
import { CodeBlock } from '@/shared/ui/rich/code-block';
import { SelectBox } from '@/shared/ui/select-box';
import type { PlacePreview, PlaceRow, ProxyOption } from '@/services/security/block-places';
import { listAccessAction, previewPlaceAction, removePlaceAction, renewListKeyAction, savePlaceAction } from '../block-actions';
import type { ScanActionResult } from '../scan-actions';
import { ApplyButton, HealthChip, NoteText, PlaceMark, usePlaceTitle } from './block-parts';
import type { AccountOption, CloudDraft } from './place-fields';
import { CloudFields, accountKey, startOf } from './place-fields';
import { Outcome, useDynamic } from './scan-bits';

interface Draft extends CloudDraft {
  kind: PlaceKind;
  resourceId: string;
  reader: ListReader;
}

const ADDED_LINES = 12;

function setupOf(draft: Draft, accounts: readonly AccountOption[]): PlaceSetup | null {
  if (!isCloudPlace(draft.kind)) return placeSetupSchema.safeParse(draft).data ?? null;
  const chosen = accounts.find((item) => accountKey(item) === draft.account);
  return placeSetupSchema.safeParse({ kind: draft.kind, credentialId: chosen?.credentialId ?? null, account: chosen?.account ?? draft.account, [CLOUD_PLACES[draft.kind].field]: draft.target }).data ?? null;
}

function PreviewResult({ preview, onUseList }: { preview: PlacePreview; onUseList: (() => void) | null }) {
  const t = useTranslator();
  const { look, sample } = preview;
  return (
    <>
      {look.where.length ? <span className="xs muted break">{look.where.join(', ')}</span> : null}
      {look.problem ? (
        <Notice tone="warn">
          <div className="stack">
            <NoteText note={look.problem} tone="crit" />
            {onUseList ? (
              <button type="button" className="btn btn-sm sec-add" onClick={onUseList}>
                {t('security.places.useList')}
              </button>
            ) : null}
          </div>
        </Notice>
      ) : (
        <>
          {sample ? <span className="xs muted">{t('security.places.sample')}</span> : null}
          {look.changes.map((change) => (
            <div key={`${change.where} ${change.path}`} className="stack" style={{ gap: 4 }}>
              <span className="row wrap small" style={{ gap: 6 }}>
                <Chip tone={change.fresh ? 'accent' : 'muted'}>{t(`security.places.file.${change.gone ? 'gone' : change.fresh ? 'new' : 'changed'}`)}</Chip>
                <span className="mono break">{change.path}</span>
              </span>
              {change.added.length ? <pre className="code sec-added">{[...change.added.slice(0, ADDED_LINES), ...(change.added.length > ADDED_LINES ? ['…'] : [])].join('\n')}</pre> : null}
            </div>
          ))}
          {look.changes.length ? null : <span className="small ok-text">{t('security.places.nothing')}</span>}
          {look.test || look.reload ? (
            <div className="stack" style={{ gap: 4 }}>
              {[
                { label: t('security.places.test'), command: look.test },
                { label: t('security.places.reload'), command: look.reload },
              ].map((item) =>
                item.command ? (
                  <span key={item.label} className="small">
                    {item.label} <code className="mono break">{item.command}</code>
                  </span>
                ) : null,
              )}
              <span className="xs muted">{t('security.places.restores')}</span>
            </div>
          ) : null}
        </>
      )}
      {look.problem ? null : look.notes.map((note) => <NoteText key={`${note.key} ${JSON.stringify(note.params ?? {})}`} note={note} />)}
    </>
  );
}

function PlaceNames({ id, name, byDefault, placeholder, onName, onByDefault }: { id: string; name: string; byDefault: boolean; placeholder: string; onName: (value: string) => void; onByDefault: (value: boolean) => void }) {
  const t = useTranslator();
  return (
    <>
      <div className="field">
        <label htmlFor={`${id}-name`}>{t('security.places.name')}</label>
        <input id={`${id}-name`} className="input" value={name} maxLength={80} placeholder={placeholder} onChange={(event) => onName(event.target.value)} />
      </div>
      <div className="field">
        <label className="check">
          <input type="checkbox" checked={byDefault} onChange={(event) => onByDefault(event.target.checked)} />
          <span>{t('security.places.byDefault')}</span>
        </label>
        <span className="hint">{t('security.places.byDefaultHint')}</span>
      </div>
    </>
  );
}

function AddPlaceDialog({ projectId, slug, proxies, allUsed, accounts, blocked, onClose, onAdded }: { projectId: string; slug: string; proxies: ProxyOption[]; allUsed: boolean; accounts: AccountOption[]; blocked: number; onClose: () => void; onAdded: (place: PlaceRow) => void }) {
  const t = useTranslator();
  const id = useId();
  const [draft, setDraft] = useState<Draft>({ kind: proxies.length ? 'proxy' : 'list', resourceId: proxies.length === 1 ? proxies[0].id : '', reader: 'nginx', account: '', target: '' });
  const [asked, setAsked] = useState<PlaceSetup | null>(() => (draft.kind === 'proxy' ? setupOf(draft, accounts) : null));
  const [name, setName] = useState('');
  const [byDefault, setByDefault] = useState(true);
  const [alsoNow, setAlsoNow] = useState(true);
  const [result, setResult] = useState<ScanActionResult | null>(null);
  const [pending, start] = useTransition();
  const setup = setupOf(draft, accounts);
  const seen = draft.kind !== 'list' && asked !== null && JSON.stringify(asked) === JSON.stringify(setup);
  const preview = useSWR(seen ? ['block-place-preview', projectId, JSON.stringify(asked)] : null, () => previewPlaceAction(projectId, asked), { revalidateOnFocus: false, revalidateOnReconnect: false, revalidateIfStale: false, shouldRetryOnError: false });
  const answer = preview.data;
  const found = answer && 'preview' in answer ? answer.preview : null;
  const ready = setup !== null && !preview.isValidating && (draft.kind === 'list' || (found !== null && !found.look.problem && !found.twice));
  const change = (next: Draft, whole: boolean) => {
    setDraft(next);
    setResult(null);
    if (whole) setAsked(next.kind === 'list' ? null : setupOf(next, accounts));
  };
  const add = () =>
    start(async () => {
      if (!setup) return;
      const outcome = await savePlaceAction(projectId, null, { setup, name, byDefault, alsoNow: alsoNow && blocked > 0 });
      if ('error' in outcome) setResult(outcome);
      else onAdded(outcome.place);
    });
  return (
    <Modal open size="lg" onClose={onClose} title={t('security.places.addTitle')} footer={<DialogButtons form={`${id}-form`} pending={pending} disabled={!ready} onCancel={onClose} icon="plus" label={t('security.places.add')} />}>
      <form
        id={`${id}-form`}
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (ready) add();
        }}
      >
        <div className="sec-kinds">
          <Choices
            name={`${id}-kind`}
            label={t('security.places.kind')}
            value={draft.kind}
            onChange={(kind) => change({ ...draft, kind, ...(isCloudPlace(kind) ? startOf(kind, accounts, draft.account) : {}) }, true)}
            options={PLACE_KINDS.map((kind) => ({ value: kind, title: t(`security.block.method.${kind}`), about: t(`security.block.methodHint.${kind}`), mark: <PlaceMark place={{ kind, engine: null }} size={16} /> }))}
          />
        </div>
        {draft.kind === 'proxy' ? (
          proxies.length ? (
            <div className="field">
              <label htmlFor={`${id}-proxy`}>{t('security.places.proxy')}</label>
              <SelectBox id={`${id}-proxy`} className="select" value={draft.resourceId} onChange={(event) => change({ ...draft, resourceId: event.target.value }, true)}>
                <option value="">{t('security.places.chooseProxy')}</option>
                {proxies.map((proxy) => (
                  <option key={proxy.id} value={proxy.id}>
                    {proxy.name}
                  </option>
                ))}
              </SelectBox>
            </div>
          ) : (
            <Notice tone="info">{t(allUsed ? 'security.places.allProxies' : 'security.places.noProxy')}</Notice>
          )
        ) : null}
        {draft.kind === 'list' ? (
          <div className="field">
            <label htmlFor={`${id}-reader`}>{t('security.list.reader')}</label>
            <SelectBox id={`${id}-reader`} className="select" value={draft.reader} onChange={(event) => change({ ...draft, reader: event.target.value as ListReader }, true)}>
              {LIST_READERS.map((reader) => (
                <option key={reader} value={reader}>
                  {t(`security.list.readers.${reader}`)}
                </option>
              ))}
            </SelectBox>
            <span className="hint">{t(`security.list.readerHint.${draft.reader}`)}</span>
          </div>
        ) : null}
        {isCloudPlace(draft.kind) ? <CloudFields key={draft.kind} id={id} projectId={projectId} slug={slug} kind={draft.kind} draft={draft} accounts={accounts} onDraft={(next, whole) => change({ ...draft, ...next }, whole)} onLeave={() => setAsked(setup)} /> : null}
        {setup && draft.kind !== 'list' ? (
          <div className="sec-preview">
            <div className="row spread">
              <b className="small">{t('security.places.preview')}</b>
              <button type="button" className="btn btn-ghost btn-sm" disabled={preview.isValidating} onClick={() => (seen ? void preview.mutate() : setAsked(setup))}>
                <Icon name="refresh" size={14} className={preview.isValidating ? 'spin' : undefined} />
                {t('security.places.lookAgain')}
              </button>
            </div>
            {preview.isValidating && !answer ? <span className="small muted">{t('security.places.looking')}</span> : null}
            {answer && 'error' in answer ? <Outcome result={answer} /> : null}
            {found?.twice ? <Notice tone="warn">{t('security.place.error.twice')}</Notice> : null}
            {found && !found.twice ? <PreviewResult preview={found} onUseList={draft.kind === 'proxy' ? () => change({ ...draft, kind: 'list', reader: readerFor(proxies.find((proxy) => proxy.id === draft.resourceId)?.engine) }, true) : null} /> : null}
          </div>
        ) : null}
        <PlaceNames id={id} name={name} byDefault={byDefault} placeholder={proxies.find((proxy) => draft.kind === 'proxy' && proxy.id === draft.resourceId)?.name ?? ''} onName={setName} onByDefault={setByDefault} />
        {blocked ? (
          <label className="check">
            <input type="checkbox" checked={alsoNow} onChange={(event) => setAlsoNow(event.target.checked)} />
            <span>{t('security.places.alsoNow', { count: blocked })}</span>
          </label>
        ) : null}
        <Outcome result={result} />
      </form>
    </Modal>
  );
}

function readerFor(engine: ProxyEngine | undefined): ListReader {
  if (engine === 'nginx_plus') return 'nginx';
  return LIST_READERS.find((reader) => reader === engine) ?? 'firewall';
}

function setupFor(place: PlaceRow, accounts: readonly AccountOption[], reader = place.reader): PlaceSetup {
  const { kind } = place;
  if (kind === 'proxy') return { kind, resourceId: place.resourceId ?? '' };
  if (kind === 'list') return { kind, reader };
  const same = accounts.filter((item) => item.cloud === CLOUD_PLACES[kind].cloud && item.account === place.account);
  const credentialId = (same.find((item) => item.credentialId === place.credentialId) ?? same[0])?.credentialId ?? place.credentialId;
  return { kind, credentialId, account: place.account, [CLOUD_PLACES[kind].field]: place[CLOUD_PLACES[kind].field] } as PlaceSetup;
}

function EditPlaceDialog({ projectId, place, accounts, onClose }: { projectId: string; place: PlaceRow; accounts: AccountOption[]; onClose: () => void }) {
  const t = useTranslator();
  const title = usePlaceTitle();
  const router = useRouter();
  const id = useId();
  const [name, setName] = useState(place.name);
  const [byDefault, setByDefault] = useState(place.byDefault);
  const [result, setResult] = useState<ScanActionResult | null>(null);
  const [pending, start] = useTransition();
  return (
    <Modal open onClose={onClose} title={t('security.places.editTitle', { name: title(place) })} footer={<DialogButtons form={`${id}-form`} pending={pending} onCancel={onClose} label={t('common.save')} />}>
      <form
        id={`${id}-form`}
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          start(async () => {
            const outcome = await savePlaceAction(projectId, place.id, { setup: setupFor(place, accounts), name, byDefault });
            if ('error' in outcome) return setResult(outcome);
            router.refresh();
            onClose();
          });
        }}
      >
        <PlaceNames id={id} name={name} byDefault={byDefault} placeholder={title({ ...place, name: '' })} onName={setName} onByDefault={setByDefault} />
        <Outcome result={result} />
      </form>
    </Modal>
  );
}

function ListDialog({ projectId, place, onClose }: { projectId: string; place: PlaceRow; onClose: () => void }) {
  const t = useTranslator();
  const say = useDynamic();
  const format = useFormat();
  const router = useRouter();
  const id = useId();
  const { data, mutate } = useSWR(['block-list', projectId, place.id], () => listAccessAction(projectId, place.id), { revalidateOnFocus: false, refreshInterval: 10_000 });
  const [problem, setProblem] = useState<ScanActionResult | null>(null);
  const [pending, start] = useTransition();
  const access = data && 'access' in data ? data.access : null;
  const choose = (reader: ListReader) =>
    start(async () => {
      const outcome = await savePlaceAction(projectId, place.id, { setup: { kind: 'list', reader }, name: place.name, byDefault: place.byDefault });
      setProblem('error' in outcome ? outcome : null);
      await mutate();
      router.refresh();
    });
  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title={t('security.list.title')}
      footer={
        <button type="button" className="btn btn-primary" onClick={onClose}>
          {t('common.close')}
        </button>
      }
    >
      {data && 'error' in data ? <Outcome result={data} /> : null}
      {access ? (
        <div className="stack">
          <Notice tone={access.read ? 'ok' : 'info'}>{access.read ? t('security.list.readFrom', { ago: format.ago(access.read.at), from: access.read.from || t('security.list.unknown') }) : t('security.list.unread')}</Notice>
          <div className="field">
            <label htmlFor={`${id}-reader`}>{t('security.list.reader')}</label>
            <SelectBox id={`${id}-reader`} className="select" value={access.reader} disabled={pending} onChange={(event) => choose(event.target.value as ListReader)}>
              {LIST_READERS.map((reader) => (
                <option key={reader} value={reader}>
                  {t(`security.list.readers.${reader}`)}
                </option>
              ))}
            </SelectBox>
            <span className="hint">{t(`security.list.readerHint.${access.reader}`)}</span>
          </div>
          <Outcome result={problem} />
          {access.url ? (
            <>
              {access.setup.map((step) => {
                const what = step.lang === 'bash' ? 'run' : step.lang === 'haproxy' ? 'line' : 'provider';
                return (
                  <div key={step.file} className="stack sec-codes" style={{ gap: 6 }}>
                    <b className="small">{t(`security.list.${what}`)}</b>
                    {what === 'run' ? <span className="xs muted">{t('security.list.runHint')}</span> : null}
                    <CodeBlock code={step.text} lang={step.lang} name={step.file} />
                  </div>
                );
              })}
              <div className="field">
                <span className="label">{t('security.list.address')}</span>
                <div className="cmd">
                  <pre className="code sec-url">{access.url}</pre>
                  <CopyButton text={access.url} label="" />
                </div>
                <span className="hint">{t('security.list.secret')}</span>
                {access.reader === 'other' ? <span className="hint">{t('security.list.formats')}</span> : null}
              </div>
              <div className="row wrap" style={{ gap: 8 }}>
                <ConfirmButton
                  small
                  icon="refresh"
                  label={t('security.list.renew')}
                  title={t('security.list.renewTitle')}
                  body={t('security.list.renewBody')}
                  confirmLabel={t('security.list.renew')}
                  onConfirm={async () => {
                    const outcome = await renewListKeyAction(projectId, place.id);
                    if ('error' in outcome) throw new Error(say(outcome.error, outcome.params, outcome.error));
                    await mutate(outcome, { revalidate: false });
                    router.refresh();
                  }}
                />
              </div>
              {access.removal ? <RemovalScript text={access.removal} /> : null}
            </>
          ) : (
            <Notice tone="warn">{t('security.list.noUrl')}</Notice>
          )}
        </div>
      ) : data ? null : (
        <p className="small muted">{t('common.loading')}</p>
      )}
    </Modal>
  );
}

function RemovalScript({ text }: { text: string }) {
  const t = useTranslator();
  return (
    <details className="sec-details sec-codes">
      <summary>{t('security.list.removal')}</summary>
      <CodeBlock code={text} lang="bash" name="remove.sh" />
    </details>
  );
}

function RemovePlaceDialog({ projectId, place, onClose, onRemoved }: { projectId: string; place: PlaceRow; onClose: () => void; onRemoved: (result: ScanActionResult) => void }) {
  const t = useTranslator();
  const title = usePlaceTitle();
  const [failed, setFailed] = useState<Extract<ScanActionResult, { error: string }> | null>(null);
  const [pending, start] = useTransition();
  const { data } = useSWR(place.kind === 'list' ? ['block-list', projectId, place.id] : null, () => listAccessAction(projectId, place.id), { revalidateOnFocus: false });
  const removal = data && 'access' in data && data.access.read ? data.access.removal : null;
  const remove = () =>
    start(async () => {
      const outcome = await removePlaceAction(projectId, place.id, failed !== null);
      if ('error' in outcome) return setFailed(outcome);
      onRemoved(outcome);
    });
  return (
    <Modal
      open
      onClose={onClose}
      title={t(failed ? 'security.places.anywayTitle' : 'security.places.removeTitle', { name: title(place) })}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-danger" disabled={pending} onClick={remove}>
            <Icon name={pending ? 'refresh' : 'trash'} size={14} className={pending ? 'spin' : undefined} />
            {t(failed ? 'security.places.anyway' : 'security.places.remove')}
          </button>
        </>
      }
    >
      <div className="stack">
        <Outcome result={failed} />
        <p className="small">{t(failed ? 'security.places.anywayBody' : place.kind === 'list' ? 'security.places.removeList' : 'security.places.removeBody')}</p>
        {removal ? <RemovalScript text={removal} /> : null}
      </div>
    </Modal>
  );
}

function PlaceItem({ projectId, slug, place, onEdit, onSetUp, onRemove }: { projectId: string; slug: string; place: PlaceRow; onEdit: () => void; onSetUp: () => void; onRemove: () => void }) {
  const t = useTranslator();
  const title = usePlaceTitle();
  const format = useFormat();
  const [result, setResult] = useState<ScanActionResult | null>(null);
  const { state, health } = place;
  const read = place.kind === 'list' && state.read ? t('security.places.read', { ago: format.ago(state.read.at), from: state.read.from || t('security.list.unknown') }) : null;
  const checked = place.kind !== 'list' && state.checkedAt && !state.problem ? t('security.places.applied', { ago: format.ago(state.checkedAt) }) : null;
  const counts = [t(health === 'paused' ? 'security.places.unsure' : 'security.places.count', { count: place.blocked }), place.waiting ? t('security.places.waiting', { count: place.waiting }) : null];
  return (
    <li className="sec-spot">
      <span className="sec-spot-mark">
        <PlaceMark place={place} size={20} />
      </span>
      <div className="stack grow" style={{ gap: 6 }}>
        <span className="row wrap" style={{ gap: 6 }}>
          {place.resourceId ? <Link href={`/p/${slug}/resources/${place.resourceId}`}>{title(place)}</Link> : <b>{title(place)}</b>}
          <HealthChip health={health} />
          <Chip tone={place.byDefault ? 'accent' : 'muted'}>{t(place.byDefault ? 'security.places.always' : 'security.places.onlyChosen')}</Chip>
        </span>
        <span className="xs muted break">{[t(`security.block.method.${place.kind}`), ...counts, read ?? checked].filter(Boolean).join(' · ')}</span>
        {state.problem ? <NoteText note={state.problem} tone="crit" /> : null}
        {health === 'paused' || health === 'unread' || health === 'silent' ? <span className="small muted">{t(`security.place.healthHint.${health}`)}</span> : null}
        {health === 'failing' && state.nextAt ? <span className="xs muted">{t('security.places.nextTry', { at: format.dateTime(state.nextAt) })}</span> : null}
        {state.putBack.length && !state.problem ? <span className="xs muted">{t('security.places.putBack')}</span> : null}
        {state.notes.length ? (
          <details className="sec-details sec-codes">
            <summary>{t('security.places.notes')}</summary>
            <div className="stack">
              {state.notes.map((note) => (
                <NoteText key={`${note.key} ${JSON.stringify(note.params ?? {})}`} note={note} />
              ))}
            </div>
          </details>
        ) : null}
        <Outcome result={result} />
        <span className="row wrap" style={{ gap: 6 }}>
          {place.kind === 'list' ? (
            <button type="button" className="btn btn-sm" onClick={onSetUp}>
              <Icon name="terminal" size={14} />
              {t('security.places.setUp')}
            </button>
          ) : (
            <ApplyButton projectId={projectId} placeId={place.id} onResult={setResult} />
          )}
          <button type="button" className="btn btn-sm btn-ghost" onClick={onEdit}>
            {t('security.places.edit')}
          </button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onRemove}>
            {t('security.places.remove')}
          </button>
        </span>
      </div>
    </li>
  );
}

type Opened = { what: 'add' } | { what: 'edit' | 'setUp' | 'remove'; id: string };

/** Everywhere wizmoni blocks addresses by itself: what is going on there, and adding, changing and removing such places. */
export function BlockPlaces({ projectId, slug, places, proxies, accounts, blocked }: { projectId: string; slug: string; places: PlaceRow[]; proxies: ProxyOption[]; accounts: AccountOption[]; blocked: number }) {
  const t = useTranslator();
  const router = useRouter();
  const [opened, setOpened] = useState<Opened | null>(null);
  const [fresh, setFresh] = useState<PlaceRow | null>(null);
  const [result, setResult] = useState<ScanActionResult | null>(null);
  const place = opened && opened.what !== 'add' ? (places.find((item) => item.id === opened.id) ?? (fresh?.id === opened.id ? fresh : null)) : null;
  const close = () => setOpened(null);
  const add = (
    <button
      type="button"
      className="btn btn-sm btn-primary"
      disabled={places.length >= PLACES_MAX}
      onClick={() => {
        setResult(null);
        setOpened({ what: 'add' });
      }}
    >
      <Icon name="plus" size={14} />
      {t('security.places.add')}
    </button>
  );
  return (
    <Panel title={t('security.places.title')} icon="proxy" bodyClassName="stack" actions={places.length ? add : null}>
      <AutoRefresh when={places.some((item) => item.health === 'waiting' || item.state.pending)} everyMs={5_000} />
      <p className="small muted">{t('security.places.lede')}</p>
      {places.length ? (
        <ul className="sec-spots">
          {places.map((item) => (
            <PlaceItem key={item.id} projectId={projectId} slug={slug} place={item} onEdit={() => setOpened({ what: 'edit', id: item.id })} onSetUp={() => setOpened({ what: 'setUp', id: item.id })} onRemove={() => setOpened({ what: 'remove', id: item.id })} />
          ))}
        </ul>
      ) : (
        <Empty title={t('security.places.empty')} body={t('security.places.emptyBody')} action={add} />
      )}
      <Outcome result={result} />
      {opened?.what === 'add' ? (
        <AddPlaceDialog
          projectId={projectId}
          slug={slug}
          proxies={proxies.filter((proxy) => !places.some((item) => item.resourceId === proxy.id))}
          allUsed={proxies.length > 0}
          accounts={accounts}
          blocked={blocked}
          onClose={close}
          onAdded={(added) => {
            setResult({ ok: 'security.place.added' });
            setFresh(added);
            setOpened(added.kind === 'list' ? { what: 'setUp', id: added.id } : null);
            router.refresh();
          }}
        />
      ) : null}
      {place && opened?.what === 'edit' ? <EditPlaceDialog projectId={projectId} place={place} accounts={accounts} onClose={close} /> : null}
      {place && opened?.what === 'setUp' ? <ListDialog projectId={projectId} place={place} onClose={close} /> : null}
      {place && opened?.what === 'remove' ? (
        <RemovePlaceDialog
          projectId={projectId}
          place={place}
          onClose={close}
          onRemoved={(outcome) => {
            setResult(outcome);
            close();
            router.refresh();
          }}
        />
      ) : null}
    </Panel>
  );
}
