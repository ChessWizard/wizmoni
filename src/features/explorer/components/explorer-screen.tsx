'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BrowsedMessage, DecodedBody, ExplorerColumn, ExplorerResult, QueryGroup, QueryParam } from '@/core/explorer/catalog';
import { explorerFeature, explorerHref, linkParams, QUERY_GROUPS } from '@/core/explorer/catalog';
import { logsHref } from '@/core/logs/query';
import { EVENT_GROUPS } from '@/core/zitadel/events';
import { gapOf } from '@/features/resources/components/collect-error';
import type { ExplorerOffer, ExplorerRun, QueryOffer } from '@/services/explorer/run';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { showAddress } from '@/shared/lib/address-bar';
import { withBasePath } from '@/shared/lib/base-path';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { CopyButton } from '@/shared/ui/interactive';
import { ButtonLink, Chip, Empty, Notice, PageHead, Panel, Trail } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { rawText } from '@/core/explorer/detail';
import { useAllowed } from '@/features/access/components/access-provider';
import { useCell } from './cell';
import { RowDetail } from './row-detail';

/**
 * The Server Query Explorer of one resource: the questions it can be asked, grouped, with
 * their parameters; the answer as a table, a document or messages; and from a row, the next
 * question (a stream's consumers, a consumer's details, a message's body). The URL carries the
 * question, so a link from the assistant, a finding or a colleague opens the same answer.
 */
interface Initial {
  query: string | null;
  params: Record<string, string>;
  member: string | null;
}

type Outcome = ({ ok: true } & ExplorerRun) | { ok: false; error: string };

const WORD_OPTIONS = new Set(['all', 'any', 'slow', 'failed', 'ok', 'active', 'inactive', 'locked', 'initial', 'human', 'machine', ...EVENT_GROUPS]);

function errorText(t: ReturnType<typeof useTranslator>, error: string): string {
  if (gapOf(error) === 'agent') return t('remote.card.agent');
  return /^(?:explorer|logs)\.[A-Za-z.]+$|^(?:zitadel|weblog|proxy|web)\.error\.[A-Za-z.]+$/.test(error) ? t(error as MessageKey) : error;
}

