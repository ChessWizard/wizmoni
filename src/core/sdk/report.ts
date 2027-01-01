import type { Difference } from './compare';
import { breaks } from './compare';
import { said } from './manifest';
import type { LabCheck } from './protocol';

export interface CheckRun {
  version: string;
  /** Milliseconds since 1970. */
  at: number;
  rows: LabCheck[];
  missed: number;
}

export interface CheckGroup {
  name: string;
  rows: LabCheck[];
  failed: number;
}

/** The checks by what they look at, the ones with something wrong first. */
export function checkGroups(rows: readonly LabCheck[], locale: string): CheckGroup[] {
  const groups = new Map<string, LabCheck[]>();
  for (const row of rows) {
    const name = said(row.group, locale);
    groups.set(name, [...(groups.get(name) ?? []), row]);
  }
  return [...groups].map(([name, list]) => ({ name, rows: list, failed: list.filter((row) => !row.ok).length })).sort((left, right) => Number(right.failed > 0) - Number(left.failed > 0));
}

const cell = (text: string): string => text.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');

/** The result of a check as a text one can put beside a release. */
export function checkReport({ version, at, rows, missed }: CheckRun, locale: string, words: { title: string; ok: string; failed: string; all: string; missed: string }): string {
  const failed = rows.filter((row) => !row.ok).length;
  const lines = checkGroups(rows, locale).flatMap((group) => ['', `## ${group.name}`, '', ...group.rows.map((row) => `- ${row.ok ? words.ok : `**${words.failed}**`} · ${said(row.name, locale)}${row.detail ? `: ${cell(row.detail)}` : ''}`)]);
  return `${[`# ${words.title} ${version}`, '', new Date(at).toISOString(), '', `${words.all}: ${rows.length} · ${words.ok}: ${rows.length - failed} · ${words.failed}: ${failed}${missed ? ` · **${words.missed}: ${missed}**` : ''}`, ...lines].join('\n')}\n`;
}

/** What another version changes, as a table to read or to put into release notes. */
export function differenceReport(rows: readonly Difference[], { from, to, locale, words }: { from: string; to: string; locale: string; words: (row: Difference) => { change: string; kind: string } }): string {
  const risky = new Set(breaks(rows));
  const line = (row: Difference) => {
    const { change, kind } = words(row);
    return `| ${row.part} | ${risky.has(row) ? `**${change}**` : change} | ${kind} | \`${cell(row.name)}\` | ${cell(said(row.label, locale))} | ${cell([row.from, row.to].filter(Boolean).join(' → '))} |`;
  };
  return `${[`# ${from} → ${to}`, '', '| | | | | | |', '|---|---|---|---|---|---|', ...rows.map(line)].join('\n')}\n`;
}
