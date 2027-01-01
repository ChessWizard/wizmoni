import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeZip } from '@/core/sdk/zip';
import { SHIPPED_SDK } from '@/core/sdk/bundled';
import type { SdkChoice } from '@/core/sdk/versions';
import { SDK_ADDRESSES, SDK_LAB, SDK_MANIFEST, SDK_SCRIPT, choiceOf, choicesOf, integrityOf, isPreview, isVersion, readFiles, readVersions, usualChoice } from '@/core/sdk/versions';
import { LoadProblem, forgetSdk, loadScripts, openSdk, publishedVersions } from '@/features/sdk/lib/load';
import { manifest, rawManifest } from './helpers/sdk';

const HASH = createHash('sha256').update('x').digest('base64');

describe('published versions', () => {
  it('come newest first, with the names npm gives them', () => {
    const rows = readVersions({ tags: { latest: '1.2.0', beta: '1.3.0-beta.10', broken: 7 }, versions: [{ version: '1.2.0' }, { version: '1.3.0-beta.9' }, '1.3.0-beta.10', { version: '1.10.0' }, 'main', { version: '1.2.0' }] });
    expect(rows).toEqual([
      { version: '1.10.0', tags: [] },
      { version: '1.3.0-beta.10', tags: ['beta'] },
      { version: '1.3.0-beta.9', tags: [] },
      { version: '1.2.0', tags: ['latest'] },
    ]);
    expect(readVersions({ versions: 'none' })).toBeNull();
    expect(readVersions(null)).toBeNull();
  });

  it('take nothing for a version that could be another address', () => {
    for (const good of ['0.1.0', '1.2.3-beta.1', '10.0.0-rc.2']) expect(isVersion(good), good).toBe(true);
    for (const bad of ['1.2', 'latest', '1.2.3/../../x', '1.2.3?x', '^1.2.3', '', 7, null, `1.2.3-${'a'.repeat(80)}`]) expect(isVersion(bad), String(bad)).toBe(false);
    expect(isPreview('1.0.0-beta.1')).toBe(true);
    expect(isPreview('1.0.0')).toBe(false);
  });

  it('know the integrity of a file only when it is a real one', () => {
    const files = readFiles({ files: [{ name: '/dist/cdn/chat.js', hash: HASH, size: 3 }, { name: '/dist/manifest.json', hash: 'odd', size: 1 }] });
    expect(integrityOf(files[SDK_SCRIPT])).toBe(`sha256-${HASH}`);
    expect(integrityOf(files[SDK_MANIFEST])).toBeNull();
    expect(integrityOf(undefined)).toBeNull();
    expect(readFiles('no')).toEqual({});
  });
});

describe('the choice of a version', () => {
  const published = [
    { version: '1.3.0-beta.1', tags: ['beta'] },
    { version: '1.2.0', tags: ['latest'] },
    { version: '1.1.0', tags: [] },
  ];

  it('has the newest first and the shipped one where it belongs', () => {
    const rows = choicesOf(published, '1.2.5');
    expect(rows.map((row) => [row.key, row.origin])).toEqual([
      ['1.3.0-beta.1', 'published'],
      ['1.2.5', 'shipped'],
      ['1.2.0', 'published'],
      ['1.1.0', 'published'],
    ]);
    expect(choicesOf(published, '1.2.0').filter((row) => row.version === '1.2.0')).toMatchObject([{ origin: 'published' }]);
  });

  it('opens what npm would install, and the shipped one before the first release', () => {
    expect(usualChoice(choicesOf(published, '1.4.0'), '1.4.0')?.key).toBe('1.2.0');
    expect(usualChoice(choicesOf([{ version: '2.0.0-beta.1', tags: [] }, { version: '1.0.0', tags: [] }], '0.9.0'), '0.9.0')?.key).toBe('1.0.0');
    expect(usualChoice(choicesOf([], '0.9.0'), '0.9.0')).toMatchObject({ key: '0.9.0', origin: 'shipped' });
    expect(usualChoice(choicesOf([{ version: '0.9.0-beta.1', tags: ['beta'] }], '0.9.0-beta.2'), '0.9.0-beta.2')).toMatchObject({ key: '0.9.0-beta.2', origin: 'shipped' });
    expect(usualChoice([], '1.0.0')).toBeNull();
  });

  it('falls back to it when the wanted one is gone', () => {
    const rows = choicesOf(published, '1.2.5');
    expect(choiceOf(rows, '1.1.0', '1.2.5')?.key).toBe('1.1.0');
    expect(choiceOf(rows, '9.9.9', '1.2.5')?.key).toBe('1.2.0');
    expect(choiceOf(rows, null, '1.2.5')?.key).toBe('1.2.0');
  });
});

