'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { HelpIcon, HelpKind, HelpLanguage, LanguageTexts, SectionText } from '@/core/help/model';
import { HELP_ICONS, HELP_KINDS, KIND_ICON, helpSlug } from '@/core/help/model';
import { LANGUAGE_INFO } from '@/core/languages/model';
import { useAllowed } from '@/features/access/components/access-provider';
import { AttachField } from '@/features/claude-files/components/attach';
import { useAttachments } from '@/features/claude-files/use-attachments';
import type { HelpCenterView, HelpPageRow, HelpSectionView } from '@/services/help/centers';
import type { HelpStudioData } from '@/services/help/design';
import { useFormat } from '@/shared/lib/format';
import { useTranslator } from '@/shared/i18n/provider';
import { saidText } from '@/shared/i18n/translate';
import type { MessageKey } from '@/shared/i18n/translate';
import { ClaudeTextarea } from '@/shared/ui/claude-text';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, Modal, Segmented } from '@/shared/ui/interactive';
import { Chip, Empty, Notice, PageHead, Panel, Trail } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import type { TabNavItem } from '@/shared/ui/tab-nav';
import { TabNav } from '@/shared/ui/tab-nav';
import { deleteHelpSectionAction, moveHelpPageAction, moveHelpSectionAction, publishAllHelpAction, saveHelpPageAction, saveHelpSectionAction, writeHelpPageAction } from '../actions';
import { STATUS_KEY, pageState } from '../state';
import type { HelpCenterTab } from '../tabs';
import { HELP_CENTER_TABS, centerPath, pagePath, visibleTabs } from '../tabs';
import { HelpClaude } from './help-claude';
import { HelpLanguages } from './help-languages';
import { HelpRouting } from './help-routing';
import { HelpSettings } from './help-settings';
import { HelpStudio } from './help-studio';
import { TranslateProgressView, useTranslationRunner } from './use-translate';

export interface HelpScreenData {
  project: { id: string; slug: string; name: string };
  center: HelpCenterView;
  siteUrl: string | null;
  consoleUrl: string | null;
  studio?: HelpStudioData | null;
}

