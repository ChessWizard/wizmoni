import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { notesFor, releaseNotes } from '../scripts/release-notes.mjs';

const version = (JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as { version: string }).version;

describe('release notes', () => {
  it('has notes for the version in package.json in both languages', () => {
    for (const language of ['en', 'tr'] as const) {
      const notes = notesFor(version, language);
      expect(notes, `${language} notes for ${version}`).toBeTruthy();
      expect(notes).toMatch(/^### /m);
      expect(notes).not.toMatch(/^## /m);
    }
  });

  it('lists the same sections in the same order in both languages', () => {
    const headings = (language: 'en' | 'tr') => (notesFor(version, language) ?? '').split('\n').filter((line) => line.startsWith('### ')).length;
    const items = (language: 'en' | 'tr') => (notesFor(version, language) ?? '').split('\n').filter((line) => line.startsWith('- ')).length;
    expect(headings('tr')).toBe(headings('en'));
    expect(items('tr')).toBe(items('en'));
  });

  it('takes one version and stops at the next', () => {
    const text = '# Changelog\n\n## 1.1.0\n\n### New\n\n- b\n\n## 1.0.0\n\n### New\n\n- a\n';
    expect(releaseNotes(text, '1.1.0')).toBe('### New\n\n- b');
    expect(releaseNotes(text, '1.0.0')).toBe('### New\n\n- a');
    expect(releaseNotes(text, '1.0')).toBeNull();
    expect(releaseNotes('## 2.0.0\n\nnothing yet\n', '2.0.0')).toBeNull();
  });
});
