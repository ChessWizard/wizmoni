'use client';

import { useEffect, useState } from 'react';
import type { StatusLevel } from '@/core/status/model';
import type { SignalKind } from '@/core/status/signals';
import { isSignal } from '@/core/status/signals';
import type { SourceExplain } from '@/services/status/evaluate';
import type { ComponentExplain, StatusPreview } from '@/services/status/page';
import type { MessageKey, Translator } from '@/shared/i18n/translate';
import { hasKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useNow } from '@/shared/lib/clock';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { Chip, Notice, Panel } from '@/shared/ui/primitives';
import { explainStatusAction } from '../actions';
import { StatusView } from './status-view';

type Format = ReturnType<typeof useFormat>;

const DEBOUNCE_MS = 600;
const FAILED = 'statusPage.explain.failed';

export interface StatusExplainState {
  result: StatusPreview | null;
  error: string | null;
  loading: boolean;
  refresh: () => void;
}

export function useStatusExplain(projectId: string, draft: unknown): StatusExplainState {
  const [tick, setTick] = useState(0);
  const [state, setState] = useState<{ key: string; result: StatusPreview | null; error: string | null } | null>(null);
  const minute = Math.floor(useNow() / 60_000);
  const body = JSON.stringify(draft);
  const key = `${body}|${tick}|${minute}`;
  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(() => {
      explainStatusAction(projectId, JSON.parse(body)).then(
        (value) => {
          if (!live) return;
          if ('error' in value) setState((previous) => ({ key, result: previous?.result ?? null, error: value.error }));
          else setState({ key, result: value, error: null });
        },
        () => {
          if (live) setState((previous) => ({ key, result: previous?.result ?? null, error: FAILED }));
        },
      );
    }, DEBOUNCE_MS);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [projectId, body, key]);
  return { result: state?.result ?? null, error: state?.error ?? null, loading: state?.key !== key, refresh: () => setTick((value) => value + 1) };
}

export function LiveLevel({ level }: { level: StatusLevel }) {
  const t = useTranslator();
  return (
    <span className={cn('status-level', `lvl-${level}`)}>
      <span className="status-dot" aria-hidden="true" />
      {t(`statusPage.level.${level}` as MessageKey)}
    </span>
  );
}

function kindLabel(t: Translator, kind: SignalKind): string {
  return t(`statusPage.signals.kind.${kind}` as MessageKey);
}

function levelLabel(t: Translator, level: StatusLevel): string {
  return t(`statusPage.level.${level}` as MessageKey);
}

function ratio(format: Format, value: number | null, digits = 3): string {
  return value === null ? '—' : format.percent(value, digits);
}

function times(format: Format, value: number | null): string {
  return value === null ? '—' : format.number(value, 1);
}

function ruleName(t: Translator, key: string): string {
  const title = `rule.${key}.title`;
  return hasKey(title) ? t(title as MessageKey) : key;
}

