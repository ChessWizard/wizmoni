import { codeBlock } from '../documents/model';
import { blocksMarkdown } from '../documents/markdown';

/** The stored text of an analysis as Markdown: a workflow is kept as the file itself, so it is shown as code. */
export function shownText(analysis: { kind: string; text: string | null; summary: string | null }): string {
  const { kind, text, summary } = analysis;
  if (kind !== 'workflow' || !text) return text ?? summary ?? '';
  return [summary ?? '', blocksMarkdown([codeBlock(text, 'yaml')])].filter(Boolean).join('\n\n');
}
