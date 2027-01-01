import { describe, expect, it } from 'vitest';
import { StructuredFailure, toldFailure } from '@/core/claude/attempts';
import { readFailure } from '@/core/claude/failures';
import { CLAUDE_TEXT_MAX, firstFitting, historyRoom, limitsOf, tokensAbout, tooLong } from '@/core/claude/limits';
import { KNOWN_MODELS } from '@/core/claude/models';
import { ClaudeRefused } from '@/core/claude/refusal';
import { TEXT_TOO_LONG, claudeQuestion, textProblem } from '@/core/claude/text';
import { readCoded } from '@/core/format/coded';
import { pdfPages } from '@/services/files/pdf';
import { createTranslator, saidText, translateDynamic } from '@/shared/i18n/translate';
import { packedPdf, simplePdf, updatedPdf } from './fixtures/pdf';

describe('the limits of a model', () => {
  it('follow the context window Anthropic documents', () => {
    expect(limitsOf('claude-opus-5-6')).toEqual({ tokens: 1_000_000, characters: 2_500_000, parts: 600 });
    expect(limitsOf('claude-haiku-5-5')).toEqual({ tokens: 1_000_000, characters: 2_500_000, parts: 600 });
    expect(limitsOf('claude-haiku-4-5-20251001')).toEqual({ tokens: 200_000, characters: 600_000, parts: 100 });
    expect(limitsOf('claude-opus-4-1')).toEqual({ tokens: 200_000, characters: 600_000, parts: 100 });
    for (const { id } of KNOWN_MODELS) expect(limitsOf(id).tokens).toBeGreaterThanOrEqual(200_000);
  });

  it('take a text as long as the model can read, and say so in both languages above that', () => {
    expect(textProblem('x'.repeat(CLAUDE_TEXT_MAX))).toBeNull();
    expect(textProblem('x'.repeat(CLAUDE_TEXT_MAX + 1))).toBe(TEXT_TOO_LONG);
    expect(claudeQuestion().safeParse('x'.repeat(100_000)).success).toBe(true);
    expect(claudeQuestion().safeParse('x'.repeat(CLAUDE_TEXT_MAX + 1)).error?.issues[0].message).toBe(TEXT_TOO_LONG);
    expect(saidText(createTranslator('en'), TEXT_TOO_LONG)).toBe('The text can be at most 2,500,000 characters, which is about what the model reads at once.');
    expect(saidText(createTranslator('tr'), TEXT_TOO_LONG)).toBe('Metin en fazla 2.500.000 karakter olabilir; model tek seferde yaklaşık bu kadarını okur.');
  });
});

describe('an answer that says the request was too large', () => {
  it('is read from the words of the API and of Claude Code', () => {
    expect(tooLong('400 prompt is too long: 1245312 tokens > 1000000 maximum')).toEqual({ key: 'claude.error.tooLongBy', params: { used: 1_245_312, limit: 1_000_000 } });
    expect(tooLong('413 {"type":"error","error":{"type":"request_too_large","message":"Request exceeds the maximum size"}}')).toEqual({ key: 'claude.error.tooLarge', params: {} });
    expect(tooLong('Request too large (max 32MB)')).toEqual({ key: 'claude.error.tooLarge', params: {} });
    expect(tooLong('input length and `max_tokens` exceed context limit: 190000 + 21333 > 200000')).toEqual({ key: 'claude.error.tooLong', params: {} });
    expect(tooLong('Overloaded')).toBeNull();
  });

  it('reaches the screen in the language of the person, and the log as it was said', () => {
    const failure = new StructuredFailure('Claude answered 400: prompt is too long: 1245312 tokens > 1000000 maximum', 'context');
    const told = toldFailure(failure);
    expect(readCoded(told)).toEqual({ key: 'claude.error.tooLongBy', params: { used: 1_245_312, limit: 1_000_000 } });
    expect(translateDynamic('en', told)).toContain('about 1,245,312 tokens, and it takes 1,000,000');
    expect(translateDynamic('tr', told)).toContain('yaklaşık 1.245.312 token');
    expect(readFailure(failure.message).kind).toBe('context');
    expect(toldFailure(new Error('Overloaded'))).toBe('Overloaded');
    expect(saidText(createTranslator('tr'), 'Overloaded')).toBe('Overloaded');
    expect(saidText(createTranslator('tr'), new ClaudeRefused('files.error.cliTotal', { limit: 22 }).message)).toContain('22 MB');
  });
});

describe('the part of a conversation that is sent again', () => {
  it('leaves room for the question, the context and the answer', () => {
    const limits = limitsOf('claude-opus-5-6');
    expect(historyRoom(limits, 0)).toBe(600_000);
    expect(historyRoom(limits, 500_000)).toBe(400_000);
    expect(historyRoom(limits, 2_000_000)).toBe(0);
    expect(tokensAbout(2_500_000)).toBe(1_000_000);
  });

  it('drops the oldest turns in steps, so that the kept beginning stays the same for a while', () => {
    expect(firstFitting([10, 10, 10], 30)).toBe(0);
    const sizes = Array.from({ length: 100 }, () => 10);
    const first = firstFitting(sizes, 400);
    expect(first).toBe(60);
    expect(firstFitting([...sizes, 10], 400)).toBe(70);
    for (let more = 1; more <= 10; more += 1) expect(firstFitting([...sizes, ...Array.from({ length: more }, () => 10)], 400)).toBe(70);
    expect(firstFitting([500], 400)).toBe(1);
    expect(firstFitting([], 0)).toBe(0);
  });
});

describe('the pages of a PDF', () => {
  it('are read from a plain table, an update and compressed objects', () => {
    expect(pdfPages(simplePdf(12))).toBe(12);
    expect(pdfPages(updatedPdf(12, 13))).toBe(13);
    expect(pdfPages(packedPdf(321))).toBe(321);
    expect(pdfPages(packedPdf(7, 'mail header\r\n'))).toBe(7);
  });

  it('stay unknown when the file is damaged or endless', () => {
    expect(pdfPages(Buffer.from('%PDF-1.7\nhello'))).toBeNull();
    expect(pdfPages(simplePdf(12).subarray(0, 60))).toBeNull();
    const looped = simplePdf(5).toString('latin1');
    const at = /startxref\n(\d+)/.exec(looped)![1];
    expect(pdfPages(Buffer.from(looped.replace('/Root 1 0 R', `/Prev ${at} /Root 1 0 R`), 'latin1'))).toBe(5);
    expect(pdfPages(Buffer.from('%PDF-1.7\nstartxref\n999999999\n%%EOF'))).toBeNull();
  });
});
