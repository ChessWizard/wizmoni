import data from './data/libraries.json';
import type { Rating } from './vulnerabilities';
import { vulnerabilityUrl } from './vulnerabilities';
import { compareVersions } from './versions';

export const LIBRARIES_AS_OF = data.asOf;
export const LIBRARIES_SOURCE = data.source;

export interface LibraryProblem {
  id: string;
  rating: Rating;
  text: string;
  below: string;
  url: string;
}

export interface FoundLibrary {
  key: string;
  name: string;
  version: string;
  url: string;
  problems: LibraryProblem[];
}

export interface ScriptText {
  url: string;
  body: string | null;
}

type Problem = readonly [id: string, rating: Rating, text: string, from: string, below: string, excluded: readonly string[]];

interface Library {
  key: string;
  name: string;
  uri: RegExp[];
  body: RegExp[];
  problems: readonly Problem[];
}

let compiled: Library[] | null = null;

function libraries(): Library[] {
  compiled ??= (data.libraries as unknown as { key: string; name: string; uri: string[]; body: string[]; problems: Problem[] }[]).map((item) => ({ ...item, uri: item.uri.map((source) => new RegExp(source)), body: item.body.map((source) => new RegExp(source)) }));
  return compiled;
}

const VERSION = /^\d+\.\d+/;
const SCANNED = 1_500_000;

function versionIn(patterns: readonly RegExp[], text: string): string | null {
  for (const pattern of patterns) {
    const version = pattern.exec(text)?.[1]?.replace(/[.-]?(min|slim|prod|production|umd|global)$/i, '').replace(/[.-]+$/, '');
    if (version && VERSION.test(version)) return version;
  }
  return null;
}

function problemsOf(library: Library, version: string): LibraryProblem[] {
  return library.problems
    .filter(([, , , from, below, excluded]) => !excluded.includes(version) && compareVersions(version, from) >= 0 && compareVersions(version, below) < 0)
    .map(([id, rating, text, , below]) => ({ id: id || library.name, rating, text, below, url: /^(CVE|GHSA)-/.test(id) ? vulnerabilityUrl(id) : data.source }));
}

export function librariesIn(scripts: readonly ScriptText[]): FoundLibrary[] {
  const found = new Map<string, FoundLibrary>();
  for (const script of scripts) {
    const body = script.body?.slice(0, SCANNED) ?? '';
    for (const library of libraries()) {
      const version = versionIn(library.uri, script.url) ?? (body ? versionIn(library.body, body) : null);
      if (!version || found.has(`${library.key}@${version}`)) continue;
      found.set(`${library.key}@${version}`, { key: library.key, name: library.name, version, url: script.url, problems: problemsOf(library, version) });
    }
  }
  return [...found.values()];
}
