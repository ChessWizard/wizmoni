import { parse } from 'yaml';
import type { BlockNote, FilePlan, ProxyFiles } from './model';
import { FILE_NOTE, OWN_NAME, blockedRanges, changeOf, joinPath, leftovers, lockedProblem, refused } from './model';

export const TRAEFIK_FILE = `${OWN_NAME}.yml`;
export const TRAEFIK_PRIORITY = 1_000_000;
const NOBODY = '255.255.255.255/32';
const STATIC = /(^|\/)traefik\.(ya?ml|toml)$/;
const FOLDER = '/etc/traefik/dynamic';

export interface TraefikFiles {
  folder: string;
  file: string;
  watch: boolean;
}

interface Router {
  rule: string;
  priority: number;
  service: string;
  middlewares: string[];
  tls?: Record<string, never>;
}

function older(version: string): boolean {
  const [major, minor] = version.split('.').map(Number);
  return major === 2 && Number.isFinite(minor) && minor < 11;
}

export function traefikConfig(addresses: readonly string[], version = ''): Record<string, unknown> {
  const ranges = blockedRanges(addresses);
  if (!ranges.length) return {};
  const router: Router = { rule: ranges.map((range) => `ClientIP(\`${range}\`)`).join(' || '), priority: TRAEFIK_PRIORITY, service: 'noop@internal', middlewares: [OWN_NAME] };
  return {
    http: {
      routers: { [OWN_NAME]: router, [`${OWN_NAME}-tls`]: { ...router, tls: {} } },
      middlewares: { [OWN_NAME]: { [older(version) ? 'ipWhiteList' : 'ipAllowList']: { sourceRange: [NOBODY] } } },
    },
  };
}

export function traefikLines(addresses: readonly string[], version = ''): string {
  const ranges = blockedRanges(addresses);
  if (!ranges.length) return `${FILE_NOTE}\n# No address is blocked now.\n`;
  const rule = ranges.map((range) => `ClientIP(\`${range}\`)`).join(' || ');
  const router = (name: string, tls: boolean) => `    ${name}:\n      rule: "${rule}"\n      priority: ${TRAEFIK_PRIORITY}\n      service: noop@internal\n      middlewares: [${OWN_NAME}]\n${tls ? '      tls: {}\n' : ''}`;
  return `${FILE_NOTE}\nhttp:\n  routers:\n${router(OWN_NAME, false)}${router(`${OWN_NAME}-tls`, true)}  middlewares:\n    ${OWN_NAME}:\n      ${older(version) ? 'ipWhiteList' : 'ipAllowList'}:\n        sourceRange: ["${NOBODY}"]\n`;
}

function fromCommand(command: readonly string[]): Partial<TraefikFiles> {
  const out: Partial<TraefikFiles> = {};
  command.forEach((word, index) => {
    const match = /^--?providers\.file\.(directory|filename|watch)(?:=(.*))?$/i.exec(word);
    if (!match) return;
    const next = command[index + 1];
    const value = match[2] ?? (next && !next.startsWith('-') ? next : '');
    if (match[1].toLowerCase() === 'watch') out.watch = value.toLowerCase() !== 'false';
    else out[match[1].toLowerCase() === 'directory' ? 'folder' : 'file'] = value;
  });
  return out;
}

function fromEnv(env: Readonly<Record<string, string>>): Partial<TraefikFiles> {
  const named = Object.fromEntries(Object.entries(env).map(([key, value]) => [key.toUpperCase(), value]));
  return {
    ...(named.TRAEFIK_PROVIDERS_FILE_DIRECTORY ? { folder: named.TRAEFIK_PROVIDERS_FILE_DIRECTORY } : {}),
    ...(named.TRAEFIK_PROVIDERS_FILE_FILENAME ? { file: named.TRAEFIK_PROVIDERS_FILE_FILENAME } : {}),
    ...(named.TRAEFIK_PROVIDERS_FILE_WATCH ? { watch: named.TRAEFIK_PROVIDERS_FILE_WATCH.toLowerCase() !== 'false' } : {}),
  };
}

function fromToml(text: string): Partial<TraefikFiles> {
  const section = /^\s*\[\s*providers\s*\.\s*file\s*\]\s*$([\s\S]*?)(?=^\s*\[|(?![\s\S]))/im.exec(text)?.[1];
  if (!section) return {};
  const value = (name: string) => new RegExp(`^\\s*${name}\\s*=\\s*["']([^"']*)["']`, 'im').exec(section)?.[1] ?? '';
  return { folder: value('directory'), file: value('filename'), watch: !/^\s*watch\s*=\s*false/im.test(section) };
}

function fromYaml(text: string): Partial<TraefikFiles> {
  try {
    const value = parse(text) as { providers?: { file?: { directory?: unknown; filename?: unknown; watch?: unknown } } } | null;
    const file = value?.providers?.file;
    if (!file || typeof file !== 'object') return {};
    return { folder: typeof file.directory === 'string' ? file.directory : '', file: typeof file.filename === 'string' ? file.filename : '', watch: file.watch !== false && file.watch !== 'false' };
  } catch {
    return {};
  }
}

/** Where Traefik reads its dynamic settings from: its start options, its environment or its static file, in that order. */
export function traefikFiles(source: Pick<ProxyFiles, 'files' | 'command' | 'env'>): TraefikFiles {
  const read = [fromCommand(source.command), fromEnv(source.env)];
  for (const [path, text] of source.files) if (STATIC.test(path)) read.push(path.endsWith('.toml') ? fromToml(text) : fromYaml(text));
  const first = <K extends keyof TraefikFiles>(key: K) => read.map((item) => item[key]).find((value) => value !== undefined && value !== '');
  return { folder: first('folder') ?? '', file: first('file') ?? '', watch: first('watch') ?? true };
}

const FILE_PROVIDER = `providers:\n  file:\n    directory: ${FOLDER}\n    watch: true`;

/** One file in the folder Traefik watches, with a router in front of all others that lets nobody through; `null` takes it away. */
export function planTraefik(source: ProxyFiles, addresses: readonly string[] | null, version = ''): FilePlan {
  if (!addresses) return { problem: null, notes: [], changes: leftovers(source, TRAEFIK_FILE), own: [], test: null, shows: null, reload: { itself: true } };
  const place = traefikFiles(source);
  if (!place.folder) {
    return refused({ key: place.file ? 'security.place.problem.traefikFile' : 'security.place.problem.traefikFolder', params: { file: place.file }, code: { lang: 'yaml', file: 'traefik.yml', text: FILE_PROVIDER } });
  }
  if (!place.watch) return refused({ key: 'security.place.problem.traefikWatch', code: { lang: 'yaml', file: 'traefik.yml', text: FILE_PROVIDER.replace(FOLDER, place.folder) } });
  const path = joinPath(joinPath('/', place.folder), TRAEFIK_FILE);
  const locked = source.locked(path);
  if (locked) return refused(lockedProblem(locked, path));
  const notes: BlockNote[] = [{ key: 'security.place.note.traefikVisitor' }];
  return { problem: null, notes, changes: changeOf(source, path, traefikLines(addresses, version), true), own: [path], test: null, shows: null, reload: { itself: true } };
}
