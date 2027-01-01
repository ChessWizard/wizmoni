'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useState, useTransition } from 'react';
import type { BlockNote } from '@/core/proxies/blocking/model';
import type { ProxyEngine } from '@/core/resources/kinds';
import type { BlockStanding, PlaceHealth, PlaceName } from '@/core/security/block-places';
import { addressStanding, blockStanding, inTrouble, placeTitle } from '@/core/security/block-places';
import type { BlockStatus, BlockingSettings } from '@/core/security/blocks';
import { blockSnippets, isOpen, isWanted } from '@/core/security/blocks';
import { CLOUD_PLACES, isCloudPlace } from '@/core/security/cloud-places';
import { useAllowed } from '@/features/access/components/access-provider';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { CommandBlock, ConfirmButton, DialogButtons, Modal, Segmented } from '@/shared/ui/interactive';
import type { Tone } from '@/shared/ui/primitives';
import { Chip, Notice, Panel } from '@/shared/ui/primitives';
import { CodeBlock } from '@/shared/ui/rich/code-block';
import { SelectBox } from '@/shared/ui/select-box';
import type { Tech } from '@/shared/ui/tech-logos';
import { TechLogo } from '@/shared/ui/tech-logos';
import type { PlaceRow } from '@/services/security/block-places';
import type { BlockRow } from '@/services/security/blocks';
import type { BlockActionResult } from '../block-actions';
import { applyPlaceAction, blockAction, extendBlocksAction, liftBlocksAction } from '../block-actions';
import type { ScanActionResult } from '../scan-actions';
import { Outcome, useDynamic } from './scan-bits';

const HOURS = [1, 6, 24, 72, 168, 720, 0];

const HEALTH_TONE: Record<PlaceHealth, Tone> = { failing: 'crit', paused: 'crit', waiting: 'info', unread: 'warn', silent: 'warn', working: 'ok', idle: 'muted' };
const STANDING_TONE: Record<BlockStanding, Tone> = { WAITING: 'info', ACTIVE: 'ok', ENDING: 'info', FAILED: 'crit', REMOVED: 'muted', EXPIRED: 'muted', partly: 'warn', stuck: 'warn', unsure: 'warn' };
const ENGINE_TECH: Partial<Record<ProxyEngine, Tech>> = { nginx: 'nginx', nginx_plus: 'nginx', haproxy: 'haproxy', apache: 'apache', traefik: 'traefik', caddy: 'caddy', envoy: 'envoy' };

export function usePlaceTitle(): (place: PlaceName) => string {
  const t = useTranslator();
  return (place) => placeTitle(place, (key) => t(key));
}

export function PlaceMark({ place, size = 18 }: { place: Pick<PlaceRow, 'kind' | 'engine'>; size?: number }) {
  if (isCloudPlace(place.kind)) return <TechLogo tech={CLOUD_PLACES[place.kind].cloud} size={size} />;
  const tech = place.engine ? ENGINE_TECH[place.engine] : undefined;
  return tech ? <TechLogo tech={tech} size={size} /> : <Icon name={place.kind === 'list' ? 'list' : 'proxy'} size={size} />;
}

export function HealthChip({ health }: { health: PlaceHealth }) {
  const t = useTranslator();
  return <Chip tone={HEALTH_TONE[health]}>{t(`security.place.health.${health}`)}</Chip>;
}

export function NoteText({ note, tone }: { note: BlockNote; tone?: 'crit' }) {
  const say = useDynamic();
  return (
    <div className="stack" style={{ gap: 6 }}>
      <span className={`small break ${tone === 'crit' ? 'error-text' : 'muted'}`}>{say(note.key, note.params, note.key)}</span>
      {note.code ? <CodeBlock code={note.code.text} lang={note.code.lang} name={note.code.file} /> : null}
    </div>
  );
}

function HoursSelect({ id, value, usual, onChange }: { id: string; value: number; usual: number; onChange: (value: number) => void }) {
  const t = useTranslator();
  return (
    <SelectBox id={id} className="select" value={String(value)} onChange={(event) => onChange(Number(event.target.value))}>
      {[...new Set([...HOURS, usual])].map((hours) => (
        <option key={hours} value={String(hours)}>
          {hours === 0 ? t('security.block.forever') : hours >= 48 ? t('security.scan.lookbackDays', { count: Math.round(hours / 24) }) : t('security.scan.lookbackHours', { count: hours })}
        </option>
      ))}
    </SelectBox>
  );
}

