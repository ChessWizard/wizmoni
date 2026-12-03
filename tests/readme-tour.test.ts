import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LANGUAGES, READMES, renderTourBlock, tourPath, withTourBlock } from '../scripts/docs-nav.mjs';

/** The tour GIFs appear in the READMEs and the documentation indexes only once they exist. */
describe('the tour in the READMEs', () => {
  it('shows a GIF only when it was recorded', () => {
    for (const language of LANGUAGES) {
      const block = renderTourBlock(language, 'docs/');
      expect(block.includes(`wizmoni-${language}.gif`)).toBe(existsSync(tourPath(language)));
    }
  });

  it('keeps each README current', () => {
    for (const language of LANGUAGES) {
      const text = readFileSync(READMES[language], 'utf8');
      expect(text).toContain('<!-- tour -->');
      expect(withTourBlock(text, language, 'docs/')).toBe(text);
    }
  });
});
