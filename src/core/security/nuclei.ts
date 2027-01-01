import { parseAllDocuments } from 'yaml';
import { coded } from '../format/coded';
import type { Severity } from '../rules/types';
import type { DslVariables } from './dsl';
import { DslRefused, compileDsl, goRegex } from './dsl';
import type { Rating } from './imports/model';
import { importedSeverity, linksIn, ratingOf, raw, text } from './imports/model';

export const TEMPLATE_REQUESTS_MOST = 20;
const METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export interface TemplateRequest {
  method: string;
  path: string;
  headers: Record<string, string>;
  redirects: number;
}

type Part = 'body' | 'header' | 'all' | 'status' | (string & {});

interface Matcher {
  name: string;
  part: Part;
  negative: boolean;
  test: (variables: DslVariables) => boolean;
}

interface Extractor {
  name: string;
  internal: boolean;
  read: (variables: DslVariables) => string[];
}

export interface TemplateBlock {
  requests: TemplateRequest[];
  matchers: Matcher[];
  every: boolean;
  together: boolean;
  extractors: Extractor[];
}

export interface Template {
  id: string;
  name: string;
  rating: Rating;
  severity: Severity;
  about: string;
  fix: string;
  links: string[];
  cwe: string[];
  blocks: TemplateBlock[];
  chained: boolean;
}

export interface TemplateAnswer {
  status: number;
  headers: Readonly<Record<string, string | string[] | undefined>>;
  body: string;
  ms: number;
}

class Refused extends Error {
  constructor(what: string) {
    super(coded('security.own.error.unsupported', { what }));
  }
}

const listOf = (value: unknown): string[] => (Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]).map((item) => (typeof item === 'string' ? item : String(item)));

const NOT_DONE = ['payloads', 'attack', 'fuzzing', 'analyzer', 'race', 'race_count', 'pipeline', 'unsafe', 'signature', 'digest-username', 'body', 'self-contained'];
const OTHER_PROTOCOLS = ['dns', 'network', 'tcp', 'file', 'headless', 'ssl', 'websocket', 'whois', 'code', 'javascript', 'workflows'];
const PLACES = /\{\{\s*([^{}]+?)\s*\}\}/g;
const KNOWN_PLACES = new Set(['BaseURL', 'RootURL', 'Hostname', 'Host', 'Port', 'Scheme', 'Path', 'randstr']);

interface Reading {
  constants: Record<string, string>;
  place: (value: string) => string;
}

const isPlace = (name: string) => KNOWN_PLACES.has(name) || /^randstr_\d$/.test(name) || /^rand_(?:base|text_alpha|text_alphanumeric|int)\([\d, ]*\)$/.test(name);

function filled(value: string, reading: Reading): string {
  const named = value.replace(PLACES, (whole, name: string) => {
    if (Object.hasOwn(reading.constants, name)) return reading.constants[name];
    if (isPlace(name)) return whole;
    throw new Refused(whole);
  });
  return reading.place(named);
}

function rawRequest(source: string, constants: Reading): Omit<TemplateRequest, 'redirects'> {
  const [head, ...rest] = source.replace(/\r\n/g, '\n').replace(/^\s*@[^\n]*\n/gm, '').trim().split(/\n\n/);
  const [first, ...lines] = head.split('\n');
  const [method, target] = first.trim().split(/\s+/);
  if (!METHODS.has(method) || rest.join('').trim()) throw new Refused(`${method} …`);
  const headers = Object.fromEntries(lines.flatMap((line) => {
    const at = line.indexOf(':');
    const name = line.slice(0, at).trim().toLowerCase();
    return at > 0 && !['host', 'connection', 'content-length', 'accept-encoding'].includes(name) ? [[name, filled(line.slice(at + 1).trim(), constants)]] : [];
  }));
  const path = target?.startsWith('/') ? `{{RootURL}}${target}` : (target ?? '');
  return { method, path: filled(path, constants), headers };
}

const encoded = (value: string, encoding: string) => (encoding === 'hex' ? value.replace(/[0-9a-f]{2}/gi, (pair) => String.fromCharCode(Number.parseInt(pair, 16))) : value);

