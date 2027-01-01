import type { FileChange, FilePlan, ProxyFiles } from './model';
import { FILE_NOTE, OWN_NAME, blockedRanges, changeOf, flagValues, folderOf, globMatches, hasFolder, joinPath, leftovers, lockedProblem, ownBlock, refused, withoutOwnBlock } from './model';

export const APACHE_FILE = `${OWN_NAME}.conf`;
const PER_SECTION = 50;

interface Layout {
  main: string;
  root: string;
  control: string;
}

const LAYOUTS: readonly Layout[] = [
  { main: '/usr/local/apache2/conf/httpd.conf', root: '/usr/local/apache2', control: 'httpd' },
  { main: '/etc/apache2/apache2.conf', root: '/etc/apache2', control: 'apache2ctl' },
  { main: '/etc/httpd/conf/httpd.conf', root: '/etc/httpd', control: 'httpd' },
  { main: '/etc/apache2/httpd.conf', root: '/var/www', control: 'httpd' },
];

function sectionsOf(addresses: readonly string[]): string[] {
  const ranges = blockedRanges(addresses);
  const out: string[] = [];
  for (let at = 0; at < ranges.length; at += PER_SECTION) {
    const part = ranges.slice(at, at + PER_SECTION);
    out.push(`<If "${part.map((range) => `-R '${range}'`).join(' || ')}">`, '    Require all denied', '</If>');
  }
  return out;
}

export function apacheLines(addresses: readonly string[]): string {
  const lines = sectionsOf(addresses);
  return `${[FILE_NOTE, ...(lines.length ? lines : ['# No address is blocked now.'])].join('\n')}\n`;
}

function unquoted(value: string): string {
  return value.trim().replace(/^"(.*)"$/, '$1');
}

function readsOf(text: string, root: string): string[] {
  const out: string[] = [];
  const open: string[] = [];
  for (const raw of text.replace(/\\\r?\n/g, ' ').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (/^<\/\w+>/.test(line)) {
      open.pop();
      continue;
    }
    const opening = /^<(\w+)/.exec(line);
    if (opening) {
      open.push(opening[1].toLowerCase());
      continue;
    }
    const include = /^Include(?:Optional)?\s+(.+)$/i.exec(line);
    if (include && open.every((name) => name === 'ifmodule')) out.push(joinPath(root, unquoted(include[1])));
  }
  return out;
}

export function cleanApache(text: string): string {
  return withoutOwnBlock(text);
}

/** `<If>` sections that refuse these addresses, in a folder Apache already reads, else in a file beside the main configuration, else in it. `null` takes all of it away. */
export function planApache(source: ProxyFiles, addresses: readonly string[] | null): FilePlan {
  const given = flagValues(source.command, '-f')[0];
  const layout = LAYOUTS.find((item) => source.files.has(item.main)) ?? LAYOUTS[0];
  const main = given ? joinPath(layout.root, given) : layout.main;
  const present = source.files.get(main);
  if (present === undefined) return refused({ key: 'security.place.problem.noMain', params: { file: main } });
  const plain = cleanApache(present);
  const root = unquoted(/^\s*ServerRoot\s+(.+)$/im.exec(plain)?.[1] ?? '') || layout.root;
  const flags = given ? ['-f', given] : [];
  const visitor = [...source.files.values()].some((text) => /^\s*RemoteIPHeader\s/im.test(text));
  const done = (own: string | null, changes: FileChange[]): FilePlan => ({
    problem: null,
    notes: !addresses || visitor ? [] : [{ key: 'security.place.note.apacheVisitor', code: { lang: 'apache', file: main, text: 'RemoteIPHeader X-Forwarded-For\nRemoteIPInternalProxy YOUR_BALANCER_NETWORK' } }],
    changes: [...changes, ...leftovers(source, APACHE_FILE, own)],
    own: own ? [own] : [],
    test: [layout.control, ...flags, '-t'],
    shows: null,
    reload: { command: [layout.control, ...flags, '-k', 'graceful'] },
  });
  if (!addresses) return done(null, changeOf(source, main, plain, false));
  const lines = apacheLines(addresses);
  const folders = readsOf(plain, root)
    .filter((pattern) => /[*?[]/.test(pattern.slice(pattern.lastIndexOf('/'))) && !/[*?[]/.test(folderOf(pattern)) && globMatches(pattern, `${folderOf(pattern)}/${APACHE_FILE}`))
    .map(folderOf)
    .filter((folder) => hasFolder(source, folder));
  const open = folders.find((folder) => !source.locked(`${folder}/${APACHE_FILE}`));
  if (open) {
    const path = `${open}/${APACHE_FILE}`;
    return done(path, [...changeOf(source, path, lines, true), ...changeOf(source, main, plain, false)]);
  }
  const heldBy = source.locked(main);
  if (heldBy) {
    if (folders[0]) return refused(lockedProblem(source.locked(`${folders[0]}/${APACHE_FILE}`)!, `${folders[0]}/${APACHE_FILE}`));
    return refused({ key: 'security.place.problem.apacheInclude', params: { file: main }, code: { lang: 'apache', file: main, text: `IncludeOptional ${folderOf(main)}/extra/wizmoni-*.conf` } });
  }
  const beside = `${folderOf(main)}/${APACHE_FILE}`;
  const free = !source.locked(beside);
  const edited = `${plain.replace(/\n*$/, '\n')}\n${ownBlock(free ? [`IncludeOptional "${beside}"`] : sectionsOf(addresses))}`;
  return done(free ? beside : null, [...(free ? changeOf(source, beside, lines, true) : []), ...changeOf(source, main, edited, false)]);
}
