import Link from 'next/link';
import type { ReactNode } from 'react';
import { blockText, heroHasSearch, linkKind, linkLabel, ownText, pickPages, visibleBlocks } from '@/core/help-design/blocks';
import { designClasses, designCss } from '@/core/help-design/css';
import type { Block } from '@/core/help-design/model';
import { articleCount, designSiteText } from '@/core/help-design/site-text';
import type { HelpLanguage } from '@/core/help/model';
import { KIND_ICON } from '@/core/help/model';
import type { HelpBlock, TocEntry } from '@/core/help/content';
import { parseHelp } from '@/core/help/content';
import type { HelpTarget } from '@/core/help/routing';
import { highlight } from '@/core/help/search';
import { LANGUAGE_INFO } from '@/core/languages/model';
import type { HelpHit, PublicHelp, PublicHelpPage, PublicHelpSection } from '@/services/help/public';
import type { Translator } from '@/shared/i18n/translate';
import { withBasePath } from '@/shared/lib/base-path';
import { cn } from '@/shared/lib/cn';
import { Icon } from '@/shared/ui/icons';
import type { HelpLinks } from './help-content';
import { HelpArticle } from './help-content';
import { HelpModeToggle } from './help-mode';
import { languageLabel } from '../site-text';

export interface SiteLinks {
  home: string;
  search: string;
  searchFor: (query: string) => string;
  page: (slug: string, anchor?: string) => string;
  section: (slug: string) => string;
  language: (code: HelpLanguage, target: HelpTarget) => string;
  sectionPages: boolean;
}

function currentPage(current: HelpTarget): string | null {
  return current.kind === 'page' ? current.page : null;
}

export function directionOf(language: HelpLanguage): 'rtl' | 'ltr' {
  return LANGUAGE_INFO[language].rtl ? 'rtl' : 'ltr';
}

export function contentLinks(help: PublicHelp, links: SiteLinks): HelpLinks {
  const known = new Set([...help.sections.flatMap((section) => section.pages), ...help.loose].map((page) => page.slug));
  return { page: (slug, anchor) => (known.has(slug) ? withBasePath(links.page(slug, anchor || undefined)) : null) };
}

function dateText(at: number, language: HelpLanguage): string {
  return new Intl.DateTimeFormat(LANGUAGE_INFO[language].locale, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(at));
}