function sourceLines(source: SourceExplain, t: Translator, format: Format): string[] {
  const facts = source.facts;
  const lines: string[] = [];
  if (facts.type === 'failed') return [t('statusPage.explain.failedSource')];
  if (facts.type === 'slo') {
    const objective = format.percent(facts.objective / 100, 3);
    lines.push(t(facts.meaning === 'latency' ? 'statusPage.explain.slo.latency' : 'statusPage.explain.slo.errors', { objective }));
    if (facts.auto) lines.push(t('statusPage.explain.slo.detected'));
    if (!facts.enabled) lines.push(t('statusPage.explain.slo.disabled'));
    else if (facts.stale) lines.push(t('statusPage.explain.slo.stale'));
    lines.push(t('statusPage.explain.slo.sli', { m5: ratio(format, facts.sli.m5), m30: ratio(format, facts.sli.m30), objective }));
    if (facts.meaning === 'errors') {
      if (facts.fastBurn !== null) lines.push(t('statusPage.explain.slo.fast', { h1: times(format, facts.burn.h1), m5: times(format, facts.burn.m5), threshold: times(format, facts.fastBurn) }));
      if (facts.slowBurn !== null) lines.push(t('statusPage.explain.slo.slow', { h6: times(format, facts.burn.h6), m30: times(format, facts.burn.m30), threshold: times(format, facts.slowBurn) }));
      if (facts.fastBurn === null && facts.slowBurn === null) lines.push(t('statusPage.explain.slo.burnOff'));
      if (facts.downBelow > 0) lines.push(t('statusPage.explain.slo.down', { value: format.percent(facts.downBelow / 100, 1) }));
    }
    if (facts.alerts.length) lines.push(t('statusPage.explain.slo.alerts', { rules: facts.alerts.map((key) => ruleName(t, key)).join(', ') }));
    return lines;
  }
  if (facts.type === 'check') {
    if (!facts.enabled) return [t('statusPage.explain.check.disabled')];
    if (facts.lastRunAt === null) return [t('statusPage.explain.check.never')];
    lines.push(t('statusPage.explain.check.last', { ago: format.ago(facts.lastRunAt), result: t(facts.lastOk ? 'statusPage.explain.check.passed' : 'statusPage.explain.check.failed') }));
    if (facts.lastOk === false) {
      lines.push(t('statusPage.explain.check.streak', { failures: facts.failures, failAfter: facts.failAfter }));
      if (facts.failingSince !== null) lines.push(t('statusPage.explain.check.failingSince', { time: format.dateTime(facts.failingSince) }));
      if (facts.failures < facts.failAfter) lines.push(t('statusPage.explain.check.below'));
    }
    if (facts.stale) lines.push(t('statusPage.explain.check.stale'));
    return lines;
  }
  if (facts.type === 'resource') {
    lines.push(t(`statusPage.explain.resource.cause.${facts.cause}` as MessageKey, { slowMs: facts.slowMs ?? '', error: facts.error ? t(facts.error as MessageKey) : '' }));
    const status = `status.${facts.status}`;
    lines.push(t('statusPage.explain.resource.status', { status: hasKey(status) ? t(status as MessageKey) : facts.status }));
    if (facts.latencyMs !== null && facts.slowMs !== null) lines.push(t('statusPage.explain.resource.latency', { value: format.number(facts.latencyMs), slowMs: facts.slowMs }));
    if (facts.errorShare !== null && facts.errorPct !== null) {
      lines.push(t('statusPage.explain.resource.errors', { share: format.percent(facts.errorShare, 2), rpm: format.number(facts.requestsPerMinute ?? 0), limit: format.percent(facts.errorPct / 100, 2) }));
    }
    if (facts.firstSeen !== null) lines.push(t('statusPage.explain.resource.internalSince', { time: format.dateTime(facts.firstSeen) }));
    if (facts.unreadableSince !== null) lines.push(t('statusPage.explain.resource.unreadable', { time: format.dateTime(facts.unreadableSince) }));
    if (facts.collectedAt !== null) lines.push(t('statusPage.explain.resource.collected', { ago: format.ago(facts.collectedAt) }));
  }
  return lines;
}

function SourceRow({ source }: { source: SourceExplain }) {
  const t = useTranslator();
  const format = useFormat();
  const reading = t(`statusPage.explain.reading.${source.reading}` as MessageKey);
  return (
    <div className="status-explain-source">
      <div className="row wrap status-explain-source-head">
        <span className="xs faint">{t(`statusPage.source.${source.type}` as MessageKey)}</span>
        <b className="small grow trunc" title={source.name ?? source.id}>
          {source.name ?? source.id}
        </b>
        {source.primary ? <Chip>{t('statusPage.explain.primary')}</Chip> : null}
      </div>
      {source.found ? (
        <>
          <div className="row wrap xs status-explain-reading">
            <span className={cn('status-reading', `is-${source.reading}`)}>
              {source.readingSince !== null && source.reading !== 'ok' && source.reading !== 'unknown'
                ? t('statusPage.explain.nowSince', { reading, time: format.dateTime(source.readingSince) })
                : t('statusPage.explain.now', { reading })}
            </span>
            {isSignal(source.reading) ? (
              <span className="faint">{source.shownAs === 'operational' ? t('statusPage.explain.notShown') : t('statusPage.explain.shownAs', { level: levelLabel(t, source.shownAs) })}</span>
            ) : null}
          </div>
          <ul className="xs muted status-explain-lines">
            {sourceLines(source, t, format).map((line, index) => (
              <li key={index}>{line}</li>
            ))}
          </ul>
        </>
      ) : (
        <div className="xs warn-text">{t('statusPage.explain.missing')}</div>
      )}
    </div>
  );
}

function whyLines(item: ComponentExplain, t: Translator, format: Format): string[] {
  const { state } = item;
  if (state.cause === 'incident') {
    return item.incidents.map((incident) =>
      incident.title ? t('statusPage.explain.cause.incident', { number: incident.number, title: incident.title }) : t('statusPage.explain.cause.incidentUntitled', { number: incident.number }),
    );
  }
  if (state.cause === 'maintenance') return [t('statusPage.explain.cause.maintenance', { name: item.maintenance?.name ?? '', to: format.dateTime(item.maintenance?.to ?? null) })];
  if (state.cause === 'manual') return [t('statusPage.explain.cause.manual')];
  if (state.cause === 'signal' && state.reason && isSignal(state.reason as SignalKind)) return [t('statusPage.explain.cause.signal', { kind: kindLabel(t, state.reason as SignalKind), grace: item.graceMin })];
  return [t('statusPage.explain.cause.clear', { grace: item.graceMin })];
}

function nextLine(item: ComponentExplain, t: Translator, format: Format): string | null {
  if (!item.automatic) return null;
  const { pending, clearing } = item.settled;
  if (pending) return t('statusPage.explain.pending', { kind: kindLabel(t, pending.kind), ago: format.ago(pending.since), level: levelLabel(t, pending.level), at: format.dateTime(pending.showAt) });
  if (clearing) return t('statusPage.explain.clearing', { since: format.dateTime(clearing.since), at: format.dateTime(clearing.clearAt) });
  return null;
}

