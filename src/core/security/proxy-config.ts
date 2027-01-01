import type { NginxDirective } from '../proxies/nginx';
import { parseNginx, walkNginx } from '../proxies/nginx';
import type { ProxyEngine } from '../resources/kinds';
import type { Severity } from '../rules/types';
import type { CheckOutcome } from './checks';
import { failed, passed, skipped, worstOf } from './checks';
import { listed } from './stores';

export const PROXY_CONFIG_CHECKS = ['security.proxy.tls', 'security.proxy.paths', 'security.proxy.injection', 'security.proxy.trust', 'security.proxy.status', 'security.proxy.logs'] as const;
export type ProxyConfigCheck = (typeof PROXY_CONFIG_CHECKS)[number];

export interface ConfigText {
  path: string;
  text: string;
}

export interface ConfigHit {
  check: ProxyConfigCheck;
  file: string;
  line: number | null;
  what: string;
  severity: Severity;
}

type Add = (check: ProxyConfigCheck, line: number | null, what: string, severity: Severity) => void;

const WEAK_CIPHER = /^\+?(RC4|3DES|DES|DES-CBC3-SHA|MD5|EXPORT\d*|EXP|NULL|aNULL|eNULL|ADH|LOW|IDEA|SEED)$/i;
const ANYWHERE = /^(0\.0\.0\.0\/0|::\/0|\*)$/;

function weakCiphers(value: string): string[] {
  return value.split(/[:\s,]+/).filter((item) => WEAK_CIPHER.test(item));
}

