import type { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Area, AreaPermission } from '@/core/auth/claims';
import type { Feature } from '@/core/auth/features';
import type { PictureView } from '@/core/pictures/model';
import { PICTURE_BYTES_MAX, isFilm, isPictureRef, pictureAddress, pictureRefsIn, withPictures } from '@/core/pictures/model';
import { readPicture } from '@/core/pictures/read';
import { WEB_PICTURES } from '@/core/webchat/model';
import { SITE, connect, makeApi, makeBot, makeKey } from './helpers/api';

const fake = vi.hoisted(() => ({ user: null as null | { id: string; name: string }, may: new Set<string>() }));

vi.mock('@/services/auth/guard', async (original) => ({
  ...(await original<object>()),
  apiAccess: async (area: Area, permission: AreaPermission) => (fake.user && fake.may.has(`${area}.${permission}`) ? fake.user : null),
  apiAnyFeature: async (features: readonly Feature[]) => (fake.user && features.some((feature) => fake.may.has(feature)) ? fake.user : null),
}));

const suffix = Math.random().toString(36).slice(2, 8);
const bytes = (...parts: (string | number[])[]) => Uint8Array.from(parts.flatMap((part) => (typeof part === 'string' ? [...part].map((sign) => sign.charCodeAt(0)) : part)));
const wide = (value: number) => [value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
const chunk = (name: string, content: number[]) => [...wide(content.length), ...bytes(name), ...content, 0, 0, 0, 0];

const png = (width: number, height: number, isMoving = false, seed = 0) => bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], chunk('IHDR', [...wide(width), ...wide(height), 8, 6, 0, 0, 0]), isMoving ? chunk('acTL', [0, 0, 0, 2, 0, 0, 0, 0]) : [], chunk('IDAT', [1, 2, 3, seed]), chunk('IEND', []));
const frame = [0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x4c, 1, 0];
const gif = (frames: number) => bytes('GIF89a', [40, 0, 30, 0, 0x80, 0, 0, 0, 0, 0, 255, 255, 255], [0x21, 0xff, 11], 'NETSCAPE2.0', [3, 1, 0, 0, 0], ...Array.from({ length: frames }, () => [0x21, 0xf9, 4, 0, 10, 0, 0, 0, ...frame]), [0x3b]);
const webp = (isMoving: boolean) => bytes('RIFF', [40, 0, 0, 0], 'WEBPVP8X', [10, 0, 0, 0, isMoving ? 2 : 0, 0, 0, 0, 63, 0, 0, 31, 0, 0], Array.from({ length: 12 }, () => 0));
const avif = (brand: string) => bytes(wide(24), 'ftyp', brand, [0, 0, 0, 0], 'mif1miaf', wide(20), 'ispe', [0, 0, 0, 0], wide(64), wide(48), [0, 0, 0, 0]);
const film = bytes(wide(24), 'ftypisom', [0, 0, 2, 0], 'isomiso2', Array.from({ length: 24 }, (_, index) => index));
const drawing = (inside: string, about = 'viewBox="0 0 48 32"') => bytes(`<svg xmlns="http://www.w3.org/2000/svg" ${about}>${inside}</svg>`);

