#!/usr/bin/env node
/**
 * Writes the navigation of the documentation.
 *
 * A page owns its body. This script owns everything around it: the top line (home, index,
 * the same page in the other language), the bottom line (previous, index, next) and the
 * index page of each language. Run it after adding, renaming or reordering a section;
 * tests/docs.test.ts fails while any page or index differs from what it would write.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const DOCS = join(ROOT, 'docs');
export const LANGUAGES = ['en', 'tr'];
export const DEFAULT_LANGUAGE = 'en';

export const SECTIONS = [
  { slug: '01-overview', en: 'Overview', tr: 'Genel bakış' },
  { slug: '02-install', en: 'Install and run', tr: 'Kurulum ve çalıştırma' },
  { slug: '03-projects-resources', en: 'Projects and resources', tr: 'Projeler ve kaynaklar' },
  { slug: '04-nats', en: 'Watching NATS', tr: "NATS'ı izlemek" },
  { slug: '05-workers-relations', en: 'Workers, APIs, endpoints and relations', tr: "Worker'lar, API'ler, endpoint'ler ve ilişkiler" },
  { slug: '06-findings-rules', en: 'Findings and rules', tr: 'Bulgular ve kurallar' },
  { slug: '07-capacity', en: 'Capacity and system analysis', tr: 'Kapasite ve sistem analizi' },
  { slug: '08-flows', en: 'Flows and autoscaling', tr: "Flow'lar ve otomatik ölçekleme" },
  { slug: '09-backups', en: 'Backups', tr: 'Yedekler' },
  { slug: '10-notifications', en: 'Notifications and channels', tr: 'Bildirimler ve kanallar' },
  { slug: '11-assistant', en: 'The Claude assistant', tr: 'Claude asistanı' },
  { slug: '12-settings-security', en: 'Settings, people and security', tr: 'Ayarlar, kişiler ve güvenlik' },
  { slug: '13-architecture', en: 'How the code is organised', tr: 'Kodun düzeni' },
  { slug: '14-development', en: 'Working on wizmoni', tr: 'wizmoni üzerinde çalışmak' },
  { slug: '15-docker', en: 'Running on a server', tr: 'Sunucuda çalıştırmak' },
  { slug: '16-data', en: 'Where the data lives', tr: 'Veri nerede tutulur' },
  { slug: '17-troubleshooting', en: 'Troubleshooting', tr: 'Sorun giderme' },
  { slug: '18-environments', en: 'Cloud and on-premises', tr: 'Bulut ve şirket içi' },
  { slug: '19-images', en: 'Building and publishing images', tr: 'İmajları derlemek ve yayınlamak' },
  { slug: '20-clickhouse', en: 'Watching ClickHouse', tr: "ClickHouse'u izlemek" },
  { slug: '21-clusters', en: 'Clusters', tr: "Cluster'lar" },
  { slug: '22-explorer', en: 'Server Query Explorer', tr: 'Server Query Explorer' },
  { slug: '23-logs', en: 'Logs Explorer', tr: 'Logs Explorer' },
  { slug: '24-revisions-certificates', en: 'Revisions, traffic and certificates', tr: 'Revizyonlar, trafik ve sertifikalar' },
  { slug: '25-postgres', en: 'Watching PostgreSQL', tr: "PostgreSQL'i izlemek" },
  { slug: '26-incidents', en: 'Incidents', tr: 'Olaylar' },
  { slug: '27-reliability', en: 'Reliability', tr: 'Güvenilirlik' },
  { slug: '28-traces', en: 'Traces', tr: 'İzler' },
  { slug: '29-planning', en: 'Planning', tr: 'Planlama' },
  { slug: '30-costs', en: 'Costs', tr: 'Maliyetler' },
  { slug: '31-security', en: 'Security', tr: 'Güvenlik' },
  { slug: '32-dashboards-views-search', en: 'Dashboards, saved views and search', tr: 'Panolar, kayıtlı görünümler ve arama' },
  { slug: '33-status-page-oncall', en: 'Status page and mobile on-call', tr: 'Durum sayfası ve mobil nöbet' },
  { slug: '34-delivery', en: 'Delivery: GitHub, pipelines, pull requests and deploys', tr: "Teslimat: GitHub, pipeline'lar, pull request'ler ve deploy'lar" },
  { slug: '35-executions', en: 'Job executions: cloud jobs and Kubernetes CronJobs', tr: "Job çalıştırmaları: bulut job'ları ve Kubernetes CronJob'ları" },
  { slug: '36-ci-cd-providers', en: 'CI/CD providers: GitLab CI, Cloud Build and Argo CD', tr: 'CI/CD sağlayıcıları: GitLab CI, Cloud Build ve Argo CD' },
  { slug: '37-tests', en: 'Tests', tr: 'Testler' },
  { slug: '38-bots', en: 'Bots', tr: 'Botlar' },
  { slug: '39-help-center', en: 'Help center', tr: 'Yardım merkezi' },
  { slug: '40-semantic-search', en: 'Semantic search', tr: 'Anlamsal arama' },
  { slug: '41-environments-secrets', en: 'Environments and secrets', tr: 'Ortamlar ve gizli değerler' },
  { slug: '42-whatsapp-flows', en: 'WhatsApp flows', tr: 'WhatsApp akışları' },
  { slug: '43-onprem', en: 'On-premises customers', tr: 'On-prem müşteriler' },
  { slug: '44-remote-access', en: 'Remote access', tr: 'Uzaktan erişim' },
  { slug: '45-web', en: 'Watching web servers and web apps', tr: 'Web sunucularını ve web uygulamalarını izlemek' },
  { slug: '46-zitadel', en: 'Watching ZITADEL', tr: "ZITADEL'i izlemek" },
  { slug: '47-api-sdk', en: 'API and SDK', tr: 'API ve SDK' },
  { slug: '48-clouds', en: 'Google Cloud, AWS and Azure', tr: 'Google Cloud, AWS ve Azure' },
  { slug: '49-sdk', en: 'The SDK in the console', tr: 'Konsolda SDK' },
];

const WORDS = {
  en: { home: 'wizmoni', index: 'Documentation', previous: 'Previous', next: 'Next', other: 'Türkçe', section: 'Section', covers: 'What it covers' },
  tr: { home: 'wizmoni', index: 'Dokümantasyon', previous: 'Önceki', next: 'Sonraki', other: 'English', section: 'Bölüm', covers: 'Ne anlatıyor' },
};

const INTRO = {
  en: 'One guide, one file per section. Start with the overview; every page links to the next.',
  tr: 'Tek kılavuz, bölüm başına bir dosya. Genel bakışla başla; her sayfa bir sonrakine bağlanır.',
};

const TOP = ['<!-- nav -->', '<!-- /nav -->'];
const TOUR = ['<!-- tour -->', '<!-- /tour -->'];

const TOUR_ALT = {
  en: 'A short tour of wizmoni: the live map, an incident, an answer from Claude, attacks, a dashboard, a WhatsApp flow and on-prem customers',
  tr: "wizmoni'de kısa bir tur: canlı harita, bir olay, Claude'dan bir yanıt, saldırılar, bir pano, bir WhatsApp akışı ve on-prem müşteriler",
};

/** The recorded tour of one language, once `npm run docs:tour` has made it. */
export function tourPath(language) {
  return join(DOCS, 'assets', `wizmoni-${language}.gif`);
}

