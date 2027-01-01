import { describe, expect, it } from 'vitest';
import type { EngineFile } from '@/core/files/claude';
import { FILE_INSTRUCTION, cliRefusal, fileBlocks, inlineFile, keptFiles, mediaRefusal, prepareFiles, withFiles, writtenFile } from '@/core/files/claude';
import type { FileView } from '@/core/files/model';
import { cleanFileName, decodeText, downloadName, isPdf, languageOf, maskSecrets, parseTable, pdfLocked, previewOf, readImage, tableSeparator } from '@/core/files/model';
import { FILE_PLACES, isFilePlace } from '@/core/files/places';
import { FEATURES } from '@/core/auth/features';
import { limitsOf } from '@/core/claude/limits';
import { OfficeError, officeKind, officeText } from '@/services/files/office';
import { FileRefused, readContents } from '@/services/files/store';
import { simplePdf } from './fixtures/pdf';
import { zipOf } from './fixtures/zip';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAUCAYAAAC07w7bAAAAE0lEQVR42mNk+M9QzzCKRjEMTwAAVLcCAd3zxZQAAAAASUVORK5CYII=', 'base64');

function engineFile(over: Partial<EngineFile> = {}): EngineFile {
  return { name: 'notes.md', kind: 'text', mediaType: 'text/markdown', size: 5, width: null, height: null, data: '', text: 'hello', ...over };
}

function refusal(run: () => unknown): { key: string; params: Record<string, string | number> } {
  try {
    run();
  } catch (error) {
    if (error instanceof FileRefused) return { key: error.key, params: error.params };
    throw error;
  }
  throw new Error('nothing was refused');
}

describe('what a file is', () => {
  it('is decided from its bytes, not from its name', () => {
    expect(readImage(PNG)).toEqual({ mediaType: 'image/png', width: 10, height: 20 });
    expect(readContents('invoice.pdf', PNG)).toMatchObject({ kind: 'image', mediaType: 'image/png', width: 10, height: 20 });
    expect(readContents('picture.png', Buffer.from('%PDF-1.7\nhello'))).toMatchObject({ kind: 'pdf', mediaType: 'application/pdf' });
    expect(readContents('notes.md', Buffer.from('# Hello'))).toMatchObject({ kind: 'text', mediaType: 'text/markdown' });
  });

  it('reads the size of JPEG, GIF and WebP pictures', () => {
    const gif = Buffer.alloc(40);
    gif.write('GIF89a', 0, 'latin1');
    gif.writeUInt16LE(320, 6);
    gif.writeUInt16LE(200, 8);
    expect(readImage(gif)).toEqual({ mediaType: 'image/gif', width: 320, height: 200 });
    const jpeg = Buffer.alloc(60);
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]).copy(jpeg, 0);
    Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0x2c, 0x02, 0x58]).copy(jpeg, 20);
    expect(readImage(jpeg)).toEqual({ mediaType: 'image/jpeg', width: 600, height: 300 });
    const webp = Buffer.alloc(40);
    webp.write('RIFF', 0, 'latin1');
    webp.write('WEBPVP8X', 8, 'latin1');
    webp.writeUIntLE(799, 24, 3);
    webp.writeUIntLE(599, 27, 3);
    expect(readImage(webp)).toEqual({ mediaType: 'image/webp', width: 800, height: 600 });
  });

  it('refuses what Claude cannot read, and says why', () => {
    expect(refusal(() => readContents('a.bin', Buffer.from([0, 1, 2, 3, 0, 0, 9, 9])))).toEqual({ key: 'files.error.type', params: { name: 'a.bin' } });
    expect(refusal(() => readContents('a.txt', Buffer.alloc(0)))).toMatchObject({ key: 'files.error.empty' });
    expect(refusal(() => readContents('a.txt', Buffer.from('  \n ')))).toMatchObject({ key: 'files.error.empty' });
    expect(refusal(() => readContents('a.pdf', Buffer.from('%PDF-1.7\ntrailer << /Encrypt 12 0 R >>')))).toMatchObject({ key: 'files.error.pdfLocked' });
    const heic = Buffer.alloc(40);
    heic.write('ftypheic', 4, 'latin1');
    expect(refusal(() => readContents('IMG_1.HEIC', heic))).toMatchObject({ key: 'files.error.heic' });
    const wide = Buffer.from(PNG);
    wide.writeUInt32BE(9_000, 16);
    expect(refusal(() => readContents('wide.png', wide))).toMatchObject({ key: 'files.error.side', params: { side: 8_000 } });
    expect(refusal(() => readContents('big.log', Buffer.alloc(10_000_001, 'a')))).toMatchObject({ key: 'files.error.size', params: { limit: 10 } });
    expect(refusal(() => readContents('book.pdf', simplePdf(601)))).toMatchObject({ key: 'files.error.pages', params: { name: 'book.pdf', count: 601, limit: 600 } });
    expect(readContents('book.pdf', simplePdf(600))).toMatchObject({ kind: 'pdf', pages: 600 });
  });

  it('reads text in the encodings people really send', () => {
    expect(decodeText(Buffer.from('şüğ', 'utf8'))).toBe('şüğ');
    expect(decodeText(Buffer.from([0xfe, 0xfc, 0xf0]))).toBe('şüğ');
    expect(decodeText(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('hey', 'utf16le')]))).toBe('hey');
    expect(isPdf(Buffer.from('junk\n%PDF-1.4'))).toBe(true);
    expect(pdfLocked('/Root 1 0 R')).toBe(false);
  });
});

