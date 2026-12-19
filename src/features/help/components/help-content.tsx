import type { ReactNode } from 'react';
import type { CalloutTone, HelpBlock } from '@/core/help/content';
import { errorId, pageReference, safeHref } from '@/core/help/content';
import type { Translator } from '@/shared/i18n/translate';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { CopyButton } from '@/shared/ui/interactive';
import { HelpTabs } from './help-tabs';

export interface HelpLinks {
  page: (slug: string, anchor: string) => string | null;
  brokenTitle?: string;
}

const TONE_ICON: Record<CalloutTone, IconName> = { note: 'bookmark', tip: 'zap', info: 'info', warning: 'alert', danger: 'alert' };

const INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+?\*\*)|(!?\[[^\]\n]+\]\([^)\s]+\))|(\*[^*\s][^*\n]*?\*)/g;

function link(text: string, target: string, links: HelpLinks, key: string): ReactNode {
  const kind = safeHref(target);
  const label = inline(text, links, `${key}-l`);
  if (kind === 'external')
    return (
      <a key={key} href={target} target="_blank" rel="noopener noreferrer nofollow">
        {label}
      </a>
    );
  if (kind === 'anchor')
    return (
      <a key={key} href={target}>
        {label}
      </a>
    );
  const reference = kind === 'page' ? pageReference(target) : null;
  const href = reference ? links.page(reference.slug, reference.anchor) : null;
  if (href)
    return (
      <a key={key} href={href}>
        {label}
      </a>
    );
  return links.brokenTitle ? (
    <span key={key} className="hc-broken" title={links.brokenTitle}>
      {label}
    </span>
  ) : (
    <span key={key}>{label}</span>
  );
}

export function inline(text: string, links: HelpLinks, key = 'i'): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let index = 0;
  for (const match of text.matchAll(INLINE)) {
    const at = match.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    const token = match[0];
    const id = `${key}-${index++}`;
    if (match[1]) out.push(<code key={id}>{token.slice(1, -1)}</code>);
    else if (match[2]) out.push(<strong key={id}>{inline(token.slice(2, -2), links, id)}</strong>);
    else if (match[3]) {
      const parsed = /^(!?)\[([^\]]+)\]\(([^)\s]+)\)$/.exec(token);
      if (parsed?.[1]) out.push(parsed[3].startsWith('https://') ? (
          <picture key={id} className="hc-inline-image">
            <img src={parsed[3]} alt={parsed[2]} loading="lazy" />
          </picture>
        ) : parsed[2]);
      else if (parsed) out.push(link(parsed[2], parsed[3], links, id));
      else out.push(token);
    } else if (match[4]) out.push(<em key={id}>{inline(token.slice(1, -1), links, id)}</em>);
    last = at + token.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function Heading({ level, id, children }: { level: 2 | 3 | 4; id: string; children: ReactNode }) {
  const content = (
    <>
      {children}
      <a className="hc-anchor" href={`#${id}`} aria-hidden="true" tabIndex={-1}>
        #
      </a>
    </>
  );
  if (level === 2)
    return (
      <h2 id={id} className="hc-h2">
        {content}
      </h2>
    );
  if (level === 3)
    return (
      <h3 id={id} className="hc-h3">
        {content}
      </h3>
    );
  return (
    <h4 id={id} className="hc-h4">
      {content}
    </h4>
  );
}

