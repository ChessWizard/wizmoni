import type { Severity } from '../rules/types';
import type { CheckOutcome } from './checks';
import { failed, passed, skipped, unreadable, worstOf } from './checks';
import { listed } from './stores';

const SECOND_LEVEL = new Set(['co', 'com', 'net', 'org', 'gov', 'edu', 'ac', 'gen', 'web', 'info', 'biz', 'name', 'av', 'bel', 'bbs', 'dr', 'k12', 'mil', 'pol', 'tel', 'tsk', 'tv', 'ltd', 'plc', 'me', 'sch', 'nhs', 'or', 'ne', 'go', 'ad', 'gob', 'nom', 'in', 'id', 'firm', 'ind', 'res']);
const SHARED = /(^|\.)(run\.app|appspot\.com|web\.app|firebaseapp\.com|cloudfunctions\.net|vercel\.app|netlify\.app|pages\.dev|workers\.dev|github\.io|gitlab\.io|herokuapp\.com|onrender\.com|fly\.dev|railway\.app|azurewebsites\.net|azurecontainerapps\.io|cloudfront\.net|amazonaws\.com|ngrok\.io|ngrok-free\.app|trycloudflare\.com|sslip\.io|nip\.io)$/i;

export function isName(host: string): boolean {
  return /^(?=.{1,253}$)([a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/i.test(host) && !/\.(local|internal|lan|corp|test|example|invalid|localhost)$/i.test(host);
}

/** The part of a host name that is registered, such as example.com or example.com.tr; null for shared hosting names. */
export function registeredDomain(host: string): string | null {
  const name = host.toLowerCase().replace(/\.$/, '');
  if (!isName(name) || SHARED.test(name)) return null;
  const labels = name.split('.');
  if (labels.length <= 2) return name;
  const take = labels[labels.length - 1].length === 2 && SECOND_LEVEL.has(labels[labels.length - 2]) ? 3 : 2;
  return labels.slice(-take).join('.');
}

export interface DomainFacts {
  domain: string;
  spf: string[] | null;
  dmarc: string[] | null;
  mail: boolean | null;
  caa: { issue: string[]; at: string } | null | 'none';
  error: string | null;
}

export interface MailProblem {
  domain: string;
  what: ('spfMissing' | 'spfOpen' | 'spfTwice' | 'dmarcMissing' | 'dmarcWatching')[];
}

export function mailProblem(facts: DomainFacts): MailProblem | null {
  if (facts.spf === null || facts.dmarc === null) return null;
  const spf = facts.spf.filter((text) => /^v=spf1\b/i.test(text.trim()));
  const dmarc = facts.dmarc.find((text) => /^v=DMARC1\b/i.test(text.trim()));
  const policy = /;\s*p\s*=\s*(\w+)/i.exec(dmarc ?? '')?.[1]?.toLowerCase();
  const what: MailProblem['what'] = [
    ...(!spf.length ? ['spfMissing' as const] : []),
    ...(spf.length > 1 ? ['spfTwice' as const] : []),
    ...(spf.some((text) => /(^|\s)(\+all|\?all|all)(\s|$)/i.test(text)) ? ['spfOpen' as const] : []),
    ...(!dmarc ? ['dmarcMissing' as const] : policy !== 'quarantine' && policy !== 'reject' ? ['dmarcWatching' as const] : []),
  ];
  return what.length ? { domain: facts.domain, what } : null;
}

const MAIL_WORDS: Record<MailProblem['what'][number], string> = { spfMissing: 'no SPF', spfOpen: 'SPF allows everyone', spfTwice: 'two SPF records', dmarcMissing: 'no DMARC', dmarcWatching: 'DMARC p=none' };

export function mailOutcome(facts: readonly DomainFacts[]): CheckOutcome {
  const key = 'security.mail.spoofing';
  if (!facts.length) return skipped(key, 'noAddress');
  const read = facts.filter((item) => item.spf !== null && item.dmarc !== null);
  if (!read.length) return unreadable(key, facts[0].error ?? '');
  const weak = read.flatMap((item) => mailProblem(item) ?? []);
  if (!weak.length) return passed(key, { domains: read.map((item) => item.domain) });
  const severity: Severity = weak.some((item) => item.what.some((what) => what !== 'dmarcWatching')) ? 'WARN' : 'INFO';
  return failed(key, severity, { count: weak.length, items: listed(weak.map((item) => `${item.domain}: ${item.what.map((what) => MAIL_WORDS[what]).join(', ')}`), 4), domain: weak[0].domain }, { domains: weak.map((item) => ({ ...item, spf: read.find((fact) => fact.domain === item.domain)?.spf, dmarc: read.find((fact) => fact.domain === item.domain)?.dmarc })) });
}

export function caaOutcome(facts: readonly DomainFacts[]): CheckOutcome {
  const key = 'security.dns.caa';
  if (!facts.length) return skipped(key, 'noAddress');
  const read = facts.filter((item) => item.caa !== null);
  if (!read.length) return unreadable(key, facts[0].error ?? '');
  const open = read.filter((item) => item.caa === 'none');
  return open.length ? failed(key, 'INFO', { count: open.length, items: listed(open.map((item) => item.domain)), domain: open[0].domain }, { domains: open.map((item) => item.domain) }) : passed(key, { domains: read.map((item) => ({ domain: item.domain, caa: item.caa })) });
}

export interface AliasFacts {
  host: string;
  target: string | null;
  resolves: boolean | null;
  body: string | null;
}

const CLAIMABLE: readonly { service: string; host: RegExp; sign: RegExp | null }[] = [
  { service: 'GitHub Pages', host: /\.github\.io$/i, sign: /There isn't a GitHub Pages site here/i },
  { service: 'Heroku', host: /\.herokuapp\.com$|\.herokudns\.com$/i, sign: /No such app|herokucdn\.com\/error-pages\/no-such-app/i },
  { service: 'Amazon S3', host: /\.s3[.-][\w.-]*amazonaws\.com$/i, sign: /NoSuchBucket|The specified bucket does not exist/i },
  { service: 'Google Cloud Storage', host: /^c\.storage\.googleapis\.com$/i, sign: /NoSuchBucket|The specified bucket does not exist/i },
  { service: 'Azure', host: /\.(azurewebsites\.net|cloudapp\.net|cloudapp\.azure\.com|trafficmanager\.net|blob\.core\.windows\.net|azureedge\.net)$/i, sign: /404 Web Site not found/i },
  { service: 'Netlify', host: /\.netlify\.(app|com)$/i, sign: /Not Found - Request ID/i },
  { service: 'Vercel', host: /\.vercel(-dns)?\.(app|com)$/i, sign: /DEPLOYMENT_NOT_FOUND|The deployment could not be found on Vercel/i },
  { service: 'Shopify', host: /\.myshopify\.com$/i, sign: /Sorry, this shop is currently unavailable/i },
  { service: 'Fastly', host: /\.fastly\.net$/i, sign: /Fastly error: unknown domain/i },
  { service: 'Zendesk', host: /\.zendesk\.com$/i, sign: /Help Center Closed/i },
  { service: 'Surge', host: /\.surge\.sh$/i, sign: /project not found/i },
];

export function danglingAlias(facts: AliasFacts): { host: string; target: string; service: string } | null {
  if (!facts.target) return null;
  const service = CLAIMABLE.find((item) => item.host.test(facts.target ?? ''));
  if (facts.resolves === false) return { host: facts.host, target: facts.target, service: service?.service ?? '' };
  return service?.sign && facts.body && service.sign.test(facts.body) ? { host: facts.host, target: facts.target, service: service.service } : null;
}

export function takeoverOutcome(facts: readonly AliasFacts[]): CheckOutcome {
  const key = 'security.dns.takeover';
  if (!facts.length) return skipped(key, 'noAddress');
  const open = facts.flatMap((item) => danglingAlias(item) ?? []);
  if (!open.length) return passed(key, { names: facts.length, aliases: facts.filter((item) => item.target).map((item) => ({ host: item.host, target: item.target })) });
  return failed(key, worstOf(open.map((item) => (item.service ? 'CRIT' : 'WARN'))) ?? 'WARN', { count: open.length, items: listed(open.map((item) => `${item.host} → ${item.target}`), 4), host: open[0].host, target: open[0].target }, { names: open });
}
