import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const target = join(here, '..', 'src', 'core', 'security', 'data');

const OSV = 'https://api.osv.dev/v1/query';
const EXPLOITED = 'https://raw.githubusercontent.com/cisagov/kev-data/develop/known_exploited_vulnerabilities.json';
const LIBRARIES = 'https://raw.githubusercontent.com/RetireJS/retire.js/master/repository/jsrepository.json';
const TESTING_GUIDE = 'https://raw.githubusercontent.com/OWASP/wstg/master/checklists/checklist.json';
const CLICKHOUSE = 'https://api.github.com/repos/ClickHouse/ClickHouse/security-advisories?per_page=100';
const WEAKNESSES = 'https://cwe-api.mitre.org/api/v1/cwe/weakness/';
const CLOUDFLARE = ['https://www.cloudflare.com/ips-v4', 'https://www.cloudflare.com/ips-v6'];
const FASTLY = 'https://api.fastly.com/public-ip-list';
const AMAZON = 'https://ip-ranges.amazonaws.com/ip-ranges.json';
const GOOGLE = 'https://cloud.google.com/load-balancing/docs/firewall-rules';
const GOOGLE_NETWORKS = ['35.191.0.0/16', '130.211.0.0/22', '2600:2d00:1:1::/64', '2600:2d00:1:b029::/64', '2600:1901:8001::/48'];

const PRODUCTS = {
  postgres: [['Bitnami', 'postgresql']],
  redis: [['Bitnami', 'redis']],
  valkey: [['Bitnami', 'valkey']],
  nats: [['Bitnami', 'nats']],
  nginx: [['Bitnami', 'nginx']],
  apache: [['Bitnami', 'apache']],
  haproxy: [['Bitnami', 'haproxy']],
  envoy: [['Bitnami', 'envoy']],
  keycloak: [['Bitnami', 'keycloak']],
  traefik: [['Go', 'github.com/traefik/traefik/v3'], ['Go', 'github.com/traefik/traefik/v2']],
  caddy: [['Go', 'github.com/caddyserver/caddy/v2']],
  zitadel: [['Go', 'github.com/zitadel/zitadel'], ['Go', 'github.com/zitadel/zitadel/v2']],
  nextjs: [['npm', 'next']],
  nuxt: [['npm', 'nuxt']],
};

const LIBRARY_NAMES = {
  jquery: 'jQuery',
  'jquery-ui': 'jQuery UI',
  'jquery-migrate': 'jQuery Migrate',
  'jquery-validation': 'jQuery Validation',
  'jquery.datatables': 'DataTables',
  bootstrap: 'Bootstrap',
  angularjs: 'AngularJS',
  vue: 'Vue',
  'react-dom': 'React DOM',
  svelte: 'Svelte',
  ember: 'Ember',
  knockout: 'Knockout',
  'backbone.js': 'Backbone',
  'underscore.js': 'Underscore',
  lodash: 'Lodash',
  'moment.js': 'Moment',
  handlebars: 'Handlebars',
  'mustache.js': 'Mustache',
  DOMPurify: 'DOMPurify',
  axios: 'Axios',
  marked: 'Marked',
  'markdown-it': 'markdown-it',
  tinyMCE: 'TinyMCE',
  ckeditor: 'CKEditor 4',
  ckeditor5: 'CKEditor 5',
  quill: 'Quill',
  highcharts: 'Highcharts',
  'chart.js': 'Chart.js',
  echarts: 'ECharts',
  'pdf.js': 'PDF.js',
  jszip: 'JSZip',
  swiper: 'Swiper',
  'video.js': 'Video.js',
  prototypejs: 'Prototype',
  dojo: 'Dojo',
  mootools: 'MooTools',
  highlightjs: 'highlight.js',
  mathjax: 'MathJax',
  'ua-parser-js': 'UAParser.js',
  select2: 'Select2',
};

const SEVERITY = { critical: 'CRITICAL', high: 'HIGH', medium: 'MEDIUM', moderate: 'MEDIUM', low: 'LOW' };
const VERSION = '[0-9][0-9.a-z_\\-]+';

async function json(url, options) {
  const answer = await fetch(url, options);
  if (!answer.ok) throw new Error(`${url} answered ${answer.status}`);
  return answer.json();
}

