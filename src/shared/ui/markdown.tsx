import Link from 'next/link';
import type { ReactNode } from 'react';
import type { IconName } from './icons';
import { Icon } from './icons';
import { isProjectPath } from '@/shared/lib/paths';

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

function inline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  const pattern = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\((https?:\/\/[^)\s]+|\/p\/[^)\s]+)\))/g;
  let last = 0;
  let index = 0;
  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    if (start > last) out.push(text.slice(last, start));
    const token = match[0];
    const key = `${keyBase}-${index++}`;
    if (token.startsWith('`')) out.push(<code key={key}>{token.slice(1, -1)}</code>);
    else if (token.startsWith('**')) out.push(<strong key={key}>{token.slice(2, -2)}</strong>);
    else {
      const label = token.slice(1, token.indexOf(']'));
      const target = match[2];
      if (target.startsWith('/p/')) {
        out.push(
          isProjectPath(target) ? (
            <Link key={key} href={target} className="md-action">
              <Icon name={iconOf(target)} size={13} />
              {label}
            </Link>
          ) : (
            label
          ),
        );
      } else {
        out.push(
          <a key={key} href={target} target="_blank" rel="noreferrer noopener">
            {label}
          </a>,
        );
      }
    }
    last = start + token.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function InlineMarkdown({ text }: { text: string }) {
  return <>{inline(text, 'inline')}</>;
}

export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let index = 0;
  let key = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (line.startsWith('```')) {
      const body: string[] = [];
      index += 1;
      while (index < lines.length && !lines[index].startsWith('```')) body.push(lines[index++]);
      index += 1;
      blocks.push(
        <pre key={key++}>
          <code>{body.join('\n')}</code>
        </pre>,
      );
      continue;
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push(<h3 key={key++}>{inline(heading[2], `h${key}`)}</h3>);
      index += 1;
      continue;
    }
    if (/^\s*[-*]\s+/.test(line) || /^\s*\d+[.)]\s+/.test(line)) {
      const ordered = /^\s*\d+[.)]\s+/.test(line);
      const items: string[] = [];
      while (index < lines.length && (/^\s*[-*]\s+/.test(lines[index]) || /^\s*\d+[.)]\s+/.test(lines[index]))) {
        items.push(lines[index].replace(/^\s*([-*]|\d+[.)])\s+/, ''));
        index += 1;
      }
      const children = items.map((item, itemIndex) => <li key={itemIndex}>{inline(item, `l${key}-${itemIndex}`)}</li>);
      blocks.push(ordered ? <ol key={key++}>{children}</ol> : <ul key={key++}>{children}</ul>);
      continue;
    }
    if (/^\|.*\|\s*$/.test(line)) {
      const rows: string[][] = [];
      while (index < lines.length && /^\|.*\|\s*$/.test(lines[index])) {
        const cells = lines[index].trim().slice(1, -1).split('|').map((cell) => cell.trim());
        if (!cells.every((cell) => /^:?-{2,}:?$/.test(cell))) rows.push(cells);
        index += 1;
      }
      const [head, ...body] = rows;
      blocks.push(
        <div className="table-wrap" key={key++}>
          <table>
            {head ? (
              <thead>
                <tr>
                  {head.map((cell, cellIndex) => (
                    <th key={cellIndex}>{inline(cell, `th${key}-${cellIndex}`)}</th>
                  ))}
                </tr>
              </thead>
            ) : null}
            <tbody>
              {body.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((cell, cellIndex) => (
                    <td key={cellIndex}>{inline(cell, `td${key}-${rowIndex}-${cellIndex}`)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (!line.trim()) {
      index += 1;
      continue;
    }
    const paragraph: string[] = [];
    while (index < lines.length && lines[index].trim() && !lines[index].startsWith('```') && !/^(#{1,4})\s/.test(lines[index]) && !/^\s*([-*]|\d+[.)])\s+/.test(lines[index]) && !/^\|.*\|\s*$/.test(lines[index])) {
      paragraph.push(lines[index]);
      index += 1;
    }
    blocks.push(<p key={key++}>{inline(paragraph.join('\n'), `p${key}`)}</p>);
  }
  return <div className="markdown">{blocks}</div>;
}
