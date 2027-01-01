import type { Letters } from '@/core/sdk/protocol';

const ADDRESS = /url\(\s*(["']?)([^"')]+)\1\s*\)/;
const unquoted = (name: string) => name.trim().replace(/^(["'])(.*)\1$/, '$2');

function faces(): CSSFontFaceRule[] {
  return [...document.styleSheets].flatMap((sheet) => {
    try {
      return [...sheet.cssRules].filter((rule): rule is CSSFontFaceRule => rule instanceof CSSFontFaceRule);
    } catch {
      return [];
    }
  });
}

const read = new Map<string, Promise<ArrayBuffer | null>>();

function bytesOf(address: string): Promise<ArrayBuffer | null> {
  const known = read.get(address) ?? fetch(address).then((response) => (response.ok ? response.arrayBuffer() : null), () => null);
  read.set(address, known);
  return known;
}

export async function consoleTypeface(): Promise<{ family: string; letters: Letters[] }> {
  const { fontFamily: family } = getComputedStyle(document.body);
  const names = new Set(family.split(',').map(unquoted));
  const cuts = faces().map(async (rule): Promise<Letters | null> => {
    const name = unquoted(rule.style.getPropertyValue('font-family'));
    const address = ADDRESS.exec(rule.style.getPropertyValue('src'))?.[2];
    if (!names.has(name) || !address) return null;
    const bytes = await bytesOf(new URL(address, rule.parentStyleSheet?.href ?? document.baseURI).href);
    return bytes && { family: name, weight: rule.style.getPropertyValue('font-weight') || 'normal', range: rule.style.getPropertyValue('unicode-range') || 'U+0-10FFFF', bytes };
  });
  return { family, letters: (await Promise.all(cuts)).filter((cut) => cut !== null) };
}