const TAKEN_FROM_REQUEST = /\$\{?(arg_\w+|args|query_string|http_\w+|cookie_\w+|host)\b/;
const DECODED = /\$\{?(uri|document_uri)\b/;
const GUARDS = new Set(['allow', 'deny', 'auth_basic', 'auth_request', 'auth_jwt']);

function shown(directive: NginxDirective): string {
  return `${directive.name} ${directive.args.join(' ')}`.trim().slice(0, 160);
}

function nginxHits(text: string, add: Add): void {
  walkNginx(parseNginx(text), (directive, parents, siblings) => {
    const { name, args, line } = directive;
    const guarded = [siblings, ...parents.map((parent) => parent.block ?? [])].some((items) => items.some((item) => GUARDS.has(item.name) && !(item.name === 'auth_basic' && item.args[0] === 'off')));
    const location = [...parents].reverse().find((parent) => parent.name === 'location');
    switch (name) {
      case 'ssl_protocols': {
        const old = args.filter((item) => /^(SSLv2|SSLv3|TLSv1|TLSv1\.1)$/i.test(item));
        if (old.length) add('security.proxy.tls', line, `ssl_protocols ${old.join(' ')}`, 'WARN');
        break;
      }
      case 'ssl_ciphers': {
        const weak = weakCiphers(args.join(':'));
        if (weak.length) add('security.proxy.tls', line, `ssl_ciphers ${weak.join(':')}`, 'WARN');
        break;
      }
      case 'alias':
        if (location && !/^(~\*?|=)$/.test(location.args[0] ?? '') && (args[0] ?? '').endsWith('/') && !(location.args[location.args.length - 1] ?? '').endsWith('/')) add('security.proxy.paths', location.line, `location ${location.args.join(' ')} → alias ${args[0]}`, 'CRIT');
        break;
      case 'autoindex':
        if (args[0] === 'on') add('security.proxy.paths', line, `autoindex on${location ? ` (${location.args.join(' ')})` : ''}`, 'WARN');
        break;
      case 'root':
        if (/^\/(etc(\/.*)?|root|home|var|usr|proc)?\/?$/.test(args[0] ?? '')) add('security.proxy.paths', line, `root ${args[0]}`, 'CRIT');
        break;
      case 'proxy_pass':
      case 'fastcgi_pass':
      case 'uwsgi_pass':
      case 'grpc_pass': {
        const target = (args[0] ?? '').replace(/^[a-z]+:\/\//i, '');
        const place = target.split('/')[0];
        const taken = TAKEN_FROM_REQUEST.exec(place)?.[1];
        if (taken) add('security.proxy.injection', line, shown(directive), taken === 'host' ? 'WARN' : 'CRIT');
        else if (DECODED.test(target)) add('security.proxy.injection', line, shown(directive), 'WARN');
        break;
      }
      case 'return':
      case 'rewrite':
      case 'add_header':
      case 'proxy_set_header':
        if (args.some((item) => DECODED.test(item))) add('security.proxy.injection', line, shown(directive), 'WARN');
        break;
      case 'set_real_ip_from':
        if (ANYWHERE.test(args[0] ?? '')) add('security.proxy.trust', line, shown(directive), 'WARN');
        break;
      case 'stub_status':
        if (!guarded) add('security.proxy.status', line, `stub_status${location ? ` (${location.args.join(' ')})` : ''}`, 'INFO');
        break;
      case 'api':
        if (location && !guarded) add('security.proxy.status', line, `api ${args.join(' ')} (${location.args.join(' ')})`, args.includes('write=on') ? 'CRIT' : 'WARN');
        break;
      case 'access_log':
        if (args[0] === 'off' && !location) add('security.proxy.logs', line, `access_log off (${parents[parents.length - 1]?.name ?? 'http'})`, 'INFO');
        break;
      default:
    }
  });
}

interface Section {
  name: string;
  line: number;
  lines: { text: string; line: number }[];
}

function haproxySections(text: string): Section[] {
  const out: Section[] = [];
  text.split('\n').forEach((source, index) => {
    const body = source.replace(/(^|\s)#.*$/, '').trimEnd();
    if (!body.trim()) return;
    if (/^\S/.test(body)) out.push({ name: body.trim(), line: index + 1, lines: [] });
    else out[out.length - 1]?.lines.push({ text: body.trim(), line: index + 1 });
  });
  return out;
}

function haproxyHits(text: string, add: Add): void {
  const sections = haproxySections(text);
  for (const section of sections) {
    for (const { text: line, line: at } of section.lines) {
      const old = /\b(ssl-min-ver\s+(?:SSLv3|TLSv1\.0|TLSv1\.1)|force-(?:sslv3|tlsv10|tlsv11))\b/i.exec(line)?.[1];
      if (old) add('security.proxy.tls', at, old, 'WARN');
      const ciphers = /^ssl-default-(?:bind|server)-ciphers\s+(\S+)|\bciphers\s+(\S+)/.exec(line);
      const weak = weakCiphers(ciphers?.[1] ?? ciphers?.[2] ?? '');
      if (weak.length) add('security.proxy.tls', at, `ciphers ${weak.join(':')}`, 'WARN');
    }
    const stats = section.lines.find((item) => /^stats\s+(enable|uri)\b/.test(item.text));
    if (stats && !section.lines.some((item) => /^stats\s+(auth|http-request\s+(auth|deny))\b/.test(item.text) || /^http-request\s+(auth|deny)\b/.test(item.text))) {
      const admin = section.lines.some((item) => /^stats\s+admin\b/.test(item.text));
      add('security.proxy.status', stats.line, `${section.name}: ${stats.text}`, admin ? 'CRIT' : 'WARN');
    }
  }
  if (sections.length && !sections.some((section) => section.lines.some((item) => /^log\s+\S/.test(item.text)))) add('security.proxy.logs', null, 'no log line', 'INFO');
}

function lineAt(text: string, index: number): number {
  return text.slice(0, index).split('\n').length;
}

function find(text: string, pattern: RegExp, add: Add, check: ProxyConfigCheck, severity: Severity, what?: (match: RegExpExecArray) => string): boolean {
  const match = pattern.exec(text);
  if (!match) return false;
  add(check, lineAt(text, match.index), (what?.(match) ?? match[0]).replace(/\s+/g, ' ').trim().slice(0, 160), severity);
  return true;
}

function traefikHits(text: string, add: Add): void {
  find(text, /minVersion["']?\s*[:=]\s*["']?VersionTLS1[01]\b/i, add, 'security.proxy.tls', 'WARN');
  find(text, /--api\.insecure(=true)?\b|\bapi["']?\s*:\s*(?:\n\s+[^\n]*){0,6}?\n?\s*["']?insecure["']?\s*:\s*true|\[api\][^[]*?insecure\s*=\s*true/i, add, 'security.proxy.status', 'CRIT', () => 'api.insecure: true');
  find(text, /forwardedHeaders["'.]?\s*[:\].]?\s*(?:\n?\s*[^\n]*){0,3}?insecure["']?\s*[:=]\s*true/i, add, 'security.proxy.trust', 'WARN', () => 'forwardedHeaders.insecure: true');
  find(text, /trustedIPs["']?\s*[:=][\s\S]{0,120}?0\.0\.0\.0\/0/i, add, 'security.proxy.trust', 'WARN', () => 'trustedIPs 0.0.0.0/0');
}

function caddyHits(text: string, add: Add): void {
  find(text, /^\s*admin\s+(?::|0\.0\.0\.0:|\[::\]:)\d+|"admin"\s*:\s*\{[^}]*"listen"\s*:\s*"(?::|0\.0\.0\.0:|\[::\]:)\d+"/m, add, 'security.proxy.status', 'CRIT');
  find(text, /^\s*file_server\b[^\n{]*\bbrowse\b|"browse"\s*:\s*\{/m, add, 'security.proxy.paths', 'WARN', () => 'file_server browse');
  find(text, /^\s*root\s+(?:\*\s+)?\/(?:etc|root|home)?\s*$|"root"\s*:\s*"\/(?:etc|root|home)?"/m, add, 'security.proxy.paths', 'CRIT');
  find(text, /^\s*reverse_proxy\s+[^\n]*\{(?:query|header|cookie|http\.request\.(?:uri\.query|header|cookie))\.[^}]*\}|"dial"\s*:\s*"[^"]*\{http\.request\.(?:uri\.query|header|cookie)[^"]*"/m, add, 'security.proxy.injection', 'CRIT');
  find(text, /trusted_proxies\s+static\s+[^\n]*0\.0\.0\.0\/0|"trusted_proxies"\s*:\s*\{[^}]*"0\.0\.0\.0\/0"/, add, 'security.proxy.trust', 'WARN', () => 'trusted_proxies 0.0.0.0/0');
  find(text, /^\s*protocols\s+tls1\.[01]\b|"protocol_min"\s*:\s*"tls1\.[01]"/m, add, 'security.proxy.tls', 'WARN');
}

function apacheHits(text: string, add: Add): void {
  text.split('\n').forEach((source, index) => {
    const line = source.replace(/^\s*#.*$/, '').trim();
    const at = index + 1;
    const protocols = /^SSLProtocol\s+(.+)$/i.exec(line)?.[1];
    if (protocols) {
      const words = protocols.split(/\s+/);
      const old = ['SSLv3', 'TLSv1', 'TLSv1.1'].filter((name) => words.some((word) => word.toLowerCase() === name.toLowerCase() || word.toLowerCase() === `+${name.toLowerCase()}`) || (name !== 'SSLv3' && words.some((word) => /^\+?all$/i.test(word)) && !words.some((word) => word.toLowerCase() === `-${name.toLowerCase()}`)));
      if (old.length) add('security.proxy.tls', at, `SSLProtocol ${old.join(' ')}`, 'WARN');
    }
    const weak = weakCiphers(/^SSLCipherSuite\s+(.+)$/i.exec(line)?.[1] ?? '');
    if (weak.length) add('security.proxy.tls', at, `SSLCipherSuite ${weak.join(':')}`, 'WARN');
    if (/^Options\b/i.test(line) && /(^|\s)\+?Indexes\b/i.test(line.replace(/^Options/i, ''))) add('security.proxy.paths', at, line.slice(0, 120), 'WARN');
    if (/^RewriteRule\s/i.test(line) && /\s"?https?:\/\/(\$\d|%\d|%\{(QUERY_STRING|HTTP[:_]|REQUEST_URI))/i.test(line) && /\[[^\]]*\b(P|proxy)\b[^\]]*\]/i.test(line)) add('security.proxy.injection', at, line.slice(0, 160), 'CRIT');
    if (/^RemoteIP(TrustedProxy|InternalProxy)\s+(0\.0\.0\.0\/0|::\/0)/i.test(line)) add('security.proxy.trust', at, line, 'WARN');
  });
  for (const block of text.matchAll(/<Location(?:Match)?\s+([^>]+)>([\s\S]*?)<\/Location(?:Match)?>/gi)) {
    if (!/^\s*SetHandler\s+"?server-(status|info)"?/im.test(block[2])) continue;
    if (!/^\s*(Require\s+(?!all\s+granted)|AuthType\s|Deny\s+from)/im.test(block[2])) add('security.proxy.status', lineAt(text, block.index ?? 0), `Location ${block[1].trim()}`, 'WARN');
  }
  for (const block of text.matchAll(/<Directory\s+"?\/"?\s*>([\s\S]*?)<\/Directory>/gi)) if (/^\s*Require\s+all\s+granted/im.test(block[1])) add('security.proxy.paths', lineAt(text, block.index ?? 0), '<Directory /> Require all granted', 'CRIT');
}

function envoyHits(text: string, add: Add): void {
  find(text, /tls_minimum_protocol_version["']?\s*:\s*["']?TLSv1_[01]\b/i, add, 'security.proxy.tls', 'WARN');
  find(text, /["']?admin["']?\s*:\s*\{?[\s\S]{0,400}?address["']?\s*:\s*["']?(0\.0\.0\.0|::)["']?/i, add, 'security.proxy.status', 'WARN', () => 'admin 0.0.0.0');
}

const READERS: Partial<Record<ProxyEngine, { read: (text: string, add: Add) => void; checks: readonly ProxyConfigCheck[]; logs: RegExp | null; main: RegExp }>> = {
  nginx: { read: nginxHits, checks: PROXY_CONFIG_CHECKS, logs: null, main: /./ },
  nginx_plus: { read: nginxHits, checks: PROXY_CONFIG_CHECKS, logs: null, main: /./ },
  haproxy: { read: haproxyHits, checks: ['security.proxy.tls', 'security.proxy.status', 'security.proxy.logs'], logs: null, main: /./ },
  traefik: { read: traefikHits, checks: ['security.proxy.tls', 'security.proxy.trust', 'security.proxy.status', 'security.proxy.logs'], logs: /accessLog/i, main: /traefik\.(ya?ml|toml)$/i },
  caddy: { read: caddyHits, checks: PROXY_CONFIG_CHECKS, logs: /^\s*log\b|"logs"\s*:/m, main: /(Caddyfile|\/config\/)$/ },
  apache: { read: apacheHits, checks: PROXY_CONFIG_CHECKS, logs: /^\s*(CustomLog|TransferLog)\b/im, main: /(httpd|apache2)\.conf$/ },
  envoy: { read: envoyHits, checks: ['security.proxy.tls', 'security.proxy.status', 'security.proxy.logs'], logs: /access_log/i, main: /envoy\.ya?ml$|config_dump/i },
};

export function configHits(engine: ProxyEngine, files: readonly ConfigText[]): ConfigHit[] {
  const reader = READERS[engine];
  if (!reader) return [];
  const out: ConfigHit[] = [];
  for (const file of files) {
    try {
      reader.read(file.text, (check, line, what, severity) => out.push({ check, file: file.path, line, what, severity }));
    } catch {
      continue;
    }
  }
  if (reader.logs && files.some((file) => reader.main.test(file.path)) && !files.some((file) => reader.logs?.test(file.text))) out.push({ check: 'security.proxy.logs', file: files.find((file) => reader.main.test(file.path))?.path ?? '', line: null, what: 'no access log', severity: 'INFO' });
  return out;
}

export function proxyConfigOutcomes(engine: ProxyEngine, files: readonly ConfigText[] | null): CheckOutcome[] {
  if (!files?.length) return PROXY_CONFIG_CHECKS.map((key) => skipped(key, 'noConfig'));
  const reader = READERS[engine];
  const hits = configHits(engine, files);
  return PROXY_CONFIG_CHECKS.map((key) => {
    if (!reader?.checks.includes(key)) return skipped(key, 'notApplicable');
    const own = hits.filter((hit) => hit.check === key);
    if (!own.length) return passed(key, { files: files.length });
    return failed(key, worstOf(own.map((hit) => hit.severity)) ?? 'WARN', { count: own.length, items: listed(own.map((hit) => hit.what), 3), file: own[0].file, line: own[0].line ?? 0 }, { places: own.slice(0, 40).map((hit) => ({ file: hit.file, line: hit.line, what: hit.what })) });
  });
}
