import { parseRange } from '../../net/cidr';
import { blockSnippets, cidrText } from '../blocks';
import { cloudWall } from './clouds';
import type { GuideBuilder, GuideCare, GuideCode, GuideLink, GuideSubject } from './model';
import { code, options, records, shell, textOf } from './model';
import type { EngineText } from './places';
import { engineCodes, reloadCodes } from './places';
import { SAFE_CODE, SAFE_LINKS, closedCodes, loginRates } from './web';

const LINKS: Record<'exploit' | 'probe' | 'login' | 'flood' | 'bots' | 'identity' | 'breach', GuideLink[]> = {
  exploit: [{ name: 'OWASP: injection prevention', url: 'https://cheatsheetseries.owasp.org/cheatsheets/Injection_Prevention_Cheat_Sheet.html' }],
  probe: [{ name: 'OWASP: attack surface analysis', url: 'https://cheatsheetseries.owasp.org/cheatsheets/Attack_Surface_Analysis_Cheat_Sheet.html' }],
  login: [{ name: 'OWASP: credential stuffing prevention', url: 'https://cheatsheetseries.owasp.org/cheatsheets/Credential_Stuffing_Prevention_Cheat_Sheet.html' }],
  flood: [{ name: 'OWASP: denial of service', url: 'https://cheatsheetseries.owasp.org/cheatsheets/Denial_of_Service_Cheat_Sheet.html' }],
  bots: [{ name: 'Google: robots.txt', url: 'https://developers.google.com/search/docs/crawling-indexing/robots/intro' }],
  identity: [
    { name: 'OWASP: multifactor authentication', url: 'https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html' },
    { name: 'ZITADEL: default settings', url: 'https://zitadel.com/docs/guides/manage/console/default-settings' },
  ],
  breach: [{ name: 'NIST SP 800-61: incident response', url: 'https://csrc.nist.gov/pubs/sp/800/61/r3/final' }],
};

export type AttackGuideKind = keyof typeof LINKS;

const CODE_OF: Partial<Record<string, keyof typeof SAFE_CODE>> = { sqli: 'sql', xss: 'html', traversal: 'path', command: 'command', ssrf: 'request' };

const WEB = new Set(['webapp', 'api', 'proxy', 'zitadel']);

function addressesOf(evidence: Record<string, unknown>, params: Record<string, unknown>): string[] {
  const found = records(evidence.sources).map((item) => textOf(item.address)).filter(Boolean);
  const list = found.length ? found : [textOf(params.address)].filter(Boolean);
  return [...new Set(list.filter((address) => parseRange(address)))].slice(0, 20);
}

/** The lines that keep some addresses out: at the proxy for sites, at the firewall for everything else. */
export function blockCodes(subject: GuideSubject, addresses: readonly string[]): GuideCode[] {
  const snippets = blockSnippets(addresses);
  if (!snippets.length) return [];
  const cloud = cloudWall(subject, addresses.map(cidrText));
  if (subject.kind !== null && WEB.has(subject.kind)) {
    const text: EngineText = Object.fromEntries(snippets.filter((snippet) => snippet.kind !== 'ufw' && snippet.kind !== 'iptables').map((snippet) => [snippet.kind, snippet.body]));
    const engines = engineCodes(subject, text);
    return options([...engines, ...(subject.kind === 'proxy' ? [] : (cloud ?? []))], 'proxy');
  }
  if (cloud) return cloud;
  const wall = subject.host.type === 'docker' && !subject.host.unit ? 'iptables' : 'ufw';
  return snippets.filter((snippet) => snippet.kind === wall).map((snippet) => shell(snippet.body, 'server'));
}

function routes(evidence: Record<string, unknown>, answered: boolean): string[] {
  return [
    ...new Set(
      records(evidence.routes)
        .filter((item) => !answered || Number(item.answered) > 0)
        .map((item) => textOf(item.path).split('?')[0])
        .filter((path) => /^\/[\w./~%+@-]+$/.test(path)),
    ),
  ].slice(0, 6);
}

export const attackGuide =
  (kind: AttackGuideKind, care: GuideCare | GuideCare[] = 'block'): GuideBuilder =>
  (subject, { params, evidence }) => {
    const site = subject.kind !== null && WEB.has(subject.kind);
    const blocks = blockCodes(subject, addressesOf(evidence, params));
    const closed: GuideCode[] = [];
    const more: GuideCode[] = [];
    const links = [...LINKS[kind]];
    if (site && kind === 'login') closed.push(...loginRates(subject, routes(evidence, false).slice(0, 2)));
    if (site && kind === 'flood') closed.push(...loginRates(subject, []));
    if (site && kind === 'probe') {
      const open = routes(evidence, true);
      if (open.length) closed.push(...closedCodes(subject, open));
    }
    if (kind === 'exploit' || kind === 'breach') {
      const known = CODE_OF[textOf(evidence.type)];
      if (known) {
        more.push(...SAFE_CODE[known]());
        links.unshift(SAFE_LINKS[known]);
      }
    }
    if (site && kind === 'bots') more.push(code('robots', 'txt', 'User-agent: *\nDisallow: /YOUR_PATH/\nCrawl-delay: 10'));
    return { change: [...options([...blocks, ...closed], 'proxy'), ...more], apply: site ? reloadCodes(subject) : [], care, links };
  };