describe('what a picture is', () => {
  it('is told by its contents, and whether it moves', () => {
    for (const [name, data, facts] of [
      ['a.png', png(64, 32), { mediaType: 'image/png', width: 64, height: 32, isMoving: false }],
      ['a.gif', png(64, 32, true), { mediaType: 'image/png', isMoving: true }],
      ['a.gif', gif(1), { mediaType: 'image/gif', width: 40, height: 30, isMoving: false }],
      ['a.png', gif(3), { mediaType: 'image/gif', isMoving: true }],
      ['a.webp', webp(false), { mediaType: 'image/webp', width: 64, height: 32, isMoving: false }],
      ['a.webp', webp(true), { mediaType: 'image/webp', isMoving: true }],
      ['a.avif', avif('avif'), { mediaType: 'image/avif', width: 64, height: 48, isMoving: false }],
      ['a.avif', avif('avis'), { mediaType: 'image/avif', isMoving: true }],
      ['a.mp4', film, { mediaType: 'video/mp4', width: null, isMoving: true }],
      ['a.svg', drawing('<circle r="4"/>'), { mediaType: 'image/svg+xml', width: 48, height: 32, isMoving: false }],
      ['a.svg', drawing('<circle r="4"/>', 'width="20px" height="10"'), { width: 20, height: 10 }],
      ['a.svg', bytes('\n<?xml version="1.0"?><!-- <b> made by hand --><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x.dtd">\n<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>'), { mediaType: 'image/svg+xml', width: 9 }],
      ['a.svg', drawing('<circle r="4"><animate attributeName="r" values="4;6;4" dur="2s"/></circle>'), { isMoving: true }],
      ['a.svg', drawing('<style>@keyframes a { to { opacity: 0 } }</style>'), { isMoving: true }],
    ] as const) expect(readPicture(name, data), `${name} ${JSON.stringify(facts)}`).toMatchObject(facts);
  });

  it('refuses what a browser does not show everywhere, and drawings that could run', () => {
    for (const [name, data] of [['a.heic', bytes(wide(24), 'ftypheic', [0, 0, 0, 0], 'mif1heic', Array.from({ length: 20 }, () => 0))], ['a.png', bytes('hello, this is only a text and no picture')], ['a.html', bytes('<!doctype html><p>Hi</p><svg></svg>')], ['a.html', bytes('<!DOCTYPE html><svg></svg> and more')], ['a.xml', bytes('<?xml version="1.0"?><!-- <svg> --><rss><svg/></rss>')], ['a.mp3', bytes('ID3', Array.from({ length: 40 }, () => 0))]] as const) expect(readPicture(name, data), name).toBe('pictures.error.type');
    for (const inside of ['<script>alert(1)</script>', '<rect onload="alert(1)"/>', '<a href="javascript:alert(1)"><rect/></a>', '<foreignObject><iframe src="https://evil.test"/></foreignObject>', '<rect\nonclick = "x()"/>']) expect(readPicture('a.svg', drawing(inside)), inside).toBe('pictures.error.svg');
    expect(readPicture('a.svg', bytes('<!DOCTYPE svg [<!ENTITY a "b">]><svg xmlns="http://www.w3.org/2000/svg">&a;</svg>'))).toBe('pictures.error.svg');
    expect(readPicture('a.png', new Uint8Array())).toBe('pictures.error.empty');
  });
});

describe('the short name of a picture', () => {
  const ref = 'picture:abcdefghijklmnopqrstuvwx.gif';

  it('becomes an address for a page, and leaves every other value alone', () => {
    expect(pictureAddress(ref, 'https://api.acme.test/')).toBe('https://api.acme.test/v1/pictures/abcdefghijklmnopqrstuvwx.gif');
    expect(pictureAddress('https://acme.test/logo.png', 'https://api.acme.test')).toBe('https://acme.test/logo.png');
    expect([isPictureRef(ref), isPictureRef('picture:../../etc'), isPictureRef('picture:short.gif'), isPictureRef(7)]).toEqual([true, false, false, false]);
    expect(['/a.mp4', '/a.webm?v=2', 'data:video/mp4;base64,AA', '/a.gif', '/mp4.png'].map(isFilm)).toEqual([true, true, true, false, false]);
  });

  it('is found and replaced anywhere inside settings', () => {
    const settings = { avatarUrl: ref, title: 'Acme', theme: { nested: [ref, 'x'] }, open: false, none: null, kept: undefined };
    expect(pictureRefsIn([settings, { other: `see ${ref}` }])).toEqual([ref]);
    expect(withPictures(settings, () => '/here.gif')).toEqual({ ...settings, avatarUrl: '/here.gif', theme: { nested: ['/here.gif', 'x'] } });
    expect(withPictures(settings, () => undefined)).not.toHaveProperty('avatarUrl');
    expect(withPictures({ avatarUrl: 'https://acme.test/a.png' }, () => undefined)).toEqual({ avatarUrl: 'https://acme.test/a.png' });
  });
});

