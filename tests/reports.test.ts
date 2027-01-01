import { inflateRawSync, inflateSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DashboardSources } from '@/core/dashboards/model';
import { readWidgets } from '@/core/dashboards/model';
import type { ReportBlock, ReportSnapshot } from '@/core/reports/model';
import { asciiSlug, cadenceCron, fillText, isoWallTime, nextReportRun, niceTicks, reportFileName, reportScheduleSchema, sendReportSchema } from '@/core/reports/model';
import { reportBlock } from '@/services/reports/build';
import { reportContext } from '@/services/reports/parts';
import { csvReport } from '@/services/reports/csv';
import { pdfReport, pdfText } from '@/services/reports/pdf';
import { checkReportKey, packSnapshot, renderReport, reportKey, reportPath, unpackSnapshot } from '@/services/reports/render';
import { columnName } from '@/services/documents/workbook';
import { xlsxReport } from '@/services/reports/xlsx';
import { crc32, zip } from '@/services/reports/zip';

const FROM = Date.UTC(2026, 11, 15, 6, 0);
const TO = Date.UTC(2026, 11, 15, 12, 0);

function unzip(buffer: Buffer): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  let offset = 0;
  while (buffer.readUInt32LE(offset) === 0x04034b50) {
    const method = buffer.readUInt16LE(offset + 8);
    const crc = buffer.readUInt32LE(offset + 14);
    const size = buffer.readUInt32LE(offset + 18);
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extra = buffer.readUInt16LE(offset + 28);
    const name = buffer.subarray(offset + 30, offset + 30 + nameLength).toString('utf8');
    const start = offset + 30 + nameLength + extra;
    const body = buffer.subarray(start, start + size);
    const data = method === 8 ? inflateRawSync(body) : Buffer.from(body);
    expect(crc32(data)).toBe(crc);
    expect(data.length).toBe(buffer.readUInt32LE(offset + 22));
    files.set(name, data);
    offset = start + size;
  }
  expect(buffer.readUInt32LE(offset)).toBe(0x02014b50);
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  expect(buffer.readUInt16LE(end + 10)).toBe(files.size);
  expect(buffer.readUInt32LE(end + 16)).toBe(offset);
  return files;
}

function wellFormed(xml: string): boolean {
  const body = xml.replace(/^<\?xml[^?]*\?>/, '');
  const stack: string[] = [];
  const tag = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>/g;
  let last = 0;
  for (let match = tag.exec(body); match; match = tag.exec(body)) {
    const text = body.slice(last, match.index);
    if (/[<>]/.test(text) || /&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-fA-F]+;)/.test(text)) return false;
    last = tag.lastIndex;
    if (match[1]) {
      if (stack.pop() !== match[2]) return false;
    } else if (!match[4]) stack.push(match[2]);
  }
  return stack.length === 0 && body.slice(last).trim() === '';
}

function pdfStreams(pdf: Buffer): string[] {
  const text = pdf.toString('latin1');
  const out: string[] = [];
  const pattern = /\/Length (\d+) \/Filter \/FlateDecode >>\nstream\n/g;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    const start = pattern.lastIndex;
    out.push(inflateSync(pdf.subarray(start, start + Number(match[1]))).toString('latin1'));
  }
  return out;
}

function snapshotOf(blocks: ReportBlock[], patch: Partial<ReportSnapshot> = {}): ReportSnapshot {
  return {
    version: 1,
    title: 'Sipariş Panosu — Günlük',
    description: 'Ödeme ve sipariş akışının özeti',
    project: 'Mağaza',
    brand: 'wizmoni',
    numberLocale: 'tr-TR',
    timeZone: 'Europe/Istanbul',
    range: '6h',
    rangeLabel: 'Son 6 saat',
    from: FROM,
    to: TO,
    generatedAt: TO,
    generatedLabel: '15 Ara 2026 15:00',
    periodLabel: '15 Ara 2026 09:00 – 15 Ara 2026 15:00',
    link: 'https://panel.example.com/p/shop/dashboards/d1',
    text: {
      title: 'Pano',
      page: 'Sayfa {page} / {pages}',
      rows: '{total} satırın ilk {shown} tanesi',
      columns: '{count} sütun daha',
      generated: 'Oluşturulma',
      period: 'Dönem',
      project: 'Proje',
      timeZone: 'Saat dilimi',
      range: 'Zaman aralığı',
      link: 'Bağlantı',
      empty: 'Bileşen yok',
      summary: 'Özet',
      details: 'Ayrıntılar',
      widget: 'Bileşen',
      kind: 'Tür',
      value: 'Değer',
      field: 'Alan',
      note: 'Not',
      description: 'Açıklama',
    },
    blocks,
    ...patch,
  };
}

