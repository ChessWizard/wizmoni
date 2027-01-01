import type { ImportedFinding, ImportedReport, Raw } from './model';
import { cveIn, cweIn, finding, linksIn, list, lookedAt, moment, placeOf, prose, ratingOf, raw, scoreOf, text } from './model';
import { child, childText, childrenOf, readXml } from './xml';

interface ZapPlace {
  uri: string;
  method: string;
  param: string;
  evidence: string;
}

function zapFindings(site: string, alert: { id: string; name: string; risk: string; about: string; fix: string; cwe: string; reference: string; places: ZapPlace[] }): ImportedFinding[] {
  const rating = (['info', 'low', 'medium', 'high'] as const)[Number(alert.risk)] ?? 'info';
  const places = alert.places.length ? alert.places : [{ uri: site, method: '', param: '', evidence: '' }];
  const cwe = Number(alert.cwe) > 0 ? [String(Number(alert.cwe))] : [];
  return places.map((place) =>
    finding({
      rule: alert.id,
      title: alert.name,
      rating,
      about: prose(alert.about),
      fix: prose(alert.fix),
      place: [place.method, place.uri || site].filter(Boolean).join(' '),
      ...placeOf(place.uri || site),
      detail: [place.param ? `${place.param}` : '', place.evidence].filter(Boolean).join(': ').slice(0, 600),
      cwe,
      cve: cveIn(`${alert.name} ${alert.about}`),
      links: linksIn(alert.reference),
    }),
  );
}

function lookedAtSite(report: ImportedReport, address: string, host = '', also: readonly string[] = []): void {
  const place = placeOf(address);
  const name = place.host || host.toLowerCase();
  if (name) lookedAt(report, { host: name }, place.port === null ? null : [place.port], also);
}

export function readZapJson(value: Raw): ImportedReport {
  const report: ImportedReport = { tool: 'zap', name: 'ZAP', version: text(value['@version']), at: moment(value.created ?? value['@generated']), places: [], findings: [] };
  for (const entry of list(value.site).map(raw)) {
    const site = text(entry['@name']);
    lookedAtSite(report, site, text(entry['@host']));
    for (const alert of list(entry.alerts).map(raw)) {
      const places = list(alert.instances)
        .map(raw)
        .map((item): ZapPlace => ({ uri: text(item.uri), method: text(item.method), param: text(item.param), evidence: text(item.evidence) }));
      report.findings.push(...zapFindings(site, { id: text(alert.alertRef) || text(alert.pluginid), name: text(alert.name) || text(alert.alert), risk: text(alert.riskcode), about: text(alert.desc), fix: text(alert.solution), cwe: text(alert.cweid), reference: text(alert.reference), places }));
    }
  }
  return report;
}

export function readZapXml(source: string): ImportedReport {
  const report: ImportedReport = { tool: 'zap', name: 'ZAP', version: '', at: null, places: [], findings: [] };
  readXml(source, {
    take: new Set(['alertitem']),
    skip: new Set(['requestheader', 'requestbody', 'responseheader', 'responsebody']),
    onOpen: (element) => {
      if (element.name === 'OWASPZAPReport') Object.assign(report, { version: element.attributes.version ?? '', at: moment(element.attributes.created ?? element.attributes.generated) });
      if (element.name === 'site') lookedAtSite(report, element.attributes.name ?? '', element.attributes.host ?? '');
    },
    onNode: (node, parents) => {
      const site = parents.find((parent) => parent.name === 'site')?.attributes.name ?? '';
      const places = childrenOf(child(node, 'instances'), 'instance').map((item): ZapPlace => ({ uri: childText(item, 'uri'), method: childText(item, 'method'), param: childText(item, 'param'), evidence: childText(item, 'evidence') }));
      report.findings.push(...zapFindings(site, { id: childText(node, 'alertRef') || childText(node, 'pluginid'), name: childText(node, 'name') || childText(node, 'alert'), risk: childText(node, 'riskcode'), about: childText(node, 'desc'), fix: childText(node, 'solution'), cwe: childText(node, 'cweid'), reference: childText(node, 'reference'), places }));
    },
  });
  return report;
}

