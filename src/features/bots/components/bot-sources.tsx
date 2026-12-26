'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { McpAuthKind, SourceKind, SourceStatus, SourceUseKind } from '@/core/bots/sources';
import { MCP_AUTH_KINDS, MAX_SOURCES, REFRESH_HOURS_MAX, SITE_DEPTH_MAX, SITE_PAGES_MAX, SOURCE_KINDS, SOURCE_NAME_MAX, SOURCE_USE_KINDS } from '@/core/bots/sources';
import { useAllowed } from '@/features/access/components/access-provider';
import type { SourceUseView } from '@/services/bots/source-log';
import type { SourceHit, SourceView } from '@/services/bots/sources';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { translateDynamic } from '@/shared/i18n/translate';
import { useFormat } from '@/shared/lib/format';
import { AutoRefresh } from '@/shared/ui/auto-refresh';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, DialogButtons, LoadMore, Modal, Segmented } from '@/shared/ui/interactive';
import { PasswordInput } from '@/shared/ui/password-input';
import type { Tone } from '@/shared/ui/primitives';
import { Chip, Empty, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import type { FormResult } from '@/features/settings/actions';
import { FormResultLine } from '@/features/settings/components/form-result';
import { deleteSourceAction, listSourceUsesAction, probeMcpAction, saveSourceAction, searchSourcesAction, setSourceEnabledAction, syncSourceAction } from '../source-actions';
import { SourceUseRow } from './bot-overview';

const STATUS_TONE: Record<SourceStatus, Tone> = { pending: 'muted', syncing: 'info', ready: 'ok', partial: 'warn', failed: 'crit' };
const KIND_ICON = { pages: 'book', site: 'globe', mcp: 'zap' } as const;
const VIA_TONE = { both: 'ok', semantic: 'accent', lexical: 'info' } as const;

interface Editing {
  id: string | null;
  kind: SourceKind;
  name: string;
  url: string;
  urls: string;
  include: string;
  exclude: string;
  maxPages: number;
  maxDepth: number;
  liveRead: boolean;
  refreshHours: number;
  enabled: boolean;
  auth: McpAuthKind;
  token: string;
  headerName: string;
  headerValue: string;
  allowed: string[];
  tools: { name: string; description: string }[];
  secretHint: string | null;
}

function editingOf(source: SourceView | null): Editing {
  if (!source) return { id: null, kind: 'site', name: '', url: '', urls: '', include: '', exclude: '', maxPages: 100, maxDepth: 3, liveRead: true, refreshHours: 24, enabled: true, auth: 'none', token: '', headerName: '', headerValue: '', allowed: [], tools: [], secretHint: null };
  return {
    id: source.id,
    kind: source.kind,
    name: source.name,
    url: source.url,
    urls: source.config.urls.join('\n'),
    include: source.config.include.join('\n'),
    exclude: source.config.exclude.join('\n'),
    maxPages: source.config.maxPages,
    maxDepth: source.config.maxDepth,
    liveRead: source.config.liveRead,
    refreshHours: source.config.refreshHours,
    enabled: source.enabled,
    auth: source.config.auth,
    token: '',
    headerName: source.config.headerName,
    headerValue: '',
    allowed: source.config.allowed,
    tools: source.config.tools,
    secretHint: source.secretHint,
  };
}

function formOf(editing: Editing) {
  return {
    kind: editing.kind,
    name: editing.name,
    url: editing.url,
    urls: editing.urls,
    include: editing.include,
    exclude: editing.exclude,
    maxPages: editing.maxPages,
    maxDepth: editing.maxDepth,
    liveRead: editing.liveRead,
    refreshHours: editing.refreshHours,
    enabled: editing.enabled,
    auth: editing.auth,
    token: editing.token,
    headerName: editing.headerName,
    headerValue: editing.headerValue,
    allowed: editing.allowed,
  };
}

function numberValue(value: string, fallback: number): number {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function SourceDialog({ botId, editing, setEditing, onSaved, onClose }: { botId: string; editing: Editing; setEditing: (next: Editing) => void; onSaved: () => void; onClose: () => void }) {
  const t = useTranslator();
  const [result, setResult] = useState<FormResult | null>(null);
  const [probe, setProbe] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  const set = (patch: Partial<Editing>) => setEditing({ ...editing, ...patch });
  const keepHint = editing.id && editing.secretHint ? t('bots.sources.keepSecret', { hint: editing.secretHint }) : null;

  const connect = () =>
    start(async () => {
      setProbe(null);
      const found = await probeMcpAction(botId, editing.id, formOf(editing));
      if ('tools' in found) {
        const names = new Set(found.tools.map((tool) => tool.name));
        set({ tools: found.tools, allowed: editing.allowed.filter((name) => names.has(name)) });
        setProbe({ ok: 'bots.sources.connected', detail: t('bots.sources.toolCount', { count: found.tools.length }) });
      } else setProbe(found);
    });

  const save = () =>
    start(async () => {
      const saved = await saveSourceAction(botId, editing.id, formOf(editing));
      setResult(saved);
      if (saved && 'ok' in saved) onSaved();
    });

  const toggleTool = (name: string, on: boolean) => set({ allowed: on ? [...new Set([...editing.allowed, name])] : editing.allowed.filter((item) => item !== name) });

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={editing.id ? t('bots.sources.edit') : t('bots.sources.add')}
      footer={<DialogButtons form="bot-source" onCancel={onClose} pending={pending} disabled={!editing.name.trim() || (editing.kind === 'pages' ? !editing.urls.trim() : !editing.url.trim())} label={t('common.save')} />}
    >
      <form
        id="bot-source"
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <div className="field">
          <span className="label">{t('bots.sources.field.kind')}</span>
          {editing.id ? (
            <div>
              <Chip tone="accent">{t(`bots.sources.kind.${editing.kind}`)}</Chip>
            </div>
          ) : (
            <Segmented<SourceKind> value={editing.kind} onChange={(kind) => set({ kind })} options={SOURCE_KINDS.map((value) => ({ value, label: t(`bots.sources.kind.${value}`) }))} />
          )}
          <span className="hint">{t(`bots.sources.kindHint.${editing.kind}`)}</span>
        </div>
        <div className="field">
          <label htmlFor="source-name">{t('bots.sources.field.name')}</label>
          <input id="source-name" className="input" value={editing.name} maxLength={SOURCE_NAME_MAX} onChange={(event) => set({ name: event.target.value })} placeholder={t('bots.sources.field.namePlaceholder')} />
        </div>
        {editing.kind === 'pages' ? (
          <div className="field">
            <label htmlFor="source-urls">{t('bots.sources.field.urls')}</label>
            <textarea id="source-urls" className="input mono" rows={8} value={editing.urls} onChange={(event) => set({ urls: event.target.value })} placeholder="https://docs.example.com/getting-started" />
            <span className="hint">{t('bots.sources.field.urlsHint')}</span>
          </div>
        ) : (
          <div className="field">
            <label htmlFor="source-url">{editing.kind === 'mcp' ? t('bots.sources.field.mcpUrl') : t('bots.sources.field.startUrl')}</label>
            <input id="source-url" className="input mono" value={editing.url} maxLength={2000} onChange={(event) => set({ url: event.target.value })} placeholder={editing.kind === 'mcp' ? 'https://mcp.example.com/mcp' : 'https://docs.example.com/'} />
            <span className="hint">{editing.kind === 'mcp' ? t('bots.sources.field.mcpUrlHint') : t('bots.sources.field.startUrlHint')}</span>
          </div>
        )}
        {editing.kind === 'site' ? (
          <>
            <div className="grid cols-2">
              <div className="field">
                <label htmlFor="source-include">{t('bots.sources.field.include')}</label>
                <textarea id="source-include" className="input mono" rows={3} value={editing.include} onChange={(event) => set({ include: event.target.value })} placeholder="/docs/" />
              </div>
              <div className="field">
                <label htmlFor="source-exclude">{t('bots.sources.field.exclude')}</label>
                <textarea id="source-exclude" className="input mono" rows={3} value={editing.exclude} onChange={(event) => set({ exclude: event.target.value })} placeholder="/blog/" />
              </div>
            </div>
            <span className="hint">{t('bots.sources.field.pathsHint')}</span>
            <div className="grid cols-2">
              <div className="field">
                <label htmlFor="source-pages">{t('bots.sources.field.maxPages')}</label>
                <input id="source-pages" className="input" type="number" min={1} max={SITE_PAGES_MAX} value={editing.maxPages} onChange={(event) => set({ maxPages: numberValue(event.target.value, editing.maxPages) })} />
              </div>
              <div className="field">
                <label htmlFor="source-depth">{t('bots.sources.field.maxDepth')}</label>
                <input id="source-depth" className="input" type="number" min={0} max={SITE_DEPTH_MAX} value={editing.maxDepth} onChange={(event) => set({ maxDepth: numberValue(event.target.value, editing.maxDepth) })} />
              </div>
            </div>
            <span className="hint">{t('bots.sources.field.crawlHint')}</span>
          </>
        ) : null}
        {editing.kind === 'mcp' ? (
          <>
            <div className="field">
              <span className="label">{t('bots.sources.field.auth')}</span>
              <Segmented<McpAuthKind> value={editing.auth} onChange={(auth) => set({ auth })} options={MCP_AUTH_KINDS.map((value) => ({ value, label: t(`bots.sources.auth.${value}`) }))} />
            </div>
            {editing.auth === 'bearer' ? (
              <div className="field">
                <label htmlFor="source-token">{t('bots.sources.field.token')}</label>
                <PasswordInput id="source-token" className="input mono" autoComplete="off" value={editing.token} maxLength={8000} onChange={(event) => set({ token: event.target.value })} placeholder={keepHint ?? ''} />
                {keepHint ? <span className="hint">{keepHint}</span> : null}
              </div>
            ) : null}
            {editing.auth === 'header' ? (
              <div className="grid cols-2">
                <div className="field">
                  <label htmlFor="source-header">{t('bots.sources.field.headerName')}</label>
                  <input id="source-header" className="input mono" value={editing.headerName} maxLength={100} onChange={(event) => set({ headerName: event.target.value })} placeholder="X-Api-Key" />
                </div>
                <div className="field">
                  <label htmlFor="source-header-value">{t('bots.sources.field.headerValue')}</label>
                  <PasswordInput id="source-header-value" className="input mono" autoComplete="off" value={editing.headerValue} maxLength={8000} onChange={(event) => set({ headerValue: event.target.value })} placeholder={keepHint ?? ''} />
                  {keepHint ? <span className="hint">{keepHint}</span> : null}
                </div>
              </div>
            ) : null}
            <div className="row wrap">
              <button type="button" className="btn btn-sm" disabled={pending || !editing.url.trim()} onClick={connect}>
                <Icon name="link" size={14} />
                {t('bots.sources.connect')}
              </button>
              <span className="hint">{t('bots.sources.connectHint')}</span>
            </div>
            <FormResultLine result={probe} />
            {editing.tools.length ? (
              <div className="field">
                <div className="row spread wrap">
                  <span className="label">{t('bots.sources.field.tools', { allowed: editing.allowed.length, total: editing.tools.length })}</span>
                  <div className="row">
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => set({ allowed: editing.tools.map((tool) => tool.name) })}>
                      {t('bots.sources.allowAll')}
                    </button>
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => set({ allowed: [] })}>
                      {t('bots.sources.allowNone')}
                    </button>
                  </div>
                </div>
                <div className="bot-src-tools">
                  {editing.tools.map((tool) => (
                    <label key={tool.name} className="check bot-src-tool">
                      <input type="checkbox" checked={editing.allowed.includes(tool.name)} onChange={(event) => toggleTool(tool.name, event.target.checked)} />
                      <span className="stack-xs" style={{ minWidth: 0 }}>
                        <span className="mono small">{tool.name}</span>
                        {tool.description ? <span className="xs muted bot-clamp">{tool.description}</span> : null}
                      </span>
                    </label>
                  ))}
                </div>
                <span className="hint">{t('bots.sources.toolsHint')}</span>
              </div>
            ) : null}
          </>
        ) : (
          <>
            <div className="field">
              <label htmlFor="source-refresh">{t('bots.sources.field.refresh')}</label>
              <input id="source-refresh" className="input" type="number" min={0} max={REFRESH_HOURS_MAX} value={editing.refreshHours} onChange={(event) => set({ refreshHours: numberValue(event.target.value, editing.refreshHours) })} style={{ maxWidth: 160 }} />
              <span className="hint">{t('bots.sources.field.refreshHint')}</span>
            </div>
            <label className="check">
              <input type="checkbox" checked={editing.liveRead} onChange={(event) => set({ liveRead: event.target.checked })} />
              {t('bots.sources.field.liveRead')}
            </label>
            <span className="hint">{t('bots.sources.field.liveReadHint')}</span>
          </>
        )}
        <label className="check">
          <input type="checkbox" checked={editing.enabled} onChange={(event) => set({ enabled: event.target.checked })} />
          {t('bots.sources.field.enabled')}
        </label>
        <p className="hint">{t('bots.sources.privateHint')}</p>
        <FormResultLine result={result} />
      </form>
    </Modal>
  );
}

