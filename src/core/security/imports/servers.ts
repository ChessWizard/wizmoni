import { coded } from '../../format/coded';
import type { ImportedFinding, ImportedReport, Rating, Raw } from './model';
import { cveIn, cweIn, finding, linksIn, list, lookedAt, moment, ratingOf, raw, scoreOf, scoreRating, text } from './model';
import type { XmlNode } from './xml';
import { child, childText, childrenOf, readXml } from './xml';

const EXPECTED_PORTS = new Set([80, 443]);

function nmapHost(node: XmlNode): { host: string; also: string[]; findings: ImportedFinding[] } | null {
  if (child(node, 'status')?.attributes.state === 'down') return null;
  const addresses = childrenOf(node, 'address').filter((item) => item.attributes.addrtype !== 'mac');
  const names = childrenOf(child(node, 'hostnames'), 'hostname');
  const host = (names.find((item) => item.attributes.type === 'user') ?? names[0])?.attributes.name?.toLowerCase() || addresses[0]?.attributes.addr || '';
  if (!host) return null;
  const findings: ImportedFinding[] = [];
  for (const port of childrenOf(child(node, 'ports'), 'port')) {
    if (child(port, 'state')?.attributes.state !== 'open') continue;
    const number = Number(port.attributes.portid);
    const service = child(port, 'service')?.attributes ?? {};
    const product = [service.product, service.version].filter(Boolean).join(' ');
    const place = `${host}:${number}/${port.attributes.protocol ?? 'tcp'}`;
    findings.push(finding({ rule: `port-${number}`, title: coded('security.import.port', { port: String(number), service: service.name ?? '?' }), rating: EXPECTED_PORTS.has(number) ? 'info' : 'low', place, host, port: number, detail: product }));
    for (const script of childrenOf(port, 'script')) findings.push(...nmapScript(script, { host, port: number, place, product }));
  }
  for (const script of childrenOf(child(node, 'hostscript'), 'script')) findings.push(...nmapScript(script, { host, port: null, place: host, product: '' }));
  return { host, also: [...names.map((item) => item.attributes.name?.toLowerCase() ?? ''), ...addresses.map((item) => item.attributes.addr ?? '')], findings };
}

function portList(services: string): number[] {
  return services.split(',').flatMap((part) => {
    const [from, to = from] = part.split('-').map(Number);
    return Number.isInteger(from) && Number.isInteger(to) && from > 0 && to >= from && to <= 65_535 ? Array.from({ length: to - from + 1 }, (_, index) => from + index) : [];
  });
}

function elements(node: XmlNode): XmlNode[] {
  return node.children.flatMap((item) => [item, ...elements(item)]);
}

function nmapScript(script: XmlNode, at: { host: string; port: number | null; place: string; product: string }): ImportedFinding[] {
  const id = script.attributes.id ?? '';
  const output = (script.attributes.output ?? '').trim();
  const inside = elements(script);
  const base = { place: at.place, host: at.host, port: at.port };
  if (id === 'vulners') {
    const scored = inside.filter((item) => item.name === 'table' && childrenOf(item, 'elem').some((elem) => elem.attributes.key === 'cvss'));
    return scored.flatMap((table) => {
      const values = Object.fromEntries(childrenOf(table, 'elem').map((elem) => [elem.attributes.key, elem.text.trim()]));
      const score = scoreOf(values.cvss);
      if (values.type !== 'cve' || score === null) return [];
      return [finding({ ...base, rule: values.id, title: values.id, pack: { name: at.product || at.place, version: '', fixed: '' }, rating: scoreRating(score), packaged: true, detail: at.product, cve: cveIn(values.id), score, links: [`https://nvd.nist.gov/vuln/detail/${values.id}`] })];
    });
  }
  const state = inside.find((item) => item.name === 'elem' && item.attributes.key === 'state')?.text.trim() ?? /State:\s*([A-Z ()]+)/.exec(output)?.[1]?.trim() ?? '';
  if (!/VULNERABLE/.test(state) || /NOT VULNERABLE/.test(state)) return [];
  const title = inside.find((item) => item.name === 'elem' && item.attributes.key === 'title')?.text.trim() || id;
  const factor = /Risk factor:\s*(\w+)/i.exec(output)?.[1];
  return [finding({ ...base, rule: id, title, rating: ratingOf(factor, 'high'), about: output.slice(0, 2_000), cve: cveIn(output), links: linksIn(output) })];
}

