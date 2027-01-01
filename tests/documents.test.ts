import { describe, expect, it } from 'vitest';
import { readChart } from '@/core/charts/spec';
import { readDiagram } from '@/core/diagrams/mermaid';
import { blocksMarkdown, specMarkdown } from '@/core/documents/markdown';
import type { DocumentBlock } from '@/core/documents/model';
import { codeBlock, documentFromMarkdown, heading, lowered, paragraph, tableBlock } from '@/core/documents/model';
import { chartDrawing } from '@/core/drawing/chart';
import { diagramDrawing } from '@/core/drawing/diagram';
import { drawingSvg } from '@/core/drawing/shapes';
import { quietSvg, svgDrawing } from '@/core/drawing/svg';
import { documentName, exportPath, isExportSource } from '@/core/files/exports';
import { otherFormats, snippetName } from '@/core/files/model';
import type { FileKind, FileOrigin } from '@/core/files/model';
import { archiveType, playableType } from '@/core/files/produced';
import { csvOf } from '@/core/format/csv';
import { parseMarkdown } from '@/core/markdown/parse';
import type { StoredFile } from '@/services/documents/convert';
import { converted, shownFile } from '@/services/documents/convert';
import type { Look } from '@/services/documents/render';
import { CannotMake, makeFile, renderParts, renderText } from '@/services/documents/render';
import { officeKind, officeText } from '@/services/files/office';
import { byteRange, fileResponse } from '@/services/files/respond';
import { pdfLinks, pdfWords, pictureSize } from './helpers/documents';

const look: Look = { brand: 'Acme', base: 'https://console.acme.test', locale: 'tr', at: Date.UTC(2026, 11, 30, 9, 5) };

const SAMPLE = `# Yedek planı

Şu an **iki** kopya var; [sipariş kaydı](/p/acme/logs?q=1), [rehber](https://acme.test/a) ve \`pg_dump\`.
İkinci satır, *eğik* ve ~~silinmiş~~ yazı.

## Adımlar

1. Işıkları kapat
2. Dökümü al
   - önce \`orders\`
   - sonra kalanlar
3. [x] Doğrula

> [!WARNING]
> Disk dolmak üzere.

> Düz bir alıntı.

| Kaynak | Boyut |
| :--- | ---: |
| orders \\| eu | 12 |
| <script>alert(1)</script> | -3 |

\`\`\`sql
SELECT 1 < 2;
\`\`\`

---

## Yük

\`\`\`chart
{"type":"bar","title":"Yük","unit":"%","labels":["Pzt","Sal"],"series":[{"name":"api","values":[42,-2.5]}]}
\`\`\`

\`\`\`mermaid
flowchart LR
  A[Panel] --> B[(Kayıt)]
\`\`\`
`;

const read = (body: Buffer) => officeText(body, officeKind(body)!);

describe('blocks written back as Markdown', () => {
  it('reads what it writes', () => {
    const blocks = parseMarkdown(SAMPLE);
    expect(parseMarkdown(blocksMarkdown(blocks))).toEqual(blocks);
  });

  it('keeps marks that are only text from becoming format', () => {
    const blocks = [paragraph('a*b*c [x](y) `z` <b> 1. _k_'), paragraph('# not a heading'), paragraph('- not a list'), codeBlock('a ``` b', 'md')];
    expect(parseMarkdown(blocksMarkdown(blocks))).toEqual(blocks);
  });

  it('writes the parts only a document has', () => {
    const text = specMarkdown({
      title: 'Scan',
      subtitle: 'Every resource',
      facts: [{ label: 'Project', value: 'Acme' }],
      blocks: [
        { kind: 'cards', items: [{ label: 'Open', value: '3', tone: 'crit' }] },
        heading(2, 'Actions'),
        { kind: 'panel', tone: 'crit', tag: 'Now', title: 'Close port 9000', blocks: [paragraph('Bind it to 127.0.0.1.'), codeBlock('ss -ltn', 'bash')] },
        { kind: 'page' },
        { kind: 'chart', spec: readChart('{"type":"line","title":"Load","unit":"ms","labels":["a","b"],"series":[{"name":"p95","values":[1,null]}]}')! },
      ],
    });
    expect(text).toBe('# Scan\n\nEvery resource\n\n**Project:** Acme\n\n- **Open:** 3\n\n## Actions\n\n### [Now] Close port 9000\n\nBind it to 127.0.0.1.\n\n```bash\nss -ltn\n```\n\n**Load (ms)**\n\n|  | p95 |\n| :--- | ---: |\n| a | 1 |\n| b |  |\n');
  });

  it('moves headings down under a heading of the document around them', () => {
    expect(lowered([heading(1, 'a'), heading(5, 'b'), paragraph('c')], 2)).toEqual([heading(3, 'a'), heading(6, 'b'), paragraph('c')]);
    expect(documentFromMarkdown('# Plan\n\ntext', 'x.md')).toEqual({ title: 'Plan', blocks: [paragraph('text')] });
  });
});