export function renderClip(clip, language, alt, prefix) {
  const file = `${prefix}assets/${clip}-${language}`;
  return `<picture><source media="(prefers-color-scheme: dark)" srcset="${file}-dark.gif"><img alt="${alt}" src="${file}.gif"></picture>`;
}

/** The README's tour block: the GIF when it exists, else nothing, so no page points at a missing file. */
export function renderTourBlock(language, prefix) {
  const lines = existsSync(tourPath(language)) ? [renderClip('wizmoni', language, TOUR_ALT[language], prefix)] : [];
  return [TOUR[0], ...lines, TOUR[1]].join('\n');
}

/** Replace a marked block in a file's text, or leave the text as it is when the markers are missing. */
export function withTourBlock(text, language, prefix) {
  const start = text.indexOf(TOUR[0]);
  const end = text.indexOf(TOUR[1]);
  if (start === -1 || end === -1 || end < start) return text;
  return text.slice(0, start) + renderTourBlock(language, prefix) + text.slice(end + TOUR[1].length);
}

export const READMES = { en: join(ROOT, 'README.md'), tr: join(ROOT, 'README.tr.md') };
const BOTTOM = ['<!-- foot -->', '<!-- /foot -->'];
const otherOf = (language) => (language === 'en' ? 'tr' : 'en');