describe('uploaded pictures', () => {
  let prisma: PrismaClient;
  let server: Awaited<ReturnType<typeof makeApi>>;
  let shop: Awaited<ReturnType<typeof makeBot>>;
  let page: Awaited<ReturnType<typeof makeKey>>;

  const post = async (data: Uint8Array, name = 'Löwe.png') => {
    const { POST } = await import('@/app/api/pictures/route');
    const answer = await POST(new Request('https://console.acme.test/api/pictures', { method: 'POST', headers: { 'x-file-name': encodeURIComponent(name) }, body: new Uint8Array(data) }));
    return { status: answer.status, ...((await answer.json()) as { picture?: PictureView; error?: string; params?: Record<string, unknown> }) };
  };
  const drop = async (id: string) => {
    const { DELETE } = await import('@/app/api/pictures/[id]/route');
    const answer = await DELETE(new Request(`https://console.acme.test/api/pictures/${id}`, { method: 'DELETE' }), { params: Promise.resolve({ id }) });
    return { status: answer.status, ...((await answer.json()) as { ok?: boolean; error?: string; params?: Record<string, unknown> }) };
  };
  const inConsole = async (id: string) => {
    const { GET } = await import('@/app/api/pictures/[id]/route');
    return GET(new Request(`https://console.acme.test/api/pictures/${id}`), { params: Promise.resolve({ id }) });
  };
  const kept = async (data: Uint8Array, name?: string): Promise<PictureView> => {
    const { picture } = await post(data, name);
    if (!picture) throw new Error('not kept');
    return picture;
  };

  beforeAll(async () => {
    prisma = await connect();
    vi.stubEnv('WIZMONI_API_URL', 'https://api.acme.test');
    server = await makeApi();
    shop = await makeBot(prisma, { name: `Shop ${suffix}`, web: { visitors: 'anyone', appearance: { preset: 'paper' } } });
    page = await makeKey({ kind: 'publishable', botIds: [shop.bot.id] });
  });

  beforeEach(() => {
    fake.user = { id: `wizard-${suffix}`, name: 'Wizard' };
    fake.may = new Set(['sdk.setups']);
  });

  afterAll(async () => {
    await prisma.picture.deleteMany({ where: { createdById: `wizard-${suffix}` } });
    await prisma.apiKey.deleteMany({ where: { id: page.id } });
    await prisma.bot.deleteMany({ where: { id: shop.bot.id } });
    vi.unstubAllEnvs();
  });

  it('are kept once, by people who look after bots or setups', async () => {
    const first = await kept(gif(2), 'Logo.gif');
    expect(first).toMatchObject({ name: 'Logo.gif', mediaType: 'image/gif', width: 40, height: 30, isMoving: true });
    expect(isPictureRef(first.ref)).toBe(true);
    expect((await kept(gif(2), 'The same.gif')).ref).toBe(first.ref);
    const { GET } = await import('@/app/api/pictures/route');
    expect(((await (await GET()).json()) as { pictures: PictureView[] }).pictures.map((picture) => picture.id)).toContain(first.id);
    expect(await post(bytes('no picture at all, only a few words'), 'a.png')).toMatchObject({ status: 422, error: 'pictures.error.type', params: { name: 'a.png' } });
    expect(await post(new Uint8Array(PICTURE_BYTES_MAX + 1))).toMatchObject({ status: 413, error: 'pictures.error.size', params: { limit: 15 } });
    fake.may = new Set(['bots.view']);
    expect(await post(gif(2))).toMatchObject({ status: 403 });
    expect((await GET()).status).toBe(403);
    expect((await drop(first.id)).status).toBe(403);
    expect(await prisma.auditEvent.count({ where: { kind: 'pictures.added', userId: `wizard-${suffix}` } })).toBe(2);
  });

  it('are shown in the console to whoever may open the bots or the SDK', async () => {
    const picture = await kept(png(10, 10));
    const file = picture.ref.replace('picture:', '');
    for (const area of ['bots.view', 'sdk.view']) {
      fake.may = new Set([area]);
      const shown = await inConsole(file);
      expect([shown.status, shown.headers.get('content-type')], area).toEqual([200, 'image/png']);
      expect(new Uint8Array(await shown.arrayBuffer())).toEqual(png(10, 10));
    }
    expect((await inConsole(file.replace('.png', '.svg'))).status).toBe(404);
    fake.may = new Set(['products.view']);
    expect((await inConsole(file)).status).toBe(401);
    fake.may = new Set(['bots.view']);
    fake.user = null;
    expect((await inConsole(file)).status).toBe(401);
  });

  it('reach every page without a key, and are read again only when they changed', async () => {
    const picture = await kept(png(12, 12));
    const path = new URL(pictureAddress(picture.ref, 'https://api.acme.test')).pathname;
    const first = await server.call('GET', path);
    expect(first).toMatchObject({ status: 200, headers: { 'content-type': 'image/png', 'access-control-allow-origin': '*', 'cross-origin-resource-policy': 'cross-origin', 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff', 'content-length': String(png(12, 12).length) } });
    expect(first.headers['content-security-policy']).toContain("default-src 'none'");
    expect(first.headers['content-security-policy']).toContain('sandbox');
    expect(await server.call('GET', path, { headers: { 'if-none-match': first.headers.etag } })).toMatchObject({ status: 304, text: '' });
    await prisma.picture.delete({ where: { id: picture.id } });
    expect((await server.call('GET', path)).status).toBe(200);
    expect((await (await makeApi()).call('GET', path)).status).toBe(404);
    for (const wrong of [path.replace('.png', '.gif'), '/v1/pictures/', '/v1/pictures/nothing.png', '/v1/pictures/../keys']) expect(await server.call('GET', wrong), wrong).toMatchObject({ status: 404 });
  });

  it('come in pieces when a film asks for them', async () => {
    const picture = await kept(film, 'Mascot.mp4');
    const path = new URL(pictureAddress(picture.ref, 'https://api.acme.test')).pathname;
    expect(await server.call('GET', path, { headers: { range: 'bytes=4-11' } })).toMatchObject({ status: 206, text: 'ftypisom', headers: { 'content-range': `bytes 4-11/${film.length}`, 'content-length': '8', 'content-type': 'video/mp4', 'accept-ranges': 'bytes' } });
  });

  it('stand in the settings by their short name, and on a page by their address', async () => {
    const picture = await kept(png(14, 14));
    const keep = (appearance: object) => prisma.botChannel.update({ where: { id: shop.channels.web }, data: { config: { visitors: 'anyone', appearance: { preset: 'paper', ...appearance } } } });
    await keep(Object.fromEntries(WEB_PICTURES.map((name) => [name, picture.ref])));
    const { appearance } = (await server.call('GET', `/v1/chat/${shop.bot.id}/config`, { headers: page.auth })).json as { appearance: Record<string, unknown> };
    for (const name of WEB_PICTURES) expect(appearance[name], name).toBe(pictureAddress(picture.ref, 'https://api.acme.test'));
    expect(await drop(picture.id)).toMatchObject({ status: 409, error: 'pictures.error.used', params: { names: `Shop ${suffix}` } });
    await keep({ avatarUrl: `${SITE}/logo.svg` });
    expect(await drop(picture.id)).toMatchObject({ status: 200, ok: true });
    expect(await drop(picture.id)).toMatchObject({ status: 200, ok: false });
    expect(await prisma.auditEvent.count({ where: { kind: 'pictures.deleted', userId: `wizard-${suffix}` } })).toBe(1);
  });

  it('travel with the settings, as many as there is room for', async () => {
    const { packPictures, unpackPictures } = await import('@/services/pictures/store');
    const pictures = [await kept(png(20, 20)), await kept(png(21, 21)), await kept(png(22, 22))];
    const refs = pictures.map((picture) => picture.ref);
    const all = await packPictures([...refs, 'picture:zzzzzzzzzzzzzzzzzzzzzzzz.png'], { count: 20, chars: 1_000_000 });
    expect(all.map((picture) => picture.ref)).toEqual(refs);
    expect(await packPictures(refs, { count: 2, chars: 1_000_000 })).toHaveLength(2);
    expect(await packPictures(refs, { count: 20, chars: all[0].data.length })).toHaveLength(1);
    await drop(pictures[0].id);
    const arrived = await unpackPictures([...all, { ref: 'picture:broken', name: 'x', data: 'AAAA' }], `wizard-${suffix}`);
    expect([...arrived.keys()]).toEqual(refs);
    expect(arrived.get(refs[0])).not.toBe(refs[0]);
    expect(arrived.get(refs[1])).toBe(refs[1]);
  });
});
