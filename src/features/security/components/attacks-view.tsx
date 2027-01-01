'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import type { AttackGroup } from '@/core/security/attacks';
import { ATTACK_GROUPS } from '@/core/security/attacks';
import type { AttackStatus } from '@/core/security/campaigns';
import { ATTACK_STATUSES } from '@/core/security/campaigns';
import { inTrouble } from '@/core/security/block-places';
import type { BlockingSettings } from '@/core/security/blocks';
import { isWanted } from '@/core/security/blocks';
import { useAllowed } from '@/features/access/components/access-provider';
import { useNumberLocale, useTranslator } from '@/shared/i18n/provider';
import { useNow, useTimeZone } from '@/shared/lib/clock';
import { useFormat } from '@/shared/lib/format';
import type { PageOf } from '@/shared/lib/use-paged';
import { usePaged } from '@/shared/lib/use-paged';
import { AutoRefresh } from '@/shared/ui/auto-refresh';
import type { StackedBucket } from '@/shared/ui/charts';
import { StackedBars } from '@/shared/ui/charts';
import { Icon } from '@/shared/ui/icons';
import { LoadMore, Segmented } from '@/shared/ui/interactive';
import { Chip, Empty, Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { ResourceMark } from '@/shared/ui/tech-logos';
import type { AttackDay, AttackRow, WatchedResource } from '@/services/security/attacks';
import type { PlaceRow } from '@/services/security/block-places';
import type { BlockRow } from '@/services/security/blocks';
import type { ScanActionResult } from '../scan-actions';
import { loadAttacksAction, watchNowAction } from '../scan-actions';
import { AttackTable } from './attack-parts';
import type { ProtectionFlow } from './automation-part';
import { AutomationPart } from './automation-part';
import { BlockDialog, BlockTable, HealthChip, PlaceMark, Snippets, TroubledPlaces, usePlaceTitle } from './block-parts';
import { Outcome, useDynamic } from './scan-bits';

export interface AttackFilterValue {
  status: AttackStatus | '';
  group: AttackGroup | '';
  resourceId: string;
  all: boolean;
}

const DAYS = 14;
const GROUP_COLOR: Record<AttackGroup, string> = { exploit: 'var(--crit)', probe: 'var(--warn)', login: 'var(--accent)', flood: 'var(--info)', bots: 'var(--text-3)', identity: 'var(--accent-3, var(--ok))' };

type Part = 'attacks' | 'blocks' | 'watch' | 'flows';

export function AttacksView({
  projectId,
  slug,
  part,
  first,
  filter,
  history,
  blocks,
  places,
  watched,
  watch,
  blocking,
  flows,
}: {
  projectId: string;
  slug: string;
  part: Part;
  flows: { rows: ProtectionFlow[]; names: Record<string, string> } | null;
  first: PageOf<AttackRow>;
  filter: AttackFilterValue;
  history: AttackDay[];
  blocks: BlockRow[];
  places: PlaceRow[];
  watched: WatchedResource[];
  watch: { enabled: boolean; everyMin: number; watchedAt: number | null };
  blocking: BlockingSettings;
}) {
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const allowed = useAllowed();
  const [blockingOpen, setBlockingOpen] = useState(false);
  const [result, setResult] = useState<ScanActionResult | null>(null);
  const [pending, start] = useTransition();
  const blocked = new Set(blocks.filter((block) => isWanted(block.status)).map((block) => block.address)).size;
  const go = (next: Partial<AttackFilterValue> & { part?: Part }) => {
    const value = { ...filter, ...next };
    const query = new URLSearchParams({ tab: 'attacks' });
    const wanted = next.part ?? part;
    if (wanted !== 'attacks') query.set('part', wanted);
    if (value.status) query.set('status', value.status);
    if (value.group) query.set('group', value.group);
    if (value.resourceId) query.set('resource', value.resourceId);
    if (value.all) query.set('all', '1');
    router.push(`/p/${slug}/security?${query.toString()}`, { scroll: false });
  };
  return (
    <div className="stack-lg">
      <div className="row spread wrap" style={{ gap: 10 }}>
        <Segmented
          value={part}
          onChange={(value) => go({ part: value })}
          options={[
            { value: 'attacks', label: t('security.attacks.part.attacks') },
            { value: 'blocks', label: t('security.attacks.part.blocks', { count: blocked }) },
            { value: 'watch', label: t('security.attacks.part.watch', { count: watched.filter((item) => item.watched).length }) },
            ...(flows ? [{ value: 'flows' as const, label: t('security.attacks.part.flows', { count: flows.rows.length }) }] : []),
          ]}
        />
        <div className="row wrap" style={{ gap: 8 }}>
          <span className="xs faint">{watch.enabled ? (watch.watchedAt ? t('security.watch.last', { ago: format.ago(watch.watchedAt), minutes: watch.everyMin }) : t('security.watch.notYet')) : t('security.watch.off')}</span>
          {allowed('security.scans.run') && watch.enabled ? (
            <button
              type="button"
              className="btn btn-sm"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  setResult(await watchNowAction(projectId));
                  router.refresh();
                })
              }
            >
              <Icon name="refresh" size={14} className={pending ? 'spin' : undefined} />
              {t('security.watch.now')}
            </button>
          ) : null}
          {allowed('security.attacks.block') ? (
            <button type="button" className="btn btn-sm" onClick={() => setBlockingOpen(true)}>
              <Icon name="shield" size={14} />
              {t('security.block.open')}
            </button>
          ) : null}
        </div>
      </div>
      <Outcome result={result} />
      {part === 'attacks' ? <AttackLog key={`${filter.status}|${filter.group}|${filter.resourceId}|${filter.all}`} projectId={projectId} slug={slug} first={first} filter={filter} history={history} watched={watched} go={go} /> : null}
      {part === 'blocks' ? <BlocksPart projectId={projectId} slug={slug} blocks={blocks} places={places} usual={blocking.hours} /> : null}
      {part === 'watch' ? <WatchedPart slug={slug} rows={watched} enabled={watch.enabled} /> : null}
      {part === 'flows' && flows ? <AutomationPart slug={slug} flows={flows.rows} names={flows.names} /> : null}
      {blockingOpen ? <BlockDialog projectId={projectId} slug={slug} addresses={[]} attackId={null} blocking={blocking} places={places} onClose={() => setBlockingOpen(false)} /> : null}
    </div>
  );
}

