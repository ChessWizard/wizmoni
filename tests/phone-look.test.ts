import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PHONES, PHONE_SPECS, setPhoneLook } from '@/features/bots/try/look';
import { consoleTypeface } from '@/features/sdk/lib/typeface';

afterEach(() => vi.unstubAllGlobals());

describe('the phone a chat is shown on', () => {
  const kept = new Map<string, string>();
  const told: string[] = [];

  beforeEach(() => {
    kept.clear();
    told.length = 0;
    vi.stubGlobal('window', { localStorage: { getItem: (name: string) => kept.get(name) ?? null, setItem: (name: string, value: string) => void kept.set(name, value) }, dispatchEvent: (event: Event) => told.push(event.type) });
  });

  const read = () => JSON.parse(kept.get('wizmoni.phone') ?? 'null') as unknown;

  it('keeps only what somebody chose, so each screen starts with its own phone', () => {
    setPhoneLook({ theme: 'dark' });
    expect(read()).toEqual({ theme: 'dark' });
    setPhoneLook({ phone: 'pixel' });
    expect(read()).toEqual({ theme: 'dark', phone: 'pixel' });
    expect(told).toEqual(['wizmoni:phone', 'wizmoni:phone']);
  });

  it('forgets what it does not know', () => {
    kept.set('wizmoni.phone', '{"phone":"brick","theme":"light"}');
    setPhoneLook({});
    expect(read()).toEqual({ theme: 'light' });
    kept.set('wizmoni.phone', 'not json');
    setPhoneLook({ phone: 'galaxy' });
    expect(read()).toEqual({ phone: 'galaxy' });
  });

  it('knows the size of every phone', () => {
    expect(Object.keys(PHONE_SPECS)).toEqual(PHONES.filter((phone) => phone !== 'plain'));
  });
});

describe('the typeface of the console', () => {
  class Rule {
    parentStyleSheet = { href: 'https://console.example.com/_next/css/app.css' };
    style: { getPropertyValue: (name: string) => string };
    constructor(props: Record<string, string>) {
      this.style = { getPropertyValue: (name) => props[name] ?? '' };
    }
  }

  it('is read with the files of the family in use, and of no other', async () => {
    const asked: string[] = [];
    vi.stubGlobal('CSSFontFaceRule', Rule);
    vi.stubGlobal('getComputedStyle', () => ({ fontFamily: '"IBM Plex Sans", Arial, sans-serif' }));
    vi.stubGlobal('fetch', async (address: string) => {
      asked.push(address);
      return address.includes('lost') ? new Response('', { status: 404 }) : new Response(new Uint8Array([7]));
    });
    const face = (family: string, src: string, more: Record<string, string> = {}) => new Rule({ 'font-family': family, src, ...more });
    vi.stubGlobal('document', {
      body: {},
      baseURI: 'https://console.example.com/sdk',
      styleSheets: [
        { cssRules: [face('"IBM Plex Sans"', 'url("../media/latin.woff2") format("woff2")', { 'font-weight': '600', 'unicode-range': 'U+0-FF' }), face('IBM Plex Sans', 'url(../media/lost.woff2)'), face('"IBM Plex Sans"', 'local("Arial")'), face('"JetBrains Mono"', 'url(../media/mono.woff2)'), {}] },
        {
          get cssRules(): never {
            throw new Error('A sheet of another site cannot be read.');
          },
        },
      ],
    });
    const { family, letters } = await consoleTypeface();
    expect(family).toBe('"IBM Plex Sans", Arial, sans-serif');
    expect(letters).toHaveLength(1);
    expect(letters[0]).toMatchObject({ family: 'IBM Plex Sans', weight: '600', range: 'U+0-FF' });
    expect(new Uint8Array(letters[0]?.bytes ?? new ArrayBuffer(0))).toEqual(new Uint8Array([7]));
    expect(asked).toEqual(['https://console.example.com/_next/media/latin.woff2', 'https://console.example.com/_next/media/lost.woff2']);
  });
});