async function listed(ecosystem, name) {
  const found = [];
  let page;
  do {
    const body = await json(OSV, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ package: { ecosystem, name }, ...(page ? { page_token: page } : {}) }) });
    found.push(...(body.vulns ?? []));
    page = body.next_page_token;
  } while (page);
  return found;
}

function short(text) {
  const line = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (line.length <= 150) return line;
  return `${line.slice(0, 150).replace(/\s+\S*$/, '')}…`;
}

function plainVersion(value) {
  return /^\d+(\.\d+){0,3}$/.test(value) ? value : null;
}

function rangesOf(entry, name) {
  const out = [];
  for (const affected of entry.affected ?? []) {
    if (affected.package?.name !== name) continue;
    for (const range of affected.ranges ?? []) {
      if (range.type !== 'SEMVER' && range.type !== 'ECOSYSTEM') continue;
      let from = null;
      for (const event of range.events ?? []) {
        if (event.introduced !== undefined) from = event.introduced === '0' ? '0' : plainVersion(event.introduced.replace(/-.*$/, ''));
        else if (from !== null && event.fixed !== undefined) {
          const fixed = plainVersion(event.fixed.replace(/-.*$/, ''));
          if (fixed) out.push([from, fixed, 0]);
          from = null;
        } else if (from !== null && event.last_affected !== undefined) {
          const last = plainVersion(event.last_affected.replace(/-.*$/, ''));
          if (last) out.push([from, last, 1]);
          from = null;
        }
      }
    }
  }
  return out;
}

