'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { HelpIcon, HelpKind, HelpLanguage, LanguageTexts, SectionText } from '@/core/help/model';
import { HELP_ICONS, HELP_KINDS, HELP_LANGUAGES, KIND_ICON, helpSlug } from '@/core/help/model';
import { LANGUAGE_INFO } from '@/core/languages/model';
import type { HelpCenterView, HelpPageRow, HelpSectionView } from '@/services/help/centers';
import { useFormat } from '@/shared/lib/format';
import { useTranslator } from '@/shared/i18n/provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, Modal, Segmented } from '@/shared/ui/interactive';
import { Chip, Empty, Notice, PageHead, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import type { TabNavItem } from '@/shared/ui/tab-nav';
import { TabNav } from '@/shared/ui/tab-nav';
import { deleteHelpSectionAction, moveHelpPageAction, moveHelpSectionAction, publishAllHelpAction, saveHelpCenterAction, saveHelpPageAction, saveHelpSectionAction } from '../actions';
import { pageState } from '../state';
import { HelpClaude } from './help-claude';
import { HelpSettings } from './help-settings';

export type HelpTab = 'pages' | 'claude' | 'settings';

export interface HelpScreenData {
  project: { id: string; slug: string; name: string };
  center: HelpCenterView | null;
  siteUrl: string | null;
  consoleUrl: string | null;
  canOperate: boolean;
  canConfigure: boolean;
}

const TAB_ICON: Record<HelpTab, 'layers' | 'assistant' | 'settings'> = { pages: 'layers', claude: 'assistant', settings: 'settings' };

function Setup({ project, canConfigure }: { project: HelpScreenData['project']; canConfigure: boolean }) {
  const t = useTranslator();
  const router = useRouter();
  const [title, setTitle] = useState(t('help.setup.defaultTitle', { project: project.name }));
  const [slug, setSlug] = useState(project.slug);
  const [language, setLanguage] = useState<HelpLanguage>('tr');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (!canConfigure) return <Empty title={t('help.setup.title')} body={t('help.setup.askAdmin')} />;
  return (
    <Panel title={t('help.setup.title')} icon="book">
      <div className="stack">
        <p className="small muted">{t('help.setup.lede')}</p>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="help-new-title">{t('help.field.title')}</label>
            <input id="help-new-title" className="input" value={title} maxLength={120} onChange={(event) => setTitle(event.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="help-new-slug">{t('help.field.slug')}</label>
            <div className="input-group">
              <span className="input-prefix small faint">/help/</span>
              <input id="help-new-slug" className="input" value={slug} maxLength={64} onChange={(event) => setSlug(event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))} />
            </div>
          </div>
          <div className="field">
            <label htmlFor="help-new-language">{t('help.field.language')}</label>
            <SelectBox id="help-new-language" className="select" value={language} onChange={(event) => setLanguage(event.target.value as HelpLanguage)}>
              {HELP_LANGUAGES.map((code) => (
                <option key={code} value={code}>
                  {LANGUAGE_INFO[code].native}
                </option>
              ))}
            </SelectBox>
            <span className="hint">{t('help.setup.languageHint')}</span>
          </div>
        </div>
        {error ? <Notice tone="crit">{t(error as MessageKey)}</Notice> : null}
        <div className="row">
          <button
            type="button"
            className="btn btn-primary"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const result = await saveHelpCenterAction(project.id, { title, slug, language, enabled: false });
                if ('error' in result) setError(result.error);
                else router.refresh();
              })
            }
          >
            <Icon name={pending ? 'refresh' : 'plus'} size={16} className={pending ? 'spin' : undefined} />
            {t('help.setup.create')}
          </button>
        </div>
      </div>
    </Panel>
  );
}

function SectionModal({ projectId, section, languages, onClose }: { projectId: string; section: HelpSectionView | null; languages: HelpLanguage[]; onClose: () => void }) {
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
      const result = await saveHelpSectionAction(projectId, section?.id ?? null, { title, slug: slug || helpSlug(title), description, icon: icon || null, texts: Object.fromEntries(languages.map((code) => [code, texts[code] ?? { title: '', description: '' }])) });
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
      {error ? <Notice tone="crit">{t(error as MessageKey)}</Notice> : null}
    </Modal>
  );
}