/** Puts the list in place again right now, also in a place that is paused. */
export function ApplyButton({ projectId, placeId, onResult }: { projectId: string; placeId: string; onResult: (result: ScanActionResult | null) => void }) {
  const t = useTranslator();
  const router = useRouter();
  const allowed = useAllowed();
  const [pending, start] = useTransition();
  if (!allowed('security.attacks.block')) return null;
  const apply = () =>
    start(async () => {
      const outcome = await applyPlaceAction(projectId, placeId);
      onResult('error' in outcome ? null : { ok: outcome.ok });
      router.refresh();
    });
  return (
    <button type="button" className="btn btn-sm" disabled={pending} onClick={apply}>
      <Icon name="refresh" size={14} className={pending ? 'spin' : undefined} />
      {t('security.places.again')}
    </button>
  );
}

function PlaceSays({ place }: { place: PlaceRow }) {
  const t = useTranslator();
  return (
    <>
      {place.state.problem ? <NoteText note={place.state.problem} tone="crit" /> : null}
      {place.health === 'unread' || place.health === 'silent' || place.health === 'paused' ? <span className="small muted">{t(`security.place.healthHint.${place.health}`)}</span> : null}
      {place.health === 'failing' ? <span className="xs muted">{t('security.block.keepsTrying')}</span> : null}
    </>
  );
}

function TroubledPlace({ projectId, slug, place }: { projectId: string; slug: string; place: PlaceRow }) {
  const t = useTranslator();
  const title = usePlaceTitle();
  const [result, setResult] = useState<ScanActionResult | null>(null);
  return (
    <li className="sec-spot">
      <span className="sec-spot-mark">
        <PlaceMark place={place} size={20} />
      </span>
      <div className="stack grow" style={{ gap: 6 }}>
        <span className="row wrap" style={{ gap: 6 }}>
          <b>{title(place)}</b>
          <HealthChip health={place.health} />
          {place.open > place.blocked ? <Chip tone="muted">{t('security.places.waiting', { count: place.waiting })}</Chip> : null}
        </span>
        <PlaceSays place={place} />
        <Outcome result={result} />
        <span className="row wrap" style={{ gap: 6 }}>
          {place.kind === 'list' ? null : <ApplyButton projectId={projectId} placeId={place.id} onResult={setResult} />}
          <Link className="btn btn-sm btn-ghost" href={`/p/${slug}/security?tab=settings`}>
            {t(place.kind === 'list' ? 'security.places.setUp' : 'security.blocks.change')}
          </Link>
        </span>
      </div>
    </li>
  );
}

/** The places where blocking does not work, why, and what can be done about it from here. */
export function TroubledPlaces({ projectId, slug, places }: { projectId: string; slug: string; places: readonly PlaceRow[] }) {
  const t = useTranslator();
  if (!places.length) return null;
  return (
    <Panel title={t('security.blocks.trouble')} icon="alert">
      <ul className="sec-spots">
        {places.map((place) => (
          <TroubledPlace key={place.id} projectId={projectId} slug={slug} place={place} />
        ))}
      </ul>
    </Panel>
  );
}

function BlockOutcome({ slug, result }: { slug: string; result: Extract<BlockActionResult, { ok: string }> }) {
  const t = useTranslator();
  const say = useDynamic();
  const title = usePlaceTitle();
  const trouble = result.places.filter((place) => inTrouble(place.health));
  return (
    <div className="stack">
      <Notice tone={trouble.length ? 'info' : 'ok'}>{say(result.ok, result.params, result.ok)}</Notice>
      {trouble.length ? (
        <div className="stack" style={{ gap: 8 }}>
          <b className="small">{t('security.block.notYet')}</b>
          <ul className="sec-steps stack" style={{ gap: 12 }}>
            {trouble.map((place) => (
              <li key={place.id} className="stack" style={{ gap: 4 }}>
                <span className="row wrap" style={{ gap: 6 }}>
                  <PlaceMark place={place} size={16} />
                  <b className="small">{title(place)}</b>
                  <HealthChip health={place.health} />
                </span>
                <PlaceSays place={place} />
              </li>
            ))}
          </ul>
          <Link className="small" href={`/p/${slug}/security?tab=settings`}>
            {t('security.blocks.change')}
          </Link>
        </div>
      ) : null}
      {result.refused.length ? <RefusedList refused={result.refused} /> : null}
    </div>
  );
}

