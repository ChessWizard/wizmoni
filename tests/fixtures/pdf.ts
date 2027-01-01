import { deflateSync } from 'node:zlib';

const pageTree = (pages: number) => `<< /Type /Pages /Kids [${Array.from({ length: Math.min(pages, 3) }, (_, index) => `${index + 3} 0 R`).join(' ')}] /Count ${pages} >>`;
const PAGE = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Note (a \\) tricky >> string) >>';
const row = (offset: number) => `${String(offset).padStart(10, '0')} 00000 n \n`;

function withTable(head: string, objects: readonly [number, string][], tail: (at: number) => string): Buffer {
  let text = head;
  const offsets: [number, number][] = [];
  for (const [number, body] of objects) {
    offsets.push([number, text.length]);
    text += `${number} 0 obj\n${body}\nendobj\n`;
  }
  const at = text.length;
  text += 'xref\n';
  for (const [number, offset] of offsets) text += `${number} 1\n${row(offset)}`;
  return Buffer.from(`${text}${tail(at)}`, 'latin1');
}

export function simplePdf(pages: number): Buffer {
  return withTable(
    '%PDF-1.4\n',
    [
      [1, '<< /Type /Catalog /Pages 2 0 R >>'],
      [2, pageTree(pages)],
      [3, PAGE],
    ],
    (at) => `trailer\n<< /Size 4 /Root 1 0 R /Info << /Title (x) >> >>\nstartxref\n${at}\n%%EOF\n`,
  );
}

export function updatedPdf(before: number, after: number): Buffer {
  const first = simplePdf(before);
  const base = first.toString('latin1');
  const previous = Number(/startxref\n(\d+)/.exec(base)![1]);
  const change = `2 0 obj\n${pageTree(after)}\nendobj\n`;
  const at = base.length + change.length;
  return Buffer.from(`${base}${change}xref\n2 1\n${row(base.length)}trailer\n<< /Size 4 /Root 1 0 R /Prev ${previous} >>\nstartxref\n${at}\n%%EOF\n`, 'latin1');
}

export function packedPdf(pages: number, junk = ''): Buffer {
  const objects = [
    [1, '<< /Type /Catalog /Pages 2 0 R >>'],
    [2, pageTree(pages)],
    [3, PAGE],
  ] as const;
  let body = '';
  const heads: string[] = [];
  for (const [number, text] of objects) {
    heads.push(`${number} ${body.length}`);
    body += `${text} `;
  }
  const head = `${heads.join(' ')} `;
  const packed = deflateSync(Buffer.from(head + body, 'latin1'));
  const start = Buffer.from(`${junk}%PDF-1.7\n`, 'latin1');
  const streamAt = start.length - junk.length;
  const objectStream = Buffer.concat([Buffer.from(`4 0 obj\n<< /Type /ObjStm /N 3 /First ${head.length} /Filter /FlateDecode /Length ${packed.length} >>\nstream\n`, 'latin1'), packed, Buffer.from('\nendstream\nendobj\n', 'latin1')]);
  const crossAt = streamAt + objectStream.length;
  const entries: [number, number, number][] = [
    [0, 0, 255],
    [2, 4, 0],
    [2, 4, 1],
    [2, 4, 2],
    [1, streamAt, 0],
    [1, crossAt, 0],
  ];
  const width = 4;
  let above = Buffer.alloc(width);
  const rows = entries.map(([kind, second, third]) => {
    const plain = Buffer.from([kind, second >> 8, second & 255, third]);
    const line = Buffer.from([2, ...plain.map((value, index) => (value - above[index]) & 255)]);
    above = plain;
    return line;
  });
  const cross = deflateSync(Buffer.concat(rows));
  const crossStream = Buffer.concat([
    Buffer.from(`5 0 obj\n<< /Type /XRef /Size 6 /W [1 2 1] /Root 1 0 R /Filter /FlateDecode /DecodeParms << /Predictor 12 /Columns ${width} >> /Length ${cross.length} >>\nstream\n`, 'latin1'),
    cross,
    Buffer.from(`\nendstream\nendobj\nstartxref\n${crossAt}\n%%EOF\n`, 'latin1'),
  ]);
  return Buffer.concat([start, objectStream, crossStream]);
}