function csvOf(columns: ExplorerColumn[], rows: Record<string, unknown>[]): string {
  const escape = (value: unknown) => {
    const text = value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return [columns.map((column) => escape(column.key)).join(','), ...rows.map((row) => columns.map((column) => escape(row[column.key])).join(','))].join('\n');
}

function ResultTable({
  result,
  queryId,
  links,
  onLink,
  slug,
  resourceId,
}: {
  result: Extract<ExplorerResult, { type: 'table' }>;
  queryId: string;
  links: QueryOffer['rowLinks'];
  onLink: (query: string, params: Record<string, string>) => void;
  slug: string;
  resourceId: string;
}) {
  const allowed = useAllowed();
  const t = useTranslator();
  const cell = useCell();
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useState<{ key: string; desc: boolean } | null>(null);
  const rows = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    const kept = needle ? result.rows.filter((row) => Object.values(row).some((value) => String(value ?? '').toLowerCase().includes(needle))) : result.rows;
    if (!sort) return kept;
    return [...kept].sort((a, b) => {
      const left = a[sort.key];
      const right = b[sort.key];
      const order = typeof left === 'number' && typeof right === 'number' ? left - right : String(left ?? '').localeCompare(String(right ?? ''), undefined, { numeric: true });
      return sort.desc ? -order : order;
    });
  }, [result.rows, filter, sort]);
  const logsFor = queryId === 'k8s.pods' || queryId === 'docker.containers';
  const [picked, setPicked] = useState<{ of: typeof result; index: number } | null>(null);
  const detail = picked && picked.of === result ? picked.index : null;
  const setDetail = (index: number | null) => setPicked(index === null ? null : { of: result, index });
  const nextQuestions = (row: Record<string, unknown>, compact: boolean) => (
    <>
      {(links ?? []).map((link) => (
        <button
          key={link.query}
          type="button"
          className={cn('btn btn-sm', compact && 'btn-ghost')}
          onClick={(event) => {
            event.stopPropagation();
            setDetail(null);
            onLink(link.query, linkParams(link, row));
          }}
        >
          <Icon name="chevron" size={12} />
          {t(`explorer.link.${link.query}` as MessageKey)}
        </button>
      ))}
      {logsFor && allowed('resources.logs') ? <ButtonLink small variant={compact ? 'ghost' : undefined} icon="logs" href={logsHref(slug, resourceId, { source: String(row.name ?? ''), window: 60 })}>{t('explorer.link.logs')}</ButtonLink> : null}
    </>
  );
  const open = (index: number) => {
    if (typeof window !== 'undefined' && window.getSelection()?.toString()) return;
    setDetail(index);
  };
  return (
    <div className="stack">
      <div className="row wrap" style={{ justifyContent: 'space-between' }}>
        <span className="faint xs">
          {t('explorer.rows', { count: rows.length })}
          {result.truncated ? ` · ${t('explorer.truncated')}` : ''}
          {rows.length ? ` · ${t('explorer.detail.hint')}` : ''}
        </span>
        <span className="row">
          <input className="input input-sm" style={{ width: 220 }} value={filter} onChange={(event) => setFilter(event.target.value)} placeholder={t('explorer.filter')} />
          <CopyButton text={csvOf(result.columns, rows)} label={t('explorer.copyCsv')} />
        </span>
      </div>
      {result.note ? <Notice>{t(result.note as MessageKey)}</Notice> : null}
      {rows.length ? (
        <div className="table-wrap explorer-table">
          <table className="table">
            <thead>
              <tr>
                {result.columns.map((column) => (
                  <th key={column.key} lang="en" className={cn(column.unit && column.unit !== 'text' && column.unit !== 'code' && column.unit !== 'time' && column.unit !== 'bool' && 'num')}>
                    <button type="button" className="th-sort" onClick={() => setSort((current) => (current?.key === column.key ? { key: column.key, desc: !current.desc } : { key: column.key, desc: column.unit !== 'text' && column.unit !== 'code' && column.unit !== undefined }))}>
                      {column.key}
                      {sort?.key === column.key ? <Icon name="chevron" size={11} style={{ transform: sort.desc ? 'rotate(90deg)' : 'rotate(-90deg)' }} /> : null}
                    </button>
                  </th>
                ))}
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr
                  key={index}
                  className={cn('clickable', detail === index && 'selected')}
                  tabIndex={0}
                  onClick={(event) => {
                    if ((event.target as HTMLElement).closest('button, a')) return;
                    open(index);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && event.target === event.currentTarget) open(index);
                  }}
                >
                  {result.columns.map((column) => {
                    const shown = cell(row[column.key], column.unit);
                    const numeric = column.unit && column.unit !== 'text' && column.unit !== 'code' && column.unit !== 'time' && column.unit !== 'bool';
                    const raw = rawText(row[column.key]);
                    const long = raw.length > 60 || raw.includes('\n');
                    return (
                      <td key={column.key} className={cn(numeric && 'num', shown.mono && 'mono xs', 'explorer-cell', long && 'long')} title={long ? (raw.length > 2000 ? `${raw.slice(0, 2000)}…` : raw) : undefined}>
                        {shown.text}
                        {long ? (
                          <span className="cell-copy">
                            <CopyButton text={raw} label="" />
                          </span>
                        ) : null}
                      </td>
                    );
                  })}
                  <td className="explorer-actions">
                    {nextQuestions(row, true)}
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => setDetail(index)} title={t('explorer.detail.open')}>
                      <Icon name="eye" size={12} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty title={t('explorer.noRows')} />
      )}
      <RowDetail
        columns={result.columns}
        rows={rows}
        index={detail}
        onIndex={setDetail}
        onClose={() => setDetail(null)}
        shownOf={(value, column) => cell(value, column.unit).text}
        actions={(row) => nextQuestions(row, false)}
      />
    </div>
  );
}