describe('drawings', () => {
  it('draws a chart and a diagram as an SVG that carries no markup of the data', () => {
    const chart = drawingSvg(chartDrawing(readChart('{"type":"bar","title":"<b>Load</b>","labels":["a & b"],"series":[{"name":"s","values":[-4]}]}')!));
    expect(chart).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    expect(chart).toContain('&lt;b&gt;Load&lt;/b&gt;');
    expect(chart).toContain('a &amp; b');
    expect(chart).not.toContain('<b>');
    const flow = drawingSvg(diagramDrawing(readDiagram('flowchart LR\n A[Panel] -->|asks| B{Up?}')!));
    expect(flow).toContain('>Panel<');
    expect(flow).toContain('>asks<');
    const sequence = drawingSvg(diagramDrawing(readDiagram('sequenceDiagram\n participant A as Panel\n A->>B: hello')!));
    expect(sequence).toContain('>hello<');
  });

  it('reads the common parts of an SVG and refuses what it could not draw faithfully', () => {
    const drawing = svgDrawing('<svg viewBox="10 10 100 50"><title>Box</title><g transform="translate(5,0)"><rect x="10" y="10" width="20" height="10" fill="red"/></g><text x="12" y="30" style="font-size:9px">Hi &amp; bye</text></svg>');
    expect(drawing).toMatchObject({ title: 'Box', width: 100, height: 50 });
    expect(drawing!.shapes.some((shape) => shape.kind === 'text' && shape.text === 'Hi & bye')).toBe(true);
    expect(svgDrawing('<svg viewBox="0 0 10 10"><foreignObject><p>x</p></foreignObject></svg>')).toBeNull();
    expect(svgDrawing('<p>no drawing</p>')).toBeNull();
  });

  it('makes an SVG a file of its own without anything that could run', () => {
    const quiet = quietSvg('<svg viewBox="0 0 9 9" onload="steal()"><script>steal()</script><a xlink:href="javascript:steal()"><rect width="9" height="9" onclick=\'steal()\'/></a><iframe src="https://evil.test"></iframe></svg>');
    expect(quiet).toBe('<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 9 9"><a xlink:href="#"><rect width="9" height="9"/></a></svg>');
    const plain = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><path d="M0 0L1 1"/></svg>';
    expect(quietSvg(plain)).toBe(plain);
  });
});

describe('names, tables and kinds of files', () => {
  it('names a download after its title', () => {
    expect(documentName('Why is a/b: "slow"?', 'pdf')).toBe('Why is a b slow.pdf');
    expect(documentName('  ', 'docx')).toBe('document.docx');
    expect(documentName('.. hidden ..', 'md')).toBe('hidden.md');
    expect(documentName(`${'uzun başlık '.repeat(12)}`, 'pdf').length).toBeLessThanOrEqual(94);
    expect(exportPath('chat', 'a/b', 'pdf', 'Europe/Istanbul')).toBe('/api/claude/export?of=chat&id=a%2Fb&as=pdf&tz=Europe%2FIstanbul');
    expect(isExportSource('chat')).toBe(true);
    expect(isExportSource('constructor')).toBe(false);
    expect(snippetName('python')).toBe('snippet.py');
    expect(snippetName('dockerfile')).toBe('Dockerfile');
    expect(snippetName('')).toBe('snippet.txt');
  });

  it('keeps negative numbers as numbers and everything that starts a formula as text', () => {
    expect(csvOf([['-5', '-1,250.5%', '=1+1', '+90 555', '-2+cmd', '@a']])).toBe('\uFEFF-5,"-1,250.5%",\'=1+1,\'+90 555,\'-2+cmd,\'@a\r\n');
  });

  it('knows sound, film and archives by their bytes, not by their name', () => {
    const wav = Buffer.concat([Buffer.from('RIFF\0\0\0\0WAVEfmt ', 'latin1'), Buffer.alloc(20)]);
    expect(playableType('beep.wav', wav)).toBe('audio/wav');
    expect(playableType('beep.wav', Buffer.from('<html>'))).toBeNull();
    expect(archiveType('a.zip', Buffer.from('PK\x03\x04rest', 'latin1'))).toBe('application/zip');
    expect(archiveType('a.zip', Buffer.from('plain text'))).toBeNull();
  });
});