describe('the version that ships with wizmoni', () => {
  it('is there with the files and hashes its list names', () => {
    expect(Object.keys(SHIPPED_SDK.files).sort()).toEqual([SDK_LAB, SDK_MANIFEST, SDK_SCRIPT].sort());
    for (const { address, hash, size } of Object.values(SHIPPED_SDK.files)) {
      const content = readFileSync(`public${address}`);
      expect(createHash('sha256').update(content).digest('base64'), address).toBe(hash);
      expect(content.length, address).toBe(size);
    }
    expect(manifest.version).toBe(SHIPPED_SDK.version);
  });

  it('stays small, because every version is fetched only when somebody opens it', () => {
    const all = Object.values(SHIPPED_SDK.files).reduce((sum, file) => sum + file.size, 0);
    expect(all).toBeLessThan(700_000);
  });
});

describe('the archive to take home', () => {
  it('writes a ZIP with every file, its size and its checksum', () => {
    const zip = Buffer.from(writeZip([{ path: 'index.html', content: '<p>Çok iyi</p>' }, { path: 'src/ığü.ts', content: new Uint8Array([1, 2, 3]) }], new Date(2026, 11, 31, 10, 20, 30)));
    const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
    expect(zip.readUInt16LE(end + 10)).toBe(2);
    let at = zip.readUInt32LE(end + 16);
    const found = Array.from({ length: 2 }, () => {
      const [crc, size, name] = [zip.readUInt32LE(at + 16), zip.readUInt32LE(at + 24), zip.readUInt16LE(at + 28)];
      const local = zip.readUInt32LE(at + 42);
      const path = zip.toString('utf8', at + 46, at + 46 + name);
      const start = local + 30 + zip.readUInt16LE(local + 26);
      at += 46 + name;
      return { path, crc, content: zip.subarray(start, start + size), method: zip.readUInt16LE(local + 8) };
    });
    expect(found.map((row) => row.path)).toEqual(['index.html', 'src/ığü.ts']);
    expect(found[0].content.toString('utf8')).toBe('<p>Çok iyi</p>');
    expect([...found[1].content]).toEqual([1, 2, 3]);
    expect(found.every((row) => row.method === 0)).toBe(true);
    expect(found[1].crc).toBe(0x55bc801d);
  });
});

type Answer = { status?: number; body?: string } | 'down';

function network(answers: Record<string, Answer>) {
  const asked: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    asked.push({ url: input, init });
    const answer = answers[input] ?? { status: 404 };
    if (answer === 'down') throw new TypeError('Failed to fetch');
    return new Response(answer.body ?? '', { status: answer.status ?? 200 });
  });
  return asked;
}

const choice = (more: Partial<SdkChoice> = {}): SdkChoice => ({ key: '1.2.3', version: '1.2.3', origin: 'published', tags: [], ...more });
const said = (version: string) => JSON.stringify({ ...rawManifest(), version });
const problem = (work: Promise<unknown>) => work.then(() => null, (error: unknown) => (error instanceof LoadProblem ? error.code : error));