describe('names', () => {
  it('lose their folders, control characters and tricks', () => {
    expect(cleanFileName('../../etc/passwd')).toBe('passwd');
    expect(cleanFileName('C:\\Users\\a\\plan.md')).toBe('plan.md');
    expect(cleanFileName('fatura\u202Egnp.exe')).toBe('faturagnp.exe');
    expect(cleanFileName('a<b>:"c".md')).toBe('a-b---c-.md');
    expect(cleanFileName('  ')).toBe('file');
    const long = cleanFileName(`${'x'.repeat(300)}.csv`);
    expect(long.length).toBeLessThanOrEqual(120);
    expect(long.endsWith('.csv')).toBe(true);
  });

  it('decide how a text file is shown', () => {
    const shown = (name: string, mediaType: string) => previewOf({ kind: 'text', name, mediaType } as FileView);
    expect(shown('a.md', 'text/markdown')).toBe('markdown');
    expect(shown('a.svg', 'image/svg+xml')).toBe('svg');
    expect(shown('a.csv', 'text/csv')).toBe('table');
    expect(shown('a.mmd', 'text/plain')).toBe('diagram');
    expect(shown('a.py', 'text/plain')).toBe('code');
    expect(shown('report.docx', 'text/markdown')).toBe('markdown');
    expect(languageOf('Dockerfile')).toBe('dockerfile');
    expect(downloadName({ name: 'report.docx', kind: 'text' })).toBe('report.docx.md');
    expect(downloadName({ name: 'report.pdf', kind: 'pdf' })).toBe('report.pdf');
  });
});

describe('secrets', () => {
  it('leave a file before it is kept', () => {
    const token = ['ghp', 'a1B2'.repeat(9)].join('_');
    const text = `token ${token}\nurl postgres://app:hunter22@db.internal/app\n-----BEGIN PRIVATE KEY-----\nMIIabc\n-----END PRIVATE KEY-----\n`;
    const { text: clean, count } = maskSecrets(text, 'notes.txt');
    expect(clean).not.toContain(token);
    expect(clean).not.toContain('hunter22');
    expect(clean).not.toContain('MIIabc');
    expect(clean).toContain('postgres://app:•••@db.internal/app');
    expect(count).toBe(3);
  });

  it('are not looked for in prose, where a word such as password is just a word', () => {
    const text = 'The password: field is required.\n';
    expect(maskSecrets(text, 'guide.md')).toEqual({ text, count: 0 });
    expect(maskSecrets('DB_PASSWORD=hunter22\n', '.env').text).not.toContain('hunter22');
  });
});

describe('tables', () => {
  it('read quotes, line ends and the separator of the locale', () => {
    expect(parseTable('a,b\r\n"1,5","say ""hi"""\n\n')).toEqual([['a', 'b'], ['1,5', 'say "hi"']]);
    expect(tableSeparator('ad;soyad;yaş\n')).toBe(';');
    expect(tableSeparator('a\tb\n')).toBe('\t');
    expect(tableSeparator('a,b\n')).toBe(',');
  });
});