function SectionModal({ centerId, section, languages, onClose }: { centerId: string; section: HelpSectionView | null; languages: HelpLanguage[]; onClose: () => void }) {
  const t = useTranslator();
  const router = useRouter();
  const [texts, setTexts] = useState<LanguageTexts<SectionText>>(section?.texts ?? {});
  const [title, setTitle] = useState(section?.title ?? '');
  const [slug, setSlug] = useState(section?.slug ?? '');
  const [slugTouched, setSlugTouched] = useState(Boolean(section));
  const [description, setDescription] = useState(section?.description ?? '');
  const [icon, setIcon] = useState<HelpIcon | ''>(section?.icon ?? '');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const save = () =>
    start(async () => {
      const result = await saveHelpSectionAction(centerId, section?.id ?? null, { title, slug: slug || helpSlug(title), description, icon: icon || null, texts: Object.fromEntries(languages.map((code) => [code, texts[code] ?? { title: '', description: '' }])) });
      if ('error' in result) setError(result.error);
      else {
        onClose();
        router.refresh();
      }
    });
  return (
    <Modal
      open
      onClose={onClose}
      title={section ? t('help.section.edit') : t('help.section.new')}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={pending || !title.trim()} onClick={save}>
            <Icon name={pending ? 'refresh' : 'check'} size={16} className={pending ? 'spin' : undefined} />
            {t('common.save')}
          </button>
        </>
      }
    >
      <div className="form-grid">
        <div className="field">
          <label htmlFor="help-section-title">{t('help.field.sectionTitle')}</label>
          <input
            id="help-section-title"
            className="input"
            value={title}
            maxLength={80}
            autoFocus
            onChange={(event) => {
              setTitle(event.target.value);
              if (!slugTouched) setSlug(helpSlug(event.target.value));
            }}
          />
        </div>
        <div className="field">
          <label htmlFor="help-section-slug">{t('help.field.slug')}</label>
          <input
            id="help-section-slug"
            className="input mono"
            value={slug}
            maxLength={64}
            onChange={(event) => {
              setSlugTouched(true);
              setSlug(event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'));
            }}
          />
        </div>
        <div className="field full">
          <label htmlFor="help-section-description">{t('help.field.sectionDescription')}</label>
          <input id="help-section-description" className="input" value={description} maxLength={240} onChange={(event) => setDescription(event.target.value)} />
        </div>
        {languages.length ? (
          <div className="field full">
            <span className="label">{t('help.section.translations')}</span>
            <div className="hc-section-langs">
              {languages.map((code) => {
                const text = texts[code] ?? { title: '', description: '' };
                const dir = LANGUAGE_INFO[code].rtl ? 'rtl' : 'ltr';
                const set = (patch: Partial<SectionText>) => setTexts((current) => ({ ...current, [code]: { ...text, ...patch } }));
                return (
                  <div key={code} className="hc-section-lang">
                    <span className="hc-section-lang-name" lang={code}>
                      {LANGUAGE_INFO[code].native}
                    </span>
                    <input className="input" lang={code} dir={dir} value={text.title} maxLength={80} placeholder={title || t('help.field.sectionTitle')} aria-label={`${t('help.field.sectionTitle')} · ${LANGUAGE_INFO[code].native}`} onChange={(event) => set({ title: event.target.value })} />
                    <input className="input" lang={code} dir={dir} value={text.description} maxLength={240} placeholder={description || t('help.field.sectionDescription')} aria-label={`${t('help.field.sectionDescription')} · ${LANGUAGE_INFO[code].native}`} onChange={(event) => set({ description: event.target.value })} />
                  </div>
                );
              })}
            </div>
            <span className="hint">{t('help.settings.textsHint')}</span>
          </div>
        ) : null}
        <div className="field full">
          <span className="label">{t('help.field.icon')}</span>
          <div className="hc-icon-grid" role="radiogroup" aria-label={t('help.field.icon')}>
            <button type="button" role="radio" aria-checked={icon === ''} className={icon === '' ? 'is-on' : undefined} onClick={() => setIcon('')} title={t('help.field.noIcon')}>
              <Icon name="x" size={15} />
            </button>
            {HELP_ICONS.map((name) => (
              <button key={name} type="button" role="radio" aria-checked={icon === name} className={icon === name ? 'is-on' : undefined} onClick={() => setIcon(name)} title={name}>
                <Icon name={name} size={16} />
              </button>
            ))}
          </div>
        </div>
      </div>
      {error ? <Notice tone="crit">{saidText(t, error)}</Notice> : null}
    </Modal>
  );
}

