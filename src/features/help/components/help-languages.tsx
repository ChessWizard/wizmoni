'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import type { HelpGlossary } from '@/core/help/glossary';
import { MAX_GLOSSARY_TERMS } from '@/core/help/glossary';
import type { HelpLanguage } from '@/core/help/model';
import type { HelpTextStatus } from '@/core/help/status';
import { HELP_TEXT_STATUSES } from '@/core/help/status';
import { LANGUAGE_INFO } from '@/core/languages/model';
import { useAllowed } from '@/features/access/components/access-provider';
import type { HelpCenterView, HelpPageRow } from '@/services/help/centers';
import { useTranslator } from '@/shared/i18n/provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, Segmented } from '@/shared/ui/interactive';
import { Chip, Empty, Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { helpTranslationJobsAction, markHelpTranslationsSyncedAction, publishHelpTranslationsAction, saveHelpGlossaryAction } from '../actions';
import { STATUS_KEY, STATUS_TONE, statusOf } from '../state';
import { centerPath, pagePath } from '../tabs';
import type { TranslateItem, TranslateJob } from './use-translate';
import { TranslateProgressView, useTranslationRunner } from './use-translate';

type Filter = 'all' | 'missing' | 'outdated' | 'draft';
type Only = 'missing' | 'outdated' | 'both';
type Pair = { pageId: string; language: HelpLanguage };

function textsStatus(center: HelpCenterView, language: HelpLanguage): HelpTextStatus {
  const statuses = [center.textStatuses[language] ?? 'missing', ...center.sections.map((section) => section.statuses[language] ?? 'missing')];
  if (statuses.includes('missing')) return 'missing';
  if (statuses.includes('outdated')) return 'outdated';
  return 'published';
}

function Cell({ href, status, selected, onToggle, label }: { href: string; status: HelpTextStatus; selected: boolean; onToggle: () => void; label: string }) {
  const allowed = useAllowed();
  const t = useTranslator();
  return (
    <td className="hc-matrix-cell" data-state={status}>
      <span className="row" style={{ gap: 6 }}>
        {allowed('help.translate') ? <input type="checkbox" checked={selected} onChange={onToggle} aria-label={label} /> : null}
        <Link href={href} className="hc-matrix-status" title={label}>
          <Chip tone={STATUS_TONE[status]}>{t(STATUS_KEY[status])}</Chip>
        </Link>
      </span>
    </td>
  );
}

function Glossary({ center }: { center: HelpCenterView }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const router = useRouter();
  const [glossary, setGlossary] = useState<HelpGlossary>(center.glossary);
  const [keep, setKeep] = useState(center.glossary.keep.join(', '));
  const [result, setResult] = useState<{ tone: 'ok' | 'crit'; text: string } | null>(null);
  const [pending, start] = useTransition();
  const languages = center.languages;
  const setTerm = (index: number, patch: Partial<HelpGlossary['terms'][number]>) => setGlossary((current) => ({ ...current, terms: current.terms.map((term, at) => (at === index ? { ...term, ...patch } : term)) }));
  const save = () =>
    start(async () => {
      const saved = await saveHelpGlossaryAction(center.id, {
        terms: glossary.terms.filter((term) => term.term.trim()),
        keep: keep
          .split(',')
          .map((word) => word.trim())
          .filter(Boolean),
      });
      setResult('error' in saved ? { tone: 'crit', text: t(saved.error as MessageKey) } : { tone: 'ok', text: t('form.saved') });
      if (!('error' in saved)) router.refresh();
    });
  return (
    <Panel title={t('help.glossary.title')} icon="book">
      <div className="stack">
        <p className="small muted">{t('help.glossary.lede')}</p>
        <div className="field">
          <label htmlFor="help-glossary-keep">{t('help.glossary.keep')}</label>
          <input id="help-glossary-keep" className="input" value={keep} disabled={!allowed('help.translate')} placeholder="wizmoni, NATS, ClickHouse" onChange={(event) => setKeep(event.target.value)} />
          <span className="hint">{t('help.glossary.keepHint')}</span>
        </div>
        {glossary.terms.length ? (
          <div className="hc-table-wrap">
            <table className="table hc-glossary">
              <thead>
                <tr>
                  <th>{t('help.glossary.term')}</th>
                  <th>{t('help.glossary.note')}</th>
                  {languages.map((code) => (
                    <th key={code} lang={code}>
                      {LANGUAGE_INFO[code].native}
                    </th>
                  ))}
                  <th aria-label={t('common.remove')} />
                </tr>
              </thead>
              <tbody>
                {glossary.terms.map((term, index) => (
                  <tr key={index}>
                    <td>
                      <input className="input hc-input-sm" value={term.term} maxLength={80} disabled={!allowed('help.translate')} aria-label={t('help.glossary.term')} lang={center.language} onChange={(event) => setTerm(index, { term: event.target.value })} />
                    </td>
                    <td>
                      <input className="input hc-input-sm" value={term.note} maxLength={200} disabled={!allowed('help.translate')} aria-label={t('help.glossary.note')} onChange={(event) => setTerm(index, { note: event.target.value })} />
                    </td>
                    {languages.map((code) => (
                      <td key={code}>
                        <input
                          className="input hc-input-sm"
                          lang={code}
                          dir={LANGUAGE_INFO[code].rtl ? 'rtl' : 'ltr'}
                          value={term.translations[code] ?? ''}
                          maxLength={80}
                          disabled={!allowed('help.translate')}
                          aria-label={`${term.term} · ${LANGUAGE_INFO[code].native}`}
                          onChange={(event) => setTerm(index, { translations: { ...term.translations, [code]: event.target.value } })}
                        />
                      </td>
                    ))}
                    <td>
                      <button type="button" className="btn btn-sm btn-ghost" disabled={!allowed('help.translate')} onClick={() => setGlossary((current) => ({ ...current, terms: current.terms.filter((_, at) => at !== index) }))} aria-label={t('common.remove')} title={t('common.remove')}>
                        <Icon name="x" size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="small faint">{t('help.glossary.empty')}</p>
        )}
        {allowed('help.translate') ? (
          <div className="row wrap">
            <button type="button" className="btn btn-sm" disabled={glossary.terms.length >= MAX_GLOSSARY_TERMS} onClick={() => setGlossary((current) => ({ ...current, terms: [...current.terms, { term: '', note: '', translations: {} }] }))}>
              <Icon name="plus" size={14} />
              {t('help.glossary.add')}
            </button>
            <button type="button" className="btn btn-sm btn-primary" disabled={pending} onClick={save}>
              <Icon name={pending ? 'refresh' : 'check'} size={14} className={pending ? 'spin' : undefined} />
              {t('common.save')}
            </button>
            {result ? <Notice tone={result.tone}>{result.text}</Notice> : null}
          </div>
        ) : null}
      </div>
    </Panel>
  );
}

function TranslatePanel({ center, project, selected, onDone }: { center: HelpCenterView; project: { slug: string }; selected: Pair[]; onDone: () => void }) {
  const t = useTranslator();
  const runner = useTranslationRunner(project.slug, center.id);
  const [scope, setScope] = useState<'center' | 'section' | 'selection'>(selected.length ? 'selection' : 'center');
  const [sectionId, setSectionId] = useState(center.sections[0]?.id ?? '');
  const [languages, setLanguages] = useState<HelpLanguage[]>(center.languages);
  const [only, setOnly] = useState<Only>('both');
  const [texts, setTexts] = useState(true);
  const [publish, setPublish] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preparing, startPrepare] = useTransition();
  const titles = useMemo(() => new Map(center.pages.map((page) => [page.id, page.title])), [center.pages]);
  const labelOf = (item: TranslateItem) => (item.kind === 'texts' ? t('help.translate.texts') : (titles.get(item.pageId) ?? item.pageId));

  const start = () =>
    startPrepare(async () => {
      setError(null);
      let jobs: TranslateJob[];
      if (scope === 'selection') {
        const wanted = selected.filter((pair) => languages.includes(pair.language));
        jobs = wanted.map((pair) => ({ item: { kind: 'page', pageId: pair.pageId }, language: pair.language, label: labelOf({ kind: 'page', pageId: pair.pageId }) }));
      } else {
        const pages = scope === 'center' ? center.pages : center.pages.filter((page) => page.sectionId === sectionId);
        const items: TranslateItem[] = [...(texts ? [{ kind: 'texts' as const }] : []), ...pages.map((page) => ({ kind: 'page' as const, pageId: page.id }))];
        if (!items.length) {
          setError('help.translate.nothing');
          return;
        }
        const result = await helpTranslationJobsAction(center.id, { items, languages, only });
        if ('error' in result) {
          setError(result.error);
          return;
        }
        jobs = result.jobs.map((job) => ({ ...job, label: labelOf(job.item) }));
      }
      if (!jobs.length) {
        setError('help.translate.nothing');
        return;
      }
      await runner.run(jobs, publish);
      onDone();
    });

  const busy = preparing || Boolean(runner.progress?.running);

  return (
    <Panel title={t('help.translate.title')} icon="assistant">
      <div className="stack">
        <p className="small muted">{t('help.translate.lede')}</p>
        <div className="form-grid">
          <div className="field">
            <span className="label">{t('help.translate.scope')}</span>
            <Segmented<'center' | 'section' | 'selection'>
              value={scope}
              onChange={setScope}
              options={[
                { value: 'center', label: t('help.translate.scopeCenter') },
                { value: 'section', label: t('help.translate.scopeSection') },
                { value: 'selection', label: t('help.translate.scopeSelection', { count: selected.length }) },
              ]}
            />
          </div>
          {scope === 'section' ? (
            <div className="field">
              <label htmlFor="help-translate-section">{t('help.field.section')}</label>
              <SelectBox id="help-translate-section" className="select" value={sectionId} onChange={(event) => setSectionId(event.target.value)}>
                {center.sections.map((section) => (
                  <option key={section.id} value={section.id}>
                    {section.title}
                  </option>
                ))}
              </SelectBox>
            </div>
          ) : null}
          {scope !== 'selection' ? (
            <div className="field">
              <span className="label">{t('help.translate.only')}</span>
              <Segmented<Only>
                value={only}
                onChange={setOnly}
                options={[
                  { value: 'both', label: t('help.translate.onlyBoth') },
                  { value: 'missing', label: t('help.translate.onlyMissing') },
                  { value: 'outdated', label: t('help.translate.onlyOutdated') },
                ]}
              />
            </div>
          ) : null}
        </div>
        <div className="field">
          <span className="label">{t('help.translate.languages')}</span>
          <div className="bot-langs">
            {center.languages.map((code) => (
              <label key={code} className="check">
                <input type="checkbox" checked={languages.includes(code)} disabled={busy} onChange={(event) => setLanguages((current) => (event.target.checked ? [...current, code] : current.filter((item) => item !== code)))} />
                <span lang={code}>{LANGUAGE_INFO[code].native}</span>
              </label>
            ))}
          </div>
        </div>
        {scope !== 'selection' ? (
          <label className="check">
            <input type="checkbox" checked={texts} disabled={busy} onChange={(event) => setTexts(event.target.checked)} />
            {t('help.translate.withTexts')}
          </label>
        ) : null}
        <label className="check">
          <input type="checkbox" checked={publish} disabled={busy} onChange={(event) => setPublish(event.target.checked)} />
          {t('help.translate.publish')}
        </label>
        <span className="hint">{publish ? t('help.translate.publishHint') : t('help.translate.draftHint')}</span>
        <div className="row wrap">
          <button type="button" className="btn btn-primary" disabled={busy || !languages.length || (scope === 'selection' && !selected.length)} onClick={start}>
            <Icon name={busy ? 'refresh' : 'assistant'} size={16} className={busy ? 'spin' : undefined} />
            {t('help.translate.start')}
          </button>
          <span className="xs faint">{t('help.translate.concurrency')}</span>
        </div>
        {error ? <Notice tone="warn">{t(error as MessageKey)}</Notice> : null}
        {runner.progress ? <TranslateProgressView progress={runner.progress} onStop={runner.stop} onClose={runner.clear} /> : null}
      </div>
    </Panel>
  );
}

export function HelpLanguages({ project, center }: { project: { id: string; slug: string }; center: HelpCenterView }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const router = useRouter();
  const [filter, setFilter] = useState<Filter>('all');
  const [language, setLanguage] = useState<HelpLanguage | ''>('');
  const [selected, setSelected] = useState<Pair[]>([]);
  const [message, setMessage] = useState<{ tone: 'ok' | 'crit'; text: string } | null>(null);
  const [pending, start] = useTransition();
  const languages = center.languages;
  const shownLanguages = language ? [language] : languages;

  if (!languages.length) {
    return (
      <Empty
        title={t('help.languages.noneTitle')}
        body={t('help.languages.noneBody')}
        action={
          <Link href={centerPath(project.slug, center.id, 'settings')} className="btn">
            <Icon name="settings" size={16} />
            {t('help.languages.openSettings')}
          </Link>
        }
      />
    );
  }

  const keep = (page: HelpPageRow) => filter === 'all' || shownLanguages.some((code) => statusOf(page, code) === filter);
  const rows = center.pages.filter(keep);
  const isSelected = (pageId: string, code: HelpLanguage) => selected.some((pair) => pair.pageId === pageId && pair.language === code);
  const toggle = (pageId: string, code: HelpLanguage) => setSelected((current) => (isSelected(pageId, code) ? current.filter((pair) => !(pair.pageId === pageId && pair.language === code)) : [...current, { pageId, language: code }]));
  const visiblePairs = rows.flatMap((page) => shownLanguages.filter((code) => filter === 'all' || statusOf(page, code) === filter).map((code) => ({ pageId: page.id, language: code })));
  const counts = Object.fromEntries(HELP_TEXT_STATUSES.map((status) => [status, center.pages.reduce((sum, page) => sum + shownLanguages.filter((code) => statusOf(page, code) === status).length, 0)])) as Record<HelpTextStatus, number>;
  const drafts = selected.filter((pair) => statusOf(center.pages.find((page) => page.id === pair.pageId) ?? { translations: [] }, pair.language) === 'draft');
  const outdated = selected.filter((pair) => statusOf(center.pages.find((page) => page.id === pair.pageId) ?? { translations: [] }, pair.language) === 'outdated');

  const bulk = (run: () => Promise<{ ok: true; count: number } | { error: string }>, done: MessageKey) =>
    start(async () => {
      const result = await run();
      setMessage('error' in result ? { tone: 'crit', text: t(result.error as MessageKey) } : { tone: 'ok', text: t(done, { count: result.count }) });
      setSelected([]);
      router.refresh();
    });

  return (
    <div className="stack">
      <Panel title={t('help.languages.title')} icon="globe">
        <div className="stack">
          <div className="hc-admin-bar">
            <div className="hc-admin-stats">
              {HELP_TEXT_STATUSES.map((status) => (
                <span key={status} className={status === 'outdated' && counts.outdated ? 'tone-warn' : undefined}>
                  <b>{counts[status]}</b> {t(STATUS_KEY[status])}
                </span>
              ))}
            </div>
            <div className="row wrap">
              <SelectBox className="select hc-select-sm" value={language} aria-label={t('help.languages.language')} onChange={(event) => setLanguage(event.target.value as HelpLanguage | '')}>
                <option value="">{t('help.languages.allLanguages')}</option>
                {languages.map((code) => (
                  <option key={code} value={code}>
                    {LANGUAGE_INFO[code].native}
                  </option>
                ))}
              </SelectBox>
              <Segmented<Filter>
                value={filter}
                onChange={setFilter}
                options={[
                  { value: 'all', label: t('help.languages.filterAll') },
                  { value: 'missing', label: t('help.status.missing') },
                  { value: 'outdated', label: t('help.status.outdated') },
                  { value: 'draft', label: t('help.status.draft') },
                ]}
              />
            </div>
          </div>
          {allowed('help.translate') ? (
            <div className="row wrap hc-matrix-actions">
              <button type="button" className="btn btn-sm btn-ghost" disabled={!visiblePairs.length} onClick={() => setSelected(visiblePairs)}>
                {t('help.languages.selectShown', { count: visiblePairs.length })}
              </button>
              {selected.length ? (
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setSelected([])}>
                  {t('help.languages.clear', { count: selected.length })}
                </button>
              ) : null}
              <span className="grow" />
              <ConfirmButton
                label={t('help.languages.publishSelected', { count: drafts.length })}
                title={t('help.languages.publishTitle')}
                body={t('help.languages.publishBody', { count: drafts.length })}
                confirmLabel={t('help.publishAllConfirm')}
                icon="send"
                small
                disabled={pending || !drafts.length || !allowed('help.publish')}
                onConfirm={async () => bulk(() => publishHelpTranslationsAction(center.id, drafts), 'help.languages.publishedCount')}
              />
              <ConfirmButton
                label={t('help.languages.syncSelected', { count: outdated.length })}
                title={t('help.languages.syncTitle')}
                body={t('help.languages.syncBody', { count: outdated.length })}
                confirmLabel={t('help.editor.markSynced')}
                icon="check"
                small
                disabled={pending || !outdated.length}
                onConfirm={async () => bulk(() => markHelpTranslationsSyncedAction(center.id, outdated), 'help.languages.syncedCount')}
              />
            </div>
          ) : null}
          {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
          <div className="hc-table-wrap">
            <table className="table hc-matrix">
              <thead>
                <tr>
                  <th>{t('help.languages.page')}</th>
                  <th>
                    {LANGUAGE_INFO[center.language].native}
                    <span className="xs faint"> · {t('help.editor.defaultLanguage')}</span>
                  </th>
                  {shownLanguages.map((code) => (
                    <th key={code} lang={code}>
                      {LANGUAGE_INFO[code].native}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr className="hc-matrix-texts">
                  <td>
                    <span className="row" style={{ gap: 6 }}>
                      <Icon name="layers" size={14} className="faint" />
                      <span>{t('help.translate.texts')}</span>
                    </span>
                    <span className="xs faint">{t('help.languages.textsHint', { sections: center.sections.length })}</span>
                  </td>
                  <td>
                    <Chip tone="ok">{t('help.status.published')}</Chip>
                  </td>
                  {shownLanguages.map((code) => {
                    const status = textsStatus(center, code);
                    return (
                      <td key={code} className="hc-matrix-cell" data-state={status}>
                        <Link href={centerPath(project.slug, center.id, 'settings')} className="hc-matrix-status">
                          <Chip tone={STATUS_TONE[status]}>{t(STATUS_KEY[status])}</Chip>
                        </Link>
                      </td>
                    );
                  })}
                </tr>
                {rows.map((page) => (
                  <tr key={page.id}>
                    <td>
                      <Link href={pagePath(project.slug, center.id, page.id)} className="trunc">
                        {page.title}
                      </Link>
                    </td>
                    <td>{page.empty ? <Chip tone="muted">{t('help.state.empty')}</Chip> : <Chip tone={page.live ? 'ok' : 'info'}>{t(page.live ? 'help.status.published' : 'help.status.draft')}</Chip>}</td>
                    {shownLanguages.map((code) => {
                      const status = statusOf(page, code);
                      return <Cell key={code} href={pagePath(project.slug, center.id, page.id, code)} status={status} selected={isSelected(page.id, code)} onToggle={() => toggle(page.id, code)} label={`${page.title} · ${LANGUAGE_INFO[code].native}: ${t(STATUS_KEY[status])}`} />;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!rows.length ? <p className="small faint">{t('help.languages.noRows')}</p> : null}
        </div>
      </Panel>
      {allowed('help.translate') ? <TranslatePanel key={selected.length ? 'selection' : 'all'} center={center} project={project} selected={selected} onDone={() => setSelected([])} /> : null}
      <Glossary center={center} />
    </div>
  );
}
