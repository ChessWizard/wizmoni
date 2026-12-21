import { describe, expect, it } from 'vitest';
import { chunkMarkdown, passageOf, textHash } from '@/core/knowledge/chunk';
import { DEFAULT_MODEL, closeEnough, e5Input, embeddingSettingsSchema, meanPool, modelKey, modelOf } from '@/core/knowledge/embeddings';
import { cosine, excerpt, fuse, lexicalScore, normalize, terms } from '@/core/knowledge/rank';

describe('chunking', () => {
  it('keeps short documents in one passage under their heading', () => {
    const chunks = chunkMarkdown('# Reset a password\n\nOpen Account settings.\n\nChoose Reset.', { title: 'Passwords' });
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toMatchObject({ position: 0, heading: 'Reset a password' });
    expect(chunks[0].text).toContain('Choose Reset.');
  });

  it('splits long documents at headings and paragraphs with overlap', () => {
    const body = Array.from({ length: 12 }, (_, index) => `## Part ${index}\n\n${'Sentence about billing. '.repeat(20)}`).join('\n\n');
    const chunks = chunkMarkdown(body, { size: 600, overlap: 80 });
    expect(chunks.length).toBeGreaterThan(6);
    expect(chunks.every((chunk) => chunk.text.length <= 600)).toBe(true);
    expect(chunks.map((chunk) => chunk.position)).toEqual(chunks.map((_, index) => index));
    expect(new Set(chunks.map((chunk) => chunk.hash)).size).toBe(chunks.length);
  });

  it('never treats a heading inside a code block as a section', () => {
    const chunks = chunkMarkdown('# Setup\n\n```sh\n# not a heading\nnpm start\n```', { size: 2000 });
    expect(chunks).toHaveLength(1);
    expect(chunks[0].heading).toBe('Setup');
  });

  it('hashes stably and builds passages with their titles', () => {
    expect(textHash('a')).toBe(textHash('a'));
    expect(textHash('a')).not.toBe(textHash('b'));
    expect(passageOf('Billing', { heading: 'Invoices', text: 'Download them.' })).toBe('Billing › Invoices\n\nDownload them.');
    expect(passageOf('Billing', { heading: 'Billing', text: 'x' })).toBe('Billing\n\nx');
  });
});

describe('ranking', () => {
  it('measures cosine similarity and normalizes vectors', () => {
    expect(cosine([1, 0], [1, 0])).toBeCloseTo(1);
    expect(cosine([1, 0], [0, 1])).toBeCloseTo(0);
    expect(cosine([0, 0], [1, 1])).toBe(0);
    const unit = normalize([3, 4]);
    expect(unit[0]).toBeCloseTo(0.6);
    expect(unit[1]).toBeCloseTo(0.8);
  });

  it('blends rankings with reciprocal rank fusion', () => {
    const fused = fuse([['a', 'b', 'c'], ['c', 'a']], (item) => item);
    expect(fused.map((entry) => entry.item)).toEqual(['a', 'c', 'b']);
    const meaningFirst = fuse([['a', 'b'], ['b']], (item) => item, [1, 3]);
    expect(meaningFirst[0].item).toBe('b');
  });

  it('scores words in titles above words in text and drops stop words', () => {
    expect(terms('How do I reset the Şifre?')).toEqual(['reset', 'şifre']);
    expect(lexicalScore(['api'], 'Download the rapid guide')).toBe(0);
    expect(lexicalScore(['api'], 'Use the API key')).toBe(1);
    expect(lexicalScore(['fatura'], 'Faturanızı indirin').valueOf()).toBe(1);
    const query = terms('reset password');
    expect(lexicalScore(query, 'reset your password', 'Password')).toBeGreaterThan(lexicalScore(query, 'reset your password'));
    expect(lexicalScore(query, 'nothing here')).toBe(0);
  });

  it('cuts excerpts around the first matching word', () => {
    const text = `${'intro '.repeat(100)}the refund window is 30 days ${'outro '.repeat(100)}`;
    const cut = excerpt(text, ['refund'], 80);
    expect(cut).toContain('refund');
    expect(cut.startsWith('…')).toBe(true);
  });
});

describe('embedding models', () => {
  it('defaults to the local multilingual model', () => {
    const settings = embeddingSettingsSchema.parse({});
    expect(settings.provider).toBe('local');
    expect(modelOf(settings)?.id).toBe(DEFAULT_MODEL.local);
    expect(modelOf({ provider: 'off', model: null })).toBeNull();
    expect(modelOf({ provider: 'voyage', model: 'nope' })?.id).toBe(DEFAULT_MODEL.voyage);
    expect(modelKey(modelOf({ provider: 'openai', model: 'text-embedding-3-large' })!)).toBe('openai:text-embedding-3-large');
  });

  it('keeps only semantic hits near the best one and above the model floor', () => {
    const rows = [{ id: 'a', score: 0.91 }, { id: 'b', score: 0.87 }, { id: 'c', score: 0.83 }, { id: 'd', score: 0.79 }];
    expect(closeEnough(rows, { floor: 0.8, margin: 0.06 }).map((row) => row.id)).toEqual(['a', 'b']);
    expect(closeEnough([{ id: 'x', score: 0.2 }], { floor: 0.3, margin: 0.2 })).toEqual([]);
    expect(closeEnough([], null)).toEqual([]);
  });

  it('prefixes e5 inputs and mean-pools masked tokens into unit vectors', () => {
    expect(e5Input('  How\n do I  ', 'query')).toBe('query: How do I');
    const hidden = new Float32Array([1, 0, 3, 0, 100, 100, 0, 2, 0, 2, 9, 9]);
    const first = meanPool(hidden, [1, 1, 0], 0, 3, 2);
    expect(first[0]).toBeCloseTo(1);
    expect(first[1]).toBeCloseTo(0);
    const second = meanPool(hidden, [1, 1, 0], 3, 3, 2);
    expect(second[0]).toBeCloseTo(0);
    expect(second[1]).toBeCloseTo(1);
  });
});
