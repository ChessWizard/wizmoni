import Link from 'next/link';
import type { CSSProperties, ReactNode } from 'react';
import type { HelpLanguage } from '@/core/help/model';
import { KIND_ICON } from '@/core/help/model';
import type { HelpBlock, TocEntry } from '@/core/help/content';
import { highlight } from '@/core/help/search';
import { LANGUAGE_INFO } from '@/core/languages/model';
import type { HelpHit, PublicHelp, PublicHelpPage, PublicHelpSection } from '@/services/help/public';
import type { Translator } from '@/shared/i18n/translate';
import { withBasePath } from '@/shared/lib/base-path';
import { cn } from '@/shared/lib/cn';
import { Icon } from '@/shared/ui/icons';
import type { HelpLinks } from './help-content';
import { HelpArticle } from './help-content';
import { languageLabel } from '../site-text';

export interface SitePaths {
  slug: string;
  onDomain: boolean;
  home: string;
  search: string;
  page: (slug: string) => string;
}

export function sitePaths(slug: string, onDomain: boolean, prefix: HelpLanguage | null = null): SitePaths {
  const base = `${onDomain ? '' : `/help/${slug}`}${prefix ? `/${prefix}` : ''}`;
  return { slug, onDomain, home: base || '/', search: `${base}/search`, page: (page) => `${base}/${page}` };
}

export function directionOf(language: HelpLanguage): 'rtl' | 'ltr' {
  return LANGUAGE_INFO[language].rtl ? 'rtl' : 'ltr';
}