function BodyView({ body }: { body: DecodedBody }) {
  const t = useTranslator();
  const format = useFormat();
  return (
    <div className="stack">
      <div className="row wrap" style={{ justifyContent: 'space-between' }}>
        <span className="row">
          <Chip tone={body.encoding === 'binary' ? 'warn' : 'info'}>{t(`explorer.encoding.${body.encoding}` as MessageKey)}</Chip>
          <span className="faint xs">{format.bytes(body.size)}</span>
          {body.truncated ? <Chip tone="warn">{t('explorer.bodyTruncated')}</Chip> : null}
        </span>
        <CopyButton text={body.text} />
      </div>
      <pre className="code explorer-pre">{body.text || '∅'}</pre>
    </div>
  );
}

function MessagesView({ result, onOpen, onPage }: { result: Extract<ExplorerResult, { type: 'messages' }>; onOpen: (message: BrowsedMessage) => void; onPage: (seq: number) => void }) {
  const t = useTranslator();
  const format = useFormat();
  return (
    <div className="stack">
      <div className="row wrap" style={{ justifyContent: 'space-between' }}>
        <span className="faint xs">{t('explorer.seqRange', { stream: result.stream, first: result.firstSeq, last: result.lastSeq })}</span>
        <span className="row">
          {result.newerSeq !== null ? (
            <button type="button" className="btn btn-sm" onClick={() => onPage(result.newerSeq!)}>
              {t('explorer.newer')}
            </button>
          ) : null}
          {result.olderSeq !== null ? (
            <button type="button" className="btn btn-sm" onClick={() => onPage(result.olderSeq!)}>
              {t('explorer.older')}
            </button>
          ) : null}
        </span>
      </div>
      {result.messages.length ? (
        <div className="table-wrap explorer-table">
          <table className="table">
            <thead>
              <tr>
                <th className="num">seq</th>
                <th>{t('explorer.message.time')}</th>
                <th>{t('explorer.message.subject')}</th>
                <th className="num">{t('explorer.message.size')}</th>
                <th>{t('explorer.message.preview')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {result.messages.map((message) => (
                <tr key={message.seq} className="clickable" onClick={() => onOpen(message)}>
                  <td className="num">{message.seq}</td>
                  <td className="xs">{format.dateTime(message.time)}</td>
                  <td className="mono xs">{message.subject}</td>
                  <td className="num xs">{format.bytes(message.size)}</td>
                  <td className="mono xs explorer-cell">{message.encoding === 'binary' ? <Chip tone="warn">{t('explorer.encoding.binary')}</Chip> : message.preview}</td>
                  <td>
                    <Icon name="chevron" size={12} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty title={t('explorer.noMessages')} />
      )}
    </div>
  );
}

function MessageView({ result }: { result: Extract<ExplorerResult, { type: 'message' }> }) {
  const t = useTranslator();
  const format = useFormat();
  const headers = Object.entries(result.message.headers);
  return (
    <div className="stack">
      <dl className="kv">
        <dt>{t('explorer.message.stream')}</dt>
        <dd className="mono">{result.stream}</dd>
        <dt>seq</dt>
        <dd className="mono">{result.message.seq}</dd>
        <dt>{t('explorer.message.subject')}</dt>
        <dd className="mono">{result.message.subject}</dd>
        <dt>{t('explorer.message.time')}</dt>
        <dd>{format.dateTime(result.message.time)}</dd>
      </dl>
      {headers.length ? (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{t('explorer.message.header')}</th>
                <th>{t('explorer.message.value')}</th>
              </tr>
            </thead>
            <tbody>
              {headers.map(([key, value]) => (
                <tr key={key}>
                  <td className="mono xs">{key}</td>
                  <td className="mono xs explorer-cell">{value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <BodyView body={result.body} />
    </div>
  );
}

export function ExplorerScreen({
  resource,
  slug,
  queries,
  members,
  instances,
  initial,
}: {
  resource: { id: string; name: string; kind: string };
  slug: string;
  queries: QueryOffer[];
  members: ExplorerOffer['members'];
  instances: ExplorerOffer['instances'];
  initial: Initial;
}) {
  const allowed = useAllowed();
  const t = useTranslator();
  const first = queries.find((query) => query.id === initial.query) ?? queries[0] ?? null;
  const [queryId, setQueryId] = useState<string | null>(first?.id ?? null);
  const [values, setValues] = useState<Record<string, string>>(first && first.id === initial.query ? initial.params : {});
  const [member, setMember] = useState<string>(initial.member ?? '');
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [running, setRunning] = useState(false);
  const [ranQuery, setRanQuery] = useState<string | null>(null);
  const [listParams, setListParams] = useState<Record<string, string> | null>(null);
  const started = useRef(false);
  const query = queries.find((item) => item.id === queryId) ?? null;
  const locked = query ? !allowed(explorerFeature(query)) : false;

  const run = useCallback(
    async (id: string, params: Record<string, string>, on: string) => {
      setRunning(true);
      setRanQuery(id);
      try {
        showAddress(explorerHref(slug, resource.id, id, params, on || undefined));
        const response = await fetch(withBasePath(`/api/resources/${resource.id}/explorer`), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ query: id, params, member: on || null }),
        });
        const payload = (await response.json().catch(() => ({ error: `${response.status}` }))) as ExplorerRun & { error?: string };
        setOutcome(payload.error ? { ok: false, error: payload.error } : { ok: true, ...payload });
      } catch (error) {
        setOutcome({ ok: false, error: error instanceof Error ? error.message : String(error) });
      } finally {
        setRunning(false);
      }
    },
    [resource.id, slug],
  );

  useEffect(() => {
    if (started.current || !initial.query || !first || first.id !== initial.query) return;
    if (!allowed(explorerFeature(first))) return;
    const timer = setTimeout(() => {
      started.current = true;
      void run(first.id, initial.params, initial.member ?? '');
    }, 0);
    return () => clearTimeout(timer);
  }, [first, initial, allowed, run]);

  const choose = (id: string, params: Record<string, string> = {}, autorun = false) => {
    setQueryId(id);
    setValues(params);
    setOutcome(null);
    const next = queries.find((item) => item.id === id);
    if (autorun && next && allowed(explorerFeature(next))) void run(id, params, member);
  };

  if (!queries.length) {
    return (
      <div className="page">
        <PageHead eyebrow={<Trail steps={[{ label: t('nav.resources'), href: `/p/${slug}/resources` }]} />} title={resource.name} />
        <div className="panel">
          <Empty title={t('explorer.empty.title')} body={t('explorer.empty.body')} />
        </div>
      </div>
    );
  }

  const grouped = QUERY_GROUPS.map((group) => ({ group, items: queries.filter((item) => item.group === group) })).filter((entry) => entry.items.length);
  const memberScoped = query?.scope === 'member' && members.length > 0;
  const choicesOf = (param: QueryParam): readonly string[] => {
    if (param.type === 'select') return param.options ?? [];
    const known = param.from === 'instances' ? (instances[memberScoped ? member : resource.id] ?? []) : [];
    const given = values[param.name];
    return known.length && given && !known.includes(given) ? [given, ...known] : known;
  };
  const filled = () => ({ ...Object.fromEntries((query?.params ?? []).flatMap((param) => (param.from && choicesOf(param).length ? [[param.name, choicesOf(param)[0]]] : []))), ...values });

  return (
    <div className="page">
      <PageHead eyebrow={<Trail steps={[{ label: t('nav.resources'), href: `/p/${slug}/resources` }]} />} title={resource.name} lede={t('explorer.lede')} />
      <div className="explorer">
        <div className="field explorer-pick">
          <label htmlFor="explorer-query">{t('explorer.pick')}</label>
          <SelectBox id="explorer-query" className="select" value={queryId ?? ''} onChange={(event) => choose(event.target.value)}>
            {grouped.map(({ group, items }) => (
              <optgroup key={group} label={t(`explorer.group.${group as QueryGroup}` as MessageKey)}>
                {items.map((item) => (
                  <option key={item.id} value={item.id}>
                    {t(`explorer.q.${item.id}.title` as MessageKey)}
                  </option>
                ))}
              </optgroup>
            ))}
          </SelectBox>
        </div>
        <aside className="panel explorer-nav">
          {grouped.map(({ group, items }) => (
            <div key={group} className="explorer-group">
              <span className="eyebrow">{t(`explorer.group.${group as QueryGroup}` as MessageKey)}</span>
              {items.map((item) => (
                <button key={item.id} type="button" className={cn('explorer-item', item.id === queryId && 'active')} onClick={() => choose(item.id)}>
                  <span>{t(`explorer.q.${item.id}.title` as MessageKey)}</span>
                  {explorerFeature(item) === 'resources.explorer' ? null : <Icon name={allowed(explorerFeature(item)) ? 'eye' : 'lock'} size={12} className="faint" />}
                </button>
              ))}
            </div>
          ))}
        </aside>
        <section className="stack-lg explorer-main">
          {query ? (
            <Panel title={t(`explorer.q.${query.id}.title` as MessageKey)} icon="terminal">
              <form
                className="stack"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!locked) void run(query.id, filled(), memberScoped ? member : '');
                }}
              >
                <p className="muted small">{t(`explorer.q.${query.id}.about` as MessageKey)}</p>
                {query.audit ? <Notice tone="warn">{t('explorer.audited')}</Notice> : null}
                {locked ? <Notice tone="warn">{t('explorer.locked')}</Notice> : null}
                {query.params.length || memberScoped ? (
                  <div className="form-grid">
                    {memberScoped ? (
                      <div className="field">
                        <label htmlFor="explorer-member">{t('explorer.member')}</label>
                        <SelectBox id="explorer-member" className="select" value={member} onChange={(event) => setMember(event.target.value)}>
                          <option value="">{t('explorer.allMembers')}</option>
                          {members.map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.name}
                            </option>
                          ))}
                        </SelectBox>
                      </div>
                    ) : null}
                    {query.params.map((param) => (
                      <div key={param.name} className={cn('field', param.type === 'sql' && 'full')}>
                        <label htmlFor={`explorer-${param.name}`}>
                          {t(`explorer.param.${param.name}` as MessageKey)}
                          {param.required ? ' *' : ''}
                        </label>
                        {choicesOf(param).length ? (
                          <SelectBox id={`explorer-${param.name}`} className="select" value={values[param.name] ?? param.default ?? choicesOf(param)[0]} onChange={(event) => setValues({ ...values, [param.name]: event.target.value })}>
                            {choicesOf(param).map((option) => (
                              <option key={option} value={option}>
                                {!param.from && WORD_OPTIONS.has(option) ? t(`explorer.option.${option}` as MessageKey) : option}
                              </option>
                            ))}
                          </SelectBox>
                        ) : param.type === 'sql' ? (
                          <textarea
                            id={`explorer-${param.name}`}
                            className="textarea"
                            rows={6}
                            spellCheck={false}
                            value={values[param.name] ?? param.default ?? ''}
                            onChange={(event) => setValues({ ...values, [param.name]: event.target.value })}
                            onKeyDown={(event) => {
                              if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && !locked) {
                                event.preventDefault();
                                void run(query.id, { ...values, [param.name]: event.currentTarget.value }, memberScoped ? member : '');
                              }
                            }}
                          />
                        ) : (
                          <input
                            id={`explorer-${param.name}`}
                            className={cn('input', param.type !== 'number' && 'mono')}
                            type={param.type === 'number' ? 'number' : 'text'}
                            min={param.min}
                            max={param.max}
                            value={values[param.name] ?? ''}
                            placeholder={param.default ?? ''}
                            required={param.required}
                            onChange={(event) => setValues({ ...values, [param.name]: event.target.value })}
                          />
                        )}
                      </div>
                    ))}
                  </div>
                ) : null}
                <div className="row">
                  <button type="submit" className="btn btn-primary" disabled={running || locked}>
                    <Icon name={running ? 'refresh' : 'play'} size={14} className={running ? 'spin' : undefined} />
                    {running ? t('explorer.running') : t('explorer.run')}
                  </button>
                  {query.params.some((param) => param.type === 'sql') ? <span className="faint xs">{t('explorer.sqlHint')}</span> : null}
                </div>
              </form>
            </Panel>
          ) : null}
          {outcome && ranQuery ? (
            <Panel
              title={t(`explorer.q.${ranQuery}.title` as MessageKey)}
              icon={outcome.ok ? 'check' : 'alert'}
              actions={outcome.ok ? <span className="faint xs">{t('explorer.ranIn', { ms: outcome.ms, members: outcome.ranOn.join(', ') })}</span> : null}
            >
              {!outcome.ok ? (
                <div className="stack">
                  {/Code: 241\b|MEMORY_LIMIT_EXCEEDED|memory limit/i.test(outcome.error) ? <Notice tone="warn">{t('explorer.hint.chMemory')}</Notice> : null}
                  <Notice tone="crit">{errorText(t, outcome.error)}</Notice>
                </div>
              ) : (
                <div className="stack">
                  {outcome.failures.map((failure) => (
                    <Notice key={failure.member} tone="warn">
                      {t('explorer.failed', { member: failure.member, error: errorText(t, failure.error) })}
                    </Notice>
                  ))}
                  {outcome.result.type === 'table' ? (
                    <ResultTable
                      result={outcome.result}
                      queryId={ranQuery}
                      links={queries.find((item) => item.id === ranQuery)?.rowLinks?.filter((link) => queries.some((item) => item.id === link.query))}
                      onLink={(next, params) => choose(next, params, true)}
                      slug={slug}
                      resourceId={resource.id}
                    />
                  ) : outcome.result.type === 'json' ? (
                    <div className="stack">
                      {outcome.result.note ? <Notice>{t(outcome.result.note as MessageKey)}</Notice> : null}
                      <div className="row" style={{ justifyContent: 'flex-end' }}>
                        <CopyButton text={JSON.stringify(outcome.result.value, null, 2)} label={t('explorer.copyJson')} />
                      </div>
                      <pre className="code explorer-pre">{JSON.stringify(outcome.result.value, null, 2)}</pre>
                    </div>
                  ) : outcome.result.type === 'text' ? (
                    <div className="stack">
                      {outcome.result.note ? <Notice>{t(outcome.result.note as MessageKey)}</Notice> : null}
                      <div className="row wrap" style={{ justifyContent: 'space-between' }}>
                        <span className="mono xs faint">{outcome.result.name}</span>
                        <CopyButton text={outcome.result.text} />
                      </div>
                      <pre className="code explorer-pre">{outcome.result.text || '∅'}</pre>
                    </div>
                  ) : outcome.result.type === 'messages' ? (
                    <MessagesView
                      result={outcome.result}
                      onOpen={(message) => {
                        setListParams(values);
                        choose('nats.message', { stream: (outcome.result as Extract<ExplorerResult, { type: 'messages' }>).stream, seq: String(message.seq) }, true);
                      }}
                      onPage={(seq) => {
                        const next = { ...values, seq: String(seq) };
                        setValues(next);
                        void run('nats.messages', next, '');
                      }}
                    />
                  ) : (
                    <div className="stack">
                      {listParams ? (
                        <div className="row">
                          <button type="button" className="btn btn-sm" onClick={() => choose('nats.messages', listParams, true)}>
                            <Icon name="chevron" size={12} style={{ transform: 'rotate(180deg)' }} />
                            {t('explorer.backToMessages')}
                          </button>
                        </div>
                      ) : null}
                      <MessageView result={outcome.result} />
                    </div>
                  )}
                </div>
              )}
            </Panel>
          ) : null}
        </section>
      </div>
    </div>
  );
}
