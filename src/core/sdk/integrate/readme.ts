import type { MadeFile, StepCode } from './model';
import { langOf } from './model';

export interface ToldStep {
  title: string;
  body: string;
  files?: readonly string[];
  code?: StepCode;
}

export interface Told {
  title: string;
  intro: string;
  steps: readonly ToldStep[];
  notes?: readonly string[];
}

const LONGEST = /`{3,}/g;

function fenced(code: string, lang: string): string {
  const longest = Math.max(2, ...(code.match(LONGEST) ?? []).map((run) => run.length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}${lang}\n${code.replace(/\n$/, '')}\n${fence}`;
}

const listed = (files: readonly string[]) => files.map((file) => `- \`${file}\``).join('\n');

/** The steps as a page to keep beside the files. */
export function readmeOf({ title, intro, steps, notes = [] }: Told): string {
  const rows = steps.map(({ title: name, body, files, code }, index) => [`## ${index + 1}. ${name}`, body, files?.length ? listed(files) : '', code ? `${code.name ? `\`${code.name}\`\n\n` : ''}${fenced(code.code, code.lang)}` : ''].filter(Boolean).join('\n\n'));
  return `${[`# ${title}`, intro, ...notes.map((note) => `> ${note}`), ...rows].join('\n\n')}\n`;
}

/** The same for a coding agent: what to do, and every file as it has to be. */
export function promptOf({ task, rules, told, files, fileTitle }: { task: string; rules: readonly string[]; told: Told; files: readonly MadeFile[]; fileTitle: string }): string {
  const shown = files.filter((file) => file.code).map((file) => `### ${file.path}\n\n${fenced(file.code, langOf(file.path))}`);
  return `${[task, rules.map((rule) => `- ${rule}`).join('\n'), readmeOf(told).trimEnd(), ...(shown.length ? [`## ${fileTitle}`, ...shown] : [])].join('\n\n')}\n`;
}
