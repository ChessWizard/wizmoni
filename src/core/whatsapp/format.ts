import { chunks } from '../slack/format';
import { WHATSAPP_TEXT_LIMIT } from './model';

function absolute(url: string, baseUrl: string | null): string | null {
  if (/^https?:\/\//i.test(url)) return url;
  if (url.startsWith('/') && baseUrl) return `${baseUrl.replace(/\/+$/, '')}${url}`;
  return null;
}

function inline(line: string, baseUrl: string | null): string {
  return line
    .split(/(`[^`]+`)/g)
    .map((part, index) => {
      if (index % 2 === 1) return part;
      let out = part.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_match, label: string, url: string) => {
        const target = absolute(url, baseUrl);
        return target && target !== label ? `${label} (${target})` : label;
      });
      out = out.replace(/\*\*(.+?)\*\*/g, '\u0001$1\u0001').replace(/__(.+?)__/g, '\u0001$1\u0001');
      out = out.replace(/(^|[^*\w])\*(?!\s)([^*\n]+?)\*(?!\w)/g, '$1_$2_');
      out = out.replace(/~~(.+?)~~/g, '~$1~');
      return out.replace(/\u0001/g, '*');
    })
    .join('');
}

export function toWhatsApp(markdown: string, baseUrl: string | null): string {
  const out: string[] = [];
  let fence = false;
  for (const line of markdown.replace(/\r\n/g, '\n').split('\n')) {
    if (/^\s*```/.test(line)) {
      out.push('```');
      fence = !fence;
      continue;
    }
    if (fence) {
      out.push(line);
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      if (/^\s*\|?\s*:?-{2,}/.test(line)) continue;
      const cells = line
        .trim()
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((cell) => inline(cell.trim(), baseUrl))
        .filter(Boolean);
      out.push(cells.join(' · '));
      continue;
    }
    const heading = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) {
      out.push(`*${inline(heading[1], baseUrl).replace(/\*/g, '')}*`);
      continue;
    }
    if (/^\s*(?:-\s*){3,}$|^\s*(?:\*\s*){3,}$|^\s*(?:_\s*){3,}$/.test(line)) {
      out.push('');
      continue;
    }
    const bullet = /^(\s*)[-*+]\s+(.*)$/.exec(line);
    if (bullet) {
      out.push(`${bullet[1]}- ${inline(bullet[2], baseUrl)}`);
      continue;
    }
    out.push(inline(line, baseUrl));
  }
  if (fence) out.push('```');
  return out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function whatsappParts(text: string): string[] {
  return chunks(text, WHATSAPP_TEXT_LIMIT - 96);
}