describe('a text of Claude in every format', () => {
  const input = { title: 'Fallback', facts: [{ label: 'Proje', value: 'Acme' }], text: SAMPLE };

  it('writes a PDF with Turkish letters, absolute links and page numbers', () => {
    const made = renderText(input, 'pdf', look);
    expect(made).toMatchObject({ mediaType: 'application/pdf', extension: 'pdf' });
    expect(made.body.toString('latin1', 0, 5)).toBe('%PDF-');
    const pages = pdfWords(made.body);
    const words = pages.join(' ');
    for (const part of ['Yedek planı', 'Işıkları kapat', 'Şu an iki kopya var', 'Disk dolmak üzere', 'orders | eu', '<script>alert(1)</script>', 'SELECT 1 < 2', 'Pzt', 'Panel', 'Kayıt', '30 Aralık 2026']) expect(words).toContain(part);
    expect(words).toContain(`Sayfa 1 / ${pages.length}`);
    expect(pdfLinks(made.body)).toEqual(['https://console.acme.test/p/acme/logs?q=1', 'https://acme.test/a']);
  });

  it('gives a long text a contents page', () => {
    const text = Array.from({ length: 8 }, (_, index) => `## Bölüm ${index + 1}\n\n${'Uzun bir paragraf, birkaç satır sürer. '.repeat(40)}`).join('\n\n');
    const pages = pdfWords(renderText({ title: 'Uzun', text }, 'pdf', look).body);
    expect(pages.length).toBeGreaterThan(3);
    expect(pages[0]).toContain('İçindekiler');
    expect(pages[0]).toContain('Bölüm 8');
    expect(pages.at(-1)).toContain(`Sayfa ${pages.length} / ${pages.length}`);
  });

  it('writes a Word file that can be read back', () => {
    const made = renderText(input, 'docx', look);
    expect(officeKind(made.body)).toBe('docx');
    const text = read(made.body);
    for (const part of ['Yedek planı', '| Proje | Acme |', '## Adımlar', '- önce orders', '| orders \\| eu | 12 |', 'SELECT 1 < 2;']) expect(text).toContain(part);
    expect(made.body.includes(Buffer.from('word/media/image1.png'))).toBe(true);
  });

  it('writes a page that runs nothing and loads nothing', () => {
    const page = renderText(input, 'html', look).body.toString('utf8');
    expect(page).toContain('Content-Security-Policy');
    expect(page).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(page).not.toMatch(/<script|<link|src="http|@import/i);
    expect(page).toContain('href="https://console.acme.test/p/acme/logs?q=1"');
    expect(page).toContain('<svg');
  });

  it('keeps the Markdown as it is, with links that also work outside the panel', () => {
    const plain = renderText({ title: 'Answer', text: 'Use __this__ as is.' }, 'md', look).body.toString('utf8');
    expect(plain).toBe('# Answer\n\nUse __this__ as is.\n');
    expect(renderText(input, 'md', look).body.toString('utf8')).toContain('[sipariş kaydı](https://console.acme.test/p/acme/logs?q=1)');
  });

  it('puts parts together in every format', () => {
    const parts = { title: 'Tarama', subtitle: 'Alt başlık', facts: [{ label: 'Risk', value: 'Yüksek', tone: 'warn' as const }], blocks: [{ kind: 'panel' as const, tone: 'crit' as const, tag: 'Hemen', title: 'Portu kapat', blocks: [paragraph('Neden: herkese açık.')] }, tableBlock(['a'], [['1']]), { kind: 'cards' as const, items: [{ label: 'Açık', value: '3' }] }, { kind: 'meter' as const, label: 'Kapsam', value: '%80', share: 0.8, tone: 'ok' as const }] };
    const words = pdfWords(renderParts(parts, 'pdf', look).body).join(' ');
    for (const part of ['Tarama', 'Alt başlık', 'Yüksek', 'Portu kapat', 'herkese açık', 'Kapsam', '%80']) expect(words).toContain(part);
    expect(read(renderParts(parts, 'docx', look).body)).toContain('Portu kapat');
    expect(renderParts(parts, 'html', look).body.toString('utf8')).toContain('Portu kapat');
    expect(renderParts(parts, 'md', look).body.toString('utf8')).toContain('## [Hemen] Portu kapat');
  });

  it('never leaves a label or the frame of a box alone at the end of a page', () => {
    const label = (name: string): DocumentBlock => ({ kind: 'paragraph', children: [{ kind: 'strong', children: [{ kind: 'text', text: name }] }] });
    const alone: string[] = [];
    for (let above = 0; above < 60; above += 1) {
      const blocks: DocumentBlock[] = [
        ...Array.from({ length: above }, (_, index) => paragraph(`above ${index}`)),
        label('Lines for it'),
        codeBlock(Array.from({ length: 6 }, (_, index) => `code ${index}`).join('\n'), 'bash'),
        { kind: 'panel', tone: 'crit', tag: 'Now', title: 'Close it', blocks: [paragraph('inside the box'), paragraph('second line')] },
      ];
      const pages = pdfWords(renderParts({ title: 'Layout', blocks }, 'pdf', look).body);
      const pageOf = (text: string) => pages.findIndex((page) => page.includes(text));
      if (pageOf('Lines for it') !== pageOf('code 0')) alone.push(`label after ${above}`);
      if (pageOf('Close it') !== pageOf('inside the box')) alone.push(`box after ${above}`);
    }
    expect(alone).toEqual([]);
  });
});

describe('files Claude writes as text', () => {
  it('makes slides with their notes and the same slides as a PDF', () => {
    const source = '# Durum\n\nAcme\n\n---\n\n## Yük\n\n- bir\n- iki\n\nNotes: bunu söyle\n\n---\n\n## Harcama\n\n| Ay | Tutar |\n| --- | ---: |\n| Ocak | 12 |\n';
    const made = makeFile('durum.pptx', source, look);
    expect(officeKind(made.body)).toBe('pptx');
    const text = read(made.body);
    for (const part of ['Durum', 'bir', 'iki', 'Ocak']) expect(text).toContain(part);
    const shown = shownFile({ name: 'durum.pptx', kind: 'office', origin: 'claude', mediaType: made.mediaType, source, data: made.body }, look);
    expect(shown.as).toBe('pdf');
    expect(pdfWords((shown as { body: Buffer }).body)).toHaveLength(3);
  });

  it('makes a workbook whose formulas already hold their values', () => {
    const made = makeFile('costs.xlsx', '## Costs\n\n| Item | Price | Count | Total |\n|---|---:|---:|---:|\n| A | 1.5 | 2 | =B2*C2 |\n| =cmd() | -3 | 4 | =SUM(B2:B3) |\n\n## Notes\n\n| Day | Share |\n|---|---|\n| 2026-12-30 | 45% |\n', look);
    expect(officeKind(made.body)).toBe('xlsx');
    const text = read(made.body);
    expect(text).toContain('A,1.5,2,3');
    expect(text).toContain('=cmd(),-3,4,-1.5');
    expect(text).toContain('## Notes');
  });

  it('draws a picture', () => {
    const made = makeFile('load.png', '```chart\n{"type":"line","title":"Yük","labels":["a","b"],"series":[{"name":"api","values":[1,2]}]}\n```', look);
    const [width, height] = pictureSize(made.body)!;
    expect(width).toBeGreaterThanOrEqual(1_200);
    expect(height).toBeGreaterThanOrEqual(400);
  });

  it('tells Claude what to send instead', () => {
    const refused = (name: string, source: string) => {
      try {
        makeFile(name, source, look);
      } catch (error) {
        expect(error).toBeInstanceOf(CannotMake);
        return (error as Error).message;
      }
      return '';
    };
    expect(refused('a.pdf', '%PDF-1.7 …')).toContain('from Markdown');
    expect(refused('a.png', 'iVBORw0KGgo')).toContain('an <svg>, a chart block or a mermaid block');
    expect(refused('a.pdf', '<!doctype html><p>x</p>')).toContain('.html');
    expect(refused('a.pdf', '这是一个很长的中文文本，需要另一种格式。')).toContain('.docx or .html');
    expect(refused('a.xlsx', 'only words')).toContain('no table');
    expect(refused('a.png', 'only words')).toContain('could not be drawn');
    expect(refused('a.gif', 'x')).toContain('not a kind of file');
  });
});

describe('a stored file in another format', () => {
  const written = (name: string, source: string): StoredFile => {
    const made = makeFile(name, source, look);
    return { name, kind: name.endsWith('.png') ? 'image' : name.endsWith('.pdf') ? 'pdf' : 'office', origin: 'claude', mediaType: made.mediaType, source, data: made.body };
  };
  const plain = (name: string, text: string, mediaType = 'text/plain'): StoredFile => ({ name, kind: 'text', origin: 'claude', mediaType, source: null, data: Buffer.from(text, 'utf8') });

  it('makes every format it offers', () => {
    const files = [
      written('plan.pdf', SAMPLE),
      written('plan.docx', SAMPLE),
      written('deck.pptx', SAMPLE),
      written('book.xlsx', '| a | b |\n|---|---|\n| 1 | 2 |'),
      written('load.png', '<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>'),
      plain('plan.md', SAMPLE, 'text/markdown'),
      plain('table.csv', 'a,b\n1,2', 'text/csv'),
      plain('flow.mmd', 'flowchart LR\n A --> B'),
      plain('box.svg', '<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>', 'image/svg+xml'),
    ];
    for (const file of files) {
      const formats = otherFormats({ name: file.name, kind: file.kind as FileKind, origin: file.origin as FileOrigin, mediaType: file.mediaType });
      expect(formats.length, file.name).toBeGreaterThan(0);
      for (const format of formats) {
        const made = converted(file, format, look);
        expect(made?.body.length, `${file.name} as ${format}`).toBeGreaterThan(20);
        expect(made?.extension).toBe(format);
      }
    }
    expect(converted(files[0], 'xlsx', look)).toBeNull();
    expect(converted(plain('a.log', 'x'), 'pdf', look)).toBeNull();
  });

  it('shows the content of an Office file that somebody attached', () => {
    const made = makeFile('book.xlsx', '| a | b |\n|---|---|\n| 1 | 2 |', look);
    expect(shownFile({ name: 'book.xlsx', kind: 'office', origin: 'person', mediaType: made.mediaType, source: null, data: made.body }, look)).toMatchObject({ as: 'text', text: expect.stringContaining('1,2') });
  });
});

describe('the response of a file', () => {
  it('reads one range of a film', () => {
    expect(byteRange('bytes=0-', 10)).toEqual({ from: 0, to: 9 });
    expect(byteRange('bytes=2-4', 10)).toEqual({ from: 2, to: 4 });
    expect(byteRange('bytes=-3', 10)).toEqual({ from: 7, to: 9 });
    expect(byteRange('bytes=5-99', 10)).toEqual({ from: 5, to: 9 });
    for (const header of [null, 'bytes=-', 'bytes=12-', 'bytes=4-2', 'bytes=0-1,3-4', 'items=0-1']) expect(byteRange(header, 10)).toBeNull();
  });

  it('never lets the browser guess, run or keep what it should not', async () => {
    const made = fileResponse({ body: Buffer.from('0123456789'), mediaType: 'text/html', name: 'rapor "1"\r\nşubat.html', download: true, keep: false });
    expect(made.headers.get('content-type')).toBe('application/octet-stream');
    expect(made.headers.get('content-disposition')).toBe(`attachment; filename="rapor _1____ubat.html"; filename*=UTF-8''rapor%20%221%22%0D%0A%C5%9Fubat.html`);
    expect(made.headers.get('cache-control')).toBe('private, no-store');
    expect(made.headers.get('x-content-type-options')).toBe('nosniff');
    const part = fileResponse({ body: Buffer.from('0123456789'), mediaType: 'video/mp4', name: 'a.mp4', range: { from: 2, to: 4 }, ranges: true });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe('bytes 2-4/10');
    expect(await part.text()).toBe('234');
  });
});