function Languages({ help, links, t, current }: { help: PublicHelp; links: SiteLinks; t: Translator; current: HelpTarget }) {
  if (help.languages.length < 2) return null;
  return (
    <details className="hc-lang">
      <summary aria-label={t('help.site.language')}>
        <Icon name="globe" size={14} />
        <span>{LANGUAGE_INFO[help.language].native}</span>
      </summary>
      <ul className="hc-lang-menu">
        {help.languages.map((code) => {
          return (
            <li key={code}>
              <a href={withBasePath(links.language(code, current.kind === 'search' ? { kind: 'home' } : current))} hrefLang={code} lang={code} dir={directionOf(code)} className={code === help.language ? 'is-on' : undefined} aria-current={code === help.language ? 'true' : undefined}>
                <span>{LANGUAGE_INFO[code].native}</span>
                <span className="hc-lang-code">{code}</span>
              </a>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

function SearchForm({ links, t, query = '', large = false }: { links: SiteLinks; t: Translator; query?: string; large?: boolean }) {
  return (
    <form className={cn('hc-search', large && 'is-large')} action={withBasePath(links.search)} method="get" role="search">
      <Icon name="search" size={large ? 18 : 15} className="hc-search-icon" />
      <input name="q" type="search" defaultValue={query} placeholder={t('help.site.searchPlaceholder')} aria-label={t('help.site.searchPlaceholder')} maxLength={200} autoComplete="off" />
      {large ? (
        <button type="submit" className="btn btn-primary hc-btn">
          {t('help.site.search')}
        </button>
      ) : null}
    </form>
  );
}

function Nav({ help, links, current }: { help: PublicHelp; links: SiteLinks; current: string | null }) {
  const item = (page: PublicHelpPage) => (
    <li key={page.slug}>
      <Link href={links.page(page.slug)} className={cn('hc-nav-link', current === page.slug && 'is-on')} aria-current={current === page.slug ? 'page' : undefined}>
        <bdi>{page.title}</bdi>
      </Link>
    </li>
  );
  return (
    <nav className="hc-nav">
      {help.sections.map((section) => (
        <div key={section.id} className="hc-nav-group">
          <div className="hc-nav-title">
            {section.icon ? <Icon name={section.icon} size={14} /> : null}
            {links.sectionPages ? (
              <Link href={links.section(section.slug)}>
                <bdi>{section.title}</bdi>
              </Link>
            ) : (
              <bdi>{section.title}</bdi>
            )}
          </div>
          <ul>{section.pages.map(item)}</ul>
        </div>
      ))}
      {help.loose.length ? (
        <div className="hc-nav-group">
          <ul>{help.loose.map(item)}</ul>
        </div>
      ) : null}
    </nav>
  );
}

const SYSTEM_THEME = `try{var e=document.documentElement;e.dataset.themeChoice='system';e.dataset.theme=window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'}catch(_){}`;

export function HelpTheme() {
  return <script dangerouslySetInnerHTML={{ __html: SYSTEM_THEME }} />;
}

const DESIGN_MODE = `(function(){try{var s=document.currentScript,r=s&&s.parentElement;if(!r)return;var d=r.getAttribute('data-hc-default'),m=d;if(d==='auto'){var v=null;try{v=localStorage.getItem('wizmoni.hc-mode')}catch(_){}if(v==='light'||v==='dark'){r.setAttribute('data-hc-mode',v);m=v}else{m=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'}}var e=document.documentElement;e.dataset.theme=m}catch(_){}})()`;

export interface FramePreview {
  mode: 'light' | 'dark' | null;
}

export function designScope(help: Pick<PublicHelp, 'slug'>, preview: FramePreview | null = null): string {
  return `.hc-root[data-hc-scope='${preview ? 'studio' : help.slug}']`;
}

export function HelpFrame({ help, links, t, current, children, preview = null }: { help: PublicHelp; links: SiteLinks; t: Translator; current: HelpTarget; children: ReactNode; preview?: FramePreview | null }) {
  const page = currentPage(current);
  const wide = current.kind === 'home';
  const design = help.design;
  const parts = design.components;
  const contact = help.config.contact;
  const words = designSiteText(help.language);
  return (
    <div
      className={cn('hc-root', 'hc-designed', ...designClasses(design), wide && 'is-home', `hc-mode-${design.mode}`)}
      data-hc-scope={preview ? 'studio' : help.slug}
      data-hc-default={design.mode}
      data-hc-mode={preview?.mode ?? undefined}
      data-hc-preview={preview ? '' : undefined}
      lang={help.language}
      dir={directionOf(help.language)}
      suppressHydrationWarning
    >
      <style dangerouslySetInnerHTML={{ __html: designCss(design, designScope(help, preview)) }} />
      {preview ? null : <script dangerouslySetInnerHTML={{ __html: DESIGN_MODE }} />}
      <header className="hc-top">
        <div className="hc-top-inner">
          <Link href={links.home} className="hc-brand">
            {parts.header.variant !== 'minimal' ? (
              <span className="hc-brand-mark" aria-hidden="true">
                <Icon name="book" size={15} />
              </span>
            ) : null}
            <span className="trunc">{help.title}</span>
          </Link>
          {parts.header.search ? (
            <div className="hc-top-search">
              <SearchForm links={links} t={t} />
            </div>
          ) : (
            <span className="hc-top-spacer" />
          )}
          <div className="hc-top-links">
            {parts.header.languages ? <Languages help={help} links={links} t={t} current={current} /> : null}
            {design.mode === 'auto' ? <HelpModeToggle label={words.theme} /> : null}
            {help.config.links.map((link) => (
              <a key={link.url} href={link.url} className="hc-top-link" target="_blank" rel="noopener noreferrer">
                <bdi>{link.label}</bdi>
              </a>
            ))}
            {contact ? (
              <a href={contact.url} className="btn btn-sm btn-primary hc-btn" target="_blank" rel="noopener noreferrer">
                <bdi>{contact.label}</bdi>
              </a>
            ) : null}
          </div>
        </div>
      </header>
      <div className={cn('hc-body', wide && 'is-wide')}>
        {!wide ? (
          <>
            <details className="hc-mobile-nav">
              <summary>
                <Icon name="menu" size={15} />
                {t('help.site.menu')}
              </summary>
              <Nav help={help} links={links} current={page} />
            </details>
            {parts.article.layout !== 'single' ? (
              <aside className="hc-side">
                <Nav help={help} links={links} current={page} />
              </aside>
            ) : null}
          </>
        ) : null}
        {children}
      </div>
      <footer className="hc-foot">
        <div className="hc-foot-inner">
          <div className="hc-foot-brand">
            <span className="hc-foot-title">{help.title}</span>
            {parts.footer.text ? (
              <span className="hc-foot-text" dir="auto">
                {parts.footer.text}
              </span>
            ) : null}
          </div>
          {help.config.links.length ? (
            <nav className="hc-foot-links">
              {help.config.links.map((link) => (
                <a key={link.url} href={link.url} target="_blank" rel="noopener noreferrer">
                  <bdi>{link.label}</bdi>
                </a>
              ))}
            </nav>
          ) : null}
          {help.updatedAt ? <span className="hc-foot-updated">{t('help.site.updated', { date: dateText(help.updatedAt, help.language) })}</span> : null}
        </div>
      </footer>
    </div>
  );
}

function SectionCard({ help, section, links, t, all = false }: { help: PublicHelp; section: PublicHelpSection; links: SiteLinks; t: Translator; all?: boolean }) {
  const options = help.design.components.sections;
  const cover = !all && (options.variant === 'tiles' || options.variant === 'icons') && section.pages.length ? (links.sectionPages && section.id !== 'other' ? links.section(section.slug) : links.page(section.pages[0].slug)) : null;
  const shown = all ? section.pages : section.pages.slice(0, 6);
  const rest = all ? [] : section.pages.slice(6);
  const item = (page: PublicHelpPage) => (
    <li key={page.slug}>
      <Link href={links.page(page.slug)}>
        <Icon name={KIND_ICON[page.kind]} size={13} />
        <bdi>{page.title}</bdi>
      </Link>
    </li>
  );
  return (
    <section className="hc-section-card" id={`section-${section.slug}`}>
      <header>
        <span className="hc-section-icon" aria-hidden="true">
          <Icon name={section.icon ?? 'book'} size={18} />
        </span>
        <div className="grow">
          <h2>
            {links.sectionPages && !all && section.id !== 'other' ? (
              <Link href={links.section(section.slug)}>
                <bdi>{section.title}</bdi>
              </Link>
            ) : (
              <bdi>{section.title}</bdi>
            )}
          </h2>
          {section.description && (all || options.descriptions) ? <p dir="auto">{section.description}</p> : null}
          {options.counts && !all ? <span className="hc-section-count">{articleCount(help.language, section.pages.length, LANGUAGE_INFO[help.language].locale)}</span> : null}
        </div>
      </header>
      {cover ? <Link href={cover} className="hc-section-cover" aria-label={section.title} tabIndex={-1} /> : null}
      <ul className="hc-section-pages">{shown.map(item)}</ul>
      {rest.length ? (
        <details className="hc-more">
          <summary>{t('help.site.more', { count: rest.length })}</summary>
          <ul className="hc-section-pages">{rest.map(item)}</ul>
        </details>
      ) : null}
    </section>
  );
}

function BlockHead({ title, id }: { title: string; id: string }) {
  if (!title) return null;
  return (
    <h2 className="hc-block-title" id={`${id}-title`} dir="auto">
      {title}
    </h2>
  );
}

function PageList({ help, pages, links, t }: { help: PublicHelp; pages: PublicHelpPage[]; links: SiteLinks; t: Translator }) {
  const excerpts = help.design.components.list.excerpts;
  return (
    <ul className="hc-page-list">
      {pages.map((page) => (
        <li key={page.slug}>
          <Link href={links.page(page.slug)} className="hc-page-item">
            <Icon name={KIND_ICON[page.kind]} size={15} className="hc-page-icon" />
            <span className="hc-page-text">
              <bdi className="hc-page-title">{page.title}</bdi>
              {excerpts && page.summary ? (
                <span className="hc-page-excerpt" dir="auto">
                  {page.summary}
                </span>
              ) : null}
            </span>
            <span className="hc-page-kind">{t(`help.kind.${page.kind}`)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Prose({ help, links, t, text }: { help: PublicHelp; links: SiteLinks; t: Translator; text: string }) {
  return <HelpArticle blocks={parseHelp(text)} t={t} links={contentLinks(help, links)} />;
}

function HomeBlock({ block, help, links, t, withSearch }: { block: Block; help: PublicHelp; links: SiteLinks; t: Translator; withSearch: boolean }) {
  const words = designSiteText(help.language);
  const id = `block-${block.id}`;
  const own = (field: 'title' | 'body') => blockText(block, field, help.language, help.defaultLanguage);
  const titled = (fallback: string) => ownText(block, 'title', help.language) || fallback || ownText(block, 'title', help.defaultLanguage);
  const pages = [...help.sections.flatMap((section) => section.pages), ...help.loose];
  if (block.type === 'hero') {
    const lead = own('body') || help.description;
    return (
      <section className="hc-hero hc-block hc-block-hero" id={id}>
        <div className="hc-hero-text">
          <h1 dir="auto">{own('title') || help.title}</h1>
          {lead ? (
            <p className="hc-lead" dir="auto">
              {lead}
            </p>
          ) : null}
        </div>
        {withSearch ? (
          <div className="hc-hero-search">
            <SearchForm links={links} t={t} large />
          </div>
        ) : null}
      </section>
    );
  }
  if (block.type === 'search')
    return (
      <section className="hc-block hc-block-search" id={id}>
        <BlockHead title={own('title')} id={id} />
        <SearchForm links={links} t={t} large />
      </section>
    );
  if (block.type === 'sections') {
    const empty = !help.sections.length && !help.loose.length;
    const sections = help.sections.slice(0, block.limit);
    const room = help.loose.length && sections.length < block.limit;
    return (
      <section className="hc-block hc-block-sections" id={id}>
        <BlockHead title={own('title')} id={id} />
        {empty ? (
          <p className="hc-empty">{t('help.site.empty')}</p>
        ) : (
          <div className="hc-section-grid">
            {sections.map((section) => (
              <SectionCard key={section.id} help={help} section={section} links={links} t={t} />
            ))}
            {room ? <SectionCard help={help} section={{ id: 'other', slug: 'other', title: t('help.site.other'), description: null, icon: 'layers', pages: help.loose }} links={links} t={t} /> : null}
          </div>
        )}
      </section>
    );
  }
  if (block.type === 'popular' || block.type === 'recent' || block.type === 'faq') {
    const body = block.type === 'faq' ? own('body') : '';
    const picked = body ? [] : pickPages(pages, block.type, block.limit, block.section);
    if (!body && !picked.length) return null;
    return (
      <section className={cn('hc-block', `hc-block-${block.type}`)} id={id}>
        <BlockHead title={titled(words[block.type])} id={id} />
        {body ? <Prose help={help} links={links} t={t} text={body} /> : <PageList help={help} pages={picked} links={links} t={t} />}
      </section>
    );
  }
  if (block.type === 'banner') {
    const title = own('title');
    const body = own('body');
    const link = block.links[0];
    const href = link ? linkHref(help, links, link.url) : null;
    if (!title && !body) return null;
    return (
      <aside className={cn('hc-block', 'hc-banner', `tone-${block.tone}`)} id={id}>
        <Icon name={block.tone === 'warn' ? 'alert' : block.tone === 'ok' ? 'check' : 'info'} size={18} className="hc-banner-icon" />
        <div className="grow">
          {title ? (
            <div className="hc-banner-title" dir="auto">
              {title}
            </div>
          ) : null}
          {body ? <Prose help={help} links={links} t={t} text={body} /> : null}
        </div>
        {link && href ? (
          <a href={href} className="btn btn-sm btn-primary hc-btn" {...(linkKind(link.url) === 'external' ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>
            <bdi>{linkLabel(link, help.language, help.defaultLanguage)}</bdi>
          </a>
        ) : null}
      </aside>
    );
  }
  if (block.type === 'markdown') {
    const body = own('body');
    if (!body && !own('title')) return null;
    return (
      <section className="hc-block hc-block-markdown" id={id}>
        <BlockHead title={own('title')} id={id} />
        {body ? <Prose help={help} links={links} t={t} text={body} /> : null}
      </section>
    );
  }
  if (block.type === 'links') {
    const items = block.links.flatMap((link) => {
      const href = linkHref(help, links, link.url);
      return href ? [{ link, href }] : [];
    });
    if (!items.length) return null;
    return (
      <section className="hc-block hc-block-links" id={id}>
        <BlockHead title={titled(words.links)} id={id} />
        <ul className="hc-link-grid">
          {items.map(({ link, href }, index) => (
            <li key={`${link.url}-${index}`}>
              <a href={href} className="hc-link-card" {...(linkKind(link.url) === 'external' ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>
                <bdi>{linkLabel(link, help.language, help.defaultLanguage)}</bdi>
                <Icon name={linkKind(link.url) === 'external' ? 'external' : 'chevron'} size={14} />
              </a>
            </li>
          ))}
        </ul>
      </section>
    );
  }
  return <Contact help={help} t={t} block={block} />;
}

function linkHref(help: PublicHelp, links: SiteLinks, url: string): string | null {
  const kind = linkKind(url);
  if (kind === 'external' || kind === 'mail') return url.trim();
  if (kind !== 'page') return null;
  const [slug, anchor] = url.trim().split('#');
  return contentLinks(help, links).page(slug, anchor ?? '');
}

export function HelpHome({ help, links, t }: { help: PublicHelp; links: SiteLinks; t: Translator }) {
  const withSearch = heroHasSearch(help.design);
  return (
    <main className="hc-home">
      {visibleBlocks(help.design).map((block) => (
        <HomeBlock key={block.id} block={block} help={help} links={links} t={t} withSearch={withSearch} />
      ))}
    </main>
  );
}

function contactBlock(help: PublicHelp): Block | null {
  return help.design.blocks.find((block) => block.type === 'contact' && block.enabled) ?? null;
}

function Contact({ help, t, block = contactBlock(help) }: { help: PublicHelp; t: Translator; block?: Block | null }) {
  const contact = help.config.contact;
  if (!contact) return null;
  const title = block ? blockText(block, 'title', help.language, help.defaultLanguage) : '';
  const body = block ? blockText(block, 'body', help.language, help.defaultLanguage) : '';
  return (
    <aside className="hc-contact" id={block ? `block-${block.id}` : undefined}>
      <div className="grow">
        <div className="hc-contact-title" dir="auto">
          {title || t('help.site.contactTitle')}
        </div>
        <div className="hc-contact-text" dir="auto">
          {body || t('help.site.contactBody')}
        </div>
      </div>
      <a href={contact.url} className="btn btn-primary hc-btn" target="_blank" rel="noopener noreferrer">
        <bdi>{contact.label}</bdi>
      </a>
    </aside>
  );
}

export function HelpPageView({
  help,
  page,
  blocks,
  toc,
  section,
  previous,
  next,
  links,
  t,
}: {
  help: PublicHelp;
  page: PublicHelpPage;
  blocks: HelpBlock[];
  toc: TocEntry[];
  section: PublicHelpSection | null;
  previous: PublicHelpPage | null;
  next: PublicHelpPage | null;
  links: SiteLinks;
  t: Translator;
}) {
  const parts = help.design.components.article;
  return (
    <>
      <main className="hc-main">
        {parts.breadcrumbs ? (
          <nav className="hc-crumbs" aria-label={t('help.site.breadcrumb')}>
            <Link href={links.home}><bdi>{help.title}</bdi></Link>
            {section ? (
              <>
                <Icon name="chevron" size={12} />
                {links.sectionPages ? (
                  <Link href={links.section(section.slug)}>
                    <bdi>{section.title}</bdi>
                  </Link>
                ) : (
                  <bdi>{section.title}</bdi>
                )}
              </>
            ) : null}
          </nav>
        ) : null}
        {page.language !== help.language ? (
          <p className="hc-fallback" role="note">
            <Icon name="info" size={15} />
            <span>{t('help.site.fallback', { language: languageLabel(help.language, help.language), original: languageLabel(page.language, help.language) })}</span>
          </p>
        ) : null}
        <article className="hc-article" lang={page.language} dir={directionOf(page.language)}>
          <header className="hc-article-head">
            <span className={`hc-kind kind-${page.kind}`}>
              <Icon name={KIND_ICON[page.kind]} size={13} />
              {t(`help.kind.${page.kind}`)}
            </span>
            <h1>{page.title}</h1>
            {page.summary ? <p className="hc-summary">{page.summary}</p> : null}
          </header>
          <HelpArticle blocks={blocks} t={t} links={contentLinks(help, links)} />
          {page.tags.length ? (
            <div className="hc-tags">
              {page.tags.map((tag) => (
                <Link key={tag} href={links.searchFor(tag)} className="hc-tag">
                  {tag}
                </Link>
              ))}
            </div>
          ) : null}
          {parts.updated ? (
            <div className="hc-updated" lang={help.language} dir={directionOf(help.language)}>
              {t('help.site.updated', { date: dateText(page.publishedAt, help.language) })}
            </div>
          ) : null}
        </article>
        {previous || next ? (
          <nav className="hc-pager" aria-label={t('help.site.pager')}>
            {previous ? (
              <Link href={links.page(previous.slug)} className="hc-pager-link">
                <span className="hc-pager-label">{t('help.site.previous')}</span>
                <bdi className="hc-pager-title">{previous.title}</bdi>
              </Link>
            ) : (
              <span />
            )}
            {next ? (
              <Link href={links.page(next.slug)} className="hc-pager-link is-next">
                <span className="hc-pager-label">{t('help.site.next')}</span>
                <bdi className="hc-pager-title">{next.title}</bdi>
              </Link>
            ) : null}
          </nav>
        ) : null}
        <Contact help={help} t={t} />
      </main>
      {parts.toc && toc.length > 1 ? (
        <aside className="hc-toc">
          <div className="hc-toc-title">{t('help.site.onThisPage')}</div>
          <ul>
            {toc.map((entry) => (
              <li key={entry.id} className={entry.level === 3 ? 'is-sub' : undefined}>
                <a href={`#${entry.id}`}><bdi>{entry.text}</bdi></a>
              </li>
            ))}
          </ul>
        </aside>
      ) : null}
    </>
  );
}

function Marked({ text, terms }: { text: string; terms: string[] }) {
  return (
    <>
      {highlight(text, terms).map((part, index) => (part.hit ? <mark key={index}>{part.text}</mark> : <span key={index}>{part.text}</span>))}
    </>
  );
}

export function HelpSearchView({ help, query, terms, hits, links, t }: { help: PublicHelp; query: string; terms: string[]; hits: HelpHit[]; links: SiteLinks; t: Translator }) {
  return (
    <main className="hc-main hc-results">
      <nav className="hc-crumbs" aria-label={t('help.site.breadcrumb')}>
        <Link href={links.home}><bdi>{help.title}</bdi></Link>
        <Icon name="chevron" size={12} />
        <span>{t('help.site.search')}</span>
      </nav>
      <h1>{t('help.site.searchTitle')}</h1>
      <SearchForm links={links} t={t} query={query} large />
      {!terms.length ? (
        <p className="hc-empty">{t('help.site.searchHint')}</p>
      ) : hits.length ? (
        <>
          <p className="hc-count">{t('help.site.results', { count: hits.length, query })}</p>
          <ol className="hc-hits">
            {hits.map((hit) => (
              <li key={hit.page.slug}>
                <Link href={links.page(hit.page.slug)} className="hc-hit">
                  <span className="hc-hit-meta">
                    <Icon name={KIND_ICON[hit.page.kind]} size={13} />
                    {t(`help.kind.${hit.page.kind}`)}
                    {hit.section ? <span>
                        · <bdi>{hit.section}</bdi>
                      </span> : null}
                  </span>
                  <span className="hc-hit-title">
                    <bdi>
                      <Marked text={hit.page.title} terms={terms} />
                    </bdi>
                  </span>
                  {hit.snippet ? (
                    <span className="hc-hit-snippet">
                      <bdi>
                        <Marked text={hit.snippet} terms={terms} />
                      </bdi>
                    </span>
                  ) : null}
                </Link>
              </li>
            ))}
          </ol>
        </>
      ) : (
        <p className="hc-empty">{t('help.site.noResults', { query })}</p>
      )}
      <Contact help={help} t={t} />
    </main>
  );
}

export function HelpSectionView({ help, section, links, t }: { help: PublicHelp; section: PublicHelpSection; links: SiteLinks; t: Translator }) {
  return (
    <main className="hc-main hc-section-page">
      <nav className="hc-crumbs" aria-label={t('help.site.breadcrumb')}>
        <Link href={links.home}>
          <bdi>{help.title}</bdi>
        </Link>
        <Icon name="chevron" size={12} />
        <bdi>{section.title}</bdi>
      </nav>
      <SectionCard help={help} section={section} links={links} t={t} all />
      <Contact help={help} t={t} />
    </main>
  );
}