function Block({ block, t, links, path }: { block: HelpBlock; t: Translator; links: HelpLinks; path: string }) {
  switch (block.kind) {
    case 'heading':
      return (
        <Heading level={block.level} id={block.id}>
          {inline(block.text, links, path)}
        </Heading>
      );
    case 'paragraph':
      return <p>{inline(block.text, links, path)}</p>;
    case 'list': {
      const items = block.items.map((item, index) => <li key={index}>{inline(item, links, `${path}-${index}`)}</li>);
      return block.ordered ? <ol>{items}</ol> : <ul>{items}</ul>;
    }
    case 'code':
      return (
        <div className="hc-code" dir="ltr">
          <div className="hc-code-head">
            <span className="mono xs">{block.lang || t('help.render.code')}</span>
            <CopyButton text={block.code} />
          </div>
          <pre>
            <code>{block.code}</code>
          </pre>
        </div>
      );
    case 'table':
      return (
        <div className="hc-table">
          <table>
            {block.head.length ? (
              <thead>
                <tr>
                  {block.head.map((cell, index) => (
                    <th key={index}>{inline(cell, links, `${path}-h${index}`)}</th>
                  ))}
                </tr>
              </thead>
            ) : null}
            <tbody>
              {block.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((cell, index) => (
                    <td key={index}>{inline(cell, links, `${path}-${rowIndex}-${index}`)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'quote':
      return <blockquote className="hc-quote">{inline(block.text, links, path)}</blockquote>;
    case 'image':
      return (
        <figure className="hc-figure">
          <picture>
            <img src={block.src} alt={block.alt} loading="lazy" />
          </picture>
          {block.alt ? <figcaption>{block.alt}</figcaption> : null}
        </figure>
      );
    case 'divider':
      return <hr className="hc-divider" />;
    case 'callout':
      return (
        <aside className={`hc-callout tone-${block.tone}`}>
          <Icon name={TONE_ICON[block.tone]} size={16} className="hc-callout-icon" />
          <div className="hc-callout-body">
            <div className="hc-callout-title">{block.title ? inline(block.title, links, `${path}-t`) : t(`help.render.tone.${block.tone}`)}</div>
            <HelpBlocks blocks={block.blocks} t={t} links={links} path={path} />
          </div>
        </aside>
      );
    case 'steps':
      return (
        <ol className="hc-steps">
          {block.steps.map((step, index) => (
            <li key={index} className="hc-step">
              <span className="hc-step-number" aria-hidden="true">
                {index + 1}
              </span>
              <div className="hc-step-body">
                {step.title ? <div className="hc-step-title">{inline(step.title, links, `${path}-${index}`)}</div> : null}
                <HelpBlocks blocks={step.blocks} t={t} links={links} path={`${path}-${index}`} />
              </div>
            </li>
          ))}
        </ol>
      );
    case 'faq':
      return (
        <details className="hc-faq">
          <summary>
            <span className="grow">{inline(block.question, links, `${path}-q`)}</span>
            <Icon name="chevron" size={14} className="hc-faq-chevron" />
          </summary>
          <div className="hc-faq-body">
            <HelpBlocks blocks={block.blocks} t={t} links={links} path={path} />
          </div>
        </details>
      );
    case 'tabs':
      return <HelpTabs tabs={block.tabs.map((tab, index) => ({ title: tab.title, content: <HelpBlocks blocks={tab.blocks} t={t} links={links} path={`${path}-${index}`} /> }))} />;
    case 'cards':
      return (
        <div className="hc-cards">
          {block.cards.map((card, index) => {
            const kind = card.href ? safeHref(card.href) : null;
            const reference = kind === 'page' && card.href ? pageReference(card.href) : null;
            const href = kind === 'external' || kind === 'anchor' ? card.href : reference ? links.page(reference.slug, reference.anchor) : null;
            const broken = Boolean(reference && !href && links.brokenTitle);
            const body = (
              <>
                <span className="hc-card-title">
                  {inline(card.title, links, `${path}-${index}`)}
                  {href ? <Icon name="chevron" size={13} /> : null}
                </span>
                {card.text ? <span className="hc-card-text">{inline(card.text, links, `${path}-${index}-t`)}</span> : null}
              </>
            );
            return href ? (
              <a key={index} className="hc-card" href={href} {...(kind === 'external' ? { target: '_blank', rel: 'noopener noreferrer nofollow' } : {})}>
                {body}
              </a>
            ) : (
              <div key={index} className={broken ? 'hc-card is-static is-broken' : 'hc-card is-static'} title={broken ? links.brokenTitle : undefined}>
                {body}
              </div>
            );
          })}
        </div>
      );
    case 'error':
      return (
        <section className="hc-error" id={errorId(block.code)}>
          <header className="hc-error-head">
            <code className="hc-error-code">{block.code}</code>
            {block.title ? <span className="hc-error-title">{inline(block.title, links, `${path}-t`)}</span> : null}
            <a className="hc-anchor" href={`#${errorId(block.code)}`} aria-hidden="true" tabIndex={-1}>
              #
            </a>
          </header>
          <div className="hc-error-body">
            <HelpBlocks blocks={block.blocks} t={t} links={links} path={path} />
          </div>
        </section>
      );
  }
}

export function HelpBlocks({ blocks, t, links, path = 'b' }: { blocks: readonly HelpBlock[]; t: Translator; links: HelpLinks; path?: string }) {
  return (
    <>
      {blocks.map((block, index) => (
        <Block key={`${path}-${index}`} block={block} t={t} links={links} path={`${path}-${index}`} />
      ))}
    </>
  );
}

export function HelpArticle({ blocks, t, links }: { blocks: readonly HelpBlock[]; t: Translator; links: HelpLinks }) {
  return (
    <div className="hc-prose">
      <HelpBlocks blocks={blocks} t={t} links={links} />
    </div>
  );
}
