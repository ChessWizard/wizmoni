import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const CHANGELOGS = { en: 'CHANGELOG.md', tr: 'CHANGELOG.tr.md' };

export function releaseNotes(text, version) {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line.trim() === `## ${version}`);
  if (start < 0) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^## /.test(line));
  const body = (end < 0 ? rest : rest.slice(0, end)).join('\n').trim();
  return body.includes('- ') ? body : null;
}

export function notesFor(version, language = 'en') {
  return releaseNotes(readFileSync(join(ROOT, CHANGELOGS[language]), 'utf8'), version);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const version = (process.argv[2] ?? JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version).replace(/^v/, '');
  const missing = Object.keys(CHANGELOGS).filter((language) => !notesFor(version, language));
  if (missing.length) {
    console.error(`No release notes for ${version} in ${missing.map((language) => CHANGELOGS[language]).join(' and ')}: add a "## ${version}" section with its items.`);
    process.exit(1);
  }
  const english = notesFor(version, 'en');
  process.stdout.write(`${english}\n\n---\n\n[Türkçe sürüm notları](https://github.com/${process.env.GITHUB_REPOSITORY ?? 'ChessWizard/wizmoni'}/blob/v${version}/CHANGELOG.tr.md#${version.replace(/\./g, '')}) · Docker Hub: \`chesswizard07/wizmoni:${version}\`\n`);
}
