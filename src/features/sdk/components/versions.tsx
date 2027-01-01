'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import type { Difference } from '@/core/sdk/compare';
import { DIFFERENCE_KINDS, breaks, compareManifests } from '@/core/sdk/compare';
import { sdkHref } from '@/core/sdk/links';
import { partOf, said } from '@/core/sdk/manifest';
import { differenceReport } from '@/core/sdk/report';
import type { SdkChoice } from '@/core/sdk/versions';
import { SDK_ADDRESSES } from '@/core/sdk/versions';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { downloadText } from '@/shared/lib/download';
import { DownloadMenu } from '@/shared/ui/download-menu';
import { Icon } from '@/shared/ui/icons';
import { Chip, Empty, Notice, PageHead, Panel } from '@/shared/ui/primitives';
import type { OpenedSdk } from '../lib/load';
import type { SdkVersions as Versions } from '../lib/use-sdk';
import { useChosenSdk, useSdkVersions } from '../lib/use-sdk';
import { CheckBench } from './check-bench';
import { OpeningNotice } from './opening';
import { OriginChip, VersionPicker } from './pickers';
import { SdkTabs } from './sdk-tabs';

function VersionRow({ choice, onCheck }: { choice: SdkChoice; onCheck: () => void }) {
  const t = useTranslator();
  return (
    <li>
      <span className="row wrap grow">
        <strong className="mono">{choice.version}</strong>
        <OriginChip origin={choice.origin} />
        {choice.tags.map((tag) => (
          <Chip key={tag} tone={tag === 'latest' ? 'accent' : 'muted'}>
            {tag}
          </Chip>
        ))}
      </span>
      <span className="row wrap">
        {choice.origin === 'published' ? (
          <a className="btn btn-sm btn-ghost" href={SDK_ADDRESSES.page(choice.version)} target="_blank" rel="noopener noreferrer">
            <Icon name="external" size={13} />
            npm
          </a>
        ) : null}
        <button type="button" className="btn btn-sm" onClick={onCheck}>
          <Icon name="check" size={13} />
          {t('sdk.checks.start')}
        </button>
        <Link className="btn btn-sm btn-primary" href={sdkHref('', { version: choice.key })}>
          {t('sdk.versions.open')}
        </Link>
      </span>
    </li>
  );
}

const CHANGE_TONE = { added: 'ok', removed: 'crit', changed: 'info' } as const;
type Change = Difference['change'];

function Differences({ before, after }: { before: OpenedSdk; after: OpenedSdk }) {
  const t = useTranslator();
  const locale = useLocale();
  const [only, setOnly] = useState<Change | 'breaks' | null>(null);
  const rows = useMemo(() => compareManifests(before.manifest, after.manifest), [before, after]);
  const risky = useMemo(() => new Set(breaks(rows)), [rows]);
  const shown = rows.filter((row) => (only === null ? true : only === 'breaks' ? risky.has(row) : row.change === only));
  const partName = (id: string) => after.manifest.products.map((product) => partOf(after.manifest, product.id, id) ?? partOf(before.manifest, product.id, id)).find(Boolean)?.name;
  const parts = [...new Set(shown.map((row) => row.part))];
  if (!rows.length) return <Empty title={t('sdk.compare.same')} body={t('sdk.compare.sameHint')} />;
  const words = (row: Difference) => ({ change: t(`sdk.compare.${row.change}`), kind: t(`sdk.differs.${row.kind}`) });
  const name = `wizmoni-sdk-${before.choice.version}-${after.choice.version}`;
  return (
    <>
      <div className="row wrap spread">
        <span className="row wrap">
          {(['added', 'changed', 'removed'] as const).map((change) => {
            const count = rows.filter((row) => row.change === change).length;
            return (
              <button key={change} type="button" className={cn('filter-chip', only === change && 'is-on')} aria-pressed={only === change} disabled={!count} onClick={() => setOnly(only === change ? null : change)}>
                {t(`sdk.compare.${change}`)}
                <span className="filter-chip-count">{count}</span>
              </button>
            );
          })}
          <button type="button" className={cn('filter-chip', only === 'breaks' && 'is-on')} aria-pressed={only === 'breaks'} disabled={!risky.size} onClick={() => setOnly(only === 'breaks' ? null : 'breaks')}>
            {t('sdk.compare.breaks')}
            <span className="filter-chip-count">{risky.size}</span>
          </button>
        </span>
        <DownloadMenu
          name={name}
          choices={[
            { key: 'md', label: 'Markdown', get: () => downloadText(`${name}.md`, differenceReport(rows, { from: before.choice.version, to: after.choice.version, locale, words })) },
            { key: 'json', label: 'JSON', get: () => downloadText(`${name}.json`, JSON.stringify(rows, null, 2), 'application/json') },
          ]}
        />
      </div>
      {risky.size ? <Notice tone="warn">{t('sdk.compare.breaksHint', { count: risky.size })}</Notice> : <Notice tone="ok">{t('sdk.compare.safe')}</Notice>}
      {parts.map((part) => (
        <details key={part} className="sdk-group" open>
          <summary>
            <span className="grow">{said(partName(part), locale) || part}</span>
            <span className="xs faint">{shown.filter((row) => row.part === part).length}</span>
            <Icon name="chevron" size={13} className="sdk-group-arrow" />
          </summary>
          <ul className="sdk-differences">
            {DIFFERENCE_KINDS.flatMap((kind) => shown.filter((row) => row.part === part && row.kind === kind)).map((row) => (
              <li key={`${row.change} ${row.kind} ${row.name}`}>
                <Chip tone={CHANGE_TONE[row.change]}>{t(`sdk.compare.${row.change}`)}</Chip>
                <span className="xs muted sdk-difference-kind">{t(`sdk.differs.${row.kind}`)}</span>
                <span className="stack-0 grow">
                  <code className="small break">{row.name}</code>
                  <span className="xs muted">{said(row.label, locale)}</span>
                  {row.from || row.to ? (
                    <span className="xs mono faint break">
                      {row.from || '—'} → {row.to || '—'}
                    </span>
                  ) : null}
                </span>
                {risky.has(row) ? <Icon name="alert" size={14} className="crit-text" /> : null}
              </li>
            ))}
          </ul>
        </details>
      ))}
    </>
  );
}