function PageModal({ project, sections, initialSection, onClose }: { project: HelpScreenData['project']; sections: HelpSectionView[]; initialSection: string | null; onClose: () => void }) {
  const t = useTranslator();
  const router = useRouter();
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [sectionId, setSectionId] = useState(initialSection ?? sections[0]?.id ?? '');
  const [kind, setKind] = useState<HelpKind>('guide');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const create = () =>
    start(async () => {
      const result = await saveHelpPageAction(project.id, null, { title, slug: slug || helpSlug(title), sectionId: sectionId || null, kind, body: '' });
      if ('error' in result) setError(result.error);
      else router.push(`/p/${project.slug}/help/${result.id}`);
    });
  return (
    <Modal
      open
      onClose={onClose}
      title={t('help.page.new')}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={pending || !title.trim()} onClick={create}>
            <Icon name={pending ? 'refresh' : 'edit'} size={16} className={pending ? 'spin' : undefined} />
            {t('help.page.createAndEdit')}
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
          <span className="label">{t('help.field.kind')}</span>
          <Segmented<HelpKind> value={kind} onChange={setKind} options={HELP_KINDS.map((value) => ({ value, label: t(`help.kind.${value}`) }))} />
          <span className="hint">{t(`help.kind.${kind}Hint`)}</span>
        </div>
      </div>
      {error ? <Notice tone="crit">{t(error as MessageKey)}</Notice> : null}
    </Modal>
  );
}

function LanguageMarks({ project, page, languages }: { project: HelpScreenData['project']; page: HelpPageRow; languages: HelpLanguage[] }) {
  const t = useTranslator();
  if (!languages.length) return null;
  return (
    <span className="hc-lang-marks">
      {languages.map((code) => {
        const found = page.translations.find((item) => item.language === code);
        const state = found ? pageState(found) : null;
        const label = `${t(`language.${code}`)}: ${t(state?.key ?? 'help.state.missing')}`;
        return (
          <Link key={code} href={`/p/${project.slug}/help/${page.id}?lang=${code}`} className="hc-lang-mark" data-state={found ? (found.live ? (found.changed ? 'changed' : 'live') : 'draft') : 'missing'} title={label} aria-label={label}>
            {code.toUpperCase()}
          </Link>
        );
      })}
    </span>
  );
}