const sampleBlocks = (): ReportBlock[] => [
  { id: 'k1', kind: 'stat', title: 'Bağlantılar', subtitle: 'Tek değer · orders-db', value: { text: '91', caption: 'Son · bağlantı', tone: 'crit' } },
  { id: 'k2', kind: 'slo', title: 'Ödeme SLO', subtitle: 'SLO', value: { text: '%99,95', caption: 'Hedef %99,9', tone: 'ok' }, facts: [{ label: 'Kalan hata bütçesi', value: '%62', tone: 'ok' }], progress: { ratio: 0.62, tone: 'ok' } },
  {
    id: 'c1',
    kind: 'metric',
    title: 'İşlem süresi',
    subtitle: 'Metrik',
    chart: {
      type: 'line',
      from: FROM,
      to: TO,
      series: [{ label: 'p95', points: Array.from({ length: 24 }, (_, index) => [FROM + index * 900_000, index % 5 === 4 ? null : 100 + index * 3] as [number, number | null]) }],
      y: [
        { at: 100, label: '100 ms' },
        { at: 200, label: '200 ms' },
      ],
      x: [
        { at: FROM, label: '09:00' },
        { at: TO, label: '15:00' },
      ],
    },
  },
  {
    id: 't1',
    kind: 'query',
    title: 'Son siparişler',
    subtitle: 'Sorgu · orders-db',
    table: {
      columns: [
        { label: 'No', type: 'number' },
        { label: 'Müşteri', type: 'text' },
        { label: 'Zaman', type: 'time' },
      ],
      rows: Array.from({ length: 120 }, (_, index) => [
        { v: index + 1, t: String(index + 1) },
        { v: index === 0 ? '=HYPERLINK("http://x")' : `Çağrı "${index}", şube\nİzmir`, t: index === 0 ? '=HYPERLINK("http://x")' : `Çağrı "${index}", şube İzmir` },
        { v: FROM + index * 60_000, t: '09:00' },
      ]),
      total: 120,
    },
    note: 'Çalıştırıldı: 15:00',
  },
  { id: 'x1', kind: 'text', title: 'Notlar', subtitle: '', paragraphs: ['Gece bakım penceresi 02:00–03:00.', '• Ödeme sağlayıcısı değişti'] },
  { id: 'e1', kind: 'check', title: 'Sağlık kontrolü', subtitle: 'Kontrol', error: 'Bileşen yüklenemedi.' },
];

