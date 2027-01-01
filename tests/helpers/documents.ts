import { inflateSync } from 'node:zlib';

const LETTERS: Record<number, string> = { 133: '…', 145: '‘', 146: '’', 147: '“', 148: '”', 149: '•', 150: '–', 151: '—', 208: 'Ğ', 221: 'İ', 222: 'Ş', 240: 'ğ', 253: 'ı', 254: 'ş' };

const said = (codes: string) =>
  codes
    .replace(/\\([0-7]{3}|.)/g, (_, mark: string) => (mark.length === 3 ? String.fromCharCode(parseInt(mark, 8)) : mark))
    .replace(/[\x80-\xff]/g, (char) => LETTERS[char.charCodeAt(0)] ?? char);

/** The words on every page of a PDF that wizmoni wrote. */
export function pdfWords(pdf: Buffer): string[] {
  const raw = pdf.toString('latin1');
  const pages: string[] = [];
  for (const match of raw.matchAll(/<< \/Filter \/FlateDecode \/Length (\d+) >>\nstream\n/g)) {
    const from = match.index + match[0].length;
    const page = inflateSync(pdf.subarray(from, from + Number(match[1]))).toString('latin1');
    pages.push([...page.matchAll(/\(((?:\\.|[^\\)])*)\) Tj/g)].map((run) => said(run[1])).join(' ').replace(/\s+/g, ' '));
  }
  return pages;
}

export const pdfLinks = (pdf: Buffer): string[] => [...pdf.toString('latin1').matchAll(/\/URI \(((?:\\.|[^\\)])*)\)/g)].map((match) => said(match[1]));

export const pictureSize = (png: Buffer): [number, number] | null => (png.toString('latin1', 1, 4) === 'PNG' ? [png.readUInt32BE(16), png.readUInt32BE(20)] : null);