function AttackLog({ projectId, slug, first, filter, history, watched, go }: { projectId: string; slug: string; first: PageOf<AttackRow>; filter: AttackFilterValue; history: AttackDay[]; watched: WatchedResource[]; go: (next: Partial<AttackFilterValue>) => void }) {
  const t = useTranslator();
  const format = useFormat();
  const now = useNow();
  const zone = useTimeZone();
  const locale = useNumberLocale();
  const { items, next, loadMore, pending, error } = usePaged(first, (cursor) => loadAttacksAction(projectId, cursor, { status: filter.status || null, group: filter.group || null, resourceId: filter.resourceId || null, all: filter.all }));
  const buckets = useMemo<StackedBucket[]>(() => {
    const key = (at: number) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at));
    const out = new Map<string, StackedBucket>();
    for (let back = DAYS - 1; back >= 0; back -= 1) {
      const at = now - back * 86_400_000;
      out.set(key(at), { key: key(at), label: new Date(at).toLocaleDateString(locale, { month: 'short', day: 'numeric', timeZone: zone }), total: 0, values: Object.fromEntries(ATTACK_GROUPS.map((group) => [group, 0])) });
    }
    for (const item of history) {
      if (!filter.all && item.severity === 'INFO') continue;
      const bucket = out.get(key(item.at));
      if (!bucket) continue;
      bucket.values[item.group] += 1;
      bucket.total += 1;
    }
    return [...out.values()];
  }, [history, now, zone, locale, filter.all]);
  const filtered = Boolean(filter.status || filter.group || filter.resourceId);
  return (
    <>
      <Panel title={t('security.attacks.trend')} icon="activity">
        <StackedBars buckets={buckets} series={ATTACK_GROUPS.map((group) => ({ key: group, label: t(`attack.group.${group}`), color: GROUP_COLOR[group] }))} format={(value) => format.number(value)} empty={t('security.attacks.trendEmpty')} height={170} onSelect={(group) => go({ group: group as AttackGroup })} />
      </Panel>
      <Panel title={t('security.attacks.title')} icon="target" bodyClassName="stack">
        <div className="sec-filters">
          <SelectBox className="select" aria-label={t('attack.col.status')} value={filter.status} onChange={(event) => go({ status: event.target.value as AttackStatus | '' })}>
            <option value="">{t('attack.filter.anyStatus')}</option>
            {ATTACK_STATUSES.map((status) => (
              <option key={status} value={status}>
                {t(`attack.status.${status}`)}
              </option>
            ))}
          </SelectBox>
          <SelectBox className="select" aria-label={t('attack.col.what')} value={filter.group} onChange={(event) => go({ group: event.target.value as AttackGroup | '' })}>
            <option value="">{t('attack.filter.anyGroup')}</option>
            {ATTACK_GROUPS.map((group) => (
              <option key={group} value={group}>
                {t(`attack.group.${group}`)}
              </option>
            ))}
          </SelectBox>
          <SelectBox className="select" aria-label={t('attack.col.resource')} value={filter.resourceId} onChange={(event) => go({ resourceId: event.target.value })}>
            <option value="">{t('attack.filter.anyResource')}</option>
            {watched.map((resource) => (
              <option key={resource.id} value={resource.id}>
                {resource.name}
              </option>
            ))}
          </SelectBox>
          <label className="check">
            <input type="checkbox" checked={filter.all} onChange={(event) => go({ all: event.target.checked })} />
            <span className="small">{t('attack.filter.minor')}</span>
          </label>
        </div>
        {items.length ? (
          <>
            <AttackTable slug={slug} rows={items} />
            <LoadMore shown={items.length} next={next} pending={pending} error={error} onMore={loadMore} />
          </>
        ) : (
          <Empty title={filtered ? t('security.attacks.noneFiltered') : t('security.attacks.none')} body={filtered ? t('security.attacks.noneFilteredBody') : t('security.attacks.noneBody')} />
        )}
      </Panel>
    </>
  );
}

