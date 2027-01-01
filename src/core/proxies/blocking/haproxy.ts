import type { BlockNote, FileChange, FilePlan, ProxyFiles } from './model';
import { FILE_NOTE, OWN_MARK, OWN_NAME, blockedRanges, changeOf, flagValues, folderOf, joinPath, leftovers, lockedProblem, refused } from './model';

export const HAPROXY_LIST = `${OWN_NAME}.lst`;
const MAINS = ['/usr/local/etc/haproxy/haproxy.cfg', '/etc/haproxy/haproxy.cfg'] as const;
const SECTION = /^\s*(global|defaults|frontend|listen|backend|peers|resolvers|userlist|mailers|program|ring|http-errors|cache|fcgi-app|log-forward|log-profile|crt-store|traces|acme|healthcheck)(?=\s|$)\s*(\S*)/;
const RULE = /^\s*(?:http-request deny|tcp-request (?:connection|session) reject) if \{ src .*\} # wizmoni\s*$/;
const PER_LINE = 40;

interface Section {
  kind: string;
  name: string;
  start: number;
  end: number;
}

function bare(line: string): string {
  return line.replace(/(^|[^\\])#.*$/, '$1').trim();
}

export function cleanHaproxy(text: string): string {
  return text
    .split('\n')
    .filter((line) => !RULE.test(line))
    .join('\n');
}

function sectionsOf(lines: readonly string[]): Section[] {
  const out: Section[] = [];
  lines.forEach((line, index) => {
    const match = SECTION.exec(bare(line));
    if (!match) return;
    if (out.length) out[out.length - 1].end = index;
    out.push({ kind: match[1], name: match[2], start: index, end: lines.length });
  });
  return out;
}

export function haproxyLines(addresses: readonly string[]): string {
  return `${FILE_NOTE}\n${blockedRanges(addresses).map((range) => `${range}\n`).join('')}`;
}

export function withHaproxyLines(text: string, sources: readonly string[]): { text: string; entrances: string[] } {
  const lines = cleanHaproxy(text).split('\n');
  const out = [...lines];
  const entrances: string[] = [];
  for (const section of [...sectionsOf(lines)].reverse()) {
    if (section.kind !== 'frontend' && section.kind !== 'listen') continue;
    const own = lines.slice(section.start + 1, section.end);
    const indent = /^\s+/.exec(own.find((line) => bare(line)) ?? '')?.[0] ?? '    ';
    let rewritten = -1;
    own.forEach((line, index) => {
      if (/^http-request\s+set-src\b/.test(bare(line))) rewritten = index;
    });
    const proxied = own.some((line) => /^(bind\b.*\saccept-proxy\b|tcp-request\s+connection\s+expect-proxy\b)/.test(bare(line)));
    const rule = rewritten >= 0 ? 'http-request deny' : proxied ? 'tcp-request session reject' : 'tcp-request connection reject';
    out.splice(section.start + 1 + (rewritten >= 0 ? rewritten + 1 : 0), 0, ...sources.map((from) => `${indent}${rule} if { src ${from} } ${OWN_MARK}`));
    entrances.unshift(section.name);
  }
  return { text: out.join('\n'), entrances };
}

function reloads(command: readonly string[], texts: readonly string[]): boolean {
  if (/(^|\/)docker-entrypoint\.sh$/.test(command[0] ?? '')) return true;
  if (command.some((word) => word === '-W' || word === '-Ws')) return true;
  return texts.some((text) => text.split('\n').some((line) => /^master-worker(\s|$)/.test(bare(line))));
}

/** The list of blocked addresses and the line in every frontend that refuses them before anything else is looked at; `null` takes both away. */
export function planHaproxy(source: ProxyFiles, addresses: readonly string[] | null): FilePlan {
  const given = flagValues(source.command, '-f').map((path) => joinPath('/', path));
  const configs = [...source.files.keys()].filter((path) => path.endsWith('.cfg')).sort();
  const named = given.flatMap((path) => (source.files.has(path) ? [path] : configs.filter((file) => folderOf(file) === path)));
  const files = named.length ? named : MAINS.filter((path) => source.files.has(path)).slice(0, 1);
  if (!files.length) return refused({ key: 'security.place.problem.noMain', params: { file: given[0] ?? MAINS[0] } });
  const texts = files.map((path) => source.files.get(path)!);
  if (!source.restarts && !reloads(source.command, texts)) return refused({ key: 'security.place.problem.haproxyReload', code: { lang: 'haproxy', file: files[0], text: 'global\n    master-worker' } });
  const list = `${folderOf(files[0])}/${HAPROXY_LIST}`;
  const own = addresses && !source.locked(list) ? list : null;
  const ranges = blockedRanges(addresses ?? []);
  const inline = Array.from({ length: Math.ceil(ranges.length / PER_LINE) }, (_, index) => ranges.slice(index * PER_LINE, (index + 1) * PER_LINE).join(' '));
  const edits: FileChange[] = [];
  const entrances: string[] = [];
  files.forEach((path, index) => {
    const edited = withHaproxyLines(texts[index], !addresses ? [] : own ? [`-f ${list}`] : inline);
    entrances.push(...edited.entrances);
    edits.push(...changeOf(source, path, edited.text, false));
  });
  if (!entrances.length) return refused({ key: 'security.place.problem.noFrontend', params: { file: files[0] } });
  const held = edits.find((change) => source.locked(change.path));
  if (held) return refused(lockedProblem(source.locked(held.path)!, held.path));
  const visitor = texts.some((text) => /\bset-src\b|\baccept-proxy\b|\bexpect-proxy\b/.test(text));
  const notes: BlockNote[] = addresses && !visitor ? [{ key: 'security.place.note.haproxyVisitor', code: { lang: 'haproxy', file: files[0], text: 'http-request set-src req.hdr(X-Forwarded-For) if { src YOUR_BALANCER_NETWORK }' } }] : [];
  return {
    problem: null,
    notes,
    changes: [...(own ? changeOf(source, own, haproxyLines(addresses ?? []), true) : []), ...edits, ...leftovers(source, HAPROXY_LIST, own)],
    own: own ? [own] : [],
    test: ['haproxy', '-c', ...(given.length ? given : files).flatMap((path) => ['-f', path])],
    shows: null,
    reload: { signal: 'HUP' },
  };
}
