'use client';

import Link from 'next/link';
import { useEffect, useRef } from 'react';
import type { CheckChapter, CheckStep } from '@/core/sdk/checking';
import { chaptersOf, countOf, isOver, missedOf, resultsOf, secondsLeft, tellsAhead } from '@/core/sdk/checking';
import { sdkHref } from '@/core/sdk/links';
import { checkReport } from '@/core/sdk/report';
import { SDK_PACKAGE } from '@/core/sdk/versions';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { downloadText } from '@/shared/lib/download';
import { useFormat } from '@/shared/lib/format';
import { DownloadMenu } from '@/shared/ui/download-menu';
import { Icon } from '@/shared/ui/icons';
import { Segmented } from '@/shared/ui/interactive';
import { Chip } from '@/shared/ui/primitives';
import type { OpenedSdk } from '../lib/load';
import type { CheckControls, Pace } from '../lib/use-checking';
import { PACES, useChecking } from '../lib/use-checking';
import { useLabSession } from '../lib/use-session';
import { LabFrame } from './frame';

const STEP_S = 5;
const OWN_WAY_MS = 6_000;
const paces = Object.keys(PACES) as Pace[];

function Track({ chapters, done, count }: { chapters: CheckChapter[]; done: number; count: number }) {
  return (
    <div className="sdk-track" role="progressbar" aria-valuemin={0} aria-valuemax={count} aria-valuenow={done}>
      {chapters.map(({ name, steps, done: ready, failed }) => (
        <span key={name} title={name} className={failed ? 'is-bad' : undefined} style={{ flexGrow: steps.length }}>
          <i style={{ width: `${(ready / steps.length) * 100}%` }} />
        </span>
      ))}
    </div>
  );
}

function StepMark({ state }: { state: CheckStep['state'] }) {
  if (state === 'ok' || state === 'failed') return <Icon name={state === 'ok' ? 'check' : 'x'} size={14} className="sdk-step-mark" />;
  return <i className="sdk-step-mark" aria-hidden="true" />;
}

function Now({ chapters, current }: { chapters: CheckChapter[]; current: number | null }) {
  const t = useTranslator();
  const at = chapters.findIndex(({ steps }) => steps.some(({ index }) => index === current));
  const chapter = chapters[at];
  const step = chapter?.steps.find(({ index }) => index === current);
  if (!chapter || !step) return <div className="sdk-now" />;
  return (
    <div className="sdk-now">
      <span className="xs muted">
        {t('sdk.checks.chapter', { at: at + 1, count: chapters.length })} · {chapter.name}
      </span>
      <strong key={step.index} className={cn('sdk-now-step', `is-${step.state}`)}>
        <StepMark state={step.state} />
        {step.name}
      </strong>
      <span className="small muted">{step.about || chapter.about}</span>
    </div>
  );
}

function Controls({ controls }: { controls: CheckControls }) {
  const t = useTranslator();
  const format = useFormat();
  const { state, pace, setPace, toggle, skip } = controls;
  const left = secondsLeft(state);
  return (
    <div className="sdk-stage-bar">
      <div className="sdk-stage-acts">
        <button type="button" className="btn btn-sm" onClick={toggle}>
          <Icon name={state.isPaused ? 'play' : 'pause'} size={14} />
          {t(state.isPaused ? 'sdk.checks.goOn' : 'sdk.checks.pause')}
        </button>
        <Segmented<Pace> value={pace} onChange={setPace} options={paces.map((value) => ({ value, label: t(`sdk.checks.pace.${value}`) }))} />
      </div>
      <div className="sdk-stage-tools">
        {left ? <span className="xs muted">{t('sdk.checks.left', { time: format.duration(Math.ceil(left / STEP_S) * STEP_S) })}</span> : null}
        <button type="button" className="btn btn-sm btn-ghost" onClick={skip}>
          {t('sdk.checks.skip')}
        </button>
      </div>
    </div>
  );
}