function Compare({ versions }: { versions: Versions }) {
  const t = useTranslator();
  const [to, setTo] = useState<string | null>(null);
  const [from, setFrom] = useState<string | null>(null);
  const after = useChosenSdk(versions, to);
  const rest = versions.choices.filter((choice) => choice.key !== after.choice?.key);
  const older = versions.choices.slice(versions.choices.findIndex((choice) => choice.key === after.choice?.key) + 1);
  const before = useChosenSdk(versions, from ?? older[0]?.key ?? rest[0]?.key ?? null);
  if (versions.isLoading) return null;
  return (
    <Panel title={t('sdk.compare.title')} icon="split" bodyClassName="stack">
      <p className="small muted">{t('sdk.compare.hint')}</p>
      {rest.length ? (
        <>
          <div className="sdk-compare">
            <VersionPicker id="sdk-compare-from" versions={versions} choice={before.choice} onPick={setFrom} />
            <Icon name="chevron" size={14} />
            <VersionPicker id="sdk-compare-to" versions={versions} choice={after.choice} onPick={setTo} />
          </div>
          {before.state === 'open' && after.state === 'open' ? (
            <Differences before={before.sdk} after={after.sdk} />
          ) : (
            <OpeningNotice opening={before.state === 'open' ? after : before} version={(before.state === 'open' ? after : before).choice?.version ?? ''} onAgain={(before.state === 'open' ? after : before).again} />
          )}
        </>
      ) : (
        <Empty title={t('sdk.compare.single')} body={t('sdk.compare.singleHint')} />
      )}
    </Panel>
  );
}

function Checks({ versions, wanted, round, onStart }: { versions: Versions; wanted: string | null; round: number; onStart: (key: string) => void }) {
  const t = useTranslator();
  const [picked, setPicked] = useState<string | null>(null);
  const [seen, setSeen] = useState(round);
  if (round !== seen) {
    setSeen(round);
    setPicked(null);
  }
  const opening = useChosenSdk(versions, picked ?? wanted);
  const { choice, again } = opening;
  const isStarted = round > 0 && picked === null;
  const started = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (round) void started.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [round]);
  return (
    <Panel title={t('sdk.checks.title')} icon="flask" bodyClassName="stack">
      <p className="small muted">{t('sdk.checks.hint')}</p>
      <div className="row wrap">
        <VersionPicker id="sdk-check" versions={versions} choice={choice} onPick={setPicked} />
        <button type="button" className="btn btn-primary" disabled={!choice} onClick={() => choice && onStart(choice.key)}>
          <Icon name="play" size={14} />
          {t(isStarted ? 'sdk.checks.again' : 'sdk.checks.run')}
        </button>
      </div>
      {isStarted ? (
        <div ref={started} className="sdk-anchor">
          {opening.state === 'open' ? <CheckBench key={`${opening.sdk.choice.key} ${round}`} sdk={opening.sdk} /> : <OpeningNotice opening={opening} version={choice?.version ?? ''} onAgain={again} />}
        </div>
      ) : null}
    </Panel>
  );
}

export function SdkVersionsScreen() {
  const t = useTranslator();
  const versions = useSdkVersions();
  const [check, setCheck] = useState<{ key: string | null; round: number }>({ key: null, round: 0 });
  const [isReading, startReading] = useTransition();
  const begin = (key: string) => setCheck((before) => ({ key, round: before.round + 1 }));
  return (
    <div className="page">
      <PageHead
        eyebrow={t('sdk.title')}
        title={t('sdk.versions.title')}
        lede={t('sdk.versions.lede')}
        actions={
          <button type="button" className="btn" disabled={isReading} onClick={() => startReading(versions.refresh)}>
            <Icon name="refresh" size={15} className={isReading ? 'spin' : undefined} />
            {t('sdk.versions.refresh')}
          </button>
        }
      />
      <SdkTabs open="versions" />
      {versions.isOffline ? <Notice tone="warn">{t('sdk.versions.offline')}</Notice> : null}
      <Panel title={t('sdk.versions.list', { count: versions.choices.length })} icon="layers">
        <ul className="sdk-versions">
          {versions.choices.map((choice) => (
            <VersionRow key={choice.key} choice={choice} onCheck={() => begin(choice.key)} />
          ))}
        </ul>
        <p className="hint">{t('sdk.versions.where')}</p>
      </Panel>
      <Checks versions={versions} wanted={check.key} round={check.round} onStart={begin} />
      <Compare versions={versions} />
    </div>
  );
}
