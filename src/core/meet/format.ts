import { chunks } from '../slack/format';
import { MEET_CHAT_LIMIT, MEET_SPEECH_LIMIT } from './model';

function inline(line: string): string {
  return line
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (_match, label: string, url: string) => (label === url ? url : `${label} (${url})`))
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/(^|[^*\w])\*(?!\s)([^*\n]+?)\*(?!\w)/g, '$1$2')
    .replace(/(^|[^_\w])_(?!\s)([^_\n]+?)_(?!\w)/g, '$1$2')
    .replace(/~~(.+?)~~/g, '$1');
}

export function toPlain(markdown: string): string {
  const out: string[] = [];
  for (const raw of markdown.replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.trimEnd();
    if (/^\s*```/.test(line)) continue;
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) continue;
    if (/^\s*\|?\s*:?-{3,}/.test(line) && line.includes('-') && /^[\s|:-]+$/.test(line)) continue;
    const heading = /^\s*#{1,6}\s+(.*)$/.exec(line);
    if (heading) {
      out.push(inline(heading[1]));
      continue;
    }
    const bullet = /^(\s*)[-*+]\s+(.*)$/.exec(line);
    if (bullet) {
      out.push(`${bullet[1]}- ${inline(bullet[2])}`);
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      out.push(
        line
          .trim()
          .replace(/^\||\|$/g, '')
          .split('|')
          .map((cell) => inline(cell.trim()))
          .join(' · '),
      );
      continue;
    }
    out.push(inline(line.replace(/^\s*>\s?/, '')));
  }
  return out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function meetChatParts(text: string): string[] {
  return chunks(toPlain(text), MEET_CHAT_LIMIT);
}

export function spokenText(text: string): string {
  const plain = toPlain(text)
    .replace(/\s*\(https?:\/\/[^\s)]+\)/g, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s*\(\s*\)/g, '')
    .replace(/^\s*-\s+/gm, '')
    .replace(/\s*\n+\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (plain.length <= MEET_SPEECH_LIMIT) return plain;
  const cut = plain.slice(0, MEET_SPEECH_LIMIT);
  const stop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
  return (stop > MEET_SPEECH_LIMIT / 2 ? cut.slice(0, stop + 1) : cut).trim();
}