describe('report model', () => {
  it('picks round axis ticks', () => {
    expect(niceTicks(0, 97)).toEqual([0, 25, 50, 75, 100]);
    expect(niceTicks(0, 97, 5)).toEqual([0, 20, 40, 60, 80, 100]);
    expect(niceTicks(5, 5)[0]).toBeLessThanOrEqual(5);
    expect(niceTicks(0.1, 0.42).every((tick) => Number.isFinite(tick))).toBe(true);
  });

  it('builds ascii file names in the report time zone', () => {
    expect(asciiSlug('Sipariş Panosu — Günlük İşler')).toBe('siparis-panosu-gunluk-isler');
    expect(asciiSlug('   ')).toBe('report');
    expect(reportFileName({ title: 'Ödeme Özeti', generatedAt: Date.UTC(2026, 11, 15, 21, 30), timeZone: 'Europe/Istanbul' }, 'pdf')).toBe('odeme-ozeti-2026-12-16-00-30.pdf');
    expect(isoWallTime(Date.UTC(2026, 11, 15, 21, 30, 5), 'Europe/Istanbul')).toBe('2026-12-16 00:30:05');
    expect(fillText('{shown}/{total}', { shown: 40, total: 120 })).toBe('40/120');
  });

  it('turns cadences into cron and finds the next run in the schedule zone', () => {
    expect(cadenceCron({ cadence: 'daily', hour: 9, minute: 30, weekday: null, monthday: null })).toBe('30 9 * * *');
    expect(cadenceCron({ cadence: 'weekdays', hour: 8, minute: 0, weekday: null, monthday: null })).toBe('0 8 * * 1-5');
    expect(cadenceCron({ cadence: 'weekly', hour: 8, minute: 0, weekday: 1, monthday: null })).toBe('0 8 * * 1');
    expect(cadenceCron({ cadence: 'monthly', hour: 7, minute: 15, weekday: null, monthday: 28 })).toBe('15 7 28 * *');
    const friday = Date.UTC(2026, 11, 18, 10, 0);
    expect(nextReportRun({ cadence: 'weekdays', hour: 9, minute: 0, weekday: null, monthday: null, timeZone: 'Europe/Istanbul' }, friday)).toBe(Date.UTC(2026, 11, 21, 6, 0));
    expect(nextReportRun({ cadence: 'daily', hour: 9, minute: 0, weekday: null, monthday: null, timeZone: 'America/New_York' }, friday)).toBe(Date.UTC(2026, 11, 18, 14, 0));
    expect(nextReportRun({ cadence: 'monthly', hour: 0, minute: 0, weekday: null, monthday: 1, timeZone: 'UTC' }, friday)).toBe(Date.UTC(2027, 0, 1));
  });

  it('validates schedules and keeps only the day field the cadence uses', () => {
    const base = { channelId: 'c1', hour: 9, timeZone: 'Europe/Istanbul', range: '24h', formats: ['xlsx', 'pdf', 'xlsx'] };
    const weekly = reportScheduleSchema.safeParse({ ...base, cadence: 'weekly', monthday: 5 });
    expect(weekly.success).toBe(false);
    expect(weekly.error?.issues[0]?.message).toBe('dashboards.report.error.weekday');
    const parsed = reportScheduleSchema.parse({ ...base, cadence: 'weekly', weekday: 3, monthday: 5 });
    expect(parsed).toMatchObject({ cadence: 'weekly', weekday: 3, monthday: null, minute: 0, formats: ['pdf', 'xlsx'], note: '', enabled: true });
    expect(reportScheduleSchema.parse({ ...base, cadence: 'daily', weekday: 3 }).weekday).toBeNull();
    expect(reportScheduleSchema.safeParse({ ...base, cadence: 'monthly', monthday: 31 }).success).toBe(false);
    expect(reportScheduleSchema.safeParse({ ...base, cadence: 'daily', timeZone: 'Mars/Base' }).error?.issues[0]?.message).toBe('dashboards.report.error.timeZone');
    expect(reportScheduleSchema.safeParse({ ...base, cadence: 'daily', formats: [] }).error?.issues[0]?.message).toBe('dashboards.report.error.formats');
    expect(sendReportSchema.safeParse({ channelId: ' ', range: '6h', formats: ['pdf'], timeZone: 'UTC' }).error?.issues[0]?.message).toBe('dashboards.report.error.channel');
  });
});

describe('zip archives', () => {
  it('computes the standard crc32 and round-trips entries', () => {
    expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926);
    const big = 'satır;değer\r\n'.repeat(500);
    const archive = zip(
      [
        { name: 'tiny.txt', data: 'a' },
        { name: 'büyük.csv', data: big },
      ],
      new Date(Date.UTC(2026, 11, 15, 10, 30, 10)),
    );
    const files = unzip(archive);
    expect(files.get('tiny.txt')?.toString()).toBe('a');
    expect(files.get('büyük.csv')?.toString()).toBe(big);
    expect(archive.readUInt16LE(8)).toBe(0);
    expect(archive.readUInt16LE(6) & 0x0800).toBe(0x0800);
  });
});

