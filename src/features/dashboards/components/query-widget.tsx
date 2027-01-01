'use client';

import { useCallback, useState } from 'react';
import useSWR from 'swr';
import { PRIMARY_ALIAS } from '@/core/dashboards/combine';
import type { BoardPeriod, QueryDefinition, WidgetOf } from '@/core/dashboards/model';
import { isDashboardWindow } from '@/core/dashboards/model';
import { REFRESH_SECONDS } from '@/core/dashboards/query';
import type { QueryRun } from '@/services/dashboards/query';
import type { MessageKey } from '@/shared/i18n/translate';
import { hasKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { withBasePath } from '@/shared/lib/base-path';
import { useNow } from '@/shared/lib/clock';
import { cn } from '@/shared/lib/cn';
import { FetchError, fetchJson } from '@/shared/lib/fetcher';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ChartSkeleton } from '@/shared/ui/skeleton';
import { QueryView } from './query-views';
import type { WidgetProject } from './widget-parts';
import { Quiet } from './widget-parts';
import { sharedWidgetUrl, useWidgetSource } from './widget-source';

type QueryShape = Pick<WidgetOf<'query'>, 'resourceId' | 'query' | 'params' | 'member' | 'refresh'> & Partial<Pick<WidgetOf<'query'>, 'alias' | 'sources' | 'combine' | 'computed'>>;

export function definitionOf(widget: QueryShape): QueryDefinition {
  return {
    resourceId: widget.resourceId,
    query: widget.query,
    params: widget.params,
    member: widget.member,
    refresh: widget.refresh,
    alias: widget.alias ?? PRIMARY_ALIAS,
    sources: (widget.sources ?? []).filter((source) => source.resourceId && source.query),
    combine: widget.combine ?? 'join',
    computed: (widget.computed ?? []).filter((item) => item.key && item.expr),
  };
}

function periodText(range: BoardPeriod): string {
  return JSON.stringify(isDashboardWindow(range) ? { from: range.from, to: range.to } : { range });
}

async function postQuery(projectId: string, definition: QueryDefinition, period: string, fresh: boolean): Promise<QueryRun> {
  const response = await fetch(withBasePath(`/api/projects/${projectId}/query`), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ definition, ...(JSON.parse(period) as object), fresh }),
    cache: 'no-store',
  });
  const body = (await response.json().catch(() => null)) as (QueryRun & { error?: unknown; source?: unknown }) | null;
  const reason = typeof body?.error === 'string' ? body.error : `HTTP ${response.status}`;
  if (!response.ok || !body) throw new FetchError(response.status, typeof body?.source === 'string' ? `${reason}@${body.source}` : reason);
  return body;
}

export function useQueryRun(projectId: string, definition: QueryDefinition | null, range: BoardPeriod) {
  const body = definition?.query ? JSON.stringify(definition) : null;
  const period = periodText(range);
  const { data, error, isValidating, mutate } = useSWR<QueryRun, FetchError, [string, string, string, string] | null>(
    body ? ['dashboard-query', projectId, body, period] : null,
    ([, id, text, span]) => postQuery(id, JSON.parse(text) as QueryDefinition, span, false),
    { refreshInterval: definition ? REFRESH_SECONDS[definition.refresh] * 1000 : 0, keepPreviousData: true, revalidateOnFocus: false, shouldRetryOnError: false },
  );
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    if (!body) return;
    setBusy(true);
    setFailed(null);
    try {
      await mutate(postQuery(projectId, JSON.parse(body) as QueryDefinition, period, true), { revalidate: false });
    } catch (problem) {
      setFailed(problem instanceof Error ? problem.message : String(problem));
    } finally {
      setBusy(false);
    }
  }, [body, mutate, projectId, period]);
  return { data, error: failed ?? error?.message ?? null, loading: isValidating || busy, refresh };
}

export function useQueryError() {
  const t = useTranslator();
  return useCallback(
    (message: string) => {
      const sourced = /^(.+)@([a-z][a-z0-9_]{0,15})$/.exec(message);
      const text = sourced ? sourced[1] : message;
      const translated = /^(explorer|dashboards)\.[A-Za-z.]+$/.test(text) && hasKey(text) ? t(text as MessageKey) : text;
      return sourced ? t('dashboards.combine.sourceError', { source: sourced[2], error: translated }) : translated;
    },
    [t],
  );
}

