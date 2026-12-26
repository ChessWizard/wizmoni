'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { parseHelp } from '@/core/help/content';
import type { HelpKind, HelpLanguage } from '@/core/help/model';
import { HELP_KINDS, KIND_ICON, MAX_BODY } from '@/core/help/model';
import type { HelpDraft } from '@/core/help/plan';
import { LANGUAGE_INFO } from '@/core/languages/model';
import { useAllowed } from '@/features/access/components/access-provider';
import { AttachField } from '@/features/claude-files/components/attach';
import { useAttachments } from '@/features/claude-files/use-attachments';
import type { HelpPageDetail, HelpSectionView, HelpTranslationDetail } from '@/services/help/centers';
import { useFormat } from '@/shared/lib/format';
import { withBasePath } from '@/shared/lib/base-path';
import { useTranslator } from '@/shared/i18n/provider';
import type { MessageKey, Translator } from '@/shared/i18n/translate';
import { hasKey } from '@/shared/i18n/translate';
import { cn } from '@/shared/lib/cn';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, Segmented } from '@/shared/ui/interactive';
import { Chip, Notice, PageHead, Panel, Trail } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { deleteHelpPageAction, deleteHelpTranslationAction, draftHelpPageAction, markHelpTranslationsSyncedAction, publishHelpPageAction, publishHelpTranslationAction, saveHelpPageAction, saveHelpTranslationAction, translateHelpPageAction } from '../actions';
import { siteTranslator } from '../site-text';
import { HelpArticle } from './help-content';
import { STATUS_KEY, STATUS_TONE, pageState } from '../state';
import { centerPath, pagePath } from '../tabs';

export interface HelpEditorData {
  project: { id: string; slug: string };
  center: { id: string; title: string; enabled: boolean; language: HelpLanguage; languages: HelpLanguage[] };
  language: HelpLanguage;
  sections: HelpSectionView[];
  pages: { id: string; slug: string; title: string }[];
  page: HelpPageDetail;
  liveUrl: string | null;
}

type View = 'split' | 'edit' | 'preview';

interface Form {
  title: string;
  slug: string;
  sectionId: string;
  kind: HelpKind;
  summary: string;
  tags: string;
  body: string;
  path: string;
}

function formOf(page: HelpPageDetail, translation: HelpTranslationDetail | null, base: boolean): Form {
  const text = base ? page : translation;
  return { title: text?.title ?? '', slug: page.slug, sectionId: page.sectionId ?? '', kind: page.kind, summary: text?.summary ?? '', tags: text?.tags.join(', ') ?? '', body: text?.body ?? '', path: (base ? page.path : translation?.path) ?? '' };
}

function LanguageTabs({ data }: { data: HelpEditorData }) {
  const t = useTranslator();
  const codes = [data.center.language, ...data.center.languages];
  return (
    <nav className="hc-lang-tabs" aria-label={t('help.editor.languages')}>
      {codes.map((code) => {
        const base = code === data.center.language;
        const translation = data.page.translations.find((item) => item.language === code) ?? null;
        const state = base ? pageState(data.page) : null;
        const status = translation?.status ?? 'missing';
        return (
          <Link key={code} href={pagePath(data.project.slug, data.center.id, data.page.id, base ? null : code)} className={cn('hc-lang-tab', code === data.language && 'is-on')} aria-current={code === data.language ? 'page' : undefined}>
            <span lang={code}>{LANGUAGE_INFO[code].native}</span>
            {base ? <span className="xs faint">{t('help.editor.defaultLanguage')}</span> : null}
            {state ? <Chip tone={state.tone}>{t(state.key)}</Chip> : <Chip tone={STATUS_TONE[status]}>{t(STATUS_KEY[status])}</Chip>}
          </Link>
        );
      })}
    </nav>
  );
}

function tagsOf(text: string): string[] {
  return text
    .split(',')
    .map((tag) => tag.trim())
    .filter(Boolean);
}

