import { rangeText, readRanges } from '../../net/cidr';

export const OWN_NAME = 'wizmoni-blocked';
export const OWN_MARK = '# wizmoni';
const START = '# wizmoni: blocked addresses, start';
const END = '# wizmoni: blocked addresses, end';
export const FILE_NOTE = '# Addresses blocked by wizmoni. wizmoni rewrites this file: change the list in the panel, not here.';
export const PROXY_ADDRESSES_MAX = 2_000;

export interface BlockCode {
  lang: string;
  file: string;
  text: string;
}

export interface BlockNote {
  key: string;
  params?: Record<string, string | number>;
  code?: BlockCode;
}

export interface FileChange {
  path: string;
  before: string | null;
  after: string | null;
  own: boolean;
  added: string[];
}

export type Reload = { command: string[] } | { signal: 'HUP' | 'USR1' } | { itself: true };

export interface ProxyFiles {
  files: ReadonlyMap<string, string>;
  folders: ReadonlySet<string>;
  command: readonly string[];
  env: Readonly<Record<string, string>>;
  locked: (path: string) => string | null;
  restarts?: boolean;
}

export interface FileTree {
  files: ReadonlyMap<string, string>;
  folders: ReadonlySet<string>;
}

export interface FilePlan {
  problem: BlockNote | null;
  notes: BlockNote[];
  changes: FileChange[];
  own: string[];
  test: string[] | null;
  shows: string | null;
  reload: Reload;
}

export function refused(problem: BlockNote): FilePlan {
  return { problem, notes: [], changes: [], own: [], test: null, shows: null, reload: { itself: true } };
}

export function blockedRanges(addresses: readonly string[]): string[] {
  const seen = new Map(readRanges(addresses).map((range) => [rangeText(range), range]));
  return [...seen.entries()]
    .sort(([, a], [, b]) => a.version - b.version || (a.base < b.base ? -1 : a.base > b.base ? 1 : a.bits - b.bits))
    .map(([text]) => text);
}

export function changeOf(source: ProxyFiles, path: string, after: string | null, own: boolean): FileChange[] {
  const before = source.files.get(path) ?? null;
  if (before === after) return [];
  const known = new Set((before ?? '').split('\n'));
  return [{ path, before, after, own, added: (after ?? '').split('\n').filter((line) => line.trim() && !known.has(line)) }];
}

/** The deletion of every file wizmoni wrote, except the one still in use. */
export function leftovers(source: ProxyFiles, name: string, keep: string | null = null): FileChange[] {
  return [...source.files.keys()].filter((path) => path.endsWith(`/${name}`) && path !== keep).flatMap((path) => changeOf(source, path, null, true));
}

export function ownBlock(lines: readonly string[], indent = ''): string {
  return [START, ...lines, END].map((line) => `${indent}${line}\n`).join('');
}

export function withoutOwnBlock(text: string): string {
  const out: string[] = [];
  let inside = false;
  for (const line of text.split('\n')) {
    const bare = line.trim();
    if (bare === START) inside = true;
    if (!inside) out.push(line);
    if (bare === END) inside = false;
  }
  return inside || out.length === text.split('\n').length ? text : out.join('\n').replace(/\n{2,}$/, '\n');
}

/** The files of one or more folders by their full path, with what their links lead to in place of the links. */
export function treeOf(trees: readonly { root: string; files: readonly { path: string; text: string }[]; folders: readonly string[]; links: readonly { path: string; to: string }[] }[]): FileTree {
  const files = new Map<string, string>();
  const folders = new Set<string>();
  const links: { path: string; to: string }[] = [];
  for (const tree of trees) {
    const at = (path: string) => joinPath(folderOf(tree.root), path);
    for (const file of tree.files) files.set(at(file.path), file.text);
    for (const folder of tree.folders) folders.add(at(folder));
    for (const link of tree.links) links.push({ path: at(link.path), to: joinPath(folderOf(at(link.path)), link.to) });
  }
  for (const link of links) {
    const text = files.get(link.to);
    if (text !== undefined) files.set(link.path, text);
    if (!folders.has(link.to)) continue;
    folders.add(link.path);
    for (const [path, body] of [...files]) if (path.startsWith(`${link.to}/`)) files.set(`${link.path}${path.slice(link.to.length)}`, body);
  }
  return { files, folders };
}

export function folderOf(path: string): string {
  const at = path.lastIndexOf('/');
  return at > 0 ? path.slice(0, at) : '/';
}

export function joinPath(folder: string, name: string): string {
  if (name.startsWith('/')) return normalPath(name);
  return normalPath(`${folder}/${name}`);
}

export function normalPath(path: string): string {
  const out: string[] = [];
  for (const part of path.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return `/${out.join('/')}`;
}

export function globMatches(pattern: string, path: string): boolean {
  let source = '';
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index];
    if (char === '*') source += '[^/]*';
    else if (char === '?') source += '[^/]';
    else if (char === '[') {
      const end = pattern.indexOf(']', index + 2);
      if (end === -1) source += '\\[';
      else {
        const body = pattern.slice(index + 1, end).replace(/\\/g, '\\\\');
        source += `[${body.replace(/^[!^]/, '^')}]`;
        index = end;
      }
    } else source += char.replace(/[.+^${}()|\\\]]/g, '\\$&');
  }
  try {
    return new RegExp(`^${source}$`).test(path);
  } catch {
    return false;
  }
}

export interface MountedPlace {
  path: string;
  writable: boolean;
}

/** What keeps a path from being written: the nearest mount above it when that is read-only, or the image itself when nothing is mounted there and it cannot be changed. */
export function locksOf(mounts: readonly MountedPlace[], imageLocked: boolean): (path: string) => string | null {
  const nearest = [...mounts].map((mount) => ({ ...mount, path: normalPath(mount.path) })).sort((a, b) => b.path.length - a.path.length);
  return (path) => {
    const mount = nearest.find((item) => path === item.path || path.startsWith(item.path === '/' ? '/' : `${item.path}/`));
    if (mount) return mount.writable ? null : mount.path;
    return imageLocked ? '/' : null;
  };
}

export function flagValues(command: readonly string[], flag: string): string[] {
  const out: string[] = [];
  command.forEach((word, index) => {
    if (word === flag) {
      const next = command[index + 1];
      if (next !== undefined) out.push(next);
    } else if (word.startsWith(`${flag}=`)) out.push(word.slice(flag.length + 1));
  });
  return out;
}

export function hasFolder(source: Pick<ProxyFiles, 'files' | 'folders'>, folder: string): boolean {
  if (source.folders.has(folder)) return true;
  const start = folder === '/' ? '/' : `${folder}/`;
  for (const path of source.files.keys()) if (path.startsWith(start)) return true;
  return false;
}

export function lockedProblem(place: string, file: string): BlockNote {
  return { key: 'security.place.problem.readOnly', params: { place, file } };
}
