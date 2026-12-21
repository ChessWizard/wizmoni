import { z } from 'zod';
import type { Language } from '../languages/model';
import { LANGUAGES, languageName } from '../languages/model';

export const MAX_GLOSSARY_TERMS = 200;
export const MAX_KEEP_TERMS = 200;

const termSchema = z.object({
  term: z.string().trim().min(1, 'help.error.glossaryTerm').max(80, 'help.error.glossaryTerm'),
  note: z.string().trim().max(200, 'help.error.glossaryNote').default(''),
  translations: z.partialRecord(z.enum(LANGUAGES), z.string().trim().max(80, 'help.error.glossaryTerm')).default({}),
});
export type GlossaryTerm = z.infer<typeof termSchema>;

export const helpGlossaryInputSchema = z
  .object({
    terms: z.array(termSchema).max(MAX_GLOSSARY_TERMS, 'help.error.glossaryTerms').default([]),
    keep: z.array(z.string().trim().min(1).max(80, 'help.error.glossaryTerm')).max(MAX_KEEP_TERMS, 'help.error.glossaryTerms').default([]),
  })
  .transform((value) => ({
    terms: value.terms
      .filter((term, index) => value.terms.findIndex((other) => other.term.toLowerCase() === term.term.toLowerCase()) === index)
      .map((term) => ({ ...term, translations: Object.fromEntries(Object.entries(term.translations).filter(([, text]) => text)) as Partial<Record<Language, string>> })),
    keep: [...new Map(value.keep.map((word) => [word.toLowerCase(), word])).values()],
  }));
export type HelpGlossary = z.infer<typeof helpGlossaryInputSchema>;

export const EMPTY_GLOSSARY: HelpGlossary = { terms: [], keep: [] };

export function glossaryOf(value: unknown): HelpGlossary {
  const parsed = helpGlossaryInputSchema.safeParse(value ?? {});
  if (parsed.success) return parsed.data;
  const raw = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const terms = Array.isArray(raw.terms) ? raw.terms.flatMap((item) => {
    const one = termSchema.safeParse(item);
    return one.success ? [one.data] : [];
  }) : [];
  const keep = Array.isArray(raw.keep) ? raw.keep.filter((word): word is string => typeof word === 'string' && word.trim().length > 0 && word.length <= 80) : [];
  return helpGlossaryInputSchema.parse({ terms: terms.slice(0, MAX_GLOSSARY_TERMS), keep: keep.slice(0, MAX_KEEP_TERMS) });
}

export function glossaryBlock(glossary: HelpGlossary, from: Language, to: Language): string {
  const lines: string[] = [];
  const terms = glossary.terms.filter((term) => term.translations[to]);
  if (terms.length) {
    lines.push(`Use these translations for terms from ${languageName(from)} into ${languageName(to)} every time the term appears:`);
    for (const term of terms) lines.push(`- ${term.term} → ${term.translations[to]}${term.note ? ` (${term.note})` : ''}`);
  }
  if (glossary.keep.length) lines.push(`Never translate these words; write them exactly as given: ${glossary.keep.join(', ')}.`);
  return lines.length ? `<glossary>\n${lines.join('\n')}\n</glossary>` : '';
}