describe('pdf reports', () => {
  it('maps Turkish letters onto the font encoding', () => {
    expect(pdfText('ĞÜŞİÖÇ ğüşıöç')).toBe('\xd0\xdc\xde\xdd\xd6\xc7 \xf0\xfc\xfe\xfd\xf6\xe7');
    expect(pdfText('€ “quoted” – ok')).toBe('\x80 \x93quoted\x94 \x96 ok');
    expect(pdfText('ok 🚀')).toBe('ok ');
  });

  it('writes a valid document with pages, cut tables and footers', () => {
    const pdf = pdfReport(snapshotOf(sampleBlocks()));
    const text = pdf.toString('latin1');
    expect(text.startsWith('%PDF-1.4\n')).toBe(true);
    expect(text.endsWith('%%EOF\n')).toBe(true);
    const startxref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)?.[1]);
    expect(text.slice(startxref, startxref + 5)).toBe('xref\n');
    const [, size] = /xref\n0 (\d+)\n/.exec(text.slice(startxref)) ?? [];
    const entries = text.slice(startxref).split('\n').slice(3, 2 + Number(size));
    entries.forEach((entry, index) => {
      expect(entry).toMatch(/^\d{10} 00000 n $/);
      expect(text.slice(Number(entry.slice(0, 10))).startsWith(`${index + 1} 0 obj\n`)).toBe(true);
    });
    const pages = Number(/\/Type \/Pages \/Kids \[[^\]]*\] \/Count (\d+)/.exec(text)?.[1]);
    expect(pages).toBeGreaterThanOrEqual(2);
    const streams = pdfStreams(pdf);
    expect(streams).toHaveLength(pages);
    expect(streams[0]).toContain('(Sipari\xfe Panosu \x97 G\xfcnl\xfck)');
    expect(streams.at(-1)).toContain(`(Sayfa ${pages} / ${pages})`);
    const all = streams.join('\n');
    expect(all).toContain('120 sat\xfdr\xfdn ilk 40 tanesi');
    expect(all).toContain('Bile\xfeen y\xfcklenemedi.');
    expect(text).toContain('/Differences [208 /Gbreve 221 /Idotaccent 222 /Scedilla 240 /gbreve 253 /dotlessi 254 /scedilla]');
  });

  it('handles an empty dashboard', () => {
    const streams = pdfStreams(pdfReport(snapshotOf([])));
    expect(streams).toHaveLength(1);
    expect(streams[0]).toContain('(Bile\xfeen yok)');
  });
});