export function contentLinks(help: PublicHelp, paths: SitePaths): HelpLinks {
  const known = new Set([...help.sections.flatMap((section) => section.pages), ...help.loose].map((page) => page.slug));
  return { page: (slug, anchor) => (known.has(slug) ? withBasePath(`${paths.page(slug)}${anchor ? `#${anchor}` : ''}`) : null) };
}

function dateText(at: number, language: HelpLanguage): string {
  return new Intl.DateTimeFormat(LANGUAGE_INFO[language].locale, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(at));
}

function Languages({ help, paths, t, current }: { help: PublicHelp; paths: SitePaths; t: Translator; current: string | null }) {
  if (help.languages.length < 2) return null;
  return (
    <details className="hc-lang">
      <summary aria-label={t('help.site.language')}>
        <Icon name="globe" size={14} />
        <span>{LANGUAGE_INFO[help.language].native}</span>
      </summary>
      <ul className="hc-lang-menu">
        {help.languages.map((code) => {
          const target = sitePaths(paths.slug, paths.onDomain, code === help.defaultLanguage ? null : code);
          return (
            <li key={code}>
              <a href={withBasePath(current ? target.page(current) : target.home)} hrefLang={code} lang={code} dir={directionOf(code)} className={code === help.language ? 'is-on' : undefined} aria-current={code === help.language ? 'true' : undefined}>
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

function SearchForm({ paths, t, query = '', large = false }: { paths: SitePaths; t: Translator; query?: string; large?: boolean }) {
  return (
    <form className={cn('hc-search', large && 'is-large')} action={withBasePath(paths.search)} method="get" role="search">
      <Icon name="search" size={large ? 18 : 15} className="hc-search-icon" />
      <input name="q" type="search" defaultValue={query} placeholder={t('help.site.searchPlaceholder')} aria-label={t('help.site.searchPlaceholder')} maxLength={200} autoComplete="off" />
      {large ? (
        <button type="submit" className="btn btn-primary">
          {t('help.site.search')}
        </button>
      ) : null}
    </form>
  );
}

function Nav({ help, paths, current }: { help: PublicHelp; paths: SitePaths; current: string | null }) {
  const item = (page: PublicHelpPage) => (
    <li key={page.slug}>
      <Link href={paths.page(page.slug)} className={cn('hc-nav-link', current === page.slug && 'is-on')} aria-current={current === page.slug ? 'page' : undefined}>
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
            <bdi>{section.title}</bdi>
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

export function HelpFrame({ help, paths, t, current, children }: { help: PublicHelp; paths: SitePaths; t: Translator; current: string | null; children: ReactNode }) {
  const style = help.accent ? ({ '--accent': help.accent, '--accent-2': help.accent, '--accent-soft': `color-mix(in srgb, ${help.accent} 16%, transparent)`, '--accent-glow': `color-mix(in srgb, ${help.accent} 32%, transparent)` } as CSSProperties) : undefined;
  const contact = help.config.contact;
  return (
    <div className={cn('hc-root', current === null && 'is-home')} style={style} lang={help.language} dir={directionOf(help.language)}>
      <header className="hc-top">
        <div className="hc-top-inner">
          <Link href={paths.home} className="hc-brand">
            <span className="hc-brand-mark" aria-hidden="true">
              <Icon name="book" size={15} />
            </span>
            <span className="trunc">{help.title}</span>
          </Link>
          <div className="hc-top-search">
            <SearchForm paths={paths} t={t} />
          </div>
          <div className="hc-top-links">
            <Languages help={help} paths={paths} t={t} current={current} />
            {help.config.links.map((link) => (
              <a key={link.url} href={link.url} className="hc-top-link" target="_blank" rel="noopener noreferrer">
                <bdi>{link.label}</bdi>
              </a>
            ))}
            {contact ? (
              <a href={contact.url} className="btn btn-sm btn-primary" target="_blank" rel="noopener noreferrer">
                <bdi>{contact.label}</bdi>
              </a>
            ) : null}
          </div>
        </div>
      </header>
      <div className={cn('hc-body', current === null && 'is-wide')}>
        {current !== null ? (
          <>
            <details className="hc-mobile-nav">
              <summary>
                <Icon name="menu" size={15} />
                {t('help.site.menu')}
              </summary>
              <Nav help={help} paths={paths} current={current} />
            </details>
            <aside className="hc-side">
              <Nav help={help} paths={paths} current={current} />
            </aside>
          </>
        ) : null}
        {children}
      </div>
      <footer className="hc-foot">
        <span>{help.title}</span>
        {help.config.links.map((link) => (
          <a key={link.url} href={link.url} target="_blank" rel="noopener noreferrer">
            <bdi>{link.label}</bdi>
          </a>
        ))}
        {help.updatedAt ? <span>{t('help.site.updated', { date: dateText(help.updatedAt, help.language) })}</span> : null}
      </footer>
    </div>
  );
}

function SectionCard({ section, paths, t }: { section: PublicHelpSection; paths: SitePaths; t: Translator }) {
  const shown = section.pages.slice(0, 6);
  const rest = section.pages.slice(6);
  const item = (page: PublicHelpPage) => (
    <li key={page.slug}>
      <Link href={paths.page(page.slug)}>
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
            <bdi>{section.title}</bdi>
          </h2>
          {section.description ? <p dir="auto">{section.description}</p> : null}
        </div>
      </header>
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

export function HelpHome({ help, paths, t }: { help: PublicHelp; paths: SitePaths; t: Translator }) {
  const empty = !help.sections.length && !help.loose.length;
  return (
    <main className="hc-home">
      <section className="hc-hero">
        <h1 dir="auto">{help.title}</h1>
        {help.description ? <p className="hc-lead" dir="auto">{help.description}</p> : null}
        <SearchForm paths={paths} t={t} large />
      </section>
      {empty ? (
        <p className="hc-empty">{t('help.site.empty')}</p>
      ) : (
        <div className="hc-section-grid">
          {help.sections.map((section) => (
            <SectionCard key={section.id} section={section} paths={paths} t={t} />
          ))}
          {help.loose.length ? <SectionCard section={{ id: 'other', slug: 'other', title: t('help.site.other'), description: null, icon: 'layers', pages: help.loose }} paths={paths} t={t} /> : null}
        </div>
      )}
    </main>
  );
}

function Contact({ help, t }: { help: PublicHelp; t: Translator }) {
  const contact = help.config.contact;
  if (!contact) return null;
  return (
    <aside className="hc-contact">
      <div className="grow">
        <div className="hc-contact-title">{t('help.site.contactTitle')}</div>
        <div className="hc-contact-text">{t('help.site.contactBody')}</div>
      </div>
      <a href={contact.url} className="btn btn-primary" target="_blank" rel="noopener noreferrer">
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
  paths,
  t,
}: {
  help: PublicHelp;
  page: PublicHelpPage;
  blocks: HelpBlock[];
  toc: TocEntry[];
  section: PublicHelpSection | null;
  previous: PublicHelpPage | null;
  next: PublicHelpPage | null;
  paths: SitePaths;
  t: Translator;
}) {
  return (
    <>
      <main className="hc-main">
        <nav className="hc-crumbs" aria-label={t('help.site.breadcrumb')}>
          <Link href={paths.home}><bdi>{help.title}</bdi></Link>
          {section ? (
            <>
              <Icon name="chevron" size={12} />
              <bdi>{section.title}</bdi>
            </>
          ) : null}
        </nav>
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
          <HelpArticle blocks={blocks} t={t} links={contentLinks(help, paths)} />
          {page.tags.length ? (
            <div className="hc-tags">
              {page.tags.map((tag) => (
                <Link key={tag} href={`${paths.search}?q=${encodeURIComponent(tag)}`} className="hc-tag">
                  {tag}
                </Link>
              ))}
            </div>
          ) : null}
          <div className="hc-updated" lang={help.language} dir={directionOf(help.language)}>
            {t('help.site.updated', { date: dateText(page.publishedAt, help.language) })}
          </div>
        </article>
        {previous || next ? (
          <nav className="hc-pager" aria-label={t('help.site.pager')}>
            {previous ? (
              <Link href={paths.page(previous.slug)} className="hc-pager-link">
                <span className="hc-pager-label">{t('help.site.previous')}</span>
                <bdi className="hc-pager-title">{previous.title}</bdi>
              </Link>
            ) : (
              <span />
            )}
            {next ? (
              <Link href={paths.page(next.slug)} className="hc-pager-link is-next">
                <span className="hc-pager-label">{t('help.site.next')}</span>
                <bdi className="hc-pager-title">{next.title}</bdi>
              </Link>
            ) : null}
          </nav>
        ) : null}
        <Contact help={help} t={t} />
      </main>
      {toc.length > 1 ? (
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

export function HelpSearchView({ help, query, terms, hits, paths, t }: { help: PublicHelp; query: string; terms: string[]; hits: HelpHit[]; paths: SitePaths; t: Translator }) {
  return (
    <main className="hc-main hc-results">
      <nav className="hc-crumbs" aria-label={t('help.site.breadcrumb')}>
        <Link href={paths.home}><bdi>{help.title}</bdi></Link>
        <Icon name="chevron" size={12} />
        <span>{t('help.site.search')}</span>
      </nav>
      <h1>{t('help.site.searchTitle')}</h1>
      <SearchForm paths={paths} t={t} query={query} large />
      {!terms.length ? (
        <p className="hc-empty">{t('help.site.searchHint')}</p>
      ) : hits.length ? (
        <>
          <p className="hc-count">{t('help.site.results', { count: hits.length, query })}</p>
          <ol className="hc-hits">
            {hits.map((hit) => (
              <li key={hit.page.slug}>
                <Link href={paths.page(hit.page.slug)} className="hc-hit">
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