function RefusedList({ refused }: { refused: { address: string; key: string; params: Record<string, string | number> }[] }) {
  const t = useTranslator();
  const say = useDynamic();
  return (
    <div className="stack" style={{ gap: 6 }}>
      <b className="small">{t('security.block.refused')}</b>
      <ul className="sec-steps stack" style={{ gap: 6 }}>
        {refused.map((item) => (
          <li key={item.address} className="small">
            <span className="mono break">{item.address}</span>
            <div className="xs error-text">{say(item.key, item.params, item.key)}</div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function BlockDialog({ projectId, slug, addresses, attackId, blocking, places, onClose }: { projectId: string; slug: string; addresses: string[]; attackId: string | null; blocking: BlockingSettings; places: PlaceRow[]; onClose: () => void }) {
  const t = useTranslator();
  const title = usePlaceTitle();
  const router = useRouter();
  const id = useId();
  const [text, setText] = useState(addresses.join('\n'));
  const [hours, setHours] = useState(blocking.hours);
  const [reason, setReason] = useState('');
  const [chosen, setChosen] = useState(places.filter((place) => place.byDefault).map((place) => place.id));
  const [result, setResult] = useState<BlockActionResult | null>(null);
  const [pending, start] = useTransition();
  const list = [...new Set(text.split(/[\s,;]+/).filter(Boolean))];
  const done = result && 'ok' in result ? result : null;
  const send = () =>
    start(async () => {
      const outcome = await blockAction(projectId, { addresses: list, hours, reason, attackId, placeIds: chosen });
      setResult(outcome);
      router.refresh();
      if ('ok' in outcome && !outcome.refused.length && !outcome.places.some((place) => inTrouble(place.health))) onClose();
    });
  return (
    <Modal
      open
      onClose={onClose}
      title={t('security.block.title')}
      footer={
        done ? (
          <button type="button" className="btn btn-primary" onClick={onClose}>
            {t('common.close')}
          </button>
        ) : (
          <>
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              {t('common.cancel')}
            </button>
            <button type="button" className="btn btn-danger" disabled={pending || !list.length} onClick={send}>
              <Icon name={pending ? 'refresh' : 'shield'} size={14} className={pending ? 'spin' : undefined} />
              {t('security.block.submit', { count: list.length })}
            </button>
          </>
        )
      }
    >
      {done ? (
        <BlockOutcome slug={slug} result={done} />
      ) : (
        <div className="stack">
          <div className="field">
            <label htmlFor={`${id}-list`}>{t('security.block.addresses')}</label>
            <textarea id={`${id}-list`} className="input mono" rows={Math.min(8, Math.max(2, list.length))} value={text} onChange={(event) => setText(event.target.value)} placeholder="203.0.113.7" />
            <span className="hint">{t('security.block.addressesHint')}</span>
          </div>
          {places.length ? (
            <fieldset className="sec-block">
              <legend>{t('security.block.where')}</legend>
              <ul className="sec-pick">
                {places.map((place) => (
                  <li key={place.id}>
                    <label className="check">
                      <input type="checkbox" checked={chosen.includes(place.id)} onChange={() => setChosen(chosen.includes(place.id) ? chosen.filter((item) => item !== place.id) : [...chosen, place.id])} />
                      <PlaceMark place={place} size={16} />
                      <span className="trunc">{title(place)}</span>
                      {inTrouble(place.health) ? <HealthChip health={place.health} /> : null}
                    </label>
                  </li>
                ))}
              </ul>
              {[...new Set(places.filter((place) => chosen.includes(place.id)).map((place) => place.kind))].map((kind) => (
                <span key={kind} className="hint">
                  {t(`security.block.does.${kind}`)}
                </span>
              ))}
            </fieldset>
          ) : null}
          {chosen.length ? null : (
            <Notice tone="info">
              {t('security.block.manualNote')}{' '}
              {places.length ? null : <Link href={`/p/${slug}/security?tab=settings`}>{t('security.block.addPlace')}</Link>}
            </Notice>
          )}
          <div className="form-grid">
            <div className="field">
              <label htmlFor={`${id}-hours`}>{t('security.block.hours')}</label>
              <HoursSelect id={`${id}-hours`} value={hours} usual={blocking.hours} onChange={setHours} />
            </div>
            <div className="field">
              <label htmlFor={`${id}-reason`}>{t('security.block.reason')}</label>
              <input id={`${id}-reason`} className="input" value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} />
            </div>
          </div>
          {result && 'error' in result ? result.refused?.length ? <RefusedList refused={result.refused} /> : <Outcome result={result} /> : null}
        </div>
      )}
    </Modal>
  );
}

function ExtendDialog({ projectId, address, usual, onClose }: { projectId: string; address: string; usual: number; onClose: () => void }) {
  const t = useTranslator();
  const router = useRouter();
  const id = useId();
  const [hours, setHours] = useState(usual);
  const [result, setResult] = useState<ScanActionResult | null>(null);
  const [pending, start] = useTransition();
  const save = () =>
    start(async () => {
      const outcome = await extendBlocksAction(projectId, [address], hours);
      setResult(outcome);
      router.refresh();
      if ('ok' in outcome) onClose();
    });
  return (
    <Modal open onClose={onClose} title={t('security.block.extendTitle', { address })} footer={<DialogButtons form={`${id}-form`} pending={pending} onCancel={onClose} label={t('common.save')} />}>
      <form
        id={`${id}-form`}
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <p className="small muted">{t('security.block.extendBody')}</p>
        <div className="field sec-narrow">
          <label htmlFor={id}>{t('security.block.hours')}</label>
          <HoursSelect id={id} value={hours} usual={usual} onChange={setHours} />
        </div>
        {result && 'error' in result ? <Outcome result={result} /> : null}
      </form>
    </Modal>
  );
}

export function Snippets({ addresses }: { addresses: string[] }) {
  const t = useTranslator();
  const say = useDynamic();
  const snippets = blockSnippets(addresses);
  const [kind, setKind] = useState(snippets[0]?.kind ?? 'nginx');
  const shown = snippets.find((snippet) => snippet.kind === kind) ?? snippets[0];
  if (!shown) return null;
  return (
    <div className="stack" style={{ gap: 8 }}>
      <Segmented value={shown.kind} onChange={setKind} options={snippets.map((snippet) => ({ value: snippet.kind, label: say(`security.snippet.${snippet.kind}`) }))} />
      {shown.file ? <span className="xs muted">{t('security.snippet.file', { file: shown.file })}</span> : null}
      <CommandBlock command={shown.body} />
      <span className="hint">{say(`security.snippet.${shown.kind}Hint`)}</span>
    </div>
  );
}

/** The places that hold up a change of these blocks, or no longer look after them. */
export function hindering(rows: readonly BlockRow[], places: readonly PlaceRow[]): PlaceRow[] {
  return places.filter((place) => inTrouble(place.health) && rows.some((row) => row.placeId === place.id && isOpen(row.status) && (row.status !== 'ACTIVE' || place.health === 'paused')));
}

/** How each block stands, seen together with the place that should refuse its address. */
export function standingIn(places: readonly PlaceRow[]): (row: BlockRow) => BlockStanding {
  const health = new Map(places.map((place) => [place.id, place.health]));
  return (row) => blockStanding(row.status, health.get(row.placeId ?? ''));
}

export function StandingChip({ standing }: { standing: BlockStanding }) {
  const t = useTranslator();
  return <Chip tone={STANDING_TONE[standing]}>{t(`security.block.status.${standing}`)}</Chip>;
}

interface BlockGroup {
  key: string;
  address: string;
  first: BlockRow;
  rows: BlockRow[];
  status: BlockStatus;
}

/** One line per address: what is blocked in several places at once belongs together. */
function grouped(rows: readonly BlockRow[]): BlockGroup[] {
  const groups = new Map<string, BlockRow[]>();
  for (const row of rows) {
    const key = isOpen(row.status) ? `open ${row.address}` : `${row.address} ${row.createdAt} ${row.status}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups].map(([key, items]) => ({ key, address: items[0].address, first: items[0], rows: items, status: (['WAITING', 'ACTIVE', 'ENDING'] as const).find((status) => items.some((row) => row.status === status)) ?? items[0].status }));
}

export function BlockTable({ projectId, slug, rows, places, usual, attackId }: { projectId: string; slug: string; rows: BlockRow[]; places: PlaceRow[]; usual: number; attackId?: string }) {
  const t = useTranslator();
  const say = useDynamic();
  const title = usePlaceTitle();
  const format = useFormat();
  const router = useRouter();
  const allowed = useAllowed();
  const [extending, setExtending] = useState<string | null>(null);
  const byId = new Map(places.map((place) => [place.id, place]));
  const standing = standingIn(places);
  const mayBlock = allowed('security.attacks.block');
  const until = (group: BlockGroup) => {
    if (!isOpen(group.status)) return group.first.removedAt ? format.dateTime(group.first.removedAt) : '—';
    if (group.status === 'ENDING') return '—';
    const ends = group.rows.filter((row) => isWanted(row.status)).map((row) => row.expiresAt);
    return ends.includes(null) ? t('security.block.forever') : format.dateTime(Math.max(...ends.map((at) => at ?? 0)));
  };
  return (
    <div className="table-wrap">
      <table className="table compact sec-blocks">
        <thead>
          <tr>
            <th>{t('security.block.col.address')}</th>
            <th>{t('security.block.col.where')}</th>
            <th className="hide-md">{t('security.block.col.by')}</th>
            <th>{t('security.block.col.until')}</th>
            <th>{t('security.block.col.status')}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {grouped(rows).map((group) => {
            const { first } = group;
            const standings = group.rows.map(standing);
            const alike = new Set(standings).size === 1;
            const linked = first.attackId && first.attackId !== attackId ? first.attackId : null;
            return (
              <tr key={group.key}>
                <td>
                  <span className="sec-address">{group.address}</span>
                  {first.reason || linked ? (
                    <div className="xs faint">
                      {linked ? <Link href={`/p/${slug}/security/attacks/${linked}`}>{t('security.block.forAttack')}</Link> : null}
                      {linked && first.reason ? ' · ' : ''}
                      {first.reason}
                    </div>
                  ) : null}
                </td>
                <td className="small is-wide">
                  <ul className="sec-where">
                    {group.rows.map((row, index) => {
                      const place = byId.get(row.placeId ?? '');
                      return (
                        <li key={row.id} title={t(`security.block.status.${standings[index]}`)}>
                          {place ? <PlaceMark place={place} size={14} /> : null}
                          <span className="trunc">{place ? title(place) : t(`security.block.method.${row.method}`)}</span>
                          {alike ? null : <StandingChip standing={standings[index]} />}
                        </li>
                      );
                    })}
                  </ul>
                </td>
                <td className="small hide-md">
                  {first.createdBy ?? t(`security.block.origin.${first.origin}`)}
                  <div className="xs faint">{format.dateTime(first.createdAt)}</div>
                </td>
                <td className="small is-wide is-until" data-label={t('security.block.col.until')}>
                  {until(group)}
                </td>
                <td className="is-status">
                  <StandingChip standing={addressStanding(standings)} />
                  {first.error ? <div className="xs error-text break">{say(first.error, undefined, first.error)}</div> : null}
                </td>
                <td className="right is-wide">
                  {isWanted(group.status) && mayBlock ? (
                    <span className="row wrap sec-row-tools">
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setExtending(group.address)}>
                        {t('security.block.extend')}
                      </button>
                      <ConfirmButton
                        small
                        variant="ghost"
                        label={t('security.block.lift')}
                        title={t('security.block.liftTitle', { address: group.address })}
                        body={group.rows.every((row) => row.method === 'manual') ? t('security.block.liftManual') : t('security.block.liftBody')}
                        confirmLabel={t('security.block.lift')}
                        onConfirm={async () => {
                          const outcome = await liftBlocksAction(projectId, { addresses: [group.address] });
                          router.refresh();
                          if ('error' in outcome) throw new Error(say(outcome.error, outcome.params, outcome.error));
                        }}
                      />
                    </span>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {extending ? <ExtendDialog projectId={projectId} address={extending} usual={usual} onClose={() => setExtending(null)} /> : null}
    </div>
  );
}