function snippets(ct: Translator): { key: string; icon: IconName; label: MessageKey; text: string }[] {
  return [
    { key: 'heading', icon: 'edit', label: 'help.editor.insert.heading', text: `## ${ct('help.snippet.heading')}\n` },
    { key: 'tip', icon: 'zap', label: 'help.editor.insert.tip', text: `:::tip\n${ct('help.snippet.tip')}\n:::\n` },
    { key: 'warning', icon: 'alert', label: 'help.editor.insert.warning', text: `:::warning\n${ct('help.snippet.warning')}\n:::\n` },
    { key: 'steps', icon: 'flows', label: 'help.editor.insert.steps', text: `:::steps\n### ${ct('help.snippet.step1')}\n${ct('help.snippet.stepBody')}\n\n### ${ct('help.snippet.step2')}\n${ct('help.snippet.stepBody')}\n:::\n` },
    { key: 'faq', icon: 'message', label: 'help.editor.insert.faq', text: `:::faq ${ct('help.snippet.question')}\n${ct('help.snippet.answer')}\n:::\n` },
    { key: 'tabs', icon: 'layers', label: 'help.editor.insert.tabs', text: `:::tabs\n@tab ${ct('help.snippet.tab1')}\n${ct('help.snippet.tabBody')}\n\n@tab ${ct('help.snippet.tab2')}\n${ct('help.snippet.tabBody')}\n:::\n` },
    { key: 'cards', icon: 'grid', label: 'help.editor.insert.cards', text: `:::cards\n- [${ct('help.snippet.cardTitle')}](page-slug) — ${ct('help.snippet.cardText')}\n- [${ct('help.snippet.cardTitle')}](page-slug) — ${ct('help.snippet.cardText')}\n:::\n` },
    { key: 'error', icon: 'incident', label: 'help.editor.insert.error', text: `:::error CODE_001 ${ct('help.snippet.errorTitle')}\n${ct('help.snippet.errorBody')}\n:::\n` },
    { key: 'code', icon: 'code', label: 'help.editor.insert.code', text: '```bash\ncurl -X POST https://api.example.com/v1/example\n```\n' },
    { key: 'table', icon: 'columns', label: 'help.editor.insert.table', text: `| ${ct('help.snippet.column1')} | ${ct('help.snippet.column2')} |\n| --- | --- |\n| … | … |\n` },
  ];
}