function QueryMeta({ run }: { run: QueryRun }) {
  const t = useTranslator();
  const format = useFormat();
  const errorText = useQueryError();
  const now = useNow();
  const meta = [
    t(run.table.rows.length === 1 ? 'dashboards.query.ranMetaOne' : 'dashboards.query.ranMeta', { rows: run.table.rows.length, when: now - run.ranAt < 60_000 ? t('dashboards.query.justNow') : t('dashboards.query.ago', { ago: format.ago(run.ranAt) }), ms: run.ms }),
    run.table.truncated ? t('dashboards.query.truncated') : null,
    run.failures.length ? t('dashboards.query.memberFailures', { count: run.failures.length }) : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <span className="trunc grow" title={run.failures.map((item) => `${item.member}: ${errorText(item.error)}`).join('\n') || meta}>
      {meta}
    </span>
  );
}

function QueryFrame({ widget, run, error, loading, onRefresh }: { widget: WidgetOf<'query'>; run: QueryRun | undefined; error: string | null; loading: boolean; onRefresh: () => void }) {
  const t = useTranslator();
  const errorText = useQueryError();
  const [wrap, setWrap] = useState<boolean | null>(null);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const wrapped = wrap ?? widget.wrap;
  if (!widget.query) return <Quiet>{t('dashboards.query.pickQuery')}</Quiet>;
  if (!run) return error ? <Quiet icon="alert" detail={errorText(error)}>{t('dashboards.query.failed')}</Quiet> : <ChartSkeleton fit />;
  return (
    <div className="query-widget">
      <div className="query-body">
        <QueryView widget={widget} table={run.table} wrap={wrapped} slot={slot} />
      </div>
      <div className="query-foot">
        {error ? (
          <span className="error-text trunc grow" title={errorText(error)}>
            {errorText(error)}
          </span>
        ) : (
          <QueryMeta run={run} />
        )}
        {widget.view === 'table' && widget.tools.pageSize ? <span ref={setSlot} className="query-slot" /> : null}
        {widget.view === 'table' && run.table.rows.length ? (
          <button type="button" className={cn('icon-btn', wrapped && 'is-on')} aria-pressed={wrapped} onClick={() => setWrap(!wrapped)} aria-label={t(wrapped ? 'dashboards.query.unwrap' : 'dashboards.query.wrap')} title={t(wrapped ? 'dashboards.query.unwrap' : 'dashboards.query.wrap')}>
            <Icon name="menu" size={13} />
          </button>
        ) : null}
        <button type="button" className={cn('icon-btn', loading && 'is-busy')} onClick={onRefresh} disabled={loading} aria-label={t('dashboards.query.refresh')} title={t('dashboards.query.refresh')}>
          <Icon name="refresh" size={13} className={loading ? 'spin' : undefined} />
        </button>
      </div>
    </div>
  );
}

function LiveQueryWidget({ widget, project, range }: { widget: WidgetOf<'query'>; project: WidgetProject; range: BoardPeriod }) {
  const { data, error, loading, refresh } = useQueryRun(project.id, definitionOf(widget), range);
  return <QueryFrame widget={widget} run={data} error={error} loading={loading} onRefresh={() => void refresh()} />;
}

function sharedError(error: FetchError | undefined): string | null {
  if (!error) return null;
  try {
    const body = JSON.parse(error.message) as { error?: unknown };
    if (typeof body.error === 'string') return body.error;
  } catch {
    return 'dashboards.share.error.widget';
  }
  return 'dashboards.share.error.widget';
}

function SharedQueryWidget({ widget, share, range }: { widget: WidgetOf<'query'>; share: string; range: BoardPeriod }) {
  const { data, error, isValidating, mutate } = useSWR<{ kind: 'query'; run: QueryRun }, FetchError>(widget.query ? sharedWidgetUrl(share, widget.id, range) : null, fetchJson, {
    refreshInterval: REFRESH_SECONDS[widget.refresh] * 1000,
    keepPreviousData: true,
    revalidateOnFocus: false,
    shouldRetryOnError: false,
  });
  return <QueryFrame widget={widget} run={data?.run} error={sharedError(error)} loading={isValidating} onRefresh={() => void mutate()} />;
}

export function QueryWidget({ widget, project, range }: { widget: WidgetOf<'query'>; project: WidgetProject; range: BoardPeriod }) {
  const source = useWidgetSource();
  return source.share ? <SharedQueryWidget widget={widget} share={source.share} range={range} /> : <LiveQueryWidget widget={widget} project={project} range={range} />;
}
