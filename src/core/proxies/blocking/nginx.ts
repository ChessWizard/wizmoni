import { contains, parseRange } from '../../net/cidr';
import type { NginxDirective } from '../nginx';
import { parseNginx, walkNginx } from '../nginx';
import type { BlockNote, FileChange, FilePlan, ProxyFiles } from './model';
import { FILE_NOTE, OWN_MARK, OWN_NAME, blockedRanges, changeOf, flagValues, folderOf, globMatches, hasFolder, joinPath, leftovers, lockedProblem, ownBlock, refused, withoutOwnBlock } from './model';

export const NGINX_FILE = `00-${OWN_NAME}.conf`;
const BESIDE = `${OWN_NAME}.conf`;
const OPENRESTY = '/usr/local/openresty/nginx';
const MAINS = ['/etc/nginx/nginx.conf', `${OPENRESTY}/conf/nginx.conf`] as const;
const PLACES_SHOWN = 6;
const SAMPLE = '203.0.113.255';

interface Loaded {
  path: string;
  directives: NginxDirective[];
}

function denies(addresses: readonly string[]): string[] {
  return blockedRanges(addresses).map((range) => `deny ${range};`);
}

export function nginxLines(addresses: readonly string[]): string {
  const lines = denies(addresses);
  return `${[FILE_NOTE, ...(lines.length ? lines : ['# No address is blocked now.'])].join('\n')}\n`;
}

function includesOf(directives: readonly NginxDirective[], base: string): string[] {
  return directives.filter((item) => item.name === 'include' && item.args[0]).map((item) => joinPath(base, item.args[0]));
}

function loadedFiles(source: ProxyFiles, main: string): Loaded[] {
  const base = folderOf(main);
  const out: Loaded[] = [];
  const seen = new Set<string>();
  const read = (path: string) => {
    const text = source.files.get(path);
    if (text === undefined || seen.has(path) || seen.size > 2_000) return;
    seen.add(path);
    const directives = parseNginx(text);
    out.push({ path, directives });
    const patterns: string[] = [];
    walkNginx(directives, (directive) => {
      if (directive.name === 'include' && directive.args[0]) patterns.push(joinPath(base, directive.args[0]));
    });
    for (const pattern of patterns) for (const file of [...source.files.keys()].filter((item) => globMatches(pattern, item)).sort()) read(file);
  };
  read(main);
  return out;
}

function mainOf(source: ProxyFiles): string {
  const given = flagValues(source.command, '-c')[0];
  return given ? joinPath('/etc/nginx', given) : (MAINS.find((path) => source.files.has(path)) ?? MAINS[0]);
}