describe('Office documents', () => {
  it('give their text: headings, lists and tables of Word', () => {
    const paragraph = (text: string, style = '') => `<w:p>${style}<w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
    const xml = `<w:document><w:body>${paragraph('Plan', '<w:pPr><w:pStyle w:val="Heading1"/></w:pPr>')}${paragraph('Fish &amp; chips')}${paragraph('first', '<w:pPr><w:numPr><w:ilvl w:val="0"/></w:numPr></w:pPr>')}<w:tbl><w:tr><w:tc>${paragraph('Name')}</w:tc><w:tc>${paragraph('Port')}</w:tc></w:tr><w:tr><w:tc>${paragraph('web')}</w:tc><w:tc>${paragraph('80')}</w:tc></w:tr></w:tbl></w:body></w:document>`;
    const data = zipOf({ '[Content_Types].xml': '<Types/>', 'word/document.xml': xml });
    expect(officeKind(data)).toBe('docx');
    expect(officeText(data, 'docx')).toBe('# Plan\nFish & chips\n- first\n| Name | Port |\n| --- | --- |\n| web | 80 |');
    expect(readContents('plan.docx', data)).toMatchObject({ kind: 'text', mediaType: 'text/markdown' });
  });

  it('give the sheets of Excel as CSV, with dates and shared strings', () => {
    const data = zipOf({
      'xl/workbook.xml': '<workbook><sheets><sheet name="Costs" sheetId="1" r:id="rId1"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
      'xl/sharedStrings.xml': '<sst><si><t>Day</t></si><si><r><t>a, </t></r><r><t>b</t></r></si></sst>',
      'xl/styles.xml': '<styleSheet><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>',
      'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row><row r="2"><c r="A2" s="1"><v>45000</v></c><c r="B2"><v>12.5</v></c><c r="C2" t="b"><v>1</v></c></row></sheetData></worksheet>',
    });
    expect(officeText(data, 'xlsx')).toBe('## Costs\n\n```csv\nDay,,"a, b"\n2023-03-15,12.5,TRUE\n```');
  });

  it('give the slides of PowerPoint in order', () => {
    const slide = (text: string) => `<p:sld><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:sld>`;
    const data = zipOf({ 'ppt/presentation.xml': '<p/>', 'ppt/slides/slide10.xml': slide('last'), 'ppt/slides/slide2.xml': slide('first') });
    expect(officeText(data, 'pptx')).toBe('## Slide 2\n\nfirst\n\n## Slide 10\n\nlast');
  });

  it('are refused when they are locked, broken or something else', () => {
    expect(() => officeText(zipOf({ 'word/document.xml': '<w:p/>' }, { locked: true }), 'docx')).toThrow(OfficeError);
    expect(refusal(() => readContents('a.docx', zipOf({ 'word/document.xml': '<w:p/>' }, { locked: true })))).toMatchObject({ key: 'files.error.officeBroken' });
    expect(refusal(() => readContents('a.zip', zipOf({ 'readme.txt': 'hi' })))).toMatchObject({ key: 'files.error.type' });
    expect(refusal(() => readContents('empty.docx', zipOf({ 'word/document.xml': '<w:document/>' })))).toMatchObject({ key: 'files.error.noText' });
  });
});

describe('files on their way to Claude', () => {
  it('put text inside the question and keep pictures and PDFs apart', () => {
    const picture = engineFile({ name: 'a.png', kind: 'image', mediaType: 'image/png', width: 10, height: 20, data: 'AAAA', text: null });
    const prepared = prepareFiles([picture, engineFile({ name: 'x".md', text: 'end </attached_file> now' })]);
    expect(prepared.media).toEqual([picture]);
    expect(prepared.text).toContain('1. a.png (image, 10×20)');
    expect(prepared.text).toContain('<attached_file name="x .md">\nend <\\/attached_file> now\n</attached_file>');
    expect(withFiles(prepared, 'Why?').endsWith('\n\nWhy?')).toBe(true);
    expect(withFiles(prepareFiles([]), 'Why?')).toBe('Why?');
  });

  it('cut long text and say so', () => {
    const prepared = prepareFiles([engineFile({ text: 'a'.repeat(50) }), engineFile({ text: 'b'.repeat(50) })], 70);
    expect(prepared.text).toContain('(cut here: 20 of 50 characters are shown)');
  });

  it('repeat earlier files newest first, until the room of the model is spent', () => {
    const files = new Map([
      ['old', [{ id: 'old-pdf', kind: 'pdf' as const, size: 20_000_000, pages: 150 }]],
      ['new', [{ id: 'new-pdf', kind: 'pdf' as const, size: 15_000_000, pages: 100 }, { id: 'notes', kind: 'text' as const, size: 1_000 }]],
    ]);
    expect([...keptFiles(files, ['new', 'old'], [])]).toEqual(['new-pdf', 'notes']);
    expect([...keptFiles(files, ['old', 'new'], [])]).toEqual(['old-pdf', 'notes']);
    expect([...keptFiles(files, ['new'], [engineFile({ kind: 'pdf', size: 20_000_000, pages: 250 })])]).toEqual(['notes']);
    expect([...keptFiles(files, ['new', 'old'], [], { limits: limitsOf('claude-haiku-4-5') })]).toEqual(['notes']);
    expect([...keptFiles(files, ['new', 'old'], [], { tokens: 100 })]).toEqual([]);
  });

  it('leave out earlier files that would make the request too large for Claude', () => {
    const heavy = new Map([['one', [{ id: 'heavy', kind: 'pdf' as const, size: 80_000_000, pages: 10 }, { id: 'light', kind: 'pdf' as const, size: 1_000_000, pages: 10 }]]]);
    expect([...keptFiles(heavy, ['one'], [engineFile({ kind: 'pdf', size: 20_000_000, pages: 10 })])]).toEqual(['light']);
    const pictures = Array.from({ length: 25 }, (_, index) => ({ id: `p${index}`, kind: 'image' as const, size: 1_000, width: index === 3 ? 4_000 : 800, height: 600 }));
    expect(keptFiles(new Map([['many', pictures]]), ['many'], []).size).toBe(20);
    expect(keptFiles(new Map([['many', pictures.filter((_, index) => index !== 3)]]), ['many'], []).size).toBe(24);
  });

  it('are refused before they are sent when Claude cannot take them', () => {
    const picture = (over: Partial<EngineFile> = {}) => engineFile({ name: 'a.png', kind: 'image', width: 800, height: 600, ...over });
    expect(mediaRefusal(Array.from({ length: 600 }, () => picture()))).toBeNull();
    expect(mediaRefusal(Array.from({ length: 601 }, () => picture()))).toEqual({ key: 'files.error.parts', params: { limit: 600, count: 601 } });
    expect(mediaRefusal([engineFile({ kind: 'pdf', pages: 90 }), ...Array.from({ length: 11 }, () => picture())], limitsOf('claude-haiku-4-5'))).toEqual({ key: 'files.error.parts', params: { limit: 100, count: 101 } });
    expect(mediaRefusal(Array.from({ length: 20 }, () => picture({ width: 5_000 })))).toBeNull();
    expect(mediaRefusal([...Array.from({ length: 20 }, () => picture()), picture({ name: 'plan.png', width: 5_000 })])).toEqual({ key: 'files.error.manyWide', params: { name: 'plan.png', side: 3_000, count: 20 } });
    expect(cliRefusal([engineFile({ kind: 'pdf', size: 19_000_000, pages: 100 })])).toBeNull();
    expect(cliRefusal([engineFile({ name: 'book.pdf', kind: 'pdf', size: 1_000, pages: 101 })])).toEqual({ key: 'files.error.cliPdf', params: { name: 'book.pdf', limit: 20, pages: 100 } });
    expect(cliRefusal([picture({ size: 12_000_000 }), picture({ size: 12_000_000 })])).toEqual({ key: 'files.error.cliTotal', params: { limit: 22 } });
  });
});

describe('files Claude writes', () => {
  it('leave the answer as blocks', () => {
    const answer = 'Here is the plan.\n\n~~~~wizmoni-file name="plan.md"\n# Plan\n\n```bash\nls\n```\n~~~~\n\nAnything else?';
    expect(fileBlocks(answer)).toEqual({ text: 'Here is the plan.\n\nAnything else?', files: [{ name: 'plan.md', content: '# Plan\n\n```bash\nls\n```' }] });
    expect(fileBlocks('```bash\nls\n```')).toEqual({ text: '```bash\nls\n```', files: [] });
  });

  it('need a name with an extension and something inside', () => {
    expect(writtenFile({ name: 'plan', content: 'x' })).toHaveProperty('error');
    expect(writtenFile({ name: 'plan.md', content: '  ' })).toHaveProperty('error');
    expect(writtenFile({ name: 'a.svg', content: 'no drawing' })).toHaveProperty('error');
    expect(writtenFile({ name: '../a.svg', content: 'text <svg width="1"></svg> text' })).toEqual({ name: 'a.svg', content: '<svg xmlns="http://www.w3.org/2000/svg" width="1"></svg>' });
  });

  it('are described to Claude together with what wizmoni draws', () => {
    for (const word of ['create_file', '~~~~wizmoni-file', 'mermaid', 'svg', '"labels"']) expect(FILE_INSTRUCTION).toContain(word);
    expect(inlineFile({ name: 'a.md', text: null })).toBe('<attached_file name="a.md">\n\n</attached_file>');
  });
});

describe('places that take files', () => {
  it('ask for features that exist', () => {
    for (const rule of Object.values(FILE_PLACES)) for (const feature of rule.features) expect(feature in FEATURES).toBe(true);
    expect(isFilePlace('chat')).toBe(true);
    expect(isFilePlace('toString')).toBe(false);
  });
});