function matcher(value: Record<string, unknown>, constants: Reading): Matcher {
  const type = text(value.type) || 'word';
  const part = text(value.part) || 'body';
  if (/^interactsh/.test(part)) throw new Refused('interactsh');
  const every = text(value.condition).toLowerCase() === 'and';
  const deaf = value['case-insensitive'] === true;
  const read = (variables: DslVariables) => String(variables[part === 'response' || part === 'raw' ? 'all' : part.replaceAll('-', '_').toLowerCase()] ?? '');
  const over = <T>(items: readonly T[], test: (item: T) => boolean) => (every ? items.every(test) : items.some(test));
  const made = (test: Matcher['test']): Matcher => ({ name: text(value.name), part, negative: value.negative === true, test });
  switch (type) {
    case 'word': {
      const words = listOf(value.words).map((word) => encoded(filled(word, constants), text(value.encoding)));
      return made((variables) => {
        const seen = deaf ? read(variables).toLowerCase() : read(variables);
        return over(words, (word) => seen.includes(deaf ? word.toLowerCase() : word));
      });
    }
    case 'regex': {
      const patterns = listOf(value.regex).map((pattern) => {
        const made = goRegex(pattern, deaf);
        if (!made) throw new Refused(pattern.slice(0, 60));
        return made;
      });
      return made((variables) => over(patterns, (pattern) => pattern.test(read(variables))));
    }
    case 'binary': {
      const parts = listOf(value.binary).map((item) => encoded(item, 'hex'));
      return made((variables) => over(parts, (item) => read(variables).includes(item)));
    }
    case 'status': {
      const wanted = listOf(value.status).map(Number);
      return made((variables) => wanted.includes(Number(variables.status_code)));
    }
    case 'size': {
      const wanted = listOf(value.size).map(Number);
      return made((variables) => wanted.includes(read(variables).length));
    }
    case 'dsl': {
      const rules = listOf(value.dsl).map((rule) => compileDsl(filled(rule, constants)));
      return made((variables) => over(rules, (rule) => rule(variables)));
    }
    default:
      throw new Refused(`matcher: ${type}`);
  }
}

function extractor(value: Record<string, unknown>): Extractor[] {
  const type = text(value.type) || 'regex';
  const part = text(value.part) || 'body';
  const read = (variables: DslVariables) => String(variables[part === 'response' ? 'all' : part.replaceAll('-', '_').toLowerCase()] ?? '');
  if (type === 'regex') {
    const group = Number(value.group ?? 0) || 0;
    const patterns = listOf(value.regex).flatMap((pattern) => goRegex(pattern) ?? []);
    return [{ name: text(value.name), internal: value.internal === true, read: (variables) => patterns.flatMap((pattern) => pattern.exec(read(variables))?.[group] ?? []) }];
  }
  if (type === 'kval') return [{ name: text(value.name), internal: value.internal === true, read: (variables) => listOf(value.kval).map((name) => String(variables[name.toLowerCase().replaceAll('-', '_')] ?? '')).filter(Boolean) }];
  if (value.internal === true) throw new Refused(`extractor: ${type}`);
  return [];
}

function block(value: Record<string, unknown>, constants: Reading): TemplateBlock {
  const refused = NOT_DONE.find((name) => value[name] !== undefined && value[name] !== false && value[name] !== '');
  if (refused) throw new Refused(refused);
  const redirects = value.redirects === true || value['host-redirects'] === true ? Math.min(Number(value['max-redirects'] ?? 10) || 10, 10) : 0;
  const method = text(value.method).toUpperCase() || 'GET';
  const headers = Object.fromEntries(Object.entries(raw(value.headers)).map(([name, item]) => [name.toLowerCase(), filled(text(item), constants)]));
  const raws = listOf(value.raw).map((source) => ({ ...rawRequest(source, constants), redirects }));
  if (!raws.length && !METHODS.has(method)) throw new Refused(method);
  const paths = listOf(value.path).map((path) => ({ method, path: filled(path, constants), headers, redirects }));
  const requests = [...raws, ...paths];
  if (!requests.length) throw new Refused('path');
  const matchers = listOf(value.matchers).length ? (value.matchers as unknown[]).map((item) => matcher(raw(item), constants)) : [];
  if (!matchers.length) throw new Refused('matchers: —');
  const wanted = JSON.stringify(value.matchers);
  return { requests, matchers, every: text(value['matchers-condition']).toLowerCase() === 'and', together: value['req-condition'] === true || /\b(?:body|status_code|header|all_headers|duration|content_type|content_length)_\d\b/.test(wanted), extractors: listOf(value.extractors).length ? (value.extractors as unknown[]).flatMap((item) => extractor(raw(item))) : [] };
}

const SEQUENCE = /^http\(\d+\)(?:\s*&&\s*http\(\d+\))*$/;