function PageModal({ project, center, initialSection, onClose, onWritten }: { project: HelpScreenData['project']; center: HelpCenterView; initialSection: string | null; onClose: () => void; onWritten: (pageId: string, title: string, languages: HelpLanguage[]) => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const router = useRouter();
  const sections = center.sections;
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [path, setPath] = useState('');
  const [sectionId, setSectionId] = useState(initialSection ?? sections[0]?.id ?? '');
  const [kind, setKind] = useState<HelpKind>('guide');
  const [withClaude, setWithClaude] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [reference, setReference] = useState('');
  const attachments = useAttachments('help', project.id);
  const [languages, setLanguages] = useState<HelpLanguage[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const create = () =>
    start(async () => {
      setError(null);
      const base = { title, slug: slug || helpSlug(title), sectionId: sectionId || null, kind, path: path.trim() || null };
      if (withClaude) {
        const result = await writeHelpPageAction(center.id, { ...base, prompt, reference, files: attachments.ids });
        if ('error' in result) setError(result.error);
        else onWritten(result.id, title, languages);
        return;
      }
      const result = await saveHelpPageAction(center.id, null, { ...base, body: '' });
      if ('error' in result) setError(result.error);
      else router.push(pagePath(project.slug, center.id, result.id));
    });
  return (
    <Modal
      open
      onClose={onClose}
      title={t('help.page.new')}
      size={withClaude ? 'lg' : 'md'}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={pending || !title.trim() || (withClaude && (attachments.busy || (!prompt.trim() && !reference.trim() && !attachments.ids.length)))} onClick={create}>
            <Icon name={pending ? 'refresh' : withClaude ? 'assistant' : 'edit'} size={16} className={pending ? 'spin' : undefined} />
            {withClaude ? (pending ? t('help.page.writing') : t('help.page.writeWithClaude')) : t('help.page.createAndEdit')}
          </button>
        </>
      }
    >
      <div className="form-grid">
        <div className="field full">
          <label htmlFor="help-page-title">{t('help.field.pageTitle')}</label>
          <input
            id="help-page-title"
            className="input"
            value={title}
            maxLength={160}
            autoFocus
            placeholder={t('help.field.pageTitlePlaceholder')}
            onChange={(event) => {
              setTitle(event.target.value);
              if (!slugTouched) setSlug(helpSlug(event.target.value));
            }}
          />
        </div>
        <div className="field">
          <label htmlFor="help-page-slug">{t('help.field.slug')}</label>
          <input
            id="help-page-slug"
            className="input mono"
            value={slug}
            maxLength={64}
            onChange={(event) => {
              setSlugTouched(true);
              setSlug(event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'));
            }}
          />
        </div>
        <div className="field">
          <label htmlFor="help-page-section">{t('help.field.section')}</label>
          <SelectBox id="help-page-section" className="select" value={sectionId} onChange={(event) => setSectionId(event.target.value)}>
            <option value="">{t('help.field.noSection')}</option>
            {sections.map((section) => (
              <option key={section.id} value={section.id}>
                {section.title}
              </option>
            ))}
          </SelectBox>
        </div>
        <div className="field full">
          <label htmlFor="help-page-path">{t('help.field.path')}</label>
          <input id="help-page-path" className="input mono" value={path} maxLength={200} placeholder={slug || 'getting-started/install'} onChange={(event) => setPath(event.target.value.toLowerCase().replace(/[^a-z0-9/-]/g, '-'))} />
          <span className="hint">{t('help.field.pathHint')}</span>
        </div>
        <div className="field full">
          <span className="label">{t('help.field.kind')}</span>
          <Segmented<HelpKind> value={kind} onChange={setKind} options={HELP_KINDS.map((value) => ({ value, label: t(`help.kind.${value}`) }))} />
          <span className="hint">{t(`help.kind.${kind}Hint`)}</span>
        </div>
        {allowed('help.claude') ? (
          <label className="check full">
            <input type="checkbox" checked={withClaude} onChange={(event) => setWithClaude(event.target.checked)} />
            <Icon name="assistant" size={14} />
            {t('help.page.withClaude')}
          </label>
        ) : null}
        {withClaude ? (
          <>
            <div className="field full">
              <label htmlFor="help-page-prompt">{t('help.claude.prompt')}</label>
              <ClaudeTextarea id="help-page-prompt" className="textarea" rows={4} value={prompt} placeholder={t('help.page.promptPlaceholder')} onChange={(event) => setPrompt(event.target.value)} />
            </div>
            <details className="hc-assist-reference full">
              <summary className="small">{t('help.claude.reference')}</summary>
              <ClaudeTextarea className="textarea mono" rows={5} value={reference} placeholder={t('help.claude.referencePlaceholder')} aria-label={t('help.claude.reference')} onChange={(event) => setReference(event.target.value)} />
            </details>
            <div className="full">
              <AttachField attachments={attachments} disabled={pending} hint={t('help.claude.files')} />
            </div>
            {center.languages.length ? (
              <div className="field full">
                <span className="label">{t('help.page.alsoIn')}</span>
                <div className="bot-langs">
                  {center.languages.map((code) => (
                    <label key={code} className="check">
                      <input type="checkbox" checked={languages.includes(code)} onChange={(event) => setLanguages((current) => (event.target.checked ? [...current, code] : current.filter((item) => item !== code)))} />
                      <span lang={code}>{LANGUAGE_INFO[code].native}</span>
                    </label>
                  ))}
                </div>
                <span className="hint">{t('help.page.alsoInHint')}</span>
              </div>
            ) : null}
          </>
        ) : null}
      </div>
      {error ? <Notice tone="crit">{saidText(t, error)}</Notice> : null}
    </Modal>
  );
}

function LanguageMarks({ project, centerId, page, languages }: { project: HelpScreenData['project']; centerId: string; page: HelpPageRow; languages: HelpLanguage[] }) {
  const t = useTranslator();
  if (!languages.length) return null;
  return (
    <span className="hc-lang-marks">
      {languages.map((code) => {
        const status = page.translations.find((item) => item.language === code)?.status ?? 'missing';
        const label = `${t(`language.${code}`)}: ${t(STATUS_KEY[status])}`;
        return (
          <Link key={code} href={pagePath(project.slug, centerId, page.id, code)} className="hc-lang-mark" data-state={status} title={label} aria-label={label}>
            {code.toUpperCase()}
          </Link>
        );
      })}
    </span>
  );
}

function PageRows({ project, centerId, pages, languages }: { project: HelpScreenData['project']; centerId: string; pages: HelpPageRow[]; languages: HelpLanguage[] }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const [pending, start] = useTransition();
  if (!pages.length) return <p className="small faint">{t('help.section.noPages')}</p>;
  const move = (id: string, direction: -1 | 1) =>
    start(async () => {
      await moveHelpPageAction(centerId, id, direction);
      router.refresh();
    });
  return (
    <ul className="hc-admin-pages">
      {pages.map((page, index) => {
        const state = pageState(page);
        return (
          <li key={page.id} className="hc-admin-page">
            <Icon name={KIND_ICON[page.kind]} size={15} className="faint" />
            <Link href={pagePath(project.slug, centerId, page.id)} className="hc-admin-page-title">
              <span className="trunc">{page.title}</span>
              <span className="xs faint mono trunc">/{page.path ?? page.slug}</span>
            </Link>
            <span className="hc-admin-page-meta">
              {page.empty ? <Chip tone="muted">{t('help.state.empty')}</Chip> : null}
              <Chip tone={state.tone}>{t(state.key)}</Chip>
              <LanguageMarks project={project} centerId={centerId} page={page} languages={languages} />
              <span className="xs faint" title={format.dateTime(page.updatedAt)}>
                {format.ago(page.updatedAt)}
              </span>
            </span>
            {allowed('help.write') ? (
              <span className="hc-admin-move">
                <button type="button" className="btn btn-sm btn-ghost" disabled={pending || index === 0} onClick={() => move(page.id, -1)} aria-label={t('help.moveUp')} title={t('help.moveUp')}>
                  <Icon name="chevron" size={14} style={{ transform: 'rotate(-90deg)' }} />
                </button>
                <button type="button" className="btn btn-sm btn-ghost" disabled={pending || index === pages.length - 1} onClick={() => move(page.id, 1)} aria-label={t('help.moveDown')} title={t('help.moveDown')}>
                  <Icon name="chevron" size={14} style={{ transform: 'rotate(90deg)' }} />
                </button>
              </span>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function Pages({ data, center }: { data: HelpScreenData; center: HelpCenterView }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const router = useRouter();
  const [sectionModal, setSectionModal] = useState<HelpSectionView | 'new' | null>(null);
  const [pageModal, setPageModal] = useState<{ section: string | null } | null>(null);
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<{ tone: 'ok' | 'crit'; text: string } | null>(null);
  const { project } = data;
  const runner = useTranslationRunner(project.slug, center.id);
  const known = new Set(center.sections.map((section) => section.id));
  const loose = center.pages.filter((page) => !page.sectionId || !known.has(page.sectionId));
  const live = center.pages.filter((page) => page.live).length;
  const changed = center.pages.filter((page) => page.live && page.changed).length;
  const drafts = center.pages.filter((page) => !page.live && !page.empty).length;
  const moveSection = (id: string, direction: -1 | 1) =>
    start(async () => {
      await moveHelpSectionAction(center.id, id, direction);
      router.refresh();
    });

  return (
    <div className="stack">
      {!center.enabled ? <Notice tone="warn">{allowed('help.centers') ? t('help.notLiveConfigure') : t('help.notLive')}</Notice> : null}
      <div className="hc-admin-bar">
        <div className="hc-admin-stats">
          <span>
            <b>{center.sections.length}</b> {t('help.stats.sections')}
          </span>
          <span>
            <b>{center.pages.length}</b> {t('help.stats.pages')}
          </span>
          <span>
            <b>{live}</b> {t('help.stats.live')}
          </span>
          {changed ? (
            <span className="tone-warn">
              <b>{changed}</b> {t('help.stats.changed')}
            </span>
          ) : null}
        </div>
        {allowed('help.publish') ? (
          <div className="row wrap">
            {changed + drafts ? (
              <ConfirmButton
                label={t('help.publishAll', { count: changed + drafts })}
                title={t('help.publishAllTitle')}
                body={[drafts ? t('help.publishAllDrafts', { count: drafts }) : null, changed ? t('help.publishAllChanged', { count: changed }) : null, t('help.publishAllSkip')].filter(Boolean).join(' ')}
                confirmLabel={t('help.publishAllConfirm')}
                icon="send"
                small
                onConfirm={async () => {
                  const result = await publishAllHelpAction(center.id);
                  setMessage('error' in result ? { tone: 'crit', text: t(result.error as MessageKey) } : { tone: 'ok', text: t('help.publishedCount', { count: result.count }) });
                  router.refresh();
                }}
              />
            ) : null}
            <button type="button" className="btn btn-sm" onClick={() => setSectionModal('new')}>
              <Icon name="layers" size={14} />
              {t('help.section.new')}
            </button>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => setPageModal({ section: null })}>
              <Icon name="plus" size={14} />
              {t('help.page.new')}
            </button>
          </div>
        ) : null}
      </div>
      {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
      {runner.progress ? <TranslateProgressView progress={runner.progress} onStop={runner.stop} onClose={runner.clear} /> : null}
      {!center.sections.length && !center.pages.length ? (
        <Empty
          title={t('help.emptyTitle')}
          body={t('help.emptyBody')}
          action={
            allowed('help.write') ? (
              <div className="row wrap" style={{ justifyContent: 'center' }}>
                {allowed('help.claude') ? (
                  <Link href={centerPath(project.slug, center.id, 'claude')} className="btn btn-primary">
                    <Icon name="assistant" size={16} />
                    {t('help.emptyClaude')}
                  </Link>
                ) : null}
                <button type="button" className="btn" onClick={() => setSectionModal('new')}>
                  <Icon name="layers" size={16} />
                  {t('help.section.new')}
                </button>
              </div>
            ) : undefined
          }
        />
      ) : null}
      {center.sections.map((section, index) => (
        <Panel
          key={section.id}
          icon={section.icon ?? 'book'}
          title={
            <span className="row wrap" style={{ gap: 8 }}>
              {section.title}
              <span className="xs faint mono">{section.slug}</span>
            </span>
          }
          actions={
            allowed('help.write') ? (
              <>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setPageModal({ section: section.id })} title={t('help.page.newIn')}>
                  <Icon name="plus" size={14} />
                  {t('help.page.add')}
                </button>
                <button type="button" className="btn btn-sm btn-ghost" disabled={pending || index === 0} onClick={() => moveSection(section.id, -1)} aria-label={t('help.moveUp')} title={t('help.moveUp')}>
                  <Icon name="chevron" size={14} style={{ transform: 'rotate(-90deg)' }} />
                </button>
                <button type="button" className="btn btn-sm btn-ghost" disabled={pending || index === center.sections.length - 1} onClick={() => moveSection(section.id, 1)} aria-label={t('help.moveDown')} title={t('help.moveDown')}>
                  <Icon name="chevron" size={14} style={{ transform: 'rotate(90deg)' }} />
                </button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setSectionModal(section)} aria-label={t('common.edit')} title={t('common.edit')}>
                  <Icon name="edit" size={14} />
                </button>
                <ConfirmButton
                  label={<Icon name="trash" size={14} />}
                  title={t('help.section.deleteTitle', { name: section.title })}
                  body={t('help.section.deleteBody')}
                  confirmLabel={t('common.delete')}
                  variant="ghost"
                  small
                  onConfirm={async () => {
                    await deleteHelpSectionAction(center.id, section.id);
                    router.refresh();
                  }}
                />
              </>
            ) : undefined
          }
        >
          {section.description ? <p className="small muted" style={{ marginBottom: 8 }}>{section.description}</p> : null}
          <PageRows project={project} centerId={center.id} pages={center.pages.filter((page) => page.sectionId === section.id)} languages={center.languages} />
        </Panel>
      ))}
      {loose.length ? (
        <Panel icon="layers" title={t('help.section.loose')}>
          <PageRows project={project} centerId={center.id} pages={loose} languages={center.languages} />
        </Panel>
      ) : null}
      {sectionModal ? <SectionModal centerId={center.id} section={sectionModal === 'new' ? null : sectionModal} languages={center.languages} onClose={() => setSectionModal(null)} /> : null}
      {pageModal ? (
        <PageModal
          project={project}
          center={center}
          initialSection={pageModal.section}
          onClose={() => setPageModal(null)}
          onWritten={(pageId, title, languages) => {
            setPageModal(null);
            setMessage({ tone: 'ok', text: t('help.page.written', { title }) });
            router.refresh();
            if (languages.length) void runner.run(languages.map((language) => ({ item: { kind: 'page', pageId }, language, label: title })), false);
          }}
        />
      ) : null}
    </div>
  );
}

export function HelpScreen({ data, tab }: { data: HelpScreenData; tab: HelpCenterTab }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const { project, center } = data;
  const tabs = visibleTabs(allowed);
  const items: TabNavItem[] = HELP_CENTER_TABS.filter((spec) => tabs.includes(spec.key)).map((spec) => ({ href: centerPath(project.slug, center.id, spec.key), label: t(`help.tab.${spec.key}`), icon: spec.icon, on: tab === spec.key }));
  const shown = tabs.includes(tab) ? tab : 'content';
  return (
    <div className="page">
      <PageHead
        eyebrow={<Trail steps={[{ label: t('nav.help'), href: `/p/${project.slug}/help` }]} />}
        title={
          <span className="row wrap">
            {center.title}
            <Chip tone={center.enabled ? 'ok' : 'muted'}>{center.enabled ? t('help.public') : t('help.private')}</Chip>
          </span>
        }
        lede={center.purpose ?? t('help.lede')}
        actions={
          center.enabled && data.siteUrl ? (
            <a href={data.siteUrl} target="_blank" rel="noopener noreferrer" className="btn">
              <Icon name="external" size={16} />
              {t('help.openSite')}
            </a>
          ) : undefined
        }
      />
      <TabNav label={center.title} items={items} />
      {shown === 'content' ? <Pages data={data} center={center} /> : null}
      {shown === 'languages' ? <HelpLanguages project={project} center={center} /> : null}
      {shown === 'routing' ? <HelpRouting data={data} center={center} /> : null}
      {shown === 'claude' ? <HelpClaude project={project} center={center} /> : null}
      {shown === 'design' && data.studio ? <HelpStudio center={center} studio={data.studio} /> : null}
      {shown === 'settings' ? <HelpSettings data={data} center={center} /> : null}
    </div>
  );
}
