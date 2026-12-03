import { describe, expect, it } from 'vitest';
import { pickPlaybook } from '@/core/claude/playbook';
import { OUTPUT_LANGUAGES, isOutputLanguage, languageInstruction } from '@/core/claude/prompts';
import { assistantSettingsSchema, languageOf } from '@/core/claude/scopes';
import { LOCALES } from '@/shared/i18n/config';

/**
 * An analysis has no message of the reader's to take its language from, so the language is
 * chosen: per call by a person, per scope for what runs unattended. Playbooks are kept per
 * language, so a stored English plan never answers a Turkish request as if it were one.
 */
describe('output language', () => {
  it('offers exactly the languages of the interface', () => {
    expect([...OUTPUT_LANGUAGES]).toEqual([...LOCALES]);
    expect(isOutputLanguage('tr')).toBe(true);
    expect(isOutputLanguage('de')).toBe(false);
    expect(isOutputLanguage(undefined)).toBe(false);
  });

  it('asks for every sentence in the language and keeps what the screens and playbooks rely on', () => {
    const turkish = languageInstruction('tr');
    expect(turkish).toContain('in Turkish');
    expect(turkish).toContain('fixed values (risk, urgency, kind, automatable)');
    expect(turkish).toContain('{placeholder}');
    expect(languageInstruction('en')).toContain('in English');
  });

  it('uses the chosen language, else the background scope, else English', () => {
    const settings = assistantSettingsSchema.parse({ auto: { language: 'tr' } });
    expect(settings.auto.language).toBe('tr');
    expect(settings.review.language).toBe('en');
    expect(languageOf(settings, 'auto')).toBe('tr');
    expect(languageOf(settings, 'review')).toBe('en');
    expect(languageOf(settings, 'manual')).toBe('en');
    expect(languageOf(settings, 'auto', 'en')).toBe('en');
    expect(() => assistantSettingsSchema.parse({ review: { language: 'de' } })).toThrow();
  });
});

describe('playbooks per language', () => {
  const english = { id: 'en1', language: 'en', updatedAt: new Date(2026, 0, 2) };
  const turkish = { id: 'tr1', language: 'tr', updatedAt: new Date(2026, 0, 1) };

  it('answers only in the wanted language unless any language will do', () => {
    expect(pickPlaybook([english, turkish], 'tr')?.id).toBe('tr1');
    expect(pickPlaybook([english], 'tr')).toBeNull();
    expect(pickPlaybook([english], 'tr', true)?.id).toBe('en1');
  });

  it('falls back to the most recently written playbook', () => {
    const older = { id: 'en0', language: 'en', updatedAt: new Date(2025, 0, 1) };
    expect(pickPlaybook([older, english], 'tr', true)?.id).toBe('en1');
    expect(pickPlaybook([], 'tr', true)).toBeNull();
  });
});