function topLine(section, language) {
  const words = WORDS[language];
  return [TOP[0], `[${words.home}](../../README.md) · [${words.index}](README.md) · [${words.other}](../${otherOf(language)}/${section.slug}.md)`, TOP[1]].join('\n');
}

function bottomLine(index, language) {
  const words = WORDS[language];
  const before = SECTIONS[index - 1];
  const after = SECTIONS[index + 1];
  const parts = [];
  if (before) parts.push(`← ${words.previous}: [${before[language]}](${before.slug}.md)`);
  parts.push(`[${words.index}](README.md)`);
  if (after) parts.push(`${words.next}: [${after[language]}](${after.slug}.md) →`);
  return [BOTTOM[0], parts.join(' · '), BOTTOM[1]].join('\n');
}

/** The page's own text: everything between the generated top and bottom lines. */
export function bodyOf(text) {
  let body = text;
  const topEnd = body.indexOf(TOP[1]);
  if (topEnd !== -1) body = body.slice(topEnd + TOP[1].length);
  const bottomStart = body.indexOf(BOTTOM[0]);
  if (bottomStart !== -1) body = body.slice(0, bottomStart);
  return body.trim();
}

export function renderFile(path, section, index, language) {
  return `${topLine(section, language)}\n\n${bodyOf(readFileSync(path, 'utf8'))}\n\n${bottomLine(index, language)}\n`;
}

/** The first paragraph line under the page's heading: the index shows it. */
export function summaryOf(path) {
  const lines = bodyOf(readFileSync(path, 'utf8')).split('\n');
  const heading = lines.findIndex((line) => line.startsWith('# '));
  return lines.slice(heading + 1).find((line) => line.trim() && !line.startsWith('#'))?.trim() ?? '';
}

export function renderIndex(language) {
  const words = WORDS[language];
  const rows = SECTIONS.map((section, index) => {
    const path = join(DOCS, language, `${section.slug}.md`);
    return `| ${index + 1}. [${section[language]}](${section.slug}.md) | ${existsSync(path) ? summaryOf(path).replaceAll('](#', `](${section.slug}.md#`) : ''} |`;
  });
  return [
    TOP[0],
    `[${words.home}](../../README.md) · [${words.other}](../${otherOf(language)}/README.md)`,
    TOP[1],
    '',
    `# <img src="../assets/icon.png" alt="" width="30" align="top"> ${words.index}`,
    '',
    INTRO[language],
    '',
    renderTourBlock(language, '../'),
    '',
    `| ${words.section} | ${words.covers} |`,
    '|---|---|',
    ...rows,
    '',
  ].join('\n');
}

export function run() {
  let changed = 0;
  for (const language of LANGUAGES) {
    SECTIONS.forEach((section, index) => {
      const path = join(DOCS, language, `${section.slug}.md`);
      if (!existsSync(path)) {
        console.error(`missing: docs/${language}/${section.slug}.md`);
        process.exitCode = 1;
        return;
      }
      const next = renderFile(path, section, index, language);
      if (next !== readFileSync(path, 'utf8')) {
        writeFileSync(path, next, 'utf8');
        changed += 1;
      }
    });
    const indexPath = join(DOCS, language, 'README.md');
    const index = renderIndex(language);
    if (!existsSync(indexPath) || readFileSync(indexPath, 'utf8') !== index) {
      writeFileSync(indexPath, index, 'utf8');
      changed += 1;
    }
  }
  for (const language of LANGUAGES) {
    const text = readFileSync(READMES[language], 'utf8');
    const next = withTourBlock(text, language, 'docs/');
    if (next !== text) {
      writeFileSync(READMES[language], next, 'utf8');
      changed += 1;
    }
  }
  process.stdout.write(`docs navigation: ${changed} file(s) updated\n`);
}

if (process.argv[1]?.endsWith('docs-nav.mjs')) run();