function linesOf(patched) {
  const found = [...new Set(patched.map((item) => /\d+(?:\.\d+)+/.exec(item ?? '')?.[0]).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const versions = [...new Map(found.map((version) => [version.split('.').slice(0, 2).join('.'), version])).values()];
  return versions.map((version, index) => {
    if (!index) return ['0', version, 0];
    const [major, minor] = versions[index - 1].split('.').map(Number);
    return [`${major}.${minor + 1}`, version, 0];
  });
}

async function clickhouse(exploited) {
  const advisories = await json(CLICKHOUSE);
  return advisories.flatMap((item) => {
    const id = item.cve_id ?? item.ghsa_id;
    const severity = SEVERITY[item.severity];
    const ranges = linesOf(item.vulnerabilities.map((entry) => entry.patched_versions));
    return severity && ranges.length ? [[id, severity, short(item.summary), ranges, exploited.has(id) ? 1 : 0]] : [];
  });
}

async function vulnerabilities() {
  const exploited = new Set((await json(EXPLOITED)).vulnerabilities.map((item) => item.cveID));
  const products = {};
  for (const [product, packages] of Object.entries(PRODUCTS)) {
    const byId = new Map();
    for (const [ecosystem, name] of packages) {
      for (const entry of await listed(ecosystem, name)) {
        const severity = SEVERITY[String(entry.database_specific?.severity ?? '').toLowerCase()];
        if (entry.withdrawn || !severity) continue;
        const id = [entry.id, ...(entry.aliases ?? [])].find((item) => item.startsWith('CVE-')) ?? entry.id;
        const ranges = rangesOf(entry, name);
        if (!ranges.length) continue;
        const known = byId.get(id);
        byId.set(id, [id, severity, known?.[2] ?? short(entry.summary || entry.details), [...(known?.[3] ?? []), ...ranges], exploited.has(id) ? 1 : 0]);
      }
    }
    products[product] = [...byId.values()].sort((a, b) => b[0].localeCompare(a[0], 'en', { numeric: true }));
  }
  products.clickhouse = await clickhouse(exploited);
  return products;
}

function patternOf(source) {
  const text = source.replaceAll('§§version§§', `(${VERSION})`);
  try {
    new RegExp(text);
    return text;
  } catch {
    return null;
  }
}

async function libraries() {
  const all = await json(LIBRARIES);
  return Object.entries(LIBRARY_NAMES).flatMap(([key, name]) => {
    const entry = all[key];
    if (!entry) return [];
    const patterns = (kind) => (entry.extractors?.[kind] ?? []).map(patternOf).filter(Boolean);
    const problems = (entry.vulnerabilities ?? []).map((item) => [item.identifiers?.CVE?.[0] ?? item.identifiers?.githubID ?? item.identifiers?.issue ?? '', SEVERITY[item.severity] ?? 'MEDIUM', short(item.identifiers?.summary ?? ''), item.atOrAbove ?? '0', item.below ?? '', (item.excludes ?? []).filter((value) => typeof value === 'string')]);
    return [{ key, name, uri: [...patterns('uri'), ...patterns('filename').map((pattern) => `/${pattern}(?:$|\\?)`)], body: patterns('filecontent'), problems: problems.filter((item) => item[4]) }];
  });
}

async function testingGuide() {
  const { categories } = await json(TESTING_GUIDE);
  const root = 'https://wstg.owasp.org/latest/';
  return Object.entries(categories).map(([name, category]) => ({ id: category.id, name, tests: category.tests.map((test) => [test.id, test.name, test.reference.replace(root, '')]) }));
}

async function weaknesses() {
  const source = readFileSync(join(target, '..', 'references.ts'), 'utf8');
  const ids = [...new Set([...source.matchAll(/\bcwe:(\d+)/g)].map((match) => match[1]))].sort((a, b) => Number(a) - Number(b));
  const { Weaknesses: found } = await json(`${WEAKNESSES}${ids.join(',')}`);
  return Object.fromEntries(found.map((item) => [item.ID, item.Name]));
}

async function fronts() {
  const plain = async (url) => {
    const answer = await fetch(url);
    if (!answer.ok) throw new Error(`${url} answered ${answer.status}`);
    return (await answer.text()).split(/\s+/).filter(Boolean);
  };
  const [four, six, fastly, amazon] = await Promise.all([plain(CLOUDFLARE[0]), plain(CLOUDFLARE[1]), json(FASTLY), json(AMAZON)]);
  const facing = (items, key) => items.filter((item) => item.service === 'CLOUDFRONT_ORIGIN_FACING').map((item) => item[key]);
  return [
    ['Cloudflare', [...four, ...six]],
    ['Amazon CloudFront', [...facing(amazon.prefixes, 'ip_prefix'), ...facing(amazon.ipv6_prefixes, 'ipv6_prefix')].sort()],
    ['Fastly', [...fastly.addresses, ...fastly.ipv6_addresses]],
    ['Google Cloud Load Balancing', GOOGLE_NETWORKS],
  ];
}

function save(name, value) {
  const text = JSON.stringify(value);
  writeFileSync(join(target, name), `${text}\n`);
  console.log(`${name}: ${Math.round(text.length / 1024)} KB`);
}

const asOf = new Date().toISOString().slice(0, 10);

const FILES = {
  fronts: async () => save('fronts.json', { asOf, sources: [...CLOUDFLARE, AMAZON, FASTLY, GOOGLE], networks: await fronts() }),
  libraries: async () => save('libraries.json', { asOf, source: 'https://github.com/RetireJS/retire.js', libraries: await libraries() }),
  standards: async () => {
    const [testing, names] = await Promise.all([testingGuide(), weaknesses()]);
    save('standards.json', { asOf, sources: ['https://wstg.owasp.org/latest/', 'https://cwe.mitre.org'], testingGuide: testing, weaknesses: names });
  },
  vulnerabilities: async () => {
    const products = await vulnerabilities();
    save('vulnerabilities.json', { asOf, sources: ['https://osv.dev', 'https://github.com/bitnami/vulndb', 'https://github.com/advisories', 'https://github.com/ClickHouse/ClickHouse/security/advisories', 'https://www.cisa.gov/known-exploited-vulnerabilities-catalog'], products });
    for (const [product, items] of Object.entries(products)) console.log(`  ${product}: ${items.length}`);
  },
};

const chosen = process.argv.slice(2);
const unknown = chosen.filter((name) => !(name in FILES));
if (unknown.length) throw new Error(`Unknown file ${unknown.join(', ')}. Known: ${Object.keys(FILES).join(', ')}`);
await Promise.all(Object.entries(FILES).flatMap(([name, make]) => (!chosen.length || chosen.includes(name) ? [make()] : [])));
