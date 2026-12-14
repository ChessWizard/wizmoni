import { z } from 'zod';
import type { OutputLanguage } from '@/core/claude/prompts';
import type { MergeChunk } from './merge';
import { RESOLUTIONS, lineText } from './merge';

export const CONFLICT_FILE_LIMIT = 40;
export const COMPARE_FILE_LIMIT = 300;

export const CONFLICT_REASONS = ['rename', 'modifyDelete', 'binary', 'tooLarge', 'submodule', 'unreadable'] as const;
export type ConflictReason = (typeof CONFLICT_REASONS)[number];

export const CONFLICT_BLOCKERS = ['notOpen', 'fork', 'tooManyFiles', 'tooManyConflicts', 'upToDate'] as const;
export type ConflictBlocker = (typeof CONFLICT_BLOCKERS)[number];

export const conflictSuggestionSchema = z.object({
  summary: z.string(),
  files: z.array(
    z.object({
      path: z.string(),
      conflicts: z.array(
        z.object({
          index: z.number(),
          choice: z.enum(RESOLUTIONS),
          text: z.string(),
          explanation: z.string(),
          confidence: z.enum(['low', 'medium', 'high']),
        }),
      ),
    }),
  ),
});
export type ConflictSuggestion = z.infer<typeof conflictSuggestionSchema>;

export const CONFLICT_JSON_SCHEMA = JSON.stringify(z.toJSONSchema(conflictSuggestionSchema));

export const CONFLICT_JSON_SHAPE = `Reply with one JSON object and nothing else, in this shape:
{"summary": string, "files": [{"path": string, "conflicts": [{"index": number, "choice": ${RESOLUTIONS.map((value) => `"${value}"`).join('|')}, "text": string, "explanation": string, "confidence": "low"|"medium"|"high"}]}]}`;

const LANGUAGE: Record<OutputLanguage, string> = { en: 'English', tr: 'Turkish' };

export function conflictInstruction(language: OutputLanguage, labels: { ours: string; theirs: string }): string {
  return [
    `You resolve merge conflicts in a GitHub pull request. The target branch ${labels.theirs} is being merged into the pull request branch ${labels.ours}; both changed the same lines since they split. Decide, for every conflict in <conflicts>, what the merged lines must be so that both intentions survive whenever they can.`,
    `Each <conflict> shows the common ancestor (<base>), the pull request side (<ours>, branch ${labels.ours}) and the target side (<theirs>, branch ${labels.theirs}), with a few unchanged lines around it for orientation. Line endings are not shown.`,
    'choice: ours or theirs keeps one side as it is; oursThenTheirs or theirsThenOurs keeps both, one after the other; base goes back to the ancestor; custom means you wrote the merged lines yourself in text. Use custom whenever both sides must be combined line by line, for example two edits to the same import list, function call or configuration block. For any other choice leave text empty.',
    'text: for custom only, the exact lines that replace the conflict, without the surrounding context lines and without conflict markers, keeping the file\'s indentation style.',
    'explanation: one or two sentences on what each side did and why the result is right. confidence: low when the right answer depends on intent you cannot see.',
    'Never invent code that neither side wrote unless it is needed to combine them, and never leave a conflict out: answer every index of every file.',
    'summary: what the two branches changed in these files and anything a reviewer should double-check.',
    `Write summary and explanations in ${LANGUAGE[language]}; keep code exactly as it is.`,
  ].join('\n');
}

function block(lines: readonly string[]): string {
  return lines.map(lineText).join('\n');
}

export function conflictBlocks(path: string, chunks: readonly MergeChunk[], context = 4): string {
  const out: string[] = [`<file path="${path}">`];
  let index = 0;
  chunks.forEach((chunk, position) => {
    if (chunk.kind !== 'conflict') return;
    const before = chunks[position - 1];
    const after = chunks[position + 1];
    const lead = before && before.kind === 'stable' ? before.lines.slice(-context) : [];
    const trail = after && after.kind === 'stable' ? after.lines.slice(0, context) : [];
    out.push(`<conflict index="${index}">`, `<context_before>\n${block(lead)}\n</context_before>`, `<base>\n${block(chunk.base)}\n</base>`, `<ours>\n${block(chunk.ours)}\n</ours>`, `<theirs>\n${block(chunk.theirs)}\n</theirs>`, `<context_after>\n${block(trail)}\n</context_after>`, '</conflict>');
    index += 1;
  });
  out.push('</file>');
  return out.join('\n');
}

export function suggestionsOf(suggestion: ConflictSuggestion, counts: ReadonlyMap<string, number>): ConflictSuggestion {
  return {
    summary: suggestion.summary,
    files: suggestion.files
      .filter((file) => counts.has(file.path))
      .map((file) => ({
        path: file.path,
        conflicts: file.conflicts
          .filter((item) => Number.isInteger(item.index) && item.index >= 0 && item.index < (counts.get(file.path) ?? 0))
          .map((item) => ({ ...item, text: item.choice === 'custom' ? item.text : '' })),
      })),
  };
}

function fence(text: string): string {
  const runs = text.match(/`+/g) ?? [];
  return '`'.repeat(Math.max(3, ...runs.map((run) => run.length + 1)));
}

export function conflictReport(suggestion: ConflictSuggestion): string {
  const out = [suggestion.summary.trim()];
  for (const file of suggestion.files) {
    out.push('', `### ${file.path}`, '');
    for (const item of file.conflicts) {
      out.push(`- #${item.index + 1} · ${item.choice} · ${item.confidence}: ${item.explanation.trim()}`);
      if (item.choice === 'custom' && item.text.trim()) {
        const mark = fence(item.text);
        out.push('', mark, item.text.replace(/\n$/, ''), mark, '');
      }
    }
  }
  return out.join('\n').trim();
}

export function mergeMessage(base: string, head: string): string {
  return `Merge branch '${base}' into ${head}`;
}
