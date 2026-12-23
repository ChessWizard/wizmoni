import { describe, expect, it } from 'vitest';
import { csvCell, csvOf } from '@/core/format/csv';
import { qrMatrix, qrPath, qrSvg } from '@/core/qr';
import type { RichPart } from '@/core/whatsapp/rich';
import { richParts } from '@/core/whatsapp/rich';

const plain = (parts: readonly RichPart[]): string => parts.map((part) => ('parts' in part ? plain(part.parts) : part.text)).join('');

describe('text the way WhatsApp shows it', () => {
  it('finds bold, italic, struck and fixed width text, also inside one another', () => {
    expect(richParts('*Hi* _there_ ~no~ `code`')).toEqual([
      { kind: 'bold', parts: [{ kind: 'text', text: 'Hi' }] },
      { kind: 'text', text: ' ' },
      { kind: 'italic', parts: [{ kind: 'text', text: 'there' }] },
      { kind: 'text', text: ' ' },
      { kind: 'strike', parts: [{ kind: 'text', text: 'no' }] },
      { kind: 'text', text: ' ' },
      { kind: 'mono', text: 'code' },
    ]);
    expect(richParts('*very _much_ so*')).toEqual([{ kind: 'bold', parts: [{ kind: 'text', text: 'very ' }, { kind: 'italic', parts: [{ kind: 'text', text: 'much' }] }, { kind: 'text', text: ' so' }] }]);
  });

  it('leaves marks inside words, before spaces and across lines alone', () => {
    for (const text of ['snake_case_name', '2 * 3 * 4', '*open', '*a\nb*', '**', 'a ~ b']) expect(richParts(text)).toEqual([{ kind: 'text', text }]);
  });

  it('makes web addresses open, without the punctuation after them', () => {
    expect(richParts('See https://example.com/a?b=1. Or (https://example.org)')).toEqual([
      { kind: 'text', text: 'See ' },
      { kind: 'link', text: 'https://example.com/a?b=1', url: 'https://example.com/a?b=1' },
      { kind: 'text', text: '. Or (' },
      { kind: 'link', text: 'https://example.org', url: 'https://example.org' },
      { kind: 'text', text: ')' },
    ]);
    expect(richParts('javascript:alert(1)')).toEqual([{ kind: 'text', text: 'javascript:alert(1)' }]);
  });

  it('never loses a character of a plain text', () => {
    const text = 'Merhaba 👋 Ürün: 3.5 kg, fiyat < 100 TL & kargo dahil';
    expect(plain(richParts(text))).toBe(text);
  });
});

describe('a spreadsheet of answers', () => {
  it('quotes what needs it and keeps formulas from running', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a, "b"\nc')).toBe('"a, ""b""\nc"');
    expect(csvCell('=HYPERLINK("x")')).toBe('"\'=HYPERLINK(""x"")"');
    expect(csvCell('+905551112233')).toBe("'+905551112233");
    expect(csvCell(' padded ')).toBe('" padded "');
    expect(csvOf([['a', 'b'], ['1', '2']])).toBe('\uFEFFa,b\r\n1,2\r\n');
  });
});

describe('QR codes', () => {
  const finder = (matrix: boolean[][], row: number, column: number) => Array.from({ length: 7 }, (_, y) => Array.from({ length: 7 }, (_, x) => matrix[row + y][column + x]));
  const wanted = Array.from({ length: 7 }, (_, y) => Array.from({ length: 7 }, (_, x) => y === 0 || y === 6 || x === 0 || x === 6 || (y > 1 && y < 5 && x > 1 && x < 5)));

  it('grows with the text and always has its three corners and its timing lines', () => {
    const sizes = ['HI', 'https://wa.me/905550000000?text=DEMO', 'x'.repeat(300)].map((text) => {
      const matrix = qrMatrix(text);
      expect(matrix).not.toBeNull();
      const grid = matrix as boolean[][];
      const last = grid.length - 7;
      expect(grid.every((row) => row.length === grid.length)).toBe(true);
      expect([finder(grid, 0, 0), finder(grid, 0, last), finder(grid, last, 0)]).toEqual([wanted, wanted, wanted]);
      for (let at = 8; at < grid.length - 8; at += 1) expect([grid[6][at], grid[at][6]]).toEqual([at % 2 === 0, at % 2 === 0]);
      expect(grid[grid.length - 8][8]).toBe(true);
      expect((grid.length - 17) % 4).toBe(0);
      return grid.length;
    });
    expect([...sizes].sort((a, b) => a - b)).toEqual(sizes);
    expect(new Set(sizes).size).toBe(3);
  });

  it('gives nothing for a text that does not fit', () => {
    expect(qrMatrix('x'.repeat(5000))).toBeNull();
    expect(qrSvg('x'.repeat(5000))).toBeNull();
  });

  it('draws it with a quiet zone', () => {
    const matrix = qrMatrix('HI') as boolean[][];
    expect(qrPath(matrix, 4).size).toBe(matrix.length + 8);
    expect(qrSvg('HI')).toMatch(/^<svg[^>]+viewBox="0 0 \d+ \d+"/);
  });
});
