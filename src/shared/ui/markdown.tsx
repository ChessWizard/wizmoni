import Link from 'next/link';
import type { ReactNode } from 'react';
import { memo } from 'react';
import type { Block, Inline, ListItem } from '@/core/markdown/parse';
import { inlineText, parseInline, parseMarkdown } from '@/core/markdown/parse';
import { isPanelPath } from '@/shared/lib/paths';
import type { IconName } from './icons';
import { Icon } from './icons';
import { Fence, NoteBlock } from './rich/fence';
import { TableTools } from './rich/table-tools';

/**
 * A small Markdown reader for assistant answers. It builds React elements and never
 * accepts HTML: headings, lists, fenced code, tables, bold, inline code and http links.
 * Links to paths inside wizmoni (/p/…) become buttons that open the page in place: the
 * assistant uses them to send the engineer to the right logs or Explorer query.
 */
function iconOf(path: string): IconName {
  if (/\/logs(\?|$)/.test(path)) return 'logs';
  if (/\/explorer(\?|$)/.test(path)) return 'search';
  return 'link';
}

const INLINE_IMAGE = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/;

function InlineLink({ href, children }: { href: string; children: ReactNode }) {
  if (isPanelPath(href))
    return (
      <Link href={href} className="md-action">
        <Icon name={iconOf(href)} size={13} />
        {children}
      </Link>
    );
  if (/^(?:https?:\/\/[^\s]+|mailto:[^\s@]+@[^\s@]+)$/.test(href))
    return (
      <a href={href} target="_blank" rel="noreferrer noopener">
        {children}
      </a>
    );
  return <>{children}</>;
}

function InlineNode({ node }: { node: Inline }) {
  switch (node.kind) {
    case 'text':
      return <>{node.text}</>;
    case 'code':
      return <code>{node.text}</code>;
    case 'strong':
      return (
        <strong>
          <InlineNodes nodes={node.children} />
        </strong>
      );
    case 'em':
      return (
        <em>
          <InlineNodes nodes={node.children} />
        </em>
      );
    case 'del':
      return (
        <del>
          <InlineNodes nodes={node.children} />
        </del>
      );
    case 'break':
      return <br />;
    case 'link':
      return (
        <InlineLink href={node.href}>
          <InlineNodes nodes={node.children} />
        </InlineLink>
      );
    case 'image':
      if (INLINE_IMAGE.test(node.src))
        // eslint-disable-next-line @next/next/no-img-element
        return <img className="md-image" src={node.src} alt={node.alt} />;
      return <InlineLink href={node.src}>{node.alt || node.src}</InlineLink>;
  }
}

function InlineNodes({ nodes }: { nodes: readonly Inline[] }) {
  return (
    <>
      {nodes.map((node, index) => (
        <InlineNode key={index} node={node} />
      ))}
    </>
  );
}

function Item({ item, loose, streaming }: { item: ListItem; loose: boolean; streaming: boolean }) {
  const [first, ...rest] = item.blocks;
  const inline = !loose && first?.kind === 'paragraph';
  return (
    <li className={item.checked === null ? undefined : 'md-task'}>
      {item.checked === null ? null : (
        <span className={item.checked ? 'md-check is-on' : 'md-check'} role="img" aria-label={item.checked ? '✓' : '○'}>
          {item.checked ? <Icon name="check" size={11} /> : null}
        </span>
      )}
      {inline ? <InlineNodes nodes={first.children} /> : null}
      <Blocks blocks={inline ? rest : item.blocks} streaming={streaming} />
    </li>
  );
}

function BlockNode({ block, streaming }: { block: Block; streaming: boolean }) {
  switch (block.kind) {
    case 'heading': {
      const Tag = block.level <= 2 ? 'h3' : block.level === 3 ? 'h4' : 'h5';
      return (
        <Tag className={`md-h${Math.min(4, block.level)}`}>
          <InlineNodes nodes={block.children} />
        </Tag>
      );
    }
    case 'paragraph':
      return (
        <p>
          <InlineNodes nodes={block.children} />
        </p>
      );
    case 'rule':
      return <hr />;
    case 'quote':
      return block.tone ? (
        <NoteBlock tone={block.tone}>
          <Blocks blocks={block.blocks} streaming={streaming} />
        </NoteBlock>
      ) : (
        <blockquote>
          <Blocks blocks={block.blocks} streaming={streaming} />
        </blockquote>
      );
    case 'list': {
      const items = block.items.map((item, index) => <Item key={index} item={item} loose={block.loose} streaming={streaming} />);
      return block.ordered ? <ol start={block.start}>{items}</ol> : <ul>{items}</ul>;
    }
    case 'table':
      return (
        <div className="md-table">
          {streaming ? null : <TableTools head={block.head} rows={block.rows} />}
          <div className="table-wrap" tabIndex={0}>
            <table>
              {block.head.some((cell) => inlineText(cell).trim()) ? (
                <thead>
                  <tr>
                    {block.head.map((cell, index) => (
                      <th key={index} style={{ textAlign: block.align[index] ?? undefined }}>
                        <InlineNodes nodes={cell} />
                      </th>
                    ))}
                  </tr>
                </thead>
              ) : null}
              <tbody>
                {block.rows.map((row, rowIndex) => (
                  <tr key={rowIndex}>
                    {row.map((cell, index) => (
                      <td key={index} style={{ textAlign: block.align[index] ?? undefined }}>
                        <InlineNodes nodes={cell} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      );
    case 'code':
      return <Fence lang={block.lang} code={block.code} closed={block.closed} streaming={streaming} />;
  }
}

function Blocks({ blocks, streaming }: { blocks: readonly Block[]; streaming: boolean }) {
  return (
    <>
      {blocks.map((block, index) => (
        <BlockNode key={index} block={block} streaming={streaming} />
      ))}
    </>
  );
}

export function InlineMarkdown({ text }: { text: string }) {
  return <InlineNodes nodes={parseInline(text)} />;
}

export const Markdown = memo(function Markdown({ text, streaming = false }: { text: string; streaming?: boolean }) {
  return (
    <div className="markdown">
      <Blocks blocks={parseMarkdown(text)} streaming={streaming} />
    </div>
  );
});