export function readBurp(source: string): ImportedReport {
  const report: ImportedReport = { tool: 'burp', name: 'Burp Suite', version: '', at: null, places: [], findings: [] };
  readXml(source, {
    take: new Set(['issue']),
    skip: new Set(['requestresponse', 'collaboratorEvent', 'infiltratorEvent', 'dynamicAnalysis', 'staticAnalysis']),
    onOpen: (element) => {
      if (element.name === 'issues') Object.assign(report, { version: element.attributes.burpVersion ?? '', at: moment(element.attributes.exportTime) });
    },
    onNode: (node) => {
      const severity = childText(node, 'severity');
      if (/^false/i.test(severity)) return;
      const host = childText(node, 'host');
      const classes = childText(node, 'vulnerabilityClassifications');
      const about = [childText(node, 'issueDetail'), childText(node, 'issueBackground')].filter(Boolean);
      lookedAtSite(report, host, '', [child(node, 'host')?.attributes.ip ?? '']);
      report.findings.push(
        finding({
          rule: childText(node, 'type'),
          title: childText(node, 'name'),
          rating: ratingOf(severity, 'info'),
          about: about.map(prose).join('\n\n'),
          fix: [childText(node, 'remediationDetail'), childText(node, 'remediationBackground')].filter(Boolean).map(prose).join('\n\n'),
          place: `${host}${childText(node, 'location') || childText(node, 'path')}`,
          ...placeOf(host),
          cwe: cweIn(classes),
          cve: cveIn(about.join(' ')),
          links: linksIn(childText(node, 'references').replace(/&quot;/g, '"')),
        }),
      );
    },
  });
  return report;
}

function nucleiEntry(value: unknown): ImportedFinding | null {
  const item = raw(value);
  const info = raw(item.info);
  const rule = text(item['template-id']) || text(item.templateID);
  if (!rule || item['matcher-status'] === false) return null;
  const classification = raw(info.classification);
  const matched = text(item['matched-at']) || text(item.matched) || text(item.url) || text(item.host);
  const seen = list(item['extracted-results'] ?? item.extracted_results).map(text).filter(Boolean);
  const matcher = text(item['matcher-name']) || text(item.matcher_name);
  const place = placeOf(matched);
  const from = placeOf(text(item.host));
  return finding({
    rule: matcher ? `${rule}:${matcher}` : rule,
    title: `${text(info.name) || rule}${matcher ? ` (${matcher})` : ''}`,
    rating: ratingOf(info.severity, 'info'),
    about: [text(info.description), text(info.impact)].filter(Boolean).join('\n\n'),
    fix: text(info.remediation),
    place: matched,
    host: place.host || from.host,
    port: place.port ?? from.port,
    detail: seen.join(', ').slice(0, 600),
    cwe: cweIn(list(classification['cwe-id']).map(text).join(' ')),
    cve: cveIn(`${list(classification['cve-id']).map(text).join(' ')} ${rule}`),
    score: scoreOf(classification['cvss-score']),
    links: linksIn(list(info.reference).map(text).join(' ')),
  });
}

export function readNuclei(entries: readonly unknown[]): ImportedReport {
  const report: ImportedReport = { tool: 'nuclei', name: 'Nuclei', version: '', at: moment(raw(entries[0]).timestamp), places: [], findings: [] };
  for (const entry of entries) {
    const item = nucleiEntry(entry);
    if (!item) continue;
    report.findings.push(item);
    if (item.host) lookedAt(report, { host: item.host }, item.port === null ? null : [item.port], [text(raw(entry).ip)]);
  }
  return report;
}

const TLS_RATINGS = { LOW: 'low', MEDIUM: 'medium', HIGH: 'high', CRITICAL: 'critical' } as const;

function tlsPlace(target: string): { host: string; address: string } {
  const [name, address] = target.split('/');
  return { host: (name || address || '').toLowerCase(), address: address ?? '' };
}

function tlsFinding(value: Raw, target: string, port: string): ImportedFinding | null {
  const rating = TLS_RATINGS[text(value.severity).toUpperCase() as keyof typeof TLS_RATINGS];
  if (!rating) return null;
  const { host } = tlsPlace(target);
  const number = Number(port);
  return finding({ rule: text(value.id), title: `${text(value.id).replaceAll('_', ' ')}: ${text(value.finding)}`.slice(0, 200), rating, place: `${host}${number ? `:${number}` : ''}`, host, port: number || null, detail: text(value.finding).slice(0, 600), cwe: cweIn(text(value.cwe)), cve: cveIn(text(value.cve)) });
}

export function readTestssl(value: unknown): ImportedReport {
  const report: ImportedReport = { tool: 'testssl', name: 'testssl.sh', version: '', at: null, places: [], findings: [] };
  const add = (item: unknown, target: string, port: string) => {
    const found = tlsFinding(raw(item), target, port);
    if (found) report.findings.push(found);
  };
  const looked = (target: string, port: string) => {
    const { host, address } = tlsPlace(target);
    if (host) lookedAt(report, { host }, Number(port) ? [Number(port)] : null, [address]);
  };
  if (Array.isArray(value)) {
    for (const entry of value) {
      const item = raw(entry);
      const target = text(item.ip);
      looked(target, text(item.port));
      add(item, target, text(item.port));
    }
    return report;
  }
  const whole = raw(value);
  report.version = text(whole.version);
  report.at = moment(Number(text(whole.startTime)) * 1000);
  for (const entry of list(whole.scanResult).map(raw)) {
    const target = `${text(entry.targetHost)}/${text(entry.ip)}`;
    looked(target, text(entry.port));
    for (const section of Object.values(entry)) if (Array.isArray(section)) for (const item of section) add(item, target, text(entry.port));
  }
  return report;
}