function Availability({ item }: { item: ComponentExplain }) {
  const t = useTranslator();
  const format = useFormat();
  const availability = item.availability;
  if (availability.hint !== 'measured' || !availability.source) return <Notice tone="warn">{t(`statusPage.explain.availability.${availability.hint}` as MessageKey)}</Notice>;
  const source = availability.sourceName ?? availability.source.id;
  return (
    <div className="small">
      {availability.uptime === null
        ? t('statusPage.explain.availability.noData', { source })
        : t('statusPage.explain.availability.measured', { value: format.percent(availability.uptime, 3), days: availability.measuredDays, total: availability.days, source })}
      <div className="xs faint">{t(availability.requests ? 'statusPage.explain.availability.requests' : availability.hourly ? 'statusPage.explain.availability.hourly' : 'statusPage.explain.availability.events')}</div>
    </div>
  );
}

function ExplainCard({ item }: { item: ComponentExplain }) {
  const t = useTranslator();
  const format = useFormat();
  const next = nextLine(item, t, format);
  return (
    <div className="step-card status-explain-card">
      <div className="row wrap status-explain-head">
        <b className="grow trunc">{item.name || t('statusPage.unnamed')}</b>
        <LiveLevel level={item.state.level} />
      </div>
      {item.state.reason ? <div className="small">{t(`statusPage.reason.${item.state.reason}` as MessageKey)}</div> : null}
      <dl className="status-explain-facts small">
        <dt>{t('statusPage.explain.why')}</dt>
        <dd>
          {whyLines(item, t, format).map((line, index) => (
            <div key={index}>{line}</div>
          ))}
        </dd>
        {item.state.since !== null ? (
          <>
            <dt>{t('statusPage.explain.since')}</dt>
            <dd>{t('statusPage.explain.at', { time: format.dateTime(item.state.since), ago: format.ago(item.state.since) })}</dd>
          </>
        ) : null}
        {next ? (
          <>
            <dt>{t('statusPage.explain.next')}</dt>
            <dd>{next}</dd>
          </>
        ) : null}
      </dl>
      <div className="status-explain-section">
        <div className="xs faint status-explain-label">{t('statusPage.explain.sources')}</div>
        {item.sources.map((source) => (
          <SourceRow key={`${source.type}:${source.id}`} source={source} />
        ))}
      </div>
      <div className="status-explain-section">
        <div className="xs faint status-explain-label">{t('statusPage.explain.availability')}</div>
        <Availability item={item} />
      </div>
    </div>
  );
}

export function StatusExplainPanel({ live, empty }: { live: StatusExplainState; empty: boolean }) {
  const t = useTranslator();
  const format = useFormat();
  const [showPage, setShowPage] = useState(false);
  const { result, error, loading } = live;
  return (
    <Panel
      title={t('statusPage.explain.title')}
      icon="activity"
      actions={
        <button type="button" className="btn btn-sm" disabled={loading} onClick={live.refresh}>
          <Icon name="refresh" size={14} className={loading ? 'spin' : undefined} />
          {t('statusPage.explain.refresh')}
        </button>
      }
    >
      <div className="stack">
        <div className="small muted">{t('statusPage.explain.lede')}</div>
        {empty ? <div className="empty small">{t('statusPage.explain.empty')}</div> : null}
        {error ? <Notice tone="crit">{hasKey(error) ? t(error as MessageKey) : t(FAILED)}</Notice> : null}
        {!empty && result ? (
          <>
            <div className="xs faint">{loading ? t('statusPage.explain.loading') : t('statusPage.explain.evaluated', { ago: format.ago(result.at) })}</div>
            {result.explain.map((item) => (
              <ExplainCard key={item.id} item={item} />
            ))}
            <div className="field">
              <div className="row wrap spread">
                <label>{t('statusPage.explain.preview')}</label>
                <button type="button" className="btn btn-sm btn-ghost" aria-expanded={showPage} onClick={() => setShowPage((value) => !value)}>
                  <Icon name={showPage ? 'eyeOff' : 'eye'} size={14} />
                  {showPage ? t('statusPage.explain.hidePreview') : t('statusPage.explain.showPreview')}
                </button>
              </div>
              <span className="hint">{t('statusPage.explain.previewHint')}</span>
              {showPage ? (
                <div className="sp-preview" aria-label={t('statusPage.explain.preview')}>
                  <StatusView status={result.status} brandName="wizmoni" feedHref="" jsonHref="" preview />
                </div>
              ) : null}
            </div>
          </>
        ) : null}
        {!empty && !result && !error ? <div className="small faint">{t('statusPage.explain.loading')}</div> : null}
      </div>
    </Panel>
  );
}
