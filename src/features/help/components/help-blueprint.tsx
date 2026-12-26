'use client';

import { useState, useTransition } from 'react';
import type { HelpLanguage } from '@/core/help/model';
import { HELP_LANGUAGES, KIND_ICON, helpSlug } from '@/core/help/model';
import type { HelpBlueprint } from '@/core/help/plan';
import type { HelpLanguageStyle, HelpPageStyle } from '@/core/help/routing';
import { HELP_LANGUAGE_STYLES, HELP_PAGE_STYLES } from '@/core/help/routing';
import { LANGUAGE_INFO } from '@/core/languages/model';
import { AttachField } from '@/features/claude-files/components/attach';
import { useAttachments } from '@/features/claude-files/use-attachments';
import { useTranslator } from '@/shared/i18n/provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { hasKey } from '@/shared/i18n/translate';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { InlineMarkdown } from '@/shared/ui/markdown';
import { Chip, Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { applyHelpBlueprintAction, blueprintHelpAction } from '../actions';

const MAX_PROMPT = 4000;
const MAX_REFERENCE = 60_000;

export interface BlueprintCenter {
  id: string;
  title: string;
  slug: string;
  purpose: string | null;
  description: string | null;
  language: HelpLanguage;
  languages: HelpLanguage[];
}

interface Kept {
  details: boolean;
  languages: boolean;
  routing: boolean;
  domains: Set<string>;
  pages: Set<string>;
}

export function HelpBlueprintPanel({ projectId, center, onApplied }: { projectId: string; center: BlueprintCenter | null; onApplied: (result: { id: string; pages: number; domains: number; skipped: string[] }) => void }) {
  const t = useTranslator();
  const format = useFormat();
  const [prompt, setPrompt] = useState('');
  const [reference, setReference] = useState('');
  const attachments = useAttachments('help', projectId);
  const [blueprint, setBlueprint] = useState<HelpBlueprint | null>(null);
  const [kept, setKept] = useState<Kept | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [planning, startPlan] = useTransition();
  const [applying, startApply] = useTransition();

  const propose = () =>
    startPlan(async () => {
      setError(null);
      const result = await blueprintHelpAction(projectId, center?.id ?? null, { prompt, reference, files: attachments.ids });
      if ('error' in result) {
        setError(result.error);
        setBlueprint(null);
        return;
      }
      setBlueprint(result.blueprint);
      setKept({ details: !center, languages: !center, routing: !center, domains: new Set(result.blueprint.domains.map((domain) => domain.host)), pages: new Set(result.blueprint.sections.flatMap((section) => section.pages.map((page) => page.slug))) });
    });

  const patch = (change: Partial<HelpBlueprint>) => setBlueprint((current) => (current ? { ...current, ...change } : current));
  const toggle = (key: 'domains' | 'pages', value: string) =>
    setKept((current) => {
      if (!current) return current;
      const next = new Set(current[key]);
      if (next.has(value)) next.delete(value);
      else next.add(value);
      return { ...current, [key]: next };
    });
  const setPath = (slug: string, path: string) => patch({ sections: blueprint?.sections.map((section) => ({ ...section, pages: section.pages.map((page) => (page.slug === slug ? { ...page, path } : page)) })) ?? [] });

  const apply = () =>
    startApply(async () => {
      if (!blueprint || !kept) return;
      setError(null);
      const sections = blueprint.sections
        .map((section) => ({ title: section.title, slug: section.slug, description: section.description, icon: section.icon, pages: section.pages.filter((page) => kept.pages.has(page.slug)).map((page) => ({ title: page.title, slug: page.slug, kind: page.kind, summary: page.summary, tags: page.tags, body: page.body, path: page.path || null })) }))
        .filter((section) => section.pages.length);
      const details = !center || kept.details;
      const languages = !center || kept.languages;
      const result = await applyHelpBlueprintAction(projectId, center?.id ?? null, {
        center:
          details || languages
            ? {
                title: details ? blueprint.title : (center?.title ?? blueprint.title),
                slug: center && !details ? center.slug : blueprint.slug,
                purpose: details ? (blueprint.purpose ?? '') : (center?.purpose ?? ''),
                description: details ? (blueprint.description ?? '') : (center?.description ?? ''),
                language: center ? center.language : blueprint.language,
                languages: languages ? blueprint.languages : (center?.languages ?? []),
              }
            : null,
        routing: !center || kept.routing ? blueprint.routing : null,
        domains: blueprint.domains.filter((domain) => kept.domains.has(domain.host)),
        sections,
      });
      if ('error' in result) setError(result.error);
      else {
        setBlueprint(null);
        setKept(null);
        onApplied({ id: result.id, pages: result.pages, domains: result.domains, skipped: result.skipped });
      }
    });

  const pageCount = kept?.pages.size ?? 0;

  return (
    <div className="stack">
      <Panel title={center ? t('help.blueprint.titleExisting') : t('help.blueprint.title')} icon="assistant">
        <div className="stack">
          <p className="small muted">{center ? t('help.blueprint.ledeExisting') : t('help.blueprint.lede')}</p>
          <Notice>{t('help.claude.privacy')}</Notice>
          <div className="field">
            <label htmlFor="help-blueprint-prompt">{t('help.blueprint.prompt')}</label>
            <textarea id="help-blueprint-prompt" className="textarea" rows={4} maxLength={MAX_PROMPT} value={prompt} disabled={planning} placeholder={t('help.blueprint.promptPlaceholder')} onChange={(event) => setPrompt(event.target.value)} />
          </div>
          <AttachField attachments={attachments} disabled={planning} hint={t('help.claude.files')} />
          <details className="hc-assist-reference">
            <summary className="small">{t('help.claude.reference')}</summary>
            <textarea className="textarea mono" rows={6} maxLength={MAX_REFERENCE} value={reference} disabled={planning} placeholder={t('help.claude.referencePlaceholder')} aria-label={t('help.claude.reference')} onChange={(event) => setReference(event.target.value)} />
            <span className="hint">
              {t('help.claude.referenceHint')} · {format.number(reference.length)} / {format.number(MAX_REFERENCE)}
            </span>
          </details>
          <div className="row wrap">
            <button type="button" className="btn btn-primary" disabled={planning || attachments.busy || (!prompt.trim() && !reference.trim() && !attachments.ids.length)} onClick={propose}>
              <Icon name={planning ? 'refresh' : 'assistant'} size={16} className={planning ? 'spin' : undefined} />
              {planning ? t('help.claude.planning') : t('help.blueprint.propose')}
            </button>
            <span className="xs faint">{t('help.claude.modelHint')}</span>
          </div>
          {error ? <Notice tone="crit">{hasKey(error) ? t(error as MessageKey) : error}</Notice> : null}
        </div>
      </Panel>
      {blueprint && kept ? (
        <Panel
          title={t('help.claude.proposal')}
          icon="layers"
          actions={
            <>
              <button type="button" className="btn btn-sm" disabled={applying} onClick={() => setBlueprint(null)}>
                {t('help.claude.discard')}
              </button>
              <button type="button" className="btn btn-sm btn-primary" disabled={applying || (!center && blueprint.title.trim().length < 2)} onClick={apply}>
                <Icon name={applying ? 'refresh' : 'check'} size={14} className={applying ? 'spin' : undefined} />
                {center ? t('help.blueprint.applyExisting', { count: pageCount }) : t('help.blueprint.create', { count: pageCount })}
              </button>
            </>
          }
        >
          <div className="stack">
            {blueprint.summary ? <p className="small"><InlineMarkdown text={blueprint.summary} /></p> : null}
            <p className="xs faint">{t('help.blueprint.previewHint')}</p>
            <fieldset className="hc-blueprint-group">
              <legend>
                {center ? (
                  <label className="check">
                    <input type="checkbox" checked={kept.details} onChange={(event) => setKept({ ...kept, details: event.target.checked })} />
                    {t('help.blueprint.details')}
                  </label>
                ) : (
                  t('help.blueprint.details')
                )}
              </legend>
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="help-bp-title">{t('help.field.title')}</label>
                  <input
                    id="help-bp-title"
                    className="input"
                    value={blueprint.title}
                    maxLength={120}
                    disabled={Boolean(center) && !kept.details}
                    onChange={(event) => patch({ title: event.target.value, ...(center ? {} : { slug: helpSlug(event.target.value) || blueprint.slug }) })}
                  />
                </div>
                {!center ? (
                  <div className="field">
                    <label htmlFor="help-bp-slug">{t('help.field.slug')}</label>
                    <div className="input-group">
                      <span className="input-prefix small faint">/help/</span>
                      <input id="help-bp-slug" className="input" value={blueprint.slug} maxLength={64} onChange={(event) => patch({ slug: event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') })} />
                    </div>
                  </div>
                ) : null}
                <div className="field full">
                  <label htmlFor="help-bp-purpose">{t('help.field.purpose')}</label>
                  <textarea id="help-bp-purpose" className="textarea" rows={2} maxLength={600} value={blueprint.purpose ?? ''} disabled={Boolean(center) && !kept.details} onChange={(event) => patch({ purpose: event.target.value })} />
                </div>
                <div className="field full">
                  <label htmlFor="help-bp-description">{t('help.field.description')}</label>
                  <input id="help-bp-description" className="input" maxLength={400} value={blueprint.description ?? ''} disabled={Boolean(center) && !kept.details} onChange={(event) => patch({ description: event.target.value })} />
                </div>
              </div>
            </fieldset>
            <fieldset className="hc-blueprint-group">
              <legend>
                {center ? (
                  <label className="check">
                    <input type="checkbox" checked={kept.languages} onChange={(event) => setKept({ ...kept, languages: event.target.checked })} />
                    {t('help.settings.languages')}
                  </label>
                ) : (
                  t('help.settings.languages')
                )}
              </legend>
              <div className="stack">
                {!center ? (
                  <div className="field">
                    <label htmlFor="help-bp-language">{t('help.field.language')}</label>
                    <SelectBox id="help-bp-language" className="select" value={blueprint.language} onChange={(event) => patch({ language: event.target.value as HelpLanguage, languages: blueprint.languages.filter((code) => code !== event.target.value) })}>
                      {HELP_LANGUAGES.map((code) => (
                        <option key={code} value={code}>
                          {LANGUAGE_INFO[code].native}
                        </option>
                      ))}
                    </SelectBox>
                  </div>
                ) : null}
                <div className="bot-langs">
                  {HELP_LANGUAGES.filter((code) => code !== (center?.language ?? blueprint.language)).map((code) => (
                    <label key={code} className="check">
                      <input type="checkbox" checked={blueprint.languages.includes(code)} disabled={Boolean(center) && !kept.languages} onChange={(event) => patch({ languages: HELP_LANGUAGES.filter((item) => (item === code ? event.target.checked : blueprint.languages.includes(item))) })} />
                      <span lang={code}>{LANGUAGE_INFO[code].native}</span>
                    </label>
                  ))}
                </div>
              </div>
            </fieldset>
            <fieldset className="hc-blueprint-group">
              <legend>
                {center ? (
                  <label className="check">
                    <input type="checkbox" checked={kept.routing} onChange={(event) => setKept({ ...kept, routing: event.target.checked })} />
                    {t('help.routing.title')}
                  </label>
                ) : (
                  t('help.routing.title')
                )}
              </legend>
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="help-bp-lstyle">{t('help.routing.languageStyle')}</label>
                  <SelectBox id="help-bp-lstyle" className="select" value={blueprint.routing.languageStyle} disabled={Boolean(center) && !kept.routing} onChange={(event) => patch({ routing: { ...blueprint.routing, languageStyle: event.target.value as HelpLanguageStyle } })}>
                    {HELP_LANGUAGE_STYLES.map((style) => (
                      <option key={style} value={style}>
                        {t(`help.routing.languageStyle.${style}`)}
                      </option>
                    ))}
                  </SelectBox>
                </div>
                <div className="field">
                  <label htmlFor="help-bp-pstyle">{t('help.routing.pageStyle')}</label>
                  <SelectBox id="help-bp-pstyle" className="select" value={blueprint.routing.pageStyle} disabled={Boolean(center) && !kept.routing} onChange={(event) => patch({ routing: { ...blueprint.routing, pageStyle: event.target.value as HelpPageStyle } })}>
                    {HELP_PAGE_STYLES.map((style) => (
                      <option key={style} value={style}>
                        {t(`help.routing.pageStyle.${style}`)}
                      </option>
                    ))}
                  </SelectBox>
                </div>
                <div className="field">
                  <label htmlFor="help-bp-search">{t('help.routing.searchPath')}</label>
                  <input id="help-bp-search" className="input mono" value={blueprint.routing.searchPath} maxLength={64} disabled={Boolean(center) && !kept.routing} onChange={(event) => patch({ routing: { ...blueprint.routing, searchPath: event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') } })} />
                </div>
              </div>
            </fieldset>
            {blueprint.domains.length ? (
              <fieldset className="hc-blueprint-group">
                <legend>{t('help.domain.title')}</legend>
                <p className="xs faint">{t('help.blueprint.domainsHint')}</p>
                {blueprint.domains.map((domain) => (
                  <label key={domain.host} className="check">
                    <input type="checkbox" checked={kept.domains.has(domain.host)} onChange={() => toggle('domains', domain.host)} />
                    <code>{domain.host}</code>
                    {domain.language ? <Chip tone="muted">{LANGUAGE_INFO[domain.language].native}</Chip> : null}
                  </label>
                ))}
              </fieldset>
            ) : null}
            {blueprint.sections.map((section) => (
              <div key={section.slug} className="hc-plan-section">
                <div className="hc-plan-head">
                  <Icon name={section.icon ?? 'book'} size={16} />
                  <b>{section.title}</b>
                  {section.description ? <span className="small muted">{section.description}</span> : null}
                </div>
                <ul className="hc-plan-pages">
                  {section.pages.map((page) => (
                    <li key={page.slug}>
                      <label className="check">
                        <input type="checkbox" checked={kept.pages.has(page.slug)} onChange={() => toggle('pages', page.slug)} />
                        <Icon name={KIND_ICON[page.kind]} size={14} className="faint" />
                        <b>{page.title}</b>
                        <Chip tone="muted">{t(`help.kind.${page.kind}`)}</Chip>
                      </label>
                      <div className="hc-plan-path">
                        <span className="xs faint">{t('help.field.path')}</span>
                        <input className="input hc-input-sm mono" value={page.path ?? ''} placeholder={page.slug} maxLength={200} aria-label={`${t('help.field.path')} · ${page.title}`} onChange={(event) => setPath(page.slug, event.target.value.toLowerCase().replace(/[^a-z0-9/-]/g, '-'))} />
                      </div>
                      {page.summary ? <div className="small muted hc-plan-summary">{page.summary}</div> : null}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Panel>
      ) : null}
    </div>
  );
}
