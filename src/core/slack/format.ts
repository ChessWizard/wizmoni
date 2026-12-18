import type { ActionView } from '../claude/console';
import { APPLY_ACTION, REJECT_ACTION } from './events';

export const SECTION_LIMIT = 2_900;
export const MAX_BLOCKS = 45;

function escape(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function absolute(url: string, baseUrl: string | null): string | null {
  if (/^https?:\/\//i.test(url)) return url;
  if (url.startsWith('/') && baseUrl) return `${baseUrl.replace(/\/+$/, '')}${url}`;
  return null;
}

function inline(line: string, baseUrl: string | null): string {
  const parts = line.split(/(`[^`]+`)/g);
  return parts
    .map((part, index) => {
      if (index % 2 === 1) return part;
      let out = part.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_match, label: string, url: string) => {
        const target = absolute(url.replace(/&amp;/g, '&'), baseUrl);
        return target ? `<${target.replace(/\|/g, '%7C')}|${label}>` : label;
      });
      out = out.replace(/\*\*(.+?)\*\*/g, '\u0001$1\u0001').replace(/__(.+?)__/g, '\u0001$1\u0001');
      out = out.replace(/(^|[^*\w])\*(?!\s)([^*\n]+?)\*(?!\w)/g, '$1_$2_');
      out = out.replace(/~~(.+?)~~/g, '~$1~');
      return out.replace(/\u0001/g, '*');
    })
    .join('');
}

export function toMrkdwn(markdown: string, baseUrl: string | null): string {
  const lines = escape(markdown.replace(/\r\n/g, '\n')).split('\n');
  const out: string[] = [];
  let fence = false;
  let table: string[] = [];
  const flushTable = () => {
    if (!table.length) return;
    out.push('```', ...table.filter((row) => !/^\|?\s*:?-{2,}/.test(row.trim())), '```');
    table = [];
  };
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      flushTable();
      out.push('```');
      fence = !fence;
      continue;
    }
    if (fence) {
      out.push(line);
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      table.push(line.trim());
      continue;
    }
    flushTable();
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
      out.push(`${bullet[1]}• ${inline(bullet[2], baseUrl)}`);
      continue;
    }
    out.push(inline(line, baseUrl));
  }
  flushTable();
  if (fence) out.push('```');
  return out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function chunks(text: string, limit = SECTION_LIMIT): string[] {
  const out: string[] = [];
  let current = '';
  const push = () => {
    if (current.trim()) out.push(current.trim());
    current = '';
  };
  for (const paragraph of text.split(/\n\n/)) {
    const piece = current ? `${current}\n\n${paragraph}` : paragraph;
    if (piece.length <= limit) {
      current = piece;
      continue;
    }
    push();
    if (paragraph.length <= limit) {
      current = paragraph;
      continue;
    }
    let rest = paragraph;
    while (rest.length > limit) {
      const cut = rest.lastIndexOf('\n', limit) > limit / 2 ? rest.lastIndexOf('\n', limit) : rest.lastIndexOf(' ', limit) > limit / 2 ? rest.lastIndexOf(' ', limit) : limit;
      out.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut);
    }
    current = rest;
  }
  push();
  return out;
}

export type Block = Record<string, unknown>;

export function answerBlocks(markdown: string, baseUrl: string | null, footer: string | null = null): { text: string; blocks: Block[] } {
  const body = toMrkdwn(markdown, baseUrl) || '…';
  const sections = chunks(body).slice(0, MAX_BLOCKS);
  const blocks: Block[] = sections.map((section) => ({ type: 'section', text: { type: 'mrkdwn', text: section } }));
  if (footer) blocks.push({ type: 'context', elements: [{ type: 'mrkdwn', text: escape(footer) }] });
  return { text: body.slice(0, 3_000), blocks };
}

export interface ActionLabels {
  kind: string;
  status: string;
  apply: string;
  reject: string;
  open: string;
  more: (count: number) => string;
  note: string | null;
}

function changeLine(change: { field: string; from: string | null; to: string | null }): string {
  const show = (value: string | null) => (value === null || value === '' ? '—' : escape(value.length > 120 ? `${value.slice(0, 117)}…` : value));
  return `• \`${escape(change.field)}\`: ${show(change.from)} → ${show(change.to)}`;
}

export function actionBlocks(action: ActionView, labels: ActionLabels, options: { buttons: boolean; link: string | null }): { text: string; blocks: Block[] } {
  const head = `*${escape(labels.kind)}* · ${escape(action.preview.target)}`;
  const changes = action.preview.changes.slice(0, 10).map(changeLine);
  if (action.preview.changes.length > 10) changes.push(`_${escape(labels.more(action.preview.changes.length - 10))}_`);
  const blocks: Block[] = [{ type: 'section', text: { type: 'mrkdwn', text: [head, action.reason ? `_${escape(action.reason)}_` : '', ...changes].filter(Boolean).join('\n').slice(0, SECTION_LIMIT) } }];
  const elements: Block[] = [];
  if (options.buttons && action.status === 'PENDING') {
    elements.push({ type: 'button', action_id: APPLY_ACTION, style: 'primary', value: action.id, text: { type: 'plain_text', text: labels.apply } });
    elements.push({ type: 'button', action_id: REJECT_ACTION, style: 'danger', value: action.id, text: { type: 'plain_text', text: labels.reject } });
  }
  if (options.link) elements.push({ type: 'button', action_id: 'wizmoni_open', url: options.link, text: { type: 'plain_text', text: labels.open } });
  if (elements.length) blocks.push({ type: 'actions', elements });
  const status = [labels.status, labels.note].filter(Boolean).join(' · ');
  blocks.push({ type: 'context', elements: [{ type: 'mrkdwn', text: escape(status) }] });
  return { text: `${labels.kind} · ${action.preview.target}`, blocks };
}
