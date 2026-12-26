import { MASKED } from '../hosts/mask';
import type { ProxyEngine } from '../resources/kinds';

export interface ConfigFile {
  path: string;
  text: string;
  size: number;
  hidden: boolean;
}

export const CONFIG_DIRS: Record<ProxyEngine, readonly string[]> = {
  nginx: ['/etc/nginx', '/usr/local/openresty/nginx/conf'],
  nginx_plus: ['/etc/nginx'],
  traefik: ['/etc/traefik'],
  caddy: ['/etc/caddy'],
  haproxy: ['/usr/local/etc/haproxy', '/etc/haproxy'],
  envoy: ['/etc/envoy'],
  apache: ['/usr/local/apache2/conf', '/etc/apache2', '/etc/httpd'],
  other: [],
};

export const MAIN_CONFIG = /(^|\/)(nginx\.conf|Caddyfile|haproxy\.cfg|traefik\.(ya?ml|toml)|envoy\.ya?ml|httpd\.conf|apache2\.conf)$/;

const SKIPPED = /(^|\/)(mime\.types|magic|koi-(utf|win)|win-utf|(?:fastcgi|scgi|uwsgi)_params|fastcgi\.conf|modules(?:-available)?\/.*\.so|.*\.default)$/;
const SECRET_FILE = /(^|\/)(\.?htpasswd[^/]*|[^/]*\.(key|p12|pfx|jks|keytab)|acme\.json|id_[a-z0-9]+)$/i;
const CERTIFICATE = /\.(crt|cer|pem|der)$/i;
export const TEXT_LIMIT = 256 * 1024;

export function secretFile(path: string, body: string): boolean {
  return SECRET_FILE.test(path) || /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(body);
}

export function skippedFile(path: string): boolean {
  return SKIPPED.test(path) || CERTIFICATE.test(path);
}

const SECRET_WORD = '(?:passw(?:or)?d(?!less)|passwd|secret|token|api[-_]?key|private[-_]?key|access[-_]?key|credentials?)';
const NAMED = new RegExp(`((?:^|[\\s{;"',(?&])["']?)([\\w.-]*${SECRET_WORD}[\\w.-]*)(["']?(?:\\s*[:=]\\s*|\\s+))("(?:[^"\\\\\\n]|\\\\.)*"|'(?:[^'\\\\\\n]|\\\\.)*'|[^\\s"';,{}:=][^\\s"';,{}]*)`, 'gim');
const BLOCK = new RegExp(`^([ \\t]*)((?:- )?["']?[\\w.-]*${SECRET_WORD}[\\w.-]*["']?\\s*:\\s*[|>][+-]?\\d*[ \\t]*\\n)((?:\\1[ \\t]+\\S.*(?:\\n|$)|[ \\t]*\\n)+)`, 'gim');
const PLAIN_STARTS = new Set(['min', 'max', 'show', 'hide', 'allow', 'force', 'has', 'is', 'enable', 'disable', 'ignore']);
const PLAIN_ENDS = new Set(['type', 'types', 'attempts', 'failures', 'length', 'lifetime', 'days', 'expiry', 'expiration', 'expires', 'url', 'uri', 'endpoint', 'path', 'file', 'filename', 'name', 'names', 'algorithm', 'policy', 'state', 'count', 'enabled', 'issuer']);
const OPEN_VALUE = /^(?:\$\w+|\$?\{[^}]*\}|on|off|true|false|null|file|\/[\w./-]+|[|>][+-]?\d*)$/i;
const STATS_LOGIN = /(\bstats\s+auth\s+[^\s:]+:)\S+/g;
const HEADER = /((?:proxy_set_header|add_header|header_up|request_header|http-request\s+set-header|RequestHeader\s+set|set)\s+["']?\$?(?:authorization|x-api-key|x-auth-token|proxy-authorization|cookie|api_?key|token)["']?\s+)("[^"\n]*"|'[^'\n]*'|[^\s;]+)/gim;
const HASHES = /\$(?:2[abxy]|apr1|1|5|6|argon2id?)\$[^\s"';]+|\{SHA\}[A-Za-z0-9+/=]+/g;
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/g;
const URL_LOGIN = /\b([a-z][a-z0-9+.-]*:\/\/[^\s/:@"']*:)[^\s/@"']+@/gi;

function plainName(name: string, alone = false): boolean {
  if (name.toLowerCase() === 'server_tokens') return true;
  const parts = name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  if (!parts.length || (parts.length === 1 && !alone)) return false;
  return (parts.length > 1 && PLAIN_STARTS.has(parts[0])) || PLAIN_ENDS.has(parts[parts.length - 1]);
}

function bareValue(value: string): { text: string; quote: string } {
  const quote = /^(["'])[\s\S]*\1$/.exec(value)?.[1] ?? '';
  return { text: quote ? value.slice(1, -1) : value, quote };
}

export function maskConfig(body: string): string {
  return body
    .replace(/-----BEGIN ([A-Z ]*PRIVATE KEY)-----[\s\S]*?-----END \1-----/g, MASKED)
    .replace(HASHES, MASKED)
    .replace(BEARER, `$1 ${MASKED}`)
    .replace(URL_LOGIN, `$1${MASKED}@`)
    .replace(HEADER, (all, name: string, value: string) => (/^["']?\$[\w]+["']?$|^["']{2}$|^["']?\{[^}]*\}["']?$/.test(value) ? all : `${name}${MASKED}`))
    .replace(STATS_LOGIN, `$1${MASKED}`)
    .replace(BLOCK, (all, indent: string, head: string) => (plainName(/[\w.-]+/.exec(head.replace(/^- /, ''))?.[0] ?? '') ? all : `${indent}${head}${indent}  ${MASKED}\n`))
    .replace(NAMED, (all, lead: string, name: string, gap: string, value: string) => {
      const { text, quote } = bareValue(value);
      return !text || text === MASKED || plainName(name) || OPEN_VALUE.test(text) ? all : `${lead}${name}${gap}${quote}${MASKED}${quote}`;
    });
}

const HIDDEN_KEY = /passw(?:or)?d(?!less)|passwd|secret|token|private[-_]?key|api[-_]?key|access[-_]?key|credential|hash|^(?:proxy-)?authorization$|^(?:set-)?cookie$/i;

function hiddenKey(key: string): boolean {
  return HIDDEN_KEY.test(key) && !plainName(key);
}

function maskAll(value: unknown, depth: number): unknown {
  if (typeof value === 'string') return !value || OPEN_VALUE.test(value) ? value : MASKED;
  if (typeof value === 'number') return MASKED;
  if (value === null || typeof value !== 'object') return value;
  if (depth > 40) return MASKED;
  if (Array.isArray(value)) return value.map((item) => maskAll(item, depth + 1));
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, plainName(key, true) ? maskJson(item, depth + 1) : maskAll(item, depth + 1)]));
}

export function maskJson(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return maskConfig(value);
  if (value === null || typeof value !== 'object') return value;
  if (depth > 40) return MASKED;
  if (Array.isArray(value)) return value.map((item) => maskJson(item, depth + 1));
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, hiddenKey(key) ? maskAll(item, depth + 1) : maskJson(item, depth + 1)]));
}
