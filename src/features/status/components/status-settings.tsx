'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import type { StatusLayout, StatusTheme } from '@/core/status/design';
import { ACCENT_COLOR, STATUS_LAYOUTS, STATUS_THEMES } from '@/core/status/design';
import type { AutoIncidents, ComponentSource, StatusComponent } from '@/core/status/model';
import { AUTO_INCIDENTS, COMPONENT_SOURCES, HISTORY_DAYS, MAX_COMPONENTS, UPTIME_DAYS, nextComponentId, statusPageInputSchema } from '@/core/status/model';
import { defaultSignals } from '@/core/status/signals';
import { useAllowed } from '@/features/access/components/access-provider';
import type { DomainCheck } from '@/services/status/domains';
import { useNow } from '@/shared/lib/clock';
import { cn } from '@/shared/lib/cn';
import type { MessageKey } from '@/shared/i18n/translate';
import { hasKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { withBasePath } from '@/shared/lib/base-path';
import { Icon } from '@/shared/ui/icons';
import { CopyButton } from '@/shared/ui/interactive';
import { Chip, Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { checkStatusDomainAction, saveStatusPageAction } from '../actions';
import { previewStatus } from '../preview';
import { LiveLevel, StatusExplainPanel, useStatusExplain } from './status-explain';
import type { StatusSourcesView } from './status-signals';
import { ExtraSourcesEditor, SignalSettingsEditor, optionsFor } from './status-signals';
import { StatusView } from './status-view';

export type { StatusSourcesView } from './status-signals';

export interface StatusSettingsView {
  exists: boolean;
  enabled: boolean;
  slug: string;
  title: string;
  description: string | null;
  components: StatusComponent[];
  uptimeDays: number;
  historyDays: number;
  noindex: boolean;
  domain: string | null;
  theme: StatusTheme;
  layout: StatusLayout;
  accent: string | null;
  autoIncidents: AutoIncidents;
  url: string | null;
  consoleUrl: string | null;
  path: string;
}

function ThemeSample({ theme, layout }: { theme: StatusTheme; layout: StatusLayout }) {
  return (
    <div className="sp-root is-preview" data-sp-theme={theme} data-sp-layout={layout}>
      <div className="sp-mini">
        <span className="sp-mini-head" />
        <span className="sp-mini-banner" />
        {layout === 'compact' ? (
          <span className="sp-mini-rows">
            <span />
            <span />
            <span />
          </span>
        ) : (
          <span className="sp-mini-bars">
            {Array.from({ length: layout === 'cards' ? 10 : 18 }, (_, index) => (
              <span key={index} className={index === 7 ? 'w' : index === 13 ? 'c' : undefined} />
            ))}
          </span>
        )}
      </div>
    </div>
  );
}

export function DomainResult({ check }: { check: DomainCheck | { error: string } }) {
  const t = useTranslator();
  if ('error' in check) return <Notice tone="crit">{t(check.error as MessageKey)}</Notice>;
  if (check.https === 'ok') return <Notice tone="ok">{t('statusPage.domain.checkOk', { domain: check.domain, addresses: check.addresses.join(', ') })}</Notice>;
  if (check.detail === 'dns') return <Notice tone="crit">{t('statusPage.domain.checkDns', { domain: check.domain })}</Notice>;
  if (check.http === 'ok') return <Notice tone="warn">{t('statusPage.domain.checkHttpOnly', { domain: check.domain })}</Notice>;
  if (check.https === 'other') return <Notice tone="warn">{t('statusPage.domain.checkOther', { domain: check.domain, detail: check.detail ?? '' })}</Notice>;
  return <Notice tone="crit">{t('statusPage.domain.checkUnreachable', { domain: check.domain, detail: check.detail ?? '', addresses: check.addresses.join(', ') })}</Notice>;
}

function firstSource(sources: StatusSourcesView): { type: ComponentSource; id: string; name: string } | null {
  for (const type of COMPONENT_SOURCES) {
    const [first] = optionsFor(type, sources);
    if (first) return { type, id: first.id, name: first.name };
  }
  return null;
}

export function StatusPagePanel({ projectId, initial, sources }: { projectId: string; initial: StatusSettingsView; sources: StatusSourcesView }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const router = useRouter();
  const [enabled, setEnabled] = useState(initial.enabled);
  const [slug, setSlug] = useState(initial.slug);
  const [title, setTitle] = useState(initial.title);
  const [description, setDescription] = useState(initial.description ?? '');
  const [components, setComponents] = useState<StatusComponent[]>(initial.components);
  const [uptimeDays, setUptimeDays] = useState(initial.uptimeDays);
  const [historyDays, setHistoryDays] = useState(initial.historyDays);
  const [noindex, setNoindex] = useState(initial.noindex);
  const [domain, setDomain] = useState(initial.domain ?? '');
  const [theme, setTheme] = useState<StatusTheme>(initial.theme);
  const [layout, setLayout] = useState<StatusLayout>(initial.layout);
  const [accent, setAccent] = useState(initial.accent ?? '');
  const [autoIncidents, setAutoIncidents] = useState<AutoIncidents>(initial.autoIncidents);
  const [check, setCheck] = useState<DomainCheck | { error: string } | null>(null);
  const [checking, startCheck] = useTransition();
  const now = useNow();
  const minute = Math.floor(now / 60_000) * 60_000;
  const previewAccent = ACCENT_COLOR.test(accent) ? accent : null;
  const preview = useMemo(
    () =>
      previewStatus({
        title,
        description,
        components,
        uptimeDays,
        historyDays,
        theme,
        layout,
        accent: previewAccent,
        now: minute,
        text: {
          title: t('statusPage.preview.title'),
          component: t('statusPage.preview.component'),
          incident: t('statusPage.preview.incident'),
          update: t('statusPage.preview.update'),
          notice: t('statusPage.preview.notice'),
          noticeUpdate: t('statusPage.preview.noticeUpdate'),
        },
      }),
    [title, description, components, uptimeDays, historyDays, theme, layout, previewAccent, minute, t],
  );
  const live = useStatusExplain(projectId, { title, description: description || null, components, uptimeDays, historyDays, theme, layout, accent: previewAccent, autoIncidents });
  const liveLevels = new Map((live.result?.explain ?? []).map((item) => [item.id, item.state.level]));
  const [result, setResult] = useState<{ error: string } | { ok: true } | null>(null);
  const [pending, start] = useTransition();
  const readOnly = !allowed('reliability.statusPage.manage');
  const publicPath = `/status/${slug}`;
  const shownUrl = initial.url && slug === initial.slug ? initial.url : withBasePath(publicPath);

  const patch = (id: string, change: Partial<StatusComponent>) => setComponents((list) => list.map((item) => (item.id === id ? { ...item, ...change } : item)));
  const move = (index: number, delta: number) =>
    setComponents((list) => {
      const target = index + delta;
      if (target < 0 || target >= list.length) return list;
      const next = [...list];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return next;
    });

  const add = () => {
    const source = firstSource(sources);
    if (!source) return;
    setComponents((list) => [
      ...list,
      { id: nextComponentId(list), name: source.name, description: '', group: list[list.length - 1]?.group ?? '', source: { type: source.type, id: source.id }, extra: [], automatic: true, signals: defaultSignals() },
    ]);
  };

  const save = () =>
    start(async () => {
      setResult(null);
      const input = { enabled, slug, title, description: description || null, components, uptimeDays, historyDays, noindex, domain: domain.trim() || null, theme, layout, accent: accent || null, autoIncidents };
      const parsed = statusPageInputSchema.safeParse(input);
      if (!parsed.success) {
        const message = parsed.error.issues[0]?.message ?? '';
        setResult({ error: hasKey(message) ? message : 'form.error.invalid' });
        return;
      }
      const saved = await saveStatusPageAction(projectId, parsed.data);
      setResult(saved);
      if ('ok' in saved) router.refresh();
    });

  const noSources = !sources.checks.length && !sources.slos.length && !sources.resources.length;

  return (
    <div className="stack-lg">
      <Panel
        title={t('statusPage.title')}
        icon="globe"
        actions={
          initial.exists && initial.enabled ? (
            <a className="btn btn-sm" href={withBasePath(`/status/${initial.slug}`)} target="_blank" rel="noreferrer">
              <Icon name="external" size={14} />
              {t('statusPage.open')}
            </a>
          ) : null
        }
      >
        <div className="stack">
          <div className="small muted">{t('statusPage.lede')}</div>
          <Notice>{t('statusPage.publicHint')}</Notice>
          <label className="check">
            <input type="checkbox" checked={enabled} disabled={readOnly} onChange={(event) => setEnabled(event.target.checked)} />
            <b>{t('statusPage.enabled')}</b>
            {initial.exists ? <Chip tone={initial.enabled ? 'ok' : 'muted'}>{initial.enabled ? t('statusPage.live') : t('statusPage.off')}</Chip> : null}
          </label>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="status-title">{t('statusPage.field.title')}</label>
              <input id="status-title" className="input" value={title} maxLength={80} disabled={readOnly} onChange={(event) => setTitle(event.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="status-slug">{t('statusPage.field.slug')}</label>
              <div className="input-group">
                <span className="input-prefix small faint">/status/</span>
                <input id="status-slug" className="input" value={slug} maxLength={48} disabled={readOnly} onChange={(event) => setSlug(event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))} />
              </div>
              <span className="hint">{t('statusPage.field.slugHint')}</span>
            </div>
            <div className="field full">
              <label htmlFor="status-description">{t('statusPage.field.description')}</label>
              <textarea id="status-description" className="textarea" rows={2} maxLength={500} value={description} disabled={readOnly} onChange={(event) => setDescription(event.target.value)} />
            </div>
          </div>
          <div className="field">
            <label>{t('statusPage.field.address')}</label>
            <div className="row wrap">
              <code className="small">{shownUrl}</code>
              <CopyButton text={shownUrl} />
            </div>
            {!initial.url ? <span className="hint">{t('statusPage.urlHint')}</span> : null}
            <span className="hint">{t('statusPage.feedHint', { feed: withBasePath(`/api/status/${slug}/feed`), json: withBasePath(`/api/status/${slug}`) })}</span>
          </div>
        </div>
      </Panel>

      <Panel title={t('statusPage.domain.title')} icon="link">
        <div className="stack">
          <div className="small muted">{t('statusPage.domain.lede')}</div>
          <div className="field">
            <label htmlFor="status-domain">{t('statusPage.domain.field')}</label>
            <input id="status-domain" className="input mono" value={domain} maxLength={253} placeholder="status.example.com" disabled={readOnly} onChange={(event) => setDomain(event.target.value)} />
            <span className="hint">{t('statusPage.domain.hint')}</span>
          </div>
          {initial.domain ? (
            <>
              <ol className="small stack" style={{ paddingLeft: 18, margin: 0 }}>
                <li>{t('statusPage.domain.step1', { domain: initial.domain })}</li>
                <li>{t('statusPage.domain.step2', { domain: initial.domain, target: initial.consoleUrl ? new URL(initial.consoleUrl).host : t('statusPage.domain.consoleHost') })}</li>
                <li>{t('statusPage.domain.step3')}</li>
              </ol>
              <div className="row wrap">
                <code className="small">{`https://${initial.domain}/`}</code>
                <CopyButton text={`https://${initial.domain}/`} />
                {allowed('reliability.statusPage.manage') ? (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={checking || domain.trim() !== initial.domain}
                    onClick={() =>
                      startCheck(async () => {
                        setCheck(null);
                        setCheck(await checkStatusDomainAction(projectId));
                      })
                    }
                  >
                    {checking ? <Icon name="refresh" size={14} className="spin" /> : <Icon name="check" size={14} />}
                    {t('statusPage.domain.check')}
                  </button>
                ) : null}
              </div>
              {check ? <DomainResult check={check} /> : null}
            </>
          ) : (
            <span className="hint">{t('statusPage.domain.saveFirst')}</span>
          )}
        </div>
      </Panel>

      <Panel title={t('statusPage.design.title')} icon="palette">
        <div className="stack">
          <div className="small muted">{t('statusPage.design.lede')}</div>
          <div className="field">
            <label>{t('statusPage.design.theme')}</label>
            <div className="sp-choice-grid" role="radiogroup" aria-label={t('statusPage.design.theme')}>
              {STATUS_THEMES.map((item) => (
                <button key={item} type="button" role="radio" aria-checked={theme === item} className={cn('sp-choice', theme === item && 'is-on')} disabled={readOnly} onClick={() => setTheme(item)}>
                  <ThemeSample theme={item} layout={layout} />
                  <b className="small">{t(`statusPage.theme.${item}` as MessageKey)}</b>
                  <span className="xs faint">{t(`statusPage.theme.${item}Hint` as MessageKey)}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="field">
            <label>{t('statusPage.design.layout')}</label>
            <div className="sp-choice-grid" role="radiogroup" aria-label={t('statusPage.design.layout')}>
              {STATUS_LAYOUTS.map((item) => (
                <button key={item} type="button" role="radio" aria-checked={layout === item} className={cn('sp-choice', layout === item && 'is-on')} disabled={readOnly} onClick={() => setLayout(item)}>
                  <ThemeSample theme={theme} layout={item} />
                  <b className="small">{t(`statusPage.layout.${item}` as MessageKey)}</b>
                  <span className="xs faint">{t(`statusPage.layout.${item}Hint` as MessageKey)}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="field">
            <label htmlFor="status-accent">{t('statusPage.design.accent')}</label>
            <div className="row wrap">
              <input type="color" aria-label={t('statusPage.design.accent')} value={previewAccent ?? '#2563eb'} disabled={readOnly} onChange={(event) => setAccent(event.target.value)} />
              <input
                id="status-accent"
                className="input mono"
                style={{ maxWidth: 140 }}
                value={accent}
                maxLength={7}
                placeholder={t('statusPage.design.accentDefault')}
                disabled={readOnly}
                onChange={(event) => setAccent(event.target.value.trim().toLowerCase())}
              />
              {accent && !readOnly ? (
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAccent('')}>
                  {t('statusPage.design.accentReset')}
                </button>
              ) : null}
            </div>
            <span className="hint">{t('statusPage.design.accentHint')}</span>
          </div>
          <div className="field">
            <label>{t('statusPage.design.preview')}</label>
            <span className="hint">{t('statusPage.design.previewHint')}</span>
            <div className="sp-preview" aria-label={t('statusPage.design.preview')}>
              <StatusView status={preview} brandName="wizmoni" feedHref="" jsonHref="" preview />
            </div>
          </div>
        </div>
      </Panel>

      <Panel
        title={t('statusPage.components')}
        icon="layers"
        actions={
          !readOnly ? (
            <button type="button" className="btn btn-sm" disabled={noSources || components.length >= MAX_COMPONENTS} onClick={add}>
              <Icon name="plus" size={14} />
              {t('statusPage.addComponent')}
            </button>
          ) : null
        }
      >
        <div className="stack">
          <div className="small muted">{t('statusPage.componentsLede')}</div>
          {noSources ? <Notice tone="warn">{t('statusPage.noSources')}</Notice> : null}
          {!components.length ? <div className="empty small">{t('statusPage.noComponents')}</div> : null}
          {components.map((component, index) => {
            const options = optionsFor(component.source.type, sources);
            return (
              <div key={component.id} className="step-card status-component-editor">
                <div className="row">
                  <b className="grow trunc">{component.name || t('statusPage.unnamed')}</b>
                  {liveLevels.get(component.id) ? <LiveLevel level={liveLevels.get(component.id) ?? 'operational'} /> : null}
                  {!readOnly ? (
                    <>
                      <button type="button" className="icon-btn" disabled={index === 0} title={t('dashboards.moveEarlier')} aria-label={t('dashboards.moveEarlier')} onClick={() => move(index, -1)}>
                        <Icon name="chevron" size={14} style={{ transform: 'rotate(-90deg)' }} />
                      </button>
                      <button type="button" className="icon-btn" disabled={index === components.length - 1} title={t('dashboards.moveLater')} aria-label={t('dashboards.moveLater')} onClick={() => move(index, 1)}>
                        <Icon name="chevron" size={14} style={{ transform: 'rotate(90deg)' }} />
                      </button>
                      <button type="button" className="icon-btn" title={t('common.remove')} aria-label={t('common.remove')} onClick={() => setComponents((list) => list.filter((item) => item.id !== component.id))}>
                        <Icon name="trash" size={14} />
                      </button>
                    </>
                  ) : null}
                </div>
                <div className="form-grid">
                  <div className="field">
                    <label>{t('statusPage.field.componentName')}</label>
                    <input className="input" value={component.name} maxLength={80} disabled={readOnly} onChange={(event) => patch(component.id, { name: event.target.value })} />
                  </div>
                  <div className="field">
                    <label>{t('statusPage.field.group')}</label>
                    <input className="input" value={component.group} maxLength={60} disabled={readOnly} placeholder={t('statusPage.field.groupPlaceholder')} onChange={(event) => patch(component.id, { group: event.target.value })} />
                  </div>
                  <div className="field">
                    <label>{t('statusPage.field.source')}</label>
                    <SelectBox
                      className="select"
                      value={component.source.type}
                      disabled={readOnly}
                      onChange={(event) => {
                        const type = event.target.value as ComponentSource;
                        patch(component.id, { source: { type, id: optionsFor(type, sources)[0]?.id ?? '' } });
                      }}
                    >
                      {COMPONENT_SOURCES.map((type) => (
                        <option key={type} value={type} disabled={!optionsFor(type, sources).length}>
                          {t(`statusPage.source.${type}` as MessageKey)}
                        </option>
                      ))}
                    </SelectBox>
                  </div>
                  <div className="field">
                    <label>{t(`statusPage.source.${component.source.type}` as MessageKey)}</label>
                    <SelectBox className="select" value={component.source.id} disabled={readOnly} onChange={(event) => patch(component.id, { source: { ...component.source, id: event.target.value } })}>
                      {!options.some((option) => option.id === component.source.id) ? <option value={component.source.id}>{t('statusPage.sourceMissing')}</option> : null}
                      {options.map((option) => (
                        <option key={option.id} value={option.id}>
                          {option.name}
                        </option>
                      ))}
                    </SelectBox>
                  </div>
                  <ExtraSourcesEditor component={component} sources={sources} readOnly={readOnly} onChange={(extra) => patch(component.id, { extra })} />
                  <div className="field full">
                    <label>{t('statusPage.field.componentDescription')}</label>
                    <input className="input" value={component.description} maxLength={200} disabled={readOnly} onChange={(event) => patch(component.id, { description: event.target.value })} />
                  </div>
                </div>
                <label className="check">
                  <input type="checkbox" checked={component.automatic} disabled={readOnly} onChange={(event) => patch(component.id, { automatic: event.target.checked })} />
                  {t('statusPage.field.automatic')}
                </label>
                <span className="hint">{t(`statusPage.automaticHint.${component.source.type}` as MessageKey)}</span>
                {component.automatic ? <SignalSettingsEditor component={component} readOnly={readOnly} onChange={(signals) => patch(component.id, { signals })} /> : null}
              </div>
            );
          })}
        </div>
      </Panel>

      <StatusExplainPanel live={live} empty={!components.length} />

      <Panel title={t('statusPage.history')} icon="calendar">
        <div className="form-grid">
          <div className="field">
            <label htmlFor="status-uptime">{t('statusPage.field.uptimeDays')}</label>
            <SelectBox id="status-uptime" className="select" value={uptimeDays} disabled={readOnly} onChange={(event) => setUptimeDays(Number(event.target.value))}>
              {UPTIME_DAYS.map((days) => (
                <option key={days} value={days}>
                  {t('statusPage.days', { days })}
                </option>
              ))}
            </SelectBox>
          </div>
          <div className="field">
            <label htmlFor="status-history">{t('statusPage.field.historyDays')}</label>
            <SelectBox id="status-history" className="select" value={historyDays} disabled={readOnly} onChange={(event) => setHistoryDays(Number(event.target.value))}>
              {HISTORY_DAYS.map((days) => (
                <option key={days} value={days}>
                  {t('statusPage.days', { days })}
                </option>
              ))}
            </SelectBox>
          </div>
        </div>
        <label className="check" style={{ marginTop: 12 }}>
          <input type="checkbox" checked={noindex} disabled={readOnly} onChange={(event) => setNoindex(event.target.checked)} />
          {t('statusPage.field.noindex')}
        </label>
        <div className="field" style={{ marginTop: 12 }}>
          <label htmlFor="status-auto">{t('statusPage.auto.field')}</label>
          <SelectBox id="status-auto" className="select" value={autoIncidents} disabled={readOnly} onChange={(event) => setAutoIncidents(event.target.value as AutoIncidents)}>
            {AUTO_INCIDENTS.map((item) => (
              <option key={item} value={item}>
                {t(`statusPage.auto.${item}` as MessageKey)}
              </option>
            ))}
          </SelectBox>
          <span className="hint">{t('statusPage.auto.hint')}</span>
        </div>
      </Panel>

      {allowed('reliability.statusPage.manage') ? (
        <div className="row">
          <button type="button" className="btn btn-primary" disabled={pending} onClick={save}>
            {pending ? <Icon name="refresh" size={16} className="spin" /> : <Icon name="check" size={16} />}
            {t('common.save')}
          </button>
          {result && 'error' in result ? <span className="error-text">{hasKey(result.error) ? t(result.error as MessageKey) : result.error}</span> : null}
          {result && 'ok' in result ? <span className="ok-text">{t('statusPage.saved')}</span> : null}
        </div>
      ) : (
        <div className="muted small">{t('common.readOnly')}</div>
      )}
    </div>
  );
}
