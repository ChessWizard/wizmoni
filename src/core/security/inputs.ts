import type { Severity } from '../rules/types';
import type { HeaderBag } from '../web/headers';

export const INPUT_CHECKS = ['security.web.host_header', 'security.web.reflection', 'security.web.sql_error', 'security.web.template', 'security.web.command', 'security.web.traversal', 'security.web.splitting'] as const;
export type InputCheck = (typeof INPUT_CHECKS)[number];

export interface InputProbe {
  check: InputCheck;
  path: string;
  headers: Record<string, string>;
  names: string[];
}

export interface InputAnswer {
  status: number;
  headers: HeaderBag;
  body: string;
}

export interface InputHit {
  check: InputCheck;
  path: string;
  what: string;
  severity: Severity;
}

export const SQL_SIGNS = /SQLSTATE\[|\bORA-\d{5}\b|PG::\w+Error|(?:unterminated quoted string|syntax error) at or near|You have an error in your SQL syntax|Unclosed quotation mark after the character string|quoted string not properly terminated|SQLITE_ERROR|near "[^"]{0,40}": syntax error|Microsoft OLE DB Provider|org\.hibernate\.\w*Exception|com\.mysql\.jdbc|DB::Exception: Syntax error/i;

const FAR_HOST = 'security-check.example';
const COMMON = ['q', 'search', 'query', 's', 'id', 'name', 'page', 'lang', 'message', 'error', 'category'];
const CHANGING = /delete|remove|destroy|logout|sign-?out|unsubscribe|cancel|reset|purge|drop|approve|confirm|pay|buy|order|checkout|send/i;
const SUM = { left: 91, right: 97, answer: 91 * 97 };
const MARKUP = `"'><i>`;
const FORMULAS: readonly ((sum: string) => string)[] = [(sum) => `{{${sum}}}`, (sum) => `\${${sum}}`, (sum) => `<%= ${sum} %>`];
const COMMANDS: readonly ((word: string, sum: string) => string)[] = [(word, sum) => `;echo ${word}$((${sum}))`, (word, sum) => `$(echo ${word}$((${sum})))`, (word, sum) => `|echo ${word}$((${sum}))`];

function wordOf(marker: string): string {
  return `wz${marker.replace(/[^a-z0-9]/gi, '').slice(0, 8)}`;
}

function address(path: string, pairs: readonly (readonly [string, string])[]): string {
  return `${path}?${pairs.map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`).join('&')}`;
}

export function inputProbes(queries: readonly { path: string; names: readonly string[] }[], marker: string): InputProbe[] {
  const word = wordOf(marker);
  const linked = queries.filter((item) => item.names.length && !CHANGING.test(item.path) && !item.names.some((name) => CHANGING.test(name))).slice(0, 4);
  const places = [...linked.map((item) => ({ path: item.path, names: [...item.names] })), { path: '/', names: COMMON }, { path: '/search', names: COMMON.slice(0, 4) }];
  const files = ['file', 'path', 'page', 'template', 'document'];
  const probe = (check: InputCheck, path: string, names: string[] = [], headers: Record<string, string> = {}): InputProbe => ({ check, path, names, headers });
  return [
    probe('security.web.host_header', address('/', [['security-check', word]]), [], { 'x-forwarded-host': FAR_HOST }),
    ...places.map((place) => probe('security.web.reflection', address(place.path, place.names.map((name, index) => [name, `${word}${index}${MARKUP}`] as const)), place.names)),
    probe('security.web.reflection', `/${word}0${encodeURIComponent(MARKUP).replace(/'/g, '%27')}`, ['path']),
    ...places.map((place) => probe('security.web.sql_error', address(place.path, place.names.map((name) => [name, `1'`] as const)), place.names)),
    ...places.slice(0, 3).flatMap((place) => FORMULAS.map((formula) => probe('security.web.template', address(place.path, place.names.map((name, index) => [name, `${word}${index}${formula(`${SUM.left}*${SUM.right}`)}`] as const)), place.names))),
    ...places.slice(0, 3).flatMap((place) => COMMANDS.map((command) => probe('security.web.command', address(place.path, place.names.map((name, index) => [name, `1${command(`${word}${index}`, `${SUM.left}*${SUM.right}`)}`] as const)), place.names))),
    ...['/..%2f..%2f..%2f..%2f..%2fetc%2fpasswd', '/static/..%2f..%2f..%2f..%2f..%2fetc%2fpasswd', '/static../../../../../etc/passwd', '/assets../../../../../etc/passwd', '/%2e%2e/%2e%2e/%2e%2e/%2e%2e/etc/passwd'].map((path) => probe('security.web.traversal', path)),
    probe('security.web.traversal', address('/', files.map((name) => [name, '../../../../../../etc/passwd'] as const)), files),
    probe('security.web.splitting', `/${word}%0d%0aX-Security-Check:%20${word}`),
    probe('security.web.splitting', `/?next=%0d%0aX-Security-Check:%20${word}`, ['next']),
  ];
}

function headerText(headers: HeaderBag, name: string): string {
  const value = headers[name];
  return Array.isArray(value) ? value.join(', ') : (value ?? '');
}

function markup(answer: InputAnswer): boolean {
  const type = headerText(answer.headers, 'content-type');
  return type ? /html|svg|xml/i.test(type) : /<html|<!doctype/i.test(answer.body);
}

export function inputHit(probe: InputProbe, answer: InputAnswer, marker: string, before: string): InputHit | null {
  const word = wordOf(marker);
  const hit = (what: string, severity: Severity): InputHit => ({ check: probe.check, path: probe.path, what, severity });
  switch (probe.check) {
    case 'security.web.host_header':
      if (headerText(answer.headers, 'location').includes(FAR_HOST)) return hit('Location', 'WARN');
      return answer.body.includes(FAR_HOST) ? hit('x-forwarded-host', 'WARN') : null;
    case 'security.web.reflection': {
      if (!markup(answer)) return null;
      const names = probe.names.filter((_name, index) => answer.body.includes(`${word}${index}${MARKUP}`));
      return names.length ? hit(names.join(', '), /default-src|script-src/i.test(headerText(answer.headers, 'content-security-policy')) ? 'WARN' : 'CRIT') : null;
    }
    case 'security.web.sql_error': {
      const sign = SQL_SIGNS.exec(answer.body)?.[0];
      return sign && !SQL_SIGNS.test(before) ? hit(sign.slice(0, 80), 'CRIT') : null;
    }
    case 'security.web.template':
    case 'security.web.command': {
      const names = probe.names.filter((_name, index) => answer.body.includes(`${word}${index}${SUM.answer}`));
      return names.length ? hit(names.join(', '), 'CRIT') : null;
    }
    case 'security.web.traversal':
      return answer.status === 200 && /^root:[^:\n]*:0:0:/m.test(answer.body) ? hit('/etc/passwd', 'CRIT') : null;
    case 'security.web.splitting':
      return headerText(answer.headers, 'x-security-check').includes(word) ? hit('X-Security-Check', 'WARN') : null;
  }
}