describe('opening a version', () => {
  beforeEach(() => {
    for (const key of ['1.2.3', SHIPPED_SDK.version]) forgetSdk(key);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('tells apart that nothing is published and that npm cannot be asked', async () => {
    network({ [SDK_ADDRESSES.list]: { status: 404 } });
    expect(await publishedVersions()).toEqual([]);
    network({ [SDK_ADDRESSES.list]: 'down' });
    expect(await publishedVersions()).toBeNull();
    network({ [SDK_ADDRESSES.list]: { status: 503 } });
    expect(await publishedVersions()).toBeNull();
    network({ [SDK_ADDRESSES.list]: { body: JSON.stringify({ tags: { latest: '1.2.3' }, versions: [{ version: '1.2.3' }] }) } });
    expect(await publishedVersions()).toEqual([{ version: '1.2.3', tags: ['latest'] }]);
  });

  it('fetches a published one once, checked against its hash and without telling who asks', async () => {
    const files = { files: [{ name: `/${SDK_SCRIPT}`, hash: HASH, size: 1 }, { name: `/${SDK_LAB}`, hash: HASH, size: 1 }, { name: `/${SDK_MANIFEST}`, hash: HASH, size: 1 }] };
    const asked = network({
      [SDK_ADDRESSES.files('1.2.3')]: { body: JSON.stringify(files) },
      [SDK_ADDRESSES.file('1.2.3', SDK_MANIFEST)]: { body: said('1.2.3') },
      [SDK_ADDRESSES.file('1.2.3', SDK_SCRIPT)]: { body: 'chat()' },
      [SDK_ADDRESSES.file('1.2.3', SDK_LAB)]: { body: 'lab()' },
    });
    const sdk = await openSdk(choice());
    expect(sdk).toMatchObject({ unknown: 0, integrity: `sha256-${HASH}`, manifest: { version: '1.2.3' } });
    expect(asked).toHaveLength(2);
    expect(await loadScripts(sdk)).toEqual({ chat: 'chat()', lab: 'lab()' });
    expect(await openSdk(choice())).toBe(sdk);
    await loadScripts(sdk);
    expect(asked).toHaveLength(4);
    for (const { url, init } of asked) {
      expect(init, url).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (url.startsWith('https://cdn.')) expect(init.integrity).toBe(`sha256-${HASH}`);
    }
  });

  it('asks the second address when the first is down, but not when the file is not there', async () => {
    network({ [SDK_ADDRESSES.file('1.2.3', SDK_MANIFEST)]: 'down', [SDK_ADDRESSES.spare('1.2.3', SDK_MANIFEST)]: { body: said('1.2.3') } });
    expect(await openSdk(choice())).toMatchObject({ manifest: { version: '1.2.3' }, integrity: null });
    forgetSdk('1.2.3');
    const asked = network({});
    expect(await problem(openSdk(choice()))).toBe('missing');
    expect(asked.some(({ url }) => url.startsWith('https://unpkg.com'))).toBe(false);
  });

  it('says what stands in the way, and tries again the next time', async () => {
    const address = SDK_ADDRESSES.file('1.2.3', SDK_MANIFEST);
    network({ [address]: { body: '<html>' } });
    expect(await problem(openSdk(choice()))).toBe('unreadable');
    network({ [address]: { body: JSON.stringify({ format: 99 }) } });
    expect(await problem(openSdk(choice()))).toBe('newer');
    network({ [address]: 'down', [SDK_ADDRESSES.spare('1.2.3', SDK_MANIFEST)]: 'down' });
    expect(await problem(openSdk(choice()))).toBe('offline');
    network({ [address]: { body: said('1.2.3') } });
    expect(await problem(openSdk(choice()))).toBeNull();
  });

  it('counts the parts this console does not know, and still opens the others', async () => {
    const raw = rawManifest() as { products: { parts: unknown[] }[] };
    raw.products[0].parts.push({ kind: 'board', id: 'boards' });
    network({ [SDK_ADDRESSES.file('1.2.3', SDK_MANIFEST)]: { body: JSON.stringify(raw) } });
    const sdk = await openSdk(choice());
    expect(sdk.unknown).toBe(1);
    expect(sdk.manifest.products[0].parts).toHaveLength(manifest.products[0].parts.length);
  });

  it('takes the shipped one from the console itself, with an address that changes with the file', async () => {
    const asked = network(Object.fromEntries(Object.entries(SHIPPED_SDK.files).map(([path, file]) => [`${file.address}?v=${encodeURIComponent(file.hash.slice(0, 12))}`, { body: path === SDK_MANIFEST ? said(SHIPPED_SDK.version) : path }])));
    const sdk = await openSdk(choice({ key: SHIPPED_SDK.version, version: SHIPPED_SDK.version, origin: 'shipped' }));
    expect(sdk.integrity).toBe(`sha256-${SHIPPED_SDK.files[SDK_SCRIPT].hash}`);
    expect(await loadScripts(sdk)).toEqual({ chat: SDK_SCRIPT, lab: SDK_LAB });
    expect(asked.every(({ url }) => url.startsWith('/wizmoni-sdk/'))).toBe(true);
  });
});