/** What the configuration includes from places that have not been read yet. */
export function nginxUnread(source: ProxyFiles): string[] {
  const main = mainOf(source);
  const out = new Set<string>();
  for (const file of loadedFiles(source, main)) {
    walkNginx(file.directives, (directive) => {
      if (directive.name !== 'include' || !directive.args[0]) return;
      const pattern = joinPath(folderOf(main), directive.args[0]);
      const wild = /[*?[]/.test(pattern);
      const place = wild ? folderOf(pattern) : pattern;
      if (/[*?[]/.test(place) || (wild ? hasFolder(source, place) : source.files.has(place))) return;
      out.add(place);
    });
  }
  return [...out];
}

function httpOf(loaded: readonly Loaded[]): { file: Loaded; http: NginxDirective } | null {
  for (const file of loaded) {
    const http = file.directives.find((item) => item.name === 'http' && item.block);
    if (http) return { file, http };
  }
  return null;
}

function firstRule(rules: readonly NginxDirective[], address: string): 'allow' | 'deny' | null {
  const range = parseRange(address);
  for (const rule of rules) {
    const value = rule.args[0] ?? '';
    if (value === 'all') return rule.name as 'allow' | 'deny';
    const wanted = parseRange(value);
    if (range && wanted && contains(wanted, range)) return rule.name as 'allow' | 'deny';
  }
  return null;
}

function placeName(directive: NginxDirective, parents: readonly NginxDirective[]): string {
  const server = directive.name === 'server' ? directive : [...parents].reverse().find((item) => item.name === 'server');
  const name = server?.block?.find((item) => item.name === 'server_name')?.args[0] ?? '';
  const own = directive.name === 'server' ? '' : `${directive.name} ${directive.args.join(' ')}`.trim();
  return [name && name !== '_' ? name : '', own].filter(Boolean).join(' · ') || directive.name;
}

export function nginxHoles(loaded: readonly Loaded[], addresses: readonly string[]): string[] {
  const ranges = blockedRanges(addresses);
  const out: string[] = [];
  for (const file of loaded) {
    if (file.path.endsWith(`/${NGINX_FILE}`) || file.path.endsWith(`/${BESIDE}`)) continue;
    walkNginx(file.directives, (directive, parents) => {
      if (!directive.block || directive.name === 'stream' || parents.some((item) => item.name === 'stream')) return;
      const rules = directive.block.filter((item) => item.name === 'allow' || item.name === 'deny');
      if (!rules.length) return;
      const answers = (ranges.length ? ranges : [SAMPLE]).map((range) => firstRule(rules, range));
      if (answers.some((answer) => (directive.name === 'http' ? answer === 'allow' : answer !== 'deny'))) out.push(placeName(directive, parents));
    });
  }
  return [...new Set(out)];
}

function braceAfter(text: string, line: number): number {
  let at = 0;
  for (let skipped = 1; skipped < line; skipped += 1) at = text.indexOf('\n', at) + 1;
  for (let index = at; index < text.length; index += 1) {
    if (text[index] === '#') {
      const end = text.indexOf('\n', index);
      if (end === -1) return -1;
      index = end;
    } else if (text[index] === '{') return index;
  }
  return -1;
}

export function cleanNginx(text: string): string {
  return withoutOwnBlock(text)
    .split('\n')
    .filter((line) => !(line.includes(`/${BESIDE};`) && line.trimEnd().endsWith(OWN_MARK)))
    .join('\n');
}

function insideHttp(text: string, lines: string): string | null {
  const http = parseNginx(text).find((item) => item.name === 'http' && item.block);
  const at = http ? braceAfter(text, http.line) : -1;
  return at === -1 ? null : `${text.slice(0, at + 1)}\n${lines.replace(/\n$/, '')}${text.slice(at + 1)}`;
}

function notesOf(loaded: readonly Loaded[], addresses: readonly string[]): BlockNote[] {
  const notes: BlockNote[] = [];
  const holes = nginxHoles(loaded, addresses);
  if (holes.length) notes.push({ key: 'security.place.note.ownRules', params: { places: holes.slice(0, PLACES_SHOWN).join(', '), count: holes.length } });
  let visitor = false;
  let stream = false;
  for (const file of loaded) {
    walkNginx(file.directives, (directive) => {
      if (directive.name === 'real_ip_header') visitor = true;
      if (directive.name === 'stream' && directive.block?.length) stream = true;
    });
  }
  if (stream) notes.push({ key: 'security.place.note.stream' });
  if (!visitor) notes.push({ key: 'security.place.note.nginxVisitor', code: { lang: 'nginx', file: 'nginx.conf', text: 'set_real_ip_from YOUR_BALANCER_NETWORK;\nreal_ip_header X-Forwarded-For;\nreal_ip_recursive on;' } });
  return notes;
}

/** What has to be written so that nginx refuses these addresses: a file in a folder its `http` block already reads, else a file beside the main configuration, else lines in it. `null` takes all of it away. */
export function planNginx(source: ProxyFiles, addresses: readonly string[] | null): FilePlan {
  const main = mainOf(source);
  if (!source.files.has(main)) return refused({ key: 'security.place.problem.noMain', params: { file: main } });
  const loaded = loadedFiles(source, main);
  const found = httpOf(loaded);
  if (!found) return refused({ key: 'security.place.problem.noHttp', params: { file: main } });
  const holder = found.file.path;
  const plain = cleanNginx(source.files.get(holder)!);
  const base = folderOf(main);
  const binary = main.startsWith(OPENRESTY) ? `${OPENRESTY}/sbin/nginx` : 'nginx';
  const flags = ['-c', '-p'].flatMap((flag) => {
    const value = flagValues(source.command, flag)[0];
    return value ? [flag, value] : [];
  });
  const done = (own: string | null, changes: FileChange[]): FilePlan => ({
    problem: null,
    notes: addresses ? notesOf(loaded, addresses) : [],
    changes: [...changes, ...leftovers(source, NGINX_FILE, own), ...leftovers(source, BESIDE, own)],
    own: own ? [own] : [],
    test: [binary, '-T', ...flags],
    shows: own ? `# configuration file ${own}:` : null,
    reload: { command: [binary, ...flags, '-s', 'reload'] },
  });
  if (!addresses) return done(null, changeOf(source, holder, plain, false));
  const text = nginxLines(addresses);
  const folders = includesOf(found.http.block ?? [], base)
    .filter((pattern) => /[*?[]/.test(pattern.slice(pattern.lastIndexOf('/'))) && !/[*?[]/.test(folderOf(pattern)))
    .filter((pattern) => globMatches(pattern, `${folderOf(pattern)}/${NGINX_FILE}`))
    .map(folderOf)
    .filter((folder) => hasFolder(source, folder));
  const open = folders.find((folder) => !source.locked(`${folder}/${NGINX_FILE}`));
  if (open) {
    const path = `${open}/${NGINX_FILE}`;
    return done(path, [...changeOf(source, path, text, true), ...changeOf(source, holder, plain, false)]);
  }
  const heldBy = source.locked(holder);
  if (heldBy) {
    const include = { lang: 'nginx', file: holder, text: 'http {\n    include /etc/nginx/conf.d/*.conf;\n}' };
    return refused(folders[0] ? lockedProblem(source.locked(`${folders[0]}/${NGINX_FILE}`)!, `${folders[0]}/${NGINX_FILE}`) : { key: 'security.place.problem.nginxInclude', params: { file: holder }, code: include });
  }
  const beside = `${base}/${BESIDE}`;
  const free = !source.locked(beside);
  const edited = insideHttp(plain, free ? `    include ${beside}; ${OWN_MARK}\n` : ownBlock(denies(addresses), '    '));
  if (edited === null) return refused({ key: 'security.place.problem.noHttp', params: { file: holder } });
  return done(free ? beside : null, [...(free ? changeOf(source, beside, text, true) : []), ...changeOf(source, holder, edited, false)]);
}