describe('xlsx reports', () => {
  it('names columns like a spreadsheet', () => {
    expect([0, 25, 26, 51, 701, 702].map(columnName)).toEqual(['A', 'Z', 'AA', 'AZ', 'ZZ', 'AAA']);
  });

  it('writes a workbook whose parts are well-formed', () => {
    const blocks = sampleBlocks();
    const table = blocks[3].table;
    if (!table) throw new Error('missing table');
    table.rows[1][1] = { v: 'kontrol\u0001karakteri <b>&</b>', t: 'kontrol' };
    const files = unzip(xlsxReport(snapshotOf(blocks)));
    for (const name of ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml']) expect(files.has(name)).toBe(true);
    for (const [name, data] of files) if (name.endsWith('.xml') || name.endsWith('.rels')) expect(wellFormed(data.toString('utf8')), name).toBe(true);
    const workbook = files.get('xl/workbook.xml')?.toString() ?? '';
    const sheets = [...workbook.matchAll(/<sheet name="([^"]+)"/g)].map((match) => match[1]);
    expect(sheets.length).toBeGreaterThanOrEqual(3);
    expect(new Set(sheets).size).toBe(sheets.length);
    expect(sheets.every((name) => name.length <= 31)).toBe(true);
    const data = [...files.entries()].filter(([name]) => name.startsWith('xl/worksheets/')).map(([, body]) => body.toString('utf8'));
    const orders = data.find((xml) => xml.includes('Çağrı &quot;5&quot;, şube'));
    expect(orders).toBeDefined();
    expect(orders).toContain('<autoFilter ref="A');
    expect(orders).toContain('kontrolkarakteri &lt;b&gt;&amp;&lt;/b&gt;');
    expect(orders).toMatch(/<c r="C\d+" s="2"><v>\d+\.\d+<\/v><\/c>/);
    expect(workbook).toContain('_xlnm._FilterDatabase');
  });
});

describe('csv reports', () => {
  it('quotes values, guards formulas and packs one file per table', () => {
    const files = unzip(csvReport(snapshotOf(sampleBlocks())));
    const names = [...files.keys()];
    expect(names.slice(0, 3)).toEqual(['report.csv', 'widgets.csv', 'details.csv']);
    const orders = names.find((name) => /^\d{2}-son-siparisler\.csv$/.test(name));
    expect(orders).toBeDefined();
    const body = files.get(orders ?? '')?.toString('utf8') ?? '';
    expect(body.startsWith('﻿')).toBe(true);
    expect(body).toContain('\r\n');
    expect(body).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(body).toContain('"Çağrı ""5"", şube\nİzmir"');
    expect(body.split('\r\n').filter(Boolean)).toHaveLength(121);
  });
});

describe('report builder', () => {
  const sources: DashboardSources = { resources: [{ id: 'r1', name: 'orders-db', kind: 'postgres' }], relations: [], slos: [], checks: [], budgets: [], schedules: [] };
  const context = reportContext({ locale: 'tr', timeZone: 'Europe/Istanbul', sources, from: FROM, to: TO, safeErrors: false });
  const shared = reportContext({ locale: 'en', timeZone: 'UTC', sources, from: FROM, to: TO, safeErrors: true });
  const [metric, stat, query, chart, text] = readWidgets([
    { id: 'm', kind: 'metric', title: '', w: 6, h: 2, resourceId: 'r1', keys: ['pg.connections'] },
    { id: 's', kind: 'stat', title: 'Bağlantılar', w: 3, h: 1, resourceId: 'r1', key: 'pg.connections', aggregate: 'last', warn: 50, crit: 80 },
    { id: 'q', kind: 'query', title: 'Siparişler', w: 6, h: 2, resourceId: 'r1', query: 'pg.sql', params: { sql: 'SELECT 1' }, view: 'table', columns: [{ key: 'note', label: 'Açıklama' }, { key: 'id', label: 'No' }, { key: 'secret', hidden: true }] },
    { id: 'b', kind: 'query', title: 'Günlük', w: 6, h: 2, resourceId: 'r1', query: 'pg.sql', params: { sql: 'SELECT 1' }, view: 'bar', x: 'day', y: ['orders'], columns: [{ key: 'orders', label: 'Siparişler' }] },
    { id: 't', kind: 'text', title: '', w: 6, h: 1, markdown: '# Başlık\n\n- birinci\n- **ikinci**' },
  ]);
  const points = Array.from({ length: 12 }, (_, index) => ({ at: FROM + index * 1_800_000, avg: 40 + index * 5, min: 30, max: 99 }));
  const series = { kind: 'series' as const, series: { range: '6h' as const, from: FROM, to: TO, bucketSec: 1800, tiers: ['raw' as const], series: { 'pg.connections': points } } };
  const run = (table: { columns: { key: string; unit?: 'number' | 'time' }[]; rows: Record<string, unknown>[] }) => ({ kind: 'query' as const, run: { table: { ...table, truncated: false }, ms: 12, ranAt: TO, ranOn: ['orders-db'], failures: [], cached: false, window: { from: FROM, to: TO } } });

  it('turns metric series into a chart, a summary and the raw points', () => {
    const block = reportBlock(context, metric, series);
    expect(block?.chart?.type).toBe('line');
    expect(block?.table?.columns.map((column) => column.label)).toEqual(['Seri', 'Son', 'Ortalama', 'En düşük', 'En yüksek']);
    expect(block?.data?.rows).toHaveLength(12);
    expect(block?.subtitle).toContain('orders-db');
  });

  it('colours stat values by their thresholds', () => {
    const block = reportBlock(context, stat, series);
    expect(block?.value?.tone).toBe('crit');
    expect(block?.value?.caption).toContain('uyarı');
    expect(block?.data?.rows).toHaveLength(12);
  });

  it('keeps the arranged, renamed and visible query columns', () => {
    const block = reportBlock(context, query, run({ columns: [{ key: 'id', unit: 'number' }, { key: 'secret' }, { key: 'note' }, { key: 'extra' }], rows: [{ id: 7, secret: 's3cr3t', note: 'ilk', extra: { a: 1 } }] }));
    expect(block?.table?.columns.map((column) => column.label)).toEqual(['Açıklama', 'No', 'extra']);
    expect(JSON.stringify(block)).not.toContain('s3cr3t');
    expect(block?.table?.rows[0][2].t).toContain('"a"');
    expect(block?.note).toContain('Çalıştırıldı');
  });

  it('opens a table in the report with its stored filters and order, and says so', () => {
    const [table] = readWidgets([{ ...query, columns: [{ key: 'city', label: 'Şehir' }], tools: { search: true, pageSize: 10, order: { key: 'id', direction: 'desc' }, filters: [{ key: 'city', values: ['İzmir'] }, { key: 'id', min: 5 }] } }]);
    const rows = Array.from({ length: 30 }, (_, index) => ({ id: index + 1, city: index % 2 ? 'İzmir' : 'Ankara' }));
    const block = reportBlock(context, table, run({ columns: [{ key: 'id', unit: 'number' }, { key: 'city' }], rows }));
    expect(block?.table?.total).toBe(13);
    expect(block?.table?.rows.map((row) => row[1].t).slice(0, 3)).toEqual(['30', '28', '26']);
    expect(block?.note).toContain('Filtre: Şehir: İzmir; id: ≥ 5');
    const none = reportBlock(context, readWidgets([{ ...table, tools: { filters: [{ key: 'city', text: 'yok' }] } }])[0], run({ columns: [{ key: 'id', unit: 'number' }, { key: 'city' }], rows }));
    expect(none?.table).toBeUndefined();
    expect(none?.paragraphs?.[0]).toContain('uyan satır yok');
  });

  it('draws query bars with the column alias', () => {
    const block = reportBlock(context, chart, run({ columns: [{ key: 'day' }, { key: 'orders', unit: 'number' }], rows: [{ day: 'Pzt', orders: 4 }, { day: 'Sal', orders: 9 }] }));
    expect(block?.chart).toMatchObject({ type: 'bar', categories: ['Pzt', 'Sal'], series: [{ label: 'Siparişler', values: [4, 9] }] });
  });

  it('renders markdown text as plain lines and drops empty text', () => {
    expect(reportBlock(context, text, { kind: 'text' })?.paragraphs?.join('|')).toContain('ikinci');
    expect(reportBlock(context, readWidgets([{ id: 'e', kind: 'text', title: '', w: 6, h: 1, markdown: '   ' }])[0], { kind: 'text' })).toBeNull();
  });

  it('hides raw errors from shared exports but keeps translated ones', () => {
    const raw = { kind: 'error' as const, error: 'connect ECONNREFUSED 10.0.0.5:5432' };
    expect(reportBlock(context, metric, raw)?.error).toBe(raw.error);
    expect(reportBlock(shared, metric, raw)?.error).not.toContain('10.0.0.5');
    expect(reportBlock(shared, metric, { kind: 'error', error: 'dashboards.report.error.channel' })?.error).toBe('Pick a Slack channel of this project.');
  });
});

describe('report files and signed links', () => {
  const original = process.env.AUTH_SECRET;
  beforeAll(() => {
    process.env.AUTH_SECRET = 'reports-test-secret-long-enough-for-wizmoni';
  });
  afterAll(() => {
    process.env.AUTH_SECRET = original;
  });

  it('signs links per run, format and expiry', () => {
    const expires = Date.now() + 60_000;
    const key = reportKey('run1', 'pdf', expires);
    expect(checkReportKey('run1', 'pdf', key)).toBe(true);
    expect(checkReportKey('run1', 'xlsx', key)).toBe(false);
    expect(checkReportKey('run2', 'pdf', key)).toBe(false);
    expect(checkReportKey('run1', 'pdf', `${expires + 1}.${key.split('.')[1]}`)).toBe(false);
    expect(checkReportKey('run1', 'pdf', key, expires + 1)).toBe(false);
    expect(checkReportKey('run1', 'pdf', 'garbage')).toBe(false);
    expect(reportPath('run1', 'csv', expires)).toMatch(/^\/api\/reports\/run1\/csv\?key=\d+\.[\w-]+$/);
  });

  it('packs snapshots and renders every format with a dated file name', () => {
    const snapshot = snapshotOf(sampleBlocks());
    expect(unpackSnapshot(packSnapshot(snapshot))).toEqual(snapshot);
    expect(unpackSnapshot(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(renderReport(snapshot, 'pdf')).toMatchObject({ type: 'application/pdf', filename: 'siparis-panosu-gunluk-2026-12-15-15-00.pdf' });
    expect(renderReport(snapshot, 'xlsx').filename.endsWith('.xlsx')).toBe(true);
    expect(renderReport(snapshot, 'csv')).toMatchObject({ type: 'application/zip', filename: 'siparis-panosu-gunluk-2026-12-15-15-00.zip' });
  });
});