function PageRows({ project, pages, canOperate, languages }: { project: HelpScreenData['project']; pages: HelpPageRow[]; canOperate: boolean; languages: HelpLanguage[] }) {
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const [pending, start] = useTransition();
  if (!pages.length) return <p className="small faint">{t('help.section.noPages')}</p>;
  const move = (id: string, direction: -1 | 1) =>
    start(async () => {
      await moveHelpPageAction(project.id, id, direction);
      router.refresh();
    });
  return (
    <ul className="hc-admin-pages">
      {pages.map((page, index) => {
        const state = pageState(page);
        return (
          <li key={page.id} className="hc-admin-page">
            <Icon name={KIND_ICON[page.kind]} size={15} className="faint" />
            <Link href={`/p/${project.slug}/help/${page.id}`} className="hc-admin-page-title">
              <span className="trunc">{page.title}</span>
              <span className="xs faint mono trunc">/{page.slug}</span>
            </Link>
            <span className="hc-admin-page-meta">
              {page.empty ? <Chip tone="muted">{t('help.state.empty')}</Chip> : null}
              <Chip tone={state.tone}>{t(state.key)}</Chip>
              <LanguageMarks project={project} page={page} languages={languages} />
              <span className="xs faint" title={format.dateTime(page.updatedAt)}>
                {format.ago(page.updatedAt)}
              </span>
            </span>
            {canOperate ? (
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
  const t = useTranslator();
  const router = useRouter();
  const [sectionModal, setSectionModal] = useState<HelpSectionView | 'new' | null>(null);
  const [pageModal, setPageModal] = useState<{ section: string | null } | null>(null);
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<{ tone: 'ok' | 'crit'; text: string } | null>(null);
  const { project, canOperate } = data;
  const known = new Set(center.sections.map((section) => section.id));
  const loose = center.pages.filter((page) => !page.sectionId || !known.has(page.sectionId));
  const live = center.pages.filter((page) => page.live).length;
  const changed = center.pages.filter((page) => page.live && page.changed).length;
  const drafts = center.pages.filter((page) => !page.live && !page.empty).length;
  const moveSection = (id: string, direction: -1 | 1) =>
    start(async () => {
      await moveHelpSectionAction(project.id, id, direction);
      router.refresh();
    });

  return (
    <div className="stack">
      {!center.enabled ? <Notice tone="warn">{data.canConfigure ? t('help.notLiveConfigure') : t('help.notLive')}</Notice> : null}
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
        {canOperate ? (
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
                  const result = await publishAllHelpAction(project.id);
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
      {!center.sections.length && !center.pages.length ? (
        <Empty
          title={t('help.emptyTitle')}
          body={t('help.emptyBody')}
          action={
            canOperate ? (
              <div className="row wrap" style={{ justifyContent: 'center' }}>
                <Link href={`/p/${project.slug}/help?tab=claude`} className="btn btn-primary">
                  <Icon name="assistant" size={16} />
                  {t('help.emptyClaude')}
                </Link>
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
            canOperate ? (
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
                    await deleteHelpSectionAction(project.id, section.id);
                    router.refresh();
                  }}
                />
              </>
            ) : undefined
          }
        >
          {section.description ? <p className="small muted" style={{ marginBottom: 8 }}>{section.description}</p> : null}
          <PageRows project={project} pages={center.pages.filter((page) => page.sectionId === section.id)} canOperate={canOperate} languages={center.languages} />
        </Panel>
      ))}
      {loose.length ? (
        <Panel icon="layers" title={t('help.section.loose')}>
          <PageRows project={project} pages={loose} canOperate={canOperate} languages={center.languages} />
        </Panel>
      ) : null}
      {sectionModal ? <SectionModal projectId={project.id} section={sectionModal === 'new' ? null : sectionModal} languages={center.languages} onClose={() => setSectionModal(null)} /> : null}
      {pageModal ? <PageModal project={project} sections={center.sections} initialSection={pageModal.section} onClose={() => setPageModal(null)} /> : null}
    </div>
  );
}

export function HelpScreen({ data, tab }: { data: HelpScreenData; tab: HelpTab }) {
  const t = useTranslator();
  const { project, center } = data;
  const base = `/p/${project.slug}/help`;
  const tabs: HelpTab[] = data.canConfigure ? ['pages', 'claude', 'settings'] : ['pages', 'claude'];
  const items: TabNavItem[] = tabs.map((value) => ({ href: value === 'pages' ? base : `${base}?tab=${value}`, label: t(`help.tab.${value}`), icon: TAB_ICON[value], on: tab === value }));
  const shown = tabs.includes(tab) ? tab : 'pages';
  return (
    <div className="page">
      <PageHead
        title={
          <span className="row wrap">
            {center?.title ?? t('help.title')}
            {center ? <Chip tone={center.enabled ? 'ok' : 'muted'}>{center.enabled ? t('help.public') : t('help.private')}</Chip> : null}
          </span>
        }
        lede={t('help.lede')}
        actions={
          center?.enabled && data.siteUrl ? (
            <a href={data.siteUrl} target="_blank" rel="noopener noreferrer" className="btn">
              <Icon name="external" size={16} />
              {t('help.openSite')}
            </a>
          ) : undefined
        }
      />
      {!center ? (
        <Setup project={project} canConfigure={data.canConfigure} />
      ) : (
        <>
          <TabNav label={t('help.title')} items={items} />
          {shown === 'pages' ? <Pages data={data} center={center} /> : null}
          {shown === 'claude' ? <HelpClaude project={project} center={center} canOperate={data.canOperate} /> : null}
          {shown === 'settings' ? <HelpSettings data={data} center={center} /> : null}
        </>
      )}
    </div>
  );
}
