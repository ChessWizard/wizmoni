import type { PrismaClient, Project } from '@prisma/client';
import { deflateRawSync } from 'node:zlib';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Role } from '@/core/auth/roles';
import type { FileView } from '@/core/files/model';
import { connect } from './helpers/api';
import { pdfWords } from './helpers/documents';

const fake = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string; role: Role; locale: string | null; claims: object } }));

vi.mock('@/services/auth/session', async (original) => ({ ...(await original<object>()), currentUser: vi.fn(async () => fake.user) }));
vi.mock('@/services/panel/locale', async (original) => ({ ...(await original<object>()), getLocale: vi.fn(async () => 'en') }));

const SECRET = ['sk', 'ant', 'api03', 'x'.repeat(40)].join('-');

function zipOf(name: string, content: string): Buffer {
  const data = deflateRawSync(Buffer.from(content));
  const bytes = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(content.length, 22);
  local.writeUInt16LE(bytes.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(content.length, 24);
  central.writeUInt16LE(bytes.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + bytes.length, 12);
  end.writeUInt32LE(30 + bytes.length + data.length, 16);
  return Buffer.concat([local, bytes, data, central, bytes, end]);
}

describe('files Claude makes', () => {
  let prisma: PrismaClient;
  let project: Project;
  let owner: string;
  let count = 0;

  beforeAll(async () => {
    prisma = await connect();
    project = await prisma.project.create({ data: { name: 'Acme Shop', slug: 'acme-files' } });
    owner = await as('OWNER');
  });

  async function as(role: Role): Promise<string> {
    const email = `${role.toLowerCase()}-files-${(count += 1)}@acme.test`;
    const user = await prisma.user.create({ data: { email, name: 'Robin', role, passwordHash: 'none' } });
    fake.user = { id: user.id, email, name: user.name, role, locale: null, claims: {} };
    return user.id;
  }

  const store = () => import('@/services/files/store');
  const place = { place: 'chat' as const };

  async function write(name: string, content: string): Promise<FileView> {
    const saved = await (await store()).saveWritten({ projectId: project.id, ownerId: owner, ...place, file: { name, content } });
    if ('error' in saved) throw new Error(saved.error);
    return saved.file;
  }

  async function produce(name: string, data: Buffer): Promise<FileView> {
    const saved = await (await store()).saveProduced({ projectId: project.id, ownerId: owner, ...place, name, data });
    if ('error' in saved) throw new Error(saved.error);
    return saved.file;
  }

  async function get(id: string, query = '', headers: Record<string, string> = {}): Promise<Response> {
    const { GET } = await import('@/app/api/claude/files/[id]/route');
    return GET(new Request(`https://console.acme.test/api/claude/files/${id}${query}`, { headers }), { params: Promise.resolve({ id }) });
  }

  it('makes a PDF from Markdown, keeps the text beside it and hides secrets in both', async () => {
    const file = await write('rapor.pdf', `# Durum\n\nAnahtar: ${SECRET}\n\n## Yük\n\nDüşük.`);
    expect(file).toMatchObject({ name: 'rapor.pdf', kind: 'pdf', mediaType: 'application/pdf', pages: 1, origin: 'claude', masked: 1 });
    const row = await prisma.claudeFile.findUniqueOrThrow({ where: { id: file.id } });
    expect(row.source).toContain('# Durum');
    expect(row.source).not.toContain(SECRET);
    expect(pdfWords(Buffer.from(row.data)).join(' ')).not.toContain('sk-ant-api03');
    const { engineFiles } = await store();
    expect((await engineFiles([file.id]))[0]).toMatchObject({ kind: 'text', data: '', text: row.source });
  });

  it('tells Claude why a file cannot be made', async () => {
    const { fileTools } = await import('@/services/claude/file-tools');
    const files: FileView[] = [];
    const tools = fileTools({ projectId: project.id, userId: owner, onFile: (file) => files.push(file) });
    const refused = await tools.run('create_file', { name: 'costs.xlsx', content: 'just words' });
    expect(refused).toMatchObject({ isError: true, content: expect.stringContaining('no table') });
    expect(await tools.run('create_file', { name: 'film.mp4', content: 'x' })).toMatchObject({ isError: true, content: expect.stringContaining('cannot make film.mp4') });
    expect(await tools.run('create_file', { name: 'costs.xlsx', content: 'Item,Price\nA,3' })).toMatchObject({ content: expect.stringContaining('shown to the person') });
    expect(files.map((file) => file.name)).toEqual(['costs.xlsx']);
  });

  it('serves the file, its other formats and what the viewer shows', async () => {
    const file = await write('plan.docx', '# Plan\n\n- one\n- two');
    const original = await get(file.id, '?download=1');
    expect(original.headers.get('content-disposition')).toContain('attachment; filename="plan.docx"');
    expect(Buffer.from(await original.arrayBuffer()).toString('latin1', 0, 2)).toBe('PK');
    const pdf = await get(file.id, '?as=pdf');
    expect(pdf.headers.get('content-disposition')).toContain('plan.pdf');
    expect(pdfWords(Buffer.from(await pdf.arrayBuffer())).join(' ')).toContain('two');
    expect(await (await get(file.id, '?as=md')).text()).toBe('# Plan\n\n- one\n- two');
    const shown = await get(file.id, '?view=1');
    expect(shown.headers.get('content-type')).toBe('application/pdf');
    expect(shown.headers.get('content-security-policy')).toBe("frame-ancestors 'self'");
    expect((await get(file.id, '?as=xlsx')).status).toBe(404);
    expect((await get(file.id, '?as=exe')).status).toBe(404);
  });

  it('answers what it cannot draw with the reason', async () => {
    const file = await write('odd.svg', '<svg viewBox="0 0 5 5"><foreignObject><p>x</p></foreignObject></svg>');
    const made = await get(file.id, '?as=png');
    expect(made.status).toBe(422);
    expect(await made.text()).toContain('could not be drawn');
  });

  it('keeps what came out of the sandbox by what it is', async () => {
    const wav = Buffer.concat([Buffer.from('RIFF\0\0\0\0WAVEfmt ', 'latin1'), Buffer.alloc(100)]);
    const made = {
      'load.png': await produce('load.png', (await prisma.claudeFile.findUniqueOrThrow({ where: { id: (await write('a.png', '<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>')).id } })).data as Buffer),
      'beep.wav': await produce('beep.wav', wav),
      'site.zip': await produce('site.zip', zipOf('index.html', '<h1>Hi</h1>')),
      'notes.txt': await produce('notes.txt', Buffer.from(`key ${SECRET}`)),
      'model.bin': await produce('model.bin', Buffer.from([0, 1, 2, 3, 0, 255, 254])),
    };
    expect(Object.fromEntries(Object.entries(made).map(([name, file]) => [name, file.kind]))).toEqual({ 'load.png': 'image', 'beep.wav': 'media', 'site.zip': 'archive', 'notes.txt': 'text', 'model.bin': 'other' });
    expect(made['load.png']).toMatchObject({ origin: 'sandbox', width: expect.any(Number) });
    expect(made['notes.txt'].masked).toBe(1);
    const part = await get(made['beep.wav'].id, '', { range: 'bytes=0-3' });
    expect(part.status).toBe(206);
    expect(await part.text()).toBe('RIFF');
    expect(await (await get(made['site.zip'].id, '?view=1')).json()).toEqual({ files: [{ name: 'index.html', size: 11 }] });
    const { saveProduced } = await store();
    expect(await saveProduced({ projectId: project.id, ownerId: owner, ...place, name: 'empty.txt', data: Buffer.alloc(0) })).toEqual({ error: 'empty.txt is empty.' });
    expect(await saveProduced({ projectId: project.id, ownerId: owner, ...place, name: 'big.bin', data: Buffer.alloc(20_000_001) })).toEqual({ error: expect.stringContaining('at most 20 MB') });
  });

  it('gives a file to nobody else before it belongs to a conversation', async () => {
    const file = await write('mine.md', 'x');
    expect((await get(file.id)).status).toBe(200);
    const mine = fake.user;
    await as('VIEWER');
    expect((await get(file.id)).status).toBe(404);
    fake.user = null;
    expect((await get(file.id, '?as=pdf')).status).toBe(404);
    fake.user = mine;
  });
});