function single(value: Record<string, unknown>, place: Reading['place']): Template {
  const other = OTHER_PROTOCOLS.find((name) => value[name] !== undefined);
  if (other) throw new Refused(other);
  const requests = value.http ?? value.requests;
  if (!Array.isArray(requests) || !requests.length) throw new Refused('http: —');
  const flow = text(value.flow);
  if (flow && !SEQUENCE.test(flow)) throw new Refused('flow');
  const constants: Reading = { constants: Object.fromEntries(Object.entries(raw(value.variables)).flatMap(([name, item]) => ([...text(item).matchAll(PLACES)].every((match) => isPlace(match[1])) ? [[name, text(item)]] : []))), place };
  const info = raw(value.info);
  const blocks = requests.map((item) => block(raw(item), constants));
  if (blocks.reduce((sum, item) => sum + item.requests.length, 0) > TEMPLATE_REQUESTS_MOST) throw new Refused(`> ${TEMPLATE_REQUESTS_MOST}`);
  const rating = ratingOf(info.severity, 'info');
  return {
    id: text(value.id),
    name: text(info.name) || text(value.id),
    rating,
    severity: importedSeverity(rating, false),
    about: [text(info.description), text(info.impact)].filter(Boolean).join('\n\n'),
    fix: text(info.remediation),
    links: linksIn(listOf(info.reference).join(' ')),
    cwe: listOf(raw(info.classification)['cwe-id']).flatMap((item) => /(\d+)/.exec(item)?.[1] ?? []),
    blocks,
    chained: Boolean(flow),
  };
}

/** Reads a Nuclei template that only asks and compares; anything that sends data, guesses or needs another service is refused by name. */
export function readTemplate(source: string, place: (value: string) => string = (value) => value): Template | { error: string } {
  try {
    const documents = parseAllDocuments(source).filter((document) => document.contents !== null);
    if (documents.length !== 1 || documents[0].errors.length) return { error: 'security.own.error.template' };
    const value = raw(documents[0].toJS({ maxAliasCount: 100 }));
    if (!text(value.id) || !value.info) return { error: 'security.own.error.template' };
    return single(value, place);
  } catch (error) {
    if (error instanceof Refused) return { error: error.message };
    if (error instanceof DslRefused) return { error: coded('security.own.error.unsupported', { what: error.what }) };
    return { error: 'security.own.error.template' };
  }
}

const LETTERS = 'abcdefghijklmnopqrstuvwxyz';

function seeded(marker: string, length: number): string {
  let state = 2166136261;
  for (const char of marker) state = Math.imul(state ^ char.charCodeAt(0), 16777619);
  return Array.from({ length }, () => {
    state = Math.imul(state ^ (state >>> 13), 16777619) >>> 0;
    return LETTERS[state % LETTERS.length];
  }).join('');
}

export function templatePlaces(value: string, site: string, marker: string): string {
  const url = new URL(site);
  const whole = site.replace(/\/+$/, '');
  return value.replace(PLACES, (_match, name: string) => {
    switch (name) {
      case 'BaseURL':
        return whole;
      case 'RootURL':
        return url.origin;
      case 'Hostname':
        return url.host;
      case 'Host':
        return url.hostname;
      case 'Port':
        return url.port || (url.protocol === 'https:' ? '443' : '80');
      case 'Scheme':
        return url.protocol.replace(':', '');
      case 'Path':
        return url.pathname.replace(/\/+$/, '');
      default: {
        const size = Number(/\((\d+)/.exec(name)?.[1]) || 10;
        return /^rand_int/.test(name) ? String(1_000 + (seeded(`${marker}${name}`, 4).charCodeAt(0) % 9_000)) : seeded(`${marker}${name}`, Math.min(size, 40));
      }
    }
  });
}

export function answerVariables(answer: TemplateAnswer): Record<string, string | number> {
  const headers = Object.entries(answer.headers).flatMap(([name, value]) => (value === undefined ? [] : (Array.isArray(value) ? value : [value]).map((item): [string, string] => [name.toLowerCase(), item])));
  const shown = headers.map(([name, value]) => `${name.replace(/(^|-)([a-z])/g, (_all, dash: string, letter: string) => `${dash}${letter.toUpperCase()}`)}: ${value}`).join('\r\n');
  const each = Object.fromEntries(headers.map(([name, value]) => [name.replaceAll('-', '_'), value]));
  const length = Number(each.content_length ?? answer.body.length);
  return { ...each, status_code: answer.status, body: answer.body, header: shown, all_headers: shown, all: `HTTP/1.1 ${answer.status}\r\n${shown}\r\n\r\n${answer.body}`, content_type: each.content_type ?? '', content_length: length, duration: answer.ms / 1_000 };
}

export function blockMatches(item: TemplateBlock, variables: DslVariables): { hit: boolean; names: string[] } {
  const results = item.matchers.map((entry) => ({ name: entry.name, hit: entry.test(variables) !== entry.negative }));
  const hit = item.every ? results.every((result) => result.hit) : results.some((result) => result.hit);
  return { hit, names: hit ? results.filter((result) => result.hit && result.name).map((result) => result.name) : [] };
}

export function extracted(item: TemplateBlock, variables: DslVariables): { shown: string[]; variables: Record<string, string> } {
  const shown: string[] = [];
  const kept: Record<string, string> = {};
  for (const entry of item.extractors) {
    const values = entry.read(variables);
    if (entry.name && values[0]) kept[entry.name] = values[0];
    if (!entry.internal) shown.push(...values);
  }
  return { shown: [...new Set(shown)].slice(0, 10), variables: kept };
}