function BlocksPart({ projectId, slug, blocks, places, usual }: { projectId: string; slug: string; blocks: BlockRow[]; places: PlaceRow[]; usual: number }) {
  const t = useTranslator();
  const title = usePlaceTitle();
  const manual = [...new Set(blocks.filter((block) => block.status === 'ACTIVE' && block.method === 'manual').map((block) => block.address))];
  return (
    <>
      <AutoRefresh when={blocks.some((block) => block.status === 'WAITING' || block.status === 'ENDING')} everyMs={10_000} />
      <TroubledPlaces projectId={projectId} slug={slug} places={places.filter((place) => inTrouble(place.health))} />
      <Panel title={t('security.blocks.title')} icon="shield" bodyClassName="stack">
        <div className="row wrap small" style={{ gap: '6px 14px' }}>
          {places.length ? (
            <>
              <span className="muted">{t('security.blocks.places')}:</span>
              {places.map((place) => (
                <span key={place.id} className="row" style={{ gap: 6 }}>
                  <PlaceMark place={place} size={14} />
                  <span className="break">{title(place)}</span>
                  <HealthChip health={place.health} />
                </span>
              ))}
            </>
          ) : (
            <span className="muted">{t('security.places.emptyBody')}</span>
          )}
          <Link href={`/p/${slug}/security?tab=settings`}>{t(places.length ? 'security.blocks.change' : 'security.block.addPlace')}</Link>
        </div>
        {blocks.length ? <BlockTable projectId={projectId} slug={slug} rows={blocks} places={places} usual={usual} /> : <Empty title={t('security.blocks.empty')} body={t('security.blocks.emptyBody')} />}
      </Panel>
      {manual.length ? (
        <Panel title={t('security.snippet.title')} icon="code" bodyClassName="stack">
          <p className="small muted">{t('security.snippet.lede')}</p>
          <Snippets key={manual.join()} addresses={manual} />
        </Panel>
      ) : null}
    </>
  );
}

function WatchedPart({ slug, rows, enabled }: { slug: string; rows: WatchedResource[]; enabled: boolean }) {
  const t = useTranslator();
  const say = useDynamic();
  const format = useFormat();
  return (
    <Panel title={t('security.watched.title')} icon="eye" bodyClassName="stack">
      <p className="small muted">{t('security.watched.lede')}</p>
      {enabled ? null : <Notice tone="warn">{t('security.watch.offNote')}</Notice>}
      {rows.length ? (
        <div className="table-wrap">
          <table className="table compact">
            <thead>
              <tr>
                <th>{t('attack.col.resource')}</th>
                <th>{t('security.watched.col.state')}</th>
                <th className="num hide-sm">{t('security.watched.col.lines')}</th>
                <th className="hide-sm">{t('security.watched.col.read')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td>
                    <span className="row" style={{ gap: 6 }}>
                      <ResourceMark kind={row.kind} memberKind={row.memberKind} size={14} />
                      <Link href={`/p/${slug}/resources/${row.id}/security`}>{row.name}</Link>
                    </span>
                  </td>
                  <td>
                    {!row.watched ? (
                      <Chip>{t('security.watched.left')}</Chip>
                    ) : row.state?.error ? (
                      <>
                        <Chip tone="warn">{t('security.watched.unreadable')}</Chip>
                        <div className="xs muted break">{say(row.state.error, undefined, row.state.error)}</div>
                      </>
                    ) : row.state ? (
                      <Chip tone="ok">{t('security.watched.ok')}</Chip>
                    ) : (
                      <Chip>{t('security.watched.waiting')}</Chip>
                    )}
                    {row.state?.partial && !row.state.error ? <div className="xs muted">{t('security.watched.partial')}</div> : null}
                  </td>
                  <td className="num small hide-sm">{row.state && !row.state.error ? format.number(row.state.lines) : '—'}</td>
                  <td className="small hide-sm">{row.state ? t('security.watched.ago', { ago: format.ago(row.state.at) }) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty title={t('security.watched.none')} body={t('security.watched.noneBody')} />
      )}
    </Panel>
  );
}
