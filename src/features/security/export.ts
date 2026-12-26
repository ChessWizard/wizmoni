import type { ScanResultRow } from '@/services/security/scans';

export interface ResultWords {
  check: (row: ScanResultRow) => string;
  message: (row: ScanResultRow) => string;
  state: (row: ScanResultRow) => string;
  severity: (row: ScanResultRow) => string;
  area: (row: ScanResultRow) => string;
}

function cell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n\r;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function scanCsv(rows: readonly ScanResultRow[], words: ResultWords, header: readonly string[], owasp: (row: ScanResultRow) => string): string {
  const lines = rows.map((row) => [row.resourceName, row.resourceKind, words.area(row), words.check(row), owasp(row), words.state(row), words.severity(row), words.message(row), new Date(row.at).toISOString()]);
  return `\uFEFF${[header, ...lines].map((line) => line.map((value) => cell(String(value))).join(',')).join('\r\n')}\r\n`;
}

function plain(text: string): string {
  return text.replace(/\s+/g, ' ').replace(/([*_`[\]<>|])/g, '\\$1');
}

export function scanMarkdown(input: { title: string; at: string; rows: readonly ScanResultRow[]; words: ResultWords; fixes: (row: ScanResultRow) => string[]; labels: { failed: string; unread: string; passed: string; fix: string; none: string } }): string {
  const { rows, words, labels } = input;
  const order = { CRIT: 0, WARN: 1, INFO: 2 } as const;
  const failed = rows.filter((row) => row.state === 'fail' && !row.accepted).sort((a, b) => order[a.severity ?? 'INFO'] - order[b.severity ?? 'INFO'] || a.resourceName.localeCompare(b.resourceName));
  const unread = rows.filter((row) => row.state === 'error');
  const passed = rows.filter((row) => row.state === 'pass').length;
  const out = [`# ${plain(input.title)}`, '', input.at, '', `## ${labels.failed} (${failed.length})`, ''];
  if (!failed.length) out.push(labels.none, '');
  for (const row of failed) {
    out.push(`### ${plain(words.severity(row))} · ${plain(row.resourceName)} · ${plain(words.check(row))}`, '', plain(words.message(row)), '');
    const fixes = input.fixes(row);
    if (fixes.length) out.push(`${labels.fix}:`, '', ...fixes.map((fix, index) => `${index + 1}. ${plain(fix)}`), '');
  }
  if (unread.length) out.push(`## ${labels.unread} (${unread.length})`, '', ...unread.map((row) => `- ${plain(row.resourceName)} · ${plain(words.check(row))}: ${plain(words.message(row))}`), '');
  out.push(`## ${labels.passed}`, '', String(passed), '');
  return out.join('\n');
}

export function saveText(name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