function Preview({ form, data, t }: { form: Form; data: HelpEditorData; t: Translator }) {
  const blocks = useMemo(() => parseHelp(form.body), [form.body]);
  const ids = useMemo(() => new Map(data.pages.map((page) => [page.slug, page.id])), [data.pages]);
  const links = {
    page: (slug: string, anchor: string) => {
      if (slug === form.slug) return anchor ? `#${anchor}` : '#';
      const id = ids.get(slug);
      return id ? withBasePath(`${pagePath(data.project.slug, data.center.id, id)}${anchor ? `#${anchor}` : ''}`) : null;
    },
    brokenTitle: t('help.editor.broken'),
  };
  return (
    <div className="hc-preview">
      <header className="hc-article-head">
        <span className={`hc-kind kind-${form.kind}`}>
          <Icon name={KIND_ICON[form.kind]} size={13} />
          {t(`help.kind.${form.kind}`)}
        </span>
        <h1>{form.title || t('help.editor.untitled')}</h1>
        {form.summary ? <p className="hc-summary">{form.summary}</p> : null}
      </header>
      {blocks.length ? <HelpArticle blocks={blocks} t={t} links={links} /> : <p className="small faint">{t('help.editor.emptyPreview')}</p>}
    </div>
  );
}

function ClaudeAssist({ data, form, onApply }: { data: HelpEditorData; form: Form; onApply: (draft: HelpDraft) => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const [mode, setMode] = useState<'write' | 'improve'>(form.body.trim() ? 'improve' : 'write');
  const [prompt, setPrompt] = useState('');
  const [reference, setReference] = useState('');
  const attachments = useAttachments('help', data.project.id);
  const [draft, setDraft] = useState<HelpDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const ct = useMemo(() => siteTranslator(data.language), [data.language]);
  const run = () =>
    start(async () => {
      setError(null);
      const result = await draftHelpPageAction(data.center.id, data.page.id, { mode, language: data.language, prompt, reference, files: attachments.ids, current: { title: form.title || data.page.title, summary: form.summary, kind: form.kind, tags: tagsOf(form.tags), body: form.body } });
      if ('error' in result) {
        setError(result.error);
        setDraft(null);
      } else setDraft(result.draft);
    });
  return (
    <Panel title={t('help.editor.claude.title')} icon="assistant">
      <div className="stack">
        <p className="small muted">{t('help.editor.claude.lede')}</p>
        <Segmented<'write' | 'improve'>
          value={mode}
          onChange={setMode}
          options={[
            { value: 'write', label: t('help.editor.claude.write') },
            { value: 'improve', label: t('help.editor.claude.improve') },
          ]}
        />
        <div className="field">
          <label htmlFor="help-assist-prompt">{t('help.editor.claude.prompt')}</label>
          <textarea id="help-assist-prompt" className="textarea" rows={3} maxLength={4000} value={prompt} disabled={pending} placeholder={t(mode === 'write' ? 'help.editor.claude.writePlaceholder' : 'help.editor.claude.improvePlaceholder')} onChange={(event) => setPrompt(event.target.value)} />
        </div>
        {allowed('help.claude') ? <AttachField attachments={attachments} disabled={pending} hint={t('help.claude.files')} /> : null}
        <details className="hc-assist-reference">
          <summary className="small">{t('help.editor.claude.reference')}</summary>
          <textarea className="textarea mono" rows={6} maxLength={60_000} value={reference} disabled={pending} placeholder={t('help.claude.referencePlaceholder')} aria-label={t('help.editor.claude.reference')} onChange={(event) => setReference(event.target.value)} />
        </details>
        <Notice>{t('help.claude.privacy')}</Notice>
        <div className="row wrap">
          <button type="button" className="btn btn-primary" disabled={!allowed('help.claude') || pending || attachments.busy || (mode === 'improve' && !form.body.trim()) || (mode === 'write' && !prompt.trim() && !reference.trim() && !attachments.ids.length && !form.title.trim() && !data.page.title.trim())} onClick={run}>
            <Icon name={pending ? 'refresh' : 'assistant'} size={16} className={pending ? 'spin' : undefined} />
            {pending ? t('help.editor.claude.working') : t('help.editor.claude.run')}
          </button>
        </div>
        {error ? <Notice tone="crit">{hasKey(error) ? t(error as MessageKey) : error}</Notice> : null}
        {draft ? (
          <div className="hc-assist-result">
            <div className="row wrap">
              <b className="grow">{t('help.editor.claude.result')}</b>
              <button type="button" className="btn btn-sm" onClick={() => setDraft(null)}>
                {t('help.claude.discard')}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => {
                  onApply(draft);
                  setDraft(null);
                }}
              >
                <Icon name="check" size={14} />
                {t('help.editor.claude.apply')}
              </button>
            </div>
            {draft.notes ? <Notice tone="warn">{draft.notes}</Notice> : null}
            <Preview form={{ ...form, title: draft.title, summary: draft.summary, body: draft.body }} data={data} t={ct} />
          </div>
        ) : null}
      </div>
    </Panel>
  );
}

function sourceForm(data: HelpEditorData): Form {
  return { title: data.page.title, slug: data.page.slug, sectionId: data.page.sectionId ?? '', kind: data.page.kind, summary: data.page.summary ?? '', tags: data.page.tags.join(', '), body: data.page.body, path: '' };
}

function TranslationHelp({ data, onFill, disabled }: { data: HelpEditorData; onFill: (form: Pick<Form, 'title' | 'summary' | 'tags' | 'body'>, notes: string | null) => void; disabled: boolean }) {
  const t = useTranslator();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const ct = useMemo(() => siteTranslator(data.center.language), [data.center.language]);
  const original = sourceForm(data);
  const translate = () =>
    start(async () => {
      setError(null);
      const result = await translateHelpPageAction(data.center.id, data.page.id, data.language);
      if ('error' in result) setError(result.error);
      else onFill({ title: result.draft.title, summary: result.draft.summary, tags: result.draft.tags.join(', '), body: result.draft.body }, result.draft.notes || null);
    });
  const names = { language: t(`language.${data.language}`), original: t(`language.${data.center.language}`) };
  return (
    <Panel title={t('help.editor.translation.title', names)} icon="globe">
      <div className="stack">
        <p className="small muted">{t('help.editor.translation.lede', names)}</p>
        <div className="row wrap">
          <button type="button" className="btn" disabled={disabled || pending || !data.page.body.trim()} onClick={() => onFill({ title: original.title, summary: original.summary, tags: original.tags, body: original.body }, null)}>
            <Icon name="copy" size={16} />
            {t('help.editor.translation.copy', names)}
          </button>
          <button type="button" className="btn btn-primary" disabled={disabled || pending || !data.page.body.trim()} onClick={translate}>
            <Icon name={pending ? 'refresh' : 'assistant'} size={16} className={pending ? 'spin' : undefined} />
            {pending ? t('help.editor.translation.working') : t('help.editor.translation.claude', names)}
          </button>
        </div>
        <span className="xs faint">{t('help.editor.translation.hint')}</span>
        {error ? <Notice tone="crit">{hasKey(error) ? t(error as MessageKey) : error}</Notice> : null}
        <details className="hc-assist-reference">
          <summary className="small">{t('help.editor.translation.source', names)}</summary>
          <div lang={data.center.language} dir={LANGUAGE_INFO[data.center.language].rtl ? 'rtl' : 'ltr'}>
            <Preview form={original} data={data} t={ct} />
          </div>
        </details>
      </div>
    </Panel>
  );
}

export function HelpEditor({ data }: { data: HelpEditorData }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const base = data.language === data.center.language;
  const translation = base ? null : (data.page.translations.find((item) => item.language === data.language) ?? null);
  const ct = useMemo(() => siteTranslator(data.language), [data.language]);
  const [saved, setSaved] = useState<Form>(() => formOf(data.page, translation, base));
  const [form, setForm] = useState<Form>(() => formOf(data.page, translation, base));
  const [view, setView] = useState<View>('split');
  const [compare, setCompare] = useState(false);
  const [synced, setSynced] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'crit' | 'warn'; text: string } | null>(null);
  const [pending, start] = useTransition();
  const area = useRef<HTMLTextAreaElement>(null);
  const dirty = JSON.stringify(form) !== JSON.stringify(saved);
  const readOnly = !allowed('help.write');
  const back = centerPath(data.project.slug, data.center.id);
  const status = base ? data.page : translation;
  const state = status ? pageState({ live: status.live, changed: status.changed }) : { tone: 'muted' as const, key: 'help.state.missing' as MessageKey };
  const otherPages = data.pages.filter((page) => page.id !== data.page.id);
  const direction = LANGUAGE_INFO[data.language].rtl ? 'rtl' : 'ltr';

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((current) => ({ ...current, [key]: value }));

  const persist = async (): Promise<boolean> => {
    const result = base
      ? await saveHelpPageAction(data.center.id, data.page.id, { title: form.title, slug: form.slug, sectionId: form.sectionId || null, kind: form.kind, summary: form.summary, tags: tagsOf(form.tags), body: form.body, path: form.path.trim() || null })
      : await saveHelpTranslationAction(data.center.id, data.page.id, data.language, { title: form.title, summary: form.summary, tags: tagsOf(form.tags), body: form.body, path: form.path.trim() || null, synced });
    if ('error' in result) {
      setMessage({ tone: 'crit', text: t(result.error as MessageKey) });
      return false;
    }
    setSaved(form);
    setSynced(false);
    return true;
  };

  const save = () =>
    start(async () => {
      if (await persist()) {
        setMessage({ tone: 'ok', text: t('help.editor.saved') });
        router.refresh();
      }
    });

  const publish = (live: boolean) =>
    start(async () => {
      if (live && (dirty || (!base && !translation)) && !(await persist())) return;
      const result = base ? await publishHelpPageAction(data.center.id, data.page.id, live) : await publishHelpTranslationAction(data.center.id, data.page.id, data.language, live);
      if ('error' in result) setMessage({ tone: 'crit', text: t(result.error as MessageKey) });
      else {
        setMessage({ tone: 'ok', text: t(live ? 'help.editor.published' : 'help.editor.unpublished') });
        router.refresh();
      }
    });

  const markSynced = () =>
    start(async () => {
      const result = await markHelpTranslationsSyncedAction(data.center.id, [{ pageId: data.page.id, language: data.language }]);
      if ('error' in result) setMessage({ tone: 'crit', text: t(result.error as MessageKey) });
      else {
        setMessage({ tone: 'ok', text: t('help.editor.markedSynced') });
        router.refresh();
      }
    });

  const insert = (text: string) => {
    const element = area.current;
    const start = element?.selectionStart ?? form.body.length;
    const end = element?.selectionEnd ?? form.body.length;
    const before = form.body.slice(0, start);
    const lead = before && !before.endsWith('\n\n') ? (before.endsWith('\n') ? '\n' : '\n\n') : '';
    const body = `${before}${lead}${text}${form.body.slice(end)}`;
    if (body.length > MAX_BODY) return;
    set('body', body);
    const cursor = before.length + lead.length + text.length;
    requestAnimationFrame(() => {
      area.current?.focus();
      area.current?.setSelectionRange(cursor, cursor);
    });
  };

  return (
    <div className="page">
      <PageHead
        eyebrow={<Trail steps={[{ label: t('nav.help'), href: `/p/${data.project.slug}/help` }, { label: data.center.title, href: back }]} />}
        title={
          <span className="row wrap">
            {form.title || data.page.title || t('help.editor.untitled')}
            <Chip tone={state.tone}>{t(state.key)}</Chip>
            {translation?.status === 'outdated' ? <Chip tone="warn">{t('help.status.outdated')}</Chip> : null}
            {dirty ? <Chip tone="warn">{t('help.editor.unsaved')}</Chip> : null}
          </span>
        }
        lede={status?.publishedAt ? t('help.editor.publishedAt', { at: format.dateTime(status.publishedAt) }) : t('help.editor.neverPublished')}
        actions={
          <>
            {data.liveUrl ? (
              <a href={data.liveUrl} target="_blank" rel="noopener noreferrer" className="btn">
                <Icon name="external" size={16} />
                {t('help.editor.viewLive')}
              </a>
            ) : null}
            {allowed('help.write') ? (
              <>
                <button type="button" className={dirty ? 'btn btn-primary' : 'btn'} disabled={pending || !dirty} onClick={save}>
                  <Icon name={pending ? 'refresh' : 'check'} size={16} className={pending ? 'spin' : undefined} />
                  {t('help.editor.save')}
                </button>
                {allowed('help.publish') && (!status?.live || status.changed || dirty) ? (
                  <button type="button" className="btn btn-primary" disabled={pending || !form.body.trim() || !form.title.trim()} onClick={() => publish(true)}>
                    <Icon name="send" size={16} />
                    {status?.live ? t('help.editor.publishChanges') : t('help.editor.publish')}
                  </button>
                ) : null}
              </>
            ) : null}
          </>
        }
      />
      {!data.center.enabled ? <Notice tone="warn">{t('help.editor.centerOff')}</Notice> : null}
      {data.center.languages.length ? <LanguageTabs data={data} /> : null}
      {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
      {translation?.status === 'outdated' ? (
        <Notice tone="warn">
          <span className="row wrap">
            <span className="grow">{t('help.editor.outdated', { original: t(`language.${data.center.language}`) })}</span>
            {allowed('help.translate') ? (
              <button type="button" className="btn btn-sm" disabled={pending || dirty} onClick={markSynced}>
                <Icon name="check" size={14} />
                {t('help.editor.markSynced')}
              </button>
            ) : null}
          </span>
        </Notice>
      ) : null}
      {!base && allowed('help.translate') ? (
        <TranslationHelp
          data={data}
          disabled={pending}
          onFill={(text, notes) => {
            setForm((current) => ({ ...current, ...text }));
            setSynced(true);
            setMessage(notes ? { tone: 'warn', text: notes } : null);
          }}
        />
      ) : null}
      <Panel title={t('help.editor.details')} icon="settings">
        <div className="form-grid">
          <div className="field">
            <label htmlFor="help-edit-title">{t('help.field.pageTitle')}</label>
            <input id="help-edit-title" className="input" value={form.title} maxLength={160} disabled={readOnly} lang={data.language} dir={direction} placeholder={base ? undefined : data.page.title} onChange={(event) => set('title', event.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="help-edit-slug">{t('help.field.slug')}</label>
            <input id="help-edit-slug" className="input mono" value={form.slug} maxLength={64} disabled={readOnly || !base} onChange={(event) => set('slug', event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))} />
            {data.page.live && form.slug !== saved.slug ? <span className="hint tone-warn">{t('help.editor.slugChange')}</span> : null}
            {!base ? <span className="hint">{t('help.editor.sharedField')}</span> : null}
          </div>
          <div className="field">
            <label htmlFor="help-edit-section">{t('help.field.section')}</label>
            <SelectBox id="help-edit-section" className="select" value={form.sectionId} disabled={readOnly || !base} onChange={(event) => set('sectionId', event.target.value)}>
              <option value="">{t('help.field.noSection')}</option>
              {data.sections.map((section) => (
                <option key={section.id} value={section.id}>
                  {section.title}
                </option>
              ))}
            </SelectBox>
          </div>
          <div className="field">
            <label htmlFor="help-edit-kind">{t('help.field.kind')}</label>
            <SelectBox id="help-edit-kind" className="select" value={form.kind} disabled={readOnly || !base} onChange={(event) => set('kind', event.target.value as HelpKind)}>
              {HELP_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {t(`help.kind.${kind}`)}
                </option>
              ))}
            </SelectBox>
          </div>
          <div className="field full">
            <label htmlFor="help-edit-summary">{t('help.field.summary')}</label>
            <input id="help-edit-summary" className="input" value={form.summary} maxLength={300} disabled={readOnly} lang={data.language} dir={direction} placeholder={t('help.field.summaryPlaceholder')} onChange={(event) => set('summary', event.target.value)} />
          </div>
          <div className="field full">
            <label htmlFor="help-edit-path">{base ? t('help.field.path') : t('help.field.localPath', { language: t(`language.${data.language}`) })}</label>
            <input id="help-edit-path" className="input mono" value={form.path} maxLength={200} disabled={readOnly} placeholder={base ? form.slug : data.page.path || data.page.slug} onChange={(event) => set('path', event.target.value.toLowerCase().replace(/[^a-z0-9/-]/g, '-'))} />
            <span className="hint">{base ? t('help.field.pathHint') : t('help.field.localPathHint')}</span>
          </div>
          <div className="field full">
            <label htmlFor="help-edit-tags">{t('help.field.tags')}</label>
            <input id="help-edit-tags" className="input" value={form.tags} maxLength={400} disabled={readOnly} placeholder={t('help.field.tagsPlaceholder')} onChange={(event) => set('tags', event.target.value)} />
            <span className="hint">{t('help.field.tagsHint')}</span>
          </div>
        </div>
      </Panel>
      <div className="hc-editor-bar">
        <Segmented<View>
          value={view}
          onChange={setView}
          options={[
            { value: 'split', label: t('help.editor.view.split') },
            { value: 'edit', label: t('help.editor.view.edit') },
            { value: 'preview', label: t('help.editor.view.preview') },
          ]}
        />
        {!base ? (
          <label className="check small">
            <input type="checkbox" checked={compare} onChange={(event) => setCompare(event.target.checked)} />
            {t('help.editor.compare', { original: t(`language.${data.center.language}`) })}
          </label>
        ) : null}
        <span className="xs faint">
          {format.number(form.body.length)} / {format.number(MAX_BODY)}
        </span>
      </div>
      <div className={cn('hc-editor', `is-${view}`, compare && !base && 'is-compare')}>
        {compare && !base ? (
          <div lang={data.center.language} dir={LANGUAGE_INFO[data.center.language].rtl ? 'rtl' : 'ltr'} className="hc-preview-wrap hc-compare">
            <div className="hc-compare-head xs faint">
              <Icon name="globe" size={12} />
              {t('help.editor.sourceSide', { original: t(`language.${data.center.language}`) })}
            </div>
            <Preview form={sourceForm(data)} data={data} t={siteTranslator(data.center.language)} />
          </div>
        ) : null}
        {view !== 'preview' ? (
          <div className="hc-editor-source">
            {!readOnly ? (
              <div className="hc-toolbar" role="toolbar" aria-label={t('help.editor.toolbar')}>
                {snippets(ct).map((snippet) => (
                  <button key={snippet.key} type="button" className="btn btn-sm btn-ghost" onClick={() => insert(snippet.text)} title={t(snippet.label)}>
                    <Icon name={snippet.icon} size={14} />
                    <span>{t(snippet.label)}</span>
                  </button>
                ))}
                {otherPages.length ? (
                  <SelectBox
                    className="select hc-toolbar-select"
                    value=""
                    aria-label={t('help.editor.insert.link')}
                    onChange={(event) => {
                      const target = otherPages.find((page) => page.id === event.target.value);
                      if (target) insert(`[${target.title}](${target.slug})`);
                    }}
                  >
                    <option value="">{t('help.editor.insert.link')}</option>
                    {otherPages.map((page) => (
                      <option key={page.id} value={page.id}>
                        {page.title}
                      </option>
                    ))}
                  </SelectBox>
                ) : null}
              </div>
            ) : null}
            <textarea
              ref={area}
              lang={data.language}
              dir={direction}
              className="textarea mono hc-source"
              value={form.body}
              maxLength={MAX_BODY}
              disabled={readOnly}
              spellCheck
              placeholder={t('help.editor.bodyPlaceholder')}
              aria-label={t('help.editor.body')}
              onChange={(event) => set('body', event.target.value)}
              onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
                  event.preventDefault();
                  if (dirty && !pending) save();
                }
              }}
            />
          </div>
        ) : null}
        {view !== 'edit' && !(compare && !base && view === 'split') ? (
          <div lang={data.language} dir={direction} className="hc-preview-wrap">
            <Preview form={form} data={data} t={ct} />
          </div>
        ) : null}
      </div>
      {allowed('help.claude') ? <ClaudeAssist data={data} form={form} onApply={(draft) => setForm((current) => ({ ...current, title: draft.title, summary: draft.summary, tags: draft.tags.join(', '), body: draft.body }))} /> : null}
      {allowed('help.publish') ? (
        <div className="row wrap">
          {status?.live ? (
            <ConfirmButton
              label={t('help.editor.unpublish')}
              title={t('help.editor.unpublishTitle')}
              body={t('help.editor.unpublishBody')}
              confirmLabel={t('help.editor.unpublish')}
              icon="eyeOff"
              onConfirm={() => publish(false)}
            />
          ) : null}
          <span className="grow" />
          {base ? (
            <ConfirmButton
              label={t('help.editor.delete')}
              title={t('help.editor.deleteTitle', { title: data.page.title })}
              body={t('help.editor.deleteBody')}
              confirmLabel={t('common.delete')}
              variant="danger"
              icon="trash"
              onConfirm={async () => {
                const result = await deleteHelpPageAction(data.center.id, data.page.id);
                if ('error' in result) setMessage({ tone: 'crit', text: t(result.error as MessageKey) });
                else {
                  router.push(back);
                  router.refresh();
                }
              }}
            />
          ) : translation ? (
            <ConfirmButton
              label={t('help.editor.translation.delete')}
              title={t('help.editor.translation.deleteTitle', { language: t(`language.${data.language}`) })}
              body={t('help.editor.translation.deleteBody')}
              confirmLabel={t('common.delete')}
              variant="danger"
              icon="trash"
              onConfirm={async () => {
                const result = await deleteHelpTranslationAction(data.center.id, data.page.id, data.language);
                if ('error' in result) setMessage({ tone: 'crit', text: t(result.error as MessageKey) });
                else {
                  router.push(pagePath(data.project.slug, data.center.id, data.page.id));
                  router.refresh();
                }
              }}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