function SourceCard({ botId, source, onEdit }: { botId: string; source: SourceView; onEdit: () => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  const busy = source.status === 'syncing' || (source.status === 'pending' && source.enabled);
  const facts: string[] = [];
  if (source.kind === 'mcp') facts.push(t('bots.sources.tools', { allowed: source.config.allowed.length, total: source.config.tools.length }));
  else {
    facts.push(t('bots.sources.counts', { documents: format.number(source.documents), chunks: format.number(source.chunks) }));
    if (source.kind === 'pages') facts.push(t('bots.sources.addresses', { count: source.config.urls.length }));
    facts.push(source.config.refreshHours > 0 ? t('bots.sources.refreshEvery', { hours: source.config.refreshHours }) : t('bots.sources.refreshManual'));
    facts.push(source.config.liveRead ? t('bots.sources.liveOn') : t('bots.sources.liveOff'));
  }
  facts.push(source.lastSyncedAt ? t('bots.sources.lastSync', { time: format.ago(source.lastSyncedAt) }) : t('bots.sources.neverSynced'));
  return (
    <div className="bot-card stack-xs">
      <div className="row spread wrap">
        <div className="row wrap" style={{ minWidth: 0 }}>
          <Icon name={KIND_ICON[source.kind]} size={15} />
          <strong className="trunc">{source.name}</strong>
          <Chip>{t(`bots.sources.kind.${source.kind}`)}</Chip>
          <Chip tone={STATUS_TONE[source.status]}>{t(`bots.sources.status.${source.status}`)}</Chip>
          {source.enabled ? null : <Chip>{t('bots.sources.off')}</Chip>}
        </div>
        {allowed('bots.sources.manage') ? (
          <div className="row wrap">
            <button type="button" className="btn btn-sm" disabled={pending || busy} onClick={() => start(async () => setResult(await syncSourceAction(botId, source.id)))}>
              <Icon name="refresh" size={14} className={busy ? 'spin' : undefined} />
              {source.kind === 'mcp' ? t('bots.sources.refreshTools') : t('bots.sources.syncNow')}
            </button>
            <button type="button" className="btn btn-sm" disabled={pending} onClick={() => start(async () => setResult(await setSourceEnabledAction(botId, source.id, !source.enabled)))}>
              {source.enabled ? t('bots.sources.disable') : t('bots.sources.enable')}
            </button>
            <button type="button" className="btn btn-sm" onClick={onEdit}>
              {t('common.edit')}
            </button>
            <ConfirmButton
              small
              variant="danger"
              icon="trash"
              label={t('common.delete')}
              title={t('bots.sources.deleteTitle', { name: source.name })}
              body={t('bots.sources.deleteBody')}
              confirmLabel={t('common.delete')}
              disabled={pending}
              onConfirm={async () => setResult(await deleteSourceAction(botId, source.id))}
            />
          </div>
        ) : null}
      </div>
      {source.kind === 'pages' ? null : (
        <a href={source.url} target="_blank" rel="noreferrer noopener" className="mono xs trunc">
          {source.url}
        </a>
      )}
      <span className="xs muted">{facts.join(' · ')}</span>
      {source.error ? <p className={`bot-src-error small ${source.status === 'failed' ? 'is-crit' : 'is-warn'}`}>{source.error}</p> : null}
      <FormResultLine result={result} />
    </div>
  );
}

function SearchTester({ botId }: { botId: string }) {
  const t = useTranslator();
  const format = useFormat();
  const [query, setQuery] = useState('');
  const [language, setLanguage] = useState('');
  const [hits, setHits] = useState<SourceHit[] | null>(null);
  const [error, setError] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  return (
    <Panel title={t('bots.sources.test.title')} icon="search">
      <div className="stack">
        <p className="small muted">{t('bots.sources.test.lede')}</p>
        <form
          className="row wrap"
          onSubmit={(event) => {
            event.preventDefault();
            start(async () => {
              const found = await searchSourcesAction(botId, { query, language: language.trim() || null });
              if ('hits' in found) {
                setHits(found.hits);
                setError(null);
              } else {
                setHits(null);
                setError(found);
              }
            });
          }}
        >
          <input className="input" style={{ flex: '1 1 260px', minWidth: 0 }} value={query} maxLength={500} onChange={(event) => setQuery(event.target.value)} placeholder={t('bots.sources.test.placeholder')} />
          <input className="input" style={{ flex: '0 0 90px' }} value={language} maxLength={3} onChange={(event) => setLanguage(event.target.value)} placeholder={t('bots.sources.test.language')} aria-label={t('bots.sources.test.language')} />
          <button type="submit" className="btn" disabled={pending || !query.trim()}>
            {pending ? <Icon name="refresh" size={14} className="spin" /> : <Icon name="search" size={14} />}
            {t('bots.sources.test.run')}
          </button>
        </form>
        <FormResultLine result={error} />
        {hits ? (
          hits.length ? (
            <ul className="bot-src-uses">
              {hits.map((hit) => (
                <li key={`${hit.url}-${hit.title}-${hit.score}`} className="bot-src-use">
                  <div className="row wrap" style={{ minWidth: 0 }}>
                    <Chip tone={VIA_TONE[hit.via]}>{t(`bots.sources.via.${hit.via}`)}</Chip>
                    <a href={hit.url} target="_blank" rel="noreferrer noopener" className="trunc small">
                      {hit.title || hit.url}
                    </a>
                    {hit.source ? <span className="xs muted">{hit.source}</span> : null}
                    <span className="mono xs muted">{t('bots.sources.test.score', { score: format.number(hit.score, 4) })}</span>
                  </div>
                  {hit.excerpt ? <p className="xs muted bot-src-excerpt">{hit.excerpt}</p> : null}
                </li>
              ))}
            </ul>
          ) : (
            <Empty title={t('bots.sources.test.none')} />
          )
        ) : null}
      </div>
    </Panel>
  );
}

function UseLog({ botId, sources, initial }: { botId: string; sources: SourceView[]; initial: { items: SourceUseView[]; next: string | null } }) {
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  const [kind, setKind] = useState<SourceUseKind | ''>('');
  const [sourceId, setSourceId] = useState('');
  const [items, setItems] = useState(initial.items);
  const [next, setNext] = useState(initial.next);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const load = (filter: { kind: SourceUseKind | ''; sourceId: string }, cursor: string | null) =>
    start(async () => {
      const found = await listSourceUsesAction(botId, { kind: filter.kind || null, sourceId: filter.sourceId || null, cursor });
      if ('error' in found) {
        setError(found.error);
        return;
      }
      setError(null);
      setItems((current) => (cursor ? [...current, ...found.items] : found.items));
      setNext(found.next);
    });

  return (
    <Panel title={t('bots.sources.log.title')} icon="logs">
      <div className="stack">
        <p className="small muted">{t('bots.sources.log.lede')}</p>
        <div className="row wrap">
          <div style={{ flex: '0 1 200px', minWidth: 0 }}>
            <SelectBox
              className="select"
              value={kind}
              aria-label={t('bots.sources.log.kind')}
              onChange={(event) => {
                const value = event.target.value as SourceUseKind | '';
                setKind(value);
                load({ kind: value, sourceId }, null);
              }}
            >
              <option value="">{t('bots.sources.log.allKinds')}</option>
              {SOURCE_USE_KINDS.map((value) => (
                <option key={value} value={value}>
                  {t(`bots.sources.use.${value}`)}
                </option>
              ))}
            </SelectBox>
          </div>
          <div style={{ flex: '0 1 240px', minWidth: 0 }}>
            <SelectBox
              className="select"
              value={sourceId}
              aria-label={t('bots.sources.log.source')}
              onChange={(event) => {
                setSourceId(event.target.value);
                load({ kind, sourceId: event.target.value }, null);
              }}
            >
              <option value="">{t('bots.sources.log.allSources')}</option>
              {sources.map((source) => (
                <option key={source.id} value={source.id}>
                  {source.name}
                </option>
              ))}
            </SelectBox>
          </div>
        </div>
        {items.length ? (
          <ul className="bot-src-uses">
            {items.map((item) => (
              <SourceUseRow key={item.id} use={item}>
                <span className="xs faint">
                  {[item.source, format.dateTime(item.createdAt)].filter(Boolean).join(' · ')}
                  {item.conversationId ? (
                    <>
                      {' · '}
                      <Link href={`/bots/${botId}/conversations/${item.conversationId}`}>{t('bots.sources.log.open')}</Link>
                    </>
                  ) : null}
                </span>
              </SourceUseRow>
            ))}
          </ul>
        ) : (
          <Empty title={t('bots.sources.log.empty')} body={t('bots.sources.log.emptyBody')} />
        )}
        <LoadMore shown={items.length} next={next} pending={pending} error={error ? translateDynamic(locale, error, undefined, error) : null} onMore={() => load({ kind, sourceId }, next)} />
      </div>
    </Panel>
  );
}

export function BotSources({ botId, sources, uses }: { botId: string; sources: SourceView[]; uses: { items: SourceUseView[]; next: string | null } }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const router = useRouter();
  const [editing, setEditing] = useState<Editing | null>(null);
  const working = sources.some((source) => source.enabled && (source.status === 'syncing' || source.status === 'pending'));
  return (
    <div className="stack">
      <AutoRefresh when={working} everyMs={4000} />
      <Panel
        title={t('bots.sources.title')}
        icon="globe"
        actions={
          allowed('bots.sources.manage') ? (
            <button type="button" className="btn btn-sm btn-primary" disabled={sources.length >= MAX_SOURCES} onClick={() => setEditing(editingOf(null))}>
              <Icon name="plus" size={14} />
              {t('bots.sources.add')}
            </button>
          ) : null
        }
      >
        <div className="stack">
          <p className="small muted">{t('bots.sources.lede')}</p>
          {sources.length ? (
            <div className="stack-xs">
              {sources.map((source) => (
                <SourceCard key={source.id} botId={botId} source={source} onEdit={() => setEditing(editingOf(source))} />
              ))}
            </div>
          ) : (
            <Empty title={t('bots.sources.empty')} body={t('bots.sources.emptyBody')} />
          )}
        </div>
      </Panel>
      {allowed('bots.sources.manage') ? <SearchTester botId={botId} /> : null}
      <UseLog botId={botId} sources={sources} initial={uses} />
      {editing ? (
        <SourceDialog
          key={editing.id ?? 'new'}
          botId={botId}
          editing={editing}
          setEditing={setEditing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            router.refresh();
          }}
        />
      ) : null}
    </div>
  );
}