function Chapters({ chapters, current, onWatch }: { chapters: CheckChapter[]; current: number | null; onWatch: ((indexes: readonly number[]) => void) | null }) {
  const t = useTranslator();
  const list = useRef<HTMLOListElement>(null);
  const scrolledAt = useRef(0);

  useEffect(() => {
    const { current: holder } = list;
    const row = holder?.querySelector('[aria-current="step"]');
    if (!holder || !row || Date.now() - scrolledAt.current < OWN_WAY_MS) return;
    const above = row.getBoundingClientRect().top - holder.getBoundingClientRect().top;
    void holder.scrollTo({ top: holder.scrollTop + above - holder.clientHeight / 2, behavior: 'smooth' });
  }, [current]);

  const goOwnWay = () => {
    scrolledAt.current = Date.now();
  };

  return (
    <ol ref={list} className="sdk-check-list" onWheel={goOwnWay} onTouchMove={goOwnWay}>
      {chapters.map(({ name, steps, done, failed }, at) => {
        const isCurrent = steps.some(({ index }) => index === current);
        const state = failed ? 'failed' : done === steps.length ? 'ok' : isCurrent ? 'running' : 'waiting';
        return (
          <li key={name}>
            <details className={cn('sdk-group sdk-chapter', `is-${state}`, isCurrent && 'is-current')} open={isCurrent || failed > 0}>
              <summary>
                <span className="sdk-chapter-mark">{state === 'ok' || state === 'failed' ? <StepMark state={state} /> : at + 1}</span>
                <span className="grow">{name}</span>
                <span className="xs faint">
                  {done - failed}/{steps.length}
                </span>
                {onWatch ? (
                  <button
                    type="button"
                    className="icon-btn"
                    title={t('sdk.checks.watch')}
                    aria-label={`${t('sdk.checks.watch')}: ${name}`}
                    onClick={(event) => {
                      event.preventDefault();
                      onWatch(steps.map(({ index }) => index));
                    }}
                  >
                    <Icon name="play" size={13} />
                  </button>
                ) : null}
                <Icon name="chevron" size={13} className="sdk-group-arrow" />
              </summary>
              <ul>
                {steps.map((step) => (
                  <li key={step.index} className={cn('sdk-step', `is-${step.state}`)} aria-current={step.index === current ? 'step' : undefined}>
                    <StepMark state={step.state} />
                    <span className="stack-0 grow">
                      <span className="small">{step.name}</span>
                      {step.detail ? <span className="xs muted break">{step.detail}</span> : null}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          </li>
        );
      })}
    </ol>
  );
}

/** Lets a version go through everything its manifest promises, in front of one's eyes. */
export function CheckBench({ sdk }: { sdk: OpenedSdk }) {
  const t = useTranslator();
  const format = useFormat();
  const locale = useLocale();
  const { session, view } = useLabSession();
  const controls = useChecking(sdk, session, view.phase === 'ready');
  const { state } = controls;
  const rows = resultsOf(state);
  const count = countOf(state);
  const chapters = chaptersOf(state, locale);
  const failed = rows.filter((row) => !row.ok).length;
  const isDone = isOver(state);
  const missed = isDone ? missedOf(state).length : 0;
  const isCut = missed > 0 || (isDone && !rows.length);
  const outcome = failed ? 'bad' : isCut ? 'cut' : 'ok';
  const canPick = tellsAhead(state);
  const name = `wizmoni-sdk-${sdk.choice.version}-checks`;
  const bench = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const box = bench.current?.getBoundingClientRect();
    const isSeen = box !== undefined && box.bottom > 0 && box.top < window.innerHeight;
    if (!isDone || isSeen) void bench.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [isDone]);

  return (
    <div ref={bench} className="stack sdk-anchor">
      <div className="row wrap spread">
        <span className="row wrap">
          <strong className="mono">{sdk.choice.version}</strong>
          {isCut ? <Chip tone="warn">{t('sdk.checks.cut')}</Chip> : null}
          {isDone && !failed && !isCut ? <Chip tone="ok">{t('sdk.checks.passed', { count: rows.length })}</Chip> : null}
          {isDone && failed ? <Chip tone="crit">{t('sdk.checks.failed', { count: failed })}</Chip> : null}
          {isDone ? null : <Chip tone={failed ? 'crit' : 'info'}>{t('sdk.checks.running', { done: rows.length, count })}</Chip>}
          {state.isPaused ? <Chip tone="warn">{t('sdk.checks.paused')}</Chip> : null}
        </span>
        {isDone && rows.length ? (
          <DownloadMenu
            name={name}
            choices={[
              { key: 'md', label: 'Markdown', get: () => downloadText(`${name}.md`, checkReport({ version: sdk.choice.version, at: state.last, rows, missed }, locale, { title: SDK_PACKAGE, ok: t('sdk.checks.ok'), failed: t('sdk.checks.bad'), all: t('sdk.checks.all'), missed: t('sdk.checks.missed') })) },
              { key: 'json', label: 'JSON', get: () => downloadText(`${name}.json`, JSON.stringify({ version: sdk.choice.version, at: new Date(state.last).toISOString(), missed, checks: rows }, null, 2), 'application/json') },
            ]}
          />
        ) : null}
      </div>
      <Track chapters={chapters} done={rows.length} count={count} />
      <div className="sdk-checks">
        <div className="sdk-check-main">
          {isDone ? null : <Now chapters={chapters} current={state.current} />}
          <LabFrame sdk={sdk} session={session} view={view} showing={null} device="bench" label={t('sdk.checks.title')}>
            {isDone ? (
              <div className={cn('sdk-stage-over sdk-check-end', `is-${outcome}`)} role="status">
                <Icon name={outcome === 'ok' ? 'check' : 'alert'} size={26} />
                {failed ? <strong>{t('sdk.checks.broken', { count: failed, all: rows.length })}</strong> : null}
                {isCut ? <strong>{rows.length ? t('sdk.checks.cutShort', { count: rows.length, all: count }) : t('sdk.checks.nothing')}</strong> : null}
                {outcome === 'ok' ? <strong>{t('sdk.checks.fine')}</strong> : null}
                {isCut ? null : <span className="small muted">{t('sdk.checks.took', { count: state.only?.length ?? rows.length, time: format.duration(state.took / 1000) })}</span>}
                <span className="small muted">{t(isCut ? 'sdk.checks.cutHint' : 'sdk.checks.watchHint')}</span>
                {isCut && canPick ? (
                  <button type="button" className="btn btn-sm btn-primary" onClick={controls.finish}>
                    <Icon name="play" size={14} />
                    {t('sdk.checks.rest')}
                  </button>
                ) : null}
                {isCut ? null : (
                  <Link className="btn btn-sm" href={sdkHref('', { version: sdk.choice.key })}>
                    {t('sdk.checks.open')}
                  </Link>
                )}
              </div>
            ) : null}
          </LabFrame>
          {state.isRunning && canPick ? <Controls controls={controls} /> : null}
        </div>
        <Chapters chapters={chapters} current={state.current} onWatch={isDone && canPick ? controls.watch : null} />
      </div>
    </div>
  );
}