export function readNmap(source: string): ImportedReport {
  const report: ImportedReport = { tool: 'nmap', name: 'Nmap', version: '', at: null, places: [], findings: [] };
  let ports: number[] = [];
  readXml(source, {
    take: new Set(['host']),
    skip: new Set(['times', 'trace', 'extraports', 'uptime', 'tcpsequence', 'ipidsequence', 'tcptssequence']),
    onOpen: (element) => {
      if (element.name === 'nmaprun') Object.assign(report, { version: element.attributes.version ?? '', at: moment(Number(element.attributes.start) * 1000) });
      if (element.name === 'scaninfo') ports = [...new Set([...ports, ...portList(element.attributes.services ?? '')])];
    },
    onNode: (node) => {
      const read = nmapHost(node);
      if (!read) return;
      lookedAt(report, { host: read.host }, ports.length ? ports : null, read.also);
      report.findings.push(...read.findings);
    },
  });
  return report;
}

const NESSUS_RATINGS: readonly Rating[] = ['info', 'low', 'medium', 'high', 'critical'];

export function readNessus(source: string): ImportedReport {
  const report: ImportedReport = { tool: 'nessus', name: 'Nessus', version: '', at: null, places: [], findings: [] };
  const names = new Map<string, string>();
  const shownHosts = new Set<string>();
  readXml(source, {
    take: new Set(['HostProperties', 'ReportItem']),
    skip: new Set(['Policy', 'attachment']),
    onOpen: (element) => {
      if (element.name === 'ReportHost') shownHosts.add((element.attributes.name ?? '').toLowerCase());
    },
    onNode: (node, parents) => {
      const shown = (parents.find((parent) => parent.name === 'ReportHost')?.attributes.name ?? '').toLowerCase();
      if (node.name === 'HostProperties') {
        const tags = Object.fromEntries(childrenOf(node, 'tag').map((tag) => [tag.attributes.name, tag.text.trim()]));
        const host = (tags['host-fqdn'] || tags['host-ip'] || shown).toLowerCase();
        names.set(shown, host);
        lookedAt(report, { host }, null, [shown, tags['host-ip'] ?? '', (tags['host-fqdn'] ?? '').toLowerCase()]);
        report.at ??= moment(tags.HOST_START);
        return;
      }
      const port = Number(node.attributes.port) || null;
      const host = names.get(shown) ?? shown;
      const score = scoreOf(childText(node, 'cvss3_base_score') || childText(node, 'cvss_base_score'));
      report.findings.push(
        finding({
          rule: node.attributes.pluginID ?? '',
          title: node.attributes.pluginName ?? '',
          rating: NESSUS_RATINGS[Number(node.attributes.severity)] ?? 'info',
          about: [childText(node, 'synopsis'), childText(node, 'description')].filter(Boolean).join('\n\n'),
          fix: childText(node, 'solution').replace(/^n\/a$/i, ''),
          place: `${host}${port ? `:${port}/${node.attributes.protocol ?? 'tcp'}` : ''}`,
          host,
          port,
          detail: childText(node, 'plugin_output').slice(0, 600),
          cwe: childrenOf(node, 'cwe').flatMap((item) => cweIn(`CWE-${item.text.trim()}`)),
          cve: childrenOf(node, 'cve').flatMap((item) => cveIn(item.text)),
          score,
          links: linksIn(childText(node, 'see_also')),
        }),
      );
    },
  });
  for (const shown of shownHosts) if (shown && !names.has(shown)) lookedAt(report, { host: shown }, null);
  return report;
}

function tagged(tags: string, name: string): string {
  const part = tags.split('|').find((item) => item.startsWith(`${name}=`));
  return part?.slice(name.length + 1).trim() ?? '';
}

export function readOpenvas(source: string): ImportedReport {
  const report: ImportedReport = { tool: 'openvas', name: 'OpenVAS / Greenbone', version: '', at: null, places: [], findings: [] };
  readXml(source, {
    take: new Set(['result', 'scan_start']),
    skip: new Set(['ports', 'errors', 'filters', 'severity_class']),
    onNode: (node) => {
      if (node.name === 'scan_start') {
        report.at ??= moment(node.text);
        return;
      }
      const place = child(node, 'host');
      const address = place?.text.trim().toLowerCase() ?? '';
      const host = childText(place, 'hostname').toLowerCase() || address;
      const nvt = child(node, 'nvt');
      if (!host || !nvt) return;
      const tags = childText(nvt, 'tags');
      const score = scoreOf(childText(node, 'severity')) ?? scoreOf(childText(nvt, 'cvss_base'));
      const threat = childText(node, 'threat');
      const references = childrenOf(child(nvt, 'refs'), 'ref').map((item) => ({ type: item.attributes.type ?? '', id: item.attributes.id ?? '' }));
      const port = Number(childText(node, 'port').split('/')[0]) || null;
      lookedAt(report, { host }, null, [address]);
      report.findings.push(
        finding({
          rule: nvt.attributes.oid ?? '',
          title: childText(node, 'name') || childText(nvt, 'name'),
          rating: score === null ? ratingOf(threat, 'info') : scoreRating(score),
          about: [tagged(tags, 'summary'), tagged(tags, 'impact')].filter(Boolean).join('\n\n'),
          fix: childText(nvt, 'solution') || tagged(tags, 'solution'),
          place: `${host}${port ? `:${childText(node, 'port')}` : ''}`,
          host,
          port,
          detail: childText(node, 'description').slice(0, 600),
          cve: cveIn(references.map((item) => item.id).join(' ')),
          score,
          links: references.filter((item) => item.type === 'url').flatMap((item) => linksIn(/^https?:/.test(item.id) ? item.id : `https://${item.id}`)),
        }),
      );
    },
  });
  return report;
}

function trivyCommon(item: Raw): Pick<ImportedFinding, 'rating' | 'links'> {
  return { rating: ratingOf(item.Severity, 'info'), links: linksIn([text(item.PrimaryURL), ...list(item.References).map(text)].join(' ')).slice(0, 6) };
}

function trivyScore(item: Raw): number | null {
  const scores = Object.values(raw(item.CVSS)).flatMap((source) => [scoreOf(raw(source).V3Score), scoreOf(raw(source).V2Score)]).filter((score): score is number => score !== null);
  return scores.length ? Math.max(...scores) : null;
}

function trivyResult(value: unknown, artifact: string): ImportedFinding[] {
  const result = raw(value);
  const target = text(result.Target);
  const packages = list(result.Vulnerabilities).map(raw).map((item) => {
    const name = text(item.PkgName);
    const fixed = text(item.FixedVersion);
    return finding({
      ...trivyCommon(item),
      rule: `${text(item.VulnerabilityID)}:${name}`,
      title: `${text(item.VulnerabilityID)}: ${text(item.Title)}`.replace(/: $/, '').slice(0, 220),
      packaged: true,
      about: text(item.Description),
      pack: { name, version: text(item.InstalledVersion), fixed },
      place: `${name}@${text(item.InstalledVersion)}`,
      artifact,
      detail: target,
      cwe: cweIn(list(item.CweIDs).map(text).join(' ')),
      cve: cveIn(text(item.VulnerabilityID)),
      score: trivyScore(item),
    });
  });
  const settings = list(result.Misconfigurations).map(raw).filter((item) => text(item.Status) !== 'PASS').map((item) => {
    const cause = raw(item.CauseMetadata);
    const line = text(cause.StartLine);
    return finding({ ...trivyCommon(item), rule: text(item.ID), title: text(item.Title), about: text(item.Description), fix: text(item.Resolution), place: `${target}${line ? `:${line}` : ''}`, artifact, detail: text(item.Message) });
  });
  const secrets = list(result.Secrets).map(raw).map((item) => finding({ ...trivyCommon(item), rule: text(item.RuleID), title: text(item.Title), place: `${target}:${text(item.StartLine)}`, artifact, detail: text(item.Category), cwe: ['798'] }));
  return [...packages, ...settings, ...secrets];
}

export function readTrivy(value: Raw): ImportedReport {
  const report: ImportedReport = { tool: 'trivy', name: 'Trivy', version: text(raw(value.Trivy).Version), at: moment(value.CreatedAt), places: [], findings: [] };
  const artifact = text(value.ArtifactName) || text(value.ClusterName);
  if (text(value.ArtifactName)) lookedAt(report, { artifact }, null);
  for (const result of list(value.Results)) report.findings.push(...trivyResult(result, artifact));
  for (const entry of [...list(value.Resources), ...list(value.Vulnerabilities), ...list(value.Misconfigurations), ...list(value.Findings)].map(raw)) {
    const where = [text(entry.Namespace), text(entry.Kind), text(entry.Name)].filter(Boolean).join('/');
    const image = text(list(raw(entry.Metadata).RepoTags)[0]) || text(raw(entry.Metadata).ImageID);
    const own = where || image || artifact;
    lookedAt(report, { artifact: own }, null);
    for (const result of list(entry.Results)) report.findings.push(...trivyResult(result, own));
  }
  return report;
}
